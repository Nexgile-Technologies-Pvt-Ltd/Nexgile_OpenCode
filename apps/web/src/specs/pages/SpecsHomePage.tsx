/**
 * The Specs home, `/o/:orgSlug/specs` (SPC-16 step 3): the organisation's projects the person can see (only what
 * `GET …/spec-projects` returns for them), one row each with name, key, specs count, their role and last activity,
 * newest activity first. "New project" for people allowed `specs.project.create` (organisation owners, admins and
 * editors); the view-only role is told to ask an admin. The list is read again on window focus and every 30 s, so a
 * project someone added the person to shows without a reload. The header links to My work, Connect a coding agent and
 * the organisation's Skills Library (SAG-03). Below the projects, "Shared with me" (EDT-7): documents of other
 * projects shared with the person. Between them, the programmes of several projects (SGN-4).
 *
 * SPJ-2: under **Archived**, the archived projects the person may restore (a project's owner, an organisation's owners
 * and admins: only what `GET …/archived-spec-projects` returns for them), newest archived first, each with the date it
 * is deleted for good and **Restore**. Restore sends one request (a second press while it runs does nothing), takes the
 * row away and reads the projects again; a project restored elsewhere meanwhile (409 `not_archived`) or past its date
 * (404) leaves the list with a sentence that says so. A project archived from its settings arrives here with a notice.
 *
 * Names and descriptions other people chose are React text, never HTML.
 */
import { serverNow } from '../../server-clock'
import { SPECS_PANEL } from '../components/specs-styles'
import { PageLink } from '../components/PageLink'
import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { Archive, CalendarClock, ChartLine, ChevronRight, ClipboardCheck, Clock, FileText, FolderOpen, Gauge, GitCompare, Library, ListChecks, ListTodo, Plug, RotateCcw, Scale, Plus } from 'lucide-react'
import type { SpecArchivedProjectItem, SpecProjectListItem } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { formatList, formatNumber } from '../../format'
import { formatDate, formatShortDateTime } from '../../settings/format'
import { apart, nameProps } from '../../shell/display'
import { holdsWords } from '../../shell/find-words'
import { useFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { HEADER_ACTION, PAGE_DESCRIPTION, PAGE_TITLE } from '../../pages/page-headings'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { KeyBadge, RoleBadge, ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SwitchedOffBadge } from '../components/SwitchedOff'
import { sortProjects, useArchivedProjects, useSpecsProjects, type SpecsClient } from '../hooks/useSpecsProject'
import { FoundCount, LineSearch, SEARCH_CHARS, useHasSearch } from '../components/ListSearch'
import { useChoicesInAddress } from '../hooks/useInAddress'
import type { ListSnapshot } from '../list-store'
import { clearHomeNotice, peekHomeNotice } from '../home-notice'
import { compareSystemsPath, connectAgentPath, myWorkPath, newProjectPath, orgControlsPath, orgQualityPath, orgResultsPath, orgTopicsPath, projectPath, skillsLibraryPath, standardsPath } from '../paths'
import { canCreateProject } from '../permissions'
import { PROJECT_NAME_MAX } from '../project-form'
import { ProgrammesBlock } from '../programmes/ProgrammesBlock'
import { SpecsSearchBar } from '../search/SearchBox'
import { SharedWithMe } from '../shares/SharedWithMe'
import { SPECS_CONFLICT_KEYS, specsProblem, type SpecsProblem } from '../specs-errors'

/** SPJ-2's Archived section's state: the row being restored, and a refusal under one row. */
/** "4 features and 3 specs": a project that was read from its code has features and no spec, and "0 specs" alone would say that it is empty. */
export function contentWords({ specsCount, featuresCount }: Pick<SpecProjectListItem, 'specsCount' | 'featuresCount'>, t: (key: string, values?: Record<string, unknown>) => string, locale: string): string {
  return formatList([
    ...(featuresCount > 0 ? [t('specs.project.home.featuresCount', { count: featuresCount })] : []),
    ...(specsCount > 0 || featuresCount === 0 ? [t('specs.project.home.specsCount', { count: specsCount })] : []),
  ], { locale })
}

export interface ArchivedProps {
  snapshot: ListSnapshot<SpecArchivedProjectItem>
  restoringId: string | null
  problem: { id: string; problem: SpecsProblem } | null
  onRestore(item: SpecArchivedProjectItem): void
}

function ArchivedRow({ item, restoring, busy, problem, onRestore }: { item: SpecArchivedProjectItem; restoring: boolean; busy: boolean; problem: SpecsProblem | null; onRestore(): void }) {
  const { t, i18n } = useTranslation()
  const date = formatDate(item.purgeAfter, i18n.language || 'en') ?? item.purgeAfter
  return (
    <li className="flex flex-col gap-2 px-4 py-3 sm:px-5" data-archived-project={item.key}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="min-w-0 text-label font-semibold [overflow-wrap:anywhere]" {...nameProps(item.name, PROJECT_NAME_MAX)} />
            <KeyBadge projectKey={item.key} />
          </div>
          <p className="text-label-sm text-muted-foreground">{contentWords(item, t, i18n.language || 'en')}</p>
          {item.staysStored && <p className="text-label-sm text-muted-foreground">{t('specs.project.archived.staysStored')}</p>}
        </div>
        <time className="inline-flex max-w-full items-center gap-2 self-start rounded-lg bg-info-tint px-2.5 py-1.5 text-label-sm font-medium text-info sm:self-center" dateTime={item.purgeAfter} data-purge-after={item.purgeAfter}>
          <CalendarClock aria-hidden="true" className="size-4 shrink-0" />
          {t(item.staysStored ? 'specs.project.archived.restoreUntil' : 'specs.project.archived.deletesOn', { date })}
        </time>
        <SecondaryButton
          className="min-h-10 shrink-0 gap-2 rounded-lg border-accent/30 text-accent enabled:hover:bg-accent-tint"
          onClick={onRestore}
          disabled={busy}
          aria-disabled={busy}
          aria-label={t('specs.project.archived.restoreOf', { name: item.name })}
          data-restore-project={item.key}
        >
          <RotateCcw aria-hidden="true" className="size-4 shrink-0" />
          {restoring ? t('specs.project.archived.restoring') : t('specs.project.archived.restore')}
        </SecondaryButton>
      </div>
      <SpecsProblemNotice problem={problem} />
    </li>
  )
}

/** The Archived section: nothing until the list answered with at least one project. */
export function ArchivedProjects({ snapshot, restoringId, problem, onRestore }: ArchivedProps) {
  const { t } = useTranslation()
  if (snapshot.status !== 'ready' || snapshot.items.length === 0) return null
  return (
    <section aria-labelledby="specs-archived-heading" className={SPECS_PANEL} data-archived-projects="">
      <div className="flex items-start gap-3 p-4 sm:px-5">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-sunken text-secondary">
          <Archive aria-hidden="true" className="size-5" />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex items-center gap-2">
            <h2 id="specs-archived-heading" className="text-label-lg font-semibold">{t('specs.project.archived.title')}</h2>
            {snapshot.complete && !snapshot.truncated && snapshot.error === null && <span className="rounded-full bg-sunken px-2 py-0.5 text-caption text-secondary">{formatNumber(snapshot.items.length)}</span>}
          </div>
          <p className="text-label-sm text-muted-foreground">{t(snapshot.items.every((item) => item.staysStored) ? 'specs.project.archived.descriptionSigned' : 'specs.project.archived.description')}</p>
        </div>
      </div>
      <ul className="divide-y divide-border border-t border-border" data-archived-list="">
        {snapshot.items.map(item => (
          <ArchivedRow
            key={item.id}
            item={item}
            restoring={restoringId === item.id}
            busy={restoringId !== null}
            problem={problem?.id === item.id ? problem.problem : null}
            onRestore={() => onRestore(item)}
          />
        ))}
      </ul>
    </section>
  )
}
export interface SpecsHomeViewProps {
  orgSlug: string
  orgName: string
  mayCreate: boolean
  snapshot: ListSnapshot<SpecProjectListItem>
  now: number
  onRetry(): void
  /** SPJ-2: the Archived section (none: not shown). */
  archived?: ArchivedProps
  /** SPJ-2: what the last archive or restore did, in a polite live region. */
  notice?: string | null
  noticeRef?: Ref<HTMLDivElement>
  search?: ReactNode
  /** SGN-4's programmes, under the projects. */
  programmes?: ReactNode
  /** EDT-7's "Shared with me", under the projects. */
  shared?: ReactNode
  /** SCP-7: the organisation's lists of controls are turned on. */
  controlsOn?: boolean
  /** False where no AI is used: the library of skills and the page for coding agents are for agents only. */
  aiOn?: boolean
  /** RPO-16: whether systems can be compared here. */
  compareOn?: boolean
}

const PROJECT_COLUMNS = 'md:grid-cols-[minmax(0,1fr)_minmax(6rem,12%)_minmax(7rem,14%)_minmax(10rem,18%)_1rem] md:gap-x-4 md:px-5'

function ProjectRow({ project, orgSlug, now }: { project: SpecProjectListItem; orgSlug: string; now: number }) {
  const { t, i18n } = useTranslation()
  const href = projectPath(orgSlug, project.key)
  const nameId = `project-${project.id}-name`
  const last = relativeTime(project.lastActivityAt, now, i18n.language || 'en')
  const activityDate = formatShortDateTime(project.lastActivityAt, i18n.language || 'en')
  return (
    <li className={`group relative grid grid-cols-[minmax(0,1fr)_1rem] items-center gap-3 px-4 py-3 transition-colors hover:bg-accent-tint/30 focus-within:bg-accent-tint/30 ${PROJECT_COLUMNS}`} data-project-row={project.key}>
      <div className="flex min-w-0 items-center gap-3 [overflow-wrap:anywhere]">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-tint text-accent">
          <FolderOpen aria-hidden="true" className="size-5" strokeWidth={1.75} />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <ShellLink href={href} id={nameId} title={activityDate ? `${t('specs.project.home.columnActivity')} · ${activityDate}` : undefined} className="min-w-0 text-label font-semibold after:absolute after:inset-0 group-hover:text-accent focus-visible:text-accent" data-project-link="">
              <span {...nameProps(project.name, PROJECT_NAME_MAX)} />
            </ShellLink>
            <KeyBadge projectKey={project.key} />
            {project.switchedOff && <SwitchedOffBadge switchedOff={project.switchedOff} />}
          </div>
          {project.description && <p className="line-clamp-2 text-label-sm text-muted-foreground" {...nameProps(project.description, 200)} />}
        </div>
      </div>
      <dl className="col-span-2 row-start-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-label-sm md:contents">
        <dt className="sr-only">{t('specs.project.home.columnSpecs')}</dt>
        <dd className="flex items-center gap-1.5" data-specs-count={project.specsCount}>
          <FileText aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          {contentWords(project, t, i18n.language || 'en')}
        </dd>
        <dt className="sr-only">{t('specs.project.home.columnRole')}</dt>
        <dd><RoleBadge role={project.myRole} /></dd>
        <dt className="sr-only">{t('specs.project.home.columnActivity')}</dt>
        <dd className="flex items-center gap-1.5 text-muted-foreground">
          <Clock aria-hidden="true" className="size-4 shrink-0" />
          <time dateTime={project.lastActivityAt}>{last ?? ''}</time>
        </dd>
      </dl>
      <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground group-hover:text-accent rtl:rotate-180" />
    </li>
  )
}

/** So many projects stand on the home, those with the latest activity first; the others come with one press, or with the search. Under them are the pages of the organisation. */
export const PROJECTS_SHOWN = 10
const WHOLE_LIST: { q: string; show: '' | 'all' } = { q: '', show: '' }

/** The projects that hold every word in their name, key or description; without words the first ones of a long list. */
export function projectsOnHome(projects: readonly SpecProjectListItem[], { q, show }: typeof WHOLE_LIST): readonly SpecProjectListItem[] {
  if (q.trim()) return projects.filter(project => holdsWords(q, project.name, project.key, project.description ?? ''))
  // one or two more are no reason for a button
  return show === 'all' || projects.length <= PROJECTS_SHOWN + 2 ? projects : projects.slice(0, PROJECTS_SHOWN)
}

/** The page without its data hooks (unit tests render it with `react-dom/server`). */
export function SpecsHomeView({ orgSlug, orgName, mayCreate, snapshot, now, onRetry, archived, notice = null, noticeRef, search, programmes, shared, controlsOn = false, compareOn = false, aiOn = true }: SpecsHomeViewProps) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const projects = sortProjects(snapshot.items)
  const [look, setLook] = useChoicesInAddress(WHOLE_LIST, { show: ['', 'all'] })
  const looks = look.q.trim() !== ''
  const shown = projectsOnHome(projects, look)
  const hasSearch = useHasSearch(projects.length, look.q)
  const list = useRef<HTMLUListElement>(null)
  const showsRest = useRef(false)

  // "Show all" is gone after the press: the focus goes on to the first project that came
  useEffect(() => {
    if (!showsRest.current) return
    showsRest.current = false
    list.current?.children[PROJECTS_SHOWN]?.querySelector('a')?.focus()
  }, [look.show])
  const problem = snapshot.error ? specsProblem(snapshot.error) : null
  const newButton = (
    <PrimaryButton className={HEADER_ACTION} onClick={() => navigateShell(newProjectPath(orgSlug))} data-new-project="">
      <Plus aria-hidden="true" className="size-4 shrink-0" />
      {t('specs.project.home.newProject')}
    </PrimaryButton>
  )
  return (
    <div className="flex w-full flex-col gap-4 px-4 pt-3 pb-4 font-sans text-foreground sm:gap-7 sm:px-8 sm:pt-6 sm:pb-10" data-specs-home="">
      <div>
        <div className="flex flex-col gap-3 sm:gap-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:gap-6">
            <div className="flex min-w-0 flex-col gap-1 lg:max-w-[50%]">
              <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('specs.project.home.title')}</h1>
              <p className={PAGE_DESCRIPTION}>{t('specs.project.home.description', { org: apart(orgName) })}</p>
            </div>
            <div className="flex min-w-0 flex-col gap-2 min-[30rem]:flex-row min-[30rem]:items-center sm:gap-3 lg:flex-1 lg:justify-end">
              {search && <div className="min-w-0 max-w-md min-[30rem]:flex-1">{search}</div>}
              {mayCreate && projects.length > 0 && newButton}
            </div>
          </div>
        </div>
        <div aria-live="polite" data-home-notice="">
          {notice && (
            <div ref={noticeRef} tabIndex={-1} className="mt-4 outline-none">
              <Notice tone="info">{notice}</Notice>
            </div>
          )}
        </div>
      </div>
      {snapshot.status === 'loading' && <SkeletonRows label={t('specs.project.home.loading')} />}
      {snapshot.status === 'error' && <SpecsProblemNotice problem={problem} onRetry={onRetry} />}
      {snapshot.status === 'ready' && snapshot.error !== null && <SpecsProblemNotice problem={problem} onRetry={onRetry} />}
      {snapshot.status === 'ready' && projects.length === 0 && (
        <section aria-labelledby="specs-empty-heading" className="flex flex-col items-center gap-3 rounded-2xl border border-border bg-raised px-4 py-5 text-center shadow-lift-1 sm:gap-5 sm:px-8 sm:py-12" data-specs-empty="projects">
          <div className="grid size-10 place-items-center rounded-xl border border-accent/15 bg-accent-tint text-accent sm:size-14 sm:rounded-2xl">
            <FolderOpen aria-hidden="true" className="size-6" strokeWidth={1.75} />
          </div>
          <div className="flex max-w-md flex-col gap-2">
            <h2 id="specs-empty-heading" className="text-xl font-semibold tracking-tight sm:text-2xl">{t('specs.project.home.emptyTitle')}</h2>
            <p className="text-label text-muted-foreground sm:text-copy">{mayCreate ? t('specs.project.home.emptyCreate') : t('specs.project.home.emptyAskAdmin')}</p>
          </div>
          {mayCreate && newButton}
        </section>
      )}
      {snapshot.status === 'ready' && projects.length > 0 && (
        <section aria-labelledby="specs-projects-heading" className={`min-w-0 overflow-hidden ${SPECS_PANEL}`}>
          <div className={`grid items-center border-b border-border bg-sunken/60 px-4 py-3 text-label-sm font-medium text-muted-foreground ${PROJECT_COLUMNS}`}>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h2 id="specs-projects-heading" className="text-label-lg font-semibold text-foreground">{t('specs.project.home.listLabel')}</h2>
              {snapshot.complete && !snapshot.truncated && snapshot.error === null && <span className="rounded-full bg-accent-tint px-2 py-0.5 text-caption text-accent">{formatNumber(projects.length)}</span>}
              {hasSearch && (
                <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:ms-2 sm:w-auto">
                  <LineSearch id="specs-projects-find" label={t('specs.menu.switcher.find')} placeholder={t('specs.menu.switcher.find')} value={look.q} maxLength={SEARCH_CHARS} autoComplete="off" onChange={event => setLook(now => ({ ...now, q: event.target.value }))} data-projects-find="" />
                  <FoundCount found={looks ? shown.length : null} />
                </div>
              )}
            </div>
            <span aria-hidden="true" className="hidden md:block">{t('specs.project.home.columnSpecs')}</span>
            <span aria-hidden="true" className="hidden md:block">{t('specs.project.home.columnRole')}</span>
            <span aria-hidden="true" className="hidden md:block">{t('specs.project.home.columnActivity')}</span>
          </div>
          {shown.length === 0 && <p className="px-4 py-4 text-label-sm text-muted-foreground sm:px-5" data-projects-none="">{t('specs.search.inList.none')}</p>}
          <ul ref={list} className="divide-y divide-border" data-projects-list="" data-ready={snapshot.complete ? '' : undefined}>
            {shown.map(project => <ProjectRow key={project.id} project={project} orgSlug={orgSlug} now={now} />)}
          </ul>
          {!looks && shown.length < projects.length && (
            <div className="border-t border-border px-4 py-3 sm:px-5">
              <SecondaryButton
                onClick={() => {
                  showsRest.current = true
                  setLook(now => ({ ...now, show: 'all' }))
                }}
                data-projects-all=""
              >
                {snapshot.complete && !snapshot.truncated ? t('specs.project.home.showAll', { count: projects.length, n: formatNumber(projects.length) }) : t('specs.suggestions.panel.showAll')}
              </SecondaryButton>
            </div>
          )}
        </section>
      )}
      <nav aria-label={t('specs.project.home.title')} className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3 xl:auto-cols-fr xl:grid-flow-col xl:grid-cols-none xl:grid-rows-2">
        <PageLink href={myWorkPath(orgSlug)} icon={ListTodo} color="accent" label={t('specs.views.myWork.title')} description={t('specs.project.home.pages.myWork')} data-my-work-link="" />
        <PageLink href={orgResultsPath(orgSlug)} icon={ChartLine} color="info" label={t('specs.results.title')} description={t('specs.project.home.pages.results')} data-org-results-link="" />
        {aiOn && <PageLink href={connectAgentPath(orgSlug)} icon={Plug} color="neutral" label={t('specs.connectAgent.title')} description={t('specs.project.home.pages.connect')} data-connect-agent-link="" />}
        {aiOn && <PageLink href={skillsLibraryPath(orgSlug)} icon={Library} color="success" label={t('specs.skillsLibrary.title')} description={t('specs.project.home.pages.skills')} data-skills-library-link="" />}
        <PageLink href={standardsPath(orgSlug)} icon={Scale} color="info" label={t('specs.standards.title')} description={t('specs.project.home.pages.standards')} data-standards-link="" />
        <PageLink href={orgQualityPath(orgSlug)} icon={Gauge} color="success" label={t('specs.quality.entries.title')} description={t('specs.project.home.pages.quality')} data-quality-questions-link="" />
        <PageLink href={orgTopicsPath(orgSlug)} icon={ListChecks} color="accent" label={t('specs.topics.own.title')} description={t('specs.project.home.pages.topics')} data-org-topics-link="" />
        {controlsOn && <PageLink href={orgControlsPath(orgSlug)} icon={ClipboardCheck} color="info" label={t('specs.controls.org.title')} description={t('specs.project.home.pages.controls')} data-org-controls-link="" />}
        {compareOn && <PageLink href={compareSystemsPath(orgSlug)} icon={GitCompare} color="neutral" label={t('specs.compareSystems.title')} description={t('specs.project.home.pages.compare')} data-compare-systems-link="" />}
      </nav>
      {programmes}
      {shared}
      {archived && <ArchivedProjects {...archived} />}
    </div>
  )
}

export default function SpecsHomePage({ client }: { client?: SpecsClient }) {
  const org = useCurrentOrg()
  return <SpecsHome key={org.orgId} orgId={org.orgId} orgSlug={org.slug} orgName={org.name} mayCreate={canCreateProject(org)} client={client} />
}

function SpecsHome({ orgId, orgSlug, orgName, mayCreate, client }: { orgId: string; orgSlug: string; orgName: string; mayCreate: boolean; client?: SpecsClient }) {
  const { t } = useTranslation()
  const { snapshot, store } = useSpecsProjects(orgId, client)
  const controlsOn = useFlag('specs.controls', orgId)
  const compareOn = useFlag('specs.compare_systems', orgId)
  const aiOn = useFlag('cloud.ai', orgId)
  const archived = useArchivedProjects(orgId, client)
  const [notice, setNotice] = useState<string | null>(() => peekHomeNotice(orgId))
  const [restoringId, setRestoringId] = useState<string | null>(null)
  const [problem, setProblem] = useState<{ id: string; problem: SpecsProblem } | null>(null)
  const running = useRef(false)
  const noticeRef = useRef<HTMLDivElement>(null)
  const focusNotice = useRef(false)

  // The notice of an archive is shown once
  useEffect(() => {
    clearHomeNotice(orgId)
  }, [orgId])

  // After a restore the row is gone: the focus goes to the sentence that says what happened
  useEffect(() => {
    if (focusNotice.current && notice) {
      focusNotice.current = false
      noticeRef.current?.focus()
    }
  }, [notice])

  async function restore(item: SpecArchivedProjectItem) {
    if (running.current) return
    running.current = true
    setRestoringId(item.id)
    setProblem(null)
    setNotice(null)
    const leave = (message: string) => {
      archived.store.update(items => items.filter(i => i.id !== item.id))
      focusNotice.current = true
      setNotice(message)
    }
    try {
      await (client ?? platform).call('specs.projects.restore', { params: { orgId, projectId: item.id } })
      leave(t('specs.project.archived.restored', { name: item.name }))
      void store.refresh()
    } catch (error) {
      const found = specsProblem(error)
      if (found.key === SPECS_CONFLICT_KEYS.not_archived) {
        // restored meanwhile (another tab, someone else): it is a live project again
        leave(t(found.key))
        void store.refresh()
      } else if (found.gone) {
        leave(t('specs.project.archived.gone', { name: item.name }))
      } else {
        setProblem({ id: item.id, problem: found })
        if (found.notAllowed) void archived.store.refresh()
      }
    } finally {
      running.current = false
      setRestoringId(null)
    }
  }

  return (
    <SpecsHomeView
      orgSlug={orgSlug}
      orgName={orgName}
      mayCreate={mayCreate}
      snapshot={snapshot}
      now={serverNow()}
      onRetry={() => void store.refresh()}
      archived={{ snapshot: archived.snapshot, restoringId, problem, onRestore: item => void restore(item) }}
      notice={notice}
      noticeRef={noticeRef}
      search={<SpecsSearchBar embedded {...(client ? { client } : {})} />}
      programmes={<ProgrammesBlock orgId={orgId} orgSlug={orgSlug} mayCreate={mayCreate} {...(client ? { client } : {})} />}
      controlsOn={controlsOn}
      aiOn={aiOn}
      compareOn={compareOn}
      shared={<SharedWithMe orgId={orgId} orgSlug={orgSlug} {...(client ? { client } : {})} />}
    />
  )
}
