/**
 * A project's settings, `/o/:orgSlug/specs/:projectKey/settings/<tab>` (SPC-16 steps 5, 6 and 6a):
 *
 * - General (`project.manage`): name, key, description and visibility; Save sends only what changed. A new key
 *   changes the project's addresses (the page moves to it); SPC-01 refuses it with 409 `key_locked` once the project
 *   has work items, and with `key_taken` when another project uses it. SPJ-2: **Archive project** with
 *   `project.delete` (the project's owners, the organisation's owners and admins), after a confirmation that names the
 *   project and the date it will be deleted; the Specs home then lists it under Archived, with Restore until then.
 * - Members (everyone who can see the project; role controls with `members.manage`): `MembersTable.tsx`.
 * - Access to parts (`members.manage`, while `specs.areas` is on; not for a programme or in a personal space): SGN-7's
 *   `areas/AreasSettings.tsx`.
 * - Repositories (`repositories.manage`): `RepositoryPicker.tsx`.
 * - Pull requests (`project.manage` for the switches, `repositories.manage` for Re-scan): SPC-12's
 *   `prs/PullRequestSettings.tsx`.
 * - Drift checks (everyone who can see the project; the settings and Retry with `project.manage`): SAG-06's
 *   `drift/DriftSettings.tsx`.
 * - Feedback form (Editors and above, who triage feedback): SAG-05's `feedback/FeedbackFormSettings.tsx`.
 * - Templates (everyone who can see the project; editing with `project.manage`, and the organisation's templates for
 *   organisation owners and admins): DOC-5's `templates/TemplatesSettings.tsx`.
 * - Terms (everyone who can see the project; editing with `document.edit`, and the organisation's list for organisation
 *   owners and admins): DSI-4's `terms/TermsSettings.tsx`.
 * - Variants (everyone who can see the project; editing with `document.edit`; while `specs.variants` is on): SCP-10's
 *   `variants/VariantsSettings.tsx`.
 * - Approvals (everyone who can see the project; choosing with `project.manage`, and the organisation's approval
 *   templates for organisation owners and admins): SGN-1's `approvals/ApprovalsSettings.tsx`.
 * - Statuses (everyone who can see the project; editing with `project.manage`): WI-4's `items/StatusesSettings.tsx`.
 * - Design categories (`project.manage`): DOC-3's `design-docs/DesignCategoriesSettings.tsx`.
 * - Test accounts (`project.manage`, while Tests are on: `specs.tests`): #793's `tests/TestAccountsSettings.tsx`.
 * - Security contacts (everyone who can see the project; changing them for the project's Owners): IMP-10's
 *   `security/SecurityContactsSettings.tsx`.
 * - Standards (everyone who can see the project): which kinds of project it is and its exceptions from the company's
 *   standards, DSI-2's `standards/ProjectStandardsSettings.tsx`.
 * - Urgent fixes (everyone who can see the project; editing with `project.manage`; while `specs.urgent_fixes` is on):
 *   IMP-5's `urgent/UrgentFixSettings.tsx`.
 * - Requests (everyone who can see the project; editing with `project.manage`; while `specs.project_requests` is on):
 *   SGN-5's `requests/RequestSettings.tsx`.
 * - Programmes (`project.manage`, for a project that is not a programme; while `specs.programmes` is on): SGN-4's
 *   `programmes/ProgrammesSettings.tsx`.
 * - Tickets (everyone who can see the project; changing them for the organisation's Owners and Admins; while
 *   `specs.trackers` is on): JSY-1.1's `trackers/TrackersSettings.tsx`.
 * - Figma (everyone who can see the project; choosing files for the organisation's Owners and Admins; while
 *   `specs.figma_frames` is on): DSI-5's `figma/FigmaSettings.tsx`.
 * - Publishing (everyone who can see the project; editing with `project.manage`; while `specs.publishing` is on): SRC-17's
 *   `publishing/PublishingSettings.tsx`.
 *
 * The tabs are listed in groups (`settings-groups.ts`). `/settings` alone opens the first tab the person may see. The address
 * of a tab that a member's role does not open says who opens it (`ClosedToRole.tsx`); for a guest, and for a tab this project has
 * for nobody, it is WEB-01's not-found page. A refusal (403) reads the project again, so the tabs follow the person's current rights.
 */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { FlagKey, SpecProjectDetail } from '@nexgile/platform-client'
import { Archive, BadgeCheck, BookA, BookUp, Building2, Copy, FileText, FlaskConical, FolderGit2, FolderTree, Forward, Frame, GitPullRequest, History, House, Link, ListChecks, Lock, MessageSquareText, Network, Palette, Scale, ScanLine, Settings2, Share2, ShieldAlert, Siren, Split, Ticket, UsersRound, type LucideIcon } from 'lucide-react'
import { toast } from '@/lib/host-toast'
import { DangerButton, Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { KeptInCode } from '../../settings/kept-in-code/KeptInCode'
import { apart } from '../../shell/display'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import NotFoundPage from '../../shell/NotFoundPage'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { writtenMeanwhile } from '../../shell/opened'
import { platform } from '../../shell/platform'
import { navigateShell, wayFromHere } from '../../shell/router'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { MembersSettings } from '../components/MembersTable'
import { PageBar } from '../components/PageBar'
import { ROLE_KEYS, ShellLink, SpecsProblemNotice } from '../components/parts'
import { BothChanged, CHANGED_MEANWHILE } from '../components/SavedMeanwhile'
import { ProjectFrame } from '../components/ProjectFrame'
import { ProjectKeyInput } from '../components/ProjectKeyInput'
import { PROJECT_SETTINGS_SECTION, ProjectSettingsHeading } from '../components/ProjectSettingsParts'
import { SPECS_FIELD, SPECS_PANEL } from '../components/SpecsScreen'
import { AreasSettings } from '../areas/AreasSettings'
import { AREAS_FLAG } from '../areas/model'
import { ApprovalsSettings } from '../approvals/ApprovalsSettings'
import { ClosedToRole } from '../components/ClosedToRole'
import { ConnectedRepositories } from '../components/ConnectedRepositories'
import { CopyProjectDialog } from '../components/CopyProjectDialog'
import { RepositoriesSettings } from '../components/RepositoryPicker'
import { DriftSettings } from '../drift/DriftSettings'
import { NewCodeNotices } from '../drift/NewCodeNotices'
import { GuestsSettings } from '../guests/GuestsSettings'
import { DesignCategoriesSettings } from '../design-docs/DesignCategoriesSettings'
import { useLiveForm } from '../edit-version'
import { searchOfPlace } from '../feedback/connect/model'
import { FeedbackFormSettings } from '../feedback/FeedbackFormSettings'
import { FigmaSettings } from '../figma/FigmaSettings'
import { PullRequestSettings } from '../prs/PullRequestSettings'
import { PublishingSettings } from '../publishing/PublishingSettings'
import { TemplatesSettings } from '../templates/TemplatesSettings'
import { StatusesSettings } from '../items/StatusesSettings'
import { TermsSettings } from '../terms/TermsSettings'
import { TestAccountsSettings } from '../tests/TestAccountsSettings'
import { SecurityContactsSettings } from '../security/SecurityContactsSettings'
import { ProjectStandardsSettings } from '../standards/ProjectStandardsSettings'
import { PROGRAMMES_FLAG } from '../programmes/model'
import { ProgrammesSettings } from '../programmes/ProgrammesSettings'
import { RequestSettings } from '../requests/RequestSettings'
import { TrackersSettings } from '../trackers/TrackersSettings'
import { UrgentFixSettings } from '../urgent/UrgentFixSettings'
import { VARIANTS_FLAG } from '../variants/flag'
import { VariantsSettings } from '../variants/VariantsSettings'
import { useFlag } from '../../shell/flags'
import { ArchiveProjectDialog } from '../components/ArchiveProjectDialog'
import { copyText } from '../components/copy-text'
import { useSearchAndAgent } from '../components/useSearchAndAgent'
import { projectsStore, type SpecsClient } from '../hooks/useSpecsProject'
import { useUnsavedSettings } from '../hooks/useUnsaved'
import { ownLettersWords } from '../key-suggest'
import { feedbackConnectPath, projectHistoryPath, projectPath, projectSettingsPath, type SettingsTab } from '../paths'
import { canCreateProject, projectAllows, seesLess, settingsOpenedBy, visibleSettingsTabs } from '../permissions'
import { checkProject, projectChanges, projectValues, PROJECT_DESCRIPTION_MAX, PROJECT_NAME_MAX, type GeneralValues, type ProjectFault } from '../project-form'
import { useProjectPeople } from '../project-people'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { ProjectLoading, WithProject, type ProjectControls } from './WithProject'
import { VisibilityField } from './NewProjectPage'
import { groupsOf, SETTINGS_TAB_KEYS } from './settings-groups'

/** The tabs that hold settings of the whole organisation too, which may be kept in code (CLI-10), as the settings API names their pages. */
const KEPT_PAGES: Partial<Record<SettingsTab, string>> = { templates: 'templates', terms: 'terms', approvals: 'project' }

const SETTINGS_TAB_ICONS: Record<SettingsTab, LucideIcon> = {
  general: Settings2,
  members: UsersRound,
  parts: FolderTree,
  guests: Share2,
  repositories: FolderGit2,
  'pull-requests': GitPullRequest,
  'drift-checks': ScanLine,
  'feedback-form': MessageSquareText,
  templates: FileText,
  terms: BookA,
  variants: Split,
  approvals: BadgeCheck,
  statuses: ListChecks,
  'design-categories': Palette,
  'test-accounts': FlaskConical,
  'security-contacts': ShieldAlert,
  standards: Scale,
  'urgent-fixes': Siren,
  requests: Forward,
  programmes: Network,
  tickets: Ticket,
  figma: Frame,
  publishing: BookUp,
}

export default function ProjectSettingsPage({ projectKey, tab, client = platform }: { projectKey: string; tab: SettingsTab | null; client?: SpecsClient }) {
  return (
    <WithProject
      projectKey={projectKey}
      client={client}
      render={(org, project, controls) => <ProjectSettings key={`${org.orgId}:${project.id}`} org={org} project={project} tab={tab} client={client} controls={controls} />}
    />
  )
}

function ProjectSettings({ org, project, tab, client, controls }: { org: CurrentOrg; project: SpecProjectDetail; tab: SettingsTab | null; client: SpecsClient; controls: ProjectControls }) {
  const { t } = useTranslation()
  const navList = useRef<HTMLDivElement>(null)
  // #793: the test accounts are part of Tests, so their tab goes with the `specs.tests` switch
  const testsOn = useFlag('specs.tests', org.orgId)
  const urgentOn = useFlag('specs.urgent_fixes', org.orgId)
  const requestsOn = useFlag('specs.project_requests', org.orgId)
  const ticketsOn = useFlag('specs.trackers', org.orgId)
  const programmesOn = useFlag(PROGRAMMES_FLAG, org.orgId)
  const figmaOn = useFlag('specs.figma_frames', org.orgId)
  const publishingOn = useFlag('specs.publishing', org.orgId)
  const areasOn = useFlag(AREAS_FLAG, org.orgId)
  const variantsOn = useFlag(VARIANTS_FLAG, org.orgId)
  const usesAi = useFlag('cloud.ai', org.orgId)
  // SGN-2.2: with the switch off nobody is invited, but who is there can still be seen and ended
  const allowed = visibleSettingsTabs(project).filter(item => (item !== 'guests' && item !== 'parts') || !org.personal)
  const off: Partial<Record<SettingsTab, FlagKey>> = {
    ...(!areasOn && { parts: AREAS_FLAG }),
    ...(!variantsOn && { variants: VARIANTS_FLAG }),
    ...(!testsOn && { 'test-accounts': 'specs.tests' }),
    // the agent that tests signs in with these
    ...(!usesAi && { 'test-accounts': 'cloud.ai' }),
    ...(!urgentOn && { 'urgent-fixes': 'specs.urgent_fixes' }),
    ...(!requestsOn && { requests: 'specs.project_requests' }),
    ...(!ticketsOn && { tickets: 'specs.trackers' }),
    ...(!programmesOn && { programmes: PROGRAMMES_FLAG }),
    ...(!figmaOn && { figma: 'specs.figma_frames' }),
    ...(!publishingOn && { publishing: 'specs.publishing' }),
  }
  const tabs = allowed.filter(item => !off[item])
  const groups = groupsOf(tabs)
  const id = useId()
  const first = tabs[0] ?? null

  // `/settings` alone: the first tab the person may see, without a history entry
  useEffect(() => {
    if (tab === null && first) navigateShell(projectSettingsPath(org.slug, project.key, first), { replace: true })
  }, [first, org.slug, project.key, tab])

  // BTN-3: the form is one of the ways of the page Connect, and the tab with its old links leads there
  const isAtConnect = tab === 'feedback-form' && allowed.includes(tab)
  useEffect(() => {
    if (isAtConnect) navigateShell(feedbackConnectPath(org.slug, project.key, searchOfPlace({ sender: null, open: 'form' })), { replace: true })
  }, [isAtConnect, org.slug, project.key])

  useEffect(() => {
    const list = navList.current
    const current = list?.querySelector('[aria-current="page"]')
    if (!list || !current) return
    // the list can go on below the window until the page is scrolled: the open tab comes to the middle when it is not in sight
    const viewport = list.getBoundingClientRect()
    const link = current.getBoundingClientRect()
    const bottom = Math.min(viewport.bottom, window.innerHeight)
    if (link.top < viewport.top || link.bottom > bottom) list.scrollBy({ top: (link.top + link.bottom - viewport.top - bottom) / 2 })
  }, [tab, testsOn, urgentOn, requestsOn, ticketsOn, programmesOn, figmaOn, publishingOn, areasOn, variantsOn])

  if (tab === null) return first ? <ProjectLoading orgSlug={org.slug} projectKey={project.key} /> : <NotFoundPage />
  const opened = allowed.includes(tab) ? tab : null
  const keptPage = opened && KEPT_PAGES[opened]
  const openedBy = opened || org.personal ? null : settingsOpenedBy(project, tab)
  if (!opened && !openedBy) return <NotFoundPage />
  if (isAtConnect) return <ProjectLoading orgSlug={org.slug} projectKey={project.key} />
  // the address of a part that is switched off for now: it is there, and nobody has to ask for access
  if (off[tab]) return <FeatureDisabledPage flag={off[tab]} />

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="settings" bar={<SettingsBar org={org} project={project} client={client} controls={controls} />}>
      {/* Beside the settings only where both have room: with large letters the menu alone would fill the page */}
      <div className="@container min-w-0">
        <div className="flex min-w-0 flex-col gap-3 md:@[30rem]:flex-row md:@[30rem]:items-start md:@[30rem]:gap-6" data-project-settings={tab}>
          <nav aria-label={t('specs.project.settings.label')} className="sticky top-0 z-10 flex min-w-0 flex-col rounded-md bg-background md:@[30rem]:top-4 md:@[30rem]:max-h-[calc(100dvh-6rem)] md:@[30rem]:w-52 md:@[30rem]:shrink-0 md:@[30rem]:rounded-xl md:@[30rem]:border md:@[30rem]:border-border md:@[30rem]:bg-raised md:@[30rem]:shadow-lift-1 lg:@[30rem]:w-56">
            {/* the bar right above says it */}
            <label className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-label-sm font-medium md:@[30rem]:hidden">
              <span className="sr-only">{t('specs.project.settings.label')}</span>
              <select
                className="min-h-11 w-full rounded-md border border-[color:var(--border-control)] bg-background px-3 text-label-sm"
                value={tab}
                onChange={event => {
                  const next = tabs.find(item => item === event.target.value)
                  if (next) navigateShell(projectSettingsPath(org.slug, project.key, next), { byLink: true })
                }}
                data-settings-section=""
              >
                {!opened && <option value={tab}>{t(SETTINGS_TAB_KEYS[tab])}</option>}
                {groups.map(group => (
                  <optgroup key={group.id} label={t(group.titleKey)}>
                    {group.tabs.map(item => <option key={item} value={item}>{t(SETTINGS_TAB_KEYS[item])}</option>)}
                  </optgroup>
                ))}
              </select>
            </label>
            <div ref={navList} data-keeps-place="settings" data-specs-segments="spacious" className="hidden min-h-0 overflow-x-hidden overflow-y-auto [scrollbar-width:thin] md:@[30rem]:block md:@[30rem]:rounded-t-none">
              {groups.map(group => (
                <div key={group.id} className="not-first:mt-3" data-settings-group={group.id}>
                  <p id={`${id}-${group.id}`} className="px-3 pt-1 pb-1.5 text-label-sm text-foreground/70">{t(group.titleKey)}</p>
                  <ul aria-labelledby={`${id}-${group.id}`} className="flex w-full flex-col gap-0.5">
                    {group.tabs.map(item => {
                      const Icon = SETTINGS_TAB_ICONS[item]
                      const active = item === tab
                      return (
                        <li key={item}>
                          <ShellLink
                            href={projectSettingsPath(org.slug, project.key, item)}
                            aria-current={active ? 'page' : undefined}
                            data-settings-tab={item}
                            className={`flex min-h-9 items-center gap-2.5 border-s-2 px-2.5 py-1.5 text-label-sm whitespace-nowrap no-underline focus-visible:ring-inset md:whitespace-normal ${active ? 'border-accent bg-accent-tint font-semibold text-accent' : 'border-transparent font-medium text-muted-foreground hover:bg-fill-hover hover:text-foreground'}`}
                          >
                            <Icon aria-hidden="true" className="size-4 shrink-0" />
                            <span className="min-w-0 wrap-anywhere">{t(SETTINGS_TAB_KEYS[item])}</span>
                          </ShellLink>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              ))}
            </div>
          </nav>
          <div className={`${SPECS_PANEL} @container min-w-0 flex-1 p-4 sm:p-5`}>
            {keptPage && <div className="mb-4 empty:hidden"><KeptInCode page={keptPage} /></div>}
            {openedBy && (
              <section className="flex min-w-0 flex-col gap-2">
                <h2 className="text-title">{t(SETTINGS_TAB_KEYS[tab])}</h2>
                <ClosedToRole org={org} project={project} client={client} opens={openedBy} />
              </section>
            )}
            {opened === 'general' && <GeneralSettings org={org} project={project} client={client} controls={controls} />}
            {opened === 'members' && <MembersSettings org={org} project={project} client={client} onProjectChanged={() => void controls.reload()} />}
            {opened === 'parts' && <AreasSettings org={org} project={project} client={client} onNotAllowed={() => void controls.reload()} />}
            {opened === 'guests' && <GuestsSettings org={org} project={project} client={client} />}
            {opened === 'repositories' && (projectAllows(project, 'repositories.manage') ? <RepositoriesSettings org={org} project={project} client={client} /> : <ConnectedRepositories org={org} project={project} client={client} />)}
            {opened === 'pull-requests' && <PullRequestSettings org={org} project={project} client={client} onNotAllowed={() => void controls.reload()} />}
            {/* an agent checks for differences; what new code no document names is found without one */}
            {opened === 'drift-checks' && (usesAi ? <DriftSettings org={org} project={project} client={client} onNotAllowed={() => void controls.reload()} /> : <NewCodeNotices org={org} project={project} client={client} onNotAllowed={() => void controls.reload()} />)}
            {opened === 'feedback-form' && <FeedbackFormSettings org={org} project={project} client={client} onNotAllowed={() => void controls.reload()} />}
            {opened === 'templates' && <TemplatesSettings org={org} project={project} client={client} onNotAllowed={() => void controls.reload()} />}
            {opened === 'terms' && <TermsSettings org={org} project={project} client={client} onNotAllowed={() => void controls.reload()} />}
            {opened === 'variants' && <VariantsSettings org={org} project={project} client={client} onNotAllowed={() => void controls.reload()} />}
            {opened === 'approvals' && <ApprovalsSettings org={org} project={project} client={client} onNotAllowed={() => void controls.reload()} />}
            {opened === 'statuses' && <StatusesSettings org={org} project={project} client={client} onNotAllowed={() => void controls.reload()} />}
            {opened === 'design-categories' && <DesignCategoriesSettings org={org} project={project} client={client} onNotAllowed={() => void controls.reload()} />}
            {opened === 'test-accounts' && <TestAccountsSettings org={org} project={project} client={client} onNotAllowed={() => void controls.reload()} />}
            {opened === 'standards' && <ProjectStandardsSettings org={org} project={project} client={client} onNotAllowed={() => void controls.reload()} />}
            {opened === 'security-contacts' && <SecurityContactsSettings org={org} project={project} client={client} onChanged={() => void controls.reload()} />}
            {opened === 'requests' && <RequestSettings org={org} project={project} client={client} onNotAllowed={() => void controls.reload()} />}
            {opened === 'programmes' && <ProgrammesSettings org={org} project={project} client={client} onNotAllowed={() => void controls.reload()} />}
            {opened === 'tickets' && <TrackersSettings org={org} project={project} client={client} onNotAllowed={() => void controls.reload()} />}
            {opened === 'figma' && <FigmaSettings org={org} project={project} client={client} onNotAllowed={() => void controls.reload()} />}
            {opened === 'publishing' && <PublishingSettings org={org} project={project} client={client} onNotAllowed={() => void controls.reload()} />}
            {opened === 'urgent-fixes' && <UrgentFixSettings org={org} project={project} client={client} onNotAllowed={() => void controls.reload()} />}
          </div>
        </div>
      </div>
    </ProjectFrame>
  )
}

function GeneralSettings({ org, project, client, controls }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; controls: ProjectControls }) {
  const { t } = useTranslation()
  const id = useId()
  // what somebody else saves while this page is open comes into the fields that this person left: saving never takes it back
  const { values, setValues, set, theirs } = useLiveForm(project, projectValues)
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [saved, setSaved] = useState(false)
  const running = useRef(false)
  const nameRef = useRef<HTMLInputElement>(null)
  const keyRef = useRef<HTMLInputElement>(null)
  const descriptionRef = useRef<HTMLTextAreaElement>(null)

  const changes = projectChanges(project, values)
  const dirty = Object.keys(changes).length > 0
  useUnsavedSettings(dirty && !busy)
  const faults: ProjectFault[] = touched ? checkProject(values, { kept: project.key }) : []
  const faultOf = (field: ProjectFault['field']) => faults.find(f => f.field === field)
  const fieldError = (field: ProjectFault['field']) => {
    const fault = faultOf(field)
    if (fault) return t(fault.key, fault.values)
    return problem?.field === field ? t(problem.key, problem.values) : null
  }
  const nameError = fieldError('name')
  const keyError = fieldError('key')
  const descriptionError = fieldError('description')
  const formProblem = problem && !problem.field ? problem : null

  function change(next: Partial<GeneralValues>) {
    set(next)
    setSaved(false)
    if (problem?.field && Object.hasOwn(next, problem.field)) setProblem(null)
  }

  async function save(event?: FormEvent) {
    const leadOn = wayFromHere()
    event?.preventDefault()
    if (running.current || !dirty) return
    setTouched(true)
    const found = checkProject(values, { kept: project.key })
    if (found.length > 0) {
      const field = found[0]!.field
      ;(field === 'name' ? nameRef : field === 'key' ? keyRef : descriptionRef).current?.focus()
      return
    }
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      const { name, description, key } = project
      const updated = await client.call('specs.projects.update', { params: { orgId: org.orgId, projectId: project.id }, body: { ...changes, was: { name, description, key } } })
      projectsStore(org.orgId, client).update(items => items.map(item => item.id === updated.id
        ? { ...item, name: updated.name, key: updated.key, description: updated.description, visibility: updated.visibility, updatedAt: updated.updatedAt }
        : item))
      setValues(projectValues(updated))
      setTouched(false)
      setSaved(true)
      if (updated.key !== project.key) leadOn(projectSettingsPath(org.slug, updated.key, 'general'), { replace: true })
      else controls.replace(updated)
    } catch (error) {
      const isWritten = writtenMeanwhile(error) !== null
      const found: SpecsProblem = isWritten ? CHANGED_MEANWHILE : specsProblem(error)
      setProblem(found)
      // what somebody else wrote comes into the page, and the form says it (`theirs`)
      if (found.notAllowed || isWritten) void controls.reload()
      if (found.field === 'key') keyRef.current?.focus()
      else if (found.field === 'name') nameRef.current?.focus()
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-6" data-general-settings="">
      <ProjectSettingsHeading title={t('specs.project.settings.generalTitle')} description={t('specs.project.settings.generalDescription')} />
      <form noValidate onSubmit={event => void save(event)} className="grid min-w-0 gap-5 @2xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]" aria-busy={busy}>
        <TextField
          ref={nameRef}
          id={`${id}-name`}
          name="name"
          label={t('specs.project.form.name')}
          autoComplete="off"
          maxLength={PROJECT_NAME_MAX + 20}
          value={values.name}
          // the answer takes the place of what stands in the fields: what is added meanwhile would go with it
          readOnly={busy}
          error={nameError}
          className="min-h-11 min-w-0 rounded-lg [&:not([aria-invalid=true])]:border-[color:var(--border-control)]"
          onChange={event => change({ name: event.target.value })}
        />
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-key`} className="text-label-sm font-medium">{t('specs.project.form.key')}</label>
          <ProjectKeyInput
            ref={keyRef}
            id={`${id}-key`}
            value={values.key}
            readOnly={busy}
            aria-invalid={keyError ? true : undefined}
            aria-describedby={[`${id}-key-hint`, keyError ? `${id}-key-error` : null].filter(Boolean).join(' ')}
            onKey={key => change({ key })}
            className={`${SPECS_FIELD} font-mono uppercase ${keyError ? 'border-destructive' : ''}`}
          />
          <p id={`${id}-key-hint`} className="text-label-sm text-foreground/70">
            {t('specs.project.settings.keyHint')}
            {ownLettersWords(project.key) && <span className="mt-1 block" data-key-of-the-app="">{t('specs.project.settings.keyReserved', { key: project.key })}</span>}
          </p>
          {keyError && <p id={`${id}-key-error`} className="text-label-sm text-destructive">{keyError}</p>}
        </div>
        <div className="col-span-full flex flex-col gap-1.5">
          <label htmlFor={`${id}-description`} className="text-label-sm font-medium">{t('specs.project.form.description')}</label>
          <textarea
            ref={descriptionRef}
            id={`${id}-description`}
            name="description"
            rows={4}
            maxLength={PROJECT_DESCRIPTION_MAX + 100}
            value={values.description}
            readOnly={busy}
            aria-invalid={descriptionError ? true : undefined}
            aria-describedby={descriptionError ? `${id}-description-error` : undefined}
            onChange={event => change({ description: event.target.value })}
            className={`${SPECS_FIELD} py-2 ${descriptionError ? 'border-destructive' : ''}`}
          />
          {descriptionError && <p id={`${id}-description-error`} className="text-label-sm text-destructive">{descriptionError}</p>}
        </div>
        {/* Nobody else is in a personal space, so there is nobody to show it to or to hide it from */}
        {!org.personal && <VisibilityField className="col-span-full @xl:grid @xl:grid-cols-2" value={values.visibility} onChange={visibility => change({ visibility })} disabled={busy} />}
        <fieldset className="col-span-full flex min-w-0 flex-col gap-2" disabled={busy}>
          <legend className="mb-2 text-label-sm font-medium">{t('specs.project.settings.meetings')}</legend>
          <label className="flex min-h-11 cursor-pointer items-start gap-2.5">
            <input
              type="checkbox"
              className="mt-0.5 size-4 shrink-0 accent-accent-solid"
              checked={values.speakerNames}
              onChange={event => change({ speakerNames: event.target.checked })}
              aria-describedby={`${id}-speakers-hint`}
              data-speaker-names=""
            />
            <span className="flex flex-col">
              <span className="text-label font-medium">{t('specs.project.settings.speakerNames')}</span>
              <span id={`${id}-speakers-hint`} className="text-label-sm text-foreground/70">{t('specs.project.settings.speakerNamesHint')}</span>
            </span>
          </label>
        </fieldset>
        <div className="col-span-full empty:-mt-5" aria-live="polite">
          <BothChanged
            fields={[
              theirs.name !== undefined && [t('specs.project.form.name'), theirs.name],
              theirs.key !== undefined && [t('specs.project.form.key'), theirs.key],
              theirs.description !== undefined && [t('specs.project.form.description'), theirs.description],
            ]}
          />
        </div>
        {formProblem && <div className="col-span-full"><SpecsProblemNotice problem={formProblem} onRetry={formProblem.retryable ? () => void save() : undefined} retrying={busy} /></div>}
        <div className="col-span-full empty:-mt-5" aria-live="polite">{saved && !dirty && <Notice tone="info">{t('specs.project.settings.saved')}</Notice>}</div>
        <div className="col-span-full flex flex-wrap gap-2 border-t border-border pt-4">
          <PrimaryButton type="submit" disabled={busy || !dirty} data-save-project="">
            {busy ? t('specs.project.settings.saving') : t('specs.project.settings.save')}
          </PrimaryButton>
          <SecondaryButton
            onClick={() => {
              setValues(projectValues(project))
              setTouched(false)
              setProblem(null)
            }}
            disabled={busy || !dirty}
          >
            {t('specs.project.settings.discard')}
          </SecondaryButton>
        </div>
      </form>
      {mayCopyProject(org, project) && <CopyProject org={org} project={project} client={client} />}
      {projectAllows(project, 'project.delete') && <ArchiveProject org={org} project={project} client={client} controls={controls} />}
    </div>
  )
}

/** Who sees all of the project and may create one: the parts of a project that a copy takes are not somebody's part of it. */
const mayCopyProject = (org: CurrentOrg, project: SpecProjectDetail): boolean => canCreateProject(org) && !seesLess(project)

/** SPJ-1: Copy project, where people look for it: beside Archive. The list of changes has it too. */
function CopyProject({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const id = useId()
  const [copying, setCopying] = useState(false)
  return (
    <section aria-labelledby={`${id}-copy`} className={`${PROJECT_SETTINGS_SECTION} flex flex-col items-start gap-4 @2xl:flex-row @2xl:items-center @2xl:justify-between`} data-copy-project="">
      <div className="flex min-w-0 flex-col gap-1">
        <h3 id={`${id}-copy`} className="text-label-lg font-semibold">{t('specs.project.copy.section')}</h3>
        <p className="text-label-sm text-muted-foreground">{t('specs.project.copy.sectionHint')}</p>
      </div>
      <SecondaryButton className="shrink-0" onClick={() => setCopying(true)} data-copy-project-button="">{t('specs.project.copy.open')}</SecondaryButton>
      {copying && <CopyProjectDialog org={org} project={project} client={client} onClose={() => setCopying(false)} />}
    </section>
  )
}

/** SPJ-2: Archive project, after a confirmation that names the project and the date it will be deleted. */
function ArchiveProject({ org, project, client, controls }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; controls: ProjectControls }) {
  const { t } = useTranslation()
  const id = useId()
  const [confirming, setConfirming] = useState(false)
  return (
    <section aria-labelledby={`${id}-archive`} className={`${PROJECT_SETTINGS_SECTION} flex flex-col items-start gap-4 @2xl:flex-row @2xl:items-center @2xl:justify-between`} data-archive-project="">
      <div className="flex min-w-0 flex-col gap-1">
        <h3 id={`${id}-archive`} className="text-label-lg font-semibold">{t('specs.project.archive.title')}</h3>
        <p className="text-label-sm text-muted-foreground">{t(project.staysStored ? 'specs.project.archive.descriptionSigned' : 'specs.project.archive.description')}</p>
      </div>
      <DangerButton className="shrink-0" onClick={() => setConfirming(true)} data-archive-project-button="">{t('specs.project.archive.button')}</DangerButton>
      {confirming && <ArchiveProjectDialog org={org} project={project} client={client} reload={controls.reload} onClose={() => setConfirming(false)} />}
    </section>
  )
}

/** UIK-1: the project's settings in one line. */
function SettingsBar({ org, project, client, controls }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; controls: ProjectControls }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const { people } = useProjectPeople(client, org.orgId, project)
  const actions = useSearchAndAgent(org, project)
  const [archiving, setArchiving] = useState(false)
  const [copying, setCopying] = useState(false)
  const isPrivate = project.visibility === 'private'
  const copyLink = () => void copyText(window.location.href).then(() => toast.success(t('specs.pageBar.settings.copied')), () => toast.error(t('specs.pageBar.settings.copyFailed')))
  return (
    <>
      <PageBar
        title={t('specs.project.settings.label')}
        headingRef={heading}
        state={org.personal ? undefined : { label: t(isPrivate ? 'specs.project.form.visibilityPrivate' : 'specs.project.form.visibilityOrganisation'), icon: isPrivate ? Lock : Building2, tone: isPrivate ? 'neutral' : 'accent' }}
        fact={project.switchedOff
          ? t('specs.pageBar.settings.factOnlyRead', { name: apart(project.name), projectKey: project.key })
          : t('specs.pageBar.settings.fact', { name: apart(project.name), projectKey: project.key, role: t(ROLE_KEYS[project.myRole]) })}
        people={people.map(person => ({ id: person.userId, name: person.displayName ?? t('specs.versions.someone') }))}
        peopleLabel={t('specs.pageBar.settings.people')}
        actions={actions}
        menu={[
          {
            id: 'goTo',
            label: t('specs.pageBar.settings.goTo'),
            entries: [
              { id: 'home', label: t('specs.pageBar.settings.openProject'), icon: House, href: projectPath(org.slug, project.key) },
              { id: 'history', label: t('specs.project.tabs.history'), icon: History, href: projectHistoryPath(org.slug, project.key) },
              { id: 'copy', label: t('specs.pageBar.settings.copyLink'), icon: Link, onSelect: copyLink },
            ],
          },
          {
            id: 'project',
            label: t('specs.pageBar.settings.project'),
            entries: [mayCopyProject(org, project) && { id: 'copyProject', label: t('specs.project.copy.open'), icon: Copy, onSelect: () => setCopying(true) }, projectAllows(project, 'project.delete') && { id: 'archive', label: t('specs.project.archive.button'), icon: Archive, danger: true, onSelect: () => setArchiving(true) }],
          },
        ]}
      />
      {copying && <CopyProjectDialog org={org} project={project} client={client} onClose={() => setCopying(false)} />}
      {archiving && <ArchiveProjectDialog org={org} project={project} client={client} reload={controls.reload} onClose={() => setArchiving(false)} />}
    </>
  )
}
