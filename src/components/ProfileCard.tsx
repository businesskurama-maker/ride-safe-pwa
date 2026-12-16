import { useState, type FormEvent } from 'react'
import type { AppData } from '../data'
import { rpc } from '../lib/supabase'
import { ROLE_LABEL } from '../lib/types'
import { Icon } from './Icons'
import { Avatar } from './Avatar'
import { Modal, useAction } from './ui'

/** The simple profile everyone has: photo, name, role, contact number and Sign out. Opened from the photo at the top. */
export function ProfileButton({ data, onSignOut, onEdit, className = '' }: { data: AppData; onSignOut: () => void; onEdit: () => void; className?: string }) {
  const me = data.profile!
  const { busy, run } = useAction()
  const [open, setOpen] = useState(false)
  const saved = me.phone ?? data.driverProfile?.phone ?? ''
  const [phone, setPhone] = useState(saved)
  const show = () => { setPhone(saved); setOpen(true) }
  const save = (e: FormEvent) => { e.preventDefault(); run(async () => { await rpc('set_my_phone', { p_phone: phone.trim() }); await data.reload() }, 'Number saved') }
  return <>
    <button type="button" className={`profile-btn ${className}`} aria-label="My profile" title="My profile" onClick={show}>
      <Avatar name={me.full_name} url={me.avatar_url} size={34} /><span className="profile-btn-text"><b>{me.full_name}</b><small>{me.role ? ROLE_LABEL[me.role] : ''}</small></span>
    </button>
    {open && <Modal title="My profile" onClose={() => setOpen(false)}>
      <div className="profile-card">
        <Avatar name={me.full_name} url={me.avatar_url} size={84} />
        <b className="profile-name">{me.full_name}</b>
        <span className="tag">{me.role ? ROLE_LABEL[me.role] : 'No role yet'}</span>
        <form onSubmit={save}>
          <label>Mobile number<input type="tel" inputMode="tel" autoComplete="tel" maxLength={20} placeholder="e.g. 0917 123 4567" value={phone} onChange={e => setPhone(e.target.value)} /></label>
          {phone.trim() !== saved && <button className="btn primary" disabled={busy}>Save number</button>}
          <small className="fine">{me.role === 'driver' ? 'Riders see this number so they can call you about a booking.' : 'Seen by your family circle and by the driver of a ride you book, so they can reach you.'}</small>
        </form>
        <button type="button" className="btn ghost" onClick={() => { setOpen(false); onEdit() }}><Icon name="user" size={17} />Edit name and photo</button>
        <button type="button" className="btn ghost danger" onClick={onSignOut}><Icon name="logout" size={17} />Sign out</button>
      </div>
    </Modal>}
  </>
}
