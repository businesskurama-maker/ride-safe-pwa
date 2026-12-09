import type { Role } from './types'

/** Who a map pin represents. Each kind has its own colour and label, matching the RIDE-SAFE pin set. */
export type PinKind = 'trike' | 'motor' | 'child' | 'passenger' | 'parent' | 'sibling'

export const PIN: Record<PinKind, { label: string; color: string; dark: string }> = {
  trike:     { label: 'TRIKE DRIVER',  color: '#1E6BFF', dark: '#0B3FB5' },
  motor:     { label: 'MOTOR DRIVER',  color: '#22B033', dark: '#11701E' },
  child:     { label: 'CHILD',         color: '#FF8A00', dark: '#B5480A' },
  passenger: { label: 'PASSENGER',     color: '#8A3FF0', dark: '#4E1FA3' },
  parent:    { label: 'PARENT',        color: '#E8262E', dark: '#9C1118' },
  sibling:   { label: 'SIBLING',       color: '#00B8A9', dark: '#067068' },
}

export const pinKindForRole = (role: Role | null | undefined, vehicle?: string | null): PinKind =>
  role === 'driver' ? (vehicle === 'motorcycle' ? 'motor' : 'trike')
    : role === 'parent' ? 'parent' : role === 'child' ? 'child' : role === 'sibling' ? 'sibling' : 'passenger'

export const pinKindForRelation = (relation: string): PinKind =>
  relation === 'parent' ? 'parent' : relation === 'sibling' ? 'sibling' : 'child'

export const vehicleName = (v?: string | null) => (v === 'motorcycle' ? 'Single motorcycle' : 'Trike')
export const vehicleNoLabel = (v?: string | null) => (v === 'motorcycle' ? 'Plate no.' : 'Trike no.')

// Small white glyphs for the pin ribbon (24px grid, stroke).
export const PIN_GLYPH: Record<PinKind, string> = {
  trike: '<circle cx="6" cy="17" r="2.5"/><circle cx="18" cy="17" r="2.5"/><path d="M8.5 17h7M4 14V9l3-3h7l2 5h3l1 3M7 6v5h9"/>',
  motor: '<circle cx="5.5" cy="16.5" r="3"/><circle cx="18.5" cy="16.5" r="3"/><path d="M5.5 16.5 9 10h5l4.5 6.500M14 10l-1.500-3H10M16 8h3"/>',
  child: '<circle cx="12" cy="6" r="2.600"/><path d="M5 8l4 4h6l4-4M9 12v8h6v-8"/>',
  passenger: '<circle cx="12" cy="7" r="3"/><circle cx="5" cy="9" r="2"/><circle cx="19" cy="9" r="2"/><path d="M7 20v-4a5 5 0 0 1 10 0v4M2 19v-3a3 3 0 0 1 4-2.800M22 19v-3a3 3 0 0 0-4-2.800"/>',
  parent: '<circle cx="8" cy="6" r="2.800"/><circle cx="17" cy="10" r="2"/><path d="M4 20v-6a4 4 0 0 1 8 0v6M14 20v-4a3 3 0 0 1 6 0v4"/>',
  sibling: '<circle cx="8" cy="8" r="2.600"/><circle cx="16" cy="8" r="2.600"/><path d="M4 20v-4a4 4 0 0 1 8 0v4M12 20v-4a4 4 0 0 1 8 0v4"/>',
}
