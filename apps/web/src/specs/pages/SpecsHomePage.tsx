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
import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { ClipboardCheck, FolderOpen, Gauge, GitCompare, Library, ListChecks, ListTodo, Plug, Scale, Plus } from 'lucide-react'
import type { SpecArchivedProjectItem, SpecProjectListItem } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { formatDate } from '../../settings/format'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { KeyBadge, RoleBadge, ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SwitchedOffBadge } from '../components/SwitchedOff'
import { sortProjects, useArchivedProjects, useSpecsProjects, type SpecsClient } from '../hooks/useSpecsProject'
import type { ListSnapshot } from '../list-store'
import { clearHomeNotice, peekHomeNotice } from '../home-notice'
import { compareSystemsPath, connectAgentPath, myWorkPath, newProjectPath, orgControlsPath, orgQualityPath, orgTopicsPath, projectPath, skillsLibraryPath, standardsPath } from '../paths'
import { canCreateProject } from '../permissions'
import { PROJECT_NAME_MAX } from '../project-form'
import { ProgrammesBlock } from '../programmes/ProgrammesBlock'
import { SpecsSearchBar } from '../search/SearchBox'
import { SharedWithMe } from '../shares/SharedWithMe'
import { SPECS_CONFLICT_KEYS, specsProblem, type SpecsProblem } from '../specs-errors'

const SHORTCUT = 'inline-flex min-h-10 items-center gap-2 rounded-lg border border-border bg-raised px-2.5 py-1.5 text-start text-label-sm font-medium hover:bg-fill-hover max-sm:min-h-11 sm:px-3'
const SHORTCUT_ICON = 'hidden size-4 shrink-0 text-muted-foreground min-[24rem]:block'

/** SPJ-2's Archived section's state: the row being restored, and a refusal under one row. */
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
    <li className="flex flex-col gap-2 rounded-xl border border-border bg-raised p-4 shadow-lift-1" data-archived-project={item.key}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="min-w-0 text-label-lg font-semibold [overflow-wrap:anywhere]" {...nameProps(item.name, PROJECT_NAME_MAX)} />
            <KeyBadge projectKey={item.key} />
          </div>
          <p className="text-label-sm text-muted-foreground">
            <time dateTime={item.purgeAfter} data-purge-after={item.purgeAfter}>{t('specs.project.archived.deletesOn', { date })}</time>
            {' · '}
            {t('specs.project.home.specsCount', { count: item.specsCount })}
          </p>
        </div>
        <SecondaryButton
          className="min-h-10 self-start sm:self-auto"
          onClick={onRestore}
          disabled={busy}
          aria-disabled={busy}
          aria-label={t('specs.project.archived.restoreOf', { name: item.name })}
          data-restore-project={item.key}
        >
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
    <section aria-labelledby="specs-archived-heading" className="flex flex-col gap-3" data-archived-projects="">
      <div className="flex flex-col gap-1">
        <h2 id="specs-archived-heading" className="text-label-lg font-semibold">{t('specs.project.archived.title')}</h2>
        <p className="text-label-sm text-muted-foreground">{t('specs.project.archived.description')}</p>
      </div>
      <ul className="flex flex-col gap-2" data-archived-list="">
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
  /** RPO-16: whether systems can be compared here. */
  compareOn?: boolean
}

function ProjectRow({ project, orgSlug, now }: { project: SpecProjectListItem; orgSlug: string; now: number }) {
  const { t, i18n } = useTranslation()
  const href = projectPath(orgSlug, project.key)
  const nameId = `project-${project.id}-name`
  const last = relativeTime(project.lastActivityAt, now, i18n.language || 'en')
  return (
    <li className="flex min-w-0 flex-col gap-3 px-4 py-3 [overflow-wrap:anywhere] md:flex-row md:items-center md:justify-between md:gap-6 md:px-5 md:py-4" data-project-row={project.key}>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <ShellLink href={href} id={nameId} className="min-w-0 text-label-lg font-semibold underline-offset-4 hover:text-accent hover:underline" data-project-link="">
            <span {...nameProps(project.name, PROJECT_NAME_MAX)} />
          </ShellLink>
          <KeyBadge projectKey={project.key} />
          {project.switchedOff && <SwitchedOffBadge switchedOff={project.switchedOff} />}
        </div>
        {project.description && <p className="line-clamp-2 text-label-sm text-muted-foreground" {...nameProps(project.description, 200)} />}
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 text-label-sm max-md:border-t max-md:border-border max-md:pt-2 md:w-60 md:shrink-0 md:grid-cols-3">
        <dt className="text-muted-foreground md:sr-only">{t('specs.project.home.columnSpecs')}</dt>
        <dd data-specs-count={project.specsCount}>{t('specs.project.home.specsCount', { count: project.specsCount })}</dd>
        <dt className="text-muted-foreground md:sr-only">{t('specs.project.home.columnRole')}</dt>
        <dd><RoleBadge role={project.myRole} /></dd>
        <dt className="text-muted-foreground md:sr-only">{t('specs.project.home.columnActivity')}</dt>
        <dd className="text-muted-foreground">
          <time dateTime={project.lastActivityAt}>{last ?? ''}</time>
        </dd>
      </dl>
    </li>
  )
}

/** The page without its data hooks (unit tests render it with `react-dom/server`). */
export function SpecsHomeView({ orgSlug, orgName, mayCreate, snapshot, now, onRetry, archived, notice = null, noticeRef, search, programmes, shared, controlsOn = false, compareOn = false }: SpecsHomeViewProps) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const projects = sortProjects(snapshot.items)
  const problem = snapshot.error ? specsProblem(snapshot.error) : null
  const newButton = (
    <PrimaryButton className="min-h-11 gap-2 rounded-[0.625rem] font-semibold transition-[filter] enabled:hover:brightness-95" onClick={() => navigateShell(newProjectPath(orgSlug))} data-new-project="">
      <Plus aria-hidden="true" className="size-4 shrink-0" />
      {t('specs.project.home.newProject')}
    </PrimaryButton>
  )
  return (
    <div className="flex w-full flex-col gap-4 px-4 pt-3 pb-4 font-sans text-foreground sm:gap-7 sm:px-8 sm:pt-6 sm:pb-10" data-specs-home="">
      <div>
        <div className="flex flex-col gap-3 sm:gap-4 lg:flex-row lg:items-start lg:justify-between lg:gap-8">
          <div className="flex min-w-0 flex-col gap-2">
            <h1 ref={heading} tabIndex={-1} className="text-3xl font-semibold tracking-tight outline-none">{t('specs.project.home.title')}</h1>
            <p className="text-label text-muted-foreground [overflow-wrap:anywhere] sm:text-copy">{t('specs.project.home.description', { org: orgName })}</p>
          </div>
          <div className="flex min-w-0 flex-col gap-3 lg:items-end">
            {search}
            <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center lg:justify-end">
              <ShellLink href={myWorkPath(orgSlug)} className={SHORTCUT} data-my-work-link="">
                <ListTodo aria-hidden="true" className={SHORTCUT_ICON} />
                {t('specs.views.myWork.title')}
              </ShellLink>
              <ShellLink href={connectAgentPath(orgSlug)} className={SHORTCUT} data-connect-agent-link="">
                <Plug aria-hidden="true" className={SHORTCUT_ICON} />
                {t('specs.connectAgent.title')}
              </ShellLink>
              <ShellLink href={skillsLibraryPath(orgSlug)} className={SHORTCUT} data-skills-library-link="">
                <Library aria-hidden="true" className={SHORTCUT_ICON} />
                {t('specs.skillsLibrary.title')}
              </ShellLink>
              <ShellLink href={standardsPath(orgSlug)} className={SHORTCUT} data-standards-link="">
                <Scale aria-hidden="true" className={SHORTCUT_ICON} />
                {t('specs.standards.title')}
              </ShellLink>
              <ShellLink href={orgQualityPath(orgSlug)} className={SHORTCUT} data-quality-questions-link="">
                <Gauge aria-hidden="true" className={SHORTCUT_ICON} />
                {t('specs.quality.entries.title')}
              </ShellLink>
              <ShellLink href={orgTopicsPath(orgSlug)} className={SHORTCUT} data-org-topics-link="">
                <ListChecks aria-hidden="true" className={SHORTCUT_ICON} />
                {t('specs.topics.own.title')}
              </ShellLink>
              {controlsOn && (
                <ShellLink href={orgControlsPath(orgSlug)} className={SHORTCUT} data-org-controls-link="">
                  <ClipboardCheck aria-hidden="true" className={SHORTCUT_ICON} />
                  {t('specs.controls.org.title')}
                </ShellLink>
              )}
              {compareOn && (
                <ShellLink href={compareSystemsPath(orgSlug)} className={SHORTCUT} data-compare-systems-link="">
                  <GitCompare aria-hidden="true" className={SHORTCUT_ICON} />
                  {t('specs.compareSystems.title')}
                </ShellLink>
              )}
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
        <section aria-labelledby="specs-projects-heading" className="flex min-w-0 flex-col gap-3">
          <h2 id="specs-projects-heading" className="text-label-lg font-semibold">{t('specs.project.home.listLabel')}</h2>
          <ul className="divide-y divide-border rounded-xl border border-border bg-raised shadow-lift-1" data-projects-list="" data-ready={snapshot.complete ? '' : undefined}>
            {projects.map(project => <ProjectRow key={project.id} project={project} orgSlug={orgSlug} now={now} />)}
          </ul>
        </section>
      )}
      {programmes}
      {shared}
      {archived && <ArchivedProjects {...archived} />}
    </div>
  )
}

export default function SpecsHomePage({ client }: { client?: SpecsClient }) {
  const org = useCurrentOrg()
  return <SpecsHome key={org.orgId} orgId={org.orgId} orgSlug={org.slug} orgName={org.name} mayCreate={canCreateProject(org.role)} client={client} />
}

function SpecsHome({ orgId, orgSlug, orgName, mayCreate, client }: { orgId: string; orgSlug: string; orgName: string; mayCreate: boolean; client?: SpecsClient }) {
  const { t } = useTranslation()
  const { snapshot, store } = useSpecsProjects(orgId, client)
  const controlsOn = useFlag('specs.controls', orgId)
  const compareOn = useFlag('specs.compare_systems', orgId)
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
      now={Date.now()}
      onRetry={() => void store.refresh()}
      archived={{ snapshot: archived.snapshot, restoringId, problem, onRestore: item => void restore(item) }}
      notice={notice}
      noticeRef={noticeRef}
      search={<SpecsSearchBar embedded {...(client ? { client } : {})} />}
      programmes={<ProgrammesBlock orgId={orgId} orgSlug={orgSlug} mayCreate={mayCreate} {...(client ? { client } : {})} />}
      controlsOn={controlsOn}
      compareOn={compareOn}
      shared={<SharedWithMe orgId={orgId} orgSlug={orgSlug} {...(client ? { client } : {})} />}
    />
  )
}
