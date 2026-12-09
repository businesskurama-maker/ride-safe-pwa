import { useState, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import type { AppData } from '../data'
import type { GeoShare } from '../hooks'
import { useInstallPrompt } from '../hooks'
import { rpc } from '../lib/supabase'
import { RELATION_LABEL, ROLE_LABEL } from '../lib/types'
import { APP_VERSION } from '../lib/util'
import { Icon } from '../components/Icons'
import { AvatarPicker } from '../components/Onboarding'
import { useAction } from '../components/ui'

const GEO_TEXT: Record<GeoShare['status'], string> = {
  idle: 'Off', starting: 'Starting…', sharing: 'Sharing while the app is open', denied: 'Blocked in device settings',
  unavailable: 'Waiting for GPS signal', unsupported: 'Not supported on this device',
}

export function Settings({ data, session, geo, onSignOut }: { data: AppData; session: Session; geo: GeoShare; onSignOut: () => void }) {
  const { busy, run } = useAction()
  const pwa = useInstallPrompt()
  const me = data.profile!
  const [name, setName] = useState(me.full_name); const [avatar, setAvatar] = useState<string | null>(me.avatar_url)
  const myRelation = data.members.find(m => m.user_id === me.id)?.relation
  const dirty = name.trim() !== me.full_name || avatar !== me.avatar_url
  const save = (e: FormEvent) => { e.preventDefault(); run(async () => { await rpc('update_my_profile', { p_full_name: name.trim(), p_avatar_url: avatar }); await data.reload() }, 'Profile saved') }

  return (
    <div className="page settings-page">
      <form className="card" onSubmit={save}>
        <h3><Icon name="user" size={18} />Account</h3>
        <AvatarPicker name={name} value={avatar} onChange={setAvatar} />
        <label>Full name<input required minLength={2} maxLength={80} value={name} onChange={e => setName(e.target.value)} /></label>
        <dl className="kv">
          <dt>Sign-in</dt><dd>{me.managed ? 'Family code on this phone (no email)' : session.user.email ?? session.user.app_metadata?.provider ?? '—'}</dd>
          <dt>Role</dt><dd>{me.role ? ROLE_LABEL[me.role] : '—'}</dd>
          <dt>Family circle</dt><dd>{data.family ? `${data.family.name}${myRelation ? ` · ${RELATION_LABEL[myRelation]}` : ''}${data.family.owner_id === me.id ? ' · Owner' : ''}` : 'None'}</dd>
        </dl>
        {dirty && <button className="btn primary" disabled={busy}>Save changes</button>}
      </form>

      <section className="card">
        <h3><Icon name="locate" size={18} />Location sharing</h3>
        <dl className="kv"><dt>Status</dt><dd>{GEO_TEXT[geo.status]}</dd>
          {geo.fix && <><dt>GPS accuracy</dt><dd>about {Math.round(geo.fix.accuracy)} m</dd></>}</dl>
        {me.role === 'child'
          ? <p className="muted">Your family manages location sharing, so there is no switch to turn it off here. Your phone's own location permission still applies.</p>
          : <p className="muted">You can start or stop sharing from the Live Map. Stopping removes your position from the map.</p>}
        <h4>How your location is protected</h4>
        <ul className="plain">
          <li><Icon name="shield" size={16} />Only members of your family circle can see your position. A verified driver sees it only during a ride you booked with them.</li>
          <li><Icon name="pin" size={16} />Only your latest position is stored. RIDE-SAFE keeps no movement trail or history.</li>
          <li><Icon name="clock" size={16} />Every position shows when it was last updated. An old position is labelled “Last known”, never “Live”.</li>
        </ul>
        <h4>What a web app cannot do</h4>
        <ul className="plain">
          <li><Icon name="info" size={16} />Location updates only while RIDE-SAFE is open on screen. When the phone is locked, the app is closed, or battery saver pauses the browser, updates stop until it is opened again.</li>
          <li><Icon name="info" size={16} />If location permission is turned off in the phone or browser settings, the app cannot share a position and will say so.</li>
          <li><Icon name="info" size={16} />Emergency messages go to your family chat only. They do not contact emergency services. In danger, call 911.</li>
        </ul>
      </section>

      <section className="card">
        <h3><Icon name="download" size={18} />Install the app</h3>
        {pwa.installed ? <p className="muted">RIDE-SAFE is installed on this device.</p>
          : pwa.canInstall ? <><p className="muted">Add RIDE-SAFE to your home screen for one-tap access.</p><button className="btn primary" onClick={pwa.install}><Icon name="download" size={18} />Install RIDE-SAFE</button></>
          : <p className="muted">{pwa.isIos ? 'On iPhone: tap the Share button in Safari, then “Add to Home Screen”.' : 'Open your browser menu and choose “Install app” or “Add to Home screen”.'}</p>}
      </section>

      <section className="card">
        <h3><Icon name="info" size={18} />About</h3>
        <dl className="kv"><dt>Version</dt><dd>{APP_VERSION}</dd><dt>Created by</dt><dd>DinkyKong Suite</dd><dt>Maps</dt><dd>© OpenStreetMap contributors</dd></dl>
        <p className="fine"><a href="/privacy.html">Privacy Policy</a> · Support: dinkykongsupport@gmail.com</p>
        <button className="btn ghost danger" onClick={onSignOut}><Icon name="logout" size={18} />Sign out</button>
      </section>
    </div>
  )
}
