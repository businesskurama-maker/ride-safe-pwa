// RIDE-SAFE: code-only sign-in for a child's own phone.
// The 16-character pairing code is validated and redeemed here, on the server, with the service role.
// The browser never sees pairing secrets, and a redeemed code only works again from the phone it was bound to.
import { createClient } from "npm:@supabase/supabase-js@2";

const ORIGINS = new Set((Deno.env.get("ALLOWED_ORIGINS") ??
  "https://ride-safe.dinkykong.pro,https://ride-safe-pwa.vercel.app,http://localhost:5173,http://127.0.0.1:5173")
  .split(",").map((s) => s.trim()).filter(Boolean));

const reply = (body: object, status: number, origin: string | null) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8", "cache-control": "no-store", vary: "Origin",
      ...(origin && ORIGINS.has(origin) ? {
        "access-control-allow-origin": origin,
        "access-control-allow-headers": "authorization, x-client-info, apikey, content-type",
        "access-control-allow-methods": "POST, OPTIONS",
      } : {}),
    },
  });
const sha256 = async (v: string) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v))))
    .map((b) => b.toString(16).padStart(2, "0")).join("");
const GENERIC = "That code is not valid. Check it with your parent, or ask them for a new one.";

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
  if (!url || !serviceKey) return reply({ error: "Sign-in is temporarily unavailable." }, 503, origin);
  const opts = { auth: { autoRefreshToken: false, persistSession: false } };
  const admin = createClient(url, serviceKey, opts);
  const signer = createClient(url, Deno.env.get("SUPABASE_ANON_KEY") ?? serviceKey, opts); // separate client: never mutates admin auth

  let code = "", deviceToken = "";
  try {
    const body = await req.json();
    code = String(body.code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    deviceToken = String(body.deviceToken ?? "").trim().toLowerCase();
  } catch { /* handled below */ }
  if (!/^[A-HJ-NP-Z2-9]{16}$/.test(code) || !/^[a-f0-9]{64}$/.test(deviceToken)) return reply({ error: GENERIC }, 400, origin);

  // Rate limit per network address AND per device: 8 attempts / 15 minutes each.
  const ip = req.headers.get("cf-connecting-ip") || req.headers.get("x-real-ip") ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  for (const key of ["pair-ip:" + await sha256(serviceKey + ip), "pair-dev:" + await sha256(deviceToken)]) {
    const { data: ok, error } = await admin.rpc("_rate_limit", { p_key: key, p_max: 8, p_window: "15 minutes" });
    if (error || !ok) return reply({ error: "Too many attempts. Please wait 15 minutes and try again." }, 429, origin);
  }

  try {
    const { data: row, error: findError } = await admin.from("pairing_codes")
      .select("id, member_name, used_by, expires_at").eq("code_sha256", await sha256(code)).maybeSingle();
    if (findError) throw findError;
    if (!row) return reply({ error: GENERIC }, 400, origin);

    let userId: string, email: string;
    const password = crypto.randomUUID() + crypto.randomUUID();

    if (row.used_by) {
      // Already redeemed: only the phone that redeemed it may sign in again with it.
      const { data: bound } = await admin.from("member_devices").select("token_sha256").eq("user_id", row.used_by).maybeSingle();
      const { data: profile } = await admin.from("profiles").select("managed").eq("id", row.used_by).maybeSingle();
      if (!bound || !profile?.managed || bound.token_sha256 !== await sha256(deviceToken)) {
        return reply({ error: "This code was already used. Ask your parent for a new code." }, 403, origin);
      }
      const { data: found, error: userError } = await admin.auth.admin.getUserById(row.used_by);
      if (userError || !found.user?.email) throw userError ?? new Error("account missing");
      userId = row.used_by; email = found.user.email;
      const { error: rotateError } = await admin.auth.admin.updateUserById(userId, { password });
      if (rotateError) throw rotateError;
    } else {
      if (new Date(row.expires_at).getTime() <= Date.now()) {
        return reply({ error: "This code has expired. Ask your parent for a new code." }, 400, origin);
      }
      email = `child.${crypto.randomUUID().replaceAll("-", "")}@example.com`; // placeholder; never receives mail
      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email, password, email_confirm: true,
        user_metadata: { full_name: row.member_name },
        app_metadata: { managed: "true" },   // not editable by the user
      });
      if (createError || !created.user) throw createError ?? new Error("could not create account");
      userId = created.user.id;
      const { error: claimError } = await admin.rpc("_claim_pairing_code_managed", { p_code: code, p_user: userId, p_device_token: deviceToken });
      if (claimError) {
        await admin.auth.admin.deleteUser(userId).catch(() => {});   // lost a race or code just expired
        return reply({ error: GENERIC }, 400, origin);
      }
    }

    const { data: signedIn, error: signInError } = await signer.auth.signInWithPassword({ email, password });
    if (signInError || !signedIn.session) throw signInError ?? new Error("no session");
    return reply({ access_token: signedIn.session.access_token, refresh_token: signedIn.session.refresh_token }, 200, origin);
  } catch (e) {
    console.error("pair-code-login failed:", e instanceof Error ? e.message : "unknown");
    return reply({ error: "Could not sign in with that code right now. Please try again." }, 500, origin);
  }
});
