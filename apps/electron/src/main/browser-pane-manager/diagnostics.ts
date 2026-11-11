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
  FAILED_RESOURCE_LINE,
  PAGE_HEALTH_LABEL,
  browserMockedLine,
  formatPageHealth,
  isBrowserFaviconRequest,
  isPageSpeedMetric,
  type BrowserDiagnostic,
  type BrowserDiagnosticFacts,
} from '@nexgile/shared/protocol'
import type { BrowserInstance } from './types'
import type { BrowserPaneManager } from '../browser-pane-manager'

/** How often, at most, the Browser panel is told a browser's issues changed. */
const DIAGNOSTICS_EMIT_MS = 250

/** The console line the page-speed script reports through. */
export const PAGE_SPEED_SIGNAL_PREFIX = '__nexgile_page_speed__:'

/**
 * Measures the page's Largest Contentful Paint, Cumulative Layout Shift and Interaction to Next
 * Paint with the browser's own performance entries, as web-vitals does (its thresholds and window
 * rules), and reports every change on the console with `PAGE_SPEED_SIGNAL_PREFIX`. Installed once
 * per document at dom-ready; `buffered` observers see what happened before it. Top document only.
 * Each document names its load; one restored from the back-forward cache starts a new one.
 */
export const PAGE_SPEED_SCRIPT = `(() => {
  if (window.top !== window || window.__nexgilePageSpeed) return true
  window.__nexgilePageSpeed = true
  const prefix = ${JSON.stringify(PAGE_SPEED_SIGNAL_PREFIX)}
  const loadName = () => String(performance.timeOrigin) + '-' + Math.random().toString(36).slice(2)
  let load = loadName()
  const send = (name, value) => {
    try { console.debug(prefix + JSON.stringify({ load, url: location.href, name, value })) } catch {}
  }
  const observe = (type, onEntries, options) => {
    try {
      const observer = new PerformanceObserver((list) => onEntries(list.getEntries()))
      observer.observe(Object.assign({ type, buffered: true }, options || {}))
      return observer
    } catch { return null }
  }
  // LCP: the latest largest paint, until the user first acts on the page
  let lcp = -1
  const lcpObserver = observe('largest-contentful-paint', (entries) => {
    for (const entry of entries) {
      const value = Math.max(entry.startTime, 0)
      if (value !== lcp) { lcp = value; send('LCP', value) }
    }
  })
  const stopLcp = () => { if (lcpObserver) lcpObserver.disconnect() }
  addEventListener('keydown', stopLcp, { once: true, capture: true })
  addEventListener('pointerdown', stopLcp, { once: true, capture: true })
  // CLS: the largest window of shifts (gaps under 1 s, at most 5 s long) not caused by input
  let cls = 0, windowValue = 0, windowFirst = 0, windowLast = 0
  observe('layout-shift', (entries) => {
    for (const entry of entries) {
      if (entry.hadRecentInput) continue
      if (windowValue && entry.startTime - windowLast < 1000 && entry.startTime - windowFirst < 5000) {
        windowValue += entry.value
      } else {
        windowValue = entry.value
        windowFirst = entry.startTime
      }
      windowLast = entry.startTime
      if (windowValue > cls) { cls = windowValue; send('CLS', cls) }
    }
  })
  // INP: the worst interaction, leaving out one in every fifty
  const interactions = new Map()
  let inp = -1
  const noteInteractions = (entries) => {
    for (const entry of entries) {
      if (!entry.interactionId) continue
      interactions.set(entry.interactionId, Math.max(interactions.get(entry.interactionId) || 0, entry.duration))
    }
    if (interactions.size === 0) return
    const worst = Array.from(interactions.values()).sort((a, b) => b - a)
    const value = worst[Math.min(worst.length - 1, Math.floor(interactions.size / 50))]
    if (value !== inp) { inp = value; send('INP', value) }
  }
  observe('event', noteInteractions, { durationThreshold: 40 })
  observe('first-input', noteInteractions)
  addEventListener('pageshow', (event) => {
    if (!event.persisted) return
    load = loadName()
    lcp = -1; cls = 0; windowValue = 0; inp = -1; interactions.clear()
  }, true)
  return true
})()`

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

/**
 * A console line as an issue: errors and warnings only; `Uncaught …` is the page's uncaught
 * exception; Chrome's line for a failed request is left out (the request is recorded itself).
 */
export function consoleDiagnostic(level: number, message: string, source?: { url?: string; line?: number }): BrowserDiagnosticFacts | null {
  if (level < 2) return null
  if (FAILED_RESOURCE_LINE.test(message)) return null
  // Electron's own warning to app developers (unpackaged builds), not the page's
  if (/^%cElectron Security Warning\b/.test(message)) return null
  const pageError = level >= 3 && /^Uncaught\b/.test(message)
  return {
    level: level >= 3 ? 'error' : 'warning',
    kind: pageError ? 'page-error' : 'console',
    text: message,
    ...(source?.url ? { source: { url: source.url, ...(source.line ? { line: source.line } : {}) } } : {}),
  }
}

/** A finished request as an issue, or null when it did not fail. */
export function requestDiagnostic(details: { method?: string; url?: string; statusCode?: number; statusLine?: string; error?: string; resourceType?: string }): BrowserDiagnosticFacts | null {
  const url = details.url ?? ''
  if (!/^https?:/i.test(url)) return null
  const method = details.method ?? 'GET'
  const resourceType = details.resourceType ? String(details.resourceType) : undefined
  if (details.error !== undefined) {
    if (details.error === 'net::ERR_ABORTED') return null
    return {
      level: 'error',
      kind: 'request',
      text: `Failed to load resource: ${details.error}`,
      url,
      method,
      failure: details.error,
      ...(resourceType ? { resourceType } : {}),
    }
  }
  const status = details.statusCode ?? 0
  if (status < 400) return null
  // `HTTP/1.1 404 Not Found` → `Not Found`
  const statusText = /^HTTP\/\S+\s+\d{3}\s+(.+)$/.exec(details.statusLine?.trim() ?? '')?.[1]
  return {
    level: 'error',
    kind: 'request',
    text: `Failed to load resource: the server responded with a status of ${status}${statusText ? ` (${statusText})` : ''}`,
    url,
    method,
    status,
    ...(statusText ? { statusText } : {}),
    ...(resourceType ? { resourceType } : {}),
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
