/**
 * What the web host's methods work with. Each file in this folder adds one group of `ElectronAPI`
 * methods on top of the proxy `buildClientApi` builds from `CHANNEL_MAP`; `method-dispositions.ts`
 * says which methods are the web host's (`browser`), and the coverage test checks that each one is
 * answered here.
 */
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import type { WsRpcClient } from '@nexgile/app-ui/transport/client'
import type { WebHostAvailability } from '../availability'

/** The window and document parts the boot-time methods read (a test passes its own). */
export interface WebHostEnvironment {
  matchMedia(query: string): Pick<MediaQueryList, 'matches' | 'addEventListener' | 'removeEventListener'>
  hasFocus(): boolean
  addEventListener(type: 'focus' | 'blur', listener: () => void): void
  removeEventListener(type: 'focus' | 'blur', listener: () => void): void
}

/** A notice in the app's own toast area (sonner), with at most two buttons. */
export interface HostToast {
  message: string
  description?: string
  kind?: 'info' | 'error'
  /** Its button closes the notice, unless `keepOpen` (Copy path, so Download stays at hand, WEB-09). */
  action?: { label: string; onClick: () => void; keepOpen?: boolean }
  /** A second button (sonner's `cancel` slot), such as Download beside Copy path (WEB-09) */
  secondaryAction?: { label: string; onClick: () => void }
  /**
   * Stays until the person closes it (with a close button) instead of going after a few seconds:
   * for a notice whose buttons need time, such as Retry once the connection is back (WEB-09).
   */
  sticky?: boolean
  /**
   * A notice shown again with the same id replaces it in place: an upload's progress notice moves
   * through its phases this way (WEB-14), and `dismissToast` closes it.
   */
  id?: string
  /** Not shown when the screen that made the call shows a message with the same words itself: one refusal, one message. */
  unlessSaid?: boolean
  /** The notice went away without its button: the person closed it, or its time ran out (WEB-14). */
  onDismiss?: () => void
}

/** The constructor of the browser's `Notification`, as the notification methods use it. */
export interface NotificationApi {
  readonly permission: NotificationPermission
  requestPermission(): Promise<NotificationPermission>
  new (title: string, options?: NotificationOptions): Pick<Notification, 'close'> & { onclick: ((event: Event) => void) | null }
}

/** One BroadcastChannel (shared between this person's tabs of the app). */
export interface BroadcastChannelLike {
  postMessage(message: unknown): void
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void
  removeEventListener(type: 'message', listener: (event: MessageEvent) => void): void
  close(): void
}

/**
 * The rest of the page the web host's methods touch: the address, new tabs, the title, edit
 * commands, the clipboard, storage, notifications and toasts. Every member reads the browser when
 * it is called, never when the host is made (`page.ts` has the browser's; tests pass their own).
 */
export interface WebPage {
  /** The page's address */
  href(): string
  /** Loads another address in this tab */
  assign(url: string): void
  /** Opens an address in a new tab with no opener (`window.open(url, '_blank', 'noopener')`) */
  openTab(url: string): void
  /**
   * Opens a link the way `openExternalUrl` (`@nexgile/ui`) does: http(s) in a new tab with no
   * opener, other schemes (`mailto:`) through a link click so the browser's protocol handler runs
   */
  openExternal(url: string): void
  /**
   * Opens an http(s) address in a new tab with no opener when the browser allows it (a request
   * from the runner has no click behind it); false when the browser blocked the tab
   */
  tryOpenTab(url: string): boolean
  focus(): void
  /** Closes this tab (`window.close()`: only a tab a page opened closes) */
  closeTab(): void
  isFullscreen(): boolean
  isHidden(): boolean
  getTitle(): string
  setTitle(title: string): void
  /** `document.execCommand` on the focused element; false when the browser refuses it */
  execCommand(command: 'undo' | 'redo' | 'cut' | 'copy' | 'selectAll' | 'insertText', value?: string): boolean
  /** The clipboard's text; rejects when the browser refuses or asks and is told no */
  readClipboardText(): Promise<string>
  writeClipboardText(text: string): Promise<void>
  /** The page's `localStorage`, or null where the browser refuses it */
  storage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
  /** The browser's `Notification`, or undefined where there is none */
  notificationApi(): NotificationApi | undefined
  /** A BroadcastChannel by name, or null where there is none */
  broadcastChannel(name: string): BroadcastChannelLike | null
  toast(toast: HostToast): void
  /** Closes the notice shown with this id (`HostToast.id`), if it is still there */
  dismissToast(id: string): void
  /**
   * Saves a file from a signed storage URL (WEB-14): a click on a hidden `<a href rel="noopener">`,
   * so the browser streams it to disk (the URL's `attachment` disposition) and the page never
   * holds its bytes
   */
  downloadUrl(url: string): void
}

/** Writes one line to the browser console (the web host's `[web-host]` lines). */
export type HostLog = (message: string, detail?: unknown) => void

export interface WebHostMethodContext {
  client: WsRpcClient
  /**
   * Asks the runner as the shared app's own calls do: what only reads is asked again after a break, and nothing fails on a
   * page that is going away. `client.invoke` is for what says itself what it does then.
   */
  invoke(channel: string, ...args: unknown[]): Promise<unknown>
  env: WebHostEnvironment
  page: WebPage
  availability: WebHostAvailability
  log: HostLog
  /** The runner workspace this page shows; `switchWorkspace` changes it. */
  workspace: { id: string | null }
}

export type WebHostMethods = (context: WebHostMethodContext) => Partial<ElectronAPI>
