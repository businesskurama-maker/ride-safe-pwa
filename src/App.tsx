import { useCallback, useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { Auth } from './components/Auth'
import { Avatar } from './components/Avatar'
import { Icon, type IconName } from './components/Icons'
import { ChooseRole, CreateFamily, Orphaned, ProfileSetup } from './components/Onboarding'
import { ToastHost, useToast } from './components/ui'
import { ShareButton } from './components/Share'
import { useAppData, type AppData } from './data'
import { useGeoShare, useInstallPrompt, useNow, useOnline } from './hooks'
import { isConfigured, supabase } from './lib/supabase'
import { ACTIVE_TRIP, ROLE_LABEL } from './lib/types'
import { Chat } from './pages/Chat'
import { DriverPage } from './pages/Driver'
import { FamilyPage } from './pages/Family'
import { LiveMap } from './pages/LiveMap'
import { Rides } from './pages/Rides'
import { Preview } from './pages/Preview'
import { Admin } from './pages/Admin'
import { Intro } from './components/Intro'
import { InstallButton } from './components/Install'
import { ProfileButton } from './components/ProfileCard'
import { Sales } from './pages/Sales'
import { Settings } from './pages/Settings'

type View = 'map' | 'family' | 'chat' | 'rides' | 'sales' | 'settings'
const SHARE_PREF = 'ridesafe_share_on'

const Splash = ({ text }: { text: string }) => <div className="splash"><img src="/icons/logo.png" alt="RIDE-SAFE" /><div className="spinner" /><p>{text}</p></div>

function Shell({ data, session }: { data: AppData; session: Session }) {
  const toast = useToast()
  const online = useOnline()
  const now = useNow()
  const pwa = useInstallPrompt()
  const me = data.profile!
  const isDriver = me.role === 'driver'
  const [view, setView] = useState<View>(isDriver ? 'rides' : 'map')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [installDismissed, setInstallDismissed] = useState(() => sessionStorage.getItem('rs_install_dismissed') === '1')
  const [wantShare, setWantShare] = useState(() => localStorage.getItem(SHARE_PREF) === '1')

  // Children always share when permission allows. Drivers share while online. Others choose.
  const autoStart = me.role === 'child' || (isDriver ? !!data.driverProfile?.is_online : wantShare)
  const geoEnabled = !isDriver || !!data.driverProfile?.is_online
  const geo = useGeoShare(geoEnabled, autoStart, fix => data.patchLocation({ user_id: me.id, sharing: true, latitude: fix.lat, longitude: fix.lng, accuracy_m: fix.accuracy, heading: null, speed_mps: null, updated_at: new Date(fix.at).toISOString() }))
  const startShare = useCallback(() => { localStorage.setItem(SHARE_PREF, '1'); setWantShare(true); geo.start() }, [geo])
  const stopShare = useCallback(async () => {
    localStorage.removeItem(SHARE_PREF); setWantShare(false)
    try { await geo.stop(true); await data.reload(); toast('Location sharing stopped') } catch (e) { toast((e as Error).message, 'error') }
  }, [geo, data, toast])
  const geoForUi = { ...geo, start: startShare }

  async function signOut() {
    try { if (me.role !== 'child' && !isDriver && geo.status !== 'idle') await geo.stop(true) } catch { /* signing out anyway */ }
    await supabase.auth.signOut()
  }

  const myActiveTrip = data.trips.some(t => ACTIVE_TRIP.includes(t.status) && (t.rider_id === me.id || t.driver_id === me.id))
  const nav: { id: View; label: string; icon: IconName; badge?: boolean }[] = isDriver
    ? [{ id: 'rides', label: 'Drive', icon: 'trike', badge: myActiveTrip }, { id: 'sales', label: 'Sales', icon: 'chart' }, { id: 'settings', label: 'Settings', icon: 'settings' }]
    : [{ id: 'map', label: 'Live Map', icon: 'map' }, { id: 'family', label: 'My Family', icon: 'family' }, { id: 'chat', label: 'Chat', icon: 'chat' },
       { id: 'rides', label: 'Rides', icon: 'trike', badge: myActiveTrip }, { id: 'settings', label: 'Settings', icon: 'settings' }]
  const title = nav.find(n => n.id === view)?.label ?? ''
  const go = (v: View) => { setView(v); if (v !== 'map') setSelectedId(null) }

  return (
    <div className="shell">
      <aside className="sidebar" aria-label="Main navigation">
        <div className="brand"><img className="brand-full" src="/icons/logo.png" alt="RIDE-SAFE" /><img className="brand-mark" src="/icons/emblem.png" alt="RIDE-SAFE" /></div>
        <nav>{nav.map(n => <button key={n.id} className={view === n.id ? 'on' : ''} aria-current={view === n.id ? 'page' : undefined} onClick={() => go(n.id)}>
          <Icon name={n.icon} /><span>{n.label}</span>{n.badge && <i className="badge" aria-label="Active ride" />}</button>)}
          <ShareButton className="share-nav" label="Share App" />
          <InstallButton className="share-nav install-nav" label="Download App" /></nav>
        <div className="sidebar-foot">
          <ProfileButton data={data} onSignOut={signOut} onEdit={() => go('settings')} className="in-sidebar" />
          <small className="credit">Created by DinkyKong Suite</small>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <ShareButton className="in-topbar" />
          <img className="topbar-mark" src="/icons/emblem.png" alt="RIDE-SAFE" />
          <h1>{title}</h1>
          <span className={`net ${online ? 'on' : 'off'}`}><Icon name={online ? 'shield' : 'wifiOff'} size={14} />{online ? 'Private' : 'Offline'}</span>
          <ProfileButton data={data} onSignOut={signOut} onEdit={() => go('settings')} className="in-topbar" />
        </header>

        {!online && <div className="banner offline" role="status"><Icon name="wifiOff" size={16} />You are offline. Locations and messages may be delayed until the connection returns. Positions shown are the last ones received.</div>}
        {data.error && online && <div className="banner error" role="alert"><Icon name="alert" size={16} />{data.error}<button className="link inline" onClick={() => data.reload()}>Retry</button></div>}
        {pwa.canInstall && !installDismissed && <div className="banner install"><Icon name="download" size={16} />Install RIDE-SAFE on this phone for one-tap access.
          <button className="btn primary small" onClick={pwa.install}>Install</button>
          <button className="icon-btn" aria-label="Dismiss" onClick={() => { sessionStorage.setItem('rs_install_dismissed', '1'); setInstallDismissed(true) }}><Icon name="x" size={16} /></button></div>}

        <main className="content">
          {view === 'map' && <LiveMap data={data} geo={geoForUi} now={now} selectedId={selectedId} onSelect={setSelectedId} onStopSharing={stopShare} onOpenTrip={() => go('rides')} onOpenFamily={() => go('family')} />}
          {view === 'family' && <FamilyPage data={data} now={now} onLocate={id => { setSelectedId(id); setView('map') }} />}
          {view === 'chat' && <Chat data={data} online={online} />}
          {view === 'rides' && (isDriver ? <DriverPage data={data} geo={geo} now={now} /> : <Rides data={data} geo={geoForUi} now={now} />)}
          {view === 'sales' && isDriver && <Sales data={data} />}
          {view === 'settings' && <Settings data={data} session={session} geo={geo} onSignOut={signOut} />}
        </main>

        <nav className="tabbar" aria-label="Main navigation">{nav.map(n => <button key={n.id} className={view === n.id ? 'on' : ''} aria-current={view === n.id ? 'page' : undefined} onClick={() => go(n.id)}>
          <Icon name={n.icon} size={22} /><span>{n.label}</span>{n.badge && <i className="badge" />}</button>)}</nav>
      </div>
    </div>
  )
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [booting, setBooting] = useState(true)
  const data = useAppData(session?.user.id)

  useEffect(() => {
    if (!isConfigured) { setBooting(false); return }
    supabase.auth.getSession().then(({ data: s }) => { setSession(s.session); setBooting(false) })
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => setSession(s))
    return () => sub.subscription.unsubscribe()
  }, [])

  // The admin page lives at /admin. Google sign-in always returns to the home page, so the wish to open the
  // admin page is remembered across the sign-in.
  const [adminPage, setAdminPage] = useState(() => window.location.pathname.replace(/\/+$/, '') === '/admin')
  useEffect(() => {
    if (adminPage && !session) sessionStorage.setItem('rs_goto', 'admin')
    else if (session && sessionStorage.getItem('rs_goto') === 'admin') { sessionStorage.removeItem('rs_goto'); window.history.replaceState(null, '', '/admin'); setAdminPage(true) }
  }, [adminPage, session])

  // Opening screen: once per app launch (not again when the app reloads itself for an update, and not on the admin page).
  const [intro, setIntro] = useState(() => {
    if (adminPage || new URLSearchParams(window.location.search).has('preview')) return false
    try { if (sessionStorage.getItem('rs_intro')) return false; sessionStorage.setItem('rs_intro', '1') } catch { /* private mode: just show it */ }
    return true
  })
  const endIntro = useCallback(() => setIntro(false), [])

  let screen
  if (new URLSearchParams(window.location.search).get('preview') === 'map') screen = <Preview />
  else if (!isConfigured) screen = <div className="setup"><div className="card setup-card"><h1>Setup needed</h1><p className="muted">Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to this deployment, then rebuild.</p></div></div>
  else if (booting) screen = <Splash text="Starting RIDE-SAFE…" />
  else if (!session) screen = <Auth />
  else if (adminPage) screen = <Admin session={session} />
  else if (!data.profile) screen = data.loading ? <Splash text="Loading your account…" />
    : <div className="setup"><div className="card setup-card"><h1>Could not load your account</h1><p className="muted">{data.error || 'Please try again.'}</p>
        <button className="btn primary" onClick={() => data.reload()}>Retry</button><button className="link" onClick={() => supabase.auth.signOut()}>Sign out</button></div></div>
  else if (!data.profile.role) screen = <ChooseRole profile={data.profile} onDone={data.reload} />
  else if (!data.profile.onboarded) screen = <ProfileSetup profile={data.profile} onDone={data.reload} />
  else if (data.profile.role === 'parent' && !data.family) screen = <CreateFamily profile={data.profile} onDone={data.reload} />
  else if (data.profile.role === 'child' && !data.family) screen = <Orphaned onDone={data.reload} />
  else screen = <Shell key={data.profile.id + data.profile.role} data={data} session={session} />

  return <ToastHost>{screen}{intro && <Intro onDone={endIntro} />}</ToastHost>
}
