/** One field of a dialog: its name, what it means, and what is wrong with what stands there. */
import type { ReactNode } from 'react'
import { LABEL } from './looks'

export function Labelled({ id, label, hint, problem, children }: { id: string; label: string; hint?: string; problem?: string | null; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className={LABEL}>{label}</label>
      {children}
      {hint && <p id={`${id}-hint`} className="text-label-sm text-secondary">{hint}</p>}
      {problem && <p id={`${id}-problem`} role="alert" className="text-label-sm text-destructive">{problem}</p>}
    </div>
  )
}
/** What the field itself says about them. */
export const saidOf = (id: string, hasHint: boolean, problem: string | null) => ({ id, 'aria-invalid': problem ? true : undefined, 'aria-describedby': [hasHint && `${id}-hint`, problem && `${id}-problem`].filter(Boolean).join(' ') || undefined })
