/**
 * The workspace page (WEB-01): the shared app (`packages/app-ui`) on one runner workspace.
 *
 * 1. A connector gives the runner connection (`host/connectors/`: the development server here,
 *    the platform's gateway in WEB-05).
 * 2. `createWebHost` builds the client API on it and connects. A refused or failed handshake
 *    shows `ErrorScreen` with Retry, which asks the connector again. A cloud workspace page (WEB-05)
 *    passes the host it already connected (`host`), so the page opens one connection, not two, and
 *    its own watch handles every close (`host/connectors/connection-watch.ts`).
 * 3. The workspace: the one in the address (`?ws=<slug>`, so a reload returns to it), else the
 *    only one (a cloud runner has one) or the first; with none, the shared app shows its own
 *    workspace creation. `switchWorkspace` tells the runner.
 * 4. Creations, previews and every other agent- or person-made document are drawn on the frames
 *    origin from here on (`host/frames.ts`, WEB-13).
 * 5. FND-03's `mountApp` installs the host (`window.electronAPI`), starts crash reports, and
 *    renders `AppRoot` into this page's element, with the web host's capabilities (no caption
 *    buttons, so no title-row insets) and the web logger and crash reporter. The app is a React
 *    root of its own, so the page hands it the i18n it reads itself (`usePageWording`,
 *    `wordingOf`): in a personal space the app's words are the personal ones (ADR 0014), and in every cloud workspace
 *    those of one (`cloudWorkspaceI18n`): what is "for all workspaces" on a computer is for this one here.
 * 6. Another workspace page is a full page load, so nothing of this runner survives it; the
 *    connection is closed when the page goes (`pagehide`).
 *
 * WEB-09: with `view="creation"` the same page is a creation's own tab (Open in browser): the
 * workspace is the query's `workspaceId` (the runner's workspace id), and the page mounts only the
 * creation's view (`mountArtifactWebView`) instead of the whole app.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { askUntilAnswered } from '@/lib/kept-read'
import type { AppHost, HostFeatureFlags, HostOrganisation, HostWorkspaceMenu, WorkspaceAccess } from '@/host/types'
import { mountApp } from '@/mount'
import { i18n } from '@nexgile/shared/i18n'
import { loadAppStrings } from '../app-strings'
import { connectRunner, RunnerConnectionError } from '../host/connection'
import { createWebHost, type RunnerConnection, type WebHost } from '../host/create-web-host'
import { createUnboundWebHost } from '../host/unbound'
import { installWebFrames } from '../host/frames'
import { bindAppDocument, currentPath, whenWorkspaceActive, workspaceVisibility } from '../shell/router'
import { sharedAppHost } from '../host/shared-app-host'
import '../cloud/agents/low-window.css'
import '../cloud/agents/large-letters.css'
import '../cloud/agents/workspace-print.css'
import { TopBarNotificationBell } from '../notifications/shell-parts'
import { webCrashReporter, webLogger } from '../host/shell-host'
import { ErrorScreen } from '../shell/ErrorScreen'
import { LoadingScreen } from '../shell/LoadingScreen'
import { cloudWorkspaceI18n, usePageWording, wordingOf } from '../shell/space-wording'

/** The workspace the page shows: the `ws` slug of the address, else the first. */
export function pickRunnerWorkspace(workspaces: ReadonlyArray<{ id: string; slug: string }>, search: string): string | null {
  const wanted = new URLSearchParams(search).get('ws')
  const match = wanted ? workspaces.find(workspace => workspace.slug === wanted || workspace.id === wanted) : undefined
  return (match ?? workspaces[0])?.id ?? null
}

/**
 * A creation tab's workspace: the query's `workspaceId`, when the runner has it (else null: the
 * creation's view then says the creation is not there).
 */
export function pickCreationWorkspace(workspaces: ReadonlyArray<{ id: string }>, search: string): string | null {
  const wanted = new URLSearchParams(search).get('workspaceId')
  return wanted && workspaces.some(workspace => workspace.id === wanted) ? wanted : null
}

type PageState =
  | { phase: 'connecting' }
  | { phase: 'failed'; message: string }
  | { phase: 'mounted' }

export interface WorkspaceAppPageProps {
  /** Pass null when the parent already displays the pending turn over the app. */
  connectingFallback?: ReactNode
  /** Keep one loading message while the personal app connects and mounts. */
  cowork?: boolean
  /** The connection to use; asked again on each Retry. Unused with `host`. */
  connection: (() => RunnerConnection) | null
  /** A host whose client is already connected (WEB-05's workspace page): used as it is, never disposed on Retry. */
  host?: WebHost
  /** Shown on the error screen above Retry (the development page's token field). */
  retryControls?: ReactNode
  /** Called with the host once the shared app is mounted (tests and the development page). */
  onMounted?: (host: WebHost) => void
  /** The organisation's workspaces for the shared app's switcher (WEB-04's `createWorkspaceMenu`; WEB-05 passes it). */
  workspaceMenu?: HostWorkspaceMenu
  /** The whole app (the workspace page), or one creation (its own tab, WEB-09) */
  view?: 'app' | 'creation'
  /** The person's role in the workspace (WEB-05 step 5), for `useWorkspaceAccess()`; unset reads as the owner. */
  workspaceAccess?: WorkspaceAccess
  /** What the organisation's own roles let them do there (CTL-3); unset: all that the role allows. */
  workspaceRights?: readonly string[]
  /** The signed-in person's platform user id, the runner's `sub` for them (WEB-08: who has a cloud browser). */
  memberId?: string
  /** The organisation's switches for the terminal and the browser (WEB-08, `hostFeatureFlags`). */
  featureFlags?: HostFeatureFlags
  /** The organisation a skill page publishes to (SAG-03); unset where the person may not publish. */
  libraryOrganisation?: HostOrganisation
  /** What the automatic review says of a pull request (PRQ-1). */
  PullRequestReview?: AppHost['PullRequestReview']
  /** Where an answer can go on: Specs and Studio. */
  useAnswerHandoffs?: AppHost['useAnswerHandoffs']
  /** What starts a scheduled task from outside (AUT-1). */
  taskStarts?: AppHost['taskStarts']
  /** CTL-12: the person's own use, beside the box and the costs. */
  ownUse?: AppHost['ownUse']
  /** EVR-3: dictation in the person's language. */
  dictation?: AppHost['dictation']
  /** MCH-1: the machines of its threads. */
  threadMachines?: AppHost['threadMachines']
  /** SHW-2: sharing its apps. */
  previews?: AppHost['previews']
  publishing?: AppHost['publishing']
  /** CLI-6: its chats go on at the person's computer. */
  computer?: AppHost['computer']
  /** SHW-9: a sign-in of its browser holds for the whole organisation. */
  browserSignIns?: AppHost['browserSignIns']
  /** SHW-6: the editor in the browser. */
  webEditor?: AppHost['webEditor']
  /** CLI-4: the editor on the person's own computer. */
  computerEditor?: AppHost['computerEditor']
  /** CTL-7: signing in to its sources with an account of one's own. */
  sourceSignIns?: AppHost['sourceSignIns']
  /** WIS-4: the databases that its chats ask. */
  databases?: AppHost['databases']
  /** USE-2: what its chats asked the company map on a computer. */
  companyMap?: AppHost['companyMap']
  /** SHW-4: sharing one of its chats. */
  chatShares?: AppHost['chatShares']
  /** CTL-6: the rules that hold in it, and what makes them so. */
  rules?: AppHost['rules']
  /** CLI-8: the way to the list of all work. */
  allWork?: AppHost['allWork']
  /** LST-6: the pages that go over all workspaces. */
  overviews?: AppHost['overviews']
  /** EVR-4: a talk with the agent about one of its chats. */
  talk?: AppHost['talk']
  /** CLI-7: the person's own computers whose folders their chats may use. */
  ownComputers?: AppHost['ownComputers']
}

let mountedOnce = false

export default function WorkspaceAppPage({ connection, host: givenHost, retryControls, onMounted, workspaceMenu, view = 'app', workspaceAccess, workspaceRights, memberId, featureFlags, libraryOrganisation, PullRequestReview, useAnswerHandoffs, taskStarts, ownUse, dictation, threadMachines, previews, publishing, computer, browserSignIns, webEditor, computerEditor, sourceSignIns, databases, companyMap, chatShares, rules, allWork, overviews, talk, ownComputers, cowork, connectingFallback }: WorkspaceAppPageProps) {
  const { t } = useTranslation()
  // What this page reads its words from: under a personal space's route it asks for the personal wording
  const wording = usePageWording()
  const [state, setState] = useState<PageState>({ phase: 'connecting' })
  const [attempt, setAttempt] = useState(0)
  const [crash, setCrash] = useState<unknown>(null)
  const appElement = useRef<HTMLDivElement>(null)
  const container = useRef<HTMLDivElement>(null)
  // Keep the fixed desktop toolbar below the product header and banners,
  // including when the navigation wraps on a narrow screen.
  useLayoutEffect(() => {
    const element = container.current
    if (!element) return
    const place = () => element.style.setProperty('--host-top-inset', Math.max(0, element.getBoundingClientRect().top) + 'px')
    place()
    const observer = new ResizeObserver(place)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  // Read at each attempt, so a new callback from the parent never reconnects by itself
  const props = useRef({ connection, onMounted, workspaceMenu, givenHost, view, workspaceAccess, workspaceRights, memberId, featureFlags, libraryOrganisation, PullRequestReview, useAnswerHandoffs, taskStarts, ownUse, dictation, threadMachines, previews, publishing, computer, browserSignIns, webEditor, computerEditor, sourceSignIns, databases, companyMap, chatShares, rules, allWork, overviews, talk, ownComputers, wording })
  props.current = { connection, onMounted, workspaceMenu, givenHost, view, workspaceAccess, workspaceRights, memberId, featureFlags, libraryOrganisation, PullRequestReview, useAnswerHandoffs, taskStarts, ownUse, dictation, threadMachines, previews, publishing, computer, browserSignIns, webEditor, computerEditor, sourceSignIns, databases, companyMap, chatShares, rules, allWork, overviews, talk, ownComputers, wording }

  useEffect(() => {
    // The shared app mounts once per page load (FND-03's host is installed once)
    if (mountedOnce) {
      // A session or access guard removed the old host. Never attach another
      // member to that host or leave the next workspace on a permanent spinner.
      window.location.reload()
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    let host: WebHost | null = null
    const dispose = () => host?.dispose()
    // `pagehide`, not `beforeunload`: it comes only once the page really goes (a "leave this
    // page?" prompt can still keep it after `beforeunload`)
    const onPageHide = (event: PageTransitionEvent) => {
      if (!event.persisted) dispose()
    }
    // Firefox closes the runner connection between the two: calls that fail then are the page going
    const onBeforeUnload = () => host?.pageLeaving()
    window.addEventListener('pagehide', onPageHide)
    window.addEventListener('beforeunload', onBeforeUnload)

    const run = async () => {
      await whenWorkspaceActive(signal)
      if (signal.aborted) return
      const entryPath = currentPath()
      const search = window.location.search
      if (props.current.givenHost) {
        host = props.current.givenHost
      } else if (!props.current.connection) {
        host = createUnboundWebHost(props.current.workspaceMenu?.withoutWorkspace)
      } else {
        const conn = props.current.connection()
        host = createWebHost(conn)
        try {
          await connectRunner(host.client)
        } catch (error) {
          host.dispose()
          if (signal.aborted) return
          const reason = error instanceof RunnerConnectionError ? error.message : String(error)
          webLogger.warn(`[web-host] The ${conn.label} connection failed:`, reason)
          setState({ phase: 'failed', message: reason })
          return
        }
      }
      if (signal.aborted) return
      const creation = props.current.view === 'creation'
      // A personal host handed over by Home already selected its runner workspace.
      if (!host.runnerWorkspaceId || creation || new URLSearchParams(search).has('ws')) {
        const { api } = host
        // A connection that breaks here comes back by itself: the page waits for it, and does not end in an error
        const sure = <T,>(ask: () => Promise<T>) => askUntilAnswered(ask, { signal, onReconnected: api.onReconnected })
        const workspaces = await sure(() => api.getWorkspaces())
        if (signal.aborted) return
        const workspaceId = (creation ? pickCreationWorkspace : pickRunnerWorkspace)(workspaces, search)
        if (workspaceId) await sure(() => api.switchWorkspace(workspaceId))
      }
      await whenWorkspaceActive(signal)
      if (signal.aborted || !appElement.current || entryPath !== currentPath()) return
      const appHost = sharedAppHost(host, {
        workspaceMenu: props.current.workspaceMenu && { ...props.current.workspaceMenu, visibility: workspaceVisibility },
        workspaceAccess: props.current.workspaceAccess,
        workspaceRights: props.current.workspaceRights,
        memberId: props.current.memberId,
        featureFlags: props.current.featureFlags,
        libraryOrganisation: props.current.libraryOrganisation,
        PullRequestReview: props.current.PullRequestReview,
        useAnswerHandoffs: props.current.useAnswerHandoffs,
        taskStarts: props.current.taskStarts,
        ownUse: props.current.ownUse,
        dictation: props.current.dictation,
        threadMachines: props.current.threadMachines,
        previews: props.current.previews,
        publishing: props.current.publishing,
        computer: props.current.computer,
        browserSignIns: props.current.browserSignIns,
        webEditor: props.current.webEditor,
        computerEditor: props.current.computerEditor,
        sourceSignIns: props.current.sourceSignIns,
        databases: props.current.databases,
        companyMap: props.current.companyMap,
        chatShares: props.current.chatShares,
        rules: props.current.rules,
        allWork: props.current.allWork,
        overviews: props.current.overviews,
        talk: props.current.talk,
        ownComputers: props.current.ownComputers,
        // Cowork and the connected workspace already have the shell's bell.
        ...(!props.current.workspaceMenu || creation ? { topBarEnd: TopBarNotificationBell } : {}),
      })
      // The shared app's words: the shell's locale chunk leaves them out (WEB-12, app-strings.ts)
      await loadAppStrings(i18n)
      await whenWorkspaceActive(signal)
      if (signal.aborted || !appElement.current || entryPath !== currentPath()) return
      bindAppDocument()
      mountedOnce = true
      installWebFrames({ crash: webCrashReporter })
      const wrap = wordingOf(cloudWorkspaceI18n(props.current.wording ?? i18n))
      if (creation) {
        const { mountArtifactWebView } = await import('@/artifact-web-mount')
        await mountArtifactWebView(appHost, appElement.current, { wrap })
      } else {
        await mountApp(appHost, appElement.current, { wrap })
      }
      // SHW-8: files that were on their way when the page was closed go on
      if (!creation) void host.uploads?.begin()
      setState({ phase: 'mounted' })
      props.current.onMounted?.(host)
    }
    run().catch(error => {
      if (!signal.aborted) setCrash(error instanceof Error ? error : new Error(String(error)))
    })
    return () => {
      window.removeEventListener('pagehide', onPageHide)
      window.removeEventListener('beforeunload', onBeforeUnload)
      if (mountedOnce) return
      controller.abort()
      dispose()
    }
  }, [attempt])

  const retry = useCallback(() => {
    setState({ phase: 'connecting' })
    setAttempt(value => value + 1)
  }, [])

  // A failure while loading the shared app goes to the shell's crash boundary
  if (crash) throw crash

  return (
    <div ref={container} className="relative isolate h-full w-full" data-cowork-home={cowork ? '' : undefined}>
      <div ref={appElement} className="h-full w-full" data-workspace-app="" hidden={state.phase !== 'mounted'} />
      {state.phase === 'connecting' && (connectingFallback === undefined
        ? <LoadingScreen label={t(cowork ? 'cloud.cowork.opening' : 'web.shell.connecting')} />
        : connectingFallback)}
      {state.phase === 'failed' && (
        <ErrorScreen message={state.message} onRetry={retry}>
          {retryControls}
        </ErrorScreen>
      )}
    </div>
  )
}
