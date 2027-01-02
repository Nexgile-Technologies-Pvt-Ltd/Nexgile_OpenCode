/**
 * The workspace page `/o/:orgSlug/agents/w/:workspaceId` (WEB-05 step 2): the shared app on a cloud workspace's
 * runner, through the platform's gateway.
 *
 * 1. The platform connector (`host/connectors/platform.ts`) reads the workspace, starts it when stopped and waits for
 *    it to run; meanwhile WEB-04's start-up view shows the platform phase. A workspace this person may not open (none,
 *    another organisation's, an admin's `manage` row) is the not-found page, and no WebSocket is opened.
 * 2. Once running, the page makes the web host once (`createWebHost` with a `CloudRpcClient`) and connects. The
 *    start-up view's checkout phase uses that same client, and stays on screen until every repository is there, or the
 *    person presses Open workspace. Whether a repository is trusted is asked in the app (RUN-05 queues threads until
 *    then). With `?returnTo=` (HND-02's Run in cloud, a new workspace or one whose repository is not trusted yet) the
 *    view waits for trust too; then the person goes back there, once, and the shared app does not open (`trust-return.ts`).
 * 3. The shared app mounts on that host (`WorkspaceAppPage` with `host`). A link to a screen takes precedence,
 *    then the last selected chat, then the main repository's project. The switcher lists the organisation's workspaces with
 *    Account and Sign out.
 * 4. `ConnectionWatch` handles every close of the connection by its code; its screens are drawn over the app.
 * 5. The person's role (`myAccess`) goes to the shared app as `workspaceAccess`. A viewer gets the "View only" banner
 *    above the app; a change the app still sends is refused (`FORBIDDEN_ROLE`, a toast from the web host). The
 *    watch reads the workspace again on every reconnect: a changed role redraws the banner, and once the shared app
 *    runs, loads the page again so its screens get the new role too.
 *
 * 6. When the preferences name no time zone, the time zone notice offers the browser's unless it is the workspace's,
 *    once per workspace (WEB-12, `TimeZoneNotice`), to the workspace's owner (the runner takes its preferences from
 *    nobody else), not in a creation's tab.
 *
 * 7. While the workspace's disk is full, a notice says that no chat, thread or upload starts (RUN-09, `DiskFullNotice`).
 *
 * `document.title` is `<workspace name> · <organisation name>`.
 *
 * `/o/:orgSlug/agents/w/:workspaceId/creation` is the same page with `view="creation"` (`WorkspaceCreationPage`): a
 * creation's own tab (WEB-09's Open in browser). Steps 1, 2 and 4 are the same; it opens the creation as soon as the
 * runner answers (no first screen and no wait for trust, since a creation runs nothing), and the creation's view
 * names the tab.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { leavePageKeeping, leavePageOnPurpose } from '@nexgile/app-ui/shared/page-leave'
import { memberAllows, type PlatformApiError, type Workspace } from '@nexgile/platform-client'
import { CloudRpcClient } from '../../host/connectors/cloud-client'
import { ConnectionWatch, type WatchDeps, type WatchSnapshot } from '../../host/connectors/connection-watch'
import { CloudConnectError, connectToCloudWorkspace, type CloudConnectStatus } from '../../host/connectors/platform'
import { createWebHost, type WebHost } from '../../host/create-web-host'
import { hostFeatureFlags } from '../../host/feature-flags'
import { roleChanged, standingKey, workspaceAccessOf } from '../../host/shared-app-host'
import * as storage from '@/lib/local-storage'
import { restWhenLeft } from '../../last-use'
import { mayRest } from './page-rest'
import { webCrashReporter, webLogger } from '../../host/shell-host'
import WorkspaceAppPage, { pickRunnerWorkspace } from '../../pages/WorkspaceAppPage'
import { Notice, PrimaryButton } from '../../pages/page-parts'
import { ErrorScreen } from '../../shell/ErrorScreen'
import { LoadingScreen } from '../../shell/LoadingScreen'
import NotFoundPage from '../../shell/NotFoundPage'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { settingsPath } from '../../settings/registry'
import { currentReturnTo, returnToFromQuery, signInPathFor } from '../../shell/return-to'
import { workspaceVisibility } from '../../shell/router'
import type { ShellPageProps } from '../../shell/routes'
import { sessionStore } from '../../shell/session'
import { ShellFrame } from '../../shell/ShellFrame'
import { ShellHeaderEnd } from '../../shell/ShellHeaderEnd'
import { useWholeTitle } from '../../shell/titles'
import { agentsProblem, type AgentsProblem } from './agents-errors'
import { pullRequestReview } from '../review/PullRequestReview'
import { ClosedOr } from '../repository-rights/ClosedForYou'
import { hostOwnUse } from '../../budgets/OwnUse'
import { answerHandoffs } from './answer-handoffs'
import { threadMachines } from '../threads/ThreadMachine'
import { hostAllWork } from '../all-work/waiting'
import { CoworkTours } from '../tours'
import { hostOverviews } from './cowork-places'
import { hostTalk, useMayTalk } from '../../talk/host'
import { hostCompanyMap } from '../data/host-company-map'
import { hostDatabases } from '../data/host-databases'
import { hostComputers } from '../computers/host-computers'
import { hostChatShares } from '../shared/host-chat-shares'
import { hostRules } from '../../rule-sets/host-rules'
import { hostBrowserSignIns } from '../browser-sign-ins/host'
import { hostComputer } from '../chat-moves/host-computer'
import { workspacePreviews } from '../previews/ShareApp'
import { hostPublishing } from '../published/host-publishing'
import { BesideEditor } from '../web-editor/BesideEditor'
import { mayHaveEditor, workspaceWebEditor } from '../web-editor/web-editor'
import { workspaceComputerEditor } from '../tunnels/computer-editor'
import { OnYourComputerQuestion } from '../tunnels/OnYourComputerQuestion'
import { agentsGonePath, agentsPath, mayInWorkspace, workspacePath } from './agents-model'
import { firstScreenRoute, hasAppRoute, hrefWithRoute, projectsOf } from './first-screen'
import { isWorkspaceStatus } from './startup-phases'
import { DiskFullNotice } from './DiskFullNotice'
import { MachineEndsNotice } from './MachineEndsNotice'
import { NewerEnvironmentNotice } from './WorkspaceEnvironment'
import { TimeZoneNotice } from './TimeZoneNotice'
import { mayKeepTimeZone } from './timezone-notice'
import { createWorkspaceMenu } from './workspace-menu'
import { finishHomeChat, HomeChat, useHomeChatEntry } from './HomeChat'
import { takeChatConnection } from './chat-launch'
import { forgetTrustReturn, goBackAfterTrust, useTrustReturn } from './trust-return'
import { WorkspaceStartup } from './WorkspaceStartup'
import { workspacesStoreFor } from './workspaces-store'
import { hostSourceSignIns } from '../source-sign-ins/host-source-sign-ins'
import { hostTaskStarts } from '../tasks/host-task-starts'
import { keepWorkspaceDictation, workspaceDictation } from '../../dictation/host'

/**
 * The start the page asked for was refused: the environment runs as many runners as it may (OPS-13), or a limit of the plan
 * is reached. The start-up view says which (an alert). Starts that are turned off have a notice of their own.
 */
function refusedStartProblem(error: PlatformApiError | null | undefined): AgentsProblem | null {
  if (!error || error.code === 'feature_disabled') return null
  const problem = agentsProblem(error, { onWorkspace: true })
  return problem.silent ? null : problem
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Phase = 'loading' | 'notFound' | 'startup' | 'app'

const IDLE_WATCH: WatchSnapshot = { screen: 'none', lastCloseCode: null, workspace: null, closesInRow: 0, wakingAfter: null, refusedStart: null }
const noWatch = () => () => {}

const log = (message: string, detail?: unknown) => (detail === undefined ? webLogger.info(message) : webLogger.info(message, detail))

/** Development and test builds also keep the watch's crash reports here, so end-to-end tests can count them. */
export const WORKSPACE_REPORTS_GLOBAL = '__nexgileWorkspaceReports'
const keepReports = import.meta.env.DEV || import.meta.env.MODE === 'test'

/** The web `CrashReporter`, as the connection watch reports to it. */
const watchCrash: NonNullable<WatchDeps['crash']> = {
  captureException(error, context) {
    if (keepReports) {
      const kept = window as unknown as Record<string, Array<{ message: string; tags: Record<string, string> }> | undefined>
      ;(kept[WORKSPACE_REPORTS_GLOBAL] ??= []).push({ message: error instanceof Error ? error.message : String(error), tags: { ...context?.tags } })
    }
    webCrashReporter.captureException(error, context)
  },
  addBreadcrumb: crumb => webCrashReporter.addBreadcrumb(crumb),
}

/** The page's own words over the shared app: announced, with the focus on Retry when there is one, else on the words. */
function Overlay({ children, kind }: { children: ReactNode; kind: string }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (box.current && !box.current.contains(document.activeElement)) box.current.focus()
  }, [])
  return (
    // Above the shared app's title bar buttons (z-index 51), below its dialogs
    <div ref={box} tabIndex={-1} className="absolute inset-0 z-dropdown flex items-center justify-center bg-background/85 px-4 font-sans text-foreground outline-none backdrop-blur-sm" data-workspace-overlay={kind}>
      {children}
    </div>
  )
}

function StatusOverlay({ kind, title, description, onRetry }: { kind: string; title: string; description?: string; onRetry?: () => void }) {
  const { t } = useTranslation()
  const retry = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (onRetry) retry.current?.focus()
  }, [onRetry])
  return (
    <Overlay kind={kind}>
      <div className="flex max-w-md flex-col items-center gap-3 text-center">
        <div role="status" aria-live="polite" className="flex flex-col items-center gap-1">
          <p className="text-label-lg font-semibold">{title}</p>
          {description && <p className="text-label-sm text-foreground/70">{description}</p>}
        </div>
        {onRetry && (
          <PrimaryButton ref={retry} onClick={onRetry}>{t('web.shell.retry')}</PrimaryButton>
        )}
      </div>
    </Overlay>
  )
}

/** Step 5: a viewer's banner above the shared app, announced once when the page shows it. */
function ViewOnlyBanner() {
  const { t } = useTranslation()
  return (
    <div role="status" data-view-only="" className="flex shrink-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 border-b border-border bg-background px-4 py-1.5 font-sans text-label-sm text-foreground">
      <p className="font-semibold">{t('cloud.workspace.viewOnly')}</p>
      <p className="text-foreground/75">{t('cloud.workspace.viewOnlyDescription')}</p>
    </div>
  )
}

/**
 * While the page's own words cover the app (`covered`), the app is inert: no key and no screen reader reaches what cannot
 * be seen. Whoever wrote in it writes on where they were once it is back. `isolate` keeps its top bar under the words.
 */
function AppBox({ children, covered }: { children: ReactNode; covered: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = box.current
    if (!element || !covered) return
    const focused = element.contains(document.activeElement) ? document.activeElement : null
    element.inert = true
    // The app's shortcuts listen on the window, where `inert` does not count
    element.toggleAttribute('data-app-covered', true)
    return () => {
      element.inert = false
      element.toggleAttribute('data-app-covered', false)
      if (focused instanceof HTMLElement && focused.isConnected) focused.focus()
    }
  }, [covered])
  return <div ref={box} className="relative isolate min-h-0 flex-1">{children}</div>
}

export interface WorkspacePageProps extends ShellPageProps {
  /** The whole shared app, or one creation in a tab of its own (the `/creation` route). */
  view?: 'app' | 'creation'
}

export default function WorkspacePage({ params, view = 'app' }: WorkspacePageProps) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const workspaceId = params.workspaceId ?? ''
  const validId = UUID.test(workspaceId)
  const [phase, setPhase] = useState<Phase>(validId ? 'loading' : 'notFound')
  const [status, setStatus] = useState<CloudConnectStatus | null>(null)
  const [workspace, setWorkspace] = useState<Workspace | null>(null)
  const [host, setHost] = useState<WebHost | null>(null)
  const [watch, setWatch] = useState<ConnectionWatch | null>(null)
  const [connected, setConnected] = useState(false)
  const creation = view === 'creation'
  const visible = useSyncExternalStore(workspaceVisibility.subscribe, workspaceVisibility.isActive)
  const [wantApp, setWantApp] = useState(creation)
  // HND-02: Run in cloud sent the person here to trust the repositories, and has them back then
  const addressBackTo = useTrustReturn()
  const backTo = creation ? null : addressBackTo
  // What the page was first opened for: the connection is made once, whatever a later visit comes for
  const [cameForTrust] = useState(() => returnToFromQuery() !== '/')
  const store = useMemo(() => workspacesStoreFor(org.orgId), [org.orgId])

  // 1 and 2: the connector, then the host and its watch
  useEffect(() => {
    if (!validId) return
    const controller = new AbortController()
    let created: WebHost | null = null
    let made: ConnectionWatch | null = null
    let stopListening: (() => void) | null = null
    const remember = (ws: Workspace) => {
      store.upsert(ws)
      setWorkspace(ws)
    }
    const connect = async () => {
      // Let a discarded StrictMode effect exit before taking sole ownership of the live socket.
      await Promise.resolve()
      if (controller.signal.aborted) return
      const prepared = !creation && !cameForTrust ? takeChatConnection(org.orgId, workspaceId) : undefined
      if (prepared) {
        remember(prepared.workspace)
        created = prepared.host
      } else {
        const conn = await connectToCloudWorkspace({
          orgId: org.orgId,
          workspaceId,
          signal: controller.signal,
          client: platform,
          onWorkspace: remember,
          onStatus: (next) => {
            log(`[cloud-connect] ${next.kind}${next.kind === 'starting' ? ` (${next.state})` : next.kind === 'failed' ? ` (${next.code})` : ''}`)
            setStatus(next)
            setPhase(current => (current === 'loading' ? 'startup' : current))
          },
        })
        if (controller.signal.aborted) return
        remember(conn.workspace)
        created = createWebHost(conn, { createClient: (url, options) => new CloudRpcClient(url, options) })
      }
      made = new ConnectionWatch({
        client: created.client as CloudRpcClient,
        platform,
        orgId: org.orgId,
        workspaceId,
        crash: watchCrash,
        log,
        onWorkspace: remember,
      })
      setHost(created)
      setWatch(made)
      if (prepared) {
        // The personal runner was already validated, selected and used for this exact chat.
        setConnected(true)
        setPhase('app')
        return
      }
      stopListening = created.client.onConnectionStateChanged((state) => {
        if (state.status !== 'connected') return
        setConnected(true)
        stopListening?.()
        stopListening = null
      })
      setPhase(current => (current === 'loading' ? 'startup' : current))
      created.client.connect()
    }
    void connect().catch((error: unknown) => {
      if (controller.signal.aborted) return
      if (error instanceof CloudConnectError && error.code === 'not_found') {
        log('[cloud-connect] not found', error.message)
        setPhase('notFound')
        return
      }
      // The connector only ends with not_found or an abort; anything else is a bug worth a report
      webCrashReporter.captureException(error, { tags: { area: 'workspace' } })
      setPhase('notFound')
    })
    return () => {
      controller.abort()
      stopListening?.()
      made?.dispose()
      created?.dispose()
    }
  }, [org.orgId, workspaceId, validId, store, creation, cameForTrust])

  const watchSnap = useSyncExternalStore(watch?.subscribe ?? noWatch, watch?.getSnapshot ?? (() => IDLE_WATCH), watch?.getSnapshot ?? (() => IDLE_WATCH))
  const screen = watchSnap.screen

  useEffect(() => {
    if (!visible && watch && connected) return watch.letRest()
  }, [visible, watch, connected])

  // A tab that somebody left open would keep the machine running for as long as it is open. An agent at work keeps it connected: somebody may watch
  useEffect(() => {
    if (visible && watch && connected && host) return restWhenLeft(() => watch.letRest(), () => mayRest(host))
  }, [visible, watch, connected, host])

  // The watch's screens that leave the page. Not found once the shared app has run: a page load, so the not-found
  // page draws without the shared app's styles (and the connector checks the workspace again)
  const appRan = phase === 'app'
  // (as the app's own page loads, so the terminal does not ask "Leave site?" for them: page-leave.ts)
  useEffect(() => {
    if (!visible) return
    if (screen === 'signIn') leavePageOnPurpose(() => window.location.assign(signInPathFor(currentReturnTo())))
    else if (screen === 'gone') leavePageOnPurpose(() => window.location.assign(agentsGonePath(org.slug)))
    else if (screen === 'notFound' && appRan) leavePageOnPurpose(() => window.location.reload())
  }, [visible, screen, org.slug, appRan])

  // A creation's tab is named by the creation once it shows
  const namedByCreation = creation && phase === 'app'
  const name = workspace?.name ?? watchSnap.workspace?.name
  useWholeTitle(visible && name && !namedByCreation ? `${name} · ${org.name}` : null)

  const memberId = useSyncExternalStore(sessionStore.subscribe, () => sessionStore.snapshot().session?.user.id)
  const sessionScope = memberId ? `cloud/${org.orgId}/${memberId}/${workspaceId}` : undefined

  useEffect(() => {
    if (!appRan || !connected || !host || creation || !memberId || !workspace?.cowork || workspace.owner.userId !== memberId) return
    const controller = new AbortController()
    void import('./chat-books').then(({ watchTaskReply }) =>
      watchTaskReply(host, memberId, org.orgId, workspacePath(org.slug, workspaceId), controller.signal),
    ).catch(() => { /* The original result is always available in the workspace. */ })
    return () => controller.abort()
  }, [appRan, connected, host, creation, memberId, workspace?.cowork, workspace?.owner.userId, org.orgId, org.slug, workspaceId])

  // 3: the first screen, then the shared app (once the runner answered)
  useEffect(() => {
    if (!visible || !wantApp || !connected || !host || phase === 'app') return
    let cancelled = false
    const open = async () => {
      // A creation or a link to a particular screen already has its destination.
      if (creation || hasAppRoute(window.location.search)) {
        setPhase('app')
        return
      }
      try {
        const [status, runnerWorkspaces] = await Promise.all([
          host.client.invoke(RPC_CHANNELS.cloudWorkspace.GET_STATUS),
          host.api.getWorkspaces(),
        ])
        if (cancelled || !workspaceVisibility.isActive()) return
        const runnerWorkspaceId = pickRunnerWorkspace(runnerWorkspaces, window.location.search)
        // Leave the URL unpinned so the app can restore the last chat after checking it against the live session list.
        if (runnerWorkspaceId && sessionScope && storage.get<string | null>(storage.KEYS.lastSelectedSessionId, null, storage.sessionSelectionKey(runnerWorkspaceId, sessionScope))) {
          setPhase('app')
          return
        }
        const projects = runnerWorkspaceId ? projectsOf(await host.api.getProjects(runnerWorkspaceId)) : []
        const route = firstScreenRoute({ search: window.location.search, workspace, repositories: isWorkspaceStatus(status) ? status.repositories : null, projects })
        if (route && !cancelled && workspaceVisibility.isActive()) window.history.replaceState(window.history.state, '', hrefWithRoute(window.location.href, route))
      } catch (error) {
        // Without the runner's answers the shared app opens on its own first screen
        log('[cloud-connect] first screen not found', error instanceof Error ? error.message : error)
      }
      if (!cancelled) setPhase('app')
    }
    void open()
    return () => {
      cancelled = true
    }
  }, [visible, wantApp, connected, host, phase, workspace, creation, sessionScope])

  // 5: the role and the rights, as the platform last answered them here; a change after the shared app ran loads the page again
  const knownWorkspace = workspace ?? watchSnap.workspace
  const access = workspaceAccessOf(knownWorkspace?.myAccess)
  const standing = standingKey(knownWorkspace)
  const mountedAccess = useRef<string | null>(null)
  useEffect(() => {
    if (phase !== 'app') return
    if (mountedAccess.current === null) {
      mountedAccess.current = standing
      return
    }
    if (roleChanged(mountedAccess.current, standing, knownWorkspace !== null)) {
      log(`[cloud-connect] the role changed (${mountedAccess.current || 'none'} to ${standing || knownWorkspace?.myAccess || 'none'}): loading the page again`)
      void leavePageKeeping(() => window.location.reload())
    }
  }, [phase, standing, knownWorkspace])

  // WEB-08: the runner names a cloud browser's holder by the platform user id
  const chat = useHomeChatEntry()
  // WEB-08: the organisation's switches for the terminal and the browser (OPS-16)
  const featureFlags = useMemo(() => hostFeatureFlags(org.orgId), [org.orgId])
  // SAG-03: a skill page publishes to this organisation's Skills Library, for people who may publish
  const libraryOrganisation = useMemo(() => (memberAllows(org, 'skills.publish') ? { id: org.orgId, name: org.name } : undefined), [org])
  const useAnswerHandoffs = useMemo(() => answerHandoffs({ orgId: org.orgId, slug: org.slug, who: org }), [org])
  // PRQ-1: what the automatic review found, on the cards of pull requests
  const PullRequestReview = useMemo(() => pullRequestReview({ orgId: org.orgId, who: org }), [org])
  const taskStarts = useMemo(() => hostTaskStarts({ orgId: org.orgId, orgSlug: org.slug, workspaceId }), [org.orgId, org.slug, workspaceId])
  // CTL-12: how much is left of the person's budget, and what a chat costs of it
  const ownUse = useMemo(() => hostOwnUse({ orgId: org.orgId, slug: org.slug, workspaceId }), [org.orgId, org.slug, workspaceId])
  // EVR-3: dictation at the workspace's own connections
  const dictation = useMemo(() => workspaceDictation(org.orgId, access), [org.orgId, access])
  useEffect(() => keepWorkspaceDictation(org.orgId, dictation), [org.orgId, dictation])
  // MCH-1: the machines that its threads have for themselves
  const ofThreads = useMemo(() => threadMachines({ client: platform, orgId: org.orgId, workspaceId }), [org.orgId, workspaceId])
  // CTL-7: signing in to its sources with an account of one's own
  const sourceSignIns = useMemo(() => hostSourceSignIns({ client: platform, orgId: org.orgId, workspaceId }), [org.orgId, workspaceId])
  // WIS-4: the databases that its chats ask
  const mayAsk = memberAllows(org, 'data.ask')
  const databases = useMemo(() => hostDatabases({ client: platform, orgId: org.orgId, slug: org.slug, workspaceId, mayAsk }), [org.orgId, org.slug, workspaceId, mayAsk])
  // USE-2: what a chat asked the company map on a computer, before it came here
  const companyMap = useMemo(() => hostCompanyMap({ orgId: org.orgId, slug: org.slug, userId: memberId }), [memberId, org.orgId, org.slug])
  // SHW-4: one of its chats for people who have no place in it. In a personal space there is nobody to share with
  const mayShare = !org.personal && mayInWorkspace(knownWorkspace, 'cowork.threads.start')
  const chatShares = useMemo(() => hostChatShares({ client: platform, orgId: org.orgId, orgSlug: org.slug, orgName: org.name, workspaceId, mayShare }), [mayShare, org.orgId, org.name, org.slug, workspaceId])
  // CTL-6: what sets of rules say to it
  const rules = useMemo(() => hostRules({ orgId: org.orgId, orgName: org.name, workspaceId }), [org.orgId, org.name, workspaceId])
  // CLI-8: the list of all chats and threads
  const allWork = useMemo(() => hostAllWork(org.orgId, org.slug), [org.orgId, org.slug])
  // LST-6: the pages that go over all workspaces
  const overviews = useMemo(() => hostOverviews(org), [org])
  // EVR-4: a talk about one of its chats
  const mayTalk = useMayTalk()
  const talk = useMemo(() => hostTalk(org.slug, workspaceId, mayTalk), [org.slug, workspaceId, mayTalk])
  // CLI-7: the person's own computers whose folders their chats may use
  const ownComputers = useMemo(() => hostComputers({ client: platform, orgId: org.orgId, slug: org.slug }), [org.orgId, org.slug])
  // SHW-2: the apps that it shares
  const previews = useMemo(() => workspacePreviews({ client: platform, orgId: org.orgId, orgName: org.name, isPersonal: org.personal, userId: memberId, workspaceId }), [memberId, org.orgId, org.name, org.personal, workspaceId])
  // SHW-3: its creations at an address
  const mayPublish = mayInWorkspace(knownWorkspace, 'cowork.files.change')
  const publishing = useMemo(() => hostPublishing({ orgId: org.orgId, orgSlug: org.slug, workspaceId, isAllowed: mayPublish }), [mayPublish, org.orgId, org.slug, workspaceId])
  // CLI-6: its chats go on at the person's computer
  const computer = useMemo(() => hostComputer({ client: platform, orgId: org.orgId, orgSlug: org.slug, workspaceId }), [org.orgId, org.slug, workspaceId])
  // SHW-9: a sign-in of its browser for the whole organisation
  const isManager = memberAllows(org, 'org.update')
  const browserSignIns = useMemo(() => hostBrowserSignIns({ client: platform, orgId: org.orgId, orgName: org.name, isManager }), [org.orgId, org.name, isManager])
  // SHW-6: the editor in the browser
  const mayEdit = mayHaveEditor(access, knownWorkspace?.myRights)
  const webEditor = useMemo(() => workspaceWebEditor({ client: platform, orgId: org.orgId, workspaceId, isAllowed: mayEdit }), [org.orgId, workspaceId, mayEdit])
  // CLI-4: the editor on the person's own computer
  const computerEditor = useMemo(() => workspaceComputerEditor({ client: platform, orgId: org.orgId, isAllowed: mayEdit }), [org.orgId, mayEdit])
  const openApp = useCallback(() => {
    // Whoever opens the workspace here stays in it: a reload does not send them back
    if (backTo) forgetTrustReturn()
    setWantApp(true)
  }, [backTo])
  const onReady = useCallback((personalReady: boolean) => {
    if (!visible || !workspaceVisibility.isActive()) return
    if (backTo) goBackAfterTrust(backTo)
    // Both the platform and the runner confirmed there is no checkout to resolve.
    else if (personalReady) setPhase('app')
    else setWantApp(true)
  }, [backTo, visible])
  const retry = useCallback(() => watch?.retry(), [watch])

  const workspaceMenu = useMemo(() => {
    const menu = createWorkspaceMenu({
      orgId: org.orgId,
      orgSlug: org.slug,
      who: org,
      currentId: workspaceId,
      store,
      accountHref: '/account',
      signOut: () => void sessionStore.signOut(),
    })
    menu.sessionScope = sessionScope
    menu.onSessionShown = sessionId => finishHomeChat(workspacePath(org.slug, workspaceId), sessionId)
    return menu
  }, [org, workspaceId, store, sessionScope])

  // CTL-5: or closed for this person, because of a repository that they may not read at its Git host
  if (phase === 'notFound' || (screen === 'notFound' && !appRan)) return <ClosedOr orgId={org.orgId} slug={org.slug} workspaceId={workspaceId}><NotFoundPage /></ClosedOr>

  // A retained workspace has a live app and may have another session selected.
  // Keep its host mounted until the private chat has its own session address.
  const pending = !creation && chat && memberId
    ? <HomeChat key={chat.request.key} chat={chat} slug={org.slug} orgId={org.orgId} userId={memberId} />
    : null

  const startupRunner = connected ? host?.client ?? null : null
  const disabled = status?.kind === 'failed' && status.code === 'feature_disabled'

  const wakingTitle = t(watchSnap.wakingAfter === 'sleep' ? 'cloud.connect.waking' : 'cloud.connect.starting')
  const overlay = (() => {
    switch (screen) {
      case 'waking':
        return phase === 'app' ? <StatusOverlay kind="waking" title={wakingTitle} description={t(watchSnap.wakingAfter === 'sleep' ? 'cloud.connect.wakingDescription' : watchSnap.wakingAfter === 'crash' ? 'cloud.connect.crashedDescription' : 'cloud.connect.startingDescription')} /> : null
      case 'wakingSlow':
        return <StatusOverlay kind="waking-slow" title={wakingTitle} description={t('cloud.connect.wakingSlow')} onRetry={retry} />
      case 'limited':
        return <StatusOverlay kind="limited" title={t('cloud.connect.limited')} description={t('cloud.connect.limitedDescription')} onRetry={retry} />
      case 'error':
        return (
          <Overlay kind="error">
            <ErrorScreen title={t('cloud.connect.lost')} message={t('cloud.connect.lostDescription', { code: watchSnap.lastCloseCode ?? '—' })} onRetry={retry} focusRetry />
          </Overlay>
        )
      case 'protocolError':
        return (
          <Overlay kind="protocol-error">
            <ErrorScreen title={t('cloud.connect.protocolError')} message={t('cloud.connect.protocolErrorDescription')} onRetry={() => window.location.reload()} focusRetry />
          </Overlay>
        )
      case 'capacity':
        return <StatusOverlay kind="capacity" title={t('cloud.capacity.full')} onRetry={retry} />
      case 'failed':
      case 'stopped':
      case 'line':
        return (
          <Overlay kind={screen}>
            <div className="max-h-full w-full max-w-3xl overflow-y-auto py-4">
              <WorkspaceStartup orgId={org.orgId} orgSlug={org.slug} who={org} workspaceId={workspaceId} onOpen={retry} onRunning={retry} startProblem={watchSnap.refusedStart && agentsProblem(watchSnap.refusedStart, { onWorkspace: true })} />
            </div>
          </Overlay>
        )
      case 'signIn':
      case 'gone':
      case 'notFound':
        return <Overlay kind="leaving"><LoadingScreen /></Overlay>
      default:
        return null
    }
  })()

  const current = workspace ?? store.find(workspaceId)
  const openingCowork = !creation && !!current?.cowork && current.repositories.length === 0 && current.state === 'running' && current.desiredState === 'running'
  if (phase === 'app' && host) {
    const sharedApp = (
      <WorkspaceAppPage
        connection={() => { throw new Error('the workspace page passes its host') }}
        host={host}
        cowork={openingCowork}
        connectingFallback={pending ? null : undefined}
        view={view}
        workspaceMenu={workspaceMenu}
        workspaceAccess={access}
        workspaceRights={knownWorkspace?.myRights}
        memberId={memberId}
        featureFlags={featureFlags}
        libraryOrganisation={libraryOrganisation}
        PullRequestReview={PullRequestReview}
        useAnswerHandoffs={useAnswerHandoffs}
        taskStarts={taskStarts}
        ownUse={ownUse}
        dictation={dictation}
        threadMachines={ofThreads}
        previews={previews}
        publishing={publishing}
        computer={computer}
        browserSignIns={browserSignIns}
        webEditor={creation ? undefined : webEditor.host}
        computerEditor={creation ? undefined : computerEditor.host}
        sourceSignIns={sourceSignIns}
        databases={databases}
        companyMap={companyMap}
        chatShares={chatShares}
        rules={rules}
        allWork={allWork}
        overviews={overviews}
        talk={talk}
        ownComputers={ownComputers}
      />
    )
    return (
      <div className="relative flex h-full w-full flex-col">
        {access === 'viewer' && <ViewOnlyBanner />}
        <DiskFullNotice runner={startupRunner} />
        {knownWorkspace && !creation && <MachineEndsNotice key={`ends-${knownWorkspace.id}`} workspace={knownWorkspace} orgId={org.orgId} />}
        {mayKeepTimeZone(access) && !creation && <TimeZoneNotice api={host.api} workspaceId={workspaceId} clock={workspace?.timeZone} />}
        {workspace && !creation && workspace.repositories.length > 0 && <NewerEnvironmentNotice key={workspace.id} workspace={workspace} orgId={org.orgId} orgSlug={org.slug} />}
        <div className="relative flex min-h-0 flex-1 flex-col" data-cowork-host="">
          <AppBox covered={overlay !== null || !!pending}>
            {creation ? sharedApp : <BesideEditor editor={webEditor} networkPath={memberAllows(org, 'org.update') ? settingsPath(org.slug, 'network') : null}>{sharedApp}</BesideEditor>}
          </AppBox>
          {!overlay && pending && <div className="absolute inset-0 z-10">{pending}</div>}
        </div>
        {knownWorkspace && !creation && <OnYourComputerQuestion editor={computerEditor} workspace={knownWorkspace} />}
        {overlay}
        {memberId && !creation && !overlay && !pending && <CoworkTours orgId={org.orgId} userId={memberId} />}
      </div>
    )
  }

  const startup = phase === 'loading' ? (
    <LoadingScreen label={t(openingCowork ? 'cloud.cowork.opening' : 'cloud.workspace.startup.loading')} />
  ) : (
    <div className={openingCowork ? 'h-full w-full' : 'flex w-full flex-col gap-4 px-4 py-5 font-sans text-foreground sm:px-8 sm:py-9'}>
      {!openingCowork && <a href={agentsPath(org.slug)} className="inline-flex min-h-9 items-center gap-2 self-start rounded-md text-label-sm font-medium text-accent underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
        <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
        {t('cloud.workspace.startup.allWorkspaces')}
      </a>}
      {disabled && <Notice>{t('web.flags.disabled')}</Notice>}
      <WorkspaceStartup orgId={org.orgId} orgSlug={org.slug} who={org} workspaceId={workspaceId} runner={startupRunner} onOpen={openApp} onReady={onReady} goesBack={backTo !== null} startProblem={refusedStartProblem(status?.kind === 'failed' ? status.refusedStart : null)} seen={workspace} />
    </div>
  )
  return (
    <div className="relative h-full w-full">
      {creation ? <ShellFrame headerEnd={<ShellHeaderEnd />}>{startup}</ShellFrame> : (
        <div className="h-full" hidden={!!pending}>{startup}</div>
      )}
      {pending}
      {overlay}
    </div>
  )
}

/** `/o/:orgSlug/agents/w/:workspaceId/creation`: a creation's own tab on the workspace's runner (WEB-09's Open in browser). */
export function WorkspaceCreationPage(props: ShellPageProps) {
  return <WorkspacePage {...props} view="creation" />
}
