import type { ReactNode } from 'react'

const LOOKS = {
  info: 'border-info/40 bg-info-tint',
  bad: 'border-destructive/40 bg-destructive-tint',
  good: 'border-success/40 bg-success-tint',
} as const

/** A box that says something about the page. Its words carry the meaning, and the colour only repeats it. */
export function Notice({ kind = 'info', title, children }: { kind?: keyof typeof LOOKS; title?: string; children?: ReactNode }) {
  return (
    <div className={`rounded-lg border px-4 py-3 text-label ${LOOKS[kind]}`}>
      {title && <p className="font-semibold">{title}</p>}
      {children}
    </div>
  )
}
