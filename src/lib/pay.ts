// Where drivers send their monthly donation. Each entry needs its QR image in public/pay/.
// An entry whose image is missing is simply not offered.
export const DONATION_DEFAULT = 50
export const DONATION_MIN = 1               // any amount; 50 is only the example shown
export const BARGAINS_PER_DAY = 20
export const BARGAIN_CREDIT_PACK = 50
// Both are InstaPay (QR Ph) codes, so either can be scanned from any bank or e-wallet app.
export const PAY_METHODS: { id: 'gcash' | 'gotyme'; label: string; img: string; hint: string }[] = [
  { id: 'gcash', label: 'GCash', img: '/pay/gcash-qr.png', hint: 'Scan with GCash, or with any bank or e-wallet app that reads QR Ph.' },
  { id: 'gotyme', label: 'GoTyme', img: '/pay/gotyme-qr.png', hint: 'Scan with GoTyme, or with any bank or e-wallet app that reads QR Ph.' },
]
export const SHARE_URL = 'https://ride-safe.dinkykong.pro/'

/** Bargain offers a driver still has today: 20 free a day (the day starts at midnight in the Philippines), then bought credits. */
export function bargainAllowance(bargains: { driver_id: string; used_credit: boolean; created_at: string }[] | null, driverId: string, credits: number | undefined, now: number) {
  const PH = 8 * 3_600_000
  const dayStart = Math.floor((now + PH) / 86_400_000) * 86_400_000 - PH
  const used = (bargains ?? []).filter(b => b.driver_id === driverId && !b.used_credit && Date.parse(b.created_at) >= dayStart).length
  return { perDay: BARGAINS_PER_DAY, left: Math.max(0, BARGAINS_PER_DAY - used), credits: credits ?? 0 }
}
