import type { TextKey } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import type { RunStateName } from '../follow.ts'
import type { Tone } from '../sentence.ts'

const TONES: Record<RunStateName, Tone> = { queued: 'plain', running: 'waiting', waiting: 'waiting', paused: 'waiting', done: 'good', failed: 'bad', canceled: 'plain', overdue: 'bad' }
const DOTS: Record<Tone, string> = { plain: 'bg-foreground-40', good: 'bg-success-solid', waiting: 'bg-info-solid', bad: 'bg-destructive-solid' }

/** A coloured point beside words that say the same. */
export function Dot({ tone, className = '' }: { tone: Tone; className?: string }) {
  return <span aria-hidden className={`inline-block size-2 shrink-0 rounded-full ${DOTS[tone]} ${className}`} />
}

export function StateMark({ state }: { state: RunStateName }) {
  const { t } = useTexts()
  return (
    <span className="inline-flex items-center gap-2 text-label font-medium whitespace-nowrap">
      <Dot tone={TONES[state]} />
      {t(`runs.state.${state}` as TextKey)}
    </span>
  )
}
