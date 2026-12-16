export type Role = 'parent' | 'child' | 'sibling' | 'passenger' | 'driver'
export type Relation = 'parent' | 'son' | 'daughter' | 'sibling'

export interface Profile {
  id: string; full_name: string; role: Role | null; avatar_url: string | null
  onboarded: boolean; managed: boolean; created_at: string
  phone?: string | null      // contact number (absent before the profile update)
}
export interface Family { id: string; owner_id: string; name: string; created_at: string }
export interface Member { user_id: string; relation: Relation; joined_at: string; profile?: Pick<Profile, 'id' | 'full_name' | 'avatar_url' | 'role'> }
export interface PairingCode { id: string; member_name: string; relation: Relation; code_hint: string; expires_at: string; used_by: string | null; used_at: string | null; created_at: string }
export interface LocationRow {
  user_id: string; sharing: boolean; latitude: number | null; longitude: number | null
  accuracy_m: number | null; heading: number | null; speed_mps: number | null; updated_at: string
}
export interface FamilyMessage { id: string; family_id: string; sender_id: string; kind: 'message' | 'emergency' | 'quick' | 'system'; body: string; created_at: string }
export interface Template { id: number; kind: 'emergency' | 'quick'; body: string; sort: number }

export type DriverStatus = 'draft' | 'pending' | 'verified' | 'rejected' | 'suspended'
export interface DriverProfile {
  user_id: string; status: DriverStatus; vehicle_type: 'trike' | 'motorcycle'; trike_police_number: string | null; vehicle_desc: string | null
  phone: string | null; rejection_reason: string | null; is_online: boolean
  rating_avg: number | null; rating_count: number; submitted_at: string | null
  suspended_until: string | null; ban_permanent: boolean
  access_until?: string | null          // end of the free month / last donated month (absent before the donations update)
  free_until?: string | null; promo_used?: boolean; bargain_credits?: number      // absent before the bargain-offers update
  license_path: string | null; selfie_license_path: string | null; selfie_trike_path: string | null
}
export interface Donation { id: string; amount: number; method: 'instapay' | 'gcash' | 'gotyme'; reference: string; status: 'pending' | 'approved' | 'rejected'; note: string | null; created_at: string; reviewed_at: string | null; purpose?: 'access' | 'bargain'; months_granted?: number | null; credits_granted?: number | null }
/** A driver's one-time ask for a higher fare on a booking that is still open. */
export interface Bargain { id: string; trip_id: string; driver_id: string; fare: number; status: 'pending' | 'approved' | 'declined'; used_credit: boolean; created_at: string }

export interface DriverCard {
  user_id: string; full_name: string; avatar_url: string | null; vehicle_type: 'trike' | 'motorcycle'; trike_police_number: string | null
  vehicle_desc: string | null; phone: string | null; rating_avg: number | null; rating_count: number
  is_online: boolean; is_trusted: boolean; busy: boolean; safe_rides?: number      // completed rides (absent before the records update)
  latitude: number | null; longitude: number | null; accuracy_m: number | null; updated_at: string | null
}
export type TripStatus = 'requested' | 'accepted' | 'in_progress' | 'completed' | 'declined' | 'cancelled' | 'expired'
export interface Trip {
  id: string; rider_id: string; driver_id: string | null; status: TripStatus
  pickup_lat: number; pickup_lng: number; pickup_label: string
  dest_lat: number; dest_lng: number; dest_label: string; note: string | null
  fare: number | null; fare_set_by: string | null; fare_confirmed: boolean; arrived_confirmed: boolean; suggested_fare: number | null
  created_at: string; accepted_at: string | null; started_at: string | null; ended_at: string | null
}
export interface TripMessage { id: string; trip_id: string; sender_id: string; body: string; created_at: string }
export interface SavedPlace { id: string; kind: 'home' | 'school' | 'work' | 'other'; label: string; latitude: number; longitude: number }
export type PersonLite = Pick<Profile, 'id' | 'full_name' | 'avatar_url' | 'role'>

export const ACTIVE_TRIP: TripStatus[] = ['requested', 'accepted', 'in_progress']
export const RELATION_LABEL: Record<Relation, string> = { parent: 'Parent', son: 'Son', daughter: 'Daughter', sibling: 'Sibling' }
export const ROLE_LABEL: Record<Role, string> = { parent: 'Parent / Guardian', child: 'Child', sibling: 'Sibling', passenger: 'Passenger', driver: 'Driver' }
