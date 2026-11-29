/**
 * `nexgilecode://` links open the desktop app; a browser tab never has one waiting for it, so the
 * app's "my listener is ready, give me the links that came before" answers none (WEB-02). Links
 * inside the app go through `openUrl` to the runner.
 */
import type { WebHostMethods } from './types'

export const deepLinkMethods: WebHostMethods = () => ({
  deepLinkListenerReady: async () => [],
})
