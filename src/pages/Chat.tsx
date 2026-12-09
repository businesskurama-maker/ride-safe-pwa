import { useCallback, useEffect, useRef, useState } from 'react'
import type { AppData } from '../data'
import { friendly, rpc, supabase } from '../lib/supabase'
import type { FamilyMessage, Template } from '../lib/types'
import { clock } from '../lib/util'
import { Avatar } from '../components/Avatar'
import { Icon } from '../components/Icons'
import { JoinWithCode } from '../components/Onboarding'
import { circlePeople, useToast } from '../components/ui'

// Shown if the templates table cannot be read (offline first load). Wording matches the database seed.
const EMERGENCY = ['I need help right now.', 'Please call me immediately.', 'I feel unsafe. Please contact me.', 'I am lost. Please help me.', 'Please pick me up.',
  'I need emergency assistance.', 'My phone battery is running low.', 'I am safe, but I need to talk.', 'Please check my current location.', 'This is an emergency. Please respond.']
const QUICK = ["I'm safe.", "I'm leaving now.", "I'm on my way home.", "I've arrived.", 'Please pick me up.', "I'm lost.", 'I need help.', 'Please call me.', 'My battery is low.', 'I cannot talk right now.']
const FALLBACK: Template[] = [
  ...EMERGENCY.map((body, i): Template => ({ id: i + 1, kind: 'emergency', body, sort: i + 1 })),
  ...QUICK.map((body, i): Template => ({ id: i + 11, kind: 'quick', body, sort: i + 1 })),
]

export function Chat({ data, online }: { data: AppData; online: boolean }) {
  const toast = useToast()
  const me = data.profile!
  const family = data.family
  const [messages, setMessages] = useState<FamilyMessage[]>([])
  const [templates, setTemplates] = useState<Template[]>(FALLBACK)
  const [panel, setPanel] = useState<'none' | 'quick' | 'emergency'>(me.role === 'child' ? 'quick' : 'none')
  const [draft, setDraft] = useState(''); const [sending, setSending] = useState(false); const [loading, setLoading] = useState(true)
  const [sentFlash, setSentFlash] = useState<string | null>(null)
  const end = useRef<HTMLDivElement>(null)

  const fetchMessages = useCallback(async () => {
    if (!family) return
    const { data: rows, error } = await supabase.from('family_messages').select('*').eq('family_id', family.id).order('created_at', { ascending: false }).limit(100)
    if (error) throw error
    setMessages((rows as FamilyMessage[]).reverse())
  }, [family?.id])

  useEffect(() => {
    supabase.from('message_templates').select('*').order('sort').then(({ data: rows }) => { if (rows?.length) setTemplates(rows as Template[]) })
  }, [])

  useEffect(() => {
    if (!family) { setLoading(false); return }
    let alive = true
    fetchMessages().catch(e => alive && toast(friendly(e.message), 'error')).finally(() => alive && setLoading(false))
    const channel = supabase.channel('rs-chat-' + family.id)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'family_messages', filter: 'family_id=eq.' + family.id },
        payload => setMessages(list => (list.some(m => m.id === payload.new.id) ? list : [...list, payload.new as FamilyMessage])))
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'family_messages' }, () => fetchMessages().catch(() => {}))
      .subscribe()
    const poll = setInterval(() => { if (document.visibilityState === 'visible' && navigator.onLine) fetchMessages().catch(() => {}) }, 12000)
    return () => { alive = false; clearInterval(poll); supabase.removeChannel(channel) }
  }, [family?.id, fetchMessages, toast])

  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [messages.length, panel])

  async function send(body: string, kind: 'message' | 'quick' | 'emergency' = 'message') {
    const text = body.trim()
    if (!text || sending) return
    if (!online) { toast('You are offline. The message was not sent.', 'error'); return }
    setSending(true)
    try {
      await rpc('send_family_message', { p_body: text, p_kind: kind })
      if (kind === 'message') setDraft('')
      else { setSentFlash(text); setTimeout(() => setSentFlash(null), 2500); if (kind === 'emergency') setPanel('none') }
      await fetchMessages()
    } catch (e) { toast((e as Error).message, 'error') } finally { setSending(false) }
  }

  if (!family) return (
    <div className="page narrow"><div className="card empty-card">
      <Icon name="chat" size={30} /><h2>Family chat</h2>
      <p className="muted">Join a family circle to chat and send one-tap safety messages. Ask the family owner for a pairing code.</p>
      <JoinWithCode onDone={data.reload} />
    </div></div>
  )

  const circle = circlePeople(data, Date.now())
  const who = (id: string) => circle.find(c => c.member.user_id === id)
  const shown = templates.filter(t => t.kind === panel)

  return (
    <div className="page chat-page">
      <section className="card chat-room">
        <header className="chat-head">
          <span className="chat-head-icon"><Icon name="chat" /></span>
          <div><b>{family.name}</b><small>{circle.length} {circle.length === 1 ? 'person' : 'people'} · private to your family</small></div>
          <span className="pill live"><Icon name="shield" size={13} />Family only</span>
        </header>

        <div className="chat-list" aria-live="polite">
          {loading && <p className="chat-empty">Loading messages…</p>}
          {!loading && !messages.length && <p className="chat-empty"><b>No messages yet</b>Say hello, or tap a Quick Message below.</p>}
          {messages.map(m => {
            if (m.kind === 'system') return <div key={m.id} className="chat-system"><Icon name="info" size={13} />{m.body}<time>{clock(m.created_at)}</time></div>
            const mine = m.sender_id === me.id, p = who(m.sender_id)
            return (
              <div key={m.id} className={`chat-row ${mine ? 'mine' : ''}`}>
                {!mine && <Avatar name={p?.name} url={p?.member.profile?.avatar_url} label={p?.label} color={p?.color} size={32} />}
                <div className={`bubble ${m.kind}`}>
                  <div className="bubble-top"><b>{mine ? 'You' : p?.name ?? 'Former member'}</b>
                    {m.kind === 'emergency' && <span className="tag danger"><Icon name="alert" size={11} />Emergency</span>}
                    {m.kind === 'quick' && <span className="tag"><Icon name="bolt" size={11} />Quick</span>}
                  </div>
                  <p>{m.body}</p><time>{clock(m.created_at)}</time>
                </div>
              </div>
            )
          })}
          <div ref={end} />
        </div>

        {sentFlash && <div className="sent-flash" role="status"><Icon name="check" size={16} />Sent to your family: “{sentFlash}”</div>}

        <div className="chat-tools">
          <div className="seg">
            <button className={panel === 'quick' ? 'on' : ''} onClick={() => setPanel(panel === 'quick' ? 'none' : 'quick')} aria-expanded={panel === 'quick'}><Icon name="bolt" size={15} />Quick Messages</button>
            <button className={`danger ${panel === 'emergency' ? 'on' : ''}`} onClick={() => setPanel(panel === 'emergency' ? 'none' : 'emergency')} aria-expanded={panel === 'emergency'}><Icon name="alert" size={15} />Emergency Messages</button>
          </div>
          {panel !== 'none' && <>
            <div className={`template-grid ${panel}`}>
              {shown.map(t => <button key={t.id} disabled={sending} onClick={() => send(t.body, panel)}>{t.body}</button>)}
            </div>
            <p className="fine">{panel === 'emergency'
              ? 'One tap sends the message to your family chat only. It does not contact police, ambulance or any emergency service. If you are in danger, call 911.'
              : 'One tap sends the message to your family chat.'}</p>
          </>}
        </div>

        <form className="composer" onSubmit={e => { e.preventDefault(); send(draft) }}>
          <input value={draft} maxLength={500} onChange={e => setDraft(e.target.value)} placeholder={online ? 'Message your family…' : 'Offline — messages cannot be sent'} aria-label="Write a message" />
          <button className="btn primary icon" aria-label="Send" disabled={sending || !draft.trim()}><Icon name="send" size={18} /></button>
        </form>
      </section>
    </div>
  )
}
