import { useEffect, useState, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import type { AppData } from '../data'
import type { GeoShare } from '../hooks'
import { useInstallPrompt } from '../hooks'
import { rpc } from '../lib/supabase'
import { ACTIVE_TRIP, RELATION_LABEL, ROLE_LABEL, type Role } from '../lib/types'
import { APP_VERSION } from '../lib/util'
import { Icon } from '../components/Icons'
import { AvatarPicker } from '../components/Onboarding'
import { Modal, Tabs, useAction } from '../components/ui'

const GEO_TEXT: Record<GeoShare['status'], string> = {
  idle: 'Off', starting: 'Starting…', sharing: 'Sharing while the app is open', denied: 'Blocked in device settings',
  unavailable: 'Waiting for GPS signal', unsupported: 'Not supported on this device',
}
const ROLES: { id: Role; label: string; hint: string }[] = [
  { id: 'parent', label: 'Parent / Guardian', hint: 'Create a family circle and invite your family by code.' },
  { id: 'passenger', label: 'Passenger', hint: 'Book verified drivers and share your trips.' },
  { id: 'driver', label: 'Driver', hint: 'Send your documents, get verified, accept bookings.' },
]
type Tab = 'profile' | 'privacy' | 'app'

export function Settings({ data, session, geo, onSignOut }: { data: AppData; session: Session; geo: GeoShare; onSignOut: () => void }) {
  // Only decides whether the link is shown; the admin page checks the account again on the server.
  const [isAdmin, setIsAdmin] = useState(false)
  useEffect(() => { rpc<boolean>('am_i_admin').then(v => setIsAdmin(v === true)).catch(() => {}) }, [])
  const { busy, run } = useAction()
  const pwa = useInstallPrompt()
  const me = data.profile!
  const [tab, setTab] = useState<Tab>('profile')
  const [name, setName] = useState(me.full_name); const [avatar, setAvatar] = useState<string | null>(me.avatar_url)
  const [newRole, setNewRole] = useState<Role | null>(null)
  const myRelation = data.members.find(m => m.user_id === me.id)?.relation
  const dirty = name.trim() !== me.full_name || avatar !== me.avatar_url
  const savedPhone = me.phone ?? data.driverProfile?.phone ?? ''
  const [phone, setPhone] = useState(savedPhone)
  const savePhone = () => run(async () => { await rpc('set_my_phone', { p_phone: phone.trim() }); await data.reload() }, 'Number saved')
  const save = (e: FormEvent) => { e.preventDefault(); run(async () => { await rpc('update_my_profile', { p_full_name: name.trim(), p_avatar_url: avatar }); await data.reload() }, 'Profile saved') }

  const onTrip = data.trips.some(t => ACTIVE_TRIP.includes(t.status) && (t.rider_id === me.id || t.driver_id === me.id))
  const roleLock = me.managed || me.role === 'child' || me.role === 'sibling' ? 'Your role was set by your family circle. Ask the family owner if it needs to change.'
    : data.family ? (data.family.owner_id === me.id ? 'You own a family circle, so your role stays Parent / Guardian.' : 'Leave your family circle (My Family) before changing your role.')
    : onTrip ? 'Finish or cancel your current booking before changing your role.' : ''
  const changeRole = () => newRole && run(async () => { await rpc('change_my_role', { p_role: newRole }); setNewRole(null); await data.reload() }, `Role changed to ${ROLE_LABEL[newRole]}`)

  return (
    <div className="page settings-page" data-tab={tab}>
      <Tabs value={tab} onChange={setTab} items={[{ id: 'profile', label: 'Profile' }, { id: 'privacy', label: 'Location & privacy' }, { id: 'app', label: 'App' }]} />
      <div className="settings-grid">
        <form className="card set-profile" onSubmit={save}>
          <h3><Icon name="user" size={18} />My profile</h3>
          <AvatarPicker name={name} value={avatar} onChange={setAvatar} />
          <label>Full name<input required minLength={2} maxLength={80} value={name} onChange={e => setName(e.target.value)} /></label>
          {dirty && <button className="btn primary" disabled={busy}>Save name and photo</button>}
          <label>Mobile number<input type="tel" inputMode="tel" autoComplete="tel" maxLength={20} placeholder="e.g. 0917 123 4567" value={phone} onChange={e => setPhone(e.target.value)} /></label>
          {phone.trim() !== savedPhone && <button type="button" className="btn primary" disabled={busy} onClick={savePhone}>Save number</button>}

          <span className="label">Role</span>
          {roleLock
            ? <div className="note"><Icon name="shield" size={16} /><span><b>{me.role ? ROLE_LABEL[me.role] : '—'}.</b> {roleLock}</span></div>
            : <div className="role-choices">
                {ROLES.map(r => <button type="button" key={r.id} className={me.role === r.id ? 'on' : ''} aria-pressed={me.role === r.id} disabled={busy} onClick={() => me.role !== r.id && setNewRole(r.id)}>
                  <b>{r.label}{me.role === r.id && <span className="tag ok">Current</span>}</b><small>{r.hint}</small></button>)}
              </div>}
          <dl className="kv">
            <dt>Sign-in</dt><dd>{me.managed ? 'Family code on this phone (no email)' : session.user.email ?? session.user.app_metadata?.provider ?? '—'}</dd>
            <dt>Family circle</dt><dd>{data.family ? `${data.family.name}${myRelation ? ` · ${RELATION_LABEL[myRelation]}` : ''}${data.family.owner_id === me.id ? ' · Owner' : ''}` : 'None'}</dd>
          </dl>
        </form>

        <section className="card set-privacy">
          <h3><Icon name="locate" size={18} />Location sharing</h3>
          <dl className="kv"><dt>Status</dt><dd>{GEO_TEXT[geo.status]}</dd>
            {geo.fix && <><dt>GPS accuracy</dt><dd>about {Math.round(geo.fix.accuracy)} m</dd></>}</dl>
          <p className="muted">{me.role === 'child' ? "Your family manages location sharing, so there is no switch to turn it off here. Your phone's own location permission still applies."
            : 'Start or stop sharing from the Live Map. Stopping removes your position from the map.'}</p>
          <h4>How your location is protected</h4>
          <ul className="plain">
            <li><Icon name="shield" size={16} />Only your family circle sees your position. A verified driver sees it only during a ride you booked.</li>
            <li><Icon name="pin" size={16} />Only your latest position is stored. No movement trail or history.</li>
            <li><Icon name="clock" size={16} />An old position is labelled “Last known”, never “Live”.</li>
          </ul>
          <h4>What a web app cannot do</h4>
          <ul className="plain">
            <li><Icon name="info" size={16} />Location updates only while RIDE-SAFE is open on screen, not when the phone is locked or the app is closed.</li>
            <li><Icon name="info" size={16} />Emergency messages go to your family chat only. In danger, call 911.</li>
          </ul>
        </section>

        <section className="card set-app">
          <h3><Icon name="download" size={18} />App</h3>
          {pwa.installed ? <p className="muted">RIDE-SAFE is installed on this device.</p>
            : pwa.canInstall ? <button className="btn primary" onClick={pwa.install}><Icon name="download" size={18} />Install RIDE-SAFE</button>
            : <p className="muted">{pwa.isIos ? 'On iPhone: tap Share in Safari, then “Add to Home Screen”.' : 'Open your browser menu and choose “Install app” or “Add to Home screen”.'}</p>}
          <dl className="kv"><dt>Version</dt><dd>{APP_VERSION}</dd><dt>Created by</dt><dd>DinkyKong Suite</dd><dt>Maps</dt><dd>© OpenStreetMap · OpenFreeMap</dd><dt>Support</dt><dd>dinkykongsupport@gmail.com</dd></dl>
          <p className="fine"><a href="/privacy.html">Privacy Policy</a></p>
          {isAdmin && <a className="btn ghost" href="/admin"><Icon name="shield" size={18} />RIDE-SAFE Admin page</a>}
          <button className="btn ghost danger" onClick={onSignOut}><Icon name="logout" size={18} />Sign out</button>
        </section>
      </div>

      {newRole && <Modal title={`Change role to ${ROLE_LABEL[newRole]}?`} onClose={() => setNewRole(null)}>
        <p className="muted">{newRole === 'driver' ? 'You will be asked for your licence and vehicle photos. You can accept bookings after DinkyKong verifies you.'
          : newRole === 'parent' ? 'Next you will create your family circle and invite your family by code.'
          : 'You will be able to book verified drivers. You can join a family circle later with a code.'}
          {me.role === 'driver' && ' You will go offline as a driver; your verification is kept if you switch back.'}</p>
        <div className="row"><button className="btn ghost" onClick={() => setNewRole(null)}>Cancel</button><button className="btn primary" disabled={busy} onClick={changeRole}>{busy ? 'Changing…' : 'Change role'}</button></div>
      </Modal>}
    </div>
  )
}
