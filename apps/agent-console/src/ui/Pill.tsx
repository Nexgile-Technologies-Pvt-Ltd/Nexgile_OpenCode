import type { ReactNode } from 'react'

export type PillTone = 'good' | 'bad' | 'info' | 'none'
const LOOKS: Record<PillTone, string> = { good: 'bg-success-tint', bad: 'bg-destructive-tint text-destructive', info: 'bg-info-tint', none: 'bg-fill-selected' }

/** A word or two with a colour behind them. The words carry the meaning. */
export const Pill = ({ tone = 'none', children }: { tone?: PillTone; children: ReactNode }) => (
  <span className={`inline-block max-w-full rounded-2xl px-2.5 py-0.5 text-label font-medium break-words ${LOOKS[tone]}`}>{children}</span>
)
