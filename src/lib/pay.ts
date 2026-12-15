// Where drivers send their monthly donation. Each entry needs its QR image in public/pay/.
// An entry whose image is missing is simply not offered.
export const DONATION_DEFAULT = 50
export const DONATION_MIN = 50
// Both are InstaPay (QR Ph) codes, so either can be scanned from any bank or e-wallet app.
export const PAY_METHODS: { id: 'gcash' | 'gotyme'; label: string; img: string; hint: string }[] = [
  { id: 'gcash', label: 'GCash', img: '/pay/gcash-qr.png', hint: 'Scan with GCash, or with any bank or e-wallet app that reads QR Ph.' },
  { id: 'gotyme', label: 'GoTyme', img: '/pay/gotyme-qr.png', hint: 'Scan with GoTyme, or with any bank or e-wallet app that reads QR Ph.' },
]
export const SHARE_URL = 'https://ride-safe.dinkykong.pro/'
