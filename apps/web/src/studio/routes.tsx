/**
 * The Studio area (STU-1, docs/adr/0033-studio-runtime-and-adk.md): the shell renders it for `/o/:orgSlug/studio/*`, inside
 * `SignedInRoute`, `OrgRoute` and the switch `studio.enabled`. It loads with its strings when it is first opened; nothing of
 * it is in what the app loads at its start (`studioAtStart` in build/guards.ts fails the build).
 *
 * A page that is not the start page goes into `matchStudioRoute` (`paths.ts`) and loads by itself with `lazy()`.
 */
import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioGapsGroup } from '@nexgile/platform-client'
import { fillsFromAbove } from '@nexgile/ui/from-above'
import { lazyCode as lazy } from '@nexgile/ui/lazy-part'
import { ScrollDialogBodyContext } from '../settings/components/SettingsDialog'
import { FeatureDisabledPage } from '../shell/FlagGate'
import { useFlagOffByDefault } from '../shell/flags'
import { LoadingRows } from '../shell/LoadingState'
import NotFoundPage from '../shell/NotFoundPage'
import { useCurrentOrg } from '../shell/OrgRoute'
import { addRouteParts } from '../shell/platform'
import { navigateShell } from '../shell/router'
import type { ShellPageProps } from '../shell/routes'
import { watchForms } from './first-wrong'
import { useGap } from './gaps'
import { useKeptPlaces } from './kept-place'
import { matchStudioRoute, studioNewSkillPath, studioSkillPath, studioSkillsPath, type StudioRoute } from './paths'
import { STUDIO_ROUTE_PARTS } from './route-parts'
import StudioHomePage from './StudioHomePage'

/** They stand at addresses of their own and need the strings of this area. */
export { ImproveLinkPage } from './improve/ImproveLinkPage'
export { TryLinkPage } from './try/TryLinkPage'

// before the first call of one
addRouteParts(STUDIO_ROUTE_PARTS)

const ProjectPage = lazy(() => import('./project/ProjectPage'))
const StudioStartPage = lazy(() => import('./start/StudioStartPage'))
const RuntimesPage = lazy(() => import('./runtimes/RuntimesPage'))
const HostedPage = lazy(() => import('./hosted/HostedPage'))
const RealHostedPage = lazy(() => import('./hosted/real/RealHostedPage'))
const HostedStatePage = lazy(() => import('./hosted/watch/StatePage'))
const HostedCopiesPage = lazy(() => import('./hosted/copies/HistoryPage'))
const HostedMovePage = lazy(() => import('./hosted/copies/MovePage'))
const OperatorsPage = lazy(() => import('./hosted/watch/OperatorsPage'))
const AllRuntimesPage = lazy(() => import('./all-runtimes/AllRuntimesPage'))
const UsePage = lazy(() => import('./all-runtimes/use/UsePage'))
const BuildersPage = lazy(() => import('./builders/BuildersPage'))
const AgentsOfFindingsPage = lazy(() => import('./findings/all/AgentsPage'))
const FindingsPage = lazy(() => import('./findings/FindingsPage'))
const FindingsReportPage = lazy(() => import('./findings/all/ReportPage'))
const FindingsMessagesPage = lazy(() => import('./findings/all/MessagesPage'))
const FindingsAuditPage = lazy(() => import('./findings/all/AuditPage'))
const FindingPage = lazy(() => import('./findings/FindingPage'))
const AgentsPage = lazy(() => import('./agents/AgentsPage'))
const AgentPage = lazy(() => import('./agents/register/AgentPage'))
const NewOutsidePage = lazy(() => import('./agents/register/OutsidePage').then(({ NewOutsidePage: page }) => ({ default: page })))
const OutsidePage = lazy(() => import('./agents/register/OutsidePage').then(({ OutsidePage: page }) => ({ default: page })))
const StorePage = lazy(() => import('./store/StorePage'))
const ReadyPage = lazy(() => import('./store/LookPage').then(({ ReadyPage: page }) => ({ default: page })))
const EntryPage = lazy(() => import('./store/LookPage').then(({ EntryPage: page }) => ({ default: page })))
const GivenPage = lazy(() => import('./store/others/GivenPage'))
const GivingPage = lazy(() => import('./store/others/GivingPage'))
const CheckPage = lazy(() => import('./store/others/CheckPage'))
const ProgramsPage = lazy(() => import('./programs/ProgramsPage'))
const UseItPage = lazy(() => import('./programs/UseItPage'))
const AccessPage = lazy(() => import('./access/AccessPage'))
const GroupPage = lazy(() => import('./access/GroupPage'))
const PersonPage = lazy(() => import('./access/PersonPage'))
const UnitsPage = lazy(() => import('./units/UnitsPage'))
const ContentRulesPage = lazy(() => import('./content-rules/ContentRulesPage'))
const TryRulesPage = lazy(() => import('./content-rules/TryRulesPage'))
const WaysPage = lazy(() => import('./promotions/WaysPage'))
const TextsPage = lazy(() => import('./texts/TextsPage'))
const NewTextPage = lazy(() => import('./texts/TextPage').then(({ NewTextPage: page }) => ({ default: page })))
const SkillsPage = lazy(() => import('./skills/SkillsPage'))
const SkillFormPage = lazy(() => import('./skills/SkillFormPage'))
const CompareSkillPage = lazy(() => import('./skills/ComparePage'))
const SkillsAddressPage = lazy(() => import('./skills/from/AddressPage'))
const ReadySkillsPage = lazy(() => import('./skills/ready/ReadyPage'))
const NewerReadySkillPage = lazy(() => import('./skills/ready/ReadyNewerPage'))
const SkillsTogetherPage = lazy(() => import('./skills/from/TogetherPage'))
const NewerSkillPage = lazy(() => import('./skills/from/NewerPage'))
const MailDesignPage = lazy(() => import('./mail-designs/DesignPage'))
const TableLibraryPage = lazy(() => import('./table-library/LibraryPage'))
const StudioTours = lazy(() => import('./tours/StudioTours'))
const TextPage = lazy(() => import('./texts/TextPage').then(({ TextPage: page }) => ({ default: page })))

/** At an address of its own too, for the people at Nexgile who check what organisations give to others (LIB-4). */
export function GivenProjectsPage() {
  const { t } = useTranslation()
  return <Suspense fallback={<LoadingRows className="p-4 sm:p-8" label={t('studio.gift.check.loading')} />}><CheckPage /></Suspense>
}

/** At an address of its own too, for the people at Nexgile who look after the hosted Runtimes of all organisations (RDY-8). */
export function HostedRuntimesPage() {
  const { t } = useTranslation()
  return <Suspense fallback={<LoadingRows className="p-4 sm:p-8" label={t('studio.hosted.operators.loading')} />}><OperatorsPage /></Suspense>
}

/** The shared texts became the library of skills (LIB-2): with its switch, their addresses lead there. */
function BeforeSkills({ to, loading: words, children }: { to(orgSlug: string): string; loading: string; children: ReactNode }) {
  const { orgId, slug } = useCurrentOrg()
  const state = useFlagOffByDefault('studio.gaps.lib', orgId)
  useEffect(() => {
    if (state === 'on') navigateShell(to(slug), { replace: true })
  }, [state, to, slug])
  const loading = <LoadingRows className="p-4 sm:p-8" label={words} />
  return state === 'off' ? <Suspense fallback={loading}>{children}</Suspense> : loading
}

function TextOrSkill({ textId }: { textId: string }) {
  const { t } = useTranslation()
  const to = useCallback((orgSlug: string) => studioSkillPath(orgSlug, textId), [textId])
  return <BeforeSkills to={to} loading={t('studio.texts.loadingOne')}><TextPage textId={textId} /></BeforeSkills>
}

/** A page that came with the switch of a group of new parts (docs/agents/new-parts.md), here `studio.gaps.<group>`. */
function WithGap({ group, loading: words, children }: { group: StudioGapsGroup; loading: string; children: ReactNode }) {
  const state = useFlagOffByDefault(`studio.gaps.${group}`, useCurrentOrg().orgId)
  if (state === 'off') return <FeatureDisabledPage flag={`studio.gaps.${group}`} />
  const loading = <LoadingRows className="p-4 sm:p-8" label={words} />
  return state === 'wait' ? loading : <Suspense fallback={loading}>{children}</Suspense>
}

/** Projects that go from one organisation to others (LIB-4) come from the library (`studio.gaps.lib`), and have a switch of their own beside it: `studio.given_projects`. */
function WithGiven({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  return <WithGap group="lib" loading={t('studio.store.loadingOne')}><WithOthers>{children}</WithOthers></WithGap>
}

function WithOthers({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const state = useFlagOffByDefault('studio.given_projects', useCurrentOrg().orgId)
  if (state === 'off') return <FeatureDisabledPage flag="studio.given_projects" />
  const loading = <LoadingRows className="p-4 sm:p-8" label={t('studio.store.loadingOne')} />
  return state === 'wait' ? loading : <Suspense fallback={loading}>{children}</Suspense>
}

function StudioPage({ route }: { route: StudioRoute }) {
  const { t } = useTranslation()
  switch (route.page) {
    case 'home':
      return <StudioHomePage />
    case 'start':
      return <Suspense fallback={<LoadingRows className="p-4 sm:p-8" label={t('studio.start.starting')} />}><StudioStartPage /></Suspense>
    case 'runtimes':
      return <Suspense fallback={<LoadingRows className="p-4 sm:p-8" label={t('studio.runtimes.loading')} />}><RuntimesPage /></Suspense>
    case 'trial':
      // the page looks at its switch itself: operators of Nexgile see their part also where it is off
      return <Suspense fallback={<LoadingRows className="p-4 sm:p-8" label={t('studio.trial.loading')} />}><HostedPage /></Suspense>
    case 'hosted':
      return <Suspense fallback={<LoadingRows className="p-4 sm:p-8" label={t('studio.hosted.loading')} />}><RealHostedPage /></Suspense>
    case 'hostedState':
      return <Suspense fallback={<LoadingRows className="p-4 sm:p-8" label={t('studio.hosted.watch.loading')} />}><HostedStatePage /></Suspense>
    case 'hostedCopies':
      return <Suspense fallback={<LoadingRows className="p-4 sm:p-8" label={t('studio.hosted.copies.loading')} />}><HostedCopiesPage /></Suspense>
    case 'hostedMove':
      return <Suspense fallback={<LoadingRows className="p-4 sm:p-8" label={t('studio.hosted.loading')} />}><HostedMovePage /></Suspense>
    case 'allRuntimes':
      return <WithGap group="obs" loading={t('studio.allRuntimes.reading')}><AllRuntimesPage /></WithGap>
    case 'allRuntimesUse':
      return <WithGap group="obs" loading={t('studio.use.reading')}><UsePage /></WithGap>
    case 'builders':
      return <WithGap group="obs" loading={t('studio.use.reading')}><BuildersPage /></WithGap>
    case 'findings':
      return <WithGap group="qua" loading={t('studio.findings.reading')}><AgentsOfFindingsPage /></WithGap>
    case 'findingsAll':
      return <WithGap group="qua" loading={t('studio.findings.reading')}><FindingsPage /></WithGap>
    case 'findingsReport':
      return <WithGap group="qua" loading={t('studio.findings.reading')}><FindingsReportPage /></WithGap>
    case 'findingsMessages':
      return <WithGap group="qua" loading={t('studio.findings.reading')}><FindingsMessagesPage /></WithGap>
    case 'findingsAudit':
      return <WithGap group="qua" loading={t('studio.findings.reading')}><FindingsAuditPage /></WithGap>
    case 'finding':
      return <WithGap group="qua" loading={t('studio.findings.readingOne')}><FindingPage projectId={route.projectId} findingId={route.findingId} /></WithGap>
    case 'agents':
      return <Suspense fallback={<LoadingRows className="p-4 sm:p-8" label={t('studio.agents.loading')} />}><AgentsPage /></Suspense>
    case 'agent':
      return <WithGap group="lib" loading={t('studio.registry.page.loading')}><AgentPage projectId={route.projectId} agent={route.agent} /></WithGap>
    case 'newOutsideAgent':
      return <WithGap group="lib" loading={t('studio.registry.page.loading')}><NewOutsidePage /></WithGap>
    case 'outsideAgent':
      return <WithGap group="lib" loading={t('studio.registry.page.loading')}><OutsidePage outsideId={route.outsideId} /></WithGap>
    case 'store':
      return <Suspense fallback={<LoadingRows className="p-4 sm:p-8" label={t('studio.store.loading')} />}><StorePage /></Suspense>
    case 'ready':
      return <Suspense fallback={<LoadingRows className="p-4 sm:p-8" label={t('studio.store.loadingOne')} />}><ReadyPage readyId={route.readyId} /></Suspense>
    case 'storeEntry':
      return <Suspense fallback={<LoadingRows className="p-4 sm:p-8" label={t('studio.store.loadingOne')} />}><EntryPage key={route.entryId} entryId={route.entryId} /></Suspense>
    case 'given':
      return <WithGiven><GivenPage key={route.givenId} givenId={route.givenId} /></WithGiven>
    case 'giving':
      return <WithGiven><GivingPage /></WithGiven>
    case 'programs':
      return <WithGap group="opn" loading={t('studio.programs.loading')}><ProgramsPage /></WithGap>
    case 'useIt':
      return <WithGap group="opn" loading={t('studio.useIt.loading')}><UseItPage projectId={route.projectId} kind={route.kind} name={route.name} /></WithGap>
    case 'access':
      return <Suspense fallback={<LoadingRows className="p-4 sm:p-8" label={t('studio.access.loading')} />}><AccessPage /></Suspense>
    case 'group':
      return <Suspense fallback={<LoadingRows className="p-4 sm:p-8" label={t('studio.access.loading')} />}><GroupPage groupId={route.groupId} /></Suspense>
    case 'person':
      return <Suspense fallback={<LoadingRows className="p-4 sm:p-8" label={t('studio.access.loading')} />}><PersonPage userId={route.userId} /></Suspense>
    case 'units':
      return <WithGap group="org" loading={t('studio.unit.reading')}><UnitsPage unitId={route.unitId} /></WithGap>
    case 'contentRules':
      return <WithGap group="saf" loading={t('studio.contentRules.reading')}><ContentRulesPage /></WithGap>
    case 'contentRulesTry':
      return <WithGap group="saf" loading={t('studio.contentRules.reading')}><TryRulesPage /></WithGap>
    case 'ways':
      return <WithGap group="lib" loading={t('studio.ways.reading')}><WaysPage /></WithGap>
    case 'texts':
      return <BeforeSkills to={studioSkillsPath} loading={t('studio.texts.loading')}><TextsPage /></BeforeSkills>
    case 'newText':
      return <BeforeSkills to={studioNewSkillPath} loading={t('studio.texts.loading')}><NewTextPage /></BeforeSkills>
    case 'text':
      return <TextOrSkill textId={route.textId} />
    case 'skills':
      return <WithGap group="lib" loading={t('studio.skills.loading')}><SkillsPage textId={route.textId} /></WithGap>
    case 'newSkill':
      return <WithGap group="lib" loading={t('studio.skills.loading')}><SkillFormPage textId={null} /></WithGap>
    case 'changeSkill':
      return <WithGap group="lib" loading={t('studio.skills.loadingOne')}><SkillFormPage textId={route.textId} /></WithGap>
    case 'compareSkill':
      return <WithGap group="lib" loading={t('studio.skills.loadingOne')}><CompareSkillPage textId={route.textId} /></WithGap>
    case 'skillsAddress':
      return <WithGap group="lib" loading={t('studio.skills.loading')}><SkillsAddressPage /></WithGap>
    case 'readySkills':
      return <WithGap group="lib" loading={t('studio.skills.ready.loading')}><ReadySkillsPage readyId={route.readyId} /></WithGap>
    case 'newerReadySkill':
      return <WithGap group="lib" loading={t('studio.skills.from.next.loading')}><NewerReadySkillPage at={route.at} /></WithGap>
    case 'skillsTogether':
      return <WithGap group="lib" loading={t('studio.skills.from.together.loading')}><SkillsTogetherPage textId={route.textId} /></WithGap>
    case 'newerSkill':
      return <WithGap group="lib" loading={t('studio.skills.from.next.loading')}><NewerSkillPage textId={route.textId} /></WithGap>
    case 'tableLibrary':
      return <WithGap group="flw" loading={t('studio.tableLibrary.loading')}><TableLibraryPage tableId={route.tableId} /></WithGap>
    case 'mailDesign':
      return <WithGap group="flw" loading={t('studio.mailDesigns.readingOne')}><MailDesignPage key={route.designId} designId={route.designId} /></WithGap>
    case 'project':
      return <Suspense fallback={<LoadingRows className="p-4 sm:p-6" label={t('studio.project.loading')} />}><ProjectPage key={route.projectId} projectId={route.projectId} view={route.view} /></Suspense>
    case 'notFound':
      return <NotFoundPage />
  }
}

export function StudioArea({ params }: ShellPageProps) {
  const route = matchStudioRoute(params['*'] ?? '')
  useKeptPlaces()
  useEffect(watchForms, [])
  const area = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => fillsFromAbove(area.current!), [])
  const hasTours = useGap('lib', useCurrentOrg().orgId)
  return (
    // A project fills the window, and what is in it scrolls by itself
    <div className={route.page === 'project' ? 'h-full min-w-0' : 'min-h-full min-w-0'} data-studio-area="" ref={area}>
      <ScrollDialogBodyContext.Provider value={true}>
        <StudioPage route={route} />
      </ScrollDialogBodyContext.Provider>
      {hasTours && <Suspense fallback={null}><StudioTours /></Suspense>}
    </div>
  )
}

export default StudioArea
