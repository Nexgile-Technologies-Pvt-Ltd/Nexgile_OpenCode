/**
 * A project's home, `/o/:orgSlug/specs/:projectKey` (SPC-16 step 7): its specs with "New spec" for people allowed `spec.create`
 * (`SpecsSection.tsx`), and recent activity. The specs and the activity are read again when SPC-02's project event stream says
 * something changed, after the stream reconnects, and when the person comes back to the tab.
 *
 * The specs stand (SHL-1) on a page of their own, Requirements (`RequirementsPage.tsx`), and this page has the rest.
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
 * SHL-2: five numbers above everything: written, agreed, done, tested and said (`home/StagesRow.tsx`).
 *
 * SHL-3: **Waits for you**, right below the numbers: one list, one button on
 * each line (`home/WaitsForYou.tsx`).
 *
 * SHL-4: beside it, **Agents at work** (`home/AgentsAtWork.tsx`) and **Go on where you were** (`home/GoOn.tsx`). What
 * agents do is read again by itself when the project's stream says that it changed, and the rest of the page is not.
 *
 * GRN-1.3: below it, **Start with the agent** with its **Get started** button, while the project has no spec and no
 * product text of its own, for people who may suggest (`agent/chat/GetStarted.tsx`): it starts the guided workflow in
 * the agent drawer. This page is the project's Specs tab too, so the button shows once.
 *
 * SGN-9: above the list, what nobody looks after since somebody left, with **Pass on** for the project's Owners and
 * Admins (`handover/LeftBehind.tsx`), while there is something.
 *
 * #2408: at the top, that the project was made as a copy and is not whole, with **Copy the rest** (`home/UnfinishedCopy.tsx`).
 *
 * RPL-4: in its place, once Get started asked about the areas of a product that is partly built, partly new, **Next
 * steps for each area** (`home/AreaSteps.tsx`), for people who may suggest.
 */
import { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecActivityEntry, SpecProjectDetail } from '@nexgile/platform-client'
import { serverNow } from '../../server-clock'
import { usePagedList } from '../../settings/components/use-paged-list'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useFlag, useSetFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useSession } from '../../shell/session'
import { ActivityList, type ActivityLookup } from '../components/ActivityList'
import { linkedSettings } from '../components/activity-place'
import { useKeptRoom } from '../components/kept-room'
import { ProjectFrame } from '../components/ProjectFrame'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useDocumentNames } from '../hooks/useDocumentNames'
import { browser } from '../hooks/use-comes-back'
import { isOnlySums, type SpecsClient, useProjectEvents, useProjectSpecs } from '../hooks/useSpecsProject'
import { agentDrawerSnapshot, questionContext } from '../agent/chat/drawer-state'
import { openForQuestion } from '../agent/setup-wanted'
import { useMayAsk } from '../agent/may-ask'
import { agentMayBeAsked } from '../agent/readiness'
import { GET_STARTED_SOURCE, runUnderWay, startGetStarted } from '../agent/chat/get-started'
import { GetStartedBlock, useWorkflowView } from '../agent/chat/GetStarted'
import { chatStoreFor } from '../agent/chat/store'
import { WritesIn } from '../agent/chat/WritesIn'
import { HomeOffers } from '../automations/OfferCards'
import { WaitingLine } from '../differences/WaitingLinks'
import { peopleAsKnown } from '../areas/model'
import { AREA_WORDS, areaRequest, areasShown } from '../home/areas'
import { AreaSteps } from '../home/AreaSteps'
import { askFromHome, type HomeAgent } from '../home/ask-from-home'
import { PROMPT_WORDS, type HomePlace } from '../home/home-model'
import { LeftBehindBlock, LeftBehindPanel, useLeftBehind } from '../handover/LeftBehind'
import { AgentsAtWorkView } from '../home/AgentsAtWork'
import { HomeAsk, RuleCountsView, SourceCountsView, useProjectHome } from '../home/ProjectHomeBlocks'
import { GoOnView } from '../home/GoOn'
import { useOpened } from '../home/opened'
import { readRecent } from '../home/recent'
import { useAgentsAtWork, useClock } from '../home/use-agents-at-work'
import { sayWhoWasFaster, usePutOffs } from '../home/use-waits'
import { WaitsForYou } from '../home/WaitsForYou'
import { WholeProductBlock } from '../home/WholeProductBlock'
import { FAILED_STAGES } from '../home/stages'
import { StagesRow } from '../home/StagesRow'
import { UnfinishedCopy } from '../home/UnfinishedCopy'
import { toldApart } from '../people-order'
import { projectAllows, seesLess } from '../permissions'
import { specsProblem } from '../specs-errors'
import { openChatWithSkill } from '../tests/draft-with-agent'
import { placeOfEntry } from '../versions/timeline-model'
import { PROJECT_REFRESH_MS, WithProject, type ProjectControls } from './WithProject'

function ProjectHome({ org, project, client, controls }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; controls: ProjectControls }) {
  const { t, i18n } = useTranslation()
  const { session } = useSession()
  // SGN-7: with a role on a part of the project: its specs, what waits for the person, the agent and the activity, and not what is about all of it
  const part = seesLess(project)
  const documentName = useDocumentNames()
  const projectSpecs = useProjectSpecs(org.orgId, project.id, client)
  const { snapshot, store } = projectSpecs
  // ACC-3: what waits for the person and the prompt chips, and what they opened last in this browser
  const { snapshot: home, refresh: refreshHome } = useProjectHome(org.orgId, project.id, client)
  // SHL-2: the five numbers
  const [recounting, setRecounting] = useState(false)
  const recount = useCallback(() => {
    setRecounting(true)
    void refreshHome().finally(() => setRecounting(false))
  }, [refreshHome])
  const stages = home.status === 'ready' ? (home.home.stages ?? null) : home.status === 'error' ? FAILED_STAGES : null
  // DPH-6: how complete the pages are; not there when it could not be counted
  const hasDepth = useFlag('specs.full_depth', org.orgId) && project.kind !== 'programme'
  const depth = !hasDepth || home.status === 'error' ? undefined : home.status === 'ready' ? home.home.depth : null
  // SGN-9: what nobody looks after since somebody left
  const left = useLeftBehind(client, org.orgId, project.id, !org.personal && !part)
  // GRN-1.3: whether Get started is offered to the person (and how far a run got)
  const { view: getStarted, isRead: isStartRead, refresh: refreshGetStarted } = useWorkflowView(client, org.orgId, project.id, !part)
  // SHL-3: what waits for the person, as one list
  const waits = home.status === 'ready' ? (home.home.waits ?? null) : null
  const puts = usePutOffs({ client, orgId: org.orgId, projectId: project.id }, 'waiting', waits?.items ?? null, refreshHome)
  const homeError = home.status === 'loading' ? null : home.error
  const userId = session?.user.id ?? null
  const recents = useMemo(() => (userId ? readRecent({ userId, orgId: org.orgId, projectId: project.id }) : []), [userId, org.orgId, project.id])
  // SHL-4: what agents do now, and what the last things are that the person opened
  const homeWork = home.status === 'ready' && home.home.agentsAtWork ? { work: home.home.agentsAtWork, asked: home.asked } : null
  const atWork = useAgentsAtWork({ client, orgId: org.orgId, projectId: project.id }, homeWork)
  const { opened, isAsked, refresh: refreshOpened } = useOpened(client, org.orgId, project.id, recents)
  const clock = useClock()
  const place = useMemo<HomePlace>(() => ({ orgSlug: org.slug, projectKey: project.key }), [org.slug, project.key])
  // RPL-4: the next step of each area of a product partly built, partly new
  const areas = home.status === 'ready' && !part ? home.home.areas : null
  // SGN-10: an organisation lets its guests use the agent or not; without it their home asks nothing
  // the drawer's chat store (shared with the Agent page), made when the person asks: a page view reads no chats
  const agent = useCallback((): HomeAgent => ({
    chat: chatStoreFor(platform, { orgId: org.orgId, projectId: project.id }),
    box: `${org.orgId}:${project.id}:`,
    mayBeAsked: () => agentMayBeAsked(platform, org.orgId, project.id, 'chat'),
    openDrawer: from => openForQuestion(from ? { from } : {}),
    context: () => questionContext(agentDrawerSnapshot()),
  }), [org.orgId, project.id])
  const fill = (request: string, from: Element | null) => void openChatWithSkill({ orgId: org.orgId, projectId: project.id, request, source: null, from })
  const isTogether = useSetFlag('specs.full_depth', org.orgId)
  const together = useRef(isTogether)
  together.current = isTogether
  const [activity, activityList] = usePagedList<SpecActivityEntry>(`activity:${org.orgId}:${project.id}`, cursor =>
    client.call('specs.activity.list', { params: { orgId: org.orgId, projectId: project.id }, query: { limit: cursor && together.current ? 100 : 20, ...(cursor ? { cursor } : {}) } }),
  )
  const [members] = usePagedList<ReturnType<typeof peopleAsKnown>[number]>(`people:${org.orgId}:${project.id}`, async (cursor) => {
    const page = await client.call('specs.members.list', { params: { orgId: org.orgId, projectId: project.id }, query: { limit: 100, ...(cursor ? { cursor } : {}) } })
    return { items: peopleAsKnown(page), nextCursor: page.nextCursor }
  })
  const refreshAll = () => {
    void store.refresh()
    void activityList.refresh()
    void refreshHome()
    void refreshOpened()
    left.refresh()
    void refreshGetStarted()
  }
  useProjectEvents(org.orgId, project.id, refreshAll, undefined, undefined, isOnlySums)
  usePeriodicRefresh(refreshAll, PROJECT_REFRESH_MS)

  const lookup = useMemo<ActivityLookup>(() => {
    const people = new Map<string, string>()
    for (const m of toldApart(members.items)) if (m.displayName) people.set(m.userId, m.displayName)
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
  const mayAsk = useMayAsk(org, project.id)
  const usesAi = useFlag('cloud.ai', org.orgId)
  const lacksPages = usesAi && !part && home.status === 'ready' && home.home.lacksWholeProduct === true
  const isPlanned = runUnderWay(getStarted) !== null
  // WHL-6: with code it stands in the place of Get started, which would begin the same with other words. WHL-7: with documents alone the product may
  // be one that nobody built yet: Get started asks first what they leave open, and to read them as they are is the second way
  const asksFirst = lacksPages && !home.home.checklist.some(c => c.step === 'repository' && c.done) && getStarted?.offer === true && !areasShown(areas)
  // while the home is on its way nobody knows which of the two stands there: a button that changes its words under the hand helps nobody
  const holdsBack = (lacksPages && !asksFirst) || (hasDepth && home.status === 'loading')
  // what comes instead has its room already (QAL-4)
  const offers = useRef<HTMLDivElement>(null)
  useKeptRoom(offers, `offers:${org.slug}/${project.key}`, home.status === 'loading', true)

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="home">
      {project.description && <p className="max-w-3xl text-label wrap-anywhere whitespace-pre-line text-muted-foreground" data-project-description="">{project.description}</p>}
      <UnfinishedCopy client={client} org={org} project={project} className={SPECS_PANEL} reload={controls.reload} onCopied={refreshAll} />
      <StagesRow stages={stages} place={place} retrying={recounting} onRetry={recount} hasResults={project.kind !== 'programme' && !seesLess(project)} depth={depth} />
      <HomeOffers client={client} org={org} project={project} />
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
            onWalk={mayAsk ? (shown, from) => fill(t('specs.project.waits.walk.prompt', { count: shown }), from) : null}
          />
          <div className="flex min-w-0 flex-col gap-4">
            {!part && usesAi && home.status !== 'error' && (homeWork || home.status === 'loading') && <AgentsAtWorkView {...atWork} place={place} now={clock} locale={locale} />}
            <GoOnView
              recents={recents}
              opened={opened}
              isAsked={isAsked}
              place={place}
              project={project}
              now={clock}
              locale={locale}
              onShowAround={mayAsk ? (from) => fill(t('specs.project.begin.prompt'), from) : null}
            />
          </div>
        </div>
      </div>
      <div ref={offers} data-answer-waits={home.status === 'loading' || !isStartRead ? '' : undefined} className="flex min-w-0 flex-col [gap:inherit] empty:not-data-kept-room:not-data-answer-waits:hidden">
        {lacksPages && !asksFirst && <WholeProductBlock place={place} />}
        {(!areasShown(areas) || isPlanned) && (!holdsBack || isPlanned) && (
          <GetStartedBlock
            view={getStarted}
            onStart={from => startGetStarted({ orgId: org.orgId, projectId: project.id, words: t('specs.agent.getStarted.words'), context: () => questionContext(agentDrawerSnapshot()), asks: getStarted?.asks, from })}
            note={<WritesIn client={client} orgId={org.orgId} project={project} language={getStarted?.language} onChanged={refreshGetStarted} />}
          />
        )}
        {asksFirst && <WholeProductBlock place={place} isSecond />}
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
      </div>
      <LeftBehindBlock
        client={client}
        orgId={org.orgId}
        project={project}
        left={left}
        mayPassOn={projectAllows(project, 'members.manage')}
        frame={list => <LeftBehindPanel className={SPECS_PANEL}>{list}</LeftBehindPanel>}
        onChanged={refreshAll}
      />
      {mayAsk && (
        <HomeAsk
          place={place}
          prompts={home.status === 'ready' ? home.home.prompts : null}
          onAsk={(text, from) => askFromHome(agent(), text, from)}
          onPrompt={(prompt, from) => {
            const words = PROMPT_WORDS[prompt].prompt
            if (words) fill(t(words), from)
          }}
        />
      )}
      <RuleCountsView rules={home.status === 'ready' ? home.home.rules : null} place={place} />
      <SourceCountsView sources={home.status === 'ready' ? home.home.sources : null} place={place} mayOpen={!part} />
      <ActivityList
        snapshot={activity}
        lookup={lookup}
        now={serverNow()}
        placeOf={(entry) => placeOfEntry(entry, thingAt)}
        together={isTogether}
        onLoadMore={() => void activityList.loadMore()}
        onRetry={() => void (activity.status === 'error' ? activityList.load() : activityList.loadMore())}
      />
    </ProjectFrame>
  )
}

export default function ProjectHomePage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project, controls) => <ProjectHome key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} controls={controls} />} />
}
