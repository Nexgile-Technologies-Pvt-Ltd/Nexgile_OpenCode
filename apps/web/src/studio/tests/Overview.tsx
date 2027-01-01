/** All tests of a project at a glance (EVL-4): those of the package, the sets of settled cases, and what no test touches. */
import { Suspense, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioTests, StudioTestsMade, StudioTestSet } from '@nexgile/platform-client'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { formatNumber } from '../../format'
import { PrimaryButton, SECONDARY_BUTTON_CLASS } from '../../pages/page-parts'
import { LoadingRows } from '../../shell/LoadingState'
import { ShellLink } from '../../shell/ShellLink'
import type { StudioClient } from '../home-store'
import { usePress } from '../meanwhile'
import { useOnce } from '../once'
import { Waiting } from '../proposed/Waiting'
import { LINK, SaidHere } from '../changes/parts'
import { Refused, resultWords, Section, SUMMARY } from './parts'
import { testsProblem } from './problems'
import type { TestsPlace } from './place'
import { Untouched } from './Untouched'

const FitHint = lazyPart(() => import('../judges/Fit').then((module) => ({ default: module.FitHint })), { isQuiet: true })
const Trend = lazyPart(() => import('../trend/Trend').then((module) => ({ default: module.Trend })))

interface OverviewProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  place: TestsPlace
  hrefOf(to: Partial<TestsPlace>): string
  /** Where somebody checks a rule or an action, named as in `made_from`: `rule:refund-allowed`. */
  checkHref(entry: string): string
  /** Where the tests run. */
  runHref: string
  onMove(): void
  heading: RefObject<HTMLHeadingElement>
  tests: StudioTests
  /** The newest version of the project. */
  version: number
  mayEdit: boolean
  /** The part of the judges, of the tests from real cases and of the trend is switched on (QUA-1, QUA-3, QUA-6). */
  hasQuality: boolean
  /** How many steps decide between classes with a score (FLW-6). 0 too while this part is switched off. */
  classSteps: number
  onChanged(): void
  /** Reads the newest version of the project. */
  onReload(): Promise<void>
}

export function Overview({ client, params, place, hrefOf, checkHref, runHref, onMove, heading, tests, version, mayEdit, hasQuality, classSteps, onChanged, onReload }: OverviewProps) {
  const { t } = useTranslation()
  const hasTests = tests.package.byHand + tests.package.made + tests.sets.length > 0
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('studio.tests.title')}</h2>
        {/* they run where the release asks for their report: whoever has tests finds the way there first */}
        {hasTests && <ShellLink href={runHref} className={SECONDARY_BUTTON_CLASS} data-to-run-tests="">{t('studio.trend.toRelease')}</ShellLink>}
      </div>
      <Section title={t('studio.tests.sets.title')} name="sets">
        <p className="text-secondary">{t('studio.tests.sets.about')}</p>
        {tests.sets.length === 0 && <p className="text-label-sm text-secondary" data-no-sets="">{t('studio.tests.sets.none')}</p>}
        {tests.sets.length > 0 && (
          <ul role="list" className="flex min-w-0 flex-col gap-2">
            {tests.sets.map((set) => <SetLine key={set.id} set={set} title={tests.tested.find(({ kind, id }) => kind === set.tests.kind && id === set.tests.id)?.title ?? set.tests.id} href={hrefOf({ set: set.id })} onMove={onMove} />)}
          </ul>
        )}
        {mayEdit && (
          <div className="flex min-w-0 flex-wrap gap-2">
            <ShellLink href={hrefOf({ page: 'new' })} onClick={onMove} className={SECONDARY_BUTTON_CLASS} data-new-set="">{t('studio.tests.sets.new')}</ShellLink>
            {hasQuality && <ShellLink href={hrefOf({ page: 'saved' })} onClick={onMove} className={SECONDARY_BUTTON_CLASS} data-take-in="">{t('studio.tests.saved.new')}</ShellLink>}
          </div>
        )}
      </Section>
      {hasQuality && (
        <div className="grid min-w-0 gap-4 lg:grid-cols-2 xl:grid-cols-4">
          <Waiting client={client} params={params} hrefOf={hrefOf} onMove={onMove} />
          <Section title={t('studio.judges.title')} name="judges">
            <p className="text-secondary">{t('studio.judges.overview')}</p>
            <Suspense fallback={<div data-answer-waits="" />}><FitHint client={client} params={params} version={version} /></Suspense>
            <ShellLink href={hrefOf({ page: 'judges' })} onClick={onMove} className={`${SECONDARY_BUTTON_CLASS} w-fit`} data-to-judges="">{t('studio.judges.toJudges')}</ShellLink>
          </Section>
          <Section title={t('studio.rounds.users')} name="simulate">
            <p className="text-secondary">{t('studio.rounds.overview')}</p>
            <ShellLink href={hrefOf({ page: 'simulate' })} onClick={onMove} className={`${SECONDARY_BUTTON_CLASS} w-fit`} data-to-simulate="">{t('studio.rounds.toUsers')}</ShellLink>
          </Section>
          <Section title={t('studio.improve.title')} name="improve">
            <p className="text-secondary">{t('studio.improve.overview')}</p>
            <ShellLink href={hrefOf({ page: 'improve' })} onClick={onMove} className={`${SECONDARY_BUTTON_CLASS} w-fit`} data-to-improve="">{t('studio.improve.toImprove')}</ShellLink>
          </Section>
        </div>
      )}
      {classSteps > 0 && (
        <Section title={t('studio.classes.title')} name="scores">
          <p className="text-secondary">{t('studio.classes.overview', { count: classSteps, number: formatNumber(classSteps) })}</p>
          <ShellLink href={hrefOf({ page: 'scores' })} onClick={onMove} className={`${SECONDARY_BUTTON_CLASS} w-fit`} data-to-scores="">{t('studio.classes.toScores')}</ShellLink>
        </Section>
      )}
      {hasQuality && <Suspense fallback={<Section title={t('studio.trend.titleNone')} name="trend"><LoadingRows label={t('studio.trend.reading')} /></Section>}><Trend {...{ client, params, place, hrefOf, onMove, version }} /></Suspense>}
      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <OfPackage client={client} params={params} checkHref={checkHref} tests={tests} mayEdit={mayEdit} onChanged={onChanged} onReload={onReload} />
        <Section title={t('studio.tests.untouched.title')} name="untouched">
          {tests.untouched ? <Untouched untouched={tests.untouched} mayDecide={tests.mayDecide} hasLocked={tests.sets.some(({ locked }) => locked > 0)} /> : <p>{t('studio.tests.untouched.tooLarge')}</p>}
        </Section>
      </div>
    </>
  )
}

function SetLine({ set, title, href, onMove }: { set: StudioTestSet; title: string; href: string; onMove(): void }) {
  const { t } = useTranslation()
  const { ready, open } = set.cases
  if (set.runs) return <RunsLine set={set} runs={set.runs} href={href} onMove={onMove} />
  return (
    <li className="flex min-w-0 flex-col gap-1 rounded-md border border-border p-3" data-test-set={set.id}>
      <h4 dir="auto" className="font-semibold wrap-anywhere"><ShellLink href={href} onClick={onMove} className={LINK.replace('text-label-sm ', '')}>{set.title}</ShellLink></h4>
      <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{t(`studio.tests.sets.tests.${set.tests.kind}`, { title })} {set.owner ? t('studio.tests.sets.owner', { name: set.owner.name ?? t('studio.tests.somebody') }) : t('studio.tests.sets.noOwner')}</p>
      <p>
        {[
          t('studio.tests.sets.ready', { count: ready, number: formatNumber(ready) }),
          ...(set.locked > 0 ? [t('studio.tests.sets.locked', { count: set.locked, number: formatNumber(set.locked) })] : []),
          ...(open > 0 ? [t('studio.tests.sets.questions', { count: open, number: formatNumber(open) })] : []),
        ].join(', ')}
      </p>
      {set.isThere && set.allWithRelease && <p className="text-label-sm text-secondary" data-set-all-run="">{t('studio.tests.sets.allWithRelease')}</p>}
      {!set.isThere && <p className="text-destructive" data-set-not-there="">{t('studio.tests.set.notThere')}</p>}
      {set.isThere && set.results && ready + set.locked > 0 && <p data-set-results="">{t('studio.tests.results.now', { results: resultWords(t, { passed: set.results.open.passed + set.results.locked.passed, failed: set.results.open.failed + set.results.locked.failed, couldNotRun: set.results.open.couldNotRun + set.results.locked.couldNotRun }) })}</p>}
    </li>
  )
}

/** A set out of real runs (EVA-6): whether somebody has to look at them, and what is on its way into the project. */
function RunsLine({ set, runs: { from, counts, asked }, href, onMove }: { set: StudioTestSet; runs: NonNullable<StudioTestSet['runs']>; href: string; onMove(): void }) {
  const { t } = useTranslation()
  const said = (['decided', 'wait', 'rows', 'files'] as const).map((key) => [key, key === 'wait' ? counts.toLookAt : counts[key]] as const).filter(([, count]) => count > 0)
  return (
    <li className="flex min-w-0 flex-col gap-1 rounded-md border border-border p-3" data-test-set={set.id} data-of-runs="">
      <h4 dir="auto" className="font-semibold wrap-anywhere"><ShellLink href={href} onClick={onMove} className={LINK.replace('text-label-sm ', '')}>{set.title}</ShellLink></h4>
      <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{from ? t('studio.tests.runs.from', { runtime: from.runtime }) : t('studio.tests.runs.fromFile')} {set.owner ? t('studio.tests.sets.owner', { name: set.owner.name ?? t('studio.tests.somebody') }) : t('studio.tests.sets.noOwner')}</p>
      {said.length > 0 && <p>{said.map(([key, count]) => t(`studio.tests.runs.into.${key}`, { count, number: formatNumber(count) })).join(' ')}</p>}
      {asked && <p className="font-medium" data-set-asked={asked.for}>{t('studio.tests.runs.waits', { name: asked.by?.name ?? t('studio.registry.somebody') })}</p>}
    </li>
  )
}

/** The tests that are files of the package, and those that a program makes again. */
function OfPackage({ client, params, checkHref, tests, mayEdit, onChanged, onReload }: Pick<OverviewProps, 'client' | 'params' | 'checkHref' | 'tests' | 'mayEdit' | 'onChanged' | 'onReload'>) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [made, setMade] = useState<StudioTestsMade | null>(null)
  const { byHand, made: byProgram, old, without, unreadable } = tests.package
  const press = usePress(testsProblem)
  const once = useOnce()
  const make = async () => {
    const now = press()
    setBusy(true)
    setError(null)
    setMade(null)
    try {
      const report = await once(tests.version, (idempotencyKey) => client.call('studio.tests.make', { params, body: { base: tests.version } }, { idempotencyKey }))
      setMade(report)
      if (report.saved) await onReload()
    } catch (caught) {
      setError(caught)
      now.failed(caught)
      // somebody saved another version meanwhile: the next press is about that one
      void onReload()
    }
    onChanged()
    setBusy(false)
  }
  // The tests of what nobody has approved yet stay as they are until somebody does: a press would change nothing
  const canMake = without.length > 0 || old.some(({ why }) => why !== 'not_approved')
  return (
    <Section title={t('studio.tests.package.title')} name="package">
      <p className="text-label-sm text-secondary tabular-nums">{t('studio.tests.package.count', { byHand: formatNumber(byHand), made: formatNumber(byProgram) })}</p>
      {unreadable > 0 && <p>{t('studio.tests.package.unreadable', { count: unreadable })}</p>}
      {old.length > 0 && (
        <details open={old.length <= 5 || undefined} data-old-tests={old.length}>
          <summary className={SUMMARY}>{t('studio.tests.package.old', { count: old.length })}</summary>
          <ul className="mt-2 flex list-disc flex-col gap-1 ps-7 text-label-sm marker:text-accent">{old.map(({ entry, title, why }) => <li key={entry} dir="auto" className="wrap-anywhere">{t(`studio.tests.package.why.${why}`, { title })}{why === 'not_approved' && <> <ShellLink href={checkHref(entry)} className={LINK} aria-label={t('studio.tests.package.checkThis', { title })} data-check-first={entry}>{t('studio.tests.package.check')}</ShellLink></>}</li>)}</ul>
        </details>
      )}
      {without.length > 0 && (
        <details open={without.length <= 5 || undefined} data-without-tests={without.length}>
          <summary className={SUMMARY}>{t('studio.tests.package.without', { count: without.length })}</summary>
          <ul className="mt-2 flex list-disc flex-col gap-1 ps-7 text-label-sm marker:text-accent">{without.map(({ entry, title }) => <li key={entry} dir="auto" className="wrap-anywhere">{title}</li>)}</ul>
        </details>
      )}
      <p className="text-label-sm text-secondary">{t('studio.tests.package.about')}</p>
      {old.length > 0 && !canMake && <p data-approve-first="">{t('studio.tests.package.approveFirst')}</p>}
      {mayEdit && canMake && <PrimaryButton onClick={() => void make()} disabled={busy} className="w-fit" data-make-tests="">{t(busy ? 'studio.tests.package.making' : 'studio.tests.package.make')}</PrimaryButton>}
      <Refused error={error} />
      <SaidHere isResult>
        {made && (
          <div className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3" data-made-report={made.version}>
            <p className="font-medium">{made.saved ? t('studio.tests.package.saved', { version: made.version, added: formatNumber(made.added), changed: formatNumber(made.changed), removed: formatNumber(made.removed) }) : t('studio.tests.package.nothingNew')}</p>
            {made.notes.some(({ notes }) => notes.length > 0) && (
              <details>
                <summary className={SUMMARY}>{t('studio.tests.package.notes')}</summary>
                <ul className="mt-1 flex flex-col gap-2">
                  {made.notes.filter(({ notes }) => notes.length > 0).map(({ entry, title, notes }) => (
                    <li key={entry} dir="auto" className="wrap-anywhere"><span className="font-medium">{title}</span><ul className="flex list-disc flex-col gap-1 ps-5">{notes.map((note, index) => <li key={index}>{note}</li>)}</ul></li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
      </SaidHere>
    </Section>
  )
}
