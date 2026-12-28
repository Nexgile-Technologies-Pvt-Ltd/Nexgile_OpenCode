/** The card of a step in a run: how it stands, how long it took, and one line about it. The state stands there as a sign and a word, and the outline repeats it. */
import { Ban, Check, CirclePause, CornerDownLeft, Forward, LoaderCircle, type LucideIcon, SkipForward, X } from 'lucide-react'
import type { ReactNode } from 'react'
import type { TimeState } from '../run.ts'
import { StepBox, type StepBoxProps } from './StepBox.tsx'

export type StepState = TimeState | 'not_reached'

export const STATE_ICONS: Readonly<Record<StepState, LucideIcon | null>> = { done: Check, failed: X, open: LoaderCircle, waiting: CirclePause, skipped: SkipForward, canceled: Ban, back: CornerDownLeft, taken: Forward, not_reached: null }

const LOOKS: Readonly<Record<StepState, { stroke: string; width: number; text: string; dashes?: string }>> = {
  done: { stroke: 'stroke-[var(--success-solid)]', width: 1.5, text: 'text-[var(--success-text)]' },
  failed: { stroke: 'stroke-[var(--destructive-solid)]', width: 2.25, text: 'text-destructive' },
  open: { stroke: 'stroke-[var(--info-solid)]', width: 2.25, text: 'text-foreground' },
  waiting: { stroke: 'stroke-[var(--info-solid)]', width: 2.25, text: 'text-foreground', dashes: '7 4' },
  skipped: { stroke: 'stroke-[var(--border-control)]', width: 1.25, text: 'text-secondary', dashes: '2 4' },
  canceled: { stroke: 'stroke-[var(--border-control)]', width: 1.75, text: 'text-secondary' },
  back: { stroke: 'stroke-[var(--border-control)]', width: 1.75, text: 'text-secondary' },
  taken: { stroke: 'stroke-[var(--success-solid)]', width: 1.25, text: 'text-secondary', dashes: '7 4' },
  not_reached: { stroke: 'stroke-[var(--border-control)]', width: 1.25, text: 'text-secondary', dashes: '5 5' },
}

export interface RunStepBoxProps extends Pick<StepBoxProps, 'placed' | 'kind' | 'title' | 'place' | 'isActive' | 'isOpen' | 'isFound' | 'onActive' | 'onOpen' | 'data'> {
  state: StepState
  /** The word for the state. */
  stateWord: string
  /** How long it took, in words. */
  took: string | null
  /** This is where the time went. */
  isSlow?: boolean
  line: ReactNode
  /** Of a loop: which of its rounds are shown. */
  rounds?: ReactNode
  /** Another mark beside the state, such as the one of a difference. */
  mark?: ReactNode
}

export function RunStepBox({ state, stateWord, took, isSlow = false, line, rounds, mark, title, ...box }: RunStepBoxProps) {
  const { stroke, width, text, dashes } = LOOKS[state]
  const Icon = STATE_ICONS[state]
  const isBad = state === 'failed'
  return (
    <StepBox
      {...box} title={title} titleLook={state === 'not_reached' || state === 'skipped' ? 'text-secondary' : 'text-foreground'}
      aside={
        <>
          {mark}
          {took !== null && <span className={`tabular-nums ${isSlow ? 'font-bold text-destructive' : text}`}>{took}</span>}
          {Icon && <Icon aria-hidden="true" className={`size-4 ${text}`} />}
          <span className="sr-only">{stateWord}</span>
        </>
      }
      facts={[{ name: 'run', lines: 1, text: line, look: isBad ? 'text-destructive' : 'text-secondary' }, ...(rounds === undefined ? [] : [{ name: 'rounds', lines: 1, text: rounds, look: 'text-secondary' }])]}
      stroke={isSlow ? LOOKS.failed.stroke : stroke} strokeWidth={isSlow ? LOOKS.failed.width : width} dashes={dashes}
      data={{ ...box.data, 'data-state': state }}
    />
  )
}
