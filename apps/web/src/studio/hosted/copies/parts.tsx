/** The rows of the two cards about copies and versions (RDY-7), as the card "Where and how" has them. */
import type { ReactNode } from 'react'

export function Rows({ children }: { children: ReactNode }) {
  return <dl className="flex min-w-0 flex-col">{children}</dl>
}
export function Row({ name, label, children }: { name: string; label: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-x-4 gap-y-1 border-b border-border py-2.5 first:pt-0 last:border-b-0 sm:grid-cols-[minmax(6.5rem,8.5rem)_minmax(0,1fr)]" data-hosted-row={name}>
      <dt className="text-label-sm font-medium sm:pt-0.5">{label}</dt>
      <dd className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 wrap-anywhere">{children}</dd>
    </div>
  )
}
/** Below the answer of a row, on a line of its own. */
export const More = ({ children }: { children: ReactNode }) => <span className="basis-full text-label-sm text-secondary">{children}</span>
