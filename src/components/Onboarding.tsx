import { useState, type FormEvent } from 'react'
import { blobToDataUrl, resizeImage, rpc, supabase } from '../lib/supabase'
import type { Profile, Role } from '../lib/types'
import { formatCode, isCompleteCode, normalizeCode } from '../lib/util'
import { Avatar } from './Avatar'
import { Icon, type IconName } from './Icons'

const signOut = () => supabase.auth.signOut()

function Frame({ step, title, lead, children }: { step: string; title: string; lead: string; children: React.ReactNode }) {
  return (
    <div className="setup">
      <img src="/icons/emblem.png" alt="" className="setup-emblem" />
      <div className="card setup-card">
        <span className="kicker">{step}</span>
        <h1>{title}</h1>
        <p className="muted">{lead}</p>
        {children}
        <button className="link" onClick={signOut}>Sign out</button>
      </div>
    </div>
  )
}

/** Join-with-code form, reused in onboarding and on the My Family page. */
export function JoinWithCode({ onDone, cta = 'Join family circle' }: { onDone: () => Promise<void> | void; cta?: string }) {
  const [code, setCode] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState('')
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('')
    try { await rpc('redeem_pairing_code', { p_code: normalizeCode(code) }); await onDone() }
    catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }
  return (
    <form onSubmit={submit}>
      <label>Family code
        <input className="code-input" required autoCapitalize="characters" autoComplete="one-time-code" spellCheck={false}
          placeholder="XXXX-XXXX-XXXX-XXXX" value={formatCode(code)} onChange={e => setCode(normalizeCode(e.target.value))} />
      </label>
      {error && <div className="note error" role="alert">{error}</div>}
      <button className="btn primary" disabled={busy || !isCompleteCode(code)}>{busy ? 'Checking…' : cta}</button>
    </form>
  )
}

const ROLES: { role: Role; icon: IconName; title: string; text: string }[] = [
  { role: 'parent', icon: 'family', title: 'Parent / Guardian', text: 'Create a private family circle and add your children.' },
  { role: 'passenger', icon: 'user', title: 'Passenger', text: 'Book verified trike drivers and share your trips.' },
  { role: 'driver', icon: 'trike', title: 'Driver', text: 'Get verified by DinkyKong and accept ride requests.' },
]

export function ChooseRole({ profile, onDone }: { profile: Profile; onDone: () => Promise<void> }) {
  const [role, setRole] = useState<Role | 'code' | null>(null)
  const [name, setName] = useState(profile.full_name === 'Member' ? '' : profile.full_name)
  const [busy, setBusy] = useState(false); const [error, setError] = useState('')
  async function submit(e: FormEvent) {
    e.preventDefault(); if (!role || role === 'code') return
    setBusy(true); setError('')
    try { await rpc('complete_onboarding', { p_role: role, p_full_name: name.trim() }); await onDone() }
    catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }
  return (
    <Frame step="STEP 1 OF 2" title="How will you use RIDE-SAFE?" lead="Choose once. This sets up the right tools for you.">
      <div className="role-grid">
        {ROLES.map(r => (
          <button key={r.role} type="button" className={`role-card ${role === r.role ? 'on' : ''}`} onClick={() => setRole(r.role)} aria-pressed={role === r.role}>
            <Icon name={r.icon} size={24} /><b>{r.title}</b><span>{r.text}</span>
          </button>
        ))}
        <button type="button" className={`role-card ${role === 'code' ? 'on' : ''}`} onClick={() => setRole('code')} aria-pressed={role === 'code'}>
          <Icon name="key" size={24} /><b>I have a family code</b><span>Join as a child, sibling or second parent.</span>
        </button>
      </div>
      {role === 'code' && <JoinWithCode onDone={onDone} />}
      {role && role !== 'code' && <form onSubmit={submit}>
        <label>Your full name<input required minLength={2} maxLength={80} autoComplete="name" value={name} onChange={e => setName(e.target.value)} /></label>
        {error && <div className="note error" role="alert">{error}</div>}
        <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Continue'}</button>
      </form>}
    </Frame>
  )
}

export function AvatarPicker({ name, value, onChange }: { name: string; value: string | null; onChange: (v: string | null) => void }) {
  const [error, setError] = useState('')
  async function pick(file?: File) {
    if (!file) return
    try { setError(''); onChange(await blobToDataUrl(await resizeImage(file, 160, 20_000))) }
    catch (e) { setError((e as Error).message) }
  }
  return (
    <div className="avatar-picker">
      <Avatar name={name} url={value} size={72} />
      <div>
        <label className="btn ghost small"><Icon name="camera" size={16} /> {value ? 'Change photo' : 'Add a photo'}
          <input type="file" accept="image/*" hidden onChange={e => pick(e.target.files?.[0])} />
        </label>
        {value && <button type="button" className="link" onClick={() => onChange(null)}>Use initials</button>}
        {error && <div className="note error">{error}</div>}
      </div>
    </div>
  )
}

export function ProfileSetup({ profile, onDone }: { profile: Profile; onDone: () => Promise<void> }) {
  const [name, setName] = useState(profile.full_name === 'Member' ? '' : profile.full_name)
  const [avatar, setAvatar] = useState<string | null>(profile.avatar_url)
  const [agree, setAgree] = useState(false)
  const [busy, setBusy] = useState(false); const [error, setError] = useState('')
  const isChild = profile.role === 'child'
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('')
    try { await rpc('update_my_profile', { p_full_name: name.trim(), p_avatar_url: avatar }); await onDone() }
    catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }
  return (
    <Frame step="CODE ACCEPTED" title="Complete your profile" lead="This is how your family will see you on the map and in chat.">
      <form onSubmit={submit}>
        <AvatarPicker name={name} value={avatar} onChange={setAvatar} />
        <label>Your full name<input required minLength={2} maxLength={80} autoComplete="name" value={name} onChange={e => setName(e.target.value)} /></label>
        <label className="check"><input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} />
          <span>{isChild
            ? 'This is my own phone. My family can see my location while this app is open and location permission is allowed.'
            : 'I understand my family circle can see my location while I am sharing it.'}</span>
        </label>
        {error && <div className="note error" role="alert">{error}</div>}
        <button className="btn primary" disabled={busy || !agree}>{busy ? 'Saving…' : 'Enter RIDE-SAFE'}</button>
      </form>
    </Frame>
  )
}

export function CreateFamily({ profile, onDone }: { profile: Profile; onDone: () => Promise<void> }) {
  const [name, setName] = useState(`${profile.full_name.split(' ').slice(-1)[0]} Family`)
  const [busy, setBusy] = useState(false); const [error, setError] = useState('')
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('')
    try { await rpc('create_family', { p_name: name.trim() }); await onDone() }
    catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }
  return (
    <Frame step="STEP 2 OF 2" title="Create your family circle" lead="Only people you add with a pairing code can join. You can add members right after this.">
      <form onSubmit={submit}>
        <label>Family circle name<input required minLength={2} maxLength={55} value={name} onChange={e => setName(e.target.value)} /></label>
        {error && <div className="note error" role="alert">{error}</div>}
        <button className="btn primary" disabled={busy}>{busy ? 'Creating…' : 'Create family circle'}</button>
      </form>
    </Frame>
  )
}

export function Orphaned({ onDone }: { onDone: () => Promise<void> }) {
  return (
    <Frame step="NOT IN A FAMILY CIRCLE" title="Ask your parent for a new code" lead="This phone is no longer linked to a family circle. Enter a new code from your parent to rejoin.">
      <JoinWithCode onDone={onDone} cta="Rejoin my family" />
    </Frame>
  )
}
