/**
 * The tests of a project (EVL-4, docs/agents/test-sets.md): those of the package, the sets of settled cases, and what no test touches. The
 * address names the set that is open, a page of it, and which of its cases are shown.
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LoadingRows } from '../../shell/LoadingState'
import { ArrowLeft } from 'lucide-react'
import { PAGE_STACK } from '../layout'
import type { StudioTestSet } from '@nexgile/platform-client'
import { platform } from '../../shell/platform'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { navigateShell, useShellSearch } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem, SCROLLS } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { classStepsOf } from '../classes/steps'
import { useGap } from '../gaps'
import { focusLater, useStillAt, type TakeFocus } from '../meanwhile'
import { studioProjectPath } from '../paths'
import type { ProjectViewProps } from '../project/views'
import { FilePage } from './FilePage'
import { Overview } from './Overview'
import { placeOf, queryOf, type TestsPlace } from './place'
import { SetForm } from './SetForm'
import { SetPage } from './SetPage'
import { useKept } from './use-kept'
import { fieldsOf } from './values'

const JudgesPage = lazy(() => import('../judges/JudgesPage').then((module) => ({ default: module.JudgesPage })))
const ProposedPage = lazy(() => import('../proposed/ProposedPage').then((module) => ({ default: module.ProposedPage })))
const ReportPage = lazy(() => import('../trend/ReportPage').then((module) => ({ default: module.ReportPage })))
const SimulatePage = lazy(() => import('../simulate/SimulatePage').then((module) => ({ default: module.SimulatePage })))
const ImprovePage = lazy(() => import('../improve/ImprovePage').then((module) => ({ default: module.ImprovePage })))
const ScoresPage = lazy(() => import('../classes/ScoresPage').then((module) => ({ default: module.ScoresPage })))
/** They read something else than the page with all tests, and say themselves when they are there. Each group stands behind its own switch: `studio.gaps.qua` and `studio.gaps.flw`. */
const OF_QUALITY: ReadonlySet<string | null> = new Set(['judges', 'proposed', 'report', 'simulate', 'improve'])
const OF_FLOW: ReadonlySet<string | null> = new Set(['scores'])

export default function TestsView({ project, version, files, read, findings, mayEdit, onReload, history, client = platform }: ProjectViewProps & { client?: StudioClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const search = useShellSearch()
  const hasQuality = useGap('qua', org.orgId)
  const hasScores = useGap('flw', org.orgId)
  const place = useMemo(() => {
    const asked = placeOf(search)
    return (OF_QUALITY.has(asked.page) && !hasQuality) || (OF_FLOW.has(asked.page) && !hasScores) ? placeOf('') : asked
  }, [search, hasQuality, hasScores])
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id }), [org.orgId, project.id])
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new version of the project is a reason to ask again: another rule gives other results
  const ask = useCallback((signal: AbortSignal) => client.call('studio.tests.get', { params }, { signal }), [client, params, version])
  const { value: tests, error, again } = useKept(ask)
  const hrefOf = useCallback((to: Partial<TestsPlace>) => studioProjectPath(org.slug, project.id, 'tests', queryOf(to)), [org.slug, project.id])
  const checkHref = useCallback((entry: string) => studioProjectPath(org.slug, project.id, 'map', { entry: entry.replace(':', '/') }), [org.slug, project.id])
  /** What the person just did, for them to read and for a screen reader to say. */
  const [done, setDone] = useState<string | null>(null)

  // The focus follows what the person does, and stays where it is when a page opens by its address
  const heading = useRef<HTMLHeadingElement>(null)
  const moving = useRef<TakeFocus | null>(null)
  // The person may have gone on by the time of the answer, and its words are not about what they see now
  const isStillThere = useStillAt(`${place.set} ${place.page} ${place.list} ${place.proposal} ${place.report} ${place.round} ${place.talk} ${place.group} ${place.workflow} ${place.step}`)
  const go = (to: Partial<TestsPlace>, words: string, focus: TakeFocus) => {
    if (!isStillThere()) return
    moving.current = focus
    setDone(words)
    navigateShell(hrefOf(to), { replace: true })
  }
  const onSay = (words: string | null) => { if (isStillThere()) setDone(words) }
  const onMove = () => {
    moving.current = focusLater()
    setDone(null)
  }
  const where = `${place.set} ${place.page}`
  const settle = useCallback(() => {
    moving.current?.(heading.current)
    moving.current = null
  }, [])
  const isOfOthers = OF_QUALITY.has(place.page) || OF_FLOW.has(place.page)
  const isThere = tests !== null && !isOfOthers
  useEffect(() => {
    if (isThere) settle()
  }, [where, isThere, settle])

  const classSteps = useMemo(() => classStepsOf(read.package.model).length, [read])
  const set: StudioTestSet | undefined = tests?.sets.find(({ id }) => id === place.set)
  const fields = useMemo(() => (set ? fieldsOf(read.package.model, set.tests) : { input: [], decision: [] }), [read, set])
  const testedTitle = set && (tests!.tested.find(({ kind, id }) => kind === set.tests.kind && id === set.tests.id)?.title ?? set.tests.id)
  const shared = { client, params, hrefOf, onMove, heading }
  const back: { to: Partial<TestsPlace>; words: string } = place.set !== null && place.page !== null ? { to: { set: place.set }, words: 'studio.tests.backToSet' }
    : place.proposal !== null ? { to: { page: 'proposed' }, words: 'studio.proposed.all' }
      : place.step !== null ? { to: { page: 'scores' }, words: 'studio.classes.all' } : { to: {}, words: 'studio.tests.back' }
  return (
    <div className={SCROLLS} data-keeps-place="page" data-tests-view={place.page ?? (place.set ? 'set' : 'all')} data-ready={tests ? '' : undefined}>
      <div className={PAGE_STACK}>
        {(place.set !== null || place.page !== null) && (
          <p><ShellLink href={hrefOf(back.to)} onClick={onMove} className={`${LINK} inline-flex items-center gap-1.5 rounded-lg py-1`} data-tests-back=""><ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />{t(back.words)}</ShellLink></p>
        )}
        <p role="status" className="rounded-md bg-fill-selected px-3 py-2 text-label-sm empty:sr-only" data-tests-done="">{done}</p>
        {error !== null && !isOfOthers && <Problem error={error} onRetry={again} />}
        {!tests && error === null && !isOfOthers && <LoadingRows label={t('studio.tests.reading')} />}
        {tests && place.set === null && place.page === null && <Overview {...shared} checkHref={checkHref} tests={tests} mayEdit={mayEdit} hasQuality={hasQuality} classSteps={hasScores ? classSteps : 0} place={place} version={version} onChanged={again} onReload={onReload} />}
        {place.page === 'judges' && (
          <Suspense fallback={<LoadingRows label={t('studio.judges.reading')} />}>
            <JudgesPage {...shared} onShown={settle} place={place} model={read.package.model} version={version} mayEdit={mayEdit} onReload={onReload} />
          </Suspense>
        )}
        {place.page === 'report' && (
          <Suspense fallback={<LoadingRows label={t('studio.trend.reading')} />}>
            <ReportPage {...shared} key={place.report} onShown={settle} id={place.report} />
          </Suspense>
        )}
        {place.page === 'scores' && (
          <Suspense fallback={<LoadingRows label={t('studio.classes.reading')} />}>
            <ScoresPage {...{ client, project, version, files, findings, history, mayEdit, place, hrefOf, onMove, heading, onReload }} model={read.package.model} onShown={settle} />
          </Suspense>
        )}
        {place.page === 'proposed' && (
          <Suspense fallback={<LoadingRows label={t('studio.proposed.reading')} />}>
            <ProposedPage {...shared} onShown={settle} onSay={onSay} place={place} version={version} mayEdit={mayEdit} onReload={onReload} />
          </Suspense>
        )}
        {place.page === 'simulate' && (
          <Suspense fallback={<LoadingRows label={t('studio.rounds.reading')} />}>
            <SimulatePage {...shared} onShown={settle} onSay={onSay} onGo={go} place={place} model={read.package.model} version={version} mayEdit={mayEdit} onReload={onReload} />
          </Suspense>
        )}
        {place.page === 'improve' && (
          <Suspense fallback={<LoadingRows label={t('studio.improve.reading')} />}>
            <ImprovePage {...shared} onShown={settle} onSay={onSay} place={place} model={read.package.model} mayEdit={mayEdit} onReload={onReload} />
          </Suspense>
        )}
        {tests && place.page === 'new' && (mayEdit
          ? <SetForm {...shared} tests={tests} set={null} onDone={(made, focus) => { again(); go({ set: made.id, page: 'file' }, t('studio.tests.done.created', { title: made.title }), focus) }} />
          : <p>{t('studio.errors.notAllowed')}</p>)}
        {tests && place.set !== null && !set && <p data-set-gone="">{t('studio.tests.set.gone')}</p>}
        {tests && set && ((place.page === 'edit' && !tests.mayDecide) || (place.page === 'file' && !mayEdit)) && <p>{t('studio.errors.notAllowed')}</p>}
        {tests && set && place.page === 'edit' && tests.mayDecide && <SetForm {...shared} key={set.id} tests={tests} set={set} onDone={(changed, focus) => { again(); go({ set: changed.id }, t('studio.tests.done.changed'), focus) }} />}
        {tests && set && place.page === 'file' && mayEdit && (
          <FilePage {...shared} key={set.id} set={set} testedTitle={testedTitle!} model={read.package.model} onKept={again} />
        )}
        {tests && set && place.page === null && (
          <SetPage
            {...shared} key={set.id} set={set} testedTitle={testedTitle!} fields={fields} list={place.list} search={place.search} onSearch={(words) => navigateShell(hrefOf({ ...place, search: words }), { replace: true })} mayEdit={mayEdit} mayDecide={tests.mayDecide} version={tests.version}
            onChanged={again} onSay={onSay} onDeleted={(focus) => { again(); go({}, t('studio.tests.done.deleted', { title: set.title }), focus) }}
          />
        )}
      </div>
    </div>
  )
}
