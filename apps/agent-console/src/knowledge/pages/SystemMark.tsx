/** Two letters in a square for the system from which documents come, as SP for SharePoint. Its name stands beside it, so nobody has to know them. */
import { systemCalled } from '../systems.ts'

const LOOKS: Readonly<Record<string, string>> = { SP: 'bg-accent-tint text-accent', GD: 'bg-info-tint text-info', CF: 'bg-kind-differs-tint text-kind-differs' }

export function SystemMark({ system, className = '' }: { system: string; className?: string }) {
  const { letters } = systemCalled(system)
  return (
    <span aria-hidden className={`inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-label font-semibold ${LOOKS[letters] ?? 'bg-fill-selected'} ${className}`}>
      {letters}
    </span>
  )
}
