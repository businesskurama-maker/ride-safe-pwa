// RIDE-SAFE admin tools: driver approvals, bans, reports and donation (payment) approvals.
// Used by the RIDE-SAFE admin page (https://ride-safe.dinkykong.pro/admin) and by the older tab on
// https://dinkykong.pro/owner/. The caller's sign-in is checked first with RIDE-SAFE itself (Google sign-in
// only), then with the DinkyKong (scorer) project; either way the email must be in public.app_admins.
// Driver documents are only ever exposed here, as short-lived signed links.
import { createClient } from "npm:@supabase/supabase-js@2";

const ORIGINS = new Set((Deno.env.get("OWNER_ALLOWED_ORIGINS") ?? "https://ride-safe.dinkykong.pro,https://dinkykong.pro,https://www.dinkykong.pro")
  .split(",").map((s) => s.trim()).filter(Boolean));
const reply = (body: object, status: number, origin: string | null) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8", "cache-control": "no-store", vary: "Origin",
      ...(origin && ORIGINS.has(origin) ? {
        "access-control-allow-origin": origin,
        "access-control-allow-headers": "authorization, content-type",
        "access-control-allow-methods": "POST, OPTIONS",
      } : {}),
    },
  });

// Works with both key systems: legacy service_role JWT and the newer sb_secret_ keys.
function secretKey(): string | undefined {
  const direct = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SECRET_KEY");
  if (direct) return direct;
  try {
    const all = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    return (all.default ?? Object.values(all)[0]) as string | undefined;
  } catch { return undefined; }
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (origin && !ORIGINS.has(origin)) return reply({ error: "Origin not allowed" }, 403, origin);
  if (req.method === "OPTIONS") return reply({}, 200, origin);
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405, origin);

  const url = Deno.env.get("SUPABASE_URL"), serviceKey = secretKey();
  const ownerAuthUrl = Deno.env.get("OWNER_AUTH_URL"), ownerAuthKey = Deno.env.get("OWNER_AUTH_PUBLISHABLE_KEY");
  if (!url || !serviceKey || !ownerAuthUrl || !ownerAuthKey) return reply({ error: "Admin tools are not configured." }, 503, origin);
  const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

  // 1. Who is calling? Ask the owner page's own auth server.
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return reply({ error: "Sign in on the admin page first." }, 401, origin);
  let email = "";
  // a) A RIDE-SAFE sign-in. Only a Google identity whose email Google itself verified counts, so an account
  //    made any other way with an admin's address is never accepted.
  const own = await admin.auth.getUser(token);
  if (own.data?.user) {
    const mail = String(own.data.user.email ?? "").toLowerCase();
    const google = (own.data.user.identities ?? []).some((i) => i.provider === "google"
      && i.identity_data?.email_verified === true && String(i.identity_data?.email ?? "").toLowerCase() === mail);
    if (!mail || !google) return reply({ error: "Not a RIDE-SAFE admin account." }, 403, origin);
    email = mail;
  } else {
    // b) A sign-in from the DinkyKong owner page.
    const who = await fetch(`${ownerAuthUrl}/auth/v1/user`, { headers: { apikey: ownerAuthKey, authorization: `Bearer ${token}` } });
    if (!who.ok) return reply({ error: "Your admin sign-in has expired. Sign in again." }, 401, origin);
    const user = await who.json();
    email = String(user?.email ?? "").toLowerCase();
    if (!email || !user?.email_confirmed_at) return reply({ error: "Not a RIDE-SAFE admin account." }, 403, origin);
  }
  // 2. Is that email a RIDE-SAFE owner?
  const { data: isAdmin } = await admin.from("app_admins").select("email").eq("email", email).maybeSingle();
  if (!isAdmin) return reply({ error: "Not a RIDE-SAFE admin account." }, 403, origin);

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { /* empty body = list */ }
  const action = String(body.action ?? "list");

  try {
    if (action === "list") {
      await admin.rpc("_lift_expired_bans", { p_only: null });   // timed bans that have run out end here
      await admin.rpc("_expire_driver_access", { p_only: null });   // drivers whose month has ended go offline
      const { data: gifts, error: giftError } = await admin.from("driver_donations")
        .select("id,driver_id,amount,method,reference,receipt_path,status,note,purpose,months_granted,credits_granted,created_at,reviewed_at,reviewed_by").order("created_at", { ascending: false }).limit(100);
      if (giftError) throw giftError;
      const { data: drivers, error } = await admin.from("driver_profiles")
        .select("user_id,status,vehicle_type,trike_police_number,vehicle_desc,phone,license_path,selfie_license_path,selfie_trike_path,submitted_at,reviewed_at,reviewed_by,rejection_reason,suspended_until,ban_permanent,access_until,free_until,promo_used,bargain_credits,rating_avg,rating_count,is_online")
        .neq("status", "draft").order("submitted_at", { ascending: false }).limit(200);
      if (error) throw error;
      const { data: reports, error: reportError } = await admin.from("driver_reports")
        .select("id,trip_id,reporter_id,driver_id,reason,details,status,created_at").order("created_at", { ascending: false }).limit(100);
      if (reportError) throw reportError;
      const ids = [...new Set([...(drivers ?? []).map((d) => d.user_id), ...(reports ?? []).flatMap((r) => [r.reporter_id, r.driver_id]), ...(gifts ?? []).map((g) => g.driver_id)])];
      const { data: people } = ids.length ? await admin.from("profiles").select("id,full_name,avatar_url").in("id", ids) : { data: [] };
      const name = (id: string) => people?.find((p) => p.id === id)?.full_name ?? "Unknown";
      const sign = async (path: string | null) => {
        if (!path) return null;
        const { data } = await admin.storage.from("driver-docs").createSignedUrl(path, 600);   // 10 minutes
        return data?.signedUrl ?? null;
      };
      const out = [];
      for (const d of drivers ?? []) {
        const showDocs = d.status === "pending" || body.docs === d.user_id;   // opened while a decision is needed, or when an admin asks for one driver
        out.push({
          user_id: d.user_id, full_name: name(d.user_id), avatar_url: people?.find((p) => p.id === d.user_id)?.avatar_url ?? null, status: d.status, vehicle_type: d.vehicle_type, trike_police_number: d.trike_police_number,
          vehicle_desc: d.vehicle_desc, phone: d.phone, submitted_at: d.submitted_at, reviewed_at: d.reviewed_at,
          reviewed_by: d.reviewed_by, rejection_reason: d.rejection_reason, suspended_until: d.suspended_until, ban_permanent: d.ban_permanent, access_until: d.access_until, free_until: d.free_until, promo_used: d.promo_used, bargain_credits: d.bargain_credits, rating_avg: d.rating_avg, rating_count: d.rating_count,
          is_online: d.is_online,
          license_url: showDocs ? await sign(d.license_path) : null,
          selfie_license_url: showDocs ? await sign(d.selfie_license_path) : null,
          selfie_trike_url: showDocs ? await sign(d.selfie_trike_path) : null,
        });
      }
      return reply({
        admin: email,
        pending: out.filter((d) => d.status === "pending").length,
        open_reports: (reports ?? []).filter((r) => r.status === "open").length,
        drivers: out,
        reports: (reports ?? []).map((r) => ({ ...r, reporter_name: name(r.reporter_id), driver_name: name(r.driver_id) })),
        // Receipt photos are opened (10-minute link) only while a donation is waiting for a decision.
        donations: await Promise.all((gifts ?? []).map(async (g) => ({
          id: g.id, driver_id: g.driver_id, driver_name: name(g.driver_id), amount: g.amount, method: g.method, reference: g.reference, status: g.status,
          note: g.note, purpose: g.purpose, months_granted: g.months_granted, credits_granted: g.credits_granted,
          // What approving will give: 50 bargain credits, or 1 month (2 if sent during the free first month, once).
          gives: g.purpose === "bargain" ? "50 bargain credits" : (() => {
            const d = (drivers ?? []).find((x) => x.user_id === g.driver_id);
            return d && !d.promo_used && d.free_until && Date.parse(g.created_at) <= Date.parse(d.free_until) ? "2 months (first-month promo)" : "1 month";
          })(),
          created_at: g.created_at, reviewed_at: g.reviewed_at, reviewed_by: g.reviewed_by,
          receipt_url: g.status === "pending" ? await sign(g.receipt_path) : null,
        }))),
      }, 200, origin);
    }

    if (action === "review") {
      const driver = String(body.driver ?? ""), decision = String(body.decision ?? ""), reason = String(body.reason ?? "");
      if (!/^[0-9a-f-]{36}$/.test(driver) || !["approve", "reject", "suspend", "ban"].includes(decision)) return reply({ error: "Invalid request." }, 400, origin);
      // ban: days = timed ban, permanent = true for a permanent ban, neither = suspended until an admin reinstates.
      const days = Number.isInteger(body.days) ? Number(body.days) : null, permanent = body.permanent === true;
      const { error } = decision === "ban"
        ? await admin.rpc("_admin_ban_driver", { p_driver: driver, p_days: permanent ? null : days, p_permanent: permanent, p_reason: reason, p_admin_email: email })
        : await admin.rpc("_admin_review_driver", { p_driver: driver, p_action: decision, p_reason: reason, p_admin_email: email });
      if (error) return reply({ error: error.message }, 400, origin);
      if (decision === "reject") {
        // Retention policy: documents of a rejected application are deleted immediately.
        const { data: files } = await admin.storage.from("driver-docs").list(driver, { limit: 100 });
        if (files?.length) await admin.storage.from("driver-docs").remove(files.map((f) => `${driver}/${f.name}`));
      }
      return reply({ ok: true }, 200, origin);
    }

    if (action === "donation") {
      const id = String(body.id ?? ""), approve = body.approve === true;
      if (!/^[0-9a-f-]{36}$/.test(id)) return reply({ error: "Invalid request." }, 400, origin);
      const { error } = await admin.rpc("_admin_review_donation", { p_id: id, p_approve: approve, p_note: String(body.note ?? ""), p_admin_email: email });
      if (error) return reply({ error: error.message }, 400, origin);
      return reply({ ok: true }, 200, origin);
    }

    if (action === "resolve_report") {
      const id = String(body.id ?? "");
      if (!/^[0-9a-f-]{36}$/.test(id)) return reply({ error: "Invalid request." }, 400, origin);
      const { error } = await admin.from("driver_reports").update({ status: "resolved", resolved_by: email, resolved_at: new Date().toISOString() }).eq("id", id);
      if (error) throw error;
      return reply({ ok: true }, 200, origin);
    }
    return reply({ error: "Unknown action." }, 400, origin);
  } catch (e) {
    console.error("owner-admin failed:", e instanceof Error ? e.message : "unknown");
    return reply({ error: "Something went wrong. Please try again." }, 500, origin);
  }
});
