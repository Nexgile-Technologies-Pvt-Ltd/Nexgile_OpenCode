/**
 * The Studio area (STU-1, docs/adr/0033-studio-runtime-and-adk.md): the shell renders it for `/o/:orgSlug/studio/*`, inside
 * `SignedInRoute`, `OrgRoute` and the switch `studio.enabled`. It loads with its strings when it is first opened; nothing of
 * it is in what the app loads at its start (`studioAtStart` in build/guards.ts fails the build).
 *
 * A page that is not the start page goes into `matchStudioRoute` (`paths.ts`) and loads by itself with `lazy()`.
 */
import { lazy, Suspense, useEffect, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioGapsGroup } from '@nexgile/platform-client'
import { ScrollDialogBodyContext } from '../settings/components/SettingsDialog'
import { FeatureDisabledPage } from '../shell/FlagGate'
import { useFlagOffByDefault } from '../shell/flags'
import { LoadingRows } from '../shell/LoadingState'
import NotFoundPage from '../shell/NotFoundPage'
import { useCurrentOrg } from '../shell/OrgRoute'
import type { ShellPageProps } from '../shell/routes'
import { watchForms } from './first-wrong'
import { useKeptPlaces } from './kept-place'
import { matchStudioRoute, type StudioRoute } from './paths'
import StudioHomePage from './StudioHomePage'

const ProjectPage = lazy(() => import('./project/ProjectPage'))
const StudioStartPage = lazy(() => import('./start/StudioStartPage'))
const RuntimesPage = lazy(() => import('./runtimes/RuntimesPage'))
const AgentsPage = lazy(() => import('./agents/AgentsPage'))
const AgentPage = lazy(() => import('./agents/register/AgentPage'))
const NewOutsidePage = lazy(() => import('./agents/register/OutsidePage').then(({ NewOutsidePage: page }) => ({ default: page })))
const OutsidePage = lazy(() => import('./agents/register/OutsidePage').then(({ OutsidePage: page }) => ({ default: page })))
const StorePage = lazy(() => import('./store/StorePage'))
const ReadyPage = lazy(() => import('./store/LookPage').then(({ ReadyPage: page }) => ({ default: page })))
const EntryPage = lazy(() => import('./store/LookPage').then(({ EntryPage: page }) => ({ default: page })))
const ProgramsPage = lazy(() => import('./programs/ProgramsPage'))
const AccessPage = lazy(() => import('./access/AccessPage'))
const GroupPage = lazy(() => import('./access/GroupPage'))
const UnitsPage = lazy(() => import('./units/UnitsPage'))
const ContentRulesPage = lazy(() => import('./content-rules/ContentRulesPage'))
const TextsPage = lazy(() => import('./texts/TextsPage'))
const NewTextPage = lazy(() => import('./texts/TextPage').then(({ NewTextPage: page }) => ({ default: page })))
const TextPage = lazy(() => import('./texts/TextPage').then(({ TextPage: page }) => ({ default: page })))

/** A page that came with the switch of a group of new parts (docs/agents/new-parts.md), here `studio.gaps.<group>`. */
function WithGap({ group, loading: words, children }: { group: StudioGapsGroup; loading: string; children: ReactNode }) {
  const state = useFlagOffByDefault(`studio.gaps.${group}`, useCurrentOrg().orgId)
  if (state === 'off') return <FeatureDisabledPage flag={`studio.gaps.${group}`} />
  const loading = <LoadingRows className="p-4 sm:p-8" label={words} />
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
    case 'programs':
      return <WithGap group="opn" loading={t('studio.programs.loading')}><ProgramsPage /></WithGap>
    case 'access':
      return <Suspense fallback={<LoadingRows className="p-4 sm:p-8" label={t('studio.access.loading')} />}><AccessPage /></Suspense>
    case 'group':
      return <Suspense fallback={<LoadingRows className="p-4 sm:p-8" label={t('studio.access.loading')} />}><GroupPage groupId={route.groupId} /></Suspense>
    case 'units':
      return <WithGap group="org" loading={t('studio.unit.reading')}><UnitsPage unitId={route.unitId} /></WithGap>
    case 'contentRules':
      return <WithGap group="saf" loading={t('studio.contentRules.reading')}><ContentRulesPage /></WithGap>
    case 'texts':
      return <Suspense fallback={<LoadingRows className="p-4 sm:p-8" label={t('studio.texts.loading')} />}><TextsPage /></Suspense>
    case 'newText':
      return <Suspense fallback={<LoadingRows className="p-4 sm:p-8" label={t('studio.texts.loading')} />}><NewTextPage /></Suspense>
    case 'text':
      return <Suspense fallback={<LoadingRows className="p-4 sm:p-8" label={t('studio.texts.loadingOne')} />}><TextPage textId={route.textId} /></Suspense>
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
  return (
    // A project fills the window, and what is in it scrolls by itself
    <div className={route.page === 'project' ? 'h-full min-w-0' : 'min-h-full min-w-0'} data-studio-area="">
      <ScrollDialogBodyContext.Provider value={true}>
        <StudioPage route={route} />
      </ScrollDialogBodyContext.Provider>
    </div>
  )
}

export default StudioArea
