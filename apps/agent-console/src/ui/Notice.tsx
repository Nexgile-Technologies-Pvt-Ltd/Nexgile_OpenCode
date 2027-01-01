import type { ReactNode } from 'react'

const LOOKS = {
  info: 'border-info/40 bg-info-tint',
  bad: 'border-destructive/40 bg-destructive-tint',
  good: 'border-success/40 bg-success-tint',
} as const

/** A box that says something about the page. Its words carry the meaning, and the colour only repeats it. */
/** `titleId`: for a button in it that others have too, which says with it what it is about. */
export function Notice({ kind = 'info', title, titleId, children, ...rest }: { kind?: keyof typeof LOOKS; title?: string; titleId?: string; children?: ReactNode; [data: `data-${string}`]: string | undefined }) {
  return (
    <div className={`rounded-lg border px-4 py-3 text-label ${LOOKS[kind]}`} {...rest}>
      {title && <p id={titleId} className="font-semibold break-words">{title}</p>}
      {children}
    </div>
  )
}
