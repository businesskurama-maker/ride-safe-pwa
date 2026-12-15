import { useEffect, useState } from 'react'

export const INTRO_MS = 6000
const ROUTE = 'M24 64 C 70 18, 112 86, 160 50 S 250 14, 296 36'

/** Opening screen: the logo, then a loading bar drawn as a map route from A to B with the trike riding along it.
 *  It stays for 6 seconds while the app loads underneath, then fades away. Shown once per app launch. */
export function Intro({ onDone }: { onDone: () => void }) {
  const [leaving, setLeaving] = useState(false)
  useEffect(() => {
    const out = setTimeout(() => setLeaving(true), INTRO_MS - 450)
    const end = setTimeout(onDone, INTRO_MS)
    return () => { clearTimeout(out); clearTimeout(end) }
  }, [onDone])
  return (
    <div className={`intro ${leaving ? 'leaving' : ''}`} role="status" aria-label="RIDE-SAFE is loading">
      <img className="intro-logo" src="/icons/logo.png" alt="RIDE-SAFE" />
      <svg className="intro-route" viewBox="0 0 320 100" aria-hidden="true">
        <defs><linearGradient id="intro-line" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stopColor="#19B5FE" /><stop offset="1" stopColor="#FF8A1F" /></linearGradient></defs>
        <path className="intro-road" d={ROUTE} />
        <path className="intro-dash" d={ROUTE} />
        <path className="intro-go" d={ROUTE} pathLength={100} />
        <g className="intro-stop a"><circle cx="24" cy="64" r="11" /><text x="24" y="68.5">A</text></g>
        <g className="intro-stop b"><circle cx="296" cy="36" r="11" /><text x="296" y="40.5">B</text></g>
        <g className="intro-rider"><circle r="17" /><image href="/icons/emblem.png" x="-15" y="-15" width="30" height="30" />
          <animateMotion dur={`${INTRO_MS - 700}ms`} begin="0.25s" fill="freeze" path={ROUTE} calcMode="spline" keyTimes="0;1" keySplines="0.35 0 0.3 1" /></g>
      </svg>
      <p className="intro-text">Finding your safe route…</p>
      <small className="intro-credit">Created by DinkyKong Suite</small>
    </div>
  )
}
