/**
 * The web host's source sign-in (WEB-16 step 5): the popup opened within the click, the hosted callback sent to
 * `oauth:start`, a joined sign-in, a blocked popup (the card's link, else a notice), a pasted code, the timeout, a
 * restart, and `/oauth/done`'s message, which makes the next status check run at once (ok) or ends the wait with its
 * words (anything else).
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { SIGN_IN_RESTARTED, SIGN_IN_TIMED_OUT } from '@nexgile/app-ui/transport/source-oauth'
import { i18n } from '@nexgile/shared/i18n'
import type { BroadcastChannelLike, HostToast } from '../methods/types'
import { browserSignInPopup, createWebSourceOAuth, SIGN_IN_LINK_TOAST_ID, SIGN_IN_POPUP_FEATURES, SIGN_IN_POPUP_NAME, SOURCE_CALLBACK_PATH, type SignInPopup, type SourceOAuthDeps } from '../source-oauth'
import { SOURCE_OAUTH_CHANNEL, SOURCE_OAUTH_DONE } from '../source-oauth-message'

const AUTH_URL = 'https://provider.example/authorize?client_id=c&state=s1'

class Bus {
  listeners = new Set<(event: MessageEvent) => void>()
  opened = 0
  closed = 0
  channel(): BroadcastChannelLike {
    this.opened += 1
    const mine = new Set<(event: MessageEvent) => void>()
    return {
      postMessage: () => {},
      addEventListener: (_type, listener) => { mine.add(listener); this.listeners.add(listener) },
      removeEventListener: (_type, listener) => { mine.delete(listener); this.listeners.delete(listener) },
      close: () => { this.closed += 1; for (const listener of mine) this.listeners.delete(listener) },
    }
  }
  post(data: unknown) {
    for (const listener of [...this.listeners]) listener({ data } as MessageEvent)
  }
}

class Popup implements SignInPopup {
  location = { href: 'about:blank' }
  closed = 0
  close() { this.closed += 1 }
}

interface Harness {
  deps: SourceOAuthDeps
  calls: Array<[string, unknown]>
  events: string[]
  popups: Popup[]
  toasts: HostToast[]
  dismissed: string[]
  tabs: string[]
  bus: Bus
  /** What oauth:status answers next */
  status: { live: boolean; outcome?: unknown }
}

function harness(opts: { start?: unknown | (() => unknown); blocked?: boolean; pollIntervalMs?: number; complete?: unknown } = {}): Harness {
  const h: Harness = {
    calls: [],
    events: [],
    popups: [],
    toasts: [],
    dismissed: [],
    tabs: [],
    bus: new Bus(),
    status: { live: true },
    deps: undefined as unknown as SourceOAuthDeps,
  }
  h.deps = {
    invoke: async (channel: string, ...args: unknown[]) => {
      h.events.push(`invoke ${channel}`)
      h.calls.push([channel, args[0]])
      if (channel === 'oauth:start') {
        const start = typeof opts.start === 'function' ? (opts.start as () => unknown)() : opts.start
        return start ?? { authUrl: AUTH_URL, state: 's1', flowId: 'f1', expiresInMs: 60_000 }
      }
      if (channel === 'oauth:status') return h.status
      if (channel === 'oauth:complete') return opts.complete ?? { success: true, email: 'a@example.com' }
      return undefined
    },
    openPopup: () => {
      h.events.push('popup')
      if (opts.blocked) return null
      const popup = new Popup()
      h.popups.push(popup)
      return popup
    },
    origin: () => 'https://app.nexgile.example',
    broadcastChannel: (name) => {
      expect(name).toBe(SOURCE_OAUTH_CHANNEL)
      return h.bus.channel()
    },
    toast: toast => { h.toasts.push(toast) },
    dismissToast: id => { h.dismissed.push(id) },
    openTab: url => { h.tabs.push(url) },
    log: () => {},
    pollIntervalMs: opts.pollIntervalMs ?? 10,
  }
  return h
}

const channelsOf = (h: Harness) => h.calls.map(([channel]) => channel)
const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms))

describe('performOAuth in the browser', () => {
  test('the popup opens within the call, before oauth:start is answered, and goes to the provider', async () => {
    const h = harness()
    const { performOAuth } = createWebSourceOAuth(h.deps)
    const running = performOAuth({ sourceSlug: 'fake', sessionId: 's', authRequestId: 'a' })
    // Synchronously, as the click handler returns
    expect(h.events[0]).toBe('popup')
    await tick(5)
    expect(h.calls[0]).toEqual(['oauth:start', {
      sourceSlug: 'fake',
      callbackUrl: `https://app.nexgile.example${SOURCE_CALLBACK_PATH}`,
      sessionId: 's',
      authRequestId: 'a',
      joinLive: true,
      restart: undefined,
    }])
    expect(h.popups[0]!.location.href).toBe(AUTH_URL)
    h.status = { live: false, outcome: { success: true, email: 'a@example.com' } }
    expect(await running).toEqual({ success: true, email: 'a@example.com' })
    expect(h.popups[0]!.closed).toBe(0)
    expect(channelsOf(h)).not.toContain('oauth:cancel')
    expect(h.bus.closed).toBe(h.bus.opened)
  })

  test('a sign-in already running for the source is joined: the popup closes and the tab waits for it', async () => {
    const h = harness({ start: { joined: true, flowId: 'f0', expiresInMs: 60_000 } })
    const { performOAuth } = createWebSourceOAuth(h.deps)
    const running = performOAuth({ sourceSlug: 'fake' })
    await tick(5)
    expect(h.popups[0]!.closed).toBe(1)
    h.status = { live: false, outcome: { success: true } }
    expect(await running).toEqual({ success: true })
    expect(h.calls.filter(([channel]) => channel === 'oauth:status').every(([, args]) => (args as { flowId: string }).flowId === 'f0')).toBe(true)
  })

  test('the window of a running sign-in that was open before the page was reloaded stays open (#1115)', async () => {
    const h = harness({ start: { joined: true, flowId: 'f0', expiresInMs: 60_000 } })
    const popup = Object.assign(new Popup(), { reused: true })
    h.deps.openPopup = () => popup
    const { performOAuth } = createWebSourceOAuth(h.deps)
    const running = performOAuth({ sourceSlug: 'fake' })
    await tick(5)
    expect(popup.closed).toBe(0)
    h.status = { live: false, outcome: { success: true } }
    expect(await running).toEqual({ success: true })
  })

  test('a blocked popup gives the card its "Continue sign-in" link, and the wait goes on', async () => {
    const h = harness({ blocked: true })
    const links: string[] = []
    const { performOAuth } = createWebSourceOAuth(h.deps)
    const running = performOAuth({ sourceSlug: 'fake', onSignInLink: url => links.push(url) })
    await tick(5)
    expect(links).toEqual([AUTH_URL])
    expect(h.toasts).toEqual([])
    h.status = { live: false, outcome: { success: true } }
    expect(await running).toEqual({ success: true })
  })

  test('a blocked popup with no card to show the link: a notice whose button opens the provider in a new tab', async () => {
    const h = harness({ blocked: true })
    const { performOAuth } = createWebSourceOAuth(h.deps)
    const running = performOAuth({ sourceSlug: 'fake' })
    await tick(5)
    expect(h.toasts).toHaveLength(1)
    const toast = h.toasts[0]!
    expect(toast).toMatchObject({ id: SIGN_IN_LINK_TOAST_ID, message: i18n.t('web.sourceOAuth.popupBlocked'), sticky: true })
    expect(toast.action?.label).toBe(i18n.t('web.sourceOAuth.continue'))
    toast.action!.onClick()
    expect(h.tabs).toEqual([AUTH_URL])
    h.status = { live: false, outcome: { success: true } }
    await running
    expect(h.dismissed).toEqual([SIGN_IN_LINK_TOAST_ID])
  })

  test('/oauth/done\'s ok makes the next status check run at once', async () => {
    const h = harness({ pollIntervalMs: 60_000 })
    const { performOAuth } = createWebSourceOAuth(h.deps)
    const running = performOAuth({ sourceSlug: 'fake' })
    await tick(5)
    expect(channelsOf(h).filter(channel => channel === 'oauth:status')).toHaveLength(0)
    h.status = { live: false, outcome: { success: true } }
    const started = Date.now()
    h.bus.post({ type: SOURCE_OAUTH_DONE, result: 'ok', source: 'fake' })
    expect(await running).toEqual({ success: true })
    expect(Date.now() - started).toBeLessThan(1_000)
  })

  test('another result from /oauth/done ends the wait with its words and cancels the flow; another source\'s is ignored', async () => {
    const h = harness({ pollIntervalMs: 60_000 })
    const { performOAuth } = createWebSourceOAuth(h.deps)
    const running = performOAuth({ sourceSlug: 'fake' })
    await tick(5)
    h.bus.post({ type: SOURCE_OAUTH_DONE, result: 'signed_out', source: 'other' })
    h.bus.post({ type: 'something-else', result: 'signed_out' })
    h.bus.post({ type: SOURCE_OAUTH_DONE, result: 'not-a-result' })
    await tick(5)
    // A result without a source (the callback could not tell it) applies to this tab's sign-ins
    h.bus.post({ type: SOURCE_OAUTH_DONE, result: 'signed_out' })
    expect(await running).toEqual({ success: false, error: i18n.t('web.sourceOAuth.done.signed_out') })
    await tick(5)
    expect(h.calls.find(([channel]) => channel === 'oauth:cancel')?.[1]).toEqual({ flowId: 'f1', state: 's1', error: i18n.t('web.sourceOAuth.done.signed_out') })
  })

  test('a pasted code completes the sign-in from the tab with the flow\'s state', async () => {
    const h = harness({ pollIntervalMs: 60_000 })
    const { performOAuth, submitOAuthCode } = createWebSourceOAuth(h.deps)
    expect(await submitOAuthCode({ sourceSlug: 'fake', code: 'early' })).toBe(false)
    const running = performOAuth({ sourceSlug: 'fake' })
    await tick(5)
    expect(await submitOAuthCode({ sourceSlug: 'fake', code: '  the-code  ' })).toBe(true)
    expect(await running).toEqual({ success: true, error: undefined, email: 'a@example.com' })
    expect(h.calls.find(([channel]) => channel === 'oauth:complete')?.[1]).toEqual({ flowId: 'f1', code: 'the-code', state: 's1' })
  })

  test('a pasted redirect of another sign-in is refused and the flow cancelled', async () => {
    const h = harness({ pollIntervalMs: 60_000 })
    const { performOAuth, submitOAuthCode } = createWebSourceOAuth(h.deps)
    const running = performOAuth({ sourceSlug: 'fake' })
    await tick(5)
    expect(await submitOAuthCode({ sourceSlug: 'fake', code: 'https://app.nexgile.example/api/v1/oauth/source-callback?code=c&state=other' })).toBe(true)
    const result = await running
    expect(result.success).toBe(false)
    expect(result.error).toContain('different sign-in')
    expect(channelsOf(h)).toContain('oauth:cancel')
    expect(channelsOf(h)).not.toContain('oauth:complete')
  })

  test('the flow\'s lifetime runs out: the tab cancels it and says so', async () => {
    const h = harness({ start: { authUrl: AUTH_URL, state: 's1', flowId: 'f1', expiresInMs: 40 } })
    const { performOAuth } = createWebSourceOAuth(h.deps)
    expect(await performOAuth({ sourceSlug: 'fake' })).toEqual(SIGN_IN_TIMED_OUT)
    expect(h.calls.find(([channel]) => channel === 'oauth:cancel')?.[1]).toEqual({ flowId: 'f1', state: 's1', error: SIGN_IN_TIMED_OUT.error })
  })

  test('a restart replaces the running sign-in, which is cancelled', async () => {
    let n = 0
    const h = harness({ pollIntervalMs: 60_000, start: () => ({ authUrl: AUTH_URL, state: `s${++n}`, flowId: `f${n}`, expiresInMs: 60_000 }) })
    const { performOAuth } = createWebSourceOAuth(h.deps)
    const first = performOAuth({ sourceSlug: 'fake' })
    await tick(5)
    const second = performOAuth({ sourceSlug: 'fake', restart: true })
    expect(await first).toEqual(SIGN_IN_RESTARTED)
    expect(h.calls.find(([channel]) => channel === 'oauth:cancel')?.[1]).toEqual({ flowId: 'f1', state: 's1', error: SIGN_IN_RESTARTED.error })
    h.status = { live: false, outcome: { success: true } }
    h.bus.post({ type: SOURCE_OAUTH_DONE, result: 'ok', source: 'fake' })
    expect(await second).toEqual({ success: true })
  })

  test('a provider address that is not http(s) never reaches the popup or a link', async () => {
    const h = harness({ start: { authUrl: 'javascript:alert(1)', state: 's1', flowId: 'f1' } })
    const links: string[] = []
    const { performOAuth } = createWebSourceOAuth(h.deps)
    const result = await performOAuth({ sourceSlug: 'fake', onSignInLink: url => links.push(url) })
    expect(result).toEqual({ success: false, error: i18n.t('web.sourceOAuth.failed') })
    expect(h.popups[0]!.location.href).toBe('about:blank')
    expect(h.popups[0]!.closed).toBe(1)
    expect(links).toEqual([])
    expect(channelsOf(h)).toContain('oauth:cancel')
  })

  test('oauth:start refused (a viewer, an unsupported callback): the popup closes and the error comes back', async () => {
    const h = harness()
    h.deps.invoke = async (channel: string) => {
      h.calls.push([channel, undefined])
      throw new Error('Unsupported callback URL')
    }
    const { performOAuth } = createWebSourceOAuth(h.deps)
    expect(await performOAuth({ sourceSlug: 'fake' })).toEqual({ success: false, error: 'Unsupported callback URL' })
    expect(h.popups[0]!.closed).toBe(1)
    expect(channelsOf(h)).toEqual(['oauth:start'])
  })
})

describe("the browser's sign-in window (#1115)", () => {
  const realWindow = globalThis.window
  afterEach(() => { globalThis.window = realWindow })

  /** A page whose `window.open` answers with `popup`; what it was asked for is in `asked`. */
  function pageWith(popup: unknown): { asked: unknown[][] } {
    const asked: unknown[][] = []
    globalThis.window = { open: (...args: unknown[]) => { asked.push(args); return popup } } as unknown as typeof globalThis.window
    return { asked }
  }

  test('is opened without an address, so that one that is still open keeps its page until the provider comes', () => {
    let focused = 0
    // A page of another site: its address can be set and not read
    const location = Object.defineProperty({ went: '' }, 'href', {
      get() { throw new DOMException('Blocked a frame', 'SecurityError') },
      set(this: { went: string }, to: string) { this.went = to },
    }) as unknown as { href: string; went: string }
    const page = pageWith({ location, close: () => {}, focus: () => { focused++ } })
    const popup = browserSignInPopup()!
    expect(page.asked).toEqual([['', SIGN_IN_POPUP_NAME, SIGN_IN_POPUP_FEATURES]])
    expect([popup.reused, focused]).toEqual([true, 1])
    popup.location.href = AUTH_URL
    expect(location.went).toBe(AUTH_URL)
  })

  test('is new when it shows no page yet, and nothing when the browser blocked it', () => {
    pageWith({ location: { href: 'about:blank' }, close: () => {}, focus: () => {} })
    expect(browserSignInPopup()!.reused).toBe(false)
    pageWith(null)
    expect(browserSignInPopup()).toBeNull()
  })
})
