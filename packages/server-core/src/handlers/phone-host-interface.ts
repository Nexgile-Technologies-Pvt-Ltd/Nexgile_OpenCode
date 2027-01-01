/**
 * What the Phone panel's channels (`phone`, `handlers/rpc/phone.ts`) need of the host that has the workspace's phones (MCH-8): the cloud runner's
 * `WorkspacePhones`. The desktop has none.
 */
import type {
  BrowserPanelFrame, BrowserPanelInputResult, BrowserPanelWatchOptions, BrowserPanelWatchResult, PhoneAction, PhonesState, PhoneSystem, PhoneTakeoverAction,
} from '@nexgile/shared/protocol'
import type { BrowserPanelCaller } from './browser-panel-host-interface.ts'

export interface IPhonesHost {
  state(): PhonesState
  /** Resolves once the phone is on its way; its state says how far it is. */
  start(system: PhoneSystem, caller: BrowserPanelCaller): Promise<PhonesState>
  stop(id: string, caller: BrowserPanelCaller): Promise<PhonesState>
  takeover(id: string, action: PhoneTakeoverAction, caller: BrowserPanelCaller): void
  act(id: string, action: PhoneAction, caller: BrowserPanelCaller): Promise<PhonesState>
  watch(id: string, options: BrowserPanelWatchOptions | undefined, caller: BrowserPanelCaller): Promise<BrowserPanelWatchResult>
  unwatch(id: string, caller: BrowserPanelCaller): void
  frameAck(id: string, seq: unknown, caller: BrowserPanelCaller): void
  input(id: string, input: unknown, caller: BrowserPanelCaller): Promise<BrowserPanelInputResult>
  onState(listener: (state: PhonesState) => void): void
  onFrame(listener: (clientId: string, id: string, frame: BrowserPanelFrame) => void): void
}
