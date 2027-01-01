import type { ReactNode } from 'react'

export type PillTone = 'good' | 'bad' | 'info' | 'none'
const LOOKS: Record<PillTone, string> = { good: 'bg-success-tint', bad: 'bg-destructive-tint text-destructive', info: 'bg-info-tint', none: 'bg-fill-selected' }

/** A word or two with a colour behind them. The words carry the meaning. `hasName`: a name that somebody wrote is in them, and one long word of it may not push the next column of a table out of sight. */
export const Pill = ({ tone = 'none', hasName = false, children }: { tone?: PillTone; hasName?: boolean; children: ReactNode }) => (
  <span className={`inline-block max-w-full rounded-2xl px-2.5 py-0.5 text-label font-medium ${hasName ? 'wrap-anywhere' : 'break-words'} ${LOOKS[tone]}`}>{children}</span>
)
