/**
 * `openUrl` in the browser (WEB-02 step 6). A plain web or `mailto:` link opens here, in the call
 * stack of the click that asked for it: a round trip to the runner first would lose the click,
 * and the browser would block the new tab. Docs links open the online page the same way, since
 * the in-app docs window is the desktop's (RUN-10 marks `docs:open` not offered). A
 * `nexgilecode://` link goes to the runner, whose handler turns it into in-app navigation. A
 * dangerous link (`javascript:`, `data:`, `file:`, a Windows path) opens nothing and rejects with
 * the blocked-URL message the desktop shows.
 *
 * `openNotices` (Settings, "Open source notices"; OPS-14) opens the web app's own notices page, `/legal/notices`, in a
 * new tab, in the same call stack; the desktop opens its notices folder instead. It answers '' as the desktop does when
 * it opened, or the error's message.
 */
import { RPC_CHANNELS } from '@nexgile/app-ui/shared/types'
import { classifyExternalUrl, formatBlockedUrlError } from '@nexgile/shared/utils/url-safety'
import type { WebHostMethods } from './types'

/** The page `openNotices` opens: the licence, NOTICE, trademark policy and third-party list of this build. */
export const WEB_NOTICES_PAGE = '/legal/notices'

export const openUrlMethods: WebHostMethods = ({ client, page }) => ({
  openUrl: (url: string) => {
    const classification = classifyExternalUrl(url)
    if (classification.kind === 'dangerous') return Promise.reject(new Error(formatBlockedUrlError(classification)))
    if (classification.kind === 'internal-deeplink') return client.invoke(RPC_CHANNELS.shell.OPEN_URL, url) as Promise<void>
    try {
      page.openExternal(url)
    } catch (error) {
      return Promise.reject(error)
    }
    return Promise.resolve()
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
