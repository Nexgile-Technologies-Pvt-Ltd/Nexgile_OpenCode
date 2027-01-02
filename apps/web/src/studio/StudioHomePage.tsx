/**
 * The start page of Studio, `/o/:orgSlug/studio` (STU-1): what Studio is for, its projects (STU-4) with a search in them, or that there is none yet, and what the
 * person may do there, as `GET …/studio` says for their role. It also says when no release could be approved: whoever
 * edited a version cannot approve its release, so an organisation with one owner or admin needs another one, and a personal
 * space has nobody else.
 *
 * Studio turned off while the page is open: the call answers 403 `feature_disabled`, the page says so, and the tab's flags are
 * read again, which takes Studio out of the product switch.
 */
import { LoadingRows } from '../shell/LoadingState'
import { startOfMaybe } from '@nexgile/agent-spec/cut'
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot, Braces, Bug, Building2, ChartColumn, Check, Info, Minus, Plus, ScrollText, Server, ShieldCheck, Sparkles, Store, Table2, UsersRound, type LucideIcon } from 'lucide-react'
import { memberAllows, type StudioAction, type StudioHome, type StudioUnit } from '@nexgile/platform-client'
import { PRIMARY_BUTTON_CLASS, SecondaryButton } from '../pages/page-parts'
import { usePeriodicRefresh } from '../settings/components/use-periodic-refresh'
import { settingsPath } from '../settings/registry'
import { FeatureDisabledPage } from '../shell/FlagGate'
import { flagsStore } from '../shell/flags'
import { useCurrentOrg } from '../shell/OrgRoute'
import { usePageHeadingFocus } from '../shell/page-heading'
import { platform } from '../shell/platform'
import { navigateShell, useShellSearch } from '../shell/router'
import { ShellLink } from '../shell/ShellLink'
import { STUDIO_PAGE } from './layout'
import { HEADER_ACTION, PAGE_DESCRIPTION, PAGE_TITLE } from '../pages/page-headings'
import { useGap } from './gaps'
import { FieldMissing, Problem } from './changes/parts'
import { DeletedProjects } from './project/DeletedProjects'
import { NewProjectDialog } from './project/NewProjectDialog'
import { ProjectList } from './project/ProjectList'
import { SkillsWaiting } from './skills/SkillsWaiting'
import { TablesWaiting } from './table-library/TablesWaiting'
import { studioAccessPath, studioAgentsPath, studioAllRuntimesPath, studioContentRulesPath, studioFindingsPath, studioProgramsPath, studioRuntimesPath, studioSearchPath, studioSkillsPath, studioStartPath, studioStorePath, studioTableLibraryPath, studioTextsPath, studioUnitsPath } from './paths'
import { StudioHomeStore, type StudioClient, type StudioHomeSnapshot } from './home-store'
import { studioProblem } from './studio-errors'
import { useUnitsAnswer } from './units/Belongs'
import { inUnit, UnitFilter } from './units/UnitFilter'
import type { UnitId } from './units/unit-words'

/** The rights in the order of the work, each with its sentence. */
const RIGHTS = Object.entries({
  'studio.project.view': 'studio.home.rights.view',
  'studio.project.create': 'studio.home.rights.create',
  'studio.package.edit': 'studio.home.rights.edit',
  'studio.entry.approve': 'studio.home.rights.approveEntry',
  'studio.release.approve': 'studio.home.rights.approveRelease',
  'studio.runtime.manage': 'studio.home.rights.manageRuntime',
  'studio.skill.approve': 'studio.home.rights.approveSkill',
  'studio.store.approve': 'studio.home.rights.approveStore',
  'studio.git.manage': 'studio.home.rights.manageGit',
} satisfies Record<StudioAction, string>) as [StudioAction, string][]

export interface StudioHomeViewProps {
  snapshot: StudioHomeSnapshot
  orgSlug: string
  /** Whether the person may invite a second owner or admin (the Members page is theirs). */
  mayInvite: boolean
  /** Whether the person may say who sees new projects, and make groups (ORG-1). */
  mayShare?: boolean
  /** Whether there are content rules for the whole organisation (SAF-1). */
  hasContentRules?: boolean
  /** Whether programs may use Studio with a token (OPN-1). */
  hasPrograms?: boolean
  /** The page over all Runtimes (OBS-5). */
  hasAllRuntimes?: boolean
  /** The mistakes that agents make again and again (EVA-7). */
  hasFindings?: boolean
  /** Whether a project can begin with a file (FLW-8). */
  canTakeIn?: boolean
  onRetry(): void
  onNew(): void
  /** The words that are searched among the projects. */
  search: string
  onSearch(words: string): void
  /** The units that the person sees, when there are some (ORG-3), and the one of which the list shows the projects. */
  units?: readonly StudioUnit[] | undefined
  /** In the place of the choice of a unit: why there is none. */
  unitsMissing?: ReactNode
  unitId?: UnitId
  onUnit?(unitId: UnitId): void
  /** The library of skills stands where the shared texts were. */
  hasSkills?: boolean
  /** The library of decision tables (FLW-4). */
  hasTables?: boolean
  /** Above the projects: skills and tables that wait for whoever may approve them. */
  waiting?: ReactNode
  /** Below the projects: those that somebody deleted, for whoever may bring one back. */
  deleted?: ReactNode
}

function Rights({ home, hasSkills }: { home: StudioHome; hasSkills: boolean }) {
  const { t } = useTranslation()
  return (
    <section aria-labelledby="studio-rights-heading" className="rounded-xl border border-border bg-raised p-4 shadow-lift-1 sm:p-5" data-studio-rights="">
      <h2 id="studio-rights-heading" className="text-label-lg font-semibold">{t('studio.home.rights.title')}</h2>
      <ul className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2 xl:grid-cols-3">
        {RIGHTS.filter(([action]) => action !== 'studio.skill.approve' || hasSkills).map(([action, key]) => {
          const has = home.actions.includes(action)
          const Icon = has ? Check : Minus
          return (
            <li key={action} className={`flex min-w-0 items-start gap-2 text-label ${has ? '' : 'text-muted-foreground'}`} data-studio-right={action} data-has={has}>
              <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${has ? 'text-success' : ''}`} />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <span className="sr-only">{has ? t('studio.home.rights.yes') : t('studio.home.rights.no')} </span>
                {t(key)}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** Why no release could be approved here; nothing while one could. */
function ApprovalNote({ home, orgSlug, mayInvite }: { home: StudioHome; orgSlug: string; mayInvite: boolean }) {
  const { t } = useTranslation()
  if (home.releaseApproval === 'possible') return null
  return (
    <div data-studio-approval={home.releaseApproval} className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-sunken px-4 py-3 text-label-sm sm:px-5">
      <Info className="size-4 shrink-0 text-accent" aria-hidden="true" />
      <p className="min-w-0 flex-1 basis-64">
        {home.releaseApproval === 'personal_space' ? t('studio.home.approval.personalSpace') : t('studio.home.approval.oneApprover')}
      </p>
      {home.releaseApproval === 'one_approver' && mayInvite && ([['studio.home.approval.let', ''], ['studio.home.approval.invite', '#invite']] as const).map(([key, hash]) => (
        <ShellLink key={key} href={settingsPath(orgSlug, 'members', hash)} className="rounded-lg border border-border bg-raised px-3 py-2 font-medium text-accent hover:bg-accent-tint">{t(key)}</ShellLink>
      ))}
    </div>
  )
}

/** To another page of Studio. The whole field is the link. */
function WayTo({ href, icon: Icon, name, children }: { href: string; icon: LucideIcon; name: string; children: string }) {
  return (
    <div className="relative inline-flex min-h-10 items-center gap-2 rounded-lg border border-border bg-raised px-3 py-2 text-label-sm font-medium wrap-anywhere hover:bg-accent-tint hover:text-accent focus-within:ring-2 focus-within:ring-accent">
      <Icon aria-hidden="true" className="size-4 shrink-0 text-accent" />
      <ShellLink href={href} className="after:absolute after:inset-0" {...{ [`data-studio-${name}-link`]: '' }}>{children}</ShellLink>
    </div>
  )
}

export function StudioHomeView({ snapshot, orgSlug, mayInvite, mayShare = false, hasContentRules = false, hasPrograms = false, hasAllRuntimes = false, hasFindings = false, hasSkills = false, hasTables = false, canTakeIn = false, waiting, onRetry, onNew, search, onSearch, units, unitsMissing, unitId = null, onUnit, deleted }: StudioHomeViewProps) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const { home, projects, error, reading } = snapshot
  const mayCreate = home?.actions.includes('studio.project.create') === true
  // A unit that is closed, or of which the person sees nothing, finds nothing and is no reason to hide everything
  const chosen = units?.some(({ id }) => id === unitId) ? unitId : null
  const shown = useMemo(() => (units && chosen !== null ? inUnit(units, chosen, projects) : projects), [units, chosen, projects])
  const begin = mayCreate && <ShellLink href={studioStartPath(orgSlug)} className={`${PRIMARY_BUTTON_CLASS} ${HEADER_ACTION} inline-flex items-center`} data-studio-begin="">{t('studio.home.begin')}</ShellLink>
  return (
    <div className={STUDIO_PAGE} data-studio-home="" data-ready={home ? '' : undefined}>
      <header className="flex min-w-0 flex-col gap-3 lg:flex-row lg:items-center lg:gap-6">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.home.title')}</h1>
          <p className={PAGE_DESCRIPTION}>{t('studio.home.intro')}</p>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3 lg:max-w-[50%] lg:justify-end">
          <WayTo href={studioStorePath(orgSlug)} icon={Store} name="store">{t('studio.home.store')}</WayTo>
          <WayTo href={studioAgentsPath(orgSlug)} icon={Bot} name="agents">{t('studio.home.agents')}</WayTo>
          {hasSkills ? <WayTo href={studioSkillsPath(orgSlug)} icon={Sparkles} name="skills">{t('studio.skills.title')}</WayTo> : <WayTo href={studioTextsPath(orgSlug)} icon={ScrollText} name="texts">{t('studio.texts.title')}</WayTo>}
          {hasTables && <WayTo href={studioTableLibraryPath(orgSlug)} icon={Table2} name="table-library">{t('studio.home.tableLibrary')}</WayTo>}
          <WayTo href={studioRuntimesPath(orgSlug)} icon={Server} name="runtimes">{t('studio.home.runtimes')}</WayTo>
          {hasAllRuntimes && <WayTo href={studioAllRuntimesPath(orgSlug)} icon={ChartColumn} name="all-runtimes">{t('studio.home.allRuntimes')}</WayTo>}
          {hasFindings && <WayTo href={studioFindingsPath(orgSlug)} icon={Bug} name="findings">{t('studio.findings.title')}</WayTo>}
          {hasContentRules && <WayTo href={studioContentRulesPath(orgSlug)} icon={ShieldCheck} name="content-rules">{t('studio.contentRules.pageTitle')}</WayTo>}
          {hasPrograms && <WayTo href={studioProgramsPath(orgSlug)} icon={Braces} name="programs">{t('studio.home.programs')}</WayTo>}
          {units && <WayTo href={studioUnitsPath(orgSlug)} icon={Building2} name="units">{t('studio.unit.title')}</WayTo>}
          {mayShare && <WayTo href={studioAccessPath(orgSlug)} icon={UsersRound} name="access">{t('studio.access.org.title')}</WayTo>}
          {projects.length > 0 && mayCreate && (
            <SecondaryButton onClick={onNew} className={HEADER_ACTION} data-studio-new="">
              <Plus className="size-4 shrink-0" aria-hidden="true" />{t('studio.projects.new')}
            </SecondaryButton>
          )}
          {projects.length > 0 && begin}
        </div>
      </header>
      {error !== null && <Problem error={error} reading={reading} onRetry={onRetry} />}
      {!home && error === null && <LoadingRows label={t('studio.home.loading')} />}
      {home && (
        <>
          {waiting}
          {projects.length > 0 ? (
            <section aria-labelledby="studio-projects-heading" className="flex min-w-0 flex-col gap-4 rounded-xl border border-border bg-raised p-4 shadow-lift-1 sm:p-5">
              <h2 id="studio-projects-heading" className="text-label-lg font-semibold">{t('studio.projects.heading')}</h2>
              <ProjectList projects={shown} orgSlug={orgSlug} search={search} onSearch={onSearch} units={units && onUnit ? <UnitFilter units={units} chosen={chosen} onChoose={onUnit} /> : unitsMissing} />
            </section>
          ) : (
            <section aria-labelledby="studio-empty-heading" className="flex flex-col items-center gap-3 rounded-2xl border border-border bg-raised px-4 py-6 text-center shadow-lift-1 sm:px-8 sm:py-10" data-studio-empty="">
              <span className="grid size-12 place-items-center rounded-2xl border border-accent/15 bg-accent-tint text-accent">
                <Bot aria-hidden="true" className="size-6" strokeWidth={1.75} />
              </span>
              <div className="flex max-w-md flex-col gap-2">
                <h2 id="studio-empty-heading" className="text-label-lg font-semibold">{t('studio.home.emptyTitle')}</h2>
                <p className="text-label text-muted-foreground">{mayCreate ? t('studio.home.emptyCreate') : t('studio.home.emptyView')}</p>
              </div>
              {begin}
              {mayCreate && <button type="button" onClick={onNew} className="text-label-sm font-medium text-accent underline underline-offset-2" data-studio-new="">{t(canTakeIn ? 'studio.home.beginEmptyOrFile' : 'studio.home.beginEmpty')}</button>}
              <p className="max-w-md text-label-sm text-muted-foreground">{mayCreate ? t('studio.home.emptyStore') : t('studio.home.emptyStoreView')} <ShellLink href={studioStorePath(orgSlug)} className="font-medium text-accent underline underline-offset-2" data-studio-empty-store="">{t('studio.home.toStore')}</ShellLink></p>
            </section>
          )}
          {mayCreate && deleted}
          <ApprovalNote home={home} orgSlug={orgSlug} mayInvite={mayInvite} />
          <Rights home={home} hasSkills={hasSkills} />
        </>
      )}
    </div>
  )
}

/** A project that is taken away from the person is gone from the list within ten seconds. */
const LOOK_MS = 8_000

export default function StudioHomePage({ client = platform }: { client?: StudioClient }) {
  const org = useCurrentOrg()
  const store = useMemo(() => new StudioHomeStore(client, org.orgId), [client, org.orgId])
  const { t } = useTranslation()
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  useEffect(() => void store.read(), [store])
  const switchedOff = snapshot.error !== null && studioProblem(snapshot.error).switchedOff === true
  useEffect(() => {
    if (switchedOff) void flagsStore.load(org.orgId)
  }, [switchedOff, org.orgId])
  const [isMaking, setIsMaking] = useState(false)
  // What somebody else shares or takes away, makes or deletes, shows without a reload
  usePeriodicRefresh(() => void store.look(), LOOK_MS)
  const hasAccess = useGap('org', org.orgId) && !org.personal
  const hasPrograms = useGap('opn', org.orgId)
  const hasAllRuntimes = useGap('obs', org.orgId)
  const hasFindings = useGap('qua', org.orgId)
  // one person alone has nobody who could approve a version
  const hasContentRules = useGap('saf', org.orgId) && !org.personal
  const canTakeIn = useGap('flw', org.orgId)
  const hasSkills = useGap('lib', org.orgId)
  const query = new URLSearchParams(useShellSearch())
  const search = startOfMaybe(query.get('search'), 200) ?? ''
  const unitId = query.get('unit')
  const units = useUnitsAnswer(client)
  if (switchedOff) return <FeatureDisabledPage flag="studio.enabled" />
  return (
    <>
      <StudioHomeView
        snapshot={snapshot} orgSlug={org.slug} mayInvite={!org.personal && memberAllows(org, 'member.invite')} mayShare={hasAccess && memberAllows(org, 'studio.people.manage')} hasAllRuntimes={hasAllRuntimes} hasFindings={hasFindings} hasContentRules={hasContentRules} hasPrograms={hasPrograms} hasSkills={hasSkills} hasTables={canTakeIn} canTakeIn={canTakeIn} onRetry={() => { void store.read(); if (units.error !== null) units.again() }} onNew={() => setIsMaking(true)} search={search} onSearch={(words) => navigateShell(studioSearchPath(org.slug, words, unitId), { replace: true })}
        units={units.value?.units} unitsMissing={units.error !== null && <FieldMissing answer={units} label={t('studio.unit.filter.label')} />} unitId={unitId} onUnit={(id) => navigateShell(studioSearchPath(org.slug, search, id), { replace: true })}
        waiting={
          <>
            {hasSkills && (memberAllows(org, 'studio.skill.approve') || memberAllows(org, 'studio.package.edit')) && <SkillsWaiting client={client} orgId={org.orgId} orgSlug={org.slug} mayApprove={memberAllows(org, 'studio.skill.approve')} mayWrite={memberAllows(org, 'studio.package.edit')} />}
            {canTakeIn && memberAllows(org, 'studio.entry.approve') && <TablesWaiting client={client} orgId={org.orgId} orgSlug={org.slug} />}
          </>
        }
        deleted={<DeletedProjects client={client} orgId={org.orgId} orgSlug={org.slug} />}
      />
      {isMaking && <NewProjectDialog client={client} orgId={org.orgId} orgSlug={org.slug} onClose={() => setIsMaking(false)} />}
    </>
  )
}
