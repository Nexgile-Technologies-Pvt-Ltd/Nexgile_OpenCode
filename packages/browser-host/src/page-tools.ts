/**
 * browser_tool's page tools (BRW-14) on the cloud browser, as the desktop answers them
 * (apps/electron browser-pane-manager/page-tool.ts): the mouse at a point, hover, drop, an
 * element's facts, one network request in full, request mocking and the accessibility check.
 *
 * What differs: files dropped on a page pass the cloud's upload checks (uploads.ts); a route's site
 * must be one the browser's network lets the page reach; a response body is read from the browser's
 * own record of the request; axe-core runs in an isolated world made over CDP.
 */

import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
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
  parseBrowserMock,
  type AccessibilityPageRun,
  type BrowserElementFacts,
  type BrowserNetworkRequestPart,
  type BrowserPageToolRequest,
  type BrowserPageToolResult,
} from '@nexgile/shared/protocol'
import type { BrowserNetwork } from './network'
import { NETWORK_BODY_MAX_CHARS, type HeadlessInstance, type HeadlessNetworkEntry, type LivePage } from './instances'
import type { PageScripts } from './page-scripts'
import { checkUploadPaths, type UploadRules } from './uploads'

/** The isolated world axe-core runs in: its `window.axe` never touches the page's globals. */
export const ACCESSIBILITY_WORLD_NAME = '__nexgile_accessibility'

let axeSource: string | undefined

/** axe-core's page script, from this package's own dependency, read once. */
export function axeCoreSource(): string {
  if (axeSource) return axeSource
  const path = createRequire(import.meta.url).resolve('axe-core/axe.min.js')
  axeSource = readFileSync(path, 'utf8')
  return axeSource
}

export interface PageToolContext {
  instance: HeadlessInstance
  live: LivePage
  scripts: PageScripts
  network: BrowserNetwork
  uploadRules: UploadRules
}

export async function headlessPageTool(context: PageToolContext, request: Exclude<BrowserPageToolRequest, { op: 'route-list' }>): Promise<BrowserPageToolResult> {
  const { instance, live } = context
  const cdp = live.cdp
  switch (request.op) {
    case 'mouse-move':
      await cdp.mouseMove(request.x, request.y)
      return { text: `Moved the mouse to ${Math.round(request.x)}, ${Math.round(request.y)}.` }
    case 'mouse-click': {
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
      return { text: `Hovering over ${request.ref}${geometry.name ? ` "${geometry.name}"` : ''}.` }
    }
    case 'drop': {
      // Every file is checked before anything reaches the page (RUN-06: a page is untrusted)
      const files = await checkUploadPaths(request.paths ?? [], context.uploadRules)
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
      return { text: await describeNetworkRequest(instance, live, request.index, request.part) }
    case 'route': {
      const parsed = parseBrowserMock(request, instance.url)
      if (!parsed.ok) throw new Error(parsed.message)
      const mock = parsed.mock
      // A mock only answers requests the page may make: its site must be one the network allows
      let decision
      try {
        decision = context.network.check(new URL(`${mock.origin}/`))
      } catch {
        decision = { allowed: false as const }
      }
      if (!decision.allowed) {
        throw new Error(`The site rules do not allow ${mock.origin} for this session, so no mock answers for it: a mock only answers requests the rules allow. Nothing was added.`)
      }
      const kept = instance.mocks.filter(other => other.pattern !== mock.pattern || other.origin !== mock.origin)
      if (kept.length >= BROWSER_MOCKS_MAX) {
        throw new Error(`This session has ${BROWSER_MOCKS_MAX} routes already. Remove one with unroute first. Nothing was added.`)
      }
      const replaced = kept.length < instance.mocks.length
      // The context's request handler answers with it from now on (manager.ts)
      instance.mocks = [...kept, mock]
      return { text: browserRouteAddedText(mock, replaced) }
    }
    case 'unroute': {
      const pattern = request.pattern ? request.pattern : undefined
      const kept = pattern ? instance.mocks.filter(mock => mock.pattern !== pattern) : []
      const removed = instance.mocks.length - kept.length
      instance.mocks = kept
      return { text: browserUnrouteText(removed, pattern) }
    }
    case 'accessibility':
      return checkAccessibility(instance, context.scripts, request.selector)
  }
}

/** One logged request in full, or one part of it (`network-request`), in the desktop's words. */
export async function describeNetworkRequest(instance: HeadlessInstance, live: LivePage | null, index: number, part: BrowserNetworkRequestPart | undefined): Promise<string> {
  const entry = instance.networkLogs.find(candidate => candidate.index === index)
  if (!entry) {
    return `No request #${index} in this session's log (it keeps the requests of the current site, newest ${instance.networkLogs.length}). Run network to list them with their numbers.`
  }
  const details = entry.details ?? {}
  const headers = (list: Record<string, string> | undefined): string => {
    const lines = Object.entries(list ?? {}).map(([name, value]) => `${name}: ${value}`)
    return lines.length > 0 ? lines.join('\n') : '(none)'
  }
  const sections: Record<BrowserNetworkRequestPart, () => Promise<string>> = {
    'request-headers': async () => headers(details.requestHeaders),
    'request-body': async () => details.requestBody ?? '(no body)',
    'response-headers': async () => (entry.status === 0 ? `(no response${details.error ? `: ${details.error}` : ''})` : headers(details.responseHeaders)),
    'response-body': async () => responseBodyOf(entry, live),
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

const NOT_KEPT = '(not kept: the page no longer holds this response; repeat the action, then ask again)'

async function responseBodyOf(entry: HeadlessNetworkEntry, live: LivePage | null): Promise<string> {
  if (entry.status === 0) return '(no response)'
  // A route's answer is kept with the entry, so it is shown even after unroute
  if (entry.answeredBy === 'mock' && entry.details?.mockBody !== undefined) return entry.details.mockBody || '(empty)'
  let bytes: Buffer | null = null
  try {
    bytes = (await entry.details?.readBody?.()) ?? null
  } catch {
    bytes = null
  }
  if (!bytes && live) {
    const body = await live.cdp.responseBody(entry.method, entry.url).catch(() => undefined)
    if (body) bytes = body.base64Encoded ? Buffer.from(body.body, 'base64') : Buffer.from(body.body, 'utf8')
  }
  if (!bytes) return NOT_KEPT
  const type = String(Object.entries(entry.details?.responseHeaders ?? {}).find(([name]) => name.toLowerCase() === 'content-type')?.[1] ?? '')
  if (type && !/text|json|xml|javascript|html|csv|svg/i.test(type)) return `(binary, ${bytes.length} bytes, ${type})`
  const text = bytes.toString('utf8')
  if (text === '') return '(empty)'
  return text.length > NETWORK_BODY_MAX_CHARS ? `${text.slice(0, NETWORK_BODY_MAX_CHARS)}… (cut at ${NETWORK_BODY_MAX_CHARS / 1024} KB)` : text
}

/**
 * axe-core's WCAG 2.2 A and AA rules on the page (`check-accessibility`). axe-core is this package's
 * own dependency, so the check needs no network; it runs in an isolated world, so a page's script
 * policy cannot refuse it and its `window.axe` never touches the page.
 */
export async function checkAccessibility(instance: HeadlessInstance, scripts: PageScripts, rawSelector: string | undefined): Promise<BrowserPageToolResult> {
  const selector = accessibilitySelectorOf(rawSelector)
  const url = instance.url
  if (!url || url === 'about:blank') throw new Error(ACCESSIBILITY_NO_PAGE)
  let source: string
  try {
    source = axeCoreSource()
  } catch (error) {
    throw new Error(`axe-core is missing from this installation, so nothing was checked (${error instanceof Error ? error.message : String(error)}).`)
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const tree = await scripts.send('Page.getFrameTree')
    const frameId = String(tree?.frameTree?.frame?.id ?? '')
    const world = await scripts.send('Page.createIsolatedWorld', { frameId, worldName: ACCESSIBILITY_WORLD_NAME, grantUniveralAccess: false })
    const contextId = Number(world?.executionContextId)
    await scripts.evaluate(`(function (define, module, exports) {\n${source}\n}).call(window, undefined, undefined, undefined); true`, { contextId })
    const run = await Promise.race([
      scripts.evaluate(accessibilityPageRunSource(selector), { contextId }) as Promise<AccessibilityPageRun>,
      new Promise<'timeout'>(resolve => {
        timer = setTimeout(() => resolve('timeout'), ACCESSIBILITY_TIMEOUT_MS)
      }),
    ])
    if (run === 'timeout') {
      throw new Error(`The accessibility check did not finish within ${Math.round(ACCESSIBILITY_TIMEOUT_MS / 1000)} seconds, so nothing is listed. On a very large page, check one part at a time with a selector.`)
    }
    const result = accessibilityResultOf(run ?? { missing: true }, instance.url, selector)
    if (!result.ok) throw new Error(result.message)
    return { text: result.text, problems: result.problems }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (/Execution context was destroyed|Cannot find context|navigat/i.test(message)) {
      throw new Error('The page navigated while it was being checked, so nothing is listed. Check it again once it has loaded.')
    }
    throw error
  } finally {
    if (timer) clearTimeout(timer)
  }
}
