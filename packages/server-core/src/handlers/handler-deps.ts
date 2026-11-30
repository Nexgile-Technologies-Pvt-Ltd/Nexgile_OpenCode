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
  /** RUN-08: how the cloud runner's Threads differ from the desktop's (absent: the desktop's rules). */
  threads?: {
    /** False: every client may act on a project; no window owns it (`ThreadsServiceHost.singleWindowOwner`). */
    singleWindowOwner?: boolean
    /**
     * RUN-17: how a thread's app is found answering and a port free where its dev servers run (the cloud runner's
     * port router: in their sandboxes); absent: on this computer's localhost.
     */
    apps?: {
      answers?(port: number): Promise<boolean>
      isPortFree?(port: number): Promise<boolean>
    }
  }
}
