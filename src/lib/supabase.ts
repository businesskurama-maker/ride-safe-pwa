import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

export const isConfigured = Boolean(url && key && !String(url).includes('YOUR_PROJECT'))

// Only the publishable key is ever used in the browser; every table is protected by RLS.
export const supabase = createClient(url || 'https://invalid.supabase.co', key || 'invalid', {
  auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true, flowType: 'pkce' },
  realtime: { params: { eventsPerSecond: 5 } },
})

const DEVICE_KEY = 'ridesafe_device_v1'
/** Random per-browser secret used to bind a code-only child account to this installation. */
export function deviceToken(): string {
  let token = localStorage.getItem(DEVICE_KEY)
  if (!token || !/^[a-f0-9]{64}$/.test(token)) {
    token = Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, '0')).join('')
    localStorage.setItem(DEVICE_KEY, token)
  }
  return token
}

/** Calls a database function and throws a readable Error on failure. */
export async function rpc<T = unknown>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new Error(friendly(error.message))
  return data as T
}

export function friendly(message?: string): string {
  const m = message || 'Something went wrong. Please try again.'
  if (/Failed to fetch|NetworkError|fetch failed|Load failed/i.test(m)) return 'No connection. Check your internet and try again.'
  if (/JWT|token is expired|not authenticated/i.test(m)) return 'Your session expired. Please sign in again.'
  if (/permission denied|row-level security/i.test(m)) return 'You do not have access to do that.'
  return m
}

/** Shrinks a photo in the browser before upload (keeps uploads small on mobile data). */
export async function resizeImage(file: File, maxSide: number, quality = 0.82): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Could not read that photo.'))), 'image/jpeg', quality))
}
export const blobToDataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error('Could not read that photo.'))
  reader.readAsDataURL(blob)
})
