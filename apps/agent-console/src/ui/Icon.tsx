/** The few drawings of the Console. Each repeats what stands beside it in words, so a screen reader leaves them out. */
const PATHS = {
  into: 'M12 20V9M7 13l5-5 5 5M5 4h14',
  file: 'M6 2h9l5 5v15H6zM14 2v6h6',
  code: 'M8.5 7l-5 5 5 5M15.5 7l5 5-5 5',
  archive: 'M12 3l8 4v10l-8 4-8-4V7zM4 7l8 4 8-4M12 11v10',
  download: 'M12 4v11M7 10.5l5 5 5-5M5 20h14',
  picture: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM7.4 10a1.6 1.6 0 1 0 3.2 0 1.6 1.6 0 1 0-3.2 0M4 19l6-6 4 4 3-3 4 4',
  warning: 'M12 3 2 20h20zM12 10v4M12 17v.5',
  cross: 'M6 6l12 12M18 6 6 18',
  handle: 'M9 5.5v.01M15 5.5v.01M9 12v.01M15 12v.01M9 18.5v.01M15 18.5v.01',
  /** Up. Turned around, it is down. */
  thumb: 'M7 11v9H4v-9zM7 11l3.8-7.6a2.4 2.4 0 0 1 2.4 2.4V9h5a2 2 0 0 1 2 2.3l-1.1 7A2 2 0 0 1 17.1 20H7',
  check: 'M4 12.5 9.5 18 20 7',
  shield: 'M12 3l7 3v5.5c0 4.4-3 7.7-7 9.5-4-1.8-7-5.1-7-9.5V6z',
  stop: 'M7 7h10v10H7z',
  send: 'M21 3 3 10.5l7 2.5 2.5 7z',
  clip: 'M20 11.5 12 19.5a5 5 0 0 1-7-7l8.5-8.5a3.4 3.4 0 0 1 4.8 4.8L10 17a1.7 1.7 0 0 1-2.4-2.4L15 7.3',
  link: 'M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.7-5.7l-1.6 1.6M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.7 5.7l1.6-1.6',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  plus: 'M12 5v14M5 12h14',
  search: 'M4.5 10.5a6 6 0 1 0 12 0 6 6 0 1 0-12 0M15 15l5 5',
  note: 'M5 4h14v11l-5 5H5zM14 20v-5h5',
  globe: 'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9s1.3-6.4 3.8-9',
  down: 'M6 9l6 6 6-6',
  clock: 'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M12 7v5l3.5 2',
  dot: 'M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
} as const

export type IconName = keyof typeof PATHS

export function Icon({ name, className = '' }: { name: IconName; className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={`size-4 shrink-0 ${className}`}>
      <path d={PATHS[name]} />
    </svg>
  )
}
