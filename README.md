# RIDE-SAFE

Private family location safety with verified trike drivers. A PWA created by **DinkyKong Suite**.

- **Live:** https://ride-safe.dinkykong.pro
- **Repository:** businesskurama-maker/ride-safe-pwa
- **Stack:** Vite + React + TypeScript · Supabase (Auth, Postgres, Realtime, Storage, Edge Functions) · Leaflet + OpenStreetMap data (dark vector tiles from OpenFreeMap, drawn with MapLibre GL) · Vercel
- **Reference app:** rebuilt from `chi-kurama-dev/werfam-pwa` (which is not modified and shares no database or credentials with this project).

## What it does

| Area | Summary |
|---|---|
| Accounts | Google, Facebook or email sign-in. Roles: Parent, Child, Sibling, Passenger, Driver. |
| Child pairing | Parent generates a 16-character single-use code (7-day expiry). The child enters it on their own phone — no email or password. Only a SHA-256 of the code is stored. |
| Live map | `watchPosition()` with writes throttled to one per 5 s and a 20 s heartbeat. Latest position only; no trail. Live / Seen recently / Last known / Not sharing. |
| Overlapping markers | People at the same spot are fanned out in screen pixels with connector lines to the real position; recomputed on zoom; database coordinates are never changed. |
| Family chat | Realtime group chat per family, 10 emergency templates and 10 quick messages (one tap). |
| Rides | Rider picks an online verified driver on the map, the driver accepts, fare is agreed in the booking chat (cash). Family sees the live trip. Arrived-safely confirmation, rating, report, trusted drivers, saved places. |
| Driver verification | Driver uploads licence, selfie with licence and selfie with trike police number to a private bucket. DinkyKong admins approve from `dinkykong.pro/owner/`. |

## Run locally

```bash
npm install
cp .env.example .env      # fill in the publishable key only
npm run dev
```

## Database

Run on a **new, empty** Supabase project, in order, in the SQL editor:

1. `supabase/migrations/001_core_family.sql`
2. `supabase/migrations/002_drivers_trips.sql`

Then deploy the two Edge Functions in `supabase/functions/` with JWT verification **off** (see `supabase/config.toml`):

- `pair-code-login` — code-only child sign-in.
- `owner-admin` — driver approvals for the owner page. Needs the secrets `OWNER_AUTH_URL` and `OWNER_AUTH_PUBLISHABLE_KEY` (the owner page's Supabase project URL and publishable key).

Every table has Row Level Security. Browsers can only read rows the policies allow and can only change data through `SECURITY DEFINER` functions that check `auth.uid()`. Functions whose name starts with `_` are callable by the service role only.

## Tests

```bash
npm test          # marker-overlap layout + GPS/status/code helpers (node:test via tsx)
npm run test:db   # ~100 role-by-role security checks on a throwaway local Postgres (needs PostgreSQL 16 installed, run as root)
```

`test:db` covers: invalid / expired / reused pairing codes, cross-family isolation of locations and chat, children unable to stop sharing, drivers unable to self-verify, driver documents hidden from riders, a driver seeing a rider only during an accepted trip, and loss of access after removal.

## Data retention

- Latest position only. Stopping sharing clears the stored coordinates.
- Removing a family member deletes their last position, device binding, pairing code and their messages in that family chat, and ends the sessions of a code-only account.
- Driver documents are deleted when an application is rejected.

## Limits you should know

- **No background tracking.** A PWA only reports location while it is open on screen. Locked phone, closed app, battery saver or revoked permission stop updates; the last real position is then shown as "Last known" with its time.
- A browser cannot prove two phones are different devices. Code-only accounts are bound to a random secret stored in that browser; clearing browser data requires a new code from the parent.
- Emergency messages are ordinary family-chat messages. Nothing contacts emergency services and there are no push or SMS notifications.
- GPS accuracy and authenticity are not guaranteed.
- Free tiers: Supabase Free (2 projects, 500 MB database, 1 GB storage, pauses after a week of inactivity), Vercel Hobby (personal, non-commercial use), OpenStreetMap tiles (fair use, no bulk loading). Facebook sign-in is limited to test users until Meta approves the app.

## Environment

| Variable | Where | Notes |
|---|---|---|
| `VITE_SUPABASE_URL` | Vercel + `.env` | Project URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Vercel + `.env` | Publishable key only. Never a service-role key. |
