/**
 * For browser tests of Studio: every button that changes something is pressed once more, by itself. With `NEXGILE_E2E_PRESS_AGAIN=twice` while the service
 * still works on the first press, and with `=lost` after the answer to the first one got lost (`apps/web/e2e/README.md`, "Every press once more").
 * The tests stay as they are, so a green one says that the person got to the same end. What each press did is a line of `NEXGILE_E2E_PRESS_AGAIN_LOG`.
 */
import { appendFileSync } from 'node:fs'
import type { Browser } from '@playwright/test'
import { ROUTES } from '@nexgile/platform-client'

export type PressAgain = 'twice' | 'lost'

type Stands = 'pressed' | 'locked' | 'gone'

/** What a page tells of one press. `second`: whether the second press sent something, and with the key of the first (`same key`), so the service does it once. */
export interface PressedAgain {
  route: string
  page: string
  /** The words on the button. */
  on: string
  hasKey: boolean
  second: 'nothing' | 'same key' | 'another key' | 'no key' | 'something else'
  /** How the service answered the second one. */
  status: number | null
  /** The button could not be pressed again: it is locked, or it is gone. `itself`: the page saves by itself, so the same button again would be another change. */
  stands: Stands | 'itself'
  /** The same a moment after the first press, while the service works on it. */
  meanwhile: Stands
  /** After an answer that got lost: what the page says about it. */
  says: string[]
  /** What it says after the second one was refused. Nobody else was there, so "somebody else" would be wrong. */
  saysThen: string[]
}

export function pressAgain(value: string | undefined = process.env.NEXGILE_E2E_PRESS_AGAIN): PressAgain | null {
  if (!value) return null
  if (value !== 'twice' && value !== 'lost') throw new Error(`NEXGILE_E2E_PRESS_AGAIN is ${JSON.stringify(value)}: "twice" or "lost"`)
  return value
}

const MARK = '[press-again] '

/** The addresses that only ask something, although they are a POST: the page has a button "Retry" for them, and the button before it did nothing yet. */
export const ASKS = Object.values<{ id: string; method: string; path: string; scopes?: readonly string[] }>(ROUTES)
  .filter(({ id, method, scopes }) => id.startsWith('studio.') && method === 'POST' && scopes?.[0] === 'studio:read')
  .map(({ path }) => `^${path.replace(/:\w+/g, '[^/]+')}$`)

/** Runs in the page before its own scripts. */
function pressEachAgain({ how, mark, asks }: { how: PressAgain; mark: string; asks: string[] }): void {
  /** What was pressed a moment ago, and sends something only now. */
  const MOMENT_MS = 250
  /** The client asks by itself twice more, after 200 ms and a second, when a request has a key or its route is `repeatable`. */
  const GIVES_UP_MS = 1600
  // kept now: a test may stop the page's clock later (`page.clock`)
  const [later, real] = [window.setTimeout.bind(window), window.fetch.bind(window)]
  const now = performance.now.bind(performance)
  const wait = (ms: number): Promise<void> => new Promise((done) => later(done, ms))
  interface Sent { route: string; key: string | null; status: number | null }
  interface Press { at: number; on: HTMLElement; isKey: boolean; /** Ctrl+S: no button was pressed. */ saves: KeyboardEventInit | null; first: Sent | null; second: Sent[]; isAgain: boolean; meanwhile: Stands }
  let last: Press | null = null
  let isOurs = false
  const begins = (on: EventTarget | null, isKey: boolean, saves: KeyboardEventInit | null = null): void => {
    if (isOurs || !(on instanceof HTMLElement)) return
    last = { at: now(), on, isKey, saves, first: null, second: [], isAgain: false, meanwhile: 'pressed' }
  }
  document.addEventListener('click', ({ target }) => begins((target as Element).closest('button, a, label, input, [role=button], [role=menuitem], [role=option], [role=switch]'), false), true)
  document.addEventListener('keydown', ({ key, code, ctrlKey, metaKey }) => {
    const on = document.activeElement
    if (key.toLowerCase() === 's' && (ctrlKey || metaKey)) return begins(on, true, { key, code, ctrlKey, metaKey, bubbles: true, cancelable: true })
    // in a text they are letters of it; only Enter in a field may send its form
    const isText = on instanceof HTMLElement && (on.isContentEditable || (key === ' ' && on.matches('textarea, input:not([type=checkbox], [type=radio], [type=button], [type=submit])')))
    if ((key === 'Enter' || key === ' ') && !isText) begins(on, true)
  }, true)

  /** The button that Enter in a field of a form presses. */
  const buttonOf = ({ on, isKey, saves }: Press): HTMLElement => {
    if (!isKey || saves !== null || on instanceof HTMLButtonElement || on.closest('[role=button], [role=menuitem], a')) return on
    const form = on.closest('form')
    return [...(form?.elements ?? [])].find((one): one is HTMLButtonElement => one instanceof HTMLButtonElement && one.type === 'submit') ?? on
  }
  const standsNow = (on: HTMLElement): Stands => (!on.isConnected ? 'gone' : (on as HTMLButtonElement).disabled || on.getAttribute('aria-disabled') === 'true' || on.closest('fieldset:disabled, [inert]') !== null ? 'locked' : 'pressed')
  const says = (): string[] => [...document.querySelectorAll<HTMLElement>('[role=alert], [data-sonner-toast]')].filter((one) => one.getClientRects().length > 0).map((one) => one.innerText.replace(/\s+/g, ' ').trim()).filter((text) => text !== '')
  const pressOnceMore = async (press: Press): Promise<void> => {
    const on = buttonOf(press)
    // some pages ask what is true now before they say that nobody answered
    for (const end = now() + 4_000; how === 'lost' && now() < end && standsNow(on) === 'locked';) await wait(50)
    const before = how === 'lost' ? says() : []
    const words = press.saves ? 'Ctrl+S' : (on.getAttribute('aria-label') ?? on.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)
    // the canvas: what a person does there stands on the page already, and the page sends it again. A switch that is pressed once more is as it was before
    const isByItself = how === 'lost' && ((press.first!.route.endsWith('/versions') && document.querySelector('[data-save-state]') !== null) || on.matches('[role=switch], [aria-pressed], input[type=checkbox], label:has(input[type=checkbox])'))
    const stands = isByItself ? 'itself' : standsNow(on)
    press.isAgain = true
    if (stands === 'pressed') {
      // what it sends belongs to this press, also when the test has pressed something else meanwhile
      last = press
      isOurs = true
      if (press.saves) (on.isConnected ? on : document.body).dispatchEvent(new KeyboardEvent('keydown', press.saves))
      else on.click()
      isOurs = false
    }
    // told as soon as it has an answer: the test may open another page
    for (const end = now() + (how === 'lost' ? 1500 : MOMENT_MS); now() < end && !press.second.some(({ status }) => status !== null);) await wait(20)
    const { route, key } = press.first!
    const isRefused = press.second.some(({ status }) => status !== null && status >= 400)
    if (isRefused) await wait(600)
    const second = press.second.find((one) => one.route === route) ?? press.second[0]
    const told: PressedAgain = {
      route, page: location.pathname, on: words, hasKey: key !== null, stands, says: before, saysThen: isRefused ? says() : [], meanwhile: press.meanwhile, status: second?.status ?? null,
      second: !second ? 'nothing' : second.route !== route ? 'something else' : second.key === null ? 'no key' : second.key === key ? 'same key' : 'another key',
    }
    console.debug(mark + JSON.stringify(told))
  }

  const sends = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    // one file after the other goes to the same address, and only its name stands behind it
    const { pathname, search } = new URL(input instanceof Request ? input.url : String(input), location.href)
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    const press = last
    if (method === 'GET' || !/^\/api\/.*\/studio(\/|$)/.test(pathname) || press === null || (method === 'POST' && asks.some((one) => new RegExp(one).test(pathname)))) return real(input, init)
    const sent: Sent = { route: `${method} ${pathname}${search}`, key: new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).get('idempotency-key'), status: null }
    if (press.first === null) {
      if (now() - press.at > MOMENT_MS) return real(input, init)
      press.first = sent
      later(() => {
        press.meanwhile = standsNow(buttonOf(press))
        if (how === 'twice') void pressOnceMore(press)
      }, 30)
      const [answer] = await Promise.all([real(input, init).catch((error: unknown) => { if (how === 'twice') throw error }), wait(MOMENT_MS)])
      if (answer && how === 'twice') return answer
      later(() => void pressOnceMore(press), GIVES_UP_MS)
      throw new TypeError('Failed to fetch')
    }
    // the client asks again by itself: it finds nobody
    if (how === 'lost' && !press.isAgain && sent.route === press.first.route) throw new TypeError('Failed to fetch')
    if (press.isAgain) press.second.push(sent)
    const answer = await real(input, init)
    sent.status = answer.status
    return answer
  }
  window.fetch = sends as typeof window.fetch
}

/** The same browser; each press in the pages of a context that it opens from now on comes once more. */
export function withPressAgain(browser: Browser, how: PressAgain | null, log: string | undefined = process.env.NEXGILE_E2E_PRESS_AGAIN_LOG): Browser {
  if (how === null) return browser
  const { newContext } = browser
  browser.newContext = async (options) => {
    const context = await newContext.call(browser, options)
    await context.addInitScript(pressEachAgain, { how, mark: MARK, asks: ASKS })
    context.on('console', (message) => {
      if (log && message.text().startsWith(MARK)) appendFileSync(log, `${message.text().slice(MARK.length)}\n`)
    })
    return context
  }
  return browser
}
