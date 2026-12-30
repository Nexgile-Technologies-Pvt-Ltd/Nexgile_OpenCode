/**
 * What the cloud browser runs in every page before the page's own scripts, and how the agent's
 * scripts run in a page.
 *
 * The clipboard (RUN-06 step 5). Headless Chromium has one clipboard for the whole browser, shared
 * by every member's pages, so each browser keeps its own in memory and the pages never reach the
 * real one: `navigator.clipboard` reads and writes it through a binding, a copy or cut puts the
 * selection (or what the page set) in it, and the agent's paste types it. No context is granted
 * `clipboard-read`, so no page reads what another member's page copied.
 *
 * Popups. A page that opens a window (`window.open`, a `target=_blank` link) says so at once, so the
 * click that opened it can report it; the cloud browser closes popups (it shows no windows).
 */

import type { CDPSession, Page } from 'playwright-core'
import { Script } from 'node:vm'
import { type CdpSender, sendThroughNavigation } from './cdp-send'

export const CLIPBOARD_WRITE_BINDING = '__nexgileClipboardWrite'
export const CLIPBOARD_READ_BINDING = '__nexgileClipboardRead'
export const POPUP_BINDING = '__nexgilePopupOpened'

/** The in-page side of the browser's own clipboard. */
export const CLIPBOARD_SCRIPT = String.raw`(() => {
  if (window.__nexgileClipboard) return
  window.__nexgileClipboard = true
  const write = (text) => { try { window.${CLIPBOARD_WRITE_BINDING}(String(text)) } catch {} }
  const read = () => { try { return Promise.resolve(window.${CLIPBOARD_READ_BINDING}()).then(String) } catch { return Promise.resolve('') } }
  const clipboard = navigator.clipboard
  if (clipboard) {
    try {
      Object.defineProperty(clipboard, 'writeText', { configurable: true, value: (text) => { write(text); return Promise.resolve() } })
      Object.defineProperty(clipboard, 'readText', { configurable: true, value: () => read() })
      Object.defineProperty(clipboard, 'write', { configurable: true, value: async (items) => {
        for (const item of items || []) {
          if (item && item.types && item.types.includes('text/plain')) { write(await (await item.getType('text/plain')).text()); return }
        }
      } })
      Object.defineProperty(clipboard, 'read', { configurable: true, value: async () => {
        const text = await read()
        return [new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }) })]
      } })
    } catch {}
  }
  // A copy or cut: what the page set on the event, else the selection
  let copying = null
  const selectionText = () => {
    const active = document.activeElement
    if (active && (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) && typeof active.selectionStart === 'number') {
      return active.value.slice(active.selectionStart, active.selectionEnd ?? active.selectionStart)
    }
    return String(getSelection() || '')
  }
  const setData = DataTransfer.prototype.setData
  DataTransfer.prototype.setData = function (format, data) {
    if (copying && copying.event.clipboardData === this && /^text(\/plain)?$/i.test(String(format))) copying.set = String(data)
    return setData.call(this, format, data)
  }
  const onCopy = (event) => {
    const current = { event, text: selectionText() }
    copying = current
    setTimeout(() => {
      if (copying === current) copying = null
      // Cancelled: only what the page set is copied; else the selection, as the browser copies it
      if (event.defaultPrevented) {
        if (current.set !== undefined) write(current.set)
        return
      }
      write(current.text)
    }, 0)
  }
  document.addEventListener('copy', onCopy, true)
  document.addEventListener('cut', onCopy, true)
})()`

/** The in-page side of popups: say at once that the page opened one. */
export const POPUP_SCRIPT = String.raw`(() => {
  if (window.__nexgilePopups) return
  window.__nexgilePopups = true
  const say = (url) => { try { window.${POPUP_BINDING}(String(url || 'about:blank')) } catch {} }
  const open = window.open
  window.open = function (url, ...rest) {
    try { say(url ? new URL(url, location.href).href : 'about:blank') } catch { say(url) }
    return open.call(this, url, ...rest)
  }
  document.addEventListener('click', (event) => {
    const link = event.target && event.target.closest ? event.target.closest('a[target]') : null
    if (link && link.target && link.target !== '_self' && link.target !== '_parent' && link.target !== '_top' && link.href) say(link.href)
  }, true)
})()`

/** The syntax error of a script, as the page's engine words it (V8 here too), or null when it compiles. */
export function syntaxErrorOf(script: string): string | null {
  try {
    new Script(script)
    return null
  } catch (error) {
    return error instanceof SyntaxError ? `SyntaxError: ${error.message}` : null
  }
}

/** A CDP session of the page for its scripts, apart from BrowserCDP's (which detaches when quiet). */
export class PageScripts {
  private session: CDPSession | null = null
  private opening: Promise<CDPSession> | null = null
  private runtimeEnabled = false

  constructor(private readonly page: Page) {}

  private async client(): Promise<CDPSession> {
    if (this.session) return this.session
    this.opening ??= this.page.context().newCDPSession(this.page).then((session) => {
      this.session = session
      return session
    }).finally(() => { this.opening = null })
    return this.opening
  }

  /**
   * Opens the session. To be done before the page loads anything: a session that is opened while a script of the page runs waits for that script,
   * and so it could never stop one that has no end (`hung-page.ts`).
   */
  async open(): Promise<void> {
    await this.client()
  }

  /** Raw CDP on the page (navigation history, isolated worlds). */
  async send(method: string, params?: Record<string, unknown>): Promise<any> {
    const session = await this.client()
    try {
      return await sendThroughNavigation(session as unknown as CdpSender, method, params)
    } catch (error) {
      if (/closed|detached/i.test(String(error))) {
        this.session = null
        this.runtimeEnabled = false
      }
      throw error
    }
  }

  /**
   * The agent's `evaluate`, as the desktop's `executeJavaScript`: the script runs in the page as a
   * classic script (a page's script policy does not refuse it), a promise is awaited, the value comes
   * back as JSON. When it does not compile or throws, the error says which (desktop's words).
   */
  async evaluate(expression: string, options: { contextId?: number } = {}): Promise<unknown> {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
      ...(options.contextId !== undefined ? { contextId: options.contextId } : {}),
    })
    if (result?.exceptionDetails) {
      const syntax = await this.syntaxErrorInPage(expression, options.contextId)
      if (syntax) throw new Error(`The script did not run: ${syntax}`)
      const description = String(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? 'an error')
      throw new Error(`The script threw: ${description.split('\n')[0]}`)
    }
    return result?.result?.value
  }

  /** The page's engine compiles the script without running it: its syntax error, or null. */
  private async syntaxErrorInPage(expression: string, contextId: number | undefined): Promise<string | null> {
    try {
      if (!this.runtimeEnabled) {
        await this.send('Runtime.enable')
        this.runtimeEnabled = true
      }
      const compiled = await this.send('Runtime.compileScript', {
        expression,
        sourceURL: '',
        persistScript: false,
        ...(contextId !== undefined ? { executionContextId: contextId } : {}),
      })
      const details = compiled?.exceptionDetails
      if (!details) return null
      return String(details.exception?.description ?? details.text ?? 'SyntaxError').split('\n')[0]!
    } catch {
      return syntaxErrorOf(expression)
    }
  }

  detach(): void {
    const session = this.session
    this.session = null
    this.runtimeEnabled = false
    if (session) void session.detach().catch(() => {})
  }
}
