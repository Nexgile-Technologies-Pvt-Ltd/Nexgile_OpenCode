/**
 * The project of the address for the page that shows it: `WithProject` stands around every page of a project, with what it says while the
 * project loads, when it is not there, and when the person may not open this page.
 *
 * In a file of its own, apart from the project's home: every page of a project loads this one, and with the home it loaded all that the home
 * shows, about half of its own code again (#2286).
 */
import { useContext, useEffect, useMemo, useRef, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { ArrowLeft } from 'lucide-react'
import NotFoundPage from '../../shell/NotFoundPage'
import { useFlagOffByDefault } from '../../shell/flags'
import { PageHomeContext } from '../../shell/page-home'
import { useCurrentOrg, type CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { useNow } from '../../shell/use-now'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { RightsNote } from '../components/RightsNote'
import { documentLoading, ProjectPlaceholder, PublishFrame, type DocumentLoadingProps } from '../components/project-frame-context'
import { standardChanged } from '../checks/id-style'
import { SPECS_PAGE } from '../components/SpecsScreen'
import { useChangedSettings } from '../hooks/use-changed-settings'
import { browser, keepAsking, REOPENS_MS } from '../hooks/use-comes-back'
import { useMissedReads } from '../hooks/use-missed-reads'
import { useSpecsNotices } from '../hooks/use-notices'
import { RightsHold, useOwnRights } from '../hooks/use-own-rights'
import { type SpecsClient, useProjectAccess, useSpecsProject } from '../hooks/useSpecsProject'
import { GUEST_PAGES, LIVE_TEXT_PAGES, OpenPagesContext, PART_PAGES, PART_PAGES_IN_DEPTH, SpecsPageContext } from '../areas/places'
import { addressOfNewKey, projectPath, searchPath, specsHomePath } from '../paths'
import { seesLess } from '../permissions'
import { useSearchShortcut } from '../search/search-shortcut'
import { SpecsSearchBar } from '../search/SearchBox'
import { specsProblem } from '../specs-errors'

/** How often an open project home reads its lists again when no event came (and on focus). */
export const PROJECT_REFRESH_MS = 60_000

/** The place of the bar, whose keys for the search work already. A search box would go again when the project is there, with what was typed in it. */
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
  const placeholder = useContext(ProjectPlaceholder)
  if (placeholder && !problem) return placeholder
  if (!problem) return <LoadingBelowBar orgSlug={orgSlug} projectKey={projectKey} />
  return (
    <div className={SPECS_PAGE}>
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
        <nav aria-label={t('specs.project.breadcrumb')}>
          <ShellLink href={specsHomePath(orgSlug)} className="inline-flex items-center gap-1.5 text-label-sm font-medium text-muted-foreground hover:text-accent"><ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />{t('specs.project.home.title')}</ShellLink>
        </nav>
        <div className="w-full min-w-0 empty:hidden sm:w-80"><SpecsSearchBar embedded /></div>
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
  useMissedReads()
  useProjectAccess(org.orgId, state.status === 'ready' && !isLiveText ? state.project.id : null, () => void rights.check())
  const projectId = state.status === 'ready' ? state.project.id : null
  const { isHeld, hasWords } = rights
  const shownRights = state.status === 'ready' ? state.project.allowed.join() : ''
  const hold = useMemo(() => ({ isHeld, hasWords, shown: shownRights }), [isHeld, hasWords, shownRights])
  // what is inserted and checked in a document goes by the writing standard as it is now, also when a colleague changes it meanwhile
  useChangedSettings(org.orgId, projectId, ['specs.writing_standard.updated'], () => {
    if (projectId) standardChanged(org.orgId, projectId, client)
  })
  // Guests and people with access to part of the project can only open certain pages.
  const inDepth = useFlagOffByDefault('specs.full_depth', org.orgId)
  const pages = state.status === 'ready' && seesLess(state.project) ? (state.project.guest ? GUEST_PAGES : inDepth === 'off' ? PART_PAGES : PART_PAGES_IN_DEPTH) : null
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
  // who is taken out of the project loses its pages too: a document may answer so before anything says it of the project, and with the
  // document goes the connection that would have told
  const home = useMemo(() => (name === null ? null : { href: address, name, lookAgain: () => void look() }), [address, name, look])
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
        <RightsHold.Provider value={hold}>
          {render(org, state.project, { reload: () => (isLiveText && rights.hasWords() ? rights.renew(false) : reload()), replace })}
        </RightsHold.Provider>
        <RightsNote rights={rights} />
      </OpenPagesContext.Provider>
    </PageHomeContext.Provider>
  )
}
