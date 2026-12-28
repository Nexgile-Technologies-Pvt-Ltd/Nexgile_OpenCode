/**
 * A project's home, `/o/:orgSlug/specs/:projectKey` (SPC-16 step 7): its specs (title, type, flow, where the spec
 * stands, last change; filters by type and phase), "New spec" for people allowed `spec.create`, and recent activity.
 * The specs and the activity are read again when SPC-02's project event stream says something changed, after the
 * stream reconnects, and when the person comes back to the tab.
 *
 * The spec list shows its first page at once and sets `data-ready` once every page is in (500 specs at most).
 * Task progress is not shown: SPC-01's list carries no task counts (SPC-03's editor reads `tasks.md`). SPC-13's
 * Export to repository, Import from repository and Download project are above the list (`ProjectRepoActions`), with
 * SPJ-1's **Copy project** for a person whose organisation role may create projects; EDT-6's **Download as one file**
 * (the requirements, or every document, of the specs the filter shows) is under the filters.
 * A key that does not resolve (another organisation's included) is WEB-01's not-found page.
 *
 * ACC-3: below the list, the question box to the project's agent with the prompt chips for what the project needs
 * next, **Needs attention** (what waits for the person) and **Continue where you left off** (what they opened last in
 * this browser): `home/ProjectHomeBlocks.tsx`. They are read again with the list.
 *
 * ACC-4: at the top, the **Get started** checklist for people who may create specs, while one of its five steps is
 * open (`home/ChecklistBlock.tsx`); **Show checklist** in its place brings it back once hidden.
 *
 * SHL-2: with the new screens, five numbers above everything: written, agreed, done, tested and said (`home/StagesRow.tsx`).
 *
 * DOC-7: the specs show as **Contents**, the specification in folders with its product and design documents (`contents/ContentsView.tsx`),
 * or as **Latest changes**, the flat list. A project with folders starts with its contents; what the person chose is kept in this browser.
 *
 * IMP-5: **Urgent fix** above the list, for people who may change work items.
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
import type { Spec, SpecActivityEntry, SpecProjectDetail } from '@nexgile/platform-client'
import { ListTree, ArrowLeft, Copy, FileText, Plus } from 'lucide-react'
import { relativeTime } from '../../cloud/agents/relative-time'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { usePagedList } from '../../settings/components/use-paged-list'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { nameProps } from '../../shell/display'
import NotFoundPage from '../../shell/NotFoundPage'
import { useCurrentOrg, type CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { useSession } from '../../shell/session'
import { ActivityList, type ActivityLookup } from '../components/ActivityList'
import { CopyProjectDialog } from '../components/CopyProjectDialog'
import { NewSpecDialog } from '../components/NewSpecDialog'
import { DeletedSpecs } from '../components/DeletedSpecs'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { ProjectPlaceholder, PublishFrame } from '../components/project-frame-context'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { SPECS_CONTROL, SPECS_PAGE, SPECS_PANEL } from '../components/SpecsScreen'
import { useProjectAccess, useProjectEvents, useProjectSpecs, useSpecsProject, type SpecsClient } from '../hooks/useSpecsProject'
import type { ListSnapshot } from '../list-store'
import { agentDrawerSnapshot, openAgentDrawer, questionContext } from '../agent/chat/drawer-state'
import { guestMayAsk, useAgentReadiness } from '../agent/readiness'
import { GET_STARTED_SOURCE, runUnderWay, startGetStarted } from '../agent/chat/get-started'
import { GetStartedBlock, useWorkflowView } from '../agent/chat/GetStarted'
import { chatStoreFor } from '../agent/chat/store'
import { peopleOf } from '../areas/model'
import { GUEST_PAGES, LIVE_TEXT_PAGES, OpenPagesContext, PART_PAGES, SpecsPageContext } from '../areas/places'
import { AREA_WORDS, areaRequest, areasShown } from '../home/areas'
import { AreaSteps } from '../home/AreaSteps'
import { ChecklistBlock, ShowChecklistButton, useChecklistState } from '../home/ChecklistBlock'
import type { ChecklistState } from '../home/checklist'
import { askFromHome, fillFromHome, PROMPT_WORDS, type HomeAgent, type HomePlace } from '../home/home-model'
import { LeftBehindBlock, LeftBehindPanel, useLeftBehind } from '../handover/LeftBehind'
import { ContinueView, HomeAsk, NeedsAttentionView, RuleCountsView, SourceCountsView, useProjectHome } from '../home/ProjectHomeBlocks'
import { readRecent } from '../home/recent'
import { FAILED_STAGES } from '../home/stages'
import { StagesRow } from '../home/StagesRow'
import { useNewScreens } from '../hooks/useNewScreens'
import { specPath, specsHomePath } from '../paths'
import { UrgentFixButton } from '../urgent/RecordUrgentFix'
import { flowWords, phaseChoices, phaseOf, phaseWords, PHASE_FILTER_KEYS, TYPE_KEYS, type PhaseFilter } from '../phase'
import { canCreateProject, projectAllows, seesLess } from '../permissions'
import { SpecsCombinedDownload } from '../repo/CombinedDownload'
import { ProjectRepoActions } from '../repo/ProjectRepoActions'
import { contentsAgent, useContentsAgentOn } from '../contents/ask-agent'
import { ContentsView } from '../contents/ContentsView'
import { usePartDownloads } from '../contents/PartDownloads'
import { folderChoices } from '../contents/model'
import { SetUpFolders } from '../contents/SetUpFolders'
import { useContents } from '../contents/useContents'
import { useViewState, type SpecsView } from '../contents/view-state'
import { ViewSwitcher } from '../contents/ViewSwitcher'
import { SpecsSearchBar } from '../search/SearchBox'
import { specsProblem } from '../specs-errors'
import { openChatWithSkill } from '../tests/draft-with-agent'

/** How often an open project home reads its lists again when no event came (and on focus). */
export const PROJECT_REFRESH_MS = 60_000

type TypeFilter = 'all' | Spec['type']

/** The specs the filters keep, in the list's order (most recently changed first). */
export function filterSpecs(specs: readonly Spec[], type: TypeFilter, phase: PhaseFilter | 'all'): Spec[] {
  return specs.filter(spec => (type === 'all' || spec.type === type) && (phase === 'all' || phaseOf(spec) === phase))
}

function TypeIcon({ type }: { type: Spec['type'] }) {
  return type === 'bugfix'
    ? (
        <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5">
          <ellipse cx="8" cy="9" rx="3.5" ry="4.5" />
          <path d="M8 4.5V3M4.5 9H2M14 9h-2.5M5 6 3.5 4.5M11 6l1.5-1.5M5 12l-1.5 1.5M11 12l1.5 1.5" />
        </svg>
      )
    : (
        <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5">
          <path d="M8 1.5 9.6 6.4 14.5 8 9.6 9.6 8 14.5 6.4 9.6 1.5 8 6.4 6.4Z" />
        </svg>
      )
}

export interface SpecListProps {
  orgSlug: string
  projectKey: string
  snapshot: ListSnapshot<Spec>
  now: number
  mayCreate: boolean
  actions?: ReactNode
  onNewSpec(): void
  onRetry(): void
  /**
   * EDT-6's **Download as one file**: undefined `specIds` without a filter, else the ids the filter shows; `ready` once
   * every page of the list is in.
   */
  download?(specIds: readonly string[] | undefined, ready: boolean): ReactElement | null
  /** DOC-7: the choice between the contents and this list, and the contents while they are chosen. */
  switcher?: ReactNode
  contents?: ReactNode
}

/** The spec list with its filters (unit tests render it with `react-dom/server`). */
export function SpecList({ orgSlug, projectKey, snapshot, now, mayCreate, actions, onNewSpec, onRetry, download, switcher, contents }: SpecListProps) {
  const { t, i18n } = useTranslation()
  const [type, setType] = useState<TypeFilter>('all')
  const [phase, setPhase] = useState<PhaseFilter | 'all'>('all')
  const choices = useMemo(() => phaseChoices(snapshot.items), [snapshot.items])
  const shown = useMemo(() => filterSpecs(snapshot.items, type, phase), [snapshot.items, type, phase])
  const filtered = type !== 'all' || phase !== 'all'
  const shownIds = useMemo(() => (filtered ? shown.map(spec => spec.id) : undefined), [filtered, shown])
  const problem = snapshot.error ? specsProblem(snapshot.error) : null
  const showNewSpec = mayCreate && snapshot.status === 'ready' && snapshot.items.length > 0
  const locale = i18n.language || 'en'
  const cell = 'px-3 py-2 align-top max-md:block max-md:px-0 max-md:py-0.5'
  const head = 'px-3 py-2 text-left text-label-sm font-medium text-foreground/70'
  return (
    <section aria-labelledby="specs-list-heading" className="specs-intro flex flex-col gap-3" data-spec-list-section="">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <h2 id="specs-list-heading" className="text-xl font-semibold tracking-tight">{t('specs.project.specs.title')}</h2>
        {(actions || showNewSpec) && (
          <div className="flex min-w-0 flex-wrap items-center gap-2 sm:justify-end">
            {actions}
            {showNewSpec && (
              <PrimaryButton className={`${SPECS_CONTROL} gap-2`} onClick={onNewSpec} data-new-spec="">
                <Plus aria-hidden="true" className="size-4 shrink-0" />
                {t('specs.project.specs.newSpec')}
              </PrimaryButton>
            )}
          </div>
        )}
      </header>
      {switcher}
      {contents}
      {!contents && snapshot.status === 'loading' && <SkeletonRows rows={4} label={t('specs.project.specs.loading')} />}
      {!contents && snapshot.status === 'error' && <SpecsProblemNotice problem={problem} onRetry={onRetry} />}
      {!contents && snapshot.status === 'ready' && snapshot.items.length === 0 && (
        <ProjectEmpty icon={FileText} data-specs-empty="specs">
          <h3 className="text-label-lg font-semibold">{t('specs.project.specs.emptyTitle')}</h3>
          <p className="text-label-sm text-foreground/70">{mayCreate ? t('specs.project.specs.emptyCreate') : t('specs.project.specs.emptyReadOnly')}</p>
          {mayCreate && <PrimaryButton onClick={onNewSpec} data-new-spec="">{t('specs.project.specs.newSpec')}</PrimaryButton>}
        </ProjectEmpty>
      )}
      {!contents && snapshot.status === 'ready' && snapshot.items.length > 0 && (
        <>
          <div className="spec-list-tools">
            <div className="flex flex-wrap gap-3" role="group" aria-label={t('specs.project.filter.label')}>
              <label className="flex min-w-0 max-w-full items-center gap-2 text-label-sm">
                <span className="font-medium">{t('specs.project.filter.type')}</span>
                <select value={type} onChange={event => setType(event.target.value as TypeFilter)} className="h-8 min-w-0 rounded-md border border-border bg-background px-2 text-label-sm" data-filter="type">
                  <option value="all">{t('specs.project.filter.all')}</option>
                  <option value="feature">{t(TYPE_KEYS.feature)}</option>
                  <option value="bugfix">{t(TYPE_KEYS.bugfix)}</option>
                </select>
              </label>
              <label className="flex min-w-0 max-w-full items-center gap-2 text-label-sm">
                <span className="font-medium">{t('specs.project.filter.phase')}</span>
                <select value={phase} onChange={event => setPhase(event.target.value as PhaseFilter | 'all')} className="h-8 min-w-0 rounded-md border border-border bg-background px-2 text-label-sm" data-filter="phase">
                  <option value="all">{t('specs.project.filter.all')}</option>
                  {choices.map(choice => <option key={choice} value={choice}>{t(PHASE_FILTER_KEYS[choice])}</option>)}
                </select>
              </label>
              <p className="self-center text-label-sm text-foreground/70" aria-live="polite">{t('specs.project.specs.shown', { count: shown.length, total: snapshot.items.length })}</p>
            </div>
            {download?.(shownIds, snapshot.complete || !filtered)}
          </div>
          <table className="spec-list-table w-full border-collapse bg-raised text-label-sm max-md:block" data-spec-list="" data-ready={snapshot.complete ? '' : undefined} aria-busy={!snapshot.complete}>
            <caption className="sr-only">{t('specs.project.specs.caption')}</caption>
            <thead className="max-md:sr-only">
              <tr>
                <th scope="col" className={head}>{t('specs.project.specs.columnTitle')}</th>
                <th scope="col" className={head}>{t('specs.project.specs.columnType')}</th>
                <th scope="col" className={head}>{t('specs.project.specs.columnFlow')}</th>
                <th scope="col" className={head}>{t('specs.project.specs.columnPhase')}</th>
                <th scope="col" className={head}>{t('specs.project.specs.columnUpdated')}</th>
              </tr>
            </thead>
            <tbody className="max-md:block">
              {shown.map((spec) => {
                const flow = flowWords(spec)
                const words = phaseWords(spec)
                return (
                  <tr key={spec.id} className="border-t border-border max-md:mb-2 max-md:block max-md:rounded-md max-md:border max-md:p-3" data-spec-row={spec.slug}>
                    <th scope="row" className={`${cell} text-left font-medium`}>
                      <ShellLink href={specPath(orgSlug, projectKey, spec.slug)} className="break-words underline-offset-2 hover:underline" data-spec-link="">
                        <span {...nameProps(spec.title, 120)} />
                      </ShellLink>
                    </th>
                    <td className={cell}>
                      <span className="inline-flex items-center gap-1.5" data-spec-type={spec.type}><TypeIcon type={spec.type} />{t(TYPE_KEYS[spec.type])}</span>
                    </td>
                    <td className={cell}>
                      {t(flow.flow)}
                      {flow.designLevel && <span className="text-foreground/70"> ({t(flow.designLevel)})</span>}
                    </td>
                    <td className={cell} data-spec-phase={phaseOf(spec)}>{t(words.key, words.values)}</td>
                    <td className={`${cell} text-foreground/70`}>
                      <span className="md:hidden">{t('specs.project.specs.columnUpdated')}: </span>
                      <time dateTime={spec.updatedAt}>{relativeTime(spec.updatedAt, now, locale) ?? ''}</time>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {shown.length === 0 && <p className="text-label-sm text-foreground/70">{t('specs.project.filter.noMatch')}</p>}
          {snapshot.error !== null && <SpecsProblemNotice problem={problem} onRetry={onRetry} />}
          {snapshot.truncated && <p className="text-label-sm text-foreground/70">{t('specs.project.specs.truncated', { count: snapshot.items.length })}</p>}
        </>
      )}
    </section>
  )
}

function ProjectHome({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t, i18n } = useTranslation()
  const { session } = useSession()
  // SGN-7: with a role on a part of the project: its specs, what waits for the person, the agent and the activity, and not what is about all of it
  const part = seesLess(project)
  const { snapshot, store } = useProjectSpecs(org.orgId, project.id, client)
  // ACC-3: what waits for the person and the prompt chips, and what they opened last in this browser
  const { snapshot: home, refresh: refreshHome } = useProjectHome(org.orgId, project.id, client)
  // SHL-2: the five numbers, which the answer has only while the new screens are on
  const newScreens = useNewScreens()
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
  const userId = session?.user.id ?? null
  const recents = useMemo(() => (userId ? readRecent({ userId, orgId: org.orgId, projectId: project.id }) : []), [userId, org.orgId, project.id])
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
  const checklist = home.status === 'ready' && !part ? home.home.checklist : null
  // RPL-4: the next step of each area of a product partly built, partly new
  const areas = home.status === 'ready' && !part ? home.home.areas : null
  // SGN-10: an organisation lets its guests use the agent or not; without it their home asks nothing
  const agentForGuest = useAgentReadiness(org.guest ? platform : null, org.orgId, project.id)
  // the drawer's chat store (shared with the Agent page), made when the person asks: a page view reads no chats
  const agent = useCallback((): HomeAgent => ({
    chat: chatStoreFor(platform, { orgId: org.orgId, projectId: project.id }),
    openDrawer: from => openAgentDrawer(from ? { from } : {}),
    context: () => questionContext(agentDrawerSnapshot()),
  }), [org.orgId, project.id])
  const [activity, activityList] = usePagedList<SpecActivityEntry>(`activity:${org.orgId}:${project.id}`, cursor =>
    client.call('specs.activity.list', { params: { orgId: org.orgId, projectId: project.id }, query: { limit: 20, ...(cursor ? { cursor } : {}) } }),
  )
  const [members] = usePagedList<ReturnType<typeof peopleOf>[number]>(`people:${org.orgId}:${project.id}`, async (cursor) => {
    const page = await client.call('specs.members.list', { params: { orgId: org.orgId, projectId: project.id }, query: { limit: 100, ...(cursor ? { cursor } : {}) } })
    return { items: peopleOf(page), nextCursor: page.nextCursor }
  })
  const [creating, setCreating] = useState<{ folderId: string | null } | null>(null)
  // DOC-7: the specification in folders; without any the list of the latest changes shows first
  const { state: contents, reload: reloadContents, actions: contentsActions } = useContents(client, org.orgId, project.id)
  const [view, setView] = useViewState(project.id)
  const inFolders = contents.status === 'ready' && contents.contents.tree.folders.length > 0
  const shownView: SpecsView = view.view ?? (inFolders ? 'contents' : 'changes')
  const folders = useMemo(() => (contents.status === 'ready' && contents.contents.enabled && contents.contents.mayEdit ? folderChoices(contents.contents.tree.folders, contents.items) : []), [contents])
  const [copying, setCopying] = useState(false)
  const [settingUp, setSettingUp] = useState(false)
  const mayCreate = projectAllows(project, 'spec.create')
  // SPJ-1: the server also checks that the person can view this project, which they do here
  const mayCopy = canCreateProject(org.role) && !part
  // a project without folders is offered them beside its list too; the contents have the same offer of their own
  const offersSetUp = !part && shownView === 'changes' && contents.status === 'ready' && contents.contents.enabled && contents.contents.mayEdit && !inFolders
  const isAgentOn = useContentsAgentOn(org.orgId)
  const downloads = usePartDownloads({ orgId: org.orgId, projectId: project.id, projectKey: project.key })
  const specsAgent = isAgentOn && !part && contents.status === 'ready' ? contentsAgent({ orgId: org.orgId, projectId: project.id }, contents.contents.specs.length, t) : null

  const [changes, setChanges] = useState(0)
  const refreshAll = () => {
    setChanges((n) => n + 1)
    void store.refresh()
    void activityList.refresh()
    void refreshHome()
    left.refresh()
    void refreshGetStarted()
  }
  /** After something this page did itself; the contents read an event of the project by themselves. */
  const refreshWithContents = () => {
    refreshAll()
    void reloadContents()
  }
  useProjectEvents(org.orgId, project.id, refreshAll)
  usePeriodicRefresh(refreshAll, PROJECT_REFRESH_MS)

  const lookup = useMemo<ActivityLookup>(() => {
    const people = new Map<string, string>()
    for (const m of members.items) if (m.displayName) people.set(m.userId, m.displayName)
    if (session?.user.displayName) people.set(session.user.id, session.user.displayName)
    const specs = new Map(snapshot.items.map(s => [s.id, s.title]))
    return { person: userId => people.get(userId) ?? null, spec: specId => specs.get(specId) ?? null }
  }, [members.items, session?.user.displayName, session?.user.id, snapshot.items])

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="specs">
      {newScreens && <StagesRow stages={stages} place={place} retrying={recounting} onRetry={recount} />}
      <ChecklistBlock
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
      <SpecList
        orgSlug={org.slug}
        projectKey={project.key}
        snapshot={snapshot}
        now={serverNow()}
        mayCreate={mayCreate}
        actions={part ? undefined : (
          <>
            <UrgentFixButton org={org} project={project} client={client} className={SPECS_CONTROL} />
            <ProjectRepoActions client={client} orgId={org.orgId} project={project} onImported={refreshWithContents} />
            {mayCopy && (
              <SecondaryButton className={`${SPECS_CONTROL} gap-2`} onClick={() => setCopying(true)} data-copy-project-open="">
                <Copy aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                {t('specs.project.copy.open')}
              </SecondaryButton>
            )}
          </>
        )}
        onNewSpec={() => setCreating({ folderId: null })}
        onRetry={() => void store.refresh()}
        switcher={(
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 empty:hidden">
            {snapshot.status === 'ready' && snapshot.items.length === 0 && !inFolders && shownView === 'changes' ? null : <ViewSwitcher view={shownView} onView={next => setView({ view: next })} />}
            {offersSetUp && (
              <SecondaryButton className={`${SPECS_CONTROL} gap-2`} onClick={() => setSettingUp(true)} data-set-up-folders="">
                <ListTree aria-hidden="true" className="size-4 shrink-0" />
                {t('specs.contents.setUp.open')}
              </SecondaryButton>
            )}
          </div>
        )}
        contents={shownView === 'contents' && (
          <ContentsView
            state={contents}
            actions={contentsActions}
            orgSlug={org.slug}
            projectKey={project.key}
            mayCreate={mayCreate}
            now={serverNow()}
            view={view}
            onView={setView}
            onRetry={() => void reloadContents()}
            onNewSpec={folderId => setCreating({ folderId })}
            onSetUp={part ? undefined : () => setSettingUp(true)}
            agent={specsAgent}
            downloads={part ? null : downloads}
            download={part ? undefined : specIds => <SpecsCombinedDownload orgId={org.orgId} projectId={project.id} projectKey={project.key} specIds={specIds} ready />}
          />
        )}
        download={part ? undefined : (specIds, ready) => <SpecsCombinedDownload orgId={org.orgId} projectId={project.id} projectKey={project.key} specIds={specIds} ready={ready} />}
      />
      {projectAllows(project, 'spec.delete') && !part && <DeletedSpecs client={client} orgId={org.orgId} projectId={project.id} refreshKey={changes} onRestored={refreshWithContents} />}
      {guestMayAsk(org.guest, agentForGuest) && (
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
      <div className="grid min-w-0 gap-4 md:grid-cols-2">
        <NeedsAttentionView snapshot={home} place={place} now={serverNow()} locale={i18n.language || 'en'} onRetry={() => void refreshHome()} />
        <ContinueView entries={recents} now={Date.now()} locale={i18n.language || 'en'} />
      </div>
      <RuleCountsView rules={home.status === 'ready' ? home.home.rules : null} place={place} />
      <SourceCountsView sources={home.status === 'ready' ? home.home.sources : null} place={place} mayOpen={!part} />
      <ActivityList
        snapshot={activity}
        lookup={lookup}
        now={serverNow()}
        onLoadMore={() => void activityList.loadMore()}
        onRetry={() => void (activity.status === 'error' ? activityList.load() : activityList.loadMore())}
      />
      {settingUp && contents.status === 'ready' && (
        <SetUpFolders
          client={client}
          orgId={org.orgId}
          projectId={project.id}
          folders={contents.contents.tree.folders}
          items={contents.items}
          mayCreate={mayCreate}
          actions={contentsActions}
          onAskAgent={specsAgent ? () => {
            setSettingUp(false)
            specsAgent.propose(null)
          } : undefined}
          onClose={() => setSettingUp(false)}
          onDone={() => {
            setSettingUp(false)
            setView({ view: 'contents' })
          }}
        />
      )}
      {copying && <CopyProjectDialog org={org} project={project} client={client} onClose={() => setCopying(false)} />}
      {creating && (
        <NewSpecDialog
          orgId={org.orgId}
          projectId={project.id}
          client={client}
          folders={folders}
          folderId={creating.folderId}
          onClose={() => setCreating(null)}
          onCreated={(spec) => {
            store.update(items => [spec, ...items.filter(s => s.id !== spec.id)])
            setCreating(null)
            navigateShell(specPath(org.slug, project.key, spec.slug))
          }}
        />
      )}
    </ProjectFrame>
  )
}

/** The project's page while it loads or when it failed (the key is known, the project not yet). */
export function ProjectLoading({ orgSlug, problem, onRetry }: { orgSlug: string; problem?: ReturnType<typeof specsProblem> | null; onRetry?: () => void }) {
  const { t } = useTranslation()
  const placeholder = useContext(ProjectPlaceholder)
  if (placeholder && !problem) return placeholder
  return (
    <div className={SPECS_PAGE}>
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
        <nav aria-label={t('specs.project.breadcrumb')}>
          <ShellLink href={specsHomePath(orgSlug)} className="inline-flex items-center gap-1.5 text-label-sm font-medium text-muted-foreground hover:text-accent"><ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />{t('specs.project.home.title')}</ShellLink>
        </nav>
        <div className="w-full min-w-0 sm:w-80"><SpecsSearchBar embedded /></div>
      </div>
      {problem ? <SpecsProblemNotice problem={problem} onRetry={onRetry} /> : <SkeletonRows rows={4} label={t('specs.project.loadingProject')} />}
    </div>
  )
}

export interface ProjectControls {
  /** Reads the project again (after a refusal: the person's rights may have changed). */
  reload(): Promise<void>
  /** Shows the project as a change answered it. */
  replace(project: SpecProjectDetail): void
}

/** The project of the address, or its loading, error and not-found states; `render` gets the project once it is in. */
export function WithProject({ projectKey, client = platform, render }: { projectKey: string; client?: SpecsClient; render(org: CurrentOrg, project: SpecProjectDetail, controls: ProjectControls): ReactElement }) {
  const org = useCurrentOrg()
  const page = useContext(SpecsPageContext)
  const publish = useContext(PublishFrame)
  const { state, reload, checkAccess, replace } = useSpecsProject(org.orgId, projectKey, client)
  useProjectAccess(org.orgId, state.status === 'ready' && !(page && LIVE_TEXT_PAGES.has(page)) ? state.project.id : null, () => void checkAccess())
  // Guests and people with access to part of the project can only open certain pages.
  const pages = state.status === 'ready' && seesLess(state.project) ? (state.project.guest ? GUEST_PAGES : PART_PAGES) : null
  const denied = page !== null && pages !== null && !pages.has(page)
  useEffect(() => {
    if (!publish || state.status === 'loading') return
    if (state.status !== 'ready' || denied) {
      publish(null)
      return
    }
    const { project } = state
    publish({ org, key: project.key, render: current => <ProjectFrame orgSlug={org.slug} project={project} current={current} loading /> })
  }, [publish, org, state, denied])
  if (state.status === 'notFound' || denied) return <NotFoundPage />
  if (state.status === 'loading') return <ProjectLoading orgSlug={org.slug} />
  if (state.status === 'error') {
    const problem = specsProblem(state.error)
    // A 403 here is a project the person can no longer see: the not-found page, as for anything else hidden
    if (problem.notAllowed || problem.gone) return <NotFoundPage />
    return <ProjectLoading orgSlug={org.slug} problem={problem} onRetry={() => void reload()} />
  }
  return <OpenPagesContext.Provider value={pages}>{render(org, state.project, { reload, replace })}</OpenPagesContext.Provider>
}

export default function ProjectHomePage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <ProjectHome key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
