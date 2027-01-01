/**
 * IBrowserPanelHost: what the Browser panel's channels (`browserPane`, `packages/server-core/src/handlers/rpc/browser-pane.ts`)
 * need of a browser host, beyond what SessionManager uses (`IBrowserPaneManager`). RUN-14 step 1.
 *
 * Two hosts implement it: the desktop's `BrowserPaneManager` (apps/electron, native views placed in the app
 * window) and the cloud runner's `HeadlessBrowserPaneManager` (`@nexgile/browser-host`, headless Chromium).
 * The methods are typed as the desktop class has them; the cloud's extra facts (who calls) are optional
 * arguments the desktop does not read. `TWindow` is the window a docked view is placed in (Electron's
 * `BrowserWindow` on desktop; the cloud has none).
 *
 * `IBrowserLiveViewHost` is the live view (RUN-14 step 3): pictures of a browser and a person's input,
 * which only the cloud's host serves; the desktop shows its native view and never sends them.
 */

import type { PageEditor } from '../browser/page-editor'
import type { ForgottenSignIns } from './rpc/browser-settings'
import type {
  BrowserAnnotateCapture,
  BrowserDiagnostic,
  BrowserEmptyStateLaunchPayload,
  BrowserEmptyStateLaunchResult,
  BrowserInstanceInfo,
  BrowserPageCardAnswer,
  BrowserPanelFrame,
  BrowserPanelInputResult,
  BrowserPanelViewSize,
  BrowserPanelWatchOptions,
  BrowserPanelWatchResult,
  BrowserPickedElement,
  BrowserPickResult,
  BrowserRecordingSummary,
  BrowserStep,
  BrowserTakeoverPanelAction,
} from '@nexgile/shared/protocol'
import type { IBrowserPaneManager } from './browser-pane-manager-interface.ts'

export type { BrowserScreenshotOptions } from './browser-pane-manager-interface.ts'

/** A docked instance's area in its host window (DIP, content coordinates). */
export interface DockRect {
  x: number
  y: number
  width: number
  height: number
}

/** What `createInstance` takes (the desktop's `CreateBrowserInstanceOptions`). */
export interface CreateBrowserInstanceOptions {
  show?: boolean
  ownerType?: 'session' | 'manual'
  ownerSessionId?: string
  workspaceId?: string | null
  /** A named browser session (BRW-02) gets an empty in-memory partition of its own; default "main". */
  browserSession?: string
}

/** The sign-in bar's actions (BRW-12); `share` (SHW-9, cloud only): the platform gets it as an offer, and the person says there for how long. */
export type BrowserPanelSignInAction = 'save' | 'dismiss' | 'forget' | 'share'
export interface BrowserPanelSignInAnswer {
  ok: boolean
  error?: string
  offer?: { id: string; until: string }
}

/**
 * Who calls a panel channel: the client and, in the cloud, the member's token (RUN-01's principal). The
 * desktop has one person and passes none.
 */
export interface BrowserPanelCaller {
  clientId: string
  /** The member's `sub` (`principal.sub`). */
  sub: string
  /** The member's display name (the token's `name` claim). */
  name: string
  role: 'viewer' | 'editor' | 'owner'
  /** Of the workspace's rights, those they have; absent: all that `role` allows. */
  rights?: readonly string[]
}

/** What opening a step's file gives the cloud: the file's place in the workspace, for WEB-09 to open. */
export interface BrowserStepArtifactOpened {
  /** Relative to the workspace's folder, with forward slashes. */
  path: string
}

export interface IBrowserPanelHost<TWindow = unknown> extends IBrowserPaneManager {
  /** A manual browser (the Browser panel's +), or the given id when it exists. */
  createInstance(id?: string, options?: CreateBrowserInstanceOptions, caller?: BrowserPanelCaller): string
  /** Close this session (the session bar's Close). */
  closeBrowserSession(id: string): void
  /** Take over, Give back, Done, Skip, the panel closing, Pause, Step, Resume. */
  takeoverPanelAction(id: string, action: BrowserTakeoverPanelAction, caller?: BrowserPanelCaller): void
  answerPageCard(id: string, answer: BrowserPageCardAnswer, caller?: BrowserPanelCaller): Promise<{ ok: boolean; result?: string }>
  signInAction(id: string, action: BrowserPanelSignInAction, caller?: BrowserPanelCaller): Promise<BrowserPanelSignInAnswer>
  /** Saved sign-ins were forgotten in Settings > Browser: the open browsers stop naming them. */
  signInsForgotten?(which: ForgottenSignIns): void
  getDiagnostics(id: string): BrowserDiagnostic[]
  clearDiagnostics(id: string): void
  getSteps(id: string): BrowserStep[]
  /** Desktop opens the file; the cloud says where it is in the workspace. */
  openStepArtifact(id: string, filePath: string): Promise<void | BrowserStepArtifactOpened>
  panelRecording(id: string, op: 'start' | 'stop'): Promise<BrowserRecordingSummary | null>
  /** `edit` (SHW-5): the element with what can be changed by hand of it, instead of a picture of it. */
  pickElement(id: string, caller?: BrowserPanelCaller, options?: { edit?: boolean }): Promise<BrowserPickResult | null>
  /** The changes by hand of a browser (SHW-5, `browser/page-editor.ts`). */
  pageEditor(id: string): Pick<PageEditor, 'look' | 'leave' | 'list' | 'set' | 'pictures' | 'check'>
  cancelPick(id: string): Promise<void>
  elementAt(id: string, x: number, y: number): Promise<BrowserPickedElement | null>
  captureForAnnotate(id: string): Promise<BrowserAnnotateCapture>
  reload(id: string): void
  stop(id: string): void
  /** Places the instance's views in `host` (desktop only; the cloud has no window). */
  dock(id: string, host: TWindow, rect: DockRect): void
  undock(id: string): void
  /** `browser-empty-state:launch`; the cloud has no web contents and passes null. */
  handleEmptyStateLaunchFromRenderer(senderWebContentsId: number | null, payload: BrowserEmptyStateLaunchPayload, caller?: BrowserPanelCaller): Promise<BrowserEmptyStateLaunchResult>
  onStateChange(callback: (info: BrowserInstanceInfo) => void): void
  /** `lost`: nobody closed it, its page or the browser process ended by itself. */
  onRemoved(callback: (id: string, end?: 'lost') => void): void
  onInteracted(callback: (id: string) => void): void
  /**
   * Whether the caller may use this browser through `channel` (cloud only; the desktop has one person and
   * has none): the channels that drive the page follow the take-over rules, the ones that read it follow
   * sign-in privacy, and closing it follows the holder. Throws the refusal; answers nothing when allowed.
   */
  checkPanelCall?(id: string, channel: string, caller: BrowserPanelCaller): void
}

/** The live view's channels (`browser-pane:watch` and the rest), served by the cloud's browser host. */
export interface IBrowserLiveViewHost {
  /** Frames of the browser for the caller's client; throws "This browser is no longer open." and the watcher limits. */
  watch(id: string, options: BrowserPanelWatchOptions | undefined, caller: BrowserPanelCaller): Promise<BrowserPanelWatchResult>
  unwatch(id: string, caller: BrowserPanelCaller): void
  frameAck(id: string, seq: unknown, caller: BrowserPanelCaller): void
  /** One event or a batch, as the client sent it: the host checks it. */
  panelInput(id: string, input: unknown, caller: BrowserPanelCaller): Promise<BrowserPanelInputResult>
  setViewSize(id: string, size: unknown, caller: BrowserPanelCaller): Promise<BrowserPanelViewSize>
  /** The client disconnected. */
  releaseClient(clientId: string): void
  /** Where frames go: one client each. */
  onFrame(push: (clientId: string, instanceId: string, frame: BrowserPanelFrame) => void): void
}
