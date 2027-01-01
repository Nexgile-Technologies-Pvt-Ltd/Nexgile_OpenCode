/**
 * Settings > Browser on the desktop. The handlers live in server-core (RUN-18 step 1,
 * `@nexgile/server-core/handlers/rpc/browser-settings`) so the cloud runner can register the same ones;
 * the desktop adds its own calls: opening the project file in the person's editor, the Chrome
 * connection (its check, and applying the settings after a change) and checking open pages again
 * after the project file is approved or revoked.
 */
import { registerBrowserSettingsHandlers as registerCore } from '@nexgile/server-core/handlers/rpc/browser-settings'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from './handler-deps'
import { getChromeBrowserBridge } from '../chrome-extension/instance'
import { openFileOutside } from '../open-outside'

export { BROWSER_PROJECT_FILE_TEMPLATE, HANDLED_CHANNELS, browserProjectFolder } from '@nexgile/server-core/handlers/rpc/browser-settings'

export function registerBrowserSettingsHandlers(server: RpcServer, deps: HandlerDeps): void {
  registerCore(server, {
    openProjectFile: path => openFileOutside(path),
    checkBrowser: async () => {
      const { getAgentBrowser, getBrowserSettings } = await import('@nexgile/shared/config/storage')
      const chrome = getChromeBrowserBridge()?.status()
      return {
        browser: getAgentBrowser(),
        chromiumVersion: process.versions.chrome ?? '',
        chromeConnected: chrome?.connected ?? false,
        useSystemChrome: getBrowserSettings().useSystemChrome,
      }
    },
    // "Use the browser installed on this machine" decides whether the Chrome connection listens.
    afterSet: () => getChromeBrowserBridge()?.apply(),
    afterProjectFileChange: () => deps.browserPaneManager?.recheckOpenPages(),
    afterSignInsForgotten: which => deps.browserPaneManager?.signInsForgotten(which),
  })
}
