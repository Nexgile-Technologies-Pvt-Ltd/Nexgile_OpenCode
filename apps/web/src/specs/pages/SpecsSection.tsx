/**
 * The specs of a project: the list with its filters, or the contents in folders (DOC-7), what may be done with all of them, and the
 * deleted ones. They have a page of their own, Requirements (SHL-1, `RequirementsPage.tsx`).
 *
 * The list shows its first page at once and sets `data-ready` once every page is in (500 specs at most). Task progress is not shown:
 * SPC-01's list carries no task counts (SPC-03's editor reads `tasks.md`).
 *
 * The page's bar has **New change**, and in its menu SPC-13's Export to repository, Import from repository and Download project
 * (`useRepoEntries`), SPJ-1's **Copy project** for a person whose organisation role may create projects and IMP-5's **Urgent fix** for
 * people who may change work items. The filters stand in the line of the project's lists, and EDT-6's **Download as one file** (the
 * requirements, or every document, of the specs the filter shows) at the end of the list.
 *
 * DOC-7: a project with folders starts with its contents (`contents/ContentsView.tsx`), others with **Latest changes**, the flat list;
 * what the person chose is kept in this browser.
 */
import { useEffect, useMemo, useState, type ReactElement, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { Spec, SpecProjectDetail } from '@nexgile/platform-client'
import { Copy, FileDown, FolderPlus, ListTree, Plus, Siren } from 'lucide-react'
import { relativeTime } from '../../cloud/agents/relative-time'
import { serverNow } from '../../server-clock'
import { nameProps } from '../../shell/display'
import { useSetFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { navigateShell, useWayFromHere } from '../../shell/router'
import { CopyProjectDialog } from '../components/CopyProjectDialog'
import { DeletedSpecs } from '../components/DeletedSpecs'
import { FilterFold } from '../components/FilterFold'
import type { OwnInBar } from '../components/FrameBar'
import { NewSpecDialog, type NewSpecDialogProps } from '../components/NewSpecDialog'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { contentsAgent, useContentsAgentOn } from '../contents/ask-agent'
import { ContentsView } from '../contents/ContentsView'
import { RoomNotice } from '../room/RoomNotice'
import { FolderDialog } from '../contents/FolderDialogs'
import { folderChoices, NO_FILTER, type PartFilter } from '../contents/model'
import { usePartDownloads } from '../contents/PartDownloads'
import { SetUpFolders } from '../contents/SetUpFolders'
import { useContents } from '../contents/useContents'
import { useViewState, type SpecsView } from '../contents/view-state'
import { ViewSwitcher } from '../contents/ViewSwitcher'
import { NothingFound } from '../help/NothingFound'
import { useProjectPlaces } from '../components/use-project-places'
import { PlaceEmpty } from '../help/PlaceEmpty'
import { useAgentDrafts } from '../help/useAskAgent'
import type { SpecsClient, useProjectSpecs } from '../hooks/useSpecsProject'
import type { ListSnapshot } from '../list-store'
import { useDocumentNames } from '../hooks/useDocumentNames'
import { useChoicesInAddress } from '../hooks/useInAddress'
import { BegunSays, useBegunChange } from '../new-change/BegunSays'
import { useFeaturePairs } from '../one-page/useFeaturePairs'
import { featuresPath, specPath, startChangePath } from '../paths'
import { canCreateProject, projectAllows, seesLess } from '../permissions'
import { START_SAYS, START_TITLE } from '../recovery/start-words'
import { useWholeWay } from '../recovery/WholeProductLink'
import { flowWords, PHASE_FILTERS, phaseChoices, phaseFilterWords, phaseOf, phaseWords, TYPE_KEYS, type PhaseFilter } from '../phase'
import { SpecsCombinedDownload } from '../repo/CombinedDownload'
import { useRepoEntries } from '../repo/repo-entries'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { useMakeSummary } from '../summaries/ask-agent'
import { useUrgentFix } from '../urgent/RecordUrgentFix'

type TypeFilter = 'all' | Spec['type']

/** What of a filter the list can do: it has no search, and neither the project's own documents nor **Finished**. */
const inList = ({ type, phase }: PartFilter): { type: TypeFilter; phase: PhaseFilter | 'all' } => ({ type: type === 'document' ? 'all' : type, phase: phase === 'finished' ? 'all' : phase })
/** Only the contents can show it. */
const needsContents = ({ text, type, phase }: PartFilter): boolean => text.trim() !== '' || type === 'document' || phase === 'finished'
const FILTER_VALUES = { type: ['feature', 'bugfix', 'document'], phase: [...PHASE_FILTERS, 'finished'] } as const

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
  onRetry(): void
  /**
   * EDT-6's **Download as one file**: undefined `specIds` without a filter, else the ids the filter shows; `ready` once
   * every page of the list is in.
   */
  download?(specIds: readonly string[] | undefined, ready: boolean): ReactElement | null
  contents?: ReactNode
  /** HLP-3: what stands in the place of the list while the project has no spec. */
  whenEmpty?: ReactNode
  /** Which specs show; the contents have the same filter, and more in it. */
  filter?: PartFilter
  onFilter?(next: PartFilter): void
  /** Where the filters stand: in the line of the project's lists. Null while that line is not there yet. */
  lineIn?: HTMLElement | null
}

/** The spec list with its filters (unit tests render it with `react-dom/server`). */
export function SpecList({ orgSlug, projectKey, snapshot, now, onRetry, download, contents, whenEmpty, filter = NO_FILTER, onFilter = () => {}, lineIn = null }: SpecListProps) {
  const { t, i18n } = useTranslation()
  const documentName = useDocumentNames()
  const { type, phase } = inList(filter)
  const choices = useMemo(() => phaseChoices(snapshot.items, phase), [snapshot.items, phase])
  const shown = useMemo(() => filterSpecs(snapshot.items, type, phase), [snapshot.items, type, phase])
  const filtered = type !== 'all' || phase !== 'all'
  const shownIds = useMemo(() => (filtered ? shown.map(spec => spec.id) : undefined), [filtered, shown])
  const problem = snapshot.error ? specsProblem(snapshot.error) : null
  const locale = i18n.language || 'en'
  const cell = 'px-3 py-2 align-top max-md:block max-md:px-0 max-md:py-0.5'
  const head = 'px-3 py-2 text-left text-label-sm font-medium text-foreground/70'
  const clear = () => onFilter(NO_FILTER)
  const table = (
    <>
      {/* With very large letters the columns are wider than the window: they scroll, and the page does not */}
      <div className="min-w-0 md:overflow-x-auto">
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
              const words = phaseWords(spec, documentName)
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
      </div>
      {shown.length === 0 && <NothingFound filters={[...(type === 'all' ? [] : [t('specs.project.filter.type')]), ...(phase === 'all' ? [] : [t('specs.project.filter.phase')])]} onClear={clear} />}
      {snapshot.error !== null && <SpecsProblemNotice problem={problem} onRetry={onRetry} />}
      {snapshot.truncated && <p className="text-label-sm text-foreground/70">{t('specs.project.specs.truncated', { count: snapshot.items.length })}</p>}
    </>
  )
  const typeField = (
    <select value={type} onChange={event => onFilter({ ...filter, type: event.target.value as TypeFilter })} className="h-8 min-w-0 rounded-md border border-border bg-background px-2 text-label-sm" data-filter="type">
      <option value="all">{t('specs.project.filter.all')}</option>
      <option value="feature">{t(TYPE_KEYS.feature)}</option>
      <option value="bugfix">{t(TYPE_KEYS.bugfix)}</option>
    </select>
  )
  const phaseField = (
    <select value={phase} onChange={event => onFilter({ ...filter, phase: event.target.value as PhaseFilter | 'all' })} className="h-8 min-w-0 rounded-md border border-border bg-background px-2 text-label-sm" data-filter="phase">
      <option value="all">{t('specs.project.filter.all')}</option>
      {choices.map(choice => {
        const words = phaseFilterWords(choice, documentName)
        return <option key={choice} value={choice}>{t(words.key, words.values)}</option>
      })}
    </select>
  )
  const count = <p className="self-center text-label-sm text-foreground/70" aria-live="polite">{t('specs.project.specs.shown', { count: shown.length, total: snapshot.items.length })}</p>
  // The page's bar has the name and what can be done, the line of the project's lists has the filters, and the files stand at the end
  return (
    <section aria-label={t('specs.project.specs.title')} className="flex min-w-0 flex-col gap-3" data-spec-list-section="">
      {contents}
      {!contents && snapshot.status === 'loading' && <SkeletonRows rows={4} label={t('specs.project.specs.loading')} />}
      {!contents && snapshot.status === 'error' && <SpecsProblemNotice problem={problem} onRetry={onRetry} />}
      {!contents && snapshot.status === 'ready' && snapshot.items.length === 0 && whenEmpty}
      {!contents && snapshot.status === 'ready' && snapshot.items.length > 0 && (
        <>
          {lineIn && createPortal(
            <FilterFold
              count={[type, phase].filter(value => value !== 'all').length}
              onClear={clear}
              fields={(
                <>
                  <label className="flex min-w-0 flex-col gap-1 text-label-sm"><span className="font-medium">{t('specs.project.filter.type')}</span>{typeField}</label>
                  <label className="flex min-w-0 flex-col gap-1 text-label-sm"><span className="font-medium">{t('specs.project.filter.phase')}</span>{phaseField}</label>
                </>
              )}
              after={count}
            />,
            lineIn,
          )}
          {table}
          {download?.(shownIds, snapshot.complete || !filtered)}
        </>
      )}
    </section>
  )
}

interface OfProject {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
}

/** A new spec that somebody makes, and the folder it starts in; null: the dialog is closed. */
export type Creating = { folderId: string | null } | null

export interface SpecsSectionProps extends OfProject {
  specs: ReturnType<typeof useProjectSpecs>
  creating: Creating
  onCreating(next: Creating): void
  /** Goes up when something changed in the project: the deleted specs are read again. */
  changes: number
  /** After something that was done here. The contents read an event of the project by themselves. */
  onChanged(): void
  /** The page around it: `own` is what the page's bar has, `beside` stands in the line of the project's lists. */
  frame?(own: OwnInBar, beside: ReactNode, content: ReactNode): ReactNode
}

/** The main button of the page's bar. Without a spec the ways to the first one stand in the empty place. */
export function newChangeInBar(t: TFunction, { mayCreate, hasSpecs, href }: { mayCreate: boolean; hasSpecs: boolean; href: string }): OwnInBar['action'] {
  return mayCreate && hasSpecs && { id: 'newChange', label: t('specs.newChange.title'), icon: Plus, href, data: { 'data-new-spec': '' } }
}

export function SpecsSection({ org, project, client, specs: { snapshot, store }, creating, onCreating, changes, onChanged, frame = (_, __, content) => content }: SpecsSectionProps) {
  const { t } = useTranslation()
  // SGN-7: with a role on a part of the project: its specs, and not what is about all of it
  const part = seesLess(project)
  // DOC-7: the specification in folders; without any the list of the latest changes shows first
  const { state: contents, reload: reloadContents, actions: contentsActions } = useContents(client, org.orgId, project.id)
  const [view, setView] = useViewState(project.id)
  const [filter, setFilter] = useChoicesInAddress<PartFilter>(NO_FILTER, FILTER_VALUES)
  const inFolders = contents.status === 'ready' && contents.contents.tree.folders.length > 0
  // HLP-3: without a spec and without a folder there is nothing to choose between
  const isBare = snapshot.status === 'ready' && snapshot.items.length === 0 && contents.status !== 'loading' && !inFolders
  const shownView: SpecsView = isBare ? 'changes' : needsContents(filter) ? 'contents' : view.view ?? (inFolders ? 'contents' : 'changes')
  const folders = useMemo(() => foldersToChoose(contents), [contents])
  const [copying, setCopying] = useState(false)
  const [settingUp, setSettingUp] = useState(false)
  const mayCreate = projectAllows(project, 'spec.create')
  // SPJ-1: the server also checks that the person can view this project, which they do here
  const mayCopy = canCreateProject(org) && !part
  const mayFolders = !part && contents.status === 'ready' && contents.contents.enabled && contents.contents.mayEdit
  const [isMakingFolder, setMakingFolder] = useState(false)
  const isAgentOn = useContentsAgentOn(org.orgId)
  const isOnePage = useSetFlag('specs.full_depth', org.orgId)
  const downloads = usePartDownloads({ orgId: org.orgId, projectId: project.id, projectKey: project.key })
  const specsAgent = isAgentOn && !part && contents.status === 'ready' ? contentsAgent({ orgId: org.orgId, projectId: project.id }, contents.contents.specs.length, t, isOnePage) : null
  const [summaryProblem, setSummaryProblem] = useState<SpecsProblem | null>(null)
  const makeSummary = useMakeSummary({ client, orgId: org.orgId, orgSlug: org.slug, projectId: project.id, projectKey: project.key }, mayCreate && !part, setSummaryProblem)
  const refresh = () => {
    onChanged()
    void reloadContents()
  }
  // HLP-2: one door for a new change
  const create = (folderId: string | null) => (navigateShell(startChangePath(org.slug, project.key, { folderId })))
  const urgent = useUrgentFix({ org, project, client })
  // DPH-7: features from before one page was enough
  const pairs = useFeaturePairs({ org, project, client, onChanged: refresh })
  const repo = useRepoEntries({ client, orgId: org.orgId, project, onImported: refresh, isOff: part })
  /** The line of the project's lists; what shows below it puts its search and its filters in there. */
  const [line, setLine] = useState<HTMLElement | null>(null)
  const hasSpecs = snapshot.status === 'ready' && snapshot.items.length > 0
  const own: OwnInBar = {
    fact: t('specs.project.specs.fact'),
    waits: mayCreate && snapshot.status === 'loading',
    action: newChangeInBar(t, { mayCreate, hasSpecs, href: startChangePath(org.slug, project.key) }),
    entries: part ? [] : [
      urgent && { id: 'urgent', label: t('specs.urgentFixes.record.title'), icon: Siren, data: { 'data-urgent-fix-open': '' }, onSelect: urgent.start },
      mayFolders && inFolders && { id: 'folder', label: t('specs.contents.newFolder'), icon: FolderPlus, data: { 'data-new-folder': '' }, onSelect: () => setMakingFolder(true) },
      mayFolders && !isBare && { id: 'folders', label: t('specs.contents.setUp.open'), icon: ListTree, data: { 'data-set-up-folders': '' }, onSelect: () => setSettingUp(true) },
      hasSpecs && { id: 'oneFile', label: t('specs.repo.combined.button'), icon: FileDown, data: { 'data-to-downloads': '' }, onSelect: showDownloads },
      ...(repo.entries ?? []),
      pairs.entry,
      mayCopy && { id: 'copy', label: t('specs.project.copy.open'), icon: Copy, data: { 'data-copy-project-open': '' }, onSelect: () => setCopying(true) },
    ],
  }
  const hasSwitcher = !(snapshot.status === 'ready' && snapshot.items.length === 0 && !inFolders && shownView === 'changes')
  const switcher = hasSwitcher && <ViewSwitcher view={shownView} onView={(next) => {
    setView({ view: next })
    if (next === 'changes') setFilter((now) => ({ text: '', ...inList(now) }))
  }} />
  const beside = (
    <>
      {switcher}
      {/* the contents have a search beside the filters: the two need more room than the filters and the count. These stay in the line at 1280 pixels also where letters are wider */}
      <div ref={setLine} className={`min-w-0 flex-1 empty:hidden ${shownView === 'contents' ? 'basis-80' : 'basis-48'}`} data-list-line="" />
    </>
  )
  return frame(own, beside, (
    <>
      {urgent?.dialog}
      {repo.rest}
      {inFolders && snapshot.status === 'ready' && snapshot.items.length === 0 && !part && (
        <>
          <FeaturesSay org={org} project={project} client={client} />
          {mayCreate && <BegunSays org={org} project={project} />}
        </>
      )}
      {contents.status === 'ready' && <RoomNotice of="features" room={contents.contents.room} org={org} project={project} client={client} onChanged={() => void reloadContents()} />}
      {pairs.notice}
      <SpecList
        orgSlug={org.slug}
        projectKey={project.key}
        snapshot={snapshot}
        now={serverNow()}
        onRetry={() => void store.refresh()}
        filter={filter}
        onFilter={setFilter}
        lineIn={line}
        whenEmpty={<NoRequirements org={org} project={project} client={client} onWrite={mayCreate ? () => onCreating({ folderId: null }) : null} />}
        contents={shownView === 'contents' && (
          <ContentsView
            state={contents}
            actions={contentsActions}
            orgSlug={org.slug}
            projectKey={project.key}
            isEditor={projectAllows(project, 'document.edit')}
            mayCreate={mayCreate}
            now={serverNow()}
            filter={filter}
            onFilter={setFilter}
            view={view}
            onView={setView}
            onRetry={() => void reloadContents()}
            onNewSpec={create}
            onSetUp={part ? undefined : () => setSettingUp(true)}
            agent={specsAgent}
            summary={makeSummary && { make: ({ id, name }) => void makeSummary({ kind: 'folder', id, title: name }), problem: summaryProblem }}
            downloads={part ? null : downloads}
            lineIn={line}
            download={part ? undefined : specIds => <SpecsCombinedDownload orgId={org.orgId} projectId={project.id} projectKey={project.key} specIds={specIds} ready />}
          />
        )}
        download={part ? undefined : (specIds, ready) => <SpecsCombinedDownload orgId={org.orgId} projectId={project.id} projectKey={project.key} specIds={specIds} ready={ready} />}
      />
      {projectAllows(project, 'spec.delete') && !part && <DeletedSpecs client={client} orgId={org.orgId} projectId={project.id} refreshKey={changes} onRestored={refresh} />}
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
      {isMakingFolder && contents.status === 'ready' && <FolderDialog folders={contents.contents.tree.folders} actions={contentsActions} parentId={null} entries={[]} onClose={() => setMakingFolder(false)} onDone={() => { setMakingFolder(false); setView({ view: 'contents' }) }} />}
      {copying && <CopyProjectDialog org={org} project={project} client={client} onClose={() => setCopying(false)} />}
      {creating && <NewSpec org={org} project={project} client={client} folders={folders} folderId={creating.folderId} onClose={() => onCreating(null)} onCreated={spec => store.update(items => [spec, ...items.filter(s => s.id !== spec.id)])} />}
    </>
  ))
}

/** The files of the list stand at its end, and the menu leads there. */
function showDownloads(): void {
  const group = document.querySelector<HTMLElement>('[data-combined-download-group="specs"]')
  group?.scrollIntoView({ block: 'center' })
  group?.querySelector<HTMLElement>('select, button:not(:disabled)')?.focus({ preventScroll: true })
}

/** How many features the project has; null while nobody knows. What cannot be read counts as none. */
function useFeatureCount(client: SpecsClient, orgId: string, projectId: string): number | null {
  const [count, setCount] = useState<number | null>(null)
  useEffect(() => {
    let isHere = true
    client.call('specs.features.tree', { params: { orgId, projectId } }).then((tree) => isHere && setCount(tree.items.length), () => isHere && setCount(0))
    return () => {
      isHere = false
    }
  }, [client, orgId, projectId])
  return count
}

/** What the features of the project are there for. With one page for each (DPH-7) some of them are not built yet, so nothing is said of today. */
const featuresSay = (t: TFunction, count: number, isOnePage: boolean) => (isOnePage ? t('specs.onePage.features', { count }) : t('specs.help.empty.requirements.headingFeatures', { count }))

/** QAL-2: the same over folders that hold documents and no requirement page: "0 specs" alone would hide what was written from the code. */
function FeaturesSay({ org, project, client }: OfProject) {
  const { t } = useTranslation()
  const isOnePage = useSetFlag('specs.full_depth', org.orgId)
  const features = useFeatureCount(client, org.orgId, project.id)
  if (features === null) return <div data-answer-waits="" />
  if (features === 0) return null
  return (
    <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-label-sm" data-features-say={features}>
      <span>{featuresSay(t, features, isOnePage)}.</span>
      <ShellLink href={featuresPath(org.slug, project.key)} className="font-medium text-accent underline-offset-2 hover:underline" data-open-features="">{t('specs.project.rules.open')}</ShellLink>
    </p>
  )
}

/**
 * What a project without a requirement page offers (HLP-3). QAL-2: whoever takes over a system finds what was written from its code under
 * Features: this page would otherwise say to them that there is nothing.
 */
function NoRequirements({ org, project, client, onWrite }: OfProject & { onWrite: (() => void) | null }) {
  const { t } = useTranslation()
  const isOnePage = useSetFlag('specs.full_depth', org.orgId)
  const agentDrafts = useAgentDrafts(org.orgId, project)
  const features = useFeatureCount(client, org.orgId, project.id)
  const withAgent = onWrite !== null && agentDrafts
  // WHL-6: the one start over the whole product, beside the ways to a single page
  const { places } = useProjectPlaces(project)
  const whole = onWrite !== null && projectAllows(project, 'document.edit') ? (places.find((place) => place.id === 'wholeProduct')?.path(org.slug, project) ?? null) : null
  // a product that is built has something to write down first; the ways to a single page speak of one that is to be built
  const wholeWay = useWholeWay(client, { orgId: org.orgId, projectId: project.id }, whole !== null && features === 0, true)
  // "Draft it with me" alone would read as beginning again, while what they wrote and what the agent proposed is there
  const kept = useBegunChange({ project })
  const begun = onWrite === null ? null : kept
  if (features === null || wholeWay === undefined) return <SkeletonRows rows={4} label={t('specs.project.specs.loading')} />
  const wholeAction = whole !== null && features === 0 && { label: t(wholeWay?.way === 'see' ? 'specs.wholeProduct.underWay' : START_TITLE), href: whole, data: { 'data-whole-product': '' } }
  const isBuilt = !begun && features === 0 && wholeWay?.hasCode === true
  // agents write already: "Say what you want to build" would read as if nothing had begun
  const isUnderWay = !begun && features === 0 && wholeWay?.way === 'see'
  return (
    <PlaceEmpty
      place="specs"
      mayMake={onWrite !== null}
      heading={begun ? t('specs.help.empty.requirements.begun.heading') : isUnderWay ? t('specs.wholeProduct.underWayTitle') : isBuilt ? t('specs.wholeProduct.home') : features > 0 ? featuresSay(t, features, isOnePage) : undefined}
      sentence={begun ? (begun.words === null ? t('specs.help.empty.requirements.begun.sentence') : t('specs.help.empty.requirements.begun.words', { words: begun.words })) : isUnderWay ? t('specs.wholeProduct.underWaySays') : isBuilt ? t(START_SAYS) : features > 0 ? (isOnePage ? t('specs.onePage.changesHere') : t('specs.help.empty.requirements.sentenceFeatures')) : withAgent ? undefined : t('specs.help.empty.requirements.sentenceAlone')}
      ways={[
        begun && { label: t('specs.help.empty.requirements.begun.goOn'), href: startChangePath(org.slug, project.key), data: { 'data-begun-change': '' } },
        features > 0 && { label: t('specs.project.rules.open'), href: featuresPath(org.slug, project.key), data: { 'data-open-features': '' } },
        (isBuilt || isUnderWay) && wholeAction,
        withAgent && !begun && { label: t('specs.help.empty.requirements.draft'), href: startChangePath(org.slug, project.key) },
        onWrite && { label: t('specs.help.empty.requirements.write'), onPress: onWrite, data: { 'data-new-spec': '' } },
        !isBuilt && !isUnderWay && wholeAction,
        !whole && withAgent && features === 0 && { label: t('specs.help.empty.requirements.fromCode'), href: startChangePath(org.slug, project.key, { isFromCode: true }) },
      ]}
    />
  )
}

type Contents = ReturnType<typeof useContents>['state']

/** The folders that a new spec may start in. */
function foldersToChoose(contents: Contents) {
  if (contents.status !== 'ready') return null
  return contents.contents.enabled && contents.contents.mayEdit ? folderChoices(contents.contents.tree.folders, contents.items) : []
}

type NewSpecStart = Pick<NewSpecDialogProps, 'folderId' | 'start' | 'onClose'>

/** **New spec**, which opens the spec once it is made. */
function NewSpec({ org, project, client, folders, folderId = null, start, onClose, onCreated }: OfProject & { folders: ReturnType<typeof foldersToChoose>; onCreated?(spec: Spec): void } & NewSpecStart) {
  const leadOn = useWayFromHere()
  return (
    <NewSpecDialog
      orgId={org.orgId}
      projectId={project.id}
      client={client}
      folders={folders}
      folderId={folderId}
      start={start}
      isGuest={project.guest === true}
      onClose={onClose}
      onCreated={(spec) => {
        onCreated?.(spec)
        onClose()
        leadOn(specPath(org.slug, project.key, spec.slug))
      }}
    />
  )
}

/** The same on a page that does not show the specs: it reads their folders itself. */
export function NewSpecInFolders({ org, project, client, onCreated, ...rest }: OfProject & { onCreated?(): void } & NewSpecStart) {
  const { state } = useContents(client, org.orgId, project.id)
  return <NewSpec org={org} project={project} client={client} folders={useMemo(() => foldersToChoose(state), [state])} onCreated={onCreated} {...rest} />
}
