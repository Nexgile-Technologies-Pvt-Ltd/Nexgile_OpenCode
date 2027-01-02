/**
 * Site allow-list and block-list enforcement for the built-in browser (issue #16, CW-54).
 *
 * The policy (Settings > Browser > Sites, stored in config.json) is enforced at two levels:
 *
 * 1. Every page and frame request of the browser session goes through `webRequest.onBeforeRequest`
 *    (session-observers.ts). A main-frame or sub-frame request to a refused site is cancelled there,
 *    before anything is sent to the site. That covers every way a page can be reached: the address
 *    bar, links, form posts, redirects (Chromium re-runs onBeforeRequest for each redirect hop),
 *    back/forward, reload, window.open pop-ups, script navigations and agent control over CDP.
 * 2. `navigate()` checks the URL first, so the agent's `navigate` command and the address bar get a
 *    clear error instead of a generic load failure.
 *
 * Chromium commits an error page for a cancelled main-frame load, with the refused address as its
 * URL and its own history entry (so Back, Forward and Reload behave as in Chrome with its
 * URLBlocklist policy). We write an explanation into that error page.
 *
 * Part of BrowserPaneManager. Functions that take `this: BrowserPaneManager` are the bodies of
 * BrowserPaneManager methods; the class delegates to them.
 */

// Namespace import: unit tests mock 'electron' without `webContents`, and a named import of a
// missing export fails at module load.
import * as electron from 'electron'
import type { WebContents } from 'electron'
import {
  compileBrowserSitePolicy,
  evaluateSitePolicy,
  type BrowserSitePolicy,
  type CompiledSitePolicy,
  type SitePolicyDecision,
} from '@nexgile/shared/config/browser-site-policy'
import { getBrowserSitePolicy } from '@nexgile/shared/config/storage'
import { browserProjectFilePaths, browserProjectSiteRules, listBrowserProjectApprovals } from '@nexgile/shared/config/browser-project-approval'
import { statSync } from 'node:fs'
import type { BrowserInstance } from './types'
import { fileRefusal, type PageRequest } from './file-pages'
import { mainLog } from '../logger'
import { VITE_DEV_SERVER_URL } from './constants'
import { buildBlockedPageHtml, BLOCKED_PAGE_TITLE, type RefusedDecision } from '@nexgile/server-core/browser/site-blocked'
import type { BrowserPaneManager } from '../browser-pane-manager'

/** Chromium's net error for a request cancelled by the embedder (`callback({ cancel: true })`). */
export const ERR_BLOCKED_BY_CLIENT = -20

export { BLOCKED_PAGE_TITLE, buildBlockedPageHtml, SitePolicyBlockedError, type RefusedDecision } from '@nexgile/server-core/browser/site-blocked'

/** The app's own pages (the Vite dev server in development) are never subject to the policy. */
function isAppInternalUrl(url: string): boolean {
  if (!VITE_DEV_SERVER_URL) return false
  try {
    return new URL(url).origin === new URL(VITE_DEV_SERVER_URL).origin
  } catch {
    return false
  }
}

export function getCompiledSitePolicy(this: BrowserPaneManager): CompiledSitePolicy {
  if (!this.compiledSitePolicy) {
    let stored: BrowserSitePolicy | undefined
    try {
      stored = getBrowserSitePolicy()
    } catch (error) {
      mainLog.warn(`[browser-pane] could not read the site policy: ${error instanceof Error ? error.message : String(error)}`)
    }
    this.storedSitePolicy = stored ?? { allowList: [], blockList: [] }
    this.compiledSitePolicy = compileBrowserSitePolicy(stored)
  }
  return this.compiledSitePolicy
}

function fileStamp(path: string): string {
  try {
    const stat = statSync(path)
    return `${stat.mtimeMs}:${stat.size}`
  } catch {
    return 'none'
  }
}

/**
 * The policy for pages of a project folder: Settings' lists plus the folder's `.nexgile/browser.json`
 * (BRW-01). Its blocks apply at once; its sites only once the user approved the file, and they only
 * widen an allow-list Settings already has (with an empty allow-list every site that is not blocked
 * opens anyway). Re-read when the file or the approvals change.
 */
export function getProjectSitePolicy(this: BrowserPaneManager, folder: string | null): CompiledSitePolicy {
  const base = this.getCompiledSitePolicy()
  if (!folder) return base
  const stamp = `${browserProjectFilePaths(folder).map(fileStamp).join('|')}|${JSON.stringify(listBrowserProjectApprovals())}|${this.sitePolicyGeneration}`
  const cached = this.projectSitePolicies.get(folder)
  if (cached && cached.stamp === stamp) return cached.policy
  let policy = base
  try {
    const rules = browserProjectSiteRules(folder)
    const stored = this.storedSitePolicy ?? { allowList: [], blockList: [] }
    if (rules.allow.length > 0 || rules.block.length > 0) {
      policy = compileBrowserSitePolicy({
        allowList: stored.allowList.length > 0 ? [...stored.allowList, ...rules.allow] : [],
        blockList: [...stored.blockList, ...rules.block],
      })
    }
  } catch (error) {
    mainLog.warn(`[browser-pane] could not read ${folder}/.nexgile/browser.json: ${error instanceof Error ? error.message : String(error)}`)
  }
  this.projectSitePolicies.set(folder, { stamp, policy })
  return policy
}

/** The project folder whose `.nexgile/browser.json` applies to an instance's pages. */
export function projectFolderFor(this: BrowserPaneManager, instance: BrowserInstance | undefined): string | null {
  if (!instance || !this.projectFolderResolver) return null
  try {
    return this.projectFolderResolver(instance.boundSessionId ?? instance.ownerSessionId, instance.workspaceId)
  } catch {
    return null
  }
}

/** Decide whether the browser may open `url` (in `instance`, whose project file then applies too). */
export function checkSitePolicy(this: BrowserPaneManager, url: string, instance?: BrowserInstance): SitePolicyDecision {
  if (isAppInternalUrl(url)) return { allowed: true }
  return evaluateSitePolicy(url, this.getProjectSitePolicy(this.projectFolderFor(instance)))
}

/** Every live browser page and pop-up. */
function browserContents(manager: BrowserPaneManager): WebContents[] {
  const contents: WebContents[] = []
  for (const instance of manager.instances.values()) {
    try {
      const wc = instance.pageView.webContents
      if (!wc.isDestroyed()) contents.push(wc)
    } catch {
      // destroyed
    }
  }
  for (const popups of manager.popupWindowsByParentInstanceId.values()) {
    for (const popup of popups) {
      try {
        if (!popup.isDestroyed() && !popup.webContents.isDestroyed()) contents.push(popup.webContents)
      } catch {
        // destroyed
      }
    }
  }
  return contents
}

/**
 * Apply a new policy: later navigations use it, and pages already open on a site it refuses are
 * loaded again, so they show the explanation.
 */
export function setSitePolicy(this: BrowserPaneManager, policy: BrowserSitePolicy): void {
  this.compiledSitePolicy = compileBrowserSitePolicy(policy)
  this.storedSitePolicy = policy
  this.sitePolicyGeneration += 1
  this.projectSitePolicies.clear()
  mainLog.info(`[browser-pane] site policy updated allow=${this.compiledSitePolicy.allow.length} block=${this.compiledSitePolicy.block.length}`)

  this.recheckOpenPages()
}

/** Pages already open on a site the policy now refuses are loaded again, so they show the explanation. */
export function recheckOpenPages(this: BrowserPaneManager): void {
  this.projectSitePolicies.clear()
  for (const wc of browserContents(this)) {
    const url = wc.getURL()
    if (!url) continue
    const decision = this.checkSitePolicy(url, instanceForContents(this, wc.id))
    if (!decision.allowed) {
      mainLog.info(`[browser-pane] site policy now refuses the open page webContentsId=${wc.id} url=${url}`)
      this.watchBlockedLoads(wc)
      void wc.loadURL(url).catch(() => {
        // Refused, as expected: the error page now explains why.
      })
    }
  }
}

/**
 * Write the explanation into the error page Chromium committed for a refused load, and show the
 * refused address and "Site blocked" in the browser's toolbar.
 */
export async function showBlockedPage(this: BrowserPaneManager, wc: WebContents, url: string, decision: RefusedDecision): Promise<void> {
  if (wc.isDestroyed()) return
  const html = buildBlockedPageHtml(url, decision)
  try {
    await wc.executeJavaScript(`document.open(); document.write(${JSON.stringify(html)}); document.close(); true`)
  } catch (error) {
    mainLog.warn(`[browser-pane] could not show the blocked-site page webContentsId=${wc.id}: ${error instanceof Error ? error.message : String(error)}`)
  }
  const instance = this.findInstanceByPageWebContentsId(wc.id)
  if (instance) {
    instance.currentUrl = url
    instance.title = BLOCKED_PAGE_TITLE
    instance.isLoading = false
    try {
      instance.canGoBack = wc.navigationHistory?.canGoBack?.() ?? wc.canGoBack()
      instance.canGoForward = wc.navigationHistory?.canGoForward?.() ?? wc.canGoForward()
    } catch {
      // keep the previous values
    }
    this.emitStateChange(instance)
    this.pushToolbarState(instance)
  }
}

/** The instance a page or pop-up belongs to. */
function instanceForContents(manager: BrowserPaneManager, wcId: number): BrowserInstance | undefined {
  const own = manager.findInstanceByPageWebContentsId(wcId)
  if (own) return own
  const parentId = manager.popupParentByWebContentsId.get(wcId)
  return parentId ? manager.instances.get(parentId) : undefined
}

/** The webContents a request came from: any page or pop-up of the browser session. */
function contentsForRequest(manager: BrowserPaneManager, wcId: number): WebContents | undefined {
  const fromElectron = electron.webContents?.fromId?.(wcId)
  if (fromElectron) return fromElectron
  return browserContents(manager).find((wc) => wc.id === wcId)
}

/** What the site rules and the rules for files (`file-pages.ts`) say about one request of a page. */
export function decisionForRequest(this: BrowserPaneManager, details: PageRequest): SitePolicyDecision {
  const instance = typeof details.webContentsId === 'number' ? instanceForContents(this, details.webContentsId) : undefined
  const refusedFile = fileRefusal.call(this, details, instance)
  if (refusedFile) return refusedFile
  return details.resourceType === 'mainFrame' || details.resourceType === 'subFrame' ? this.checkSitePolicy(details.url, instance) : { allowed: true }
}

/**
 * Called from the browser session's onBeforeRequest for every request. Returns true when the
 * request must be cancelled (a page or frame of a refused site, a file the page may not have); a
 * refused main-frame load then shows the explanation.
 */
export function shouldCancelForSitePolicy(
  this: BrowserPaneManager,
  details: PageRequest,
): boolean {
  const type = details.resourceType
  const decision = this.decisionForRequest(details)
  if (decision.allowed) return false

  const wcId = details.webContentsId
  mainLog.warn(`[browser-pane] site policy refused ${type} url=${details.url} webContentsId=${wcId ?? 'unknown'} reason=${decision.reason}${decision.rule ? ` rule=${decision.rule}` : ''}`)
  if (type === 'mainFrame' && typeof wcId === 'number' && wcId > 0) {
    this.pendingBlockedLoads.set(wcId, { url: details.url, decision })
    const wc = contentsForRequest(this, wcId)
    if (wc && !wc.isDestroyed()) this.watchBlockedLoads(wc)
  }
  return true
}

/** Once per webContents: explain a main-frame load the policy cancelled when it fails. */
export function watchBlockedLoads(this: BrowserPaneManager, wc: WebContents): void {
  if (this.blockedLoadWatchers.has(wc.id)) return
  this.blockedLoadWatchers.add(wc.id)
  const wcId = wc.id
  wc.on('did-fail-load', (_event, errorCode, _errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode !== ERR_BLOCKED_BY_CLIENT) return
    const pending = this.pendingBlockedLoads.get(wcId)
    if (!pending || pending.url !== validatedURL) return
    this.pendingBlockedLoads.delete(wcId)
    void this.showBlockedPage(wc, pending.url, pending.decision)
  })
  wc.on('destroyed', () => {
    this.blockedLoadWatchers.delete(wcId)
    this.pendingBlockedLoads.delete(wcId)
  })
}
