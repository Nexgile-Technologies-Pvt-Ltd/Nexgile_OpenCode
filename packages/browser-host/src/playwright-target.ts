/**
 * The shared BrowserCDP (`@nexgile/server-core/browser`) on a Playwright page: its CDP session comes
 * from `context.newCDPSession(page)` and goes again when BrowserCDP detaches after a quiet spell.
 *
 * Playwright's CDPSession emits each CDP event under its method name and has no catch-all, so the
 * session's `emit` is wrapped to hand every event (`Domain.event`) to BrowserCDP's listeners. A page
 * that closes, or a browser that goes away, is BrowserCDP's detach.
 */

import type { CDPSession, Page } from 'playwright-core'
import type { CdpTarget } from '@nexgile/server-core/browser'
import { type CdpSender, sendThroughNavigation } from './cdp-send'

type EventListener = (method: string, params: any) => void

export function playwrightCdpTarget(page: Page): CdpTarget {
  let session: CDPSession | null = null
  let attaching: Promise<void> | null = null
  const eventListeners = new Set<EventListener>()
  const detachListeners = new Set<() => void>()

  const lose = () => {
    if (!session) return
    session = null
    for (const listener of [...detachListeners]) listener()
  }
  page.once('close', lose)
  page.context().browser()?.once('disconnected', lose)

  const open = async (): Promise<void> => {
    const opened = await page.context().newCDPSession(page)
    const emitter = opened as unknown as { emit: (event: string | symbol, ...args: unknown[]) => boolean }
    const emit = emitter.emit.bind(opened)
    ;emitter.emit = (event, ...args) => {
      if (typeof event === 'string' && event.includes('.') && session === opened) {
        for (const listener of [...eventListeners]) listener(event, args[0])
      }
      return emit(event, ...args)
    }
    session = opened
  }

  return {
    attach: async () => {
      if (session) throw new Error('Already attached')
      if (page.isClosed()) throw new Error('The page is closed')
      attaching ??= open().finally(() => { attaching = null })
      await attaching
    },
    detach: () => {
      const current = session
      session = null
      if (current) void current.detach().catch(() => {})
    },
    send: async (method, params) => {
      if (!session) {
        if (attaching) await attaching
        if (!session) throw new Error('The browser\'s debugger is not attached')
      }
      try {
        return await sendThroughNavigation(session as unknown as CdpSender, method, params)
      } catch (error) {
        // The page or browser went while the command ran: that is a detach, not only this error
        if (page.isClosed() || /Target page, context or browser has been closed|Session closed|Target closed/i.test(String(error))) lose()
        throw error
      }
    },
    onEvent: (listener) => {
      eventListeners.add(listener)
      return () => { eventListeners.delete(listener) }
    },
    onDetach: (listener) => {
      detachListeners.add(listener)
      return () => { detachListeners.delete(listener) }
    },
    isDestroyed: () => page.isClosed(),
    url: () => (page.isClosed() ? '' : page.url()),
    // Playwright's title() is async; the manager keeps the last one it read
    title: () => titles.get(page) ?? '',
  }
}

/** The last title read for each page (Playwright reads it with a round trip). */
const titles = new WeakMap<Page, string>()

/** What Playwright answers in place of a title while another page is on its way: its own words, no page's title. */
const PLAYWRIGHT_LOADING = /^Loading [a-z][a-z0-9+.-]*:\S*$/i

/** Read the page's title now, for the CDP target's synchronous `title()`. */
export async function refreshTitle(page: Page): Promise<string> {
  try {
    const title = await page.title()
    if (PLAYWRIGHT_LOADING.test(title)) return titles.get(page) ?? ''
    titles.set(page, title)
    return title
  } catch {
    return titles.get(page) ?? ''
  }
}
