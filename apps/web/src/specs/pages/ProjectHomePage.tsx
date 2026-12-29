/**
 * A project's home, `/o/:orgSlug/specs/:projectKey` (SPC-16 step 7): its specs with "New spec" for people allowed `spec.create`
 * (`SpecsSection.tsx`), and recent activity. The specs and the activity are read again when SPC-02's project event stream says
 * something changed, after the stream reconnects, and when the person comes back to the tab.
 *
 * On the new screens (SHL-1) the specs stand on a page of their own, Requirements (`RequirementsPage.tsx`), and this page has the rest.
 *
 * A key that does not resolve (another organisation's included) is WEB-01's not-found page.
 *
 * ACC-3: below the list, the question box to the project's agent with the prompt chips for what the project needs
 * next, **Needs attention** (what waits for the person) and **Continue where you left off** (what they opened last in
 * this browser): `home/ProjectHomeBlocks.tsx`. They are read again with the list.
 *
 * ACC-4: at the top, the **Get started** checklist for people who may create specs, while one of its five steps is
 * open (`home/ChecklistBlock.tsx`); **Show checklist** in its place brings it back once hidden. **Get started** in the side menu
 * leads to it (`#get-started`), and then it shows with all of its steps done too.
 *
 * SHL-2: with the new screens, five numbers above everything: written, agreed, done, tested and said (`home/StagesRow.tsx`).
 *
 * SHL-3: with the new screens, **Waits for you** in the place of Needs attention, right below the numbers: one list, one button on
 * each line (`home/WaitsForYou.tsx`).
 *
 * SHL-4: beside it, with the new screens, **Agents at work** (`home/AgentsAtWork.tsx`) and **Go on where you were** (`home/GoOn.tsx`). What
 * agents do is read again by itself when the project's stream says that it changed, and the rest of the page is not.
 *
 * GRN-1.3: below it, **Start with the agent** with its **Get started** button, while the project has no spec and no
 * product text of its own, for people who may suggest (`agent/chat/GetStarted.tsx`): it starts the guided workflow in
 * the agent drawer. This page is the project's Specs tab too, so the button shows once.
 *
 * SGN-9: above the list, what nobody looks after since somebody left, with **Pass on** for the project's Owners and
 * Admins (`handover/LeftBehind.tsx`), while there is something.
 *
 * RPL-4: in its place, once Get started asked about the areas of a product that is partly built, partly new, **Next
 * steps for each area** (`home/AreaSteps.tsx`), for people who may suggest.
 */
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecActivityEntry, SpecProjectDetail } from '@nexgile/platform-client'
import { ArrowLeft } from 'lucide-react'
import { serverNow } from '../../server-clock'
import { usePagedList } from '../../settings/components/use-paged-list'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { nameProps } from '../../shell/display'
import NotFoundPage from '../../shell/NotFoundPage'
import { PageHomeContext } from '../../shell/page-home'
import { useCurrentOrg, type CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellHash } from '../../shell/router'
import { useSession } from '../../shell/session'
import { useNow } from '../../shell/use-now'
import { ActivityList, type ActivityLookup } from '../components/ActivityList'
import { linkedSettings } from '../components/activity-place'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { RightsNote } from '../components/RightsNote'
import { documentLoading, ProjectPlaceholder, PublishFrame, type DocumentLoadingProps } from '../components/project-frame-context'
import { knownStandard, loadStandard } from '../checks/id-style'
import { SPECS_CONTROL, SPECS_PAGE, SPECS_PANEL } from '../components/SpecsScreen'
import { useDocumentNames } from '../hooks/useDocumentNames'
import { useChangedSettings } from '../hooks/use-changed-settings'
import { useNewScreens } from '../hooks/useNewScreens'
import { browser, keepAsking, REOPENS_MS } from '../hooks/use-comes-back'
import { useSpecsNotices } from '../hooks/use-notices'
import { RightsHold, useOwnRights } from '../hooks/use-own-rights'
import { useProjectAccess, useProjectEvents, useProjectSpecs, useSpecsProject, type SpecsClient } from '../hooks/useSpecsProject'
import { agentDrawerSnapshot, questionContext } from '../agent/chat/drawer-state'
import { openForQuestion } from '../agent/setup-wanted'
import { guestMayAsk, useAgentReadiness } from '../agent/readiness'
import { GET_STARTED_SOURCE, runUnderWay, startGetStarted } from '../agent/chat/get-started'
import { GetStartedBlock, useWorkflowView } from '../agent/chat/GetStarted'
import { chatStoreFor } from '../agent/chat/store'
import { NewChecksOffer } from '../differences/ChecksOffer'
import { WaitingLine } from '../differences/WaitingLinks'
import { peopleOf } from '../areas/model'
import { GUEST_PAGES, LIVE_TEXT_PAGES, OpenPagesContext, PART_PAGES, SpecsPageContext } from '../areas/places'
import { AREA_WORDS, areaRequest, areasShown } from '../home/areas'
import { AreaSteps } from '../home/AreaSteps'
import { ChecklistBlock, ShowChecklistButton, useChecklistState } from '../home/ChecklistBlock'
import type { ChecklistState } from '../home/checklist'
import { askFromHome, fillFromHome, PROMPT_WORDS, type HomeAgent, type HomePlace } from '../home/home-model'
import { LeftBehindBlock, LeftBehindPanel, useLeftBehind } from '../handover/LeftBehind'
import { AgentsAtWorkView } from '../home/AgentsAtWork'
import { ContinueView, HomeAsk, NeedsAttentionView, RuleCountsView, SourceCountsView, useProjectHome } from '../home/ProjectHomeBlocks'
import { GoOnView } from '../home/GoOn'
import { useOpened } from '../home/opened'
import { readRecent } from '../home/recent'
import { useAgentsAtWork, useClock } from '../home/use-agents-at-work'
import { sayWhoWasFaster, usePutOffs } from '../home/use-waits'
import { WaitsForYou } from '../home/WaitsForYou'
import { FAILED_STAGES } from '../home/stages'
import { StagesRow } from '../home/StagesRow'
import { addressOfNewKey, GET_STARTED_HASH, projectPath, searchPath, specsHomePath } from '../paths'
import { projectAllows, seesLess } from '../permissions'
import { useSearchShortcut } from '../search/search-shortcut'
import { SpecsSearchBar } from '../search/SearchBox'
import { specsProblem } from '../specs-errors'
import { openChatWithSkill } from '../tests/draft-with-agent'
import { placeOfEntry } from '../versions/timeline-model'
import { SpecsSection, type Creating } from './SpecsSection'

/** How often an open project home reads its lists again when no event came (and on focus). */
export const PROJECT_REFRESH_MS = 60_000

function ProjectHome({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t, i18n } = useTranslation()
  const { session } = useSession()
  // SGN-7: with a role on a part of the project: its specs, what waits for the person, the agent and the activity, and not what is about all of it
  const part = seesLess(project)
  const newScreens = useNewScreens()
  const documentName = useDocumentNames()
  const projectSpecs = useProjectSpecs(org.orgId, project.id, client)
  const { snapshot, store } = projectSpecs
  // ACC-3: what waits for the person and the prompt chips, and what they opened last in this browser
  const { snapshot: home, refresh: refreshHome } = useProjectHome(org.orgId, project.id, client)
  // SHL-2: the five numbers, which the answer has only while the new screens are on
  const [recounting, setRecounting] = useState(false)
  const recount = useCallback(() => {
    setRecounting(true)
    void refreshHome().finally(() => setRecounting(false))
  }, [refreshHome])
  const wasNew = useRef(newScreens)
  useEffect(() => {
    if (newScreens && !wasNew.current) void refreshHome()
    wasNew.current = newScreens
  }, [newScreens, refreshHome])
  const stages = home.status === 'ready' ? (home.home.stages ?? null) : home.status === 'error' ? FAILED_STAGES : null
  // SGN-9: what nobody looks after since somebody left
  const left = useLeftBehind(client, org.orgId, project.id, !org.personal && !part)
  // GRN-1.3: whether Get started is offered to the person (and how far a run got)
  const { view: getStarted, refresh: refreshGetStarted } = useWorkflowView(client, org.orgId, project.id, !part)
  // SHL-3: what waits for the person, as one list; the answer has it only while the new screens are on
  const waits = newScreens ? (home.status === 'ready' ? (home.home.waits ?? null) : null) : undefined
  const puts = usePutOffs({ client, orgId: org.orgId, projectId: project.id }, 'waiting', waits?.items ?? null, refreshHome)
  const homeError = home.status === 'loading' ? null : home.error
  const showsWaits = waits !== undefined && (waits !== null || home.status !== 'ready')
  const userId = session?.user.id ?? null
  const recents = useMemo(() => (userId ? readRecent({ userId, orgId: org.orgId, projectId: project.id }) : []), [userId, org.orgId, project.id])
  // SHL-4: what agents do now, and what the last things are that the person opened
  const homeWork = newScreens && home.status === 'ready' && home.home.agentsAtWork ? { work: home.home.agentsAtWork, asked: home.asked } : null
  const atWork = useAgentsAtWork({ client, orgId: org.orgId, projectId: project.id }, homeWork)
  const { opened, isAsked, refresh: refreshOpened } = useOpened(client, org.orgId, project.id, recents, newScreens)
  const clock = useClock(newScreens)
  const place = useMemo<HomePlace>(() => ({ orgSlug: org.slug, projectKey: project.key }), [org.slug, project.key])
  // ACC-4: how the person left the checklist, in this browser; the focus follows Hide and Show
  const checklistScope = useMemo(() => (userId ? { userId, orgId: org.orgId, projectId: project.id } : null), [userId, org.orgId, project.id])
  const [checklistState, setChecklistState] = useChecklistState(checklistScope)
  const [checklistFocus, setChecklistFocus] = useState<'show' | 'checklist' | null>(null)
  const changeChecklist = (next: ChecklistState) => {
    if (next === 'hidden') setChecklistFocus('show')
    else if (checklistState === 'hidden') setChecklistFocus('checklist')
    setChecklistState(next)
  }
  const checklist = home.status === 'ready' && !part && !newScreens ? home.home.checklist : null
  // The address of the steps to get started. It loses its hash at once, so that a link can ask again. On the new screens the
  // drawer beside every page has them (HLP-1, `SpecsPageBoundary`), and the home has none.
  const [askedFor, setAskedFor] = useState(0)
  const isAskedFor = useShellHash() === GET_STARTED_HASH && home.status === 'ready' && !newScreens
  useEffect(() => {
    if (!isAskedFor) return
    setAskedFor(n => n + 1)
    setChecklistFocus('checklist')
    setChecklistState('open')
    navigateShell(projectPath(org.slug, project.key), { replace: true })
  }, [isAskedFor, org.slug, project.key, setChecklistState])
  // RPL-4: the next step of each area of a product partly built, partly new
  const areas = home.status === 'ready' && !part ? home.home.areas : null
  // SGN-10: an organisation lets its guests use the agent or not; without it their home asks nothing
  const agentForGuest = useAgentReadiness(org.guest ? platform : null, org.orgId, project.id)
  // the drawer's chat store (shared with the Agent page), made when the person asks: a page view reads no chats
  const agent = useCallback((): HomeAgent => ({
    chat: chatStoreFor(platform, { orgId: org.orgId, projectId: project.id }),
    openDrawer: from => openForQuestion(from ? { from } : {}),
    context: () => questionContext(agentDrawerSnapshot()),
  }), [org.orgId, project.id])
  const [activity, activityList] = usePagedList<SpecActivityEntry>(`activity:${org.orgId}:${project.id}`, cursor =>
    client.call('specs.activity.list', { params: { orgId: org.orgId, projectId: project.id }, query: { limit: 20, ...(cursor ? { cursor } : {}) } }),
  )
  const [members] = usePagedList<ReturnType<typeof peopleOf>[number]>(`people:${org.orgId}:${project.id}`, async (cursor) => {
    const page = await client.call('specs.members.list', { params: { orgId: org.orgId, projectId: project.id }, query: { limit: 100, ...(cursor ? { cursor } : {}) } })
    return { items: peopleOf(page), nextCursor: page.nextCursor }
  })
  const [creating, setCreating] = useState<Creating>(null)
  const [changes, setChanges] = useState(0)
  const refreshAll = () => {
    setChanges((n) => n + 1)
    void store.refresh()
    void activityList.refresh()
    void refreshHome()
    void refreshOpened()
    left.refresh()
    void refreshGetStarted()
  }
  useProjectEvents(org.orgId, project.id, refreshAll)
  usePeriodicRefresh(refreshAll, PROJECT_REFRESH_MS)

  const lookup = useMemo<ActivityLookup>(() => {
    const people = new Map<string, string>()
    for (const m of members.items) if (m.displayName) people.set(m.userId, m.displayName)
    if (session?.user.displayName) people.set(session.user.id, session.user.displayName)
    const specs = new Map(snapshot.items.map(s => [s.id, s.title]))
    return { person: userId => people.get(userId) ?? null, spec: specId => specs.get(specId) ?? null, document: documentName, isGuest: Boolean(org.guest) }
  }, [org.guest, members.items, session?.user.displayName, session?.user.id, snapshot.items, documentName])

  // what a line of the recent activity is about: the documents are not read here, so one is named with its spec, or by the name in the entry
  const thingAt = useMemo(
    () => ({ orgSlug: org.slug, projectKey: project.key, specs: snapshot.items, documents: new Map(), settings: linkedSettings(project), t: (key: string, values?: Record<string, string>) => t(key, values) }),
    [org.slug, project, snapshot.items, t],
  )

  const locale = i18n.language || 'en'
  const mayAsk = guestMayAsk(org.guest, agentForGuest)
  const continued = <ContinueView entries={recents} now={Date.now()} locale={locale} />

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current={newScreens ? 'home' : 'specs'}>
      {newScreens && project.description && <p className="max-w-3xl text-label wrap-anywhere whitespace-pre-line text-muted-foreground" data-project-description="">{project.description}</p>}
      {newScreens && <StagesRow stages={stages} place={place} retrying={recounting} onRetry={recount} hasResults={project.kind !== 'programme' && !seesLess(project)} />}
      {newScreens && <NewChecksOffer client={client} org={org} project={project} at="home" />}
      {showsWaits && (
        <div className="@container">
          <div className="grid min-w-0 items-start gap-4 @4xl:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)]">
            <WaitsForYou
              waits={waits}
              inDocuments={<WaitingLine client={client} org={org} project={project} />}
              problem={homeError === null ? null : specsProblem(homeError)}
              onRetry={() => void refreshHome()}
              place={place}
              recents={recents}
              puts={puts}
              now={serverNow()}
              locale={locale}
              onOpen={wait => void sayWhoWasFaster({ client, orgId: org.orgId, projectId: project.id }, wait, t, locale)}
              onWalk={mayAsk ? (shown, from) => void fillFromHome(agent(), t('specs.project.waits.walk.prompt', { count: shown }), from) : null}
            />
            <div className="flex min-w-0 flex-col gap-4">
              {!part && home.status !== 'error' && (homeWork || home.status === 'loading') && <AgentsAtWorkView {...atWork} place={place} now={clock} locale={locale} />}
              <GoOnView
                recents={recents}
                opened={opened}
                isAsked={isAsked}
                place={place}
                project={project}
                now={clock}
                locale={locale}
                onShowAround={mayAsk ? (from) => void fillFromHome(agent(), t('specs.project.begin.prompt'), from) : null}
              />
            </div>
          </div>
        </div>
      )}
      <ChecklistBlock
        key={askedFor}
        evenDone={askedFor > 0}
        items={checklist}
        place={place}
        rights={{ repositories: projectAllows(project, 'repositories.manage') }}
        state={checklistState}
        onState={changeChecklist}
        onNewSpec={() => setCreating({ folderId: null })}
        focusOnShow={checklistFocus === 'checklist'}
      />
      <ShowChecklistButton items={checklist} state={checklistState} onShow={() => changeChecklist('open')} focusOnMount={checklistFocus === 'show'} />
      {(!areasShown(areas) || runUnderWay(getStarted) !== null) && (
        <GetStartedBlock
          view={getStarted}
          onStart={from => startGetStarted({ orgId: org.orgId, projectId: project.id, words: t('specs.agent.getStarted.words'), context: () => questionContext(agentDrawerSnapshot()), from })}
        />
      )}
      <AreaSteps
        areas={areas}
        place={place}
        mayDismiss={projectAllows(project, 'document.edit')}
        onStart={(step, from) => void openChatWithSkill({ orgId: org.orgId, projectId: project.id, request: areaRequest(step, t), source: AREA_WORDS[step.answer].skill, from })}
        onChange={from => void openChatWithSkill({ orgId: org.orgId, projectId: project.id, request: t('specs.project.areas.changePrompt'), source: GET_STARTED_SOURCE, from })}
        onDismiss={async (step, dismissed) => {
          await client.call('specs.projects.areaStep', { params: { orgId: org.orgId, projectId: project.id }, body: { area: step.name, answer: step.answer, dismissed } })
          await refreshHome()
        }}
        onRefresh={() => void refreshHome()}
      />
      <LeftBehindBlock
        client={client}
        orgId={org.orgId}
        project={project}
        left={left}
        mayPassOn={projectAllows(project, 'members.manage')}
        frame={list => <LeftBehindPanel className={SPECS_PANEL}>{list}</LeftBehindPanel>}
        onChanged={refreshAll}
      />
      {!newScreens && <SpecsSection org={org} project={project} client={client} specs={projectSpecs} creating={creating} onCreating={setCreating} changes={changes} onChanged={refreshAll} />}
      {mayAsk && (
        <HomeAsk
          place={place}
          prompts={home.status === 'ready' ? home.home.prompts : null}
          onAsk={(text, from) => askFromHome(agent(), text, from)}
          onPrompt={(prompt, from) => {
            const words = PROMPT_WORDS[prompt].prompt
            if (words) void fillFromHome(agent(), t(words), from)
          }}
        />
      )}
      {!showsWaits && (
        <div className="grid min-w-0 gap-4 md:grid-cols-2">
          <NeedsAttentionView snapshot={home} place={place} now={serverNow()} locale={locale} onRetry={() => void refreshHome()} />
          {continued}
        </div>
      )}
      <RuleCountsView rules={home.status === 'ready' ? home.home.rules : null} place={place} />
      <SourceCountsView sources={home.status === 'ready' ? home.home.sources : null} place={place} mayOpen={!part} />
      <ActivityList
        snapshot={activity}
        lookup={lookup}
        now={serverNow()}
        placeOf={(entry) => placeOfEntry(entry, thingAt)}
        onLoadMore={() => void activityList.loadMore()}
        onRetry={() => void (activity.status === 'error' ? activityList.load() : activityList.loadMore())}
      />
    </ProjectFrame>
  )
}

/** On the new screens: the place of the bar, whose keys for the search work already. A search box would go again when the project is there, with what was typed in it. */
function LoadingBelowBar({ orgSlug, projectKey }: { orgSlug: string; projectKey: string }) {
  const { t } = useTranslation()
  useSearchShortcut(() => navigateShell(searchPath(orgSlug, `project:${projectKey} `)))
  return (
    <div className={SPECS_PAGE} data-project-loading="">
      <header className="specs-project-header" data-bar=""><div data-bar-place="" /></header>
      <SkeletonRows rows={4} label={t('specs.project.loadingProject')} />
    </div>
  )
}

/** The project's page while it loads or when it failed (the key is known, the project not yet). */
export function ProjectLoading({ orgSlug, projectKey, problem, onRetry, comesBack }: { orgSlug: string; projectKey: string; problem?: ReturnType<typeof specsProblem> | null; onRetry?: () => void; comesBack?: () => Promise<unknown> }) {
  const { t } = useTranslation()
  const newScreens = useNewScreens()
  const placeholder = useContext(ProjectPlaceholder)
  if (placeholder && !problem) return placeholder
  if (newScreens && !problem) return <LoadingBelowBar orgSlug={orgSlug} projectKey={projectKey} />
  return (
    <div className={SPECS_PAGE}>
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
        <nav aria-label={t('specs.project.breadcrumb')}>
          <ShellLink href={specsHomePath(orgSlug)} className="inline-flex items-center gap-1.5 text-label-sm font-medium text-muted-foreground hover:text-accent"><ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />{t('specs.project.home.title')}</ShellLink>
        </nav>
        <div className="w-full min-w-0 sm:w-80"><SpecsSearchBar embedded /></div>
      </div>
      {problem ? <SpecsProblemNotice problem={problem} onRetry={onRetry} comesBack={comesBack} /> : <SkeletonRows rows={4} label={t('specs.project.loadingProject')} />}
    </div>
  )
}

export interface ProjectControls {
  /** Reads the project again (after a refusal: the person's rights may have changed). */
  reload(): Promise<void>
  /** Shows the project as a change answered it. */
  replace(project: SpecProjectDetail): void
}

/** The first document of a tab: its page arrives while this stands there already, so it is asked for each time this is drawn. */
function DocumentWaits(props: DocumentLoadingProps) {
  const Page = documentLoading.Page
  return Page ? <Page {...props} /> : <ProjectFrame orgSlug={props.orgSlug} project={props.project} current={props.current} loading whole />
}

/** A 403 is a project the person can no longer see: the not-found page, as for anything else hidden. */
const isHidden = (problem: ReturnType<typeof specsProblem>) => problem.notAllowed || problem.gone

/** The project of the address, or its loading, error and not-found states; `render` gets the project once it is in. */
export function WithProject({ projectKey, client = platform, render }: { projectKey: string; client?: SpecsClient; render(org: CurrentOrg, project: SpecProjectDetail, controls: ProjectControls): ReactElement }) {
  const org = useCurrentOrg()
  const page = useContext(SpecsPageContext)
  const publish = useContext(PublishFrame)
  const { state, reload, look, replace } = useSpecsProject(org.orgId, projectKey, client)
  // each page says of times how long ago they were: it is drawn again each minute
  useNow()
  const isLiveText = page !== null && LIVE_TEXT_PAGES.has(page)
  const rights = useOwnRights({ orgId: org.orgId, project: state.status === 'ready' ? state.project : null, look, replace, isLiveText })
  useProjectAccess(org.orgId, state.status === 'ready' && !isLiveText ? state.project.id : null, () => void rights.check())
  const projectId = state.status === 'ready' ? state.project.id : null
  // what is inserted and checked in a document goes by the writing standard as it is now, also when a colleague changes it meanwhile
  useChangedSettings(org.orgId, projectId, ['specs.writing_standard.updated'], () => {
    if (projectId && knownStandard(projectId)) void loadStandard(org.orgId, projectId, client)
  })
  // Guests and people with access to part of the project can only open certain pages.
  const pages = state.status === 'ready' && seesLess(state.project) ? (state.project.guest ? GUEST_PAGES : PART_PAGES) : null
  const denied = page !== null && pages !== null && !pages.has(page)
  const id = `${org.orgId}:${projectKey}`
  /** The project whose page was open here before it was gone. */
  const opened = useRef<string | null>(null)
  if (state.status === 'ready' && !denied) opened.current = id
  const wasOpen = opened.current === id
  const comesBack = useRef(async () => {})
  comesBack.current = async () => {
    const project = await look()
    if (project) replace(project)
  }
  // Gone, or never open to them: whoever asked for access stands on this page until somebody gave it
  const isClosed = state.status === 'notFound'
  useEffect(() => (isClosed ? keepAsking(() => comesBack.current(), browser(), REOPENS_MS) : undefined), [isClosed])
  useSpecsNotices(org.orgId, isClosed, () => void comesBack.current())
  // The project had this key before: its address of today. A page where somebody writes stays at the one it was opened at, which goes on
  // leading here, since every page behind another key begins anew
  const isRight = useRef<string | null>(null)
  const keyNow = state.status === 'ready' ? state.project.key : projectKey
  if (state.status === 'ready' && keyNow === projectKey) isRight.current = id
  const isMoving = keyNow !== projectKey && !(isLiveText && isRight.current === id)
  useEffect(() => {
    const { pathname, search, hash } = window.location
    if (isMoving) navigateShell(addressOfNewKey(`${pathname}${search}${hash}`, org.slug, projectKey, keyNow), { replace: true })
  }, [isMoving, org.slug, projectKey, keyNow])
  const address = projectPath(org.slug, projectKey)
  const name = state.status === 'ready' ? state.project.name : null
  const home = useMemo(() => (name === null ? null : { href: address, name }), [address, name])
  useEffect(() => {
    if (!publish || state.status === 'loading') return
    if (state.status !== 'ready' || denied) {
      // an answer that failed says nothing about the project: what stands beside the page stays
      const isGone = state.status !== 'error' || isHidden(specsProblem(state.error))
      publish(before => (isGone ? null : before ?? null))
      return
    }
    const { project } = state
    publish({
      org,
      key: project.key,
      project,
      render: (current, isDocument) => isDocument
        ? <DocumentWaits client={client} orgId={org.orgId} orgSlug={org.slug} project={project} current={current} />
        : <ProjectFrame orgSlug={org.slug} project={project} current={current} loading />,
    })
  }, [publish, org, state, denied, client])
  // A page that is closed to them, of a project that they know: the way back is its home
  if (denied) return <PageHomeContext.Provider value={home}><NotFoundPage wasOpen={wasOpen} /></PageHomeContext.Provider>
  if (state.status === 'notFound') return <NotFoundPage wasOpen={wasOpen} />
  if (state.status === 'loading' || isMoving) return <ProjectLoading orgSlug={org.slug} projectKey={projectKey} />
  if (state.status === 'error') {
    const problem = specsProblem(state.error)
    if (isHidden(problem)) return <NotFoundPage wasOpen={wasOpen} />
    return <ProjectLoading orgSlug={org.slug} projectKey={projectKey} problem={problem} onRetry={() => void reload()} comesBack={reload} />
  }
  return (
    <PageHomeContext.Provider value={home}>
      <OpenPagesContext.Provider value={pages}>
        <RightsHold.Provider value={rights.isHeld}>
          {render(org, state.project, { reload: () => (isLiveText && rights.hasWords() ? rights.renew(false) : reload()), replace })}
        </RightsHold.Provider>
        <RightsNote rights={rights} />
      </OpenPagesContext.Provider>
    </PageHomeContext.Provider>
  )
}

export default function ProjectHomePage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <ProjectHome key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
