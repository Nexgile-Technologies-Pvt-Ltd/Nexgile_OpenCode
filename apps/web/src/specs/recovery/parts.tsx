/** RPO-7.3: small pieces of the page of a long recovery run: its state and that of an area, a boxed sentence, and one request at a time. */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { RecoveryArea, RecoveryAreaState, RecoveryRun, RecoveryRunState } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { useSendOf } from '../hooks/use-send'
import { areaStateKey, isCheckRun, placeWords, recoveryProblem, RUN_STATE_KEYS, wasDiscarded, type RecoveryProblem } from './model'

const BADGE = 'inline-flex w-fit shrink-0 items-center rounded border px-1.5 py-0.5 text-label-sm'
const LOOK = { plain: 'border-border text-foreground/80', going: 'border-info/50 bg-info-tint', good: 'border-border bg-accent-tint', bad: 'border-destructive/60 text-destructive' } as const
const RUN_LOOK = { planning: 'going', reading: 'going', planned: 'plain', running: 'going', paused: 'bad', done: 'good', stopped: 'plain', failed: 'bad' } as const satisfies Record<RecoveryRunState, keyof typeof LOOK>
const AREA_LOOK = { waiting: 'plain', running: 'going', done: 'good', failed: 'bad', left_out: 'plain' } as const satisfies Record<RecoveryAreaState, keyof typeof LOOK>

export function RunBadge({ run }: { run: Pick<RecoveryRun, 'state' | 'startedAt'> }) {
  const { t } = useTranslation()
  const { state } = run
  return <span className={`${BADGE} ${LOOK[RUN_LOOK[state]]}`} data-recovery-state={state}>{t(wasDiscarded(run) ? 'specs.recovery.state.discarded' : RUN_STATE_KEYS[state])}</span>
}

export function AreaBadge({ state, over }: { state: RecoveryAreaState; over: boolean }) {
  const { t } = useTranslation()
  return <span className={`${BADGE} ${LOOK[AREA_LOOK[state]]}`} data-recovery-area-state={state}>{t(areaStateKey(state, over))}</span>
}

export function Tick({ checked, busy, onChange, children, ...data }: { checked: boolean; busy: boolean; onChange(checked: boolean): void; children: ReactNode; [data: `data-${string}`]: string | undefined }) {
  return (
    <label className="flex min-h-11 min-w-0 items-start gap-2 py-1.5 text-label-sm">
      <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-[var(--color-accent)]" checked={checked} disabled={busy} onChange={(event) => onChange(event.target.checked)} {...data} />
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </label>
  )
}

export const Boxed = ({ children, ...data }: { children: ReactNode; [data: `data-${string}`]: string | number | undefined }) => (
  <p className="rounded-md border border-info/50 bg-info-tint px-3 py-2 text-label-sm wrap-anywhere" {...data}>{children}</p>
)

/** The rest of a list, folded: its line says how much there is, and once it is open that it can show fewer again. */
export function TheRest({ words, children }: { words: string; children: ReactNode }) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  return (
    <details className="min-w-0 text-label-sm" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer py-1.5 font-medium">{isOpen ? t('specs.recovery.fewer') : words}</summary>
      {children}
    </details>
  )
}

/** A folder or file of an area. */
export function PlaceName({ path }: { path: string }) {
  const { t } = useTranslation()
  const words = placeWords(path)
  return <>{words.path !== null && <span className="break-all font-mono">{words.path}</span>}{words.path !== null && words.key && ' '}{words.key && t(words.key)}</>
}

/** "Run of 22 December 2026, 09:00", or "Check of the rules of …" (OLD-3). */
export function useRunName(): (run: Pick<RecoveryRun, 'kind' | 'createdAt'>) => string {
  const { t } = useTranslation()
  return (run) => t(isCheckRun(run) ? 'specs.recovery.check.runOf' : 'specs.recovery.runOf', { date: formatDateTime(run.createdAt) })
}

/** A person by name; a deleted account has none. */
export function usePersonName(): (person: RecoveryArea['chatOf']) => string {
  const { t } = useTranslation()
  return (person) => (person === null ? t('specs.workItems.formerMember') : (person.name ?? t('specs.members.unnamed')))
}

export const useSend = (onStale: (found: RecoveryProblem) => void) => useSendOf(recoveryProblem, onStale)
