import type { ReactNode, SVGProps } from 'react'

type IconName = 'home' | 'search' | 'message' | 'users' | 'chart' | 'back' | 'mic' | 'plus' | 'minus' | 'check' | 'arrow' | 'copy' | 'send' | 'play' | 'clock' | 'dumbbell' | 'close' | 'chevron' | 'atlas';

const paths: Record<IconName, ReactNode> = {
  home: <><path d="m3 10 9-7 9 7"/><path d="M5 9v11h14V9M9 20v-6h6v6"/></>,
  search: <><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 5 5"/></>,
  message: <><path d="M20 11.5a7.5 7.5 0 0 1-8 7.5 8.7 8.7 0 0 1-3.4-.7L3 20l1.6-4A7.1 7.1 0 0 1 4 12c0-4.1 3.6-7.5 8-7.5s8 3.1 8 7Z"/></>,
  users: <><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.4-3.1 2.8-5 6.5-5s6.1 1.9 6.5 5M16 5a3.5 3.5 0 0 1 0 6.8M17 15c2.5.4 4 2 4.5 4"/></>,
  chart: <><path d="M3 3v18h18"/><path d="m7 14 4-4 3 2 6-7"/></>,
  back: <><path d="m15 18-6-6 6-6"/></>,
  mic: <><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3M9 21h6"/></>,
  plus: <><path d="M12 5v14M5 12h14"/></>,
  minus: <path d="M5 12h14"/>,
  check: <path d="m5 12 4.3 4.3L19 6.8"/>,
  arrow: <><path d="M5 12h14M13 6l6 6-6 6"/></>,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></>,
  send: <><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></>,
  play: <path d="m8 5 12 7-12 7Z"/>,
  clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
  dumbbell: <><path d="M6 9v6M3 10v4M18 9v6M21 10v4M6 12h12"/></>,
  close: <><path d="m6 6 12 12M18 6 6 18"/></>,
  chevron: <path d="m7 10 5 5 5-5"/>,
  atlas: <><circle cx="12" cy="12" r="8"/><path d="M8 12h8M12 8v8"/></>,
}

export function Icon({ name, size = 20, strokeWidth = 1.8, ...props }: SVGProps<SVGSVGElement> & { name: IconName; size?: number; strokeWidth?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      {paths[name]}
    </svg>
  )
}
