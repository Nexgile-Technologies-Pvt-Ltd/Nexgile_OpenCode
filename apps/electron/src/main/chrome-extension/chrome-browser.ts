/**
 * The agent's browser commands, run in the user's own Chrome (issue #75, CW-53).
 *
 * `ChromeBrowserController.paneFnsFor(sessionId)` gives the same `BrowserPaneFns` the built-in
 * browser gives, so `browser_tool` works unchanged; only where the page lives differs. Each session
 * gets its own tab, opened by the agent in the "Nexgile" tab group; the agent never touches the
 * user's other tabs.
 */

import { existsSync } from 'fs'
import { validateFilePath, getWorkspaceAllowedDirs } from '@nexgile/server-core/handlers'
import type { BrowserPaneFns } from '@nexgile/shared/agent'
import { getBrowserSitePolicy } from '@nexgile/shared/config/storage'
import { compileBrowserSitePolicy, evaluateSitePolicy, type CompiledSitePolicy } from '@nexgile/shared/config/browser-site-policy'
import { typedHostAddress, typedSearchAddress } from '@nexgile/shared/utils/typed-address'
import {
  SECURITY_CHALLENGE_PAGE_SCRIPT,
  classifySecurityChallenge,
  countActionableAxNodes,
  noSecurityChallenge,
  type SecurityChallengeFacts,
} from '../security-challenge'
import type { ElementGeometry } from '../browser-cdp'
import { ChromeTab, type ChromeTabInfo } from './chrome-tab'
import type { ChromeExtensionServer } from './server'

const NAVIGATION_TIMEOUT_MS = 30_000
const DEFAULT_WAIT_TIMEOUT_MS = 10_000
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

/** Same rules as the built-in browser: a bare host gets its scheme, anything else is a search. */
export function normalizeNavigationUrl(url: string): string {
  const trimmed = url.trim()
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) || trimmed.startsWith('about:')) return trimmed
  return typedHostAddress(trimmed) ?? typedSearchAddress(trimmed)
}

/**
 * The site allow-list and block-list (issue #16) as saved in Settings, read each time so a change
 * applies to the next command without a restart. An unreadable config refuses nothing.
 */
export function storedSitePolicy(): CompiledSitePolicy {
  try {
    return compileBrowserSitePolicy(getBrowserSitePolicy())
  } catch {
    return compileBrowserSitePolicy(null)
  }
}

/** Thrown when the site policy refuses a page in the user's Chrome; same wording as the built-in browser. */
export class ChromeSitePolicyError extends Error {
  constructor(readonly url: string, message: string) {
    super(`Navigation to ${url} was refused: ${message}`)
    this.name = 'ChromeSitePolicyError'
  }
}

function instanceIdFor(tabId: number): string {
  return `chrome-tab-${tabId}`
}

function tabIdFrom(instanceId: string | undefined): number | null {
  const match = /^chrome-tab-(\d+)$/.exec(instanceId ?? '')
  return match ? Number(match[1]) : null
}

export class ChromeBrowserController {
  /** Agent tab per session */
  private tabs = new Map<string, ChromeTab>()

  constructor(
    private readonly server: ChromeExtensionServer,
    private readonly workspaceForSession: (sessionId: string) => string | null = () => null,
    private readonly sitePolicy: () => CompiledSitePolicy = storedSitePolicy,
  ) {
    server.on('event', (name: string, params: any) => this.onEvent(name, params))
    server.on('disconnected', () => {
      for (const tab of this.tabs.values()) tab.handleDetached()
    })
  }

  private tabById(tabId: number): ChromeTab | undefined {
    for (const tab of this.tabs.values()) if (tab.tabId === tabId) return tab
    return undefined
  }

  private onEvent(name: string, params: any): void {
    const tab = typeof params?.tabId === 'number' ? this.tabById(params.tabId) : undefined
    if (!tab) return
    if (name === 'debugger.event') {
      tab.handleCdpEvent(params.method, params.params)
      if (params.method === 'Page.frameNavigated' && !params.params?.frame?.parentId) this.leaveIfRefused(tab)
    } else if (name === 'tabs.updated') {
      tab.handleTabUpdate(params as ChromeTabInfo)
      this.leaveIfRefused(tab)
    } else if (name === 'debugger.detached') tab.handleDetached()
    else if (name === 'tabs.removed') {
      tab.markClosed()
      for (const [sessionId, t] of this.tabs) if (t === tab) this.tabs.delete(sessionId)
    }
  }

  /** The session's tab, opening one when it has none (or the old one was closed). */
  async tabFor(sessionId: string, options: { url?: string; activate?: boolean } = {}): Promise<ChromeTab> {
    const existing = this.tabs.get(sessionId)
    if (existing && !existing.isClosed) {
      const info = await this.server.request<ChromeTabInfo | null>('tabs.get', { tabId: existing.tabId })
      if (info) {
        existing.handleTabUpdate(info)
        if (options.activate) await this.server.request('tabs.activate', { tabId: existing.tabId })
        return existing
      }
      existing.markClosed()
    }
    const info = await this.server.request<ChromeTabInfo>('tabs.create', { url: options.url ?? 'about:blank', active: true })
    const tab = new ChromeTab(info.tabId, this.server, info)
    this.tabs.set(sessionId, tab)
    return tab
  }

  existingTab(sessionId: string): ChromeTab | undefined {
    const tab = this.tabs.get(sessionId)
    return tab && !tab.isClosed ? tab : undefined
  }

  private async evaluate<T = unknown>(tab: ChromeTab, expression: string): Promise<T> {
    const result = await tab.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result?.exceptionDetails) {
      throw new Error(String(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? 'Evaluation failed'))
    }
    return result?.result?.value as T
  }

  private async waitForLoad(tab: ChromeTab, timeoutMs: number): Promise<void> {
    const started = Date.now()
    // Give the navigation a moment to start before reading readyState of the old page
    await sleep(50)
    while (Date.now() - started < timeoutMs) {
      try {
        const state = await this.evaluate<string>(tab, 'document.readyState')
        if (state === 'complete' && !tab.loading) return
        if (state === 'complete' && Date.now() - started > 1_000) return
      } catch {
        // The page is mid-navigation; ask again
      }
      await sleep(100)
    }
    throw new Error(`Navigation timed out after ${timeoutMs / 1000}s`)
  }

  /**
   * Any way the agent tab reaches a refused page (a form it submitted, a script, a redirect, a
   * link): leave it for about:blank. The command that caused it reports the refusal.
   */
  private leaveIfRefused(tab: ChromeTab): void {
    if (tab.isClosed || evaluateSitePolicy(tab.url, this.sitePolicy()).allowed) return
    void tab.send('Page.navigate', { url: 'about:blank' }).catch(() => {})
  }

  /** Throw before opening a page the site policy refuses. */
  private assertSiteAllowed(url: string): void {
    const decision = evaluateSitePolicy(url, this.sitePolicy())
    if (!decision.allowed) throw new ChromeSitePolicyError(url, decision.message)
  }

  /**
   * After a navigation, link click or redirect: if the tab ended up on a page the site policy
   * refuses, leave it (about:blank) and say why. The agent tab is the only one checked; the
   * user's own tabs are never touched.
   */
  private async enforceSitePolicy(tab: ChromeTab): Promise<void> {
    const { url } = await this.refreshInfo(tab)
    const decision = evaluateSitePolicy(url, this.sitePolicy())
    if (decision.allowed) return
    try {
      await tab.send('Page.navigate', { url: 'about:blank' })
      await this.refreshInfo(tab)
    } catch {
      // The error below still reports the refusal
    }
    throw new ChromeSitePolicyError(url, decision.message)
  }

  private async refreshInfo(tab: ChromeTab): Promise<{ url: string; title: string }> {
    const info = await this.server.request<ChromeTabInfo | null>('tabs.get', { tabId: tab.tabId })
    if (info) tab.handleTabUpdate(info)
    return { url: tab.url, title: tab.title }
  }

  private async geometryScreenshot(tab: ChromeTab, clip: { x: number; y: number; width: number; height: number } | null, format: 'png' | 'jpeg', quality?: number) {
    const params: Record<string, unknown> = { format, captureBeyondViewport: false }
    if (format === 'jpeg') params.quality = quality ?? 80
    if (clip) params.clip = { ...clip, scale: 1 }
    const result = await tab.send('Page.captureScreenshot', params)
    return Buffer.from(String(result?.data ?? ''), 'base64')
  }

  paneFnsFor(sessionId: string): BrowserPaneFns {
    const tab = () => this.tabFor(sessionId)

    const fns: BrowserPaneFns = {
      openPanel: async (options) => {
        const t = await this.tabFor(sessionId, { activate: !options?.background })
        return { instanceId: instanceIdFor(t.tabId) }
      },
      navigate: async (url) => {
        const t = await tab()
        const target = normalizeNavigationUrl(url)
        this.assertSiteAllowed(target)
        const result = await t.send('Page.navigate', { url: target })
        if (result?.errorText) throw new Error(`Navigation to "${target}" failed: ${result.errorText}`)
        await this.waitForLoad(t, NAVIGATION_TIMEOUT_MS)
        await this.enforceSitePolicy(t)
        return this.refreshInfo(t)
      },
      snapshot: async () => {
        const t = await tab()
        const snapshot = await t.cdp.getAccessibilitySnapshot()
        return { ...snapshot, ...(await this.refreshInfo(t)) }
      },
      click: async (ref, options) => {
        const t = await tab()
        const navigation = options?.waitFor === 'navigation' ? t.nextNavigation(Math.max(100, options.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS)) : null
        navigation?.catch(() => {})
        const { via, note } = await t.cdp.clickElement(ref)
        if (navigation) {
          await navigation.catch(() => {
            throw new Error(`Click navigation wait timed out (no navigation event observed). Tip: retry with "click ${ref}" (no navigation wait), then use "wait url <pattern>" or "wait network-idle".`)
          })
        } else if (options?.waitFor === 'network-idle') {
          await fns.waitFor({ kind: 'network-idle', timeoutMs: options.timeoutMs })
        }
        await this.enforceSitePolicy(t)
        return { via, ...(note ? { note } : {}) }
      },
      clickAt: async (x, y) => { await (await tab()).cdp.clickAtCoordinates(x, y) },
      drag: async (x1, y1, x2, y2) => (await tab()).cdp.drag(x1, y1, x2, y2),
      fill: async (ref, value) => {
        const { maxLength } = await (await tab()).cdp.fillElement(ref, value)
        return maxLength === undefined ? {} : { maxLength }
      },
      type: async (text) => (await tab()).cdp.typeText(text),
      select: async (ref, value) => { await (await tab()).cdp.selectOption(ref, value) },
      setClipboard: async (text) => (await tab()).cdp.setClipboard(text),
      getClipboard: async () => (await tab()).cdp.getClipboard(),
      screenshot: async (options) => {
        const t = await tab()
        const format = options?.format ?? 'png'
        const annotate = !!options?.annotate
        const geometries: ElementGeometry[] = []
        let refs = options?.refs ?? []
        if (annotate) {
          const snapshot = await t.cdp.getAccessibilitySnapshot().catch(() => null)
          refs = snapshot?.nodes.map(n => n.ref) ?? []
        }
        const settled = await Promise.allSettled(refs.map(ref => t.cdp.getElementGeometry(ref)))
        for (const result of settled) if (result.status === 'fulfilled') geometries.push(result.value)
        const viewport = await t.cdp.getViewportMetrics()
        const onScreen = geometries.filter(({ box }) => box.width > 0 && box.height > 0 && box.x < viewport.width && box.y < viewport.height && box.x + box.width > 0 && box.y + box.height > 0).slice(0, 100)
        if (onScreen.length > 0) await t.cdp.renderTemporaryOverlay({ geometries: onScreen, includeClickPoints: true }).catch(() => {})
        try {
          const imageBuffer = await this.geometryScreenshot(t, null, format, options?.jpegQuality)
          const mode = annotate || options?.mode === 'agent' ? 'agent' : 'raw'
          return {
            imageBuffer,
            imageFormat: format,
            metadata: mode === 'agent' || options?.includeMetadata
              ? { mode, browser: 'chrome', viewport, targets: onScreen.map(g => ({ ref: g.ref, role: g.role, name: g.name, box: g.box, clickPoint: g.clickPoint })) }
              : undefined,
          }
        } finally {
          if (onScreen.length > 0) await t.cdp.clearTemporaryOverlay().catch(() => {})
        }
      },
      screenshotRegion: async (args) => {
        const t = await tab()
        const padding = Math.max(0, args.padding ?? 0)
        let box: { x: number; y: number; width: number; height: number }
        if (args.ref) box = (await t.cdp.getElementGeometry(args.ref)).box
        else if (args.selector) box = (await t.cdp.getElementGeometryBySelector(args.selector)).box
        else if (args.x !== undefined && args.y !== undefined && args.width && args.height) box = { x: args.x, y: args.y, width: args.width, height: args.height }
        else throw new Error('screenshot-region needs x y width height, --ref or --selector')
        const clip = { x: Math.max(0, box.x - padding), y: Math.max(0, box.y - padding), width: box.width + padding * 2, height: box.height + padding * 2 }
        const format = args.format ?? 'png'
        return { imageBuffer: await this.geometryScreenshot(t, clip, format, args.jpegQuality), imageFormat: format, metadata: { target: clip } }
      },
      getConsoleLogs: async (options) => {
        const t = await tab()
        const level = options?.level ?? 'all'
        const limit = Math.max(1, Math.min(500, Number(options?.limit ?? 50)))
        return (level === 'all' ? t.consoleLogs : t.consoleLogs.filter(e => e.level === level)).slice(-limit)
      },
      windowResize: async ({ width, height }) => {
        const t = await tab()
        return this.server.request('windows.resize', { tabId: t.tabId, width: Math.max(320, Math.floor(width)), height: Math.max(240, Math.floor(height)) })
      },
      getNetworkLogs: async (options) => {
        const t = await tab()
        const status = options?.status ?? 'all'
        const limit = Math.max(1, Math.min(500, Number(options?.limit ?? 50)))
        const method = options?.method?.toUpperCase()
        const resourceType = options?.resourceType?.toLowerCase()
        return t.networkLogs.filter(e => {
          if (method && e.method !== method) return false
          if (resourceType && e.resourceType !== resourceType) return false
          if (status === 'failed') return !e.ok
          if (status === '2xx') return e.status >= 200 && e.status < 300
          if (status === '3xx') return e.status >= 300 && e.status < 400
          if (status === '4xx') return e.status >= 400 && e.status < 500
          if (status === '5xx') return e.status >= 500 && e.status < 600
          return true
        }).slice(-limit)
      },
      waitFor: async (args) => {
        const t = await tab()
        const timeoutMs = Math.max(100, args.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS)
        const pollMs = Math.max(25, args.pollMs ?? 100)
        const idleMs = Math.max(100, args.idleMs ?? 700)
        const started = Date.now()
        const value = args.value?.trim() ?? ''
        if (args.kind !== 'network-idle' && !value) throw new Error(`browser_wait ${args.kind} requires value`)
        const check = async (): Promise<boolean> => {
          switch (args.kind) {
            case 'selector': return !!(await this.evaluate(t, `Boolean(document.querySelector(${JSON.stringify(value)}))`).catch(() => false))
            case 'text': return !!(await this.evaluate(t, `!!(document.body && document.body.innerText.includes(${JSON.stringify(value)}))`).catch(() => false))
            case 'url': return t.url.includes(value)
            case 'network-idle': return t.inflight.size === 0 && Date.now() - t.lastNetworkActivity >= idleMs
          }
        }
        while (Date.now() - started <= timeoutMs) {
          if (await check()) {
            const detail = args.kind === 'network-idle' ? `network idle for ${idleMs}ms` : args.kind === 'url' ? `url matched: ${value}` : args.kind === 'text' ? `text found: ${value}` : `selector matched: ${value}`
            return { ok: true, kind: args.kind, elapsedMs: Date.now() - started, detail }
          }
          await sleep(pollMs)
        }
        throw new Error(`Wait timed out after ${timeoutMs}ms (${args.kind})`)
      },
      sendKey: async ({ key, modifiers }) => {
        const t = await tab()
        if (!key?.trim()) throw new Error('browser_key requires key')
        if (!(await t.cdp.pressKey(key.trim(), modifiers ?? []))) {
          await t.send('Input.dispatchKeyEvent', { type: 'keyDown', key: key.trim() })
          await t.send('Input.dispatchKeyEvent', { type: 'keyUp', key: key.trim() })
        }
      },
      getDownloads: async (options) => {
        const limit = Math.max(1, Math.min(200, Number(options?.limit ?? 20)))
        if (options?.action === 'wait') {
          const before = await this.server.request<Array<{ id: string; state: string }>>('downloads.search', { limit: 50 })
          const known = new Map(before.map(d => [d.id, d.state]))
          const timeoutMs = Math.max(100, Number(options.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS))
          const started = Date.now()
          while (Date.now() - started <= timeoutMs) {
            const now = await this.server.request<Array<{ id: string; state: string }>>('downloads.search', { limit: 50 })
            if (now.some(d => d.state !== 'progressing' && known.get(d.id) !== d.state)) break
            await sleep(200)
          }
        }
        return this.server.request('downloads.search', { limit })
      },
      upload: async (ref, filePaths) => {
        const t = await tab()
        const workspaceId = this.workspaceForSession(sessionId)
        const safe: string[] = []
        for (const p of filePaths) {
          const path = await validateFilePath(p, getWorkspaceAllowedDirs(workspaceId))
          if (!existsSync(path)) throw new Error(`File not found: ${p}`)
          safe.push(path)
        }
        await t.cdp.setFileInputFiles(ref, safe)
      },
      scroll: async (direction, amount = 500) => {
        const t = await tab()
        const dx = direction === 'left' ? -amount : direction === 'right' ? amount : 0
        const dy = direction === 'up' ? -amount : direction === 'down' ? amount : 0
        await this.evaluate(t, `window.scrollBy(${dx}, ${dy})`)
      },
      goBack: async () => {
        const t = await tab()
        await this.evaluate(t, 'history.back()')
        await this.waitForLoad(t, NAVIGATION_TIMEOUT_MS).catch(() => {})
        await this.enforceSitePolicy(t)
      },
      goForward: async () => {
        const t = await tab()
        await this.evaluate(t, 'history.forward()')
        await this.waitForLoad(t, NAVIGATION_TIMEOUT_MS).catch(() => {})
        await this.enforceSitePolicy(t)
      },
      evaluate: async (expression) => this.evaluate(await tab(), expression),
      focusWindow: async (instanceId) => {
        const wanted = tabIdFrom(instanceId)
        const own = this.existingTab(sessionId)
        if (wanted !== null && own?.tabId !== wanted) throw new Error(`Browser window "${instanceId}" is not this session's Chrome tab. Use "windows" to list them.`)
        const t = await this.tabFor(sessionId, { activate: true })
        const info = await this.refreshInfo(t)
        return { instanceId: instanceIdFor(t.tabId), ...info }
      },
      releaseControl: async () => {
        const t = this.existingTab(sessionId)
        if (!t) return { action: 'noop', affectedIds: [], reason: 'This session has no Chrome tab.' }
        await t.release()
        return { action: 'released', resolvedInstanceId: instanceIdFor(t.tabId), affectedIds: [instanceIdFor(t.tabId)] }
      },
      closeWindow: async () => {
        const t = this.existingTab(sessionId)
        if (!t) return { action: 'noop', affectedIds: [], reason: 'This session has no Chrome tab.' }
        await this.server.request('tabs.close', { tabId: t.tabId }).catch(() => {})
        t.markClosed()
        this.tabs.delete(sessionId)
        return { action: 'closed', resolvedInstanceId: instanceIdFor(t.tabId), affectedIds: [instanceIdFor(t.tabId)] }
      },
      hideWindow: async () => {
        const t = this.existingTab(sessionId)
        if (!t) return { action: 'noop', affectedIds: [], reason: 'This session has no Chrome tab.' }
        // A tab in the user's Chrome cannot be hidden; stop driving it instead
        await t.release()
        return { action: 'released', resolvedInstanceId: instanceIdFor(t.tabId), affectedIds: [instanceIdFor(t.tabId)], reason: 'Tabs in your Chrome cannot be hidden; the agent let go of it instead.' }
      },
      listWindows: async () => {
        const tabs = await this.server.request<ChromeTabInfo[]>('tabs.list', {})
        const own = this.existingTab(sessionId)
        return tabs.map(info => {
          const owner = [...this.tabs.entries()].find(([, t]) => t.tabId === info.tabId)?.[0] ?? null
          return {
            id: instanceIdFor(info.tabId),
            title: info.title,
            url: info.url,
            isVisible: !!info.active,
            ownerType: 'session' as const,
            ownerSessionId: owner,
            boundSessionId: owner,
            agentControlActive: own?.tabId === info.tabId,
          }
        })
      },
      detectChallenge: async () => {
        const t = await tab()
        const facts: SecurityChallengeFacts = { url: t.url, loading: t.loading, urlChanged: false, page: null, ax: null }
        try {
          facts.page = await this.evaluate(t, SECURITY_CHALLENGE_PAGE_SCRIPT)
          if (facts.page) {
            const snapshot = await t.cdp.getAccessibilitySnapshot().catch(() => null)
            if (snapshot) facts.ax = { nodes: snapshot.nodes.length, actionable: countActionableAxNodes(snapshot.nodes) }
          }
        } catch {
          return noSecurityChallenge()
        }
        try {
          return classifySecurityChallenge(facts)
        } catch {
          return noSecurityChallenge()
        }
      },
    }
    return fns
  }
}
