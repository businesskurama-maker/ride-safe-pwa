import { useState, type FormEvent } from 'react'
import { deviceToken, friendly, supabase } from '../lib/supabase'
import { formatCode, isCompleteCode, normalizeCode } from '../lib/util'
import { Icon } from './Icons'

type Mode = 'home' | 'email-in' | 'email-up' | 'child'

export function Auth() {
  const [mode, setMode] = useState<Mode>('home')
  const [name, setName] = useState(''); const [email, setEmail] = useState(''); const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState('')
  const go = (m: Mode) => { setMode(m); setError(''); setNotice('') }

  async function oauth(provider: 'google' | 'facebook') {
    setBusy(true); setError('')
    const { error } = await supabase.auth.signInWithOAuth({ provider, options: { redirectTo: window.location.origin } })
    if (error) { setError(friendly(error.message)); setBusy(false) }
  }

  async function submitEmail(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError(''); setNotice('')
    try {
      if (mode === 'email-up') {
        const { data, error } = await supabase.auth.signUp({ email: email.trim(), password, options: { data: { full_name: name.trim() }, emailRedirectTo: window.location.origin } })
        if (error) throw error
        if (!data.session) setNotice('Check your email and tap the confirmation link, then sign in here.')
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
        if (error) throw error
      }
    } catch (err) { setError(friendly((err as Error).message)) } finally { setBusy(false) }
  }

  async function submitCode(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('')
    try {
      const { data, error } = await supabase.functions.invoke('pair-code-login', { body: { code: normalizeCode(code), deviceToken: deviceToken() } })
      let message: string | undefined = data?.error
      if (error && !message) { try { message = (await (error as { context?: Response }).context?.json())?.error } catch { /* ignore */ } }
      if (error || message) throw new Error(message || 'Could not check that code. Please try again.')
      const { error: se } = await supabase.auth.setSession({ access_token: data.access_token, refresh_token: data.refresh_token })
      if (se) throw se
    } catch (err) { setError(friendly((err as Error).message)) } finally { setBusy(false) }
  }

  return (
    <div className="auth">
      <section className="auth-hero">
        <div className="auth-hero-inner">
          <img src="/icons/logo.png" alt="RIDE-SAFE" className="auth-logo" />
          <span className="kicker">FAMILY LOCATION SAFETY · VERIFIED DRIVERS</span>
          <h1>Know they're safe.<br /><em>Every ride, every day.</em></h1>
          <p>One private place for your family's live locations, a group chat with one-tap safety messages, and trike drivers verified by DinkyKong.</p>
          <ul className="auth-points">
            <li><span><Icon name="shield" size={20} /></span><div><b>Private by design</b><small>Only your family circle can see your location.</small></div></li>
            <li><span><Icon name="trike" size={20} /></span><div><b>Verified drivers only</b><small>Licence and trike number checked before a driver can be booked.</small></div></li>
            <li><span><Icon name="bolt" size={20} /></span><div><b>One tap to say “I'm safe”</b><small>Quick and emergency messages go straight to the family chat.</small></div></li>
          </ul>
        </div>
        <footer className="auth-foot">Created by DinkyKong Suite</footer>
      </section>

      <section className="auth-panel">
        <img src="/icons/logo.png" alt="RIDE-SAFE" className="auth-logo-mobile" />
        <div className="card auth-card">
          {mode === 'home' && <>
            <h2>Welcome to RIDE-SAFE</h2>
            <p className="muted">Sign in or create your free account.</p>
            <button className="btn oauth" disabled={busy} onClick={() => oauth('google')}>
              <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.600 20.100H42V20H24v8h11.300C33.700 32.700 29.200 36 24 36c-6.600 0-12-5.400-12-12s5.400-12 12-12c3.100 0 5.800 1.200 8 3l5.700-5.700C34 6.100 29.300 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.300-.100-2.600-.400-3.900Z"/><path fill="#FF3D00" d="m6.300 14.700 6.600 4.800C14.700 15.100 19 12 24 12c3.100 0 5.800 1.200 8 3l5.700-5.700C34 6.100 29.300 4 24 4 16.300 4 9.700 8.300 6.300 14.700Z"/><path fill="#4CAF50" d="M24 44c5.200 0 9.900-2 13.400-5.200l-6.200-5.200C29.200 35.100 26.700 36 24 36c-5.200 0-9.600-3.300-11.300-7.900l-6.500 5C9.500 39.600 16.200 44 24 44Z"/><path fill="#1976D2" d="M43.600 20.100H42V20H24v8h11.300c-.800 2.200-2.200 4.200-4.100 5.600l6.200 5.200C37 39.200 44 34 44 24c0-1.300-.100-2.600-.400-3.900Z"/></svg>
              Continue with Google
            </button>
            <button className="btn oauth" disabled={busy} onClick={() => oauth('facebook')}>
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="#1877F2" d="M24 12a12 12 0 1 0-13.900 11.900v-8.400H7.100V12h3V9.400c0-3 1.800-4.700 4.500-4.700 1.300 0 2.700.200 2.700.200v3h-1.500c-1.500 0-2 .900-2 1.900V12h3.400l-.500 3.500h-2.900v8.400A12 12 0 0 0 24 12Z"/></svg>
              Continue with Facebook
            </button>
            <button className="btn ghost" disabled={busy} onClick={() => go('email-in')}>Use email and password</button>
            <div className="divider"><span>or</span></div>
            <button className="btn child" disabled={busy} onClick={() => go('child')}><Icon name="key" size={18} /> I'm a Child — I have a family code</button>
            <p className="fine">Parents, siblings, passengers and drivers choose their role after signing in.</p>
          </>}

          {(mode === 'email-in' || mode === 'email-up') && <form onSubmit={submitEmail}>
            <h2>{mode === 'email-up' ? 'Create your account' : 'Sign in with email'}</h2>
            <div className="seg">
              <button type="button" className={mode === 'email-in' ? 'on' : ''} onClick={() => go('email-in')}>Sign in</button>
              <button type="button" className={mode === 'email-up' ? 'on' : ''} onClick={() => go('email-up')}>Create account</button>
            </div>
            {mode === 'email-up' && <label>Full name<input required minLength={2} maxLength={80} autoComplete="name" value={name} onChange={e => setName(e.target.value)} /></label>}
            <label>Email address<input type="email" required autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} /></label>
            <label>Password<input type="password" required minLength={8} autoComplete={mode === 'email-up' ? 'new-password' : 'current-password'} value={password} onChange={e => setPassword(e.target.value)} placeholder="At least 8 characters" /></label>
            {error && <div className="note error" role="alert">{error}</div>}
            {notice && <div className="note ok" role="status">{notice}</div>}
            <button className="btn primary" disabled={busy}>{busy ? 'Please wait…' : mode === 'email-up' ? 'Create account' : 'Sign in'}</button>
            <button type="button" className="link" onClick={() => go('home')}>Back</button>
          </form>}

          {mode === 'child' && <form onSubmit={submitCode}>
            <h2>Enter your family code</h2>
            <p className="muted">Ask your parent to open <b>My Family → Add Family Member</b> and read you the 16-character code. No email or password needed.</p>
            <label>Family code
              <input className="code-input" required inputMode="text" autoCapitalize="characters" autoComplete="one-time-code" spellCheck={false}
                placeholder="XXXX-XXXX-XXXX-XXXX" value={formatCode(code)} onChange={e => setCode(normalizeCode(e.target.value))} />
            </label>
            <div className="note"><Icon name="phone" size={16} /> Use your own phone. This code links this phone to your family and works only once.</div>
            {error && <div className="note error" role="alert">{error}</div>}
            <button className="btn primary" disabled={busy || !isCompleteCode(code)}>{busy ? 'Checking…' : 'Join my family'}</button>
            <button type="button" className="link" onClick={() => go('home')}>Back</button>
          </form>}
          {mode === 'home' && error && <div className="note error" role="alert">{error}</div>}
        </div>
        <p className="fine center">By continuing you agree to our <a href="/privacy.html">Privacy Policy</a>.</p>
        <p className="fine center auth-foot-mobile">Created by DinkyKong Suite</p>
      </section>
    </div>
  )
}
