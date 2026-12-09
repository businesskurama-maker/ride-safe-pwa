import { initials } from '../lib/util'

interface Props { name?: string | null; url?: string | null; label?: string; color?: string; size?: number; ring?: boolean }

/** Photo when available, otherwise initials (or a fixed label such as "P" for the parent). */
export function Avatar({ name, url, label, color = '#19B5FE', size = 40, ring = true }: Props) {
  const style = { width: size, height: size, fontSize: Math.round(size * 0.38), borderColor: ring ? color : 'transparent', background: url ? '#0B1622' : color + '26', color }
  return (
    <span className="avatar" style={style} title={name ?? undefined}>
      {url ? <img src={url} alt="" referrerPolicy="no-referrer" /> : <span>{label ?? initials(name)}</span>}
    </span>
  )
}
