// Small inline icon set (stroke icons, 24px grid) so the app ships no icon dependency.
import type { ReactNode } from 'react'

const paths: Record<string, ReactNode> = {
  map: <><path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Z" /><path d="M9 4v14M15 6v14" /></>,
  family: <><circle cx="9" cy="8" r="3.2" /><path d="M3 20c0-3.3 2.7-6 6-6s6 2.700 6 6" /><circle cx="17.500" cy="9.500" r="2.300" /><path d="M16 14.200c2.800.200 5 2.600 5 5.800" /></>,
  chat: <path d="M4 5h16v11H9l-5 4V5Z" />,
  trike: <><circle cx="6" cy="17" r="2.500" /><circle cx="18" cy="17" r="2.500" /><path d="M8.500 17H15.500M4 14V9l3-3h7l2 5h3l1 3M7 6v5h9" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.900 4.900l2.100 2.100M17 17l2.100 2.100M4.900 19.100 7 17M17 7l2.100-2.100" /></>,
  shield: <><path d="M12 3 5 6v6c0 4.400 3 7.700 7 9 4-1.300 7-4.600 7-9V6l-7-3Z" /><path d="m9 12 2 2 4-4" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  x: <path d="m6 6 12 12M18 6 6 18" />,
  check: <path d="m5 12 5 5 9-10" />,
  send: <path d="M4 12 20 4l-6 16-3-7-7-1Z" />,
  alert: <><path d="M12 3 2 20h20L12 3Z" /><path d="M12 10v4M12 17v.5" /></>,
  bolt: <path d="M13 2 5 13h6l-1 9 8-11h-6l1-9Z" />,
  locate: <><circle cx="12" cy="12" r="4" /><path d="M12 2v4M12 18v4M2 12h4M18 12h4" /></>,
  fit: <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" /></>,
  trash: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" />,
  logout: <path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10" />,
  star: <path d="m12 3 2.700 5.700 6.300.800-4.600 4.300 1.200 6.200L12 17l-5.600 3 1.200-6.200L3 9.500l6.300-.800L12 3Z" />,
  wifiOff: <><path d="M3 3l18 18M8.500 16a5 5 0 0 1 7 0M5 12.500a10 10 0 0 1 4-2.500M15 10a10 10 0 0 1 4 2.500M2 9a15 15 0 0 1 4.500-3M10.500 5a15 15 0 0 1 11.500 4" /><path d="M12 20h.010" /></>,
  chart: <path d="M4 20h16M7 20v-6M12 20V6M17 20v-9" />,
  download: <path d="M12 4v11M7 11l5 5 5-5M5 20h14" />,
  camera: <><path d="M4 8h3l2-3h6l2 3h3v11H4V8Z" /><circle cx="12" cy="13" r="3.500" /></>,
  phone: <><rect x="7" y="2" width="10" height="20" rx="2" /><path d="M11 18h2" /></>,
  home: <path d="m3 11 9-7 9 7v9h-6v-6H9v6H3v-9Z" />,
  school: <><path d="m2 9 10-5 10 5-10 5L2 9Z" /><path d="M6 11.500V16c2 2 10 2 12 0v-4.500" /></>,
  pin: <><path d="M12 21s7-6.200 7-11a7 7 0 1 0-14 0c0 4.800 7 11 7 11Z" /><circle cx="12" cy="10" r="2.500" /></>,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4.400 3.600-8 8-8s8 3.600 8 8" /></>,
  key: <><circle cx="8" cy="15" r="4" /><path d="m11 12 9-9M16 7l3 3" /></>,
  flag: <path d="M5 21V4h12l-2 4 2 4H5" />,
  qr: <><path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4z" /><path d="M14 14h2v2h-2zM18 14h2v2h-2zM14 18h2v2h-2zM18 18h2v2h-2zM16 16h2v2h-2z" /></>,
  link: <><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></>,
  phone: <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z" />,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  chevron: <path d="m9 6 6 6-6 6" />,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7.500v.500" /></>,
}
export type IconName = keyof typeof paths

export function Icon({ name, size = 20, fill = false }: { name: IconName; size?: number; fill?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke="currentColor"
      strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {paths[name]}
    </svg>
  )
}
