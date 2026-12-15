import { useCallback, useEffect, useRef, useState } from 'react'
import { friendly, supabase } from './lib/supabase'
import type { Bargain, Donation, DriverCard, DriverProfile, Family, LocationRow, Member, PairingCode, PersonLite, Profile, SavedPlace, Trip } from './lib/types'

export interface AppData {
  loading: boolean; error: string
  profile: Profile | null; family: Family | null; members: Member[]; codes: PairingCode[]
  locations: LocationRow[]; drivers: DriverCard[]; trips: Trip[]; people: Record<string, PersonLite>
  driverProfile: DriverProfile | null; places: SavedPlace[]; donations: Donation[]
  bargains: Bargain[] | null          // null until the bargain-offers database update is applied
  reload(): Promise<void>
  patchLocation(row: LocationRow): void
}

// The driver row gained columns over time. If the database has not had the newest update yet, read it the old way
// rather than failing (a failed read would wrongly send a verified driver back to the sign-up form).
const DRIVER_COLS = 'user_id,status,vehicle_type,trike_police_number,vehicle_desc,phone,rejection_reason,is_online,rating_avg,rating_count,submitted_at,suspended_until,ban_permanent,license_path,selfie_license_path,selfie_trike_path'
async function driverProfileQuery() {
  const newest = await supabase.from('driver_profiles').select(DRIVER_COLS + ',access_until,free_until,promo_used,bargain_credits').maybeSingle()
  if (!newest.error) return newest
  const full = await supabase.from('driver_profiles').select(DRIVER_COLS + ',access_until').maybeSingle()
  return full.error ? supabase.from('driver_profiles').select(DRIVER_COLS).maybeSingle() : full
}

const EMPTY = { profile: null, family: null, members: [], codes: [], locations: [], drivers: [], trips: [], people: {}, driverProfile: null, places: [], donations: [], bargains: null }

/** Loads everything the signed-in user is allowed to see (RLS decides) and keeps it fresh. */
export function useAppData(userId: string | undefined): AppData {
  const [state, setState] = useState<Omit<AppData, 'reload' | 'patchLocation' | 'loading' | 'error'>>(EMPTY)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const busy = useRef(false)
  const again = useRef(false)
  const lastSig = useRef('')

  const load = useCallback(async () => {
    if (!userId) { lastSig.current = ''; setState(EMPTY); setLoading(false); return }
    if (busy.current) { again.current = true; return }
    busy.current = true
    try {
      const { data: profile, error: pe } = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle()
      if (pe) throw pe
      if (!profile) throw new Error('Your profile is still being created. Please retry in a moment.')
      const isDriver = profile.role === 'driver'
      const ready = !!profile.role && profile.onboarded
      // Bargain offers of the last day (the row policy decides which ones this person may see).
      const bidsLater = supabase.from('trip_bargains').select('id,trip_id,driver_id,fare,status,used_credit,created_at').gte('created_at', new Date(Date.now() - 86_400_000).toISOString()).order('created_at', { ascending: false }).limit(60)
      const [fam, mem, loc, trips, drv, gifts, places, drivers] = await Promise.all([
        supabase.from('families').select('*').maybeSingle(),
        supabase.from('family_members').select('user_id,relation,joined_at'),
        supabase.from('locations').select('*'),
        supabase.from('trips').select('*').order('created_at', { ascending: false }).limit(25),
        isDriver ? driverProfileQuery() : Promise.resolve({ data: null, error: null }),
        isDriver ? supabase.from('driver_donations').select('*').order('created_at', { ascending: false }).limit(8) : Promise.resolve({ data: [], error: null }),
        ready && !isDriver ? supabase.from('saved_places').select('id,kind,label,latitude,longitude').order('created_at') : Promise.resolve({ data: [], error: null }),
        ready && !isDriver ? supabase.rpc('list_drivers') : Promise.resolve({ data: [], error: null }),
      ])
      const bids = await bidsLater
      for (const r of [fam, mem, loc, trips, drv, places, drivers]) if (r.error) throw r.error
      const family = fam.data as Family | null
      const codes = family && family.owner_id === userId
        ? ((await supabase.from('pairing_codes').select('id,member_name,relation,code_hint,expires_at,used_by,used_at,created_at').order('created_at', { ascending: false })).data ?? [])
        : []
      const tripRows = (trips.data ?? []) as Trip[]
      const ids = new Set<string>([userId, ...(mem.data ?? []).map(m => m.user_id), ...tripRows.flatMap(t => [t.rider_id, t.driver_id]).filter((x): x is string => !!x)])
      const { data: persons, error: perr } = await supabase.from('profiles').select('id,full_name,avatar_url,role').in('id', [...ids])
      if (perr) throw perr
      const people: Record<string, PersonLite> = {}
      for (const p of persons ?? []) people[p.id] = p as PersonLite
      const next = {
        profile: profile as Profile, family,
        members: ((mem.data ?? []) as Member[]).map(m => ({ ...m, profile: people[m.user_id] })),
        codes: codes as PairingCode[], locations: (loc.data ?? []) as LocationRow[],
        drivers: (drivers.data ?? []) as DriverCard[], trips: tripRows, people,
        driverProfile: (drv.data ?? null) as DriverProfile | null, places: (places.data ?? []) as SavedPlace[],
        donations: (gifts.error ? [] : gifts.data ?? []) as Donation[],
        bargains: bids.error ? null : (bids.data ?? []) as Bargain[],   // table is absent until the donations update is applied
      }
      // Most refreshes find nothing new; skipping them avoids re-rendering the whole app (and the map).
      const sig = JSON.stringify(next)
      if (sig !== lastSig.current) { lastSig.current = sig; setState(next) }
      setError('')
    } catch (e) {
      setError(friendly((e as Error).message))
    } finally {
      busy.current = false; setLoading(false)
      if (again.current) { again.current = false; load() }
    }
  }, [userId])

  useEffect(() => { setLoading(true); load() }, [load])

  const patchLocation = useCallback((row: LocationRow) => {
    lastSig.current = ''
    setState(s => {
      const old = s.locations.find(l => l.user_id === row.user_id)
      if (old && old.latitude === row.latitude && old.longitude === row.longitude && old.sharing === row.sharing && old.accuracy_m === row.accuracy_m && Date.parse(row.updated_at) - Date.parse(old.updated_at) < 20000) return s
      return { ...s, locations: [...s.locations.filter(l => l.user_id !== row.user_id), row] }
    })
  }, [])

  // Realtime (authorised per row by RLS) with a visibility-aware polling fallback.
  useEffect(() => {
    if (!userId) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const soon = () => { if (timer) return; timer = setTimeout(() => { timer = null; load() }, 400) }
    const channel = supabase.channel('rs-data-' + userId)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'locations' }, payload => {
        if (payload.eventType === 'DELETE') soon(); else patchLocation(payload.new as LocationRow)
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'family_members' }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'trips' }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'driver_profiles' }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'driver_donations' }, soon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'trip_bargains' }, soon)
      .subscribe()
    const poll = setInterval(() => { if (document.visibilityState === 'visible' && navigator.onLine) load() }, 25000)
    const onBack = () => { if (document.visibilityState === 'visible') load() }
    window.addEventListener('online', onBack); document.addEventListener('visibilitychange', onBack)
    return () => {
      if (timer) clearTimeout(timer); clearInterval(poll); supabase.removeChannel(channel)
      window.removeEventListener('online', onBack); document.removeEventListener('visibilitychange', onBack)
    }
  }, [userId, load, patchLocation])

  // During a ride positions are refreshed every 3 seconds as well, so a parent watching the trip never
  // depends on the live channel alone.
  const tripLive = state.trips.some(t => t.status === 'accepted' || t.status === 'in_progress')
  useEffect(() => {
    if (!userId || !tripLive) return
    const timer = setInterval(async () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return
      const { data: rows } = await supabase.from('locations').select('*')
      for (const row of (rows ?? []) as LocationRow[]) patchLocation(row)
    }, 3000)
    return () => clearInterval(timer)
  }, [userId, tripLive, patchLocation])

  return { ...state, loading, error, reload: load, patchLocation }
}
