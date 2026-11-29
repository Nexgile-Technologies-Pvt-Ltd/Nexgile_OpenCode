/**
 * What the web host's boot-time methods (WEB-01) work with. Each file in this folder adds one
 * group of `ElectronAPI` methods on top of the proxy `buildClientApi` builds from `CHANNEL_MAP`;
 * WEB-02 replaces the placeholders of `not-yet.ts` and adds the other desktop-only methods.
 */
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import type { WsRpcClient } from '@nexgile/app-ui/transport/client'

/** The window and document parts the methods read (a test passes its own). */
export interface WebHostEnvironment {
  matchMedia(query: string): Pick<MediaQueryList, 'matches' | 'addEventListener' | 'removeEventListener'>
  hasFocus(): boolean
  addEventListener(type: 'focus' | 'blur', listener: () => void): void
  removeEventListener(type: 'focus' | 'blur', listener: () => void): void
}

export interface WebHostMethodContext {
  client: WsRpcClient
  env: WebHostEnvironment
  /** The runner workspace this page shows; `switchWorkspace` changes it. */
  workspace: { id: string | null }
}

export type WebHostMethods = (context: WebHostMethodContext) => Partial<ElectronAPI>
