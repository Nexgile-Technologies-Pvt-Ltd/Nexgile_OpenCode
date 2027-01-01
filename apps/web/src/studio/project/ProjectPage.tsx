/**
 * The page of a project, `/o/:orgSlug/studio/projects/:projectId` (STU-4): its title, its newest version, and the files in the view that
 * the address names (`views.ts`). When somebody saves a newer version, the page has it as soon as the person comes back to the window, and
 * a view that is live has it after a few seconds.
 */
import { lazyPart } from '@nexgile/ui/lazy-part'
import { serverNow } from '../../server-clock'
import { LoadingRows } from '../../shell/LoadingState'
import { Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Lock } from 'lucide-react'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { memberAllows, type StudioProgress } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { lookEvery } from '../../last-use'
import { RequestError } from '../../notifications/RequestError'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import { detailsOf, reasonOf } from '../../shell/errors'
import { flagsStore, useSetFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { PROJECT_BACK } from '../../pages/page-headings'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { useShellSearch } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { useShellTitle } from '../../shell/titles'
import { mayInProject } from '../access/access-words'
import { useEarly } from '../company-map/early'
import { useGap } from '../gaps'
import type { UndoHistory } from '../edit/edit-store'
import type { StudioClient } from '../home-store'
import type { AsFile } from '../notes/use-notes'
import { useOnce } from '../once'
import { studioPath, studioProjectPath, type ProjectView } from '../paths'
import { ALSO_VIEWS, newerWords, progressWords, useProgress } from '../progress/progress'
import { StepBar } from '../progress/StepBar'
import { Problem } from '../changes/parts'
import { studioProblem } from '../studio-errors'
import { useApps } from './apps'
import { checkFiles } from './check'
import { leadsNowhere } from './link'
import { ProjectMenu, type DialogAction, type ProjectAction } from './ProjectMenu'
import { ProjectStore, type OpenProject } from './project-store'
import { TitleOfView, titleOfView, useViewTitle } from './title'
import { VIEWS } from './views'

/** Read after the project: most projects have nothing to say there, and no lock. */
const OriginNote = lazyPart(() => import('../store/OriginNote').then(({ OriginNote: note }) => ({ default: note })), { isQuiet: true })
const LockBanner = lazyPart(() => import('../locks/LockBanner'))
const ProtectedNote = lazyPart(() => import('../branches/ProtectedNote'))
const BranchSwitch = lazyPart(() => import('../branches/BranchSwitch').then(({ BranchSwitch: button }) => ({ default: button })))
const ReadyNote = lazyPart(() => import('../skills/ready/ReadyNote').then(({ ReadyNote: note }) => ({ default: note })), { isQuiet: true })
/** CMP-5: what the project has of the company map, and what is newer there. */
const loadCompanyMapLine = () => import('../company-map/CompanyMapLine')
const CompanyMapLine = lazyPart(loadCompanyMapLine, { isQuiet: true })
const TextsNote = lazyPart(() => import('../texts/TextsNote').then(({ TextsNote: note }) => ({ default: note })), { isQuiet: true })

/** A package with more files is checked right after the page stands: 1,000 of them take 0.2 seconds, and nobody waits that long for the name of the project and what is newer for it. */
const CHECKED_AT_ONCE = 200
const STANDS_MS = 50

const LINK = 'inline-flex min-h-7 items-center gap-1.5 rounded-md px-1.5 text-label-sm font-medium text-secondary hover:bg-accent-tint hover:text-accent'

export interface OpenProjectViewProps {
  open: OpenProject
  view: ProjectView
  orgSlug: string
  mayEdit: boolean
  /** The person's role would let them change it, and their right on this project does not. */
  onlyLooks?: boolean
  /** The page of who may see it can be opened. */
  hasMembers?: boolean
  onReload(): Promise<void>
  onStep?(): void
  history: UndoHistory
  /** How far it is. Null while nobody knows. */
  progress?: StudioProgress | null
  menu?: ReactNode
  /** The branch that the page is about, and the way to the others. */
  branch?: ReactNode
  /** What is locked. */
  locks?: ReactNode
  note?: ReactNode
  asFile?: AsFile
}

export function OpenProjectView({ open, view, orgSlug, mayEdit, onlyLooks = false, hasMembers = false, onReload, onStep, history, progress = null, menu, branch, locks, note, asFile }: OpenProjectViewProps) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const { project, version, files } = open
  const apps = useApps(files)
  const [isStanding, setStanding] = useState(files.size <= CHECKED_AT_ONCE)
  // not a transition: that one goes before the parts of the header that come a moment later
  useEffect(() => {
    if (isStanding) return
    const soon = setTimeout(() => setStanding(true), STANDS_MS)
    return () => clearTimeout(soon)
  }, [isStanding])
  const checked = useMemo(() => (isStanding ? checkFiles(files, apps) : null), [isStanding, files, apps])
  const { View, label: nameOfView } = VIEWS[view]
  const title = titleOfView(t(nameOfView), project.title)
  useViewTitle(title)
  const isLinkBroken = leadsNowhere(view, useShellSearch())
  const by = project.updatedBy?.name
  const loading = <LoadingRows label={t('studio.project.loading')} className="p-4" data-view-loads="" />
  return (
    <>
      <header className="studio-head">
        <div className="studio-head-top">
          <ShellLink href={studioPath(orgSlug)} className={PROJECT_BACK}>
            <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />{t('studio.project.back')}
          </ShellLink>
          <nav aria-label={t('studio.project.views.label')} className="studio-also">
            {ALSO_VIEWS.map((name) => {
              const { label, icon: Icon, forEditors } = VIEWS[name]
              if (forEditors && !mayEdit) return null
              return (
                <ShellLink key={name} href={studioProjectPath(orgSlug, project.id, name)} aria-current={name === view ? 'page' : undefined} data-project-view={name}>
                  <Icon aria-hidden="true" className="size-4 shrink-0" />{t(label)}
                </ShellLink>
              )
            })}
          </nav>
          {menu}
        </div>
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-0.5">
          <h1 ref={heading} tabIndex={-1} dir="auto" className="min-w-0 text-[1.75rem] leading-tight font-semibold tracking-tight wrap-anywhere outline-none">{project.title}</h1>
          {branch}
          <p className="min-w-0 text-label-sm text-secondary wrap-anywhere">
            {progress && <span dir="auto" className="font-medium text-foreground" data-project-progress="">{[progressWords(t, progress), newerWords(t, progress)].filter(Boolean).join('. ')}. </span>}
            <span data-project-version={version}>{by ? t('studio.project.versionBy', { version, name: by, time: formatDateTime(project.updatedAt) }) : t('studio.project.version', { version, time: formatDateTime(project.updatedAt) })}</span>
            {onlyLooks && <span data-project-only-looks="">. {t('studio.access.onlyLooks')}</span>}
          </p>
          {project.access === 'people' && (
            <p className="inline-flex items-center gap-1.5 text-label-sm font-medium" data-project-shut="">
              <Lock aria-hidden="true" className="size-3.5 shrink-0 text-accent" />
              {hasMembers ? <ShellLink href={studioProjectPath(orgSlug, project.id, 'members')} className="text-accent hover:text-foreground">{t('studio.access.badge')}</ShellLink> : t('studio.access.badge')}
            </p>
          )}
        </div>
        <StepBar orgSlug={orgSlug} projectId={project.id} view={view} progress={progress} />
      </header>
      {/* On the page before the first lock, so that a screen reader says it when somebody locks the project meanwhile */}
      <div role="status" className="min-w-0 empty:sr-only" data-project-locks="">{locks}</div>
      {note}
      {isLinkBroken && <div className="px-3 pt-3 sm:px-4" data-link-broken=""><Notice tone="info">{t('studio.project.brokenLink')}</Notice></div>}
      {/* With a name of its own the view before goes at once: React would keep it while the next one is loaded, with what stood in its forms */}
      <Suspense key={view} fallback={loading}>
        <TitleOfView value={title}>
          {checked ? <View project={project} version={version} files={files} read={checked.read} findings={checked.findings} mayEdit={mayEdit} onReload={onReload} onStep={onStep} history={history} asFile={asFile} /> : loading}
        </TitleOfView>
      </Suspense>
    </>
  )
}

/** A branch that is deleted, and not the whole project (BLD-8). */
const deletedBranch = (error: unknown): { name: string; main: string } | null => (detailsOf(error).branch as { name: string; main: string } | undefined) ?? null

/** The project was deleted, maybe while the page was open: who may make projects can bring it back. */
export function DeletedProject({ error, orgSlug, onBringBack }: { error: unknown; orgSlug: string; onBringBack: (() => Promise<void>) | null }) {
  const { t } = useTranslation()
  const [problem, setProblem] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const { by, goneAt } = (detailsOf(error).deleted ?? {}) as { by?: { name?: string | null } | null; goneAt?: string }
  const branch = deletedBranch(error)
  // The daily job deletes it for good some time after this moment, and from this moment on nobody can bring it back
  const isOver = goneAt !== undefined && Date.parse(goneAt) <= serverNow()
  const failed = problem === null ? null : studioProblem(problem)
  useShellTitle(branch ? 'studio.branches.gone.title' : 'studio.project.deleted.title')
  // whoever deleted it here pressed a button that is gone with the project
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (isFocusLost()) heading.current?.focus()
  }, [])
  const bringBack = async () => {
    setBusy(true)
    setProblem(null)
    try {
      await onBringBack?.()
    } catch (caught) {
      setProblem(caught)
    }
    setBusy(false)
  }
  return (
    <div className="flex flex-col items-start gap-3" data-project-deleted="">
      <h1 ref={heading} tabIndex={-1} className="text-label-lg font-semibold outline-none">{branch ? t('studio.branches.gone.titleOf', { name: branch.name }) : t('studio.project.deleted.title')}</h1>
      <p className="max-w-xl text-label">{by?.name ? t('studio.project.deleted.by', { name: by.name }) : t('studio.project.deleted.bySomebody')} {isOver ? t('studio.project.deleted.over') : goneAt && t('studio.project.deleted.until', { time: formatDateTime(goneAt) })}</p>
      {failed && !failed.silent && <RequestError problem={failed} />}
      <div className="flex flex-wrap items-center gap-3">
        {onBringBack && !isOver && <SecondaryButton onClick={() => void bringBack()} disabled={busy}>{t('studio.project.deleted.bringBack')}</SecondaryButton>}
        {branch && <ShellLink href={studioProjectPath(orgSlug, branch.main, 'git')} className={LINK} data-to-main="">{t('studio.branches.gone.toMain')}</ShellLink>}
        <ShellLink href={studioPath(orgSlug)} className={LINK}>{t('studio.project.back')}</ShellLink>
      </div>
    </div>
  )
}

/** The heading of a page that has no project to name: without it a screen reader finds no beginning, and the focus has no place after a move. */
function NoProject() {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  return <h1 ref={heading} tabIndex={-1} className="text-label-lg font-semibold outline-none">{t('studio.project.notOpen')}</h1>
}

/** How often a live view looks for what others have saved. They should see each other's changes within five seconds. */
const LOOK_MS = 3_000
/** How often any other view asks whether the project is still there for the person, and what they may do in it: it changes within ten seconds. */
const RIGHTS_MS = 6_000

export default function ProjectPage({ projectId, view, client = platform }: { projectId: string; view: ProjectView; client?: StudioClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const store = useMemo(() => new ProjectStore(client, org.orgId, projectId), [client, org.orgId, projectId])
  // Of this project only, and gone with the page
  const history = useMemo<UndoHistory>(() => ({ past: [], future: [] }), [store]) // eslint-disable-line react-hooks/exhaustive-deps
  const { open, error, reading } = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  useEffect(() => {
    void store.read()
    const again = () => {
      if (document.visibilityState === 'visible') void store.read()
    }
    window.addEventListener('focus', again)
    document.addEventListener('visibilitychange', again)
    return () => {
      window.removeEventListener('focus', again)
      document.removeEventListener('visibilitychange', again)
    }
  }, [store])

  const hasAccess = useGap('org', org.orgId) && !org.personal
  const hasFiles = useGap('flw', org.orgId)
  /** The library, with the branches and the ready skills. */
  const hasLibrary = useGap('lib', org.orgId)
  const hasCompanyMap = useSetFlag('cloud.company_map', org.orgId) && (view === 'picture' || view === 'map')
  const early = useEarly(client, org.orgId, projectId, hasCompanyMap)
  const { value: far, again: lookHowFar } = useProgress(client, org.orgId, { project: projectId, version: open?.version, place: view })
  const progress = far?.projects[0] ?? null
  const { isLive, load } = VIEWS[view]
  // A failure here says nothing: the view asks again when it is shown, and tells the person then
  useEffect(() => void load().catch(() => undefined), [load])
  useEffect(() => {
    if (hasCompanyMap) void loadCompanyMapLine().catch(() => undefined)
  }, [hasCompanyMap])
  const [asked, setAsked] = useState<DialogAction | null>(null)
  const once = useOnce()
  useEffect(() => lookEvery(isLive ? LOOK_MS : RIGHTS_MS, () => {
    if (document.visibilityState === 'visible') void store.look(isLive === true)
  }), [store, isLive])

  const problem = error === null ? null : studioProblem(error)
  /** Whoever had it open was taken off its list: nobody sent them a link. */
  const wasOpen = useRef(false)
  if (open !== null) wasOpen.current = true
  const switchedOff = problem?.switchedOff === true
  useEffect(() => {
    if (switchedOff) void flagsStore.load(org.orgId)
  }, [switchedOff, org.orgId])
  if (switchedOff) return <FeatureDisabledPage flag="studio.enabled" />

  const may = (action: string) => open !== null && mayInProject(org, open.project, action)
  const branch = open?.project.branch ?? null
  // a protected branch is only read by those who may not release the project. The server refuses it all the same
  const isProtected = branch !== null && !branch.mayChange && may('studio.package.edit')
  const mayEdit = may('studio.package.edit') && !isProtected
  const isDeleted = reasonOf(error) === 'project_deleted'
  const actions: ProjectAction[] = [
    ...(may('studio.package.edit') ? ['describe'] as const : []), ...(mayEdit ? ['texts'] as const : []), ...(hasAccess ? ['members'] as const : []), ...(memberAllows(org, 'studio.project.create') ? ['copy'] as const : []),
    ...(hasFiles ? ['saveAsFile'] as const : []), ...(hasFiles && mayEdit ? ['takeIn'] as const : []), ...(may('studio.project.create') ? ['putIn', 'delete'] as const : []),
  ]
  const asFile: AsFile | undefined = hasFiles ? { save: () => setAsked('saveAsFile'), takeIn: mayEdit ? () => setAsked('takeIn') : null } : undefined
  const bringBack = async () => {
    const gone = deletedBranch(error)
    if (gone) await once(gone, (idempotencyKey) => client.call('studio.branches.bringBack', { params: { orgId: org.orgId, projectId: gone.main, branchId: projectId } }, { idempotencyKey }))
    else await client.call('studio.projects.bringBack', { params: { orgId: org.orgId, projectId } })
    await store.readAfter()
    // nobody could say it of a project that was deleted, and it has the same version now
    lookHowFar()
  }
  return (
    // From 50rem on the page is as high as the window and its parts scroll. In a low window, or a large one at 200 %, the
    // header with its views would leave no line for them: then the page keeps this height and scrolls as a whole
    <div className="flex min-h-full min-w-0 flex-col font-sans text-foreground min-[50rem]:h-full min-[50rem]:min-h-[36rem]" data-studio-project={projectId} data-ready={open && !isDeleted ? '' : undefined}>
      {isDeleted && <div className="p-4 sm:p-6"><DeletedProject error={error} orgSlug={org.slug} onBringBack={memberAllows(org, deletedBranch(error) ? 'studio.package.edit' : 'studio.project.create') ? bringBack : null} /></div>}
      {problem && !isDeleted && !problem.silent && (
        <div className="flex flex-col items-start gap-2 p-4 sm:p-6">
          {!open && <NoProject />}
          <Problem error={error} reading={reading} onRetry={() => void store.read()} isPage={!open && !wasOpen.current} beside={!open && <ShellLink href={studioPath(org.slug)} className={LINK}>{t('studio.project.back')}</ShellLink>} />
        </div>
      )}
      {!open && error === null && <LoadingRows label={t('studio.project.loading')} className="p-4 sm:p-6" />}
      {open && !isDeleted && (
        <OpenProjectView
          open={open} view={view} orgSlug={org.slug} mayEdit={mayEdit} onlyLooks={!mayEdit && !isProtected && memberAllows(org, 'studio.package.edit')} hasMembers={hasAccess} onReload={() => store.read()} onStep={lookHowFar} history={history} progress={progress} asFile={asFile}
          menu={<ProjectMenu client={client} orgId={org.orgId} orgSlug={org.slug} actions={actions} action={asked} onAction={setAsked} project={open.project} version={open.version} files={open.files} onChanged={() => store.readAfter()} />}
          branch={hasLibrary && branch && branch.count > 1 && <Suspense><BranchSwitch client={client} orgId={org.orgId} orgSlug={org.slug} projectId={projectId} view={view} branch={branch} /></Suspense>}
          locks={<>{isProtected && <Suspense><ProtectedNote name={branch.name} orgSlug={org.slug} projectId={projectId} isOnGit={view === 'git'} /></Suspense>}{hasAccess && open.project.locks && open.project.locks.length > 0 && (
            <Suspense>
              <LockBanner
                client={client} orgId={org.orgId} orgSlug={org.slug} projectId={projectId} locks={open.project.locks} mayUnlock={may('studio.project.lock')} mayAsk={mayEdit} isBeside={view === 'members'}
                onChanged={() => store.readAfter()}
              />
            </Suspense>
          )}</>}
          note={<>{mayEdit && (
            <Suspense>
              <OriginNote client={client} project={open.project} version={open.version} onTaken={() => store.readAfter()} />
              <TextsNote client={client} project={open.project} version={open.version} files={open.files} onTaken={() => store.readAfter()} />
              {hasLibrary && <ReadyNote client={client} projectId={open.project.id} version={open.version} />}
            </Suspense>
          )}{hasCompanyMap && <Suspense><CompanyMapLine client={client} project={open.project} version={open.version} isMap={view === 'map'} early={early} onReload={() => store.readAfter()} /></Suspense>}</>}
        />
      )}
    </div>
  )
}
