/**
 * What the Screen panel's channels (`screen`, `handlers/rpc/screen.ts`) need of the host that has the workspace's screen
 * (MCH-7): the cloud runner's `WorkspaceScreen`. The desktop has none: there the agent uses the person's own screen.
 */
import type { BrowserPanelFrame, BrowserPanelInputResult, BrowserPanelWatchOptions, BrowserPanelWatchResult, ScreenSize, ScreenState, ScreenTakeoverAction } from '@nexgile/shared/protocol'
import type { BrowserPanelCaller } from './browser-panel-host-interface.ts'

export interface IScreenHost {
  state(): ScreenState
  start(caller: BrowserPanelCaller): Promise<ScreenState>
  /** Ends the screen and the programs on it. */
  stop(caller: BrowserPanelCaller): Promise<ScreenState>
  takeover(action: ScreenTakeoverAction, caller: BrowserPanelCaller): void
  setSize(size: ScreenSize, caller: BrowserPanelCaller): Promise<ScreenState>
  /** The text that was copied or marked last on the screen; null without any. */
  copy(caller: BrowserPanelCaller): Promise<string | null>
  watch(options: BrowserPanelWatchOptions | undefined, caller: BrowserPanelCaller): Promise<BrowserPanelWatchResult>
  unwatch(caller: BrowserPanelCaller): void
  frameAck(seq: unknown, caller: BrowserPanelCaller): void
  input(input: unknown, caller: BrowserPanelCaller): Promise<BrowserPanelInputResult>
  onState(listener: (state: ScreenState) => void): void
  onFrame(listener: (clientId: string, frame: BrowserPanelFrame) => void): void
}
