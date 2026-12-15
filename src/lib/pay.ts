// Where drivers send their monthly donation. Each entry needs its QR image in public/pay/.
// An entry whose image is missing is simply not offered.
export const DONATION_DEFAULT = 50
export const DONATION_MIN = 50
export const PAY_METHODS: { id: 'instapay' | 'gcash'; label: string; img: string; hint: string }[] = [
  { id: 'instapay', label: 'InstaPay / QR Ph', img: '/pay/instapay-qr.png', hint: 'Scan with any bank or e-wallet app, including GCash and Maya.' },
  { id: 'gcash', label: 'GCash', img: '/pay/gcash-qr.png', hint: 'Scan with the GCash app.' },
]
export const SHARE_URL = 'https://ride-safe.dinkykong.pro/'
