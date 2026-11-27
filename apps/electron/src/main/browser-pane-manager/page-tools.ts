/**
 * Console/network logs, waits, keys, downloads, uploads, resize, evaluate, security challenges and scrolling.
 *
 * Part of BrowserPaneManager, split out of browser-pane-manager.ts (issue #90). Functions that take
 * `this: BrowserPaneManager` are the bodies of BrowserPaneManager methods; the class delegates to them.
 */

import { existsSync } from 'fs'
import { Script } from 'vm'
import { validateFilePath, getWorkspaceAllowedDirs } from '@nexgile/server-core/handlers'
import { mainLog } from '../logger'
import { isMobileBrowserDevice } from '@nexgile/shared/protocol'
import type { ElementGeometry } from '../browser-cdp'
import {
  SECURITY_CHALLENGE_CONFIRM_DELAY_MS,
  SECURITY_CHALLENGE_PAGE_SCRIPT,
  classifySecurityChallenge,
  countActionableAxNodes,
  noSecurityChallenge,
  type BrowserSecurityChallenge,
  type SecurityChallengeFacts,
} from '../security-challenge'
import { TOOLBAR_HEIGHT, DEFAULT_WAIT_TIMEOUT_MS, DEFAULT_WAIT_POLL_MS } from './constants'
import type {
  BrowserInstance,
  BrowserConsoleEntry,
  BrowserConsoleOptions,
  BrowserNetworkEntry,
  BrowserNetworkOptions,
  BrowserWaitArgs,
  BrowserWaitResult,
  BrowserKeyArgs,
  BrowserDownloadEntry,
  BrowserDownloadOptions,
} from './types'
import type { BrowserPaneManager } from '../browser-pane-manager'

export function getConsoleLogs(this: BrowserPaneManager, id: string, options?: BrowserConsoleOptions): BrowserConsoleEntry[] {
  const instance = this.requireAliveInstance(id)

  const level = options?.level ?? 'all'
  const limit = Math.max(1, Math.min(500, Number(options?.limit ?? 50)))

  const filtered = level === 'all'
    ? instance.consoleLogs
    : instance.consoleLogs.filter((entry) => entry.level === level)

  return filtered.slice(-limit)
}

export function getNetworkLogs(this: BrowserPaneManager, id: string, options?: BrowserNetworkOptions): BrowserNetworkEntry[] {
  const instance = this.requireAliveInstance(id)

  const statusFilter = options?.status ?? 'all'
  const limit = Math.max(1, Math.min(500, Number(options?.limit ?? 50)))
  const method = options?.method?.toUpperCase()
  const resourceType = options?.resourceType?.toLowerCase()

  const filtered = instance.networkLogs.filter((entry) => {
    if (method && entry.method !== method) return false
    if (resourceType && entry.resourceType.toLowerCase() !== resourceType) return false

    if (statusFilter === 'all') return true
    if (statusFilter === 'failed') return !entry.ok
    if (statusFilter === '2xx') return entry.status >= 200 && entry.status < 300
    if (statusFilter === '3xx') return entry.status >= 300 && entry.status < 400
    if (statusFilter === '4xx') return entry.status >= 400 && entry.status < 500
    if (statusFilter === '5xx') return entry.status >= 500 && entry.status < 600
    return true
  })

  // The list without each request in full: `network-request` gives one (BRW-14)
  return filtered.slice(-limit).map(({ details: _details, ...entry }) => entry)
}

export async function waitFor(this: BrowserPaneManager, id: string, args: BrowserWaitArgs): Promise<BrowserWaitResult> {
  const instance = this.requireAliveInstance(id)

  const timeoutMs = Math.max(100, args.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS)
  const pollMs = Math.max(25, args.pollMs ?? DEFAULT_WAIT_POLL_MS)
  const idleMs = Math.max(100, args.idleMs ?? 700)
  const started = Date.now()

  const until = async (predicate: () => Promise<boolean>, detail: string): Promise<BrowserWaitResult> => {
    while (Date.now() - started <= timeoutMs) {
      if (await predicate()) {
        return {
          ok: true,
          kind: args.kind,
          elapsedMs: Date.now() - started,
          detail,
        }
      }
      await this.sleep(pollMs)
    }
    throw new Error(`Wait timed out after ${timeoutMs}ms (${args.kind})`)
  }

  if (args.kind === 'selector') {
    const selector = args.value?.trim()
    if (!selector) throw new Error('browser_wait selector requires value')
    return until(async () => {
      const exists = await instance.pageView.webContents.executeJavaScript(
        `Boolean(document.querySelector(${JSON.stringify(selector)}))`
      )
      return Boolean(exists)
    }, `selector matched: ${selector}`)
  }

  if (args.kind === 'text') {
    const text = args.value?.trim()
    if (!text) throw new Error('browser_wait text requires value')
    return until(async () => {
      const found = await instance.pageView.webContents.executeJavaScript(
        `document.body && document.body.innerText && document.body.innerText.includes(${JSON.stringify(text)})`
      )
      return Boolean(found)
    }, `text found: ${text}`)
  }

  if (args.kind === 'url') {
    const needle = args.value?.trim()
    if (!needle) throw new Error('browser_wait url requires value')
    return until(async () => {
      return instance.currentUrl.includes(needle)
    }, `url matched: ${needle}`)
  }

  if (args.kind === 'network-idle') {
    const wcId = instance.pageWebContentsId
    return until(async () => {
      const inflight = this.inFlightRequestsByWebContentsId.get(wcId) ?? 0
      const last = this.lastNetworkActivityByWebContentsId.get(wcId) ?? started
      return inflight === 0 && (Date.now() - last) >= idleMs
    }, `network idle for ${idleMs}ms`)
  }

  throw new Error(`Unknown wait kind: ${args.kind}`)
}

export async function sendKey(this: BrowserPaneManager, id: string, args: BrowserKeyArgs): Promise<void> {
  const instance = this.requireAliveInstance(id)

  const key = args.key?.trim()
  if (!key) throw new Error('browser_key requires key')

  const modifiers = (args.modifiers ?? []) as Array<'shift' | 'control' | 'alt' | 'meta'>

  // The interaction lock stops the person's keys while the agent works, never the agent's own
  // (before-input-event runs while each event is dispatched, so the count covers it)
  instance.lockState.agentKeys = (instance.lockState.agentKeys ?? 0) + 1
  try {
    // CDP needs no window focus (agent windows are usually hidden); unknown keys and Ctrl/Cmd
    // shortcuts stay on the native path.
    if (await instance.cdp.pressKey(key, modifiers)) return

    instance.pageView.webContents.sendInputEvent({
      type: 'keyDown',
      keyCode: key,
      modifiers,
    } as any)
    instance.pageView.webContents.sendInputEvent({
      type: 'keyUp',
      keyCode: key,
      modifiers,
    } as any)
  } finally {
    instance.lockState.agentKeys = (instance.lockState.agentKeys ?? 1) - 1
  }
}

export async function getDownloads(this: BrowserPaneManager, id: string, options?: BrowserDownloadOptions): Promise<BrowserDownloadEntry[]> {
  const instance = this.requireAliveInstance(id)

  const action = options?.action ?? 'list'
  const limit = Math.max(1, Math.min(200, Number(options?.limit ?? 20)))

  if (action === 'wait') {
    const timeoutMs = Math.max(100, Number(options?.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS))
    const started = Date.now()
    while (Date.now() - started <= timeoutMs) {
      const hasTerminal = instance.downloads.some((d) => d.state === 'completed' || d.state === 'interrupted' || d.state === 'cancelled')
      if (hasTerminal) break
      await this.sleep(100)
    }
  }

  return instance.downloads.slice(-limit)
}

// validateUploadFilePath removed — uses shared validateFilePath from @nexgile/server-core/handlers

export async function uploadFile(this: BrowserPaneManager, id: string, ref: string, filePaths: string[]): Promise<ElementGeometry> {
  const instance = this.requireAliveInstance(id)

  const safePaths: string[] = []
  for (const p of filePaths) {
    const workspaceId = this.resolveLaunchWorkspaceId()
    const safePath = await validateFilePath(p, getWorkspaceAllowedDirs(workspaceId))
    if (!existsSync(safePath)) throw new Error(`File not found: ${p}`)
    safePaths.push(safePath)
  }

  return instance.cdp.setFileInputFiles(ref, safePaths)
}

/** Electron's words when a script does not compile or throws: the error itself goes to the page's console. */
const SCRIPT_FAILED = /^Script failed to execute\b/

/** The syntax error of a script, as the page's engine words it (V8 here too), or null when it compiles. */
function syntaxErrorOf(script: string): string | null {
  try {
    new Script(script)
    return null
  } catch (error) {
    return error instanceof SyntaxError ? `SyntaxError: ${error.message}` : null
  }
}

/**
 * The agent's `evaluate`: the script runs in the page. When it does not compile or throws, Electron
 * says only "Script failed to execute…", so the agent was never told what went wrong. The result
 * then names the error: the syntax error (nothing ran), or what the page's console reported as
 * uncaught while the script ran. A rejected promise already rejects with its own error.
 */
export async function evaluateInPage(this: BrowserPaneManager, id: string, expression: string): Promise<unknown> {
  const instance = this.requireAliveInstance(id)
  const wc = instance.pageView.webContents
  const uncaught: string[] = []
  const onConsole = (event: unknown, level?: unknown, message?: unknown) => {
    const details = event as { level?: unknown; message?: unknown } | undefined
    const text = typeof message === 'string' ? message : typeof details?.message === 'string' ? details.message : ''
    const isError = level === 3 || details?.level === 'error'
    if (isError && /^Uncaught\b/.test(text)) uncaught.push(text)
  }
  wc.on('console-message', onConsole)
  try {
    return await wc.executeJavaScript(expression)
  } catch (error) {
    if (!(error instanceof Error) || !SCRIPT_FAILED.test(error.message)) throw error
    const syntax = syntaxErrorOf(expression)
    if (syntax) throw new Error(`The script did not run: ${syntax}`)
    const thrown = uncaught.at(-1)?.replace(/^Uncaught\s+/, '')
    if (thrown) throw new Error(`The script threw: ${thrown}`)
    throw error
  } finally {
    wc.removeListener('console-message', onConsole)
  }
}

export function windowResize(this: BrowserPaneManager, id: string, width: number, height: number): { width: number; height: number } {
  const instance = this.requireAliveInstance(id)
  if (isMobileBrowserDevice(instance.device)) {
    throw new Error(`This session is a ${instance.device}: its screen is the device's. Run "device desktop" first to size the window yourself.`)
  }

  const requestedViewportWidth = Math.max(320, Math.floor(width))
  const requestedViewportHeight = Math.max(240, Math.floor(height))
  instance.window.setContentSize(requestedViewportWidth, requestedViewportHeight + TOOLBAR_HEIGHT)

  this.layoutAllViews(instance)

  // Return effective viewport dimensions after OS/window min-size constraints are applied.
  const [appliedContentWidth, appliedContentHeight] = instance.window.getContentSize()
  return {
    width: Math.max(0, Math.floor(appliedContentWidth)),
    height: Math.max(0, Math.floor(appliedContentHeight - TOOLBAR_HEIGHT)),
  }
}

/**
 * Classifies the page (see security-challenge.ts). `detected` means the user has to
 * solve a challenge; it is only reported once a second look confirms it.
 */
export async function detectSecurityChallenge(this: BrowserPaneManager, id: string): Promise<BrowserSecurityChallenge> {
  const instance = this.instances.get(id)
  if (!instance || instance.window.isDestroyed()) return noSecurityChallenge()

  const first = await this.checkSecurityChallenge(instance)
  let verdict = first
  if (first.detected) {
    await this.sleep(SECURITY_CHALLENGE_CONFIRM_DELAY_MS)
    verdict = instance.window.isDestroyed() ? noSecurityChallenge() : await this.checkSecurityChallenge(instance)
  }

  if (verdict.detected || verdict.suspected) {
    mainLog.info(`[browser-pane] security challenge ${verdict.detected ? 'detected' : 'suspected'} id=${id} provider=${verdict.provider} signals=[${verdict.signals.join(', ')}]`)
  } else if (first.detected) {
    mainLog.info(`[browser-pane] security challenge not confirmed on re-check id=${id} provider=${first.provider} signals=[${first.signals.join(', ')}]`)
  }

  return verdict
}

/** One look at the page: a page-script round trip plus accessibility counts, then the classifier. */
export async function checkSecurityChallenge(this: BrowserPaneManager, instance: BrowserInstance): Promise<BrowserSecurityChallenge> {
  const pageWc = instance.pageView.webContents
  const url = instance.currentUrl
  const facts: SecurityChallengeFacts = { url, loading: pageWc.isLoading(), urlChanged: false, page: null, ax: null }

  // Mid-navigation there is no verdict to give, and executeJavaScript would wait for the load.
  if (!facts.loading) {
    try {
      facts.page = await pageWc.executeJavaScript(SECURITY_CHALLENGE_PAGE_SCRIPT)
    } catch {
      // JS evaluation can fail if the page is in a weird state; without facts there is no verdict.
    }
    if (facts.page) {
      try {
        const snapshot = await instance.cdp.getAccessibilitySnapshot()
        facts.ax = { nodes: snapshot.nodes.length, actionable: countActionableAxNodes(snapshot.nodes) }
      } catch {
        // AX snapshot can fail transiently during navigation; it is context only.
      }
    }
    facts.urlChanged = instance.currentUrl !== url
  }

  try {
    return classifySecurityChallenge(facts)
  } catch {
    // A page that patches DOM built-ins can hand back malformed facts; never fail the calling command.
    return noSecurityChallenge()
  }
}

export async function scroll(this: BrowserPaneManager, id: string, direction: 'up' | 'down' | 'left' | 'right', amount = 500): Promise<void> {
  const instance = this.requireAliveInstance(id)

  const deltaX = direction === 'left' ? -amount : direction === 'right' ? amount : 0
  const deltaY = direction === 'up' ? -amount : direction === 'down' ? amount : 0

  await instance.pageView.webContents.executeJavaScript(`window.scrollBy(${deltaX}, ${deltaY})`)
}
