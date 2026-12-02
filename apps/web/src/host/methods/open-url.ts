/**
 * `openUrl` in the browser (WEB-02 step 6). A plain web or `mailto:` link opens here, in the call
 * stack of the click that asked for it: a round trip to the runner first would lose the click,
 * and the browser would block the new tab. Docs links open the online page the same way, since
 * the in-app docs window is the desktop's (RUN-10 marks `docs:open` not offered). A
 * `nexgilecode://` link goes to the runner, whose handler turns it into in-app navigation. A
 * dangerous link (`javascript:`, `data:`, `file:`, a Windows path) opens nothing and rejects with
 * the blocked-URL message the desktop shows.
 *
 * A loopback address (`localhost`, `127.0.0.1`, a dev server inside the workspace, WEB-08 step 7)
 * opens in the session's Browser panel instead, because this browser cannot reach the runner;
 * without the panel's channels, or with no session to open it in, a notice says the address is
 * inside the workspace and nothing opens.
 *
 * `openNotices` (Settings, "Open source notices"; OPS-14) opens the web app's own notices page, `/legal/notices`, in a
 * new tab, in the same call stack; the desktop opens its notices folder instead. It answers '' as the desktop does when
 * it opened, or the error's message.
 */
import { RPC_CHANNELS } from '@nexgile/app-ui/shared/types'
import { openInBrowserPanel } from '@nexgile/app-ui/shared/browser-panel-opener'
import { i18n } from '@nexgile/shared/i18n'
import { classifyExternalUrl, formatBlockedUrlError } from '@nexgile/shared/utils/url-safety'
import { isLoopbackUrl } from '../loopback-links'
import type { WebHostMethods } from './types'

/** The page `openNotices` opens: the licence, NOTICE, trademark policy and third-party list of this build. */
export const WEB_NOTICES_PAGE = '/legal/notices'

export const openUrlMethods: WebHostMethods = ({ client, page, availability }) => ({
  openUrl: async (url: string) => {
    const classification = classifyExternalUrl(url)
    if (classification.kind === 'dangerous') throw new Error(formatBlockedUrlError(classification))
    if (classification.kind === 'internal-deeplink') return client.invoke(RPC_CHANNELS.shell.OPEN_URL, url) as Promise<void>
    if (isLoopbackUrl(url)) {
      const opened = availability.isChannelAvailable(RPC_CHANNELS.browserPane.CREATE) && await openInBrowserPanel(url.trim())
      if (!opened) page.toast({ message: i18n.t('cloud.browser.insideWorkspace'), description: url.trim() })
      return
    }
    page.openExternal(url)
  },
  openNotices: () => {
    try {
      page.openExternal(WEB_NOTICES_PAGE)
    } catch (error) {
      return Promise.resolve(error instanceof Error ? error.message : String(error))
    }
    return Promise.resolve('')
  },
})
