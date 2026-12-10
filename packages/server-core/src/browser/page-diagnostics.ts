/**
 * The parts of the browser's issues and page health (BRW-06) that need no Electron, shared by the
 * desktop's browser and the cloud runner's headless Chromium (RUN-06; moved from
 * apps/electron/src/main/browser-pane-manager/diagnostics.ts, which re-exports them):
 * the page-speed script and how a console line or a finished request becomes an issue.
 */

import { FAILED_RESOURCE_LINE, type BrowserDiagnosticFacts } from '@nexgile/shared/protocol'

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

/**
 * A console line as an issue: errors and warnings only; `Uncaught …` is the page's uncaught
 * exception; Chrome's line for a failed request is left out (the request is recorded itself).
 */
export function consoleDiagnostic(level: number, message: string, source?: { url?: string; line?: number }): BrowserDiagnosticFacts | null {
  if (level < 2) return null
  if (FAILED_RESOURCE_LINE.test(message)) return null
  // Electron's own warning to app developers (unpackaged builds), not the page's. The console-message
  // event gives it with its %c style applied ("Electron Security Warning (…) This renderer…"). The
  // Windows e2e listed it as a page's issue (DSK-06); Linux shows it with ELECTRON_ENABLE_SECURITY_WARNINGS.
  if (/^(?:%c)?Electron Security Warning \(/.test(message)) return null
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
