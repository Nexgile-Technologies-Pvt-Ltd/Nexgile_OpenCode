/** One try as it runs (STU-10): how far it is, each step, and what came of it. In a comparison there are up to four of them side by side. */
import { useCallback, useId, useMemo, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { PackageModel } from '@nexgile/agent-spec/files'
import { SecondaryButton, SECONDARY_BUTTON_CLASS } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { Problem, Reading, SaidHere } from '../changes/parts'
import { dollars } from '../runtimes/runtime-words'
import type { StudioClient } from '../home-store'
import { usePress } from '../meanwhile'
import { useOnce } from '../once'
import { canBeTest } from './as-test'
import { Refused, Shown } from './parts'
import type { TryPlace } from './place'
import { inPlace, standingsIn } from './standing'
import { keyOfStart, stepToBeginAt } from './start'
import { StepCard } from './StepCard'
import { runsAtOf } from './WrittenFiles'
import { endedWith, needsSomebody, tookMs, type StepName } from './steps'
import type { SaidToTry, SeenTry } from './seen'
import { isForGood, type TryStore } from './try-store'
import type { Say } from './use-saying'
import { failureWords, stepTitle, tookWords, tryProblem, TRY_STATES } from './words'

const NOTHING_SAID: readonly SaidToTry[] = []

export interface TryColumnProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  store: TryStore
  model: PackageModel
  nameOf: (step: { key: string; id: string }) => StepName
  mayEdit: boolean
  /** Several models work on the same input. */
  isOneOfSeveral: boolean
  hrefOf(to: Partial<TryPlace>): string
  onMove(): void
  onMakeTest(seen: SeenTry): void
}

/** The role that was asked for, and the name of the model that answered. */
function modelOf(seen: SeenTry): { role: string | null; name: string | null } {
  const names = new Set(seen.steps.flatMap(({ models }) => models.flatMap(({ model }) => (model === null ? [] : [model]))))
  return { role: seen.try.model, name: names.size === 0 ? null : [...names].join(', ') }
}

const NOTHING_YET = { kind: 'workflow', id: '' } as const

export function TryColumn({ client, params, store, model, nameOf, mayEdit, isOneOfSeveral, hrefOf, onMove, onMakeTest }: TryColumnProps) {
  const { t } = useTranslation()
  const headingId = useId()
  const { seen, error } = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<unknown>(null)
  const tryId = store.tryId
  const start = seen?.try.start ?? NOTHING_YET
  const started = keyOfStart(start)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- each look has a new one that says the same
  const standingOf = useMemo(() => standingsIn(model, start), [model, started])
  const isOver = seen !== null && seen.isWhole && seen.try.state !== 'waiting' && seen.try.state !== 'running'
  const endedAt = seen?.try.endedAt ?? null
  const steps = useMemo(() => {
    const all = seen?.steps ?? []
    return inPlace(isOver ? all.map((step) => endedWith(step, endedAt)) : all, standingOf)
  }, [seen?.steps, isOver, endedAt, standingOf])
  const fileNames = useMemo(() => Object.assign({}, ...steps.map(({ files }) => files)) as Record<string, string>, [steps])
  const once = useOnce()
  const press = usePress(tryProblem)
  const say = useCallback<Say>(async (what) => {
    const { number } = await once(what, (idempotencyKey) => client.call('studio.tries.say', { params: { ...params, tryId }, body: { what } }, { idempotencyKey }))
    store.now()
    return number
  }, [client, params, store, tryId, once])
  const stop = async () => {
    const now = press()
    setBusy(true)
    setRefused(null)
    try {
      await client.call('studio.tries.stop', { params: { ...params, tryId } })
    } catch (caught) {
      setRefused(caught)
      now.failed(caught)
    }
    store.now()
    setBusy(false)
  }
  if (!seen) return <div className="min-w-0" data-try-column={tryId}>{error === null ? <Reading text={t('studio.try.page.reading')} /> : <Problem error={error} onRetry={store.now} />}</div>

  const { try: one, said, result, failure } = seen
  const isRunning = one.state === 'waiting' || one.state === 'running'
  const onSay = mayEdit && one.state === 'running' ? say : null
  /** A new try can begin at a step that the package still has. */
  const againHref = (key: string): string | null => (mayEdit && !isRunning && one.state !== 'not_run' && stepToBeginAt(model, one.start, key) ? hrefOf({ again: one.id, step: key }) : null)
  const waitsAt = one.state === 'running' ? steps.find(needsSomebody) : undefined
  const { role, name } = modelOf(seen)
  const took = tookMs({ startedAt: one.takenAt, endedAt: one.endedAt }, seen.seenAt)
  const heading = isOneOfSeveral ? (role === null ? t('studio.try.models.asPackage') : name ? t('studio.try.models.one', { role, model: name }) : role) : t('studio.try.page.steps')
  const runsAt = runsAtOf(one)
  const failedStep = result?.problem?.step ? steps.find(({ key }) => key === result.problem!.step) : undefined
  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-background p-3 text-label" data-try-column={one.id} data-try-state={one.state} data-try-role={role ?? ''}>
      <header className="flex min-w-0 flex-col gap-2">
        <h2 id={headingId} dir="auto" className="font-semibold wrap-anywhere">{heading}</h2>
        <dl className="grid min-w-0 grid-cols-3 gap-2">
          <div className="min-w-0"><dt className="text-label-sm text-secondary">{t('studio.try.page.state')}</dt><dd className={`font-medium ${one.state === 'failed' || one.state === 'overdue' || one.state === 'not_run' ? 'text-destructive' : ''}`} data-try-is="">{t(TRY_STATES[one.state])}</dd></div>
          <div className="min-w-0"><dt className="text-label-sm text-secondary">{t('studio.try.page.time')}</dt><dd data-try-time="">{took === null ? '–' : tookWords(t, took)}</dd></div>
          <div className="min-w-0"><dt className="text-label-sm text-secondary">{t('studio.try.page.cost')}</dt><dd data-try-cost="">{one.costUsd === null ? '–' : dollars(one.costUsd)}</dd></div>
        </dl>
        {!isOneOfSeveral && one.pins > 0 && <p className="text-label-sm text-secondary" data-began-with-pins={one.pins}>{t('studio.try.pins.beganWith', { count: one.pins })}</p>}
        {!isOneOfSeveral && name && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-try-model-name="">{role === null ? t('studio.try.page.model', { model: name }) : t('studio.try.models.one', { role, model: name })}</p>}
        {/* Read out once when it changes, not with each step */}
        <p role="status" className="wrap-anywhere empty:sr-only" data-try-now="">
          {one.state === 'waiting' ? t('studio.try.page.notTaken', { runtime: one.runtime.name }) : waitsAt ? t(waitsAt.waits ? 'studio.try.page.waitsAt' : mayEdit ? 'studio.try.page.asksYou' : 'studio.try.page.asks', { step: stepTitle(t, nameOf(waitsAt)) }) : isRunning ? null : t('studio.try.page.over')}
        </p>
        {mayEdit && isRunning && <SecondaryButton onClick={() => void stop()} disabled={busy} className="w-fit" data-stop-try="">{t(busy ? 'studio.try.page.stopping' : 'studio.try.page.stop')}</SecondaryButton>}
        <Refused error={refused} />
        {error !== null && isForGood(error) && <Refused error={error} />}
        <SaidHere>{error !== null && !isForGood(error) && <p className="text-destructive" data-no-answer="">{t('studio.try.page.noAnswer')}</p>}</SaidHere>
      </header>

      {failure && (
        <div className="flex min-w-0 flex-col gap-1 rounded-md border border-destructive/40 p-3" role="alert" data-try-failure={failure.reason}>
          <p className="text-destructive">{failureWords(t, failure)}</p>
          {failure.message && <p dir="auto" className="text-label-sm wrap-anywhere">{failure.message}</p>}
        </div>
      )}
      {steps.length > 0 && (
        <ol role="list" className="flex min-w-0 flex-col gap-1.5" aria-label={t('studio.try.page.steps')} data-try-steps={steps.length}>
          {steps.map((step) => (
            <StepCard
              key={step.key} tryId={one.id} step={step} name={nameOf(step)} model={model} now={step.endedAt === null ? seen.seenAt : 0} said={needsSomebody(step) ? said : NOTHING_SAID} onSay={onSay}
              againHref={againHref(step.key)} start={isRunning ? null : start} runsAt={runsAt} onMove={onMove}
            />
          ))}
        </ol>
      )}
      {seen.isCut && <p className="text-secondary" data-try-cut="">{t('studio.try.page.cut')}</p>}
      {result && (
        <div className="flex min-w-0 flex-col gap-2 rounded-md border border-border bg-sunken p-3" data-try-result={result.state}>
          <h3 className="font-semibold">{t('studio.try.page.result')}</h3>
          {result.problem && <p dir="auto" className="text-destructive wrap-anywhere">{failedStep ? t('studio.try.page.problemAt', { step: stepTitle(t, nameOf(failedStep)), problem: result.problem.message }) : result.problem.message}</p>}
          <Shown label={t('studio.try.page.output')} value={result.output} fields={[]} name="result" files={fileNames} />
          {!result.problem && result.output === null && <p className="text-secondary">{t('studio.try.page.noOutput')}</p>}
        </div>
      )}
      {!isRunning && mayEdit && (
        <div className="flex flex-wrap gap-2">
          <ShellLink href={hrefOf({ again: one.id })} onClick={onMove} className={SECONDARY_BUTTON_CLASS} data-try-again="">{t('studio.try.page.again')}</ShellLink>
          {canBeTest(one) && <SecondaryButton onClick={() => onMakeTest(seen)} data-make-test="">{t('studio.try.page.makeTest')}</SecondaryButton>}
        </div>
      )}
    </section>
  )
}
