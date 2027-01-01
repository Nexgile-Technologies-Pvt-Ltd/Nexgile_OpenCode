/** Numbers of a step with their names, side by side where there is room. */
import type { ReactNode } from 'react'

export const Facts = ({ children }: { children: ReactNode }) => <dl className="grid min-w-0 gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 13rem), 1fr))' }}>{children}</dl>

export function Fact({ label, children, name }: { label: string; children: ReactNode; /** By which a test finds it. */ name?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5" data-old-fact={name}>
      <dt className="text-label-sm text-foreground/70">{label}</dt>
      <dd className="min-w-0 text-label-sm font-medium wrap-anywhere">{children}</dd>
    </div>
  )
}
