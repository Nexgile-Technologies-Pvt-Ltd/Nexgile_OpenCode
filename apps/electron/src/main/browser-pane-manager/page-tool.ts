/**
 * browser_tool's page tools (BRW-14), answered by the main process: the mouse at a point, hover,
 * drop, an element's facts (verify and generate-locator), one network request in full, request
 * mocking (route, route-list, unroute; offline is BRW-10's network-state) and the accessibility check. See
 * `@nexgile/shared/agent/browser-tool-parity` for which Coding Agent tool each one stands for.
 *
 * Part of BrowserPaneManager. Functions that take `this: BrowserPaneManager` are the bodies of
 * BrowserPaneManager methods; the class delegates to them.
 */

import { existsSync, readFileSync } from 'fs'
import { waitForSteadyPage } from './input'
import { join } from 'path'
import { validateFilePath, getWorkspaceAllowedDirs } from '@nexgile/server-core/handlers'
import { getBundledAssetsDir } from '@nexgile/shared/utils'
import {
  ACCESSIBILITY_NO_PAGE,
  ACCESSIBILITY_TIMEOUT_MS,
  BROWSER_MOCKS_MAX,
  ELEMENT_FACTS_FN,
  accessibilityPageRunSource,
  accessibilityResultOf,
  accessibilitySelectorOf,
  browserRouteAddedText,
  browserUnrouteText,
  formatBrowserMockList,
  parseBrowserMock,
  type AccessibilityPageRun,
  type BrowserElementFacts,
  type BrowserNetworkRequestPart,
  type BrowserPageToolRequest,
  type BrowserPageToolResult,
} from '@nexgile/shared/protocol'
import { mainLog } from '../logger'
import { NETWORK_BODY_MAX_CHARS } from './session-observers'
import type { BrowserInstance, BrowserNetworkEntry } from './types'
import type { BrowserPaneManager } from '../browser-pane-manager'

/** The isolated world axe-core runs in: its `window.axe` never touches the page's globals. */
export const ACCESSIBILITY_WORLD_ID = 1078

let axeSource: string | undefined

/** axe-core's page script, bundled with the app (`resources/axe-core/axe.min.js`), read once. */
export function axeCoreSource(): string {
  if (axeSource) return axeSource
  const bundled = getBundledAssetsDir('axe-core')
  const candidates = [
    ...(bundled ? [join(bundled, 'axe.min.js')] : []),
    ...(() => {
      try {
        return [require.resolve('axe-core/axe.min.js')]
      } catch {
        return []
      }
    })(),
  ]
  const path = candidates.find(candidate => existsSync(candidate))
  if (!path) throw new Error('axe-core is missing from this installation')
  axeSource = readFileSync(path, 'utf8')
  return axeSource
}

function requireSessionInstance(manager: BrowserPaneManager, sessionId: string, browserSession: string | undefined): BrowserInstance {
  const instance = manager.findBrowserSessionInstance(sessionId, browserSession)
  if (!instance || instance.window.isDestroyed()) {
    throw new Error('No browser is open in this session yet. Open one with open or navigate first.')
  }
  return instance
}

/** Page-tool commands that send the mouse into the page: they wait until the page keeps its size. */
const POINTER_OPS = new Set<string>(['mouse-move', 'mouse-click', 'mouse-down', 'mouse-up', 'mouse-wheel', 'hover', 'drop'])

/** The pause between commands while the Browser panel's badge catches up. */
function emit(manager: BrowserPaneManager, instance: BrowserInstance): void {
  manager.emitStateChange(instance)
}

export async function browserPageTool(
  this: BrowserPaneManager,
  sessionId: string,
  browserSession: string | undefined,
  request: BrowserPageToolRequest,
): Promise<BrowserPageToolResult> {
  // What the session mocks is listed even before it has a page
  if (request.op === 'route-list') {
    const instance = this.findBrowserSessionInstance(sessionId, browserSession)
    return { text: formatBrowserMockList(instance?.mocks ?? [], instance?.offline ?? false) }
  }
  const instance = requireSessionInstance(this, sessionId, browserSession)
  const cdp = instance.cdp
  if (POINTER_OPS.has(request.op)) await waitForSteadyPage(instance)

  switch (request.op) {
    case 'mouse-move':
      await this.showAgentAction(instance, { point: { x: request.x, y: request.y } })
      await cdp.mouseMove(request.x, request.y)
      return { text: `Moved the mouse to ${Math.round(request.x)}, ${Math.round(request.y)}.` }
    case 'mouse-click': {
      await this.showAgentAction(instance, { point: { x: request.x, y: request.y }, click: true })
      await cdp.mouseClick(request.x, request.y, { button: request.button, clickCount: request.clickCount, delayMs: request.delayMs })
      instance.lastAction = { tool: 'browser_mouse_click', status: 'succeeded', timestamp: Date.now() }
      const times = (request.clickCount ?? 1) > 1 ? ` ${request.clickCount} times` : ''
      return { text: `Clicked the ${request.button ?? 'left'} button at ${Math.round(request.x)}, ${Math.round(request.y)}${times}.` }
    }
    case 'mouse-down':
      await cdp.mouseDown(request.button ?? 'left')
      return { text: `Pressed the ${request.button ?? 'left'} mouse button where the mouse is. Release it with mouse-up.` }
    case 'mouse-up':
      await cdp.mouseUp(request.button ?? 'left')
      return { text: `Released the ${request.button ?? 'left'} mouse button.` }
    case 'mouse-wheel':
      await cdp.mouseWheel(request.deltaX, request.deltaY)
      return { text: `Turned the mouse wheel by ${request.deltaX}, ${request.deltaY}.` }
    case 'hover': {
      const geometry = await cdp.hoverElement(request.ref)
      await this.showAgentAction(instance, { point: geometry.clickPoint, box: geometry.box })
      return { text: `Hovering over ${request.ref}${geometry.name ? ` "${geometry.name}"` : ''}.` }
    }
    case 'drop': {
      const workspaceId = this.resolveLaunchWorkspaceId()
      const files: string[] = []
      for (const path of request.paths ?? []) {
        const safe = await validateFilePath(path, getWorkspaceAllowedDirs(workspaceId))
        if (!existsSync(safe)) throw new Error(`File not found: ${path}`)
        files.push(safe)
      }
      const data = request.data ?? {}
      if (files.length === 0 && Object.keys(data).length === 0) {
        throw new Error('drop needs at least one --path or --data. Example: drop @e4 --path /path/to/file.png')
      }
      await cdp.dropOnElement(request.ref, { files, data })
      const what = [
        ...(files.length > 0 ? [`${files.length} ${files.length === 1 ? 'file' : 'files'}`] : []),
        ...Object.keys(data).map(type => `${type} data`),
      ].join(' and ')
      return { text: `Dropped ${what} on ${request.ref}.` }
    }
    case 'inspect': {
      const facts = await cdp.elementFacts(request.ref, ELEMENT_FACTS_FN)
      const element: BrowserElementFacts = {
        tagName: String(facts.tagName ?? 'element'),
        text: String(facts.text ?? ''),
        visible: facts.visible !== false,
        ...Object.fromEntries(Object.entries(facts).filter(([key, value]) => value !== undefined && value !== null && !['tagName', 'text', 'visible'].includes(key))),
      }
      return { text: '', element }
    }
    case 'network-request':
      return { text: await describeNetworkRequest(instance, request.index, request.part) }
    case 'route': {
      const parsed = parseBrowserMock(request, instance.currentUrl)
      if (!parsed.ok) throw new Error(parsed.message)
      const mock = parsed.mock
      // A site the pattern names must be one the rules allow; the open page's own site was allowed to open
      const decision = this.checkSitePolicy(`${mock.origin}/`, instance)
      if (!decision.allowed) {
        throw new Error(`The site rules do not allow ${mock.origin} for this session, so no mock answers for it: a mock only answers requests the rules allow. Nothing was added.`)
      }
      const kept = instance.mocks.filter(other => other.pattern !== mock.pattern || other.origin !== mock.origin)
      if (kept.length >= BROWSER_MOCKS_MAX) {
        throw new Error(`This session has ${BROWSER_MOCKS_MAX} routes already. Remove one with unroute first. Nothing was added.`)
      }
      const replaced = kept.length < instance.mocks.length
      // The session's request filter answers with it from now on (mock-protocol.ts)
      instance.mocks = [...kept, mock]
      emit(this, instance)
      mainLog.info(`[browser-pane] route ${instance.id}: ${mock.pattern} → ${mock.status} (${mock.origin})`)
      return { text: browserRouteAddedText(mock, replaced) }
    }
    case 'unroute': {
      const pattern = request.pattern ? request.pattern : undefined
      const kept = pattern ? instance.mocks.filter(mock => mock.pattern !== pattern) : []
      const removed = instance.mocks.length - kept.length
      instance.mocks = kept
      emit(this, instance)
      return { text: browserUnrouteText(removed, pattern) }
    }
    case 'accessibility':
      return checkAccessibility(instance, request.selector)
  }
}

/** One logged request in full, or one part of it (`network-request`). */
async function describeNetworkRequest(instance: BrowserInstance, index: number, part: BrowserNetworkRequestPart | undefined): Promise<string> {
  const entry = instance.networkLogs.find(candidate => candidate.index === index)
  if (!entry) {
    return `No request #${index} in this session's log (it keeps the requests of the current site, newest ${instance.networkLogs.length}). Run network to list them with their numbers.`
  }
  const details = entry.details ?? {}
  const headers = (list: Record<string, string | string[]> | undefined): string => {
    const lines = Object.entries(list ?? {}).map(([name, value]) => `${name}: ${Array.isArray(value) ? value.join(', ') : value}`)
    return lines.length > 0 ? lines.join('\n') : '(none)'
  }
  const sections: Record<BrowserNetworkRequestPart, () => Promise<string>> = {
    'request-headers': async () => headers(details.requestHeaders),
    'request-body': async () => details.requestBody ?? '(no body)',
    'response-headers': async () => (entry.status === 0 ? `(no response${details.error ? `: ${details.error}` : ''})` : headers(details.responseHeaders)),
    'response-body': async () => responseBodyOf(instance, entry),
  }
  if (part) return sections[part]()
  const status = entry.status === 0
    ? `no response${details.error ? ` (${details.error})` : ''}`
    : details.statusLine?.replace(/^HTTP\/\S+\s+/, '') || String(entry.status)
  const answered = entry.answeredBy === 'mock' ? ' (answered by this session\'s mock)' : entry.answeredBy === 'offline' ? ' (the session is offline)' : ''
  return [
    `Request #${index}: ${entry.method} ${entry.url}`,
    `Status: ${status}${answered}`,
    `Resource type: ${entry.resourceType}`,
    '',
    '### Request headers',
    await sections['request-headers'](),
    '',
    '### Request body',
    await sections['request-body'](),
    '',
    '### Response headers',
    await sections['response-headers'](),
    '',
    '### Response body',
    await sections['response-body'](),
  ].join('\n')
}

async function responseBodyOf(instance: BrowserInstance, entry: BrowserNetworkEntry): Promise<string> {
  if (entry.status === 0) return '(no response)'
  // A route's answer is kept with the entry, so it is shown even after unroute
  if (entry.answeredBy === 'mock' && entry.details?.mockBody !== undefined) return entry.details.mockBody || '(empty)'
  const body = await instance.cdp.responseBody(entry.method, entry.url)
  if (!body) {
    return '(not kept: the browser keeps a response body only while the agent drives the page and the page still holds it; repeat the action, then ask again)'
  }
  let text = body.body
  if (body.base64Encoded) {
    const bytes = Buffer.from(body.body, 'base64')
    const type = String(Object.entries(entry.details?.responseHeaders ?? {}).find(([name]) => name.toLowerCase() === 'content-type')?.[1] ?? '')
    if (!/text|json|xml|javascript|html|csv|svg/i.test(type)) return `(binary, ${bytes.length} bytes${type ? `, ${type}` : ''})`
    text = bytes.toString('utf8')
  }
  if (text === '') return '(empty)'
  return text.length > NETWORK_BODY_MAX_CHARS ? `${text.slice(0, NETWORK_BODY_MAX_CHARS)}… (cut at ${NETWORK_BODY_MAX_CHARS / 1024} KB)` : text
}

/**
 * axe-core's WCAG 2.2 A and AA rules on the page (`check-accessibility`). axe-core ships with the
 * app, so the check works offline; it runs in an isolated world, so a page's script policy cannot
 * refuse it and its `window.axe` never touches the page.
 */
async function checkAccessibility(instance: BrowserInstance, rawSelector: string | undefined): Promise<BrowserPageToolResult> {
  const selector = accessibilitySelectorOf(rawSelector)
  const url = instance.currentUrl
  if (!url || url === 'about:blank' || instance.onInternalPage) throw new Error(ACCESSIBILITY_NO_PAGE)
  let source: string
  try {
    source = axeCoreSource()
  } catch (error) {
    throw new Error(`axe-core is missing from this installation, so nothing was checked (${error instanceof Error ? error.message : String(error)}).`)
  }
  const wc = instance.pageView.webContents
  const loaded = await wc.executeJavaScriptInIsolatedWorld(ACCESSIBILITY_WORLD_ID, [{ code: 'typeof window.axe === "object" && typeof window.axe.run === "function"' }])
  if (!loaded) {
    await wc.executeJavaScriptInIsolatedWorld(ACCESSIBILITY_WORLD_ID, [{ code: `(function (define, module, exports) {\n${source}\n}).call(window, undefined, undefined, undefined); true` }])
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const run = await Promise.race([
      wc.executeJavaScriptInIsolatedWorld(ACCESSIBILITY_WORLD_ID, [{ code: accessibilityPageRunSource(selector) }]) as Promise<AccessibilityPageRun>,
      new Promise<'timeout'>(resolve => {
        timer = setTimeout(() => resolve('timeout'), ACCESSIBILITY_TIMEOUT_MS)
      }),
    ])
    if (run === 'timeout') {
      throw new Error(`The accessibility check did not finish within ${Math.round(ACCESSIBILITY_TIMEOUT_MS / 1000)} seconds, so nothing is listed. On a very large page, check one part at a time with a selector.`)
    }
    const result = accessibilityResultOf(run ?? { missing: true }, instance.currentUrl, selector)
    if (!result.ok) throw new Error(result.message)
    return { text: result.text, problems: result.problems }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (/Execution context was destroyed|navigat/i.test(message)) {
      throw new Error('The page navigated while it was being checked, so nothing is listed. Check it again once it has loaded.')
    }
    throw error
  } finally {
    if (timer) clearTimeout(timer)
  }
}
