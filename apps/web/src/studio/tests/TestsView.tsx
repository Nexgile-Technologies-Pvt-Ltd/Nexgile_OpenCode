/**
 * The tests of a project (EVL-4, docs/agents/test-sets.md): those of the package, the sets of settled cases, and what no test touches. The
 * address names the set that is open, a page of it, and which of its cases are shown.
 */
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { lazyCode } from '@nexgile/ui/lazy-part'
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

const JudgesPage = lazyCode(() => import('../judges/JudgesPage').then((module) => ({ default: module.JudgesPage })))
const ProposedPage = lazyCode(() => import('../proposed/ProposedPage').then((module) => ({ default: module.ProposedPage })))
const ReportPage = lazyCode(() => import('../trend/ReportPage').then((module) => ({ default: module.ReportPage })))
const SimulatePage = lazyCode(() => import('../simulate/SimulatePage').then((module) => ({ default: module.SimulatePage })))
const RunsPage = lazyCode(() => import('./runs/RunsPage').then((module) => ({ default: module.RunsPage })))
const SavedPage = lazyCode(() => import('./SavedPage').then((module) => ({ default: module.SavedPage })))
const ImprovePage = lazyCode(() => import('../improve/ImprovePage').then((module) => ({ default: module.ImprovePage })))
const ScoresPage = lazyCode(() => import('../classes/ScoresPage').then((module) => ({ default: module.ScoresPage })))
/** They read something else than the page with all tests, and say themselves when they are there. Each group stands behind its own switch: `studio.gaps.qua` and `studio.gaps.flw`. */
const OF_QUALITY: ReadonlySet<string | null> = new Set(['judges', 'proposed', 'report', 'simulate', 'improve'])
const OF_FLOW: ReadonlySet<string | null> = new Set(['scores'])
/** Behind `studio.gaps.qua` too, and about the sets of this page (EVA-6). */
const SAVED = 'saved'

export default function TestsView({ project, version, files, read, findings, mayEdit, onReload, history, client = platform }: ProjectViewProps & { client?: StudioClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const search = useShellSearch()
  const hasQuality = useGap('qua', org.orgId)
  const hasScores = useGap('flw', org.orgId)
  const place = useMemo(() => {
    const asked = placeOf(search)
    return ((OF_QUALITY.has(asked.page) || asked.page === SAVED) && !hasQuality) || (OF_FLOW.has(asked.page) && !hasScores) ? placeOf('') : asked
  }, [search, hasQuality, hasScores])
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id }), [org.orgId, project.id])
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new version of the project is a reason to ask again: another rule gives other results
  const ask = useCallback((signal: AbortSignal) => client.call('studio.tests.get', { params }, { signal }), [client, params, version])
  const { value: answer, error, again } = useKept(ask)
  // without this part a project has the tests that it had before
  const tests = useMemo(() => (answer && !hasQuality ? { ...answer, sets: answer.sets.filter(({ runs }) => runs === null) } : answer), [answer, hasQuality])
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
  const set: StudioTestSet | undefined = tests?.sets.find(({ id }) => id === place.set)
  /** These pages are loaded when somebody opens them, and say themselves when they are there. */
  const isLoaded = place.page === SAVED || (place.page === null && set !== undefined && set.runs !== null)
  const isThere = tests !== null && !isOfOthers && !isLoaded
  /** A file for this page that somebody chose on another one. */
  const [saved, setSaved] = useState<File | null>(null)
  useEffect(() => {
    if (isThere) settle()
  }, [where, isThere, settle])

  const classSteps = useMemo(() => classStepsOf(read.package.model).length, [read])
  const fields = useMemo(() => (set && set.tests.kind !== 'runs' ? fieldsOf(read.package.model, { kind: set.tests.kind, id: set.tests.id }) : { input: [], decision: [] }), [read, set])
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
        <p role="status" data-press-result="" className="rounded-md bg-fill-selected px-3 py-2 text-label-sm empty:sr-only" data-tests-done="">{done}</p>
        {error !== null && !isOfOthers && <Problem error={error} onRetry={again} />}
        {!tests && error === null && !isOfOthers && <LoadingRows label={t('studio.tests.reading')} />}
        {tests && place.set === null && place.page === null && <Overview {...shared} checkHref={checkHref} runHref={studioProjectPath(org.slug, project.id, 'releases')} tests={tests} mayEdit={mayEdit} hasQuality={hasQuality} classSteps={hasScores ? classSteps : 0} place={place} version={version} onChanged={again} onReload={onReload} />}
        {place.page === 'judges' && (
          <Suspense fallback={<LoadingRows label={t('studio.judges.reading')} />}>
            <JudgesPage {...{ ...shared, project, files, findings }} onShown={settle} place={place} model={read.package.model} version={version} mayEdit={mayEdit} onReload={onReload} />
          </Suspense>
        )}
        {place.page === 'report' && (
          <Suspense fallback={<LoadingRows label={t('studio.trend.reading')} />}>
            <ReportPage key={place.report} {...shared} onShown={settle} id={place.report} />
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
            <ImprovePage {...shared} onShown={settle} onSay={onSay} place={place} model={read.package.model} project={project} onReload={onReload} />
          </Suspense>
        )}
        {tests && place.page === 'new' && (mayEdit
          ? <SetForm {...shared} tests={tests} set={null} onDone={(made, focus) => { again(); go({ set: made.id, page: 'file' }, t('studio.tests.done.created', { title: made.title }), focus) }} />
          : <p>{t('studio.errors.notAllowed')}</p>)}
        {tests && place.set !== null && !set && <p data-set-gone="">{t('studio.tests.set.gone')}</p>}
        {tests && set && ((place.page === 'edit' && !tests.mayDecide) || (place.page === 'file' && !mayEdit)) && <p>{t('studio.errors.notAllowed')}</p>}
        {tests && set && place.page === 'edit' && tests.mayDecide && <SetForm key={set.id} {...shared} tests={tests} set={set} onDone={(changed, focus) => { again(); go({ set: changed.id }, t('studio.tests.done.changed'), focus) }} />}
        {tests && set && !set.runs && place.page === 'file' && mayEdit && (
          <FilePage key={set.id} {...shared} set={set} testedTitle={testedTitle!} model={read.package.model} onKept={again}
            onSaved={hasQuality ? (file) => { setSaved(file); onMove(); navigateShell(hrefOf({ set: set.id, page: SAVED })) } : undefined}
          />
        )}
        {tests && place.page === SAVED && !mayEdit && <p>{t('studio.errors.notAllowed')}</p>}
        {tests && place.page === SAVED && mayEdit && (set || place.set === null) && (
          <Suspense fallback={<LoadingRows label={t('studio.tests.reading')} />}>
            <SavedPage
              key={place.set} {...shared} tests={tests} set={set ?? null} first={saved} onShown={() => { setSaved(null); settle() }}
              onKept={(id, words, focus) => { again(); go({ set: id }, words, focus) }}
            />
          </Suspense>
        )}
        {tests && set?.runs && place.page === null && (
          <Suspense fallback={<LoadingRows label={t('studio.tests.reading')} />}>
            <RunsPage
              key={set.id} {...shared} set={set} list={place.list} search={place.search} onSearch={(words) => navigateShell(hrefOf({ ...place, search: words }), { replace: true })} mayEdit={mayEdit} mayDecide={tests.mayDecide} version={tests.version}
              onShown={settle} onChanged={again} onReload={onReload} onSay={onSay} onDeleted={(focus) => { again(); go({}, t('studio.tests.done.deleted', { title: set.title }), focus) }}
            />
          </Suspense>
        )}
        {tests && set && !set.runs && place.page === null && (
          <SetPage
            key={set.id} {...shared} set={set} testedTitle={testedTitle!} fields={fields} list={place.list} search={place.search} onSearch={(words) => navigateShell(hrefOf({ ...place, search: words }), { replace: true })} mayEdit={mayEdit} mayDecide={tests.mayDecide} hasQuality={hasQuality} version={tests.version}
            onChanged={again} onSay={onSay} onDeleted={(focus) => { again(); go({}, t('studio.tests.done.deleted', { title: set.title }), focus) }}
          />
        )}
      </div>
    </div>
  )
}
