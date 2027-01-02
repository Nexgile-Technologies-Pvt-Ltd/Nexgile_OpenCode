import type { PlatformServices } from '../runtime/platform'
import type { ISessionManager } from './session-manager-interface'
import type { IOAuthFlowStore } from './oauth-flow-store-interface'
import type { IBrowserPaneManager } from './browser-pane-manager-interface'
import type { IWindowManager } from './window-manager-interface'

/**
 * Generic handler dependency bag.
 * Concrete hosts specialize these generics to their runtime implementations.
 *
 * TSessionManager defaults to ISessionManager, TOAuthFlowStore
 * defaults to IOAuthFlowStore, TWindowManager defaults to IWindowManager,
 * and TBrowserPaneManager defaults to IBrowserPaneManager so core handlers
 * get typed access without specialization.  Electron narrows all to their
 * concrete implementations.
 */
export interface HandlerDeps<
  TSessionManager extends ISessionManager = ISessionManager,
  TOAuthFlowStore extends IOAuthFlowStore = IOAuthFlowStore,
  TWindowManager extends IWindowManager = IWindowManager,
  TBrowserPaneManager extends IBrowserPaneManager = IBrowserPaneManager,
> {
  sessionManager: TSessionManager
  platform: PlatformServices
  windowManager?: TWindowManager
  browserPaneManager?: TBrowserPaneManager
  oauthFlowStore: TOAuthFlowStore
  /**
   * SAG-08: the cloud runner's connected checkouts, for an agent job's detached checkout (`specs:runAgentJob` with
   * `checkout`). Absent (the desktop): a job that asks for a checkout ends `ref_not_found`.
   */
  specAgentCheckouts?: {
    /** `NEXGILE_WORKSPACE_ROOT`: the jobs' worktrees go in `<root>/.agent-jobs`. */
    workspaceRoot: string
    /** RUN-03's connected checkouts (`mountPath`). */
    repositories(): ReadonlyArray<{ path: string }>
    /**
     * RUN-03: read the connected list again and clone what is new (a job's repository connected since the last
     * heartbeat); resolves when that sync ended.
     */
    refresh?(): Promise<void>
    /** The runner's Git credential and transport settings (`runnerGitTransportArgs`), put before every command. */
    gitConfigArgs?(): string[]
  }
  /**
   * RPO-5.1: the repositories the project's agent opens on demand (the cloud runner's `github/reading.ts`). A session is
   * `chat:<id>` or `job:<id>`; absent (the desktop): there are none.
   */
  codeReading?: {
    /** Opens the repository whose clone goes to `path` and waits for it; null when no such repository is listed. */
    openAt(path: string, session: string): Promise<{ ok: boolean } | null>
    /** What the session has open now, with the commit it reads. */
    openOf(session: string): ReadonlyArray<{ repository: string; commit: string | null }>
    /** The session ended: what only it had open is closed. */
    release(session: string): void
  }
  /**
   * SAG-03: where this host's Skills Library entries come from, and the organisations' rules for plugins (CTL-14). Absent: the
   * computer's cloud account (the desktop, `cloud/cloud-library-skills.ts`, `cloud/desktop-org-plugins.ts`). `'host'`: the host
   * sets them itself (the cloud runner), so the account's are not started.
   */
  skillsLibrary?: 'host'
  /**
   * CWK-1: `'account'`: the chats may have the specs of the projects of this computer's cloud account (the desktop,
   * `cloud/desktop-cowork-specs.ts`). Absent: no host, or its own one (the cloud runner's).
   */
  coworkSpecs?: 'account'
  /** USE-2: `'account'`: the chats may ask the company map with this computer's cloud account, and a window shows the answers (the desktop, `cloud/own-map.ts`). */
  companyMap?: 'account'
  /** CLI-5: `'account'`: chats go on in the cloud with this computer's cloud account (the desktop, `chat-moves/to-cloud.ts`). */
  chatsToCloud?: 'account'
  /**
   * CLI-7: this server runs on a person's own computer, whose folders their chats in the cloud may use (the desktop, `local-folders/bridge.ts`). `made` gets
   * what the program itself drives: Stop in the bar of the system, the lid, its end. `changed`: as the windows hear it.
   */
  localFolders?: { made(folders: import('../local-folders/bridge').LocalFolders): void; changed(state: import('@nexgile/shared/local-folders').LocalFoldersState): void }
  /**
   * CLI-1: the terminal program's engine makes room for the desktop app: it ends at once when no chat works or `isStopping`, else it says
   * which ones do. Absent on every other server, which nobody asks for its place.
   */
  handOver?(isStopping: boolean): Promise<import('./rpc/terminal-program').HandOverAnswer>
  /** RUN-08: how the cloud runner's Threads differ from the desktop's (absent: the desktop's rules). */
  threads?: {
    /** False: every client may act on a project; no window owns it (`ThreadsServiceHost.singleWindowOwner`). */
    singleWindowOwner?: boolean
    /** Why nobody can trust a folder here (`ThreadsServiceHost.trustRefusal`). */
    trustRefusal?(folder: string): string | null
    /**
     * RUN-17: how a thread's app is found answering and a port free where its dev servers run (the cloud runner's
     * port router: in their sandboxes); absent: on this computer's localhost.
     */
    apps?: {
      answers?(port: number): Promise<boolean>
      isPortFree?(port: number): Promise<boolean>
      open?(port: number, owner: string): Promise<import('node:stream').Duplex | null>
    }
    /** CWK-4: the changes of cloud runs are tried out here, in the browser of `browserPaneManager`, which keeps such a session to its application. */
    triesOut?: boolean
    /** MCH-2: threads of this workspace may work on machines of their own (`ThreadsServiceHost.far`). */
    far?: import('../threads/far/home-runner').FarOptions
    /** MCH-2: this is the machine of one thread (`ThreadsServiceHost.guest`). */
    guest?: import('../threads/far/guest').ThreadGuest
  }
}
