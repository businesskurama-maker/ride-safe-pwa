import { useEffect, useState } from 'react'
import { Icon } from './Icons'
import { Modal, useToast } from './ui'

// RIDE-SAFE installs straight from the website (no app store). Chrome, Edge and Samsung Internet announce when
// they are ready to install with this event; it is kept so the Download button can open the browser's own prompt.
interface InstallEvent extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }
let ready: InstallEvent | null = null
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); ready = e as InstallEvent; window.dispatchEvent(new Event('rs-install-ready')) })
window.addEventListener('appinstalled', () => { ready = null; window.dispatchEvent(new Event('rs-install-ready')) })

const installed = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const isAndroid = () => /android/i.test(navigator.userAgent)

/** "Download App": installs RIDE-SAFE on this phone or computer, or shows the few taps needed where the browser has no install prompt. */
export function InstallButton({ className = '', label = 'Download App' }: { className?: string; label?: string }) {
  const toast = useToast()
  const [evt, setEvt] = useState(ready)
  const [help, setHelp] = useState(false)
  useEffect(() => { const sync = () => setEvt(ready); window.addEventListener('rs-install-ready', sync); return () => window.removeEventListener('rs-install-ready', sync) }, [])
  const go = async () => {
    if (!evt || installed()) { setHelp(true); return }
    try {
      await evt.prompt()
      const choice = await evt.userChoice
      if (choice.outcome === 'accepted') toast('RIDE-SAFE is being added to this device')
      ready = null; setEvt(null)
    } catch { setHelp(true) }
  }
  return <>
    <button type="button" className={className} title="Install RIDE-SAFE on this device" onClick={go}><Icon name="download" /><span>{label}</span></button>
    {help && <Modal title="Download RIDE-SAFE" onClose={() => setHelp(false)}>
      <div className="install-help">
        <img src="/icons/icon-192.png" alt="" width={72} height={72} />
        {installed() ? <p><b>RIDE-SAFE is already installed on this device.</b> You are using the installed app now.</p> : <>
          <p className="muted">RIDE-SAFE installs straight from this website. There is nothing to get from an app store, and it is free.</p>
          {isIos() ? <ol>
            <li>Open this page in <b>Safari</b>.</li>
            <li>Tap the <b>Share</b> button (the square with an arrow).</li>
            <li>Tap <b>Add to Home Screen</b>, then <b>Add</b>.</li>
          </ol> : isAndroid() ? <ol>
            <li>Open this page in <b>Chrome</b>.</li>
            <li>Tap the <b>⋮</b> menu at the top right.</li>
            <li>Tap <b>Install app</b> or <b>Add to Home screen</b>, then <b>Install</b>.</li>
          </ol> : <ol>
            <li>Open this page in <b>Chrome</b> or <b>Edge</b>.</li>
            <li>Click the <b>install icon</b> at the right end of the address bar, or open the browser menu.</li>
            <li>Choose <b>Install RIDE-SAFE</b>.</li>
          </ol>}
          <p className="fine">If you do not see the option, the app may already be installed. Look for the RIDE-SAFE icon on your home screen or desktop.</p>
        </>}
      </div>
    </Modal>}
  </>
}
