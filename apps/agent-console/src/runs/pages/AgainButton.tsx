/**
 * A run that failed goes on from the step at which it failed, when an operator lets that step run again. The Runtime says from where, and what
 * has to be done before (`goesOnFrom`).
 */
import { useRef } from 'react'
import { ApiError, type Answer } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useConsole, useTexts, type Shown } from '../../state/console.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { OVER } from '../follow.ts'
import type { Times } from '../times.ts'
import { nameIn } from '../types.ts'
import { placeOf, Words } from '../words.ts'

type Run = Answer<'runs.get'>

/** What is different from "the step is done once more", by the code of the error. */
export const EFFECTS: Record<string, TextKey> = {
  action_unknown: 'runs.again.action_unknown',
  approval_refused: 'runs.again.approval_refused',
  budget_over: 'runs.again.budget_over',
  budget_reached: 'runs.again.budget_reached',
  data_changed: 'runs.again.data_changed',
  no_answer: 'runs.again.no_answer',
  no_event: 'runs.again.no_event',
  not_answered: 'runs.again.not_answered',
  nothing_done: 'runs.again.nothing_done',
  outdated: 'runs.again.outdated',
  plan_refused: 'runs.again.no_answer',
  rule_not_in_use: 'runs.again.outdated',
}

export interface RunAgainProps {
  area: AreaOfMe
  known: Shown<Run>
  times: Times
  /** `byOthers`: somebody else was faster. */
  onDone(byOthers: boolean): void
}

/** The button with its dialog. */
export function AgainButton({ area, known, times, onDone }: RunAgainProps) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const run = known.data
  const became = useRef<'again' | 'byOthers' | 'other'>('again')
  const lastBefore = useRef<string | null>(null)
  if (!run?.goesOnFrom) return null
  const { step } = run.goesOnFrom
  const send = async (reason: string): Promise<void> => {
    lastBefore.current = run.lastEventAt
    try {
      await client('runs.retry_step', { params: { area: area.id, run: run.id }, body: { step, reason } })
      became.current = 'again'
    } catch (error) {
      if (!(error instanceof ApiError && error.code === 'conflict')) throw error
      // It goes on already, or something has to be done before: the page says so when the dialog is gone
      became.current = error.reason === 'not_failed' ? 'byOthers' : 'other'
    }
  }
  const hasArrived = (): boolean => run.lastEventAt !== lastBefore.current
  const effect = nameIn(EFFECTS, run.error?.code ?? '')
  const kind = nameIn(run.names.steps, placeOf(step).id)?.kind ?? ''
  return (
    <ReasonDialog
      label={t('runs.again')}
      title={t('runs.again.title', { step: visible(new Words(texts, { release: null, ...run.names, people: {}, keys: {} }, times).step(step)) })}
      confirm={t('runs.again.now')}
      confirmLook="main"
      reasonLabel={t('runs.again.reason')}
      send={send}
      failed={({ error, isHeard }) => (error ? <ErrorWords error={error} /> : <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'runs.again.unsure')}</Notice>)}
      refresh={() => void known.refresh()}
      at={known.at}
      hasArrived={hasArrived}
      goesAway
      said={() => (became.current === 'again' ? t('runs.again.done') : null)}
      onDone={() => onDone(became.current === 'byOthers')}
    >
      <div className="space-y-1 text-label">
        <p>{t('runs.again.effect')}</p>
        {['agent', 'improve'].includes(kind) && <p>{t('runs.again.agent')}</p>}
        {kind === 'plan' && <p>{t('runs.again.plan')}</p>}
        {kind === 'computer' && <p>{t('runs.again.computer')}</p>}
        {kind === 'workbench' && <p>{t('runs.again.workbench')}</p>}
        {effect && <p>{t(effect)}</p>}
        {effect === 'runs.again.action_unknown' && (
          <p>
            <Link to={areaPath(area.id, 'inbox', 'unknown')} className="font-medium underline underline-offset-2">
              {t('agents.problem.unknown_results.go')}
            </Link>
          </p>
        )}
        {run.parentRunId !== null && <p>{t('runs.again.parent')}</p>}
      </div>
    </ReasonDialog>
  )
}

export interface WhyNotProps {
  area: string
  run: Run
  now: number
  times: Times
}

/** For a run that failed and that cannot go on, or not yet. */
export function WhyNot({ area, run: { deadlineAt, goesOnFrom, repeatedBy, names }, now: at, times }: WhyNotProps) {
  const texts = useTexts()
  const { t } = texts
  const [now] = repeatedBy
  if (now)
    return (
      <Notice>
        <p>{t('runs.again.repeated')}</p>
        <Link to={areaPath(area, 'runs', now.id)} className="font-medium underline underline-offset-2">
          {t('runs.again.after.go')}
        </Link>
      </Notice>
    )
  if (goesOnFrom?.after) {
    const { step, after } = goesOnFrom
    const words = new Words(texts, { release: null, ...names, people: {}, keys: {} }, times)
    const how = after.state === 'failed' ? 'failed' : OVER.has(after.state) ? 'over' : 'open'
    return (
      <Notice>
        <p>{t(`runs.again.after.${how}`, { step: visible(words.step(step)), workflow: visible(words.workflow(after.workflow)) })}</p>
        <Link to={areaPath(area, 'runs', after.id)} className="font-medium underline underline-offset-2">
          {t('runs.again.after.go')}
        </Link>
      </Notice>
    )
  }
  return deadlineAt !== null && Date.parse(deadlineAt) <= at ? <Notice>{t('runs.again.overdue')}</Notice> : null
}
