/**
 * One finding, `/o/:orgSlug/studio/findings/:projectId/:findingId` (EVA-7, docs/agents/improve.md): a mistake that an agent makes again and again, how bad it
 * is, the change that was tried for it, what happened to it until now, and how often the work of its agent is looked at. Whoever may change the project and
 * opens a new one has seen it with that. Nothing here changes the project but the person who presses "Take it over".
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioAgentFinding } from '@nexgile/platform-client'
import { useDrawnEachMinute } from '../../shell/use-now'
import { PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { statusOf } from '../../shell/errors'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem, SaidHere } from '../changes/parts'
import { useReadAgain } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { Change } from '../improve/Change'
import { ChangeDialogs, titlesOf } from '../improve/Dialogs'
import { cameOf, isLost, isOpen, proposalOf, triedOf } from '../improve/improve'
import { CameMark } from '../improve/parts'
import { AGAIN_MS, useAgain, useChange } from '../improve/use-change'
import { useRights } from '../improve/use-rights'
import { titleOfTool } from '../improve/words'
import { BADGE } from '../judges/parts'
import { SeverityMark } from '../judges/Severity'
import { CARD, SECTION_TITLE, STUDIO_PAGE } from '../layout'
import { useOnce } from '../once'
import { studioAllFindingsPath, studioFindingPath, studioFindingsPath, studioProjectPath } from '../paths'
import { readFiles } from '../project/read'
import { ProjectStore } from '../project/project-store'
import { useStep } from '../release/parts'
import { nameOr } from '../release/words'
import { useSeen } from '../seen'
import { useKeptFresh } from '../tests/use-kept'
import { useWhileOn } from '../while-on'
import { GiveForm } from './GiveForm'
import { History } from './History'
import { FindingStateMark } from './parts'
import { findingsProblem, Refused } from './problems'
import { type Said, SayDismissed, SayRepaired } from './SayDialogs'
import { WatchCard } from './WatchCard'
import { Where } from './Where'
import { agentName, factWords, isSoon, MISSES } from './words'
import { useEntryTitle } from '../project/title'

/** Another look, or another person, can have changed it. */
const REFRESH_MS = 60_000
/** While the Runtime looks at the work of this agent, or is about to. */
const LOOKING_MS = 5_000
/** Others that a text cannot repair, which stand beside this one. */
const OTHERS = 5

interface FindingProps {
  client: StudioClient
  projectId: string
  findingId: string
}

function OpenFinding({ client, projectId, findingId }: FindingProps) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const params = useMemo(() => ({ orgId, projectId }), [orgId, projectId])
  const heading = usePageHeadingFocus()
  const page = useKeptFresh(useCallback((signal: AbortSignal) => client.call('studio.findings.get', { params: { ...params, findingId } }, { signal }), [client, params, findingId]))
  const { value: look, again } = page
  const finding = look?.finding ?? null
  useEntryTitle(finding?.name, t('studio.findings.title'))
  usePeriodicRefresh(() => { if (!page.reading) again() }, REFRESH_MS)
  useAgain(!!look?.watch && isSoon(look.watch, serverNow()), again, LOOKING_MS)

  // the files of the project say how its parts are called, and which version is the newest
  const store = useMemo(() => new ProjectStore(client, orgId, projectId), [client, orgId, projectId])
  const { open: project, error: projectError } = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  useEffect(() => { void store.read() }, [store])
  // what could not be read comes with one press, also when the page has no place yet where it says so
  const readProject = useReadAgain(useCallback(() => void store.read(), [store]), projectError)
  const files = project?.files
  const model = useMemo(() => (files ? readFiles(files).package.model : null), [files])
  const { mayWork: mayEdit, isProtected, hasBranches } = useRights(project?.project ?? null)

  const [said, setSaid] = useState<string | null>(null)
  const change = useChange({
    client, params, known: finding?.change ?? null, about: finding && project ? { findingId: finding.id, version: project.version } : null, pageAgain: again, onReload: () => store.readAfter(), onSay: setSaid,
  })
  const isTrying = finding?.change != null && isOpen(finding.change)
  useAgain(isTrying, again, AGAIN_MS)
  // what the page says about something under way is over with it
  const wasTrying = useRef(isTrying)
  const ended = finding?.change?.state
  useEffect(() => {
    if (wasTrying.current && !isTrying && ended !== undefined) setSaid(ended === 'done' ? t('studio.findings.did.tried') : null)
    wasTrying.current = isTrying
  }, [isTrying, ended, t])

  const [dialog, setDialog] = useState<'repaired' | 'dismissed' | null>(null)
  const saying = useStep(again, findingsProblem)
  // somebody else may say how far it is while the person writes why: looking at it changes nothing that they could write over
  const [seen, orTold] = useSeen(finding ?? undefined, (one) => (one?.state === 'new' ? 'seen' : one?.state), dialog !== null)
  const once = useOnce()
  const say = useCallback(async (one: StudioAgentFinding, what: Said) => {
    await once([one.id, what], (idempotencyKey, body) => client.call('studio.findings.state', { params: { ...params, findingId: one.id }, body }, { idempotencyKey }), { ...what, version: one.version })
    again()
  }, [client, params, again, once])
  const tell = async (what: Said) => {
    await orTold(say(seen!, what)).catch((caught: unknown) => { again(); throw caught })
    setDialog(null)
    setSaid(t(what.state === 'repaired' ? 'studio.findings.did.repaired' : what.state === 'dismissed' ? 'studio.findings.did.dismissed' : 'studio.findings.did.working'))
  }
  // whoever can do something about it and opens it has seen it. When somebody else was a moment faster, that is as good
  const isUnseen = mayEdit && finding?.state === 'new'
  useEffect(() => {
    if (isUnseen && finding) say(finding, { state: 'seen' }).catch(() => undefined)
    // only when it becomes known that this person may, not with each new answer
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isUnseen])

  const agent = finding?.agent ?? null
  const others = useKeptFresh(useMemo(() => (agent === null ? null : (signal: AbortSignal) => client.call('studio.findings.list', { params: { orgId }, query: { projectId, agent, needs: 'yes' as const, limit: OTHERS + 1 } }, { signal })), [client, orgId, projectId, agent]))
  const needing = (others.value?.findings ?? []).filter(({ id }) => id !== findingId).slice(0, OTHERS)

  const off = useWhileOn(page.error, orgId)
  if (off) return off
  const back = <ShellLink href={finding?.agent ? studioAllFindingsPath(slug, { project: projectId, agent: finding.agent }) : studioFindingsPath(slug)} className={`${PROJECT_BACK} max-w-full`} data-to-findings=""><ArrowLeft aria-hidden="true" className="size-4 shrink-0 text-accent rtl:rotate-180" /><span dir="auto" className="min-w-0 wrap-anywhere">{finding?.agent ? t('studio.findings.ofAgent.title', { agent: agentName(finding) }) : t('studio.findings.title')}</span></ShellLink>
  if (!look || !finding) {
    return (
      <div className={STUDIO_PAGE} data-finding-page="">
        <header className="flex min-w-0 flex-col items-start gap-3">{back}<h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.findings.one')}</h1></header>
        {page.error === null ? <LoadingRows label={t('studio.findings.readingOne')} /> : statusOf(page.error) === 404 ? <Notice tone="info"><span data-finding-gone="">{t('studio.findings.gone')}</span></Notice> : <Problem error={page.error} reading={page.reading} onRetry={again} />}
      </div>
    )
  }
  const { change: known, state } = finding
  const tried = triedOf(change.look)
  const way = proposalOf(tried)
  // as the list of all findings counts them: one that did not help waits for nobody
  const waits = change.look !== null && !isOpen(change.look.change) && (change.look.decision === null || isLost(change.look.decision)) && way !== null && cameOf(change.look.change) === 'proposed'
  const isOver = state === 'repaired' || state === 'dismissed'
  const titleOf = model && titlesOf(model)
  const placeOf = (at: string | null) => (at === null ? null : titleOf && /^(read|action|rule):./.test(at) ? titleOfTool(titleOf, at) : at.replace(/^\w+:/, ''))
  const missing = (one: StudioAgentFinding) => {
    const { kind, at, goesTo } = one.needs!
    const place = placeOf(at)
    const what = place ? t('studio.findings.missingIn', { what: t(MISSES[kind]), place: written(place) }) : t(MISSES[kind])
    return `${t('studio.findings.missing', { name: written(one.name), what })} ${goesTo.role !== null ? t('studio.findings.goesToRole', { role: goesTo.role }) : t('studio.findings.goesTo', { name: nameOr(t, goesTo.person) })}`
  }
  const isBusy = saying.busy !== null || change.doing.busy !== null
  return (
    <div className={STUDIO_PAGE} data-finding-page={finding.id} data-ready={project && (known === null || change.look || change.error !== null) ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        {back}
        <div className="flex w-full min-w-0 flex-col gap-3 lg:flex-row lg:items-start lg:justify-between lg:gap-6">
          <h1 ref={heading} tabIndex={-1} dir="auto" className={`${PAGE_TITLE} min-w-0 wrap-anywhere`}>{written(finding.name)}</h1>
          <p className="flex shrink-0 flex-wrap items-center gap-2 lg:pt-1.5"><SeverityMark severity={finding.severity} /><FindingStateMark state={state} /></p>
        </div>
        <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-finding-facts="">
          {factWords(t, finding, serverNow())}
          <span className="block">
            <ShellLink href={studioProjectPath(slug, projectId, 'tests', { page: 'improve' })} className={LINK} data-to-project="">{written(finding.project.title)}</ShellLink> · {t('studio.findings.watch.where', { area: finding.area, runtime: finding.runtime.name })}
          </span>
        </p>
      </header>
      <SaidHere isResult>{said && <p dir="auto" className="rounded-md bg-fill-selected px-3 py-2 text-label-sm wrap-anywhere" data-finding-said="">{said}</p>}</SaidHere>
      {projectError !== null && !project && <Problem error={projectError} onRetry={readProject} />}
      <div className="grid min-w-0 items-start gap-4 text-label lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <section aria-labelledby="proposed-change" className={CARD} data-finding-part="change">
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
              <h2 id="proposed-change" className={`${SECTION_TITLE} me-auto`}>{t(way?.missing ? 'studio.improve.missing.title' : known === null ? 'studio.findings.noProposal' : change.look?.change.isByItself ? 'studio.findings.proposal' : 'studio.improve.change.title')}</h2>
              {waits ? <span className={`${BADGE} border border-border bg-info-tint text-info`} data-waits="">{t('studio.findings.waits')}</span> : change.look && <CameMark came={cameOf(change.look.change)!} />}
            </div>
            {known !== null && !change.look && change.error !== null && <Problem error={change.error} onRetry={change.lookAgain} />}
            {(!model || (known !== null && !change.look && change.error === null)) && projectError === null && <LoadingRows label={t('studio.improve.reading')} />}
            {model && project && (known === null || change.look) && (
              <Change
                isInCard isOpenStill={!isOver} group={{ id: finding.id, name: finding.name, cause: finding.cause, cases: finding.cases, now: null, change: null }} look={change.look} canPropose={mayEdit} mayEdit={mayEdit} busy={change.doing.busy} error={change.doing.error}
                orgSlug={slug} projectId={projectId} model={model} newestVersion={change.look?.newestVersion ?? project.version} heading={undefined}
                onPropose={change.propose} onStop={change.stop} onTake={change.take} onTakeInto={hasBranches ? () => change.setDialog('into') : null} isProtected={isProtected}
                onChangeFirst={() => change.setDialog('own')} onRefuse={() => change.setDialog('no')} onAllow={change.allow}
              />
            )}
          </section>
          {mayEdit && (
            <section aria-labelledby="finding-say" className={CARD} data-finding-part="say">
              <h2 id="finding-say" className={SECTION_TITLE}>{t('studio.findings.say.title')}</h2>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {state !== 'working' && <SecondaryButton onClick={() => void saying.run('working', () => tell({ state: 'working' }))} disabled={isBusy} data-say="working">{t(isOver ? 'studio.findings.say.again' : 'studio.findings.say.working')}</SecondaryButton>}
                {state !== 'repaired' && <SecondaryButton onClick={() => { setSaid(null); setDialog('repaired') }} disabled={isBusy} data-say="repaired">{t('studio.findings.say.repaired')}</SecondaryButton>}
                {state !== 'dismissed' && <SecondaryButton onClick={() => { setSaid(null); setDialog('dismissed') }} disabled={isBusy} data-say="dismissed">{t('studio.findings.say.dismissed')}</SecondaryButton>}
              </div>
              <Refused error={saying.error} />
            </section>
          )}
          <Where look={look} />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <section aria-labelledby="finding-give" className={CARD} data-finding-part="give">
            <h2 id="finding-give" className={SECTION_TITLE}>{t('studio.findings.give.title')}</h2>
            {project ? <GiveForm client={client} orgId={orgId} finding={finding} mayEdit={mayEdit} onChanged={again} /> : <LoadingRows label={t('studio.findings.readingOne')} />}
          </section>
          <History events={look.events} state={state} />
          {look.watch && <WatchCard client={client} params={params} watch={look.watch} mayEdit={mayEdit} onChanged={again} />}
          {(finding.needs || needing.length > 0) && (
            <section aria-labelledby="finding-needs" className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-sunken p-4 sm:p-5" data-finding-part="needs">
              <h2 id="finding-needs" className={SECTION_TITLE}>{t(finding.needs ? 'studio.findings.cannotThis' : 'studio.findings.cannotOthers', { count: needing.length })}</h2>
              {finding.needs && <p dir="auto" className="text-label-sm wrap-anywhere" data-needs={finding.needs.kind}>{missing(finding)}</p>}
              {needing.length > 0 && (
                <>
                  {finding.needs && <p className="text-label-sm font-medium">{t('studio.findings.andThese', { count: needing.length, agent: agentName(finding) })}</p>}
                  <ul role="list" className="flex min-w-0 flex-col gap-1.5">
                    {needing.map((one) => <li key={one.id} dir="auto" className="text-label-sm wrap-anywhere" data-other-needs={one.needs!.kind}>{missing(one)} <ShellLink href={studioFindingPath(slug, projectId, one.id)} className={`${LINK} whitespace-nowrap`} aria-label={t('studio.findings.openOf', { name: written(one.name) })}>{t('studio.findings.open')}</ShellLink></li>)}
                  </ul>
                </>
              )}
            </section>
          )}
        </div>
      </div>
      {model && <ChangeDialogs open={change} model={model} client={client} params={params} />}
      {dialog === 'repaired' && project && <SayRepaired finding={finding} newestVersion={project.version} onClose={() => { setDialog(null); again() }} onSay={tell} />}
      {dialog === 'dismissed' && <SayDismissed finding={finding} onClose={() => { setDialog(null); again() }} onSay={tell} />}
    </div>
  )
}

/** Another finding starts anew: nothing of the one before shows. */
export default function FindingPage({ client = platform, ...ids }: Omit<FindingProps, 'client'> & { client?: StudioClient }) {
  return <OpenFinding key={`${useCurrentOrg().orgId} ${ids.findingId}`} client={client} {...ids} />
}
