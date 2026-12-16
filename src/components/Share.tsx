import { useMemo, useState } from 'react'
import qrcode from 'qrcode-generator'
import { SHARE_URL } from '../lib/pay'
import { Icon } from './Icons'
import { Modal, useToast } from './ui'
import { InstallButton } from './Install'

/** QR code drawn as an SVG (no image file, stays sharp at any size). */
export function QrSvg({ text, size = 240 }: { text: string; size?: number }) {
  const path = useMemo(() => {
    const q = qrcode(0, 'Q'); q.addData(text); q.make()
    const n = q.getModuleCount(); let d = ''
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + 4} ${r + 4}h1v1h-1z`
    return { d, box: n + 8 }      // 4-module quiet zone all round, needed for scanners
  }, [text])
  return (
    <svg className="qr" width={size} height={size} viewBox={`0 0 ${path.box} ${path.box}`} role="img" aria-label={`QR code for ${text}`} shapeRendering="crispEdges">
      <rect width={path.box} height={path.box} fill="#fff" /><path d={path.d} fill="#000" />
    </svg>
  )
}

/** The QR button at the top-left: opens a QR that passengers, parents and drivers can scan to open RIDE-SAFE. */
export function ShareButton({ className = '', label }: { className?: string; label?: string }) {
  const [open, setOpen] = useState(false)
  const toast = useToast()
  const copy = async () => { try { await navigator.clipboard.writeText(SHARE_URL); toast('Link copied') } catch { toast('Copy this link: ' + SHARE_URL) } }
  const share = async () => { try { await navigator.share({ title: 'RIDE-SAFE', text: 'RIDE-SAFE: family location safety and verified drivers.', url: SHARE_URL }) } catch { /* closed by the user */ } }
  return <>
    {label
      ? <button type="button" className={className} title="Share RIDE-SAFE with a QR code" onClick={() => setOpen(true)}><Icon name="qr" /><span>{label}</span></button>
      : <button type="button" className={`qr-btn ${className}`} aria-label="Share RIDE-SAFE with a QR code" title="Share RIDE-SAFE" onClick={() => setOpen(true)}><Icon name="qr" size={20} /></button>}
    {open && <Modal title="Share RIDE-SAFE" onClose={() => setOpen(false)}>
      <div className="share-card-qr">
        <QrSvg text={SHARE_URL} size={236} />
        <b>Scan to open RIDE-SAFE</b>
        <small className="muted">For passengers, parents and drivers. Open the phone camera, point it at the code, and tap the link.</small>
        <code>{SHARE_URL.replace(/^https:\/\//, '').replace(/\/$/, '')}</code>
        <div className="row">
          <button className="btn ghost" onClick={copy}><Icon name="link" size={17} />Copy link</button>
          {'share' in navigator && <button className="btn primary" onClick={share}><Icon name="send" size={17} />Share</button>}
        </div>
        <InstallButton className="btn ghost wide" label="Download App to this device" />
      </div>
    </Modal>}
  </>
}
