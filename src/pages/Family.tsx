import { useState, type FormEvent } from 'react'
import type { AppData } from '../data'
import { rpc } from '../lib/supabase'
import { RELATION_LABEL, ROLE_LABEL, type Relation } from '../lib/types'
import { formatCode, timeAgo } from '../lib/util'
import { Avatar } from '../components/Avatar'
import { Icon } from '../components/Icons'
import { JoinWithCode } from '../components/Onboarding'
import { circlePeople, Modal, StatePill, useAction, useToast, type CirclePerson } from '../components/ui'

const RELATIONS: { value: Relation; label: string }[] = [
  { value: 'son', label: 'Son' }, { value: 'daughter', label: 'Daughter' }, { value: 'sibling', label: 'Sibling' }, { value: 'parent', label: 'Parent / Guardian' },
]

export function FamilyPage({ data, now, onLocate }: { data: AppData; now: number; onLocate: (id: string) => void }) {
  const toast = useToast()
  const { busy, run } = useAction()
  const me = data.profile!, family = data.family
  const isOwner = !!family && family.owner_id === me.id
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState(''); const [relation, setRelation] = useState<Relation>('son')
  const [newCode, setNewCode] = useState<{ code: string; name: string } | null>(null)
  const [viewing, setViewing] = useState<CirclePerson | null>(null)
  const [removing, setRemoving] = useState<CirclePerson | null>(null)

  if (!family) return (
    <div className="page narrow"><div className="card empty-card">
      <Icon name="family" size={30} /><h2>My Family</h2>
      <p className="muted">You are not in a family circle yet. Enter the pairing code from the family owner to join, see each other on the map and use the family chat.</p>
      <JoinWithCode onDone={data.reload} />
    </div></div>
  )

  const circle = circlePeople(data, now)
  const pending = data.codes.filter(c => !c.used_by && new Date(c.expires_at).getTime() > now)

  async function createCode(e: FormEvent) {
    e.preventDefault()
    await run(async () => {
      const code = await rpc<string>('create_pairing_code', { p_name: name.trim(), p_relation: relation })
      setNewCode({ code, name: name.trim() }); setAdding(false); setName(''); await data.reload()
    })
  }
  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); toast('Code copied') } catch { toast('Copy is unavailable. Write the code down.', 'error') }
  }

  return (
    <div className="page family-page">
      <div className="page-head">
        <div><span className="kicker">PRIVATE FAMILY CIRCLE</span><h1>{family.name}</h1>
          <p className="muted">{circle.length} linked {circle.length === 1 ? 'person' : 'people'} · joined by pairing code only</p></div>
        {isOwner && <button className="btn primary" onClick={() => setAdding(true)}><Icon name="plus" size={18} />Add Family Member</button>}
      </div>

      <div className="family-grid">
      <section className="card fill-card">
        <header><h3>Members</h3><span className="count">{circle.length}</span></header>
        <div className="directory">
          {circle.map(c => (
            <div className="dir-row" key={c.member.user_id}>
              <Avatar name={c.name} url={c.member.profile?.avatar_url} label={c.label} color={c.color} size={44} />
              <div className="dir-main">
                <b>{c.name}{c.member.user_id === me.id && <span className="you">You</span>}</b>
                <small>{RELATION_LABEL[c.member.relation]}{family.owner_id === c.member.user_id ? ' · Owner' : ''}</small>
              </div>
              <div className="dir-status">
                <StatePill state={c.state} />
                <small>{c.state === 'off' ? 'No position shared' : `Updated ${timeAgo(c.updatedAt, now)}`}{c.accuracy != null && c.state !== 'off' ? ` · ±${Math.round(c.accuracy)} m` : ''}</small>
              </div>
              <div className="dir-actions">
                {c.state !== 'off' && <button className="icon-btn" aria-label={`Show ${c.name} on the map`} onClick={() => onLocate(c.member.user_id)}><Icon name="locate" size={18} /></button>}
                <button className="icon-btn" aria-label={`View ${c.name}'s profile`} onClick={() => setViewing(c)}><Icon name="user" size={18} /></button>
                {isOwner && c.member.user_id !== me.id && <button className="icon-btn danger" aria-label={`Remove ${c.name}`} onClick={() => setRemoving(c)}><Icon name="trash" size={18} /></button>}
              </div>
            </div>
          ))}
        </div>
      </section>

      {isOwner && <section className="card fill-card">
        <header><h3>Pairing codes waiting</h3><span className="count">{pending.length}</span></header>
        {!pending.length && <p className="muted">No unused codes. Tap <b>Add Family Member</b> to create one.</p>}
        <div className="directory">{pending.map(c => (
          <div className="dir-row code-row" key={c.id}>
            <span className="code-chip">••••-{c.code_hint}</span>
            <div className="dir-main"><b>{c.member_name}</b><small>{RELATION_LABEL[c.relation]} · expires {new Date(c.expires_at).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })}</small></div>
            <button className="icon-btn danger" disabled={busy} aria-label="Delete this code" onClick={() => run(async () => { await rpc('delete_pairing_code', { p_id: c.id }); await data.reload() }, 'Code deleted')}><Icon name="trash" size={18} /></button>
          </div>
        ))}</div>
        <p className="fine">For safety a code is shown only once, when you create it. If it was lost, delete it and create a new one.</p>
      </section>}

      {!isOwner && me.role !== 'child' && <section className="card">
        <h3>Leave this family circle</h3>
        <p className="muted">Your family will stop seeing your location and you will lose access to the family chat.</p>
        <button className="btn ghost danger" disabled={busy} onClick={() => { if (window.confirm('Leave this family circle?')) run(async () => { await rpc('leave_family'); await data.reload() }) }}>Leave family circle</button>
      </section>}
      </div>

      {adding && <Modal title="Add Family Member" onClose={() => setAdding(false)}>
        <form onSubmit={createCode}>
          <label>Their name<input required minLength={2} maxLength={80} value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Maya Rivera" autoFocus /></label>
          <span className="label">Relationship</span>
          <div className="choice-grid">
            {RELATIONS.map(r => <button type="button" key={r.value} className={relation === r.value ? 'on' : ''} aria-pressed={relation === r.value} onClick={() => setRelation(r.value)}>{r.label}</button>)}
          </div>
          <div className="note"><Icon name="shield" size={16} />You will get a 16-character code that works once and expires in 7 days. They enter it on their own phone.</div>
          <button className="btn primary" disabled={busy}>{busy ? 'Creating…' : 'Generate pairing code'}</button>
        </form>
      </Modal>}

      {newCode && <Modal title={`Code for ${newCode.name}`} onClose={() => setNewCode(null)}>
        <p className="muted">On their own phone: open RIDE-SAFE → <b>I'm a Child</b> (or sign in and choose <b>I have a family code</b>) → enter this code.</p>
        <div className="big-code" aria-label="Pairing code">{formatCode(newCode.code)}</div>
        <button className="btn primary" onClick={() => copy(formatCode(newCode.code))}><Icon name="copy" size={18} />Copy code</button>
        <p className="fine">This code will not be shown again. Share it privately. It works once and expires in 7 days.</p>
      </Modal>}

      {viewing && <Modal title="Family member" onClose={() => setViewing(null)}>
        <div className="profile-view">
          <Avatar name={viewing.name} url={viewing.member.profile?.avatar_url} label={viewing.label} color={viewing.color} size={84} />
          <h3>{viewing.name}</h3>
          <dl>
            <dt>Relationship</dt><dd>{RELATION_LABEL[viewing.member.relation]}</dd>
            <dt>Account</dt><dd>{viewing.member.profile?.role ? ROLE_LABEL[viewing.member.profile.role] : '—'}</dd>
            <dt>Joined</dt><dd>{new Date(viewing.member.joined_at).toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' })}</dd>
            <dt>Location</dt><dd><StatePill state={viewing.state} /></dd>
            <dt>Last update</dt><dd>{viewing.updatedAt ? `${timeAgo(viewing.updatedAt, now)}${viewing.accuracy != null ? ` · ±${Math.round(viewing.accuracy)} m` : ''}` : 'None'}</dd>
          </dl>
        </div>
      </Modal>}

      {removing && <Modal title={`Remove ${removing.name}?`} tone="danger" onClose={() => setRemoving(null)}>
        <p><b>{removing.name}</b> will immediately lose access to this family, the map and the chat. Their last location, their messages in this chat and their pairing code are deleted. This cannot be undone.</p>
        <div className="row">
          <button className="btn ghost" onClick={() => setRemoving(null)}>Cancel</button>
          <button className="btn danger" disabled={busy} onClick={() => run(async () => { await rpc('remove_family_member', { p_user: removing.member.user_id }); setRemoving(null); await data.reload() }, `${removing.name} was removed`)}>
            <Icon name="trash" size={18} />{busy ? 'Removing…' : 'Remove from family'}
          </button>
        </div>
      </Modal>}
    </div>
  )
}
