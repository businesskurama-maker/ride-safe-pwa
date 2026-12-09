import { useCallback, useEffect, useRef, useState } from 'react'
import { rpc } from './lib/supabase'
import { shouldPublish } from './lib/util'

export function useOnline(): boolean {
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])
  return online
}

/** Re-renders on a timer so "12s ago" labels and live/stale badges stay truthful. */
export function useNow(intervalMs = 10_000): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), intervalMs); return () => clearInterval(t) }, [intervalMs])
  return now
}

interface BeforeInstallPromptEvent extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> }
export function useInstallPrompt() {
  const [event, setEvent] = useState<BeforeInstallPromptEvent | null>(null)
  const [installed, setInstalled] = useState(window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true)
  useEffect(() => {
    const onPrompt = (e: Event) => { e.preventDefault(); setEvent(e as BeforeInstallPromptEvent) }
    const onInstalled = () => { setInstalled(true); setEvent(null) }
    window.addEventListener('beforeinstallprompt', onPrompt); window.addEventListener('appinstalled', onInstalled)
    return () => { window.removeEventListener('beforeinstallprompt', onPrompt); window.removeEventListener('appinstalled', onInstalled) }
  }, [])
  const install = useCallback(async () => { if (!event) return; await event.prompt(); await event.userChoice; setEvent(null) }, [event])
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent)
  return { canInstall: !!event, installed, install, isIos }
}

export type GeoStatus = 'idle' | 'starting' | 'sharing' | 'denied' | 'unavailable' | 'unsupported'
export interface Fix { lat: number; lng: number; accuracy: number; at: number }
export interface GeoShare {
  status: GeoStatus; message: string; fix: Fix | null
  start(): void; stop(serverStop: boolean): Promise<void>
}

/**
 * Foreground GPS sharing with watchPosition().
 * - Writes are throttled to at most one every 5 seconds.
 * - A 20-second heartbeat asks the device for a fresh fix so a stationary member stays "live".
 * - Nothing is ever fabricated: if the device stops reporting, the server keeps the last
 *   real position and its timestamp, and the UI labels it "Last known".
 * - A PWA cannot track in the background; the watch pauses when the browser suspends the page
 *   and resumes when the app becomes visible again.
 */
export function useGeoShare(enabled: boolean, autoStart: boolean, onPublished?: (fix: Fix) => void): GeoShare {
  const [status, setStatus] = useState<GeoStatus>('idle')
  const [message, setMessage] = useState('')
  const [fix, setFix] = useState<Fix | null>(null)
  const watchId = useRef<number | null>(null)
  const heartbeat = useRef<ReturnType<typeof setInterval> | null>(null)
  const lastSent = useRef(0)
  const publishedRef = useRef(onPublished); publishedRef.current = onPublished

  const clear = useCallback(() => {
    if (watchId.current !== null) { navigator.geolocation.clearWatch(watchId.current); watchId.current = null }
    if (heartbeat.current !== null) { clearInterval(heartbeat.current); heartbeat.current = null }
  }, [])

  const handle = useCallback(async (pos: GeolocationPosition) => {
    const c = pos.coords
    const next: Fix = { lat: c.latitude, lng: c.longitude, accuracy: c.accuracy, at: Date.now() }
    setFix(next); setStatus('sharing')
    if (!shouldPublish(lastSent.current, Date.now())) return
    lastSent.current = Date.now()
    if (!navigator.onLine) { setMessage('Offline — your position will update when the connection returns.'); return }
    try {
      await rpc('publish_location', {
        p_lat: c.latitude, p_lng: c.longitude, p_accuracy: Math.min(c.accuracy, 100000),
        p_heading: Number.isFinite(c.heading) ? c.heading : null, p_speed: Number.isFinite(c.speed) ? c.speed : null,
      })
      setMessage(`Sharing · accurate to about ${Math.round(c.accuracy)} m`)
      publishedRef.current?.(next)
    } catch (e) { setMessage((e as Error).message) }
  }, [])

  const onError = useCallback((err: GeolocationPositionError) => {
    if (err.code === err.PERMISSION_DENIED) {
      clear(); setStatus('denied')
      setMessage('Location permission is off for this app. Turn it on in your phone or browser settings to share your position.')
    } else {
      // Temporary: keep the watch alive; the last real position stays on the map as "Last known".
      setStatus('unavailable')
      setMessage(err.code === err.TIMEOUT ? 'Waiting for a GPS signal…' : 'GPS is unavailable right now. Move to an open area.')
    }
  }, [clear])

  const start = useCallback(() => {
    if (!('geolocation' in navigator)) { setStatus('unsupported'); setMessage('This device or browser does not support GPS.'); return }
    if (!window.isSecureContext) { setStatus('unsupported'); setMessage('GPS only works over a secure (https) connection.'); return }
    if (watchId.current !== null) return
    setStatus(s => (s === 'sharing' ? s : 'starting')); setMessage('Requesting your location…')
    const opts: PositionOptions = { enableHighAccuracy: true, maximumAge: 4000, timeout: 20000 }
    watchId.current = navigator.geolocation.watchPosition(handle, onError, opts)
    heartbeat.current = setInterval(() => {
      if (document.visibilityState === 'visible' && Date.now() - lastSent.current > 18000)
        navigator.geolocation.getCurrentPosition(handle, () => {}, opts)
    }, 20000)
  }, [handle, onError])

  const stop = useCallback(async (serverStop: boolean) => {
    clear(); setStatus('idle'); setFix(null); setMessage('')
    if (serverStop) await rpc('stop_sharing')
  }, [clear])

  // Auto-resume when permission was already granted (never prompts on its own).
  useEffect(() => {
    if (!enabled) { clear(); return }
    let cancelled = false
    const resume = async () => {
      if (watchId.current !== null) return
      try {
        const p = await navigator.permissions?.query({ name: 'geolocation' as PermissionName })
        if (cancelled) return
        if (p?.state === 'granted' && autoStart) start()
        else if (p?.state === 'denied') { setStatus('denied'); setMessage('Location permission is off for this app. Turn it on in your phone or browser settings.') }
      } catch { /* Safari: permission query unsupported — the user taps "Allow location" */ }
    }
    resume()
    const onVisible = () => { if (document.visibilityState === 'visible') resume() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { cancelled = true; document.removeEventListener('visibilitychange', onVisible) }
  }, [enabled, autoStart, start, clear])

  useEffect(() => clear, [clear])
  return { status, message, fix, start, stop }
}
