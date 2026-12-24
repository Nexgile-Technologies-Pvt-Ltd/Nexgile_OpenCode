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
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { HostFeatureFlags, HostOrganisation, HostWorkspaceMenu, WorkspaceAccess } from '@/host/types'
import { mountApp } from '@/mount'
import { i18n } from '@nexgile/shared/i18n'
import { loadAppStrings } from '../app-strings'
import { connectRunner, RunnerConnectionError } from '../host/connection'
import { createWebHost, type RunnerConnection, type WebHost } from '../host/create-web-host'
import { installWebFrames } from '../host/frames'
import { sharedAppHost } from '../host/shared-app-host'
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
  /** The connection to use; asked again on each Retry. Unused with `host`. */
  connection: () => RunnerConnection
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
  /** The signed-in person's platform user id, the runner's `sub` for them (WEB-08: who has a cloud browser). */
  memberId?: string
  /** The organisation's switches for the terminal and the browser (WEB-08, `hostFeatureFlags`). */
  featureFlags?: HostFeatureFlags
  /** The organisation a skill page publishes to (SAG-03); unset where the person may not publish. */
  libraryOrganisation?: HostOrganisation
}

let mountedOnce = false

export default function WorkspaceAppPage({ connection, host: givenHost, retryControls, onMounted, workspaceMenu, view = 'app', workspaceAccess, memberId, featureFlags, libraryOrganisation }: WorkspaceAppPageProps) {
  const { t } = useTranslation()
  // What this page reads its words from: under a personal space's route it asks for the personal wording
  const wording = usePageWording()
  const [state, setState] = useState<PageState>({ phase: 'connecting' })
  const [attempt, setAttempt] = useState(0)
  const [crash, setCrash] = useState<unknown>(null)
  const appElement = useRef<HTMLDivElement>(null)
  // Read at each attempt, so a new callback from the parent never reconnects by itself
  const props = useRef({ connection, onMounted, workspaceMenu, givenHost, view, workspaceAccess, memberId, featureFlags, libraryOrganisation, wording })
  props.current = { connection, onMounted, workspaceMenu, givenHost, view, workspaceAccess, memberId, featureFlags, libraryOrganisation, wording }

  useEffect(() => {
    // The shared app mounts once per page load (FND-03's host is installed once)
    if (mountedOnce) return
    let cancelled = false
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
      if (props.current.givenHost) {
        host = props.current.givenHost
      } else {
        const conn = props.current.connection()
        host = createWebHost(conn)
        try {
          await connectRunner(host.client)
        } catch (error) {
          host.dispose()
          if (cancelled) return
          const reason = error instanceof RunnerConnectionError ? error.message : String(error)
          webLogger.warn(`[web-host] The ${conn.label} connection failed:`, reason)
          setState({ phase: 'failed', message: reason })
          return
        }
      }
      if (cancelled) return
      const creation = props.current.view === 'creation'
      const workspaces = await host.api.getWorkspaces()
      const workspaceId = (creation ? pickCreationWorkspace : pickRunnerWorkspace)(workspaces, window.location.search)
      if (workspaceId) await host.api.switchWorkspace(workspaceId)
      if (cancelled || !appElement.current) return
      const appHost = sharedAppHost(host, { workspaceMenu: props.current.workspaceMenu, workspaceAccess: props.current.workspaceAccess, memberId: props.current.memberId, featureFlags: props.current.featureFlags, libraryOrganisation: props.current.libraryOrganisation, topBarEnd: TopBarNotificationBell })
      mountedOnce = true
      installWebFrames({ crash: webCrashReporter })
      // The shared app's words: the shell's locale chunk leaves them out (WEB-12, app-strings.ts)
      await loadAppStrings(i18n)
      if (cancelled || !appElement.current) return
      const wrap = wordingOf(cloudWorkspaceI18n(props.current.wording ?? i18n))
      if (creation) {
        const { mountArtifactWebView } = await import('@/artifact-web-mount')
        await mountArtifactWebView(appHost, appElement.current, { wrap })
      } else {
        await mountApp(appHost, appElement.current, { wrap })
      }
      setState({ phase: 'mounted' })
      props.current.onMounted?.(host)
    }
    run().catch(error => {
      if (!cancelled) setCrash(error instanceof Error ? error : new Error(String(error)))
    })
    return () => {
      window.removeEventListener('pagehide', onPageHide)
      window.removeEventListener('beforeunload', onBeforeUnload)
      if (mountedOnce) return
      cancelled = true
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
    <div className="relative h-full w-full">
      <div ref={appElement} className="h-full w-full" data-workspace-app="" hidden={state.phase !== 'mounted'} />
      {state.phase === 'connecting' && <LoadingScreen label={t('web.shell.connecting')} />}
      {state.phase === 'failed' && (
        <ErrorScreen message={state.message} onRetry={retry}>
          {retryControls}
        </ErrorScreen>
      )}
    </div>
  )
}
