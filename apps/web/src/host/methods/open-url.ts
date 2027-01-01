/**
 * `openUrl` in the browser (WEB-02 step 6). A plain web or `mailto:` link opens here, in the call
 * stack of the click that asked for it: a round trip to the runner first would lose the click,
 * and the browser would block the new tab. Docs links open the online page the same way, since
 * the in-app docs window is the desktop's (RUN-10 marks `docs:open` not offered). A
 * `nexgilecode://` link to a page or an action of the app (`parseAppLink`: a link in an answer, "Open in
 * new window") stays in the browser too: the app gets it as the desktop's window does (`onDeepLinkNavigate`),
 * or a new tab opens on it when the link asks for a window of its own. Any other `nexgilecode://` link is
 * the runner's to answer. A dangerous link (`javascript:`, `data:`, `file:`, a Windows path) opens nothing and rejects with
 * the blocked-URL message the desktop shows.
 *
 * A loopback address (`localhost`, `127.0.0.1`, a dev server inside the workspace, WEB-08 step 7)
 * opens in the session's Browser panel instead, because this browser cannot reach the runner;
 * without the panel's channels, or with no session to open it in, a notice says the address is
 * inside the workspace and nothing opens. A page of this very site (`/o/…`, `/account/…`) opens in a new tab as everywhere else, also
 * where the site itself runs on `localhost`.
 *
 * `openNotices` (Settings, "Open source notices"; OPS-14) opens the web app's own notices page, `/legal/notices`, in a
 * new tab, in the same call stack; the desktop opens its notices folder instead. It answers '' as the desktop does when
 * it opened, or the error's message.
 */
import { linkRoute } from '@nexgile/app-ui/shared/link-route'
import { RPC_CHANNELS, type DeepLinkNavigation } from '@nexgile/app-ui/shared/types'
import { openInBrowserPanel } from '@nexgile/app-ui/shared/browser-panel-opener'
import { i18n } from '@nexgile/shared/i18n'
import { classifyExternalUrl, formatBlockedUrlError } from '@nexgile/shared/utils/url-safety'
import { isLoopbackUrl } from '../loopback-links'
import { parseAppLink } from '@nexgile/shared/utils/app-link'
import type { WebHostMethods } from './types'
import { workspacePageUrl } from './window'

/** The page `openNotices` opens: the licence, NOTICE, trademark policy and third-party list of this build. */
export const WEB_NOTICES_PAGE = '/legal/notices'

/** The action a tab was opened with (`?route=action/new-session`), which the app's navigation does not start by itself. */
function actionOfPage(href: string): DeepLinkNavigation | null {
  const route = new URL(href).searchParams.get('route')
  const link = route?.startsWith('action/') ? parseAppLink(`nexgilecode://${route}`) : null
  return link?.action ? { action: link.action, actionParams: link.actionParams } : null
}

/** A page of the web app that this browser shows: on somebody's own machine its address is a loopback one too. */
function isOwnPage(url: string, here: string): boolean {
  const target = new URL(url.trim())
  return target.origin === new URL(here).origin && /^\/(o|account)\//.test(target.pathname)
}

export const openUrlMethods: WebHostMethods = ({ client, page, availability, workspace }) => {
  const listeners = new Set<(navigation: DeepLinkNavigation) => void>()
  let started = false

  /** Follows a link of the app here; false for one that is none. */
  const followAppLink = (url: string): boolean => {
    const link = parseAppLink(url)
    if (!link) return false
    const navigation: DeepLinkNavigation = link.view ? { view: link.view } : { action: link.action, actionParams: link.actionParams }
    const elsewhere = link.workspaceId !== undefined && link.workspaceId !== workspace.id
    const workspaceId = link.workspaceId ?? workspace.id
    const target = linkRoute(navigation)
    if (workspaceId && target && 'route' in target && (elsewhere || link.ownWindow)) {
      const address = workspacePageUrl(page.href(), workspaceId, target.route)
      if (link.ownWindow) page.openTab(address)
      else page.assign(address)
    } else {
      // The app itself says why a link it does not follow does nothing
      for (const listener of listeners) listener(navigation)
    }
    return true
  }

  return {
    openUrl: async (url: string) => {
      const classification = classifyExternalUrl(url)
      if (classification.kind === 'dangerous') throw new Error(formatBlockedUrlError(classification))
      if (classification.kind === 'internal-deeplink' && followAppLink(url)) return
      if (classification.kind === 'internal-deeplink') return client.invoke(RPC_CHANNELS.shell.OPEN_URL, url) as Promise<void>
      if (isLoopbackUrl(url) && !isOwnPage(url, page.href())) {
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
    onDeepLinkNavigate: callback => {
      listeners.add(callback)
      return () => { listeners.delete(callback) }
    },
    // The app listens now: a tab opened for an action ("New" in a new window) starts it, once
    deepLinkListenerReady: async () => {
      const waiting = started ? null : actionOfPage(page.href())
      started = true
      return waiting ? [waiting] : []
    },
  }
}
