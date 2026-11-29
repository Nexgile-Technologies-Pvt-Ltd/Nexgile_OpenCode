/**
 * Desktop methods the web host does not offer yet (WEB-01). Each one says so with the key
 * `web.host.notYet` until WEB-02 gives it a web version or hides the feature that calls it.
 *
 * The ones that return a promise reject with `NotYetInWebError`. `revealSessionPopup` (called
 * from an animation frame) and `onTransferProgress` (subscribed in an effect) return nothing to
 * reject, and throwing there would take down the screen that called them, so they log the same
 * error once and do nothing.
 */
import { i18n } from '@nexgile/shared/i18n'
import type { ElectronAPI } from '@nexgile/app-ui/shared/types'
import type { WebHostMethods } from './types'

export const NOT_YET_KEY = 'web.host.notYet'

export class NotYetInWebError extends Error {
  readonly code = NOT_YET_KEY
  constructor(readonly method: keyof ElectronAPI) {
    super(i18n.t('web.host.notYet'))
    this.name = 'NotYetInWebError'
  }
}

/** The methods below, by name (the tests read the list). */
export const NOT_YET_METHODS = [
  'performOAuth',
  'submitOAuthCode',
  'revealSessionPopup',
  'showBrowserPanelMenu',
  'removeWorkspace',
  'transferSessionToWorkspace',
  'onTransferProgress',
] as const satisfies ReadonlyArray<keyof ElectronAPI>

export function notYetMethods(log: (message: string, error: NotYetInWebError) => void = (message, error) => console.warn(message, error)): WebHostMethods {
  const logged = new Set<string>()
  const reject = (method: keyof ElectronAPI) => () => Promise.reject(new NotYetInWebError(method))
  const logOnce = (method: keyof ElectronAPI) => {
    if (logged.has(method)) return
    logged.add(method)
    log(`[web-host] ${method} is not available in the browser yet`, new NotYetInWebError(method))
  }
  return () => ({
    performOAuth: reject('performOAuth'),
    submitOAuthCode: reject('submitOAuthCode'),
    showBrowserPanelMenu: reject('showBrowserPanelMenu'),
    removeWorkspace: reject('removeWorkspace'),
    transferSessionToWorkspace: reject('transferSessionToWorkspace'),
    revealSessionPopup: () => logOnce('revealSessionPopup'),
    onTransferProgress: () => {
      logOnce('onTransferProgress')
      return () => {}
    },
  })
}
