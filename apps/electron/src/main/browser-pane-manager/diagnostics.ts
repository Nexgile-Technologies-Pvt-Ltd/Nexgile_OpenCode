/**
 * Browser issues and page health (BRW-06): what went wrong on a browser's page, for the Browser
 * panel's issues list and the page-health line that ends the agent's next browser result.
 *
 * Every issue is recorded once here (`recordDiagnostic`), from:
 * - the page's console: errors and warnings; an `Uncaught …` error is the page's uncaught
 *   exception. Chrome's "Failed to load resource" line is left out: the request itself is recorded
 *   from the network, once. So is Electron's security warning to app developers;
 * - the network: a response of 400 or more, or a request that got no response (an aborted one,
 *   which the page or a navigation cancelled, is not a failure);
 * - the site rules: a page or frame they refused.
 *
 * Each browser keeps the newest `BROWSER_DIAGNOSTICS_KEPT` for the list, a `PageHealthTally` the
 * agent's next result takes (`takePageHealth`), and the page speed of its page (`PageSpeedTally`,
 * fed by `PAGE_SPEED_SCRIPT`).
 *
 * Part of BrowserPaneManager. Functions that take `this: BrowserPaneManager` are the bodies of
 * BrowserPaneManager methods; the class delegates to them.
 */

import { existsSync, statSync } from 'fs'
import { isAbsolute, join, relative, resolve } from 'path'
import { fileURLToPath } from 'url'
import {
  BROWSER_DIAGNOSTICS_KEPT,
  PAGE_HEALTH_LABEL,
  browserMockedLine,
  formatPageHealth,
  isBrowserFaviconRequest,
  isPageSpeedMetric,
  type BrowserDiagnostic,
  type BrowserDiagnosticFacts,
} from '@nexgile/shared/protocol'
import type { BrowserInstance } from './types'
import { PAGE_SPEED_SIGNAL_PREFIX } from '@nexgile/server-core/browser/page-diagnostics'
import type { BrowserPaneManager } from '../browser-pane-manager'

// The page-speed script and the console and request rules are shared with the cloud runner (RUN-06)
export { PAGE_SPEED_SIGNAL_PREFIX, PAGE_SPEED_SCRIPT, consoleDiagnostic, requestDiagnostic } from '@nexgile/server-core/browser/page-diagnostics'

/** How often, at most, the Browser panel is told a browser's issues changed. */
const DIAGNOSTICS_EMIT_MS = 250

/** The page's file in `folder`, when a source URL names one (a dev server serving `/src/App.tsx` as is, or a file: URL). */
export function locateSourceFile(sourceUrl: string, folder: string | null | undefined): string | undefined {
  if (!folder) return undefined
  let path: string
  try {
    const url = new URL(sourceUrl)
    if (url.protocol === 'file:') {
      path = fileURLToPath(url)
    } else if (url.protocol === 'http:' || url.protocol === 'https:') {
      const host = url.hostname.toLowerCase()
      const loopback = host === 'localhost' || host.endsWith('.localhost') || /^127(\.\d{1,3}){3}$/.test(host) || host === '[::1]'
      if (!loopback) return undefined
      path = join(folder, decodeURIComponent(url.pathname))
    } else {
      return undefined
    }
  } catch {
    return undefined
  }
  const absolute = resolve(path)
  const inFolder = relative(resolve(folder), absolute)
  if (!inFolder || inFolder.startsWith('..') || isAbsolute(inFolder)) return undefined
  try {
    return existsSync(absolute) && statSync(absolute).isFile() ? absolute : undefined
  } catch {
    return undefined
  }
}

/** One issue on `instance`'s page: kept for the list, counted for the next page-health line. */
export function recordDiagnostic(this: BrowserPaneManager, instance: BrowserInstance, facts: BrowserDiagnosticFacts): void {
  // The app's own empty page is not the site's; a refused site is listed wherever it was opened from
  if (instance.onInternalPage && facts.kind !== 'blocked') return
  const entry: BrowserDiagnostic = {
    ...facts,
    id: ++this.diagnosticSeq,
    at: facts.at ?? Date.now(),
    ...(facts.pageUrl || !instance.currentUrl ? {} : { pageUrl: instance.currentUrl }),
  }
  if (entry.source?.url) {
    const file = locateSourceFile(entry.source.url, this.projectFolderFor(instance))
    if (file) {
      entry.sourceFile = file
      if (entry.source.line) entry.sourceLine = entry.source.line
    }
  }
  instance.diagnostics.push(entry)
  if (instance.diagnostics.length > BROWSER_DIAGNOSTICS_KEPT) {
    instance.diagnostics.splice(0, instance.diagnostics.length - BROWSER_DIAGNOSTICS_KEPT)
  }
  // The icon a browser window asks for on its own is listed, never counted
  if (!(entry.kind === 'request' && entry.url && isBrowserFaviconRequest(entry.url))) {
    instance.pageHealth.note(entry)
  }
  scheduleDiagnosticsChanged(this, instance)
}

function scheduleDiagnosticsChanged(manager: BrowserPaneManager, instance: BrowserInstance): void {
  instance.diagnosticsRevision++
  if (instance.diagnosticsEmitTimer) return
  instance.diagnosticsEmitTimer = setTimeout(() => {
    instance.diagnosticsEmitTimer = null
    manager.emitStateChange(instance)
  }, DIAGNOSTICS_EMIT_MS)
}

/** A page-speed report the page's script sent, if the line is one. */
export function notePageSpeedSignal(instance: BrowserInstance, pageKey: number, message: string): boolean {
  if (!message.startsWith(PAGE_SPEED_SIGNAL_PREFIX)) return false
  try {
    const report = JSON.parse(message.slice(PAGE_SPEED_SIGNAL_PREFIX.length)) as { load?: unknown; url?: unknown; name?: unknown; value?: unknown }
    if (typeof report.load === 'string' && typeof report.url === 'string' && isPageSpeedMetric(report.name) && typeof report.value === 'number') {
      instance.pageSpeed.note(pageKey, report.load, report.url, report.name, report.value)
    }
  } catch {
    // Not a report: ignored
  }
  return true
}

/** The issues the Browser panel lists for a browser, oldest first. */
export function getDiagnostics(this: BrowserPaneManager, id: string): BrowserDiagnostic[] {
  const instance = this.instances.get(id)
  return instance ? instance.diagnostics.map(entry => ({ ...entry })) : []
}

/** Clear all issues: the list starts again (the page-health count is the agent's and stays). */
export function clearDiagnostics(this: BrowserPaneManager, id: string): void {
  const instance = this.instances.get(id)
  if (!instance || instance.diagnostics.length === 0) return
  instance.diagnostics = []
  scheduleDiagnosticsChanged(this, instance)
}

/**
 * The page-health line of a chat session's browser session since its last one, and the count
 * starts again; null when the session has no browser.
 */
export function takePageHealth(this: BrowserPaneManager, sessionId: string, browserSession?: string): string | null {
  const instance = this.findBrowserSessionInstance(sessionId, browserSession)
  if (!instance) return null
  const health = formatPageHealth(instance.pageHealth.take(), PAGE_HEALTH_LABEL, instance.pageSpeed.take())
  // What the session answers itself ends every result until it stops (BRW-14)
  const mocked = browserMockedLine(instance.mocks, instance.offline)
  return mocked ? (health ? `${mocked}\n${health}` : mocked) : health
}
