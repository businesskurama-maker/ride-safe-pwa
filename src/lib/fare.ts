// Suggested fare for a booking. The rider and driver still agree the final cash fare in the booking chat.
// All numbers are in one place so the rates can be changed without touching the screens.
export const FARE = {
  city: { base: 10, includedKm: 0.16, firstKmRate: 49, afterKmRate: 11 },   // ₱10 covers 0.16 km; then ₱49/km up to 1 km, ₱11/km after
  intercity: { base: 50, includedKm: 1, perKm: 14 },                        // ₱50 covers 1 km; then ₱14/km (one way)
  luggage: 20,
  // RIDE-SAFE is priced a little below the reference rates above: this share is taken off the computed fare.
  discount: 0.10,
  // Rough Tacloban City limits (south-west and north-east corners). A trip with one end outside is "intercity".
  cityBox: { minLat: 11.165, maxLat: 11.345, minLng: 124.93, maxLng: 125.07 },
}

const inCity = (p: { lat: number; lng: number }) =>
  p.lat >= FARE.cityBox.minLat && p.lat <= FARE.cityBox.maxLat && p.lng >= FARE.cityBox.minLng && p.lng <= FARE.cityBox.maxLng

/** The most a driver may ask for a booking: 15% above the suggested fare (same rule as the database). */
export const driverFareCap = (suggested: number | null | undefined) => (suggested ? Math.ceil(Number(suggested) * 1.15) : null)

export interface FareSuggestion { amount: number; kind: 'city' | 'intercity'; km: number }

export function suggestFare(distanceM: number, from: { lat: number; lng: number }, to: { lat: number; lng: number }, luggage = false): FareSuggestion {
  const km = Math.max(0, distanceM) / 1000
  const kind = inCity(from) && inCity(to) ? 'city' : 'intercity'
  let amount: number
  if (kind === 'city') {
    const c = FARE.city
    amount = c.base + Math.max(0, Math.min(km, 1) - c.includedKm) * c.firstKmRate + Math.max(0, km - 1) * c.afterKmRate
  } else {
    const c = FARE.intercity
    amount = c.base + Math.max(0, km - c.includedKm) * c.perKm
  }
  if (luggage) amount += FARE.luggage
  // Rounded down so the suggestion is never above the reference fare; at least 1 peso cheaper once the fare is 10 or more.
  const cheaper = Math.floor(amount * (1 - FARE.discount))
  return { amount: Math.max(1, Math.min(cheaper, Math.round(amount) - (amount >= 10 ? 1 : 0))), kind, km }
}
