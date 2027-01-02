/**
 * For browser tests: every button that changes something is pressed once more, by itself. With `NEXGILE_E2E_PRESS_AGAIN=twice` while the service
 * still works on the first press, with `=lost` after the answer to the first one got lost, and with `=refused` after the service could not do it once
 * (`apps/web/e2e/README.md`, "Every press once more"). In Studio; with `NEXGILE_E2E_PRESS_AGAIN_IN=all` on every page of the web app.
 * `NEXGILE_E2E_PRESS_AGAIN_WITH` names other reasons for `=refused`: what changed for the person while the page was open.
 * The tests stay as they are, so a green one says that the person got to the same end. What each press did is a line of `NEXGILE_E2E_PRESS_AGAIN_LOG`.
 */
import { appendFileSync } from 'node:fs'
import type { Browser } from '@playwright/test'
import { ROUTES } from '@nexgile/platform-client'

export type PressAgain = 'twice' | 'lost' | 'refused'

/** With what the first press is refused: the service is broken, the right was taken away, the thing was deleted, the part was turned off, or there were too many at once. */
export const REFUSALS = {
  broken: { status: 500, code: 'internal' }, forbidden: { status: 403, code: 'forbidden' }, gone: { status: 404, code: 'not_found' }, off: { status: 403, code: 'feature_disabled' }, busy: { status: 429, code: 'rate_limited' },
} as const
export type Refusal = keyof typeof REFUSALS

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
  /** How it answered the first one, which the page heard only with `twice`. What was refused anyway is refused again. */
  answered?: number | null
  /** The button could not be pressed again: it is locked, or it is gone. `itself`: the page saves by itself, so the same button again would be another change. `test`: the test has pressed it again. */
  stands: Stands | 'itself' | 'test'
  /** The same a moment after the first press, while the service works on it. */
  meanwhile: Stands
  /** After an answer that got lost: what the page says about it. */
  says: string[]
  /** What it says after the second one was refused. Nobody else was there, so "somebody else" would be wrong. */
  saysThen: string[]
  /** `refused`: with what. */
  with?: Refusal
  /** `refused`: a switch or a choice still shows what was not saved. */
  isKept?: boolean
  /** `refused`: what stood in a field at the press and does not stand there any more. */
  lost?: string[]
  /** `refused`: what an earlier press said and what still stands beside the refusal of this one. "Saved" is wrong there. */
  beside?: string[]
  /** `refused`, a line of its own: the second press went well, and the page still says that the first one did not. */
  stillSays?: string[]
}

export function pressAgain(value: string | undefined = process.env.NEXGILE_E2E_PRESS_AGAIN): PressAgain | null {
  if (!value) return null
  if (value !== 'twice' && value !== 'lost' && value !== 'refused') throw new Error(`NEXGILE_E2E_PRESS_AGAIN is ${JSON.stringify(value)}: "twice", "lost" or "refused"`)
  return value
}

/** With what `refused` refuses. Of several each press gets one, always the same for the same button: change their order for the others. */
export function pressAgainWith(value: string | undefined = process.env.NEXGILE_E2E_PRESS_AGAIN_WITH): Refusal[] {
  if (!value) return ['broken']
  return value.split(',').map((one) => {
    if (!Object.hasOwn(REFUSALS, one)) throw new Error(`NEXGILE_E2E_PRESS_AGAIN_WITH has ${JSON.stringify(one)}: some of ${Object.keys(REFUSALS).join(', ')}, with a comma between them`)
    return one as Refusal
  })
}

/** Which pages: those of Studio, or all of them. */
export function pressAgainIn(value: string | undefined = process.env.NEXGILE_E2E_PRESS_AGAIN_IN): 'studio' | 'all' {
  if (!value || value === 'studio') return 'studio'
  if (value !== 'all') throw new Error(`NEXGILE_E2E_PRESS_AGAIN_IN is ${JSON.stringify(value)}: "studio" or "all"`)
  return value
}

const MARK = '[press-again] '

/** The addresses that only ask something, although they are a POST: the page has a button "Retry" for them, and the button before it did nothing yet. */
const asksIn = (isOne: (id: string, scope: string) => boolean): string[] => Object.values<{ id: string; method: string; path: string; scopes?: readonly string[] }>(ROUTES)
  .filter(({ id, method, scopes }) => method === 'POST' && isOne(id, scopes?.[0] ?? ''))
  .map(({ path }) => `^${path.replace(/:\w+/g, '[^/]+')}$`)
export const ASKS = asksIn((id, scope) => id.startsWith('studio.') && scope === 'studio:read')
/** A question to a model is a step of a chat, whatever was pressed before it. What a window needs to begin with has a "Retry" of its own. */
export const ASKS_ANYWHERE = asksIn((id, scope) => scope.endsWith(':read') || id === 'ai.cowork' || id === 'chatPrograms.prepare')

/** Runs in the page before its own scripts. */
function pressEachAgain({ how, mark, asks, where, refusals }: { how: PressAgain; mark: string; asks: string[]; where: 'studio' | 'all'; refusals: { name: Refusal; status: number; code: string }[] }): void {
  /** What was pressed a moment ago, and sends something only now. */
  const MOMENT_MS = 250
  /** The client asks by itself twice more, after 200 ms and a second, when a request has a key or its route is `repeatable`. */
  const GIVES_UP_MS = 1600
  // kept now: a test may stop the page's clock later (`page.clock`)
  const [later, real] = [window.setTimeout.bind(window), window.fetch.bind(window)]
  const now = performance.now.bind(performance)
  const wait = (ms: number): Promise<void> => new Promise((done) => later(done, ms))
  interface Sent { route: string; key: string | null; status: number | null }
  interface Press { at: number; on: HTMLElement; isKey: boolean; /** Ctrl+S: no button was pressed. */ saves: KeyboardEventInit | null; first: Sent | null; second: Sent[]; isAgain: boolean; meanwhile: Stands; answered: number | null; /** What a switch or a choice shows with this press, which is not saved yet. */ shows: string | null; fields: Map<HTMLElement, string>; said: string[]; /** `refused`: with what. */ refusal: (typeof refusals)[number] | null; /** The window of the button. */ around: Element | null }
  const ANY = '[role=alert], [role=status], [data-sonner-toast]'
  type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
  const isOnOff = (on: HTMLElement): on is HTMLInputElement => on instanceof HTMLInputElement && (on.type === 'checkbox' || on.type === 'radio')
  const isLocked = (on: HTMLElement): boolean => (on as HTMLButtonElement).disabled || on.getAttribute('aria-disabled') === 'true' || on.closest('fieldset:disabled, [inert]') !== null
  /** What a switch, a box to tick or a choice shows; null for any other button. */
  const shown = (on: HTMLElement): string | null => (isOnOff(on) ? String(on.checked) : on instanceof HTMLSelectElement ? on.value : on.getAttribute('aria-checked') ?? on.getAttribute('aria-pressed'))
  /** What somebody typed or chose in the window or the form around a button. */
  const fieldsAround = (on: HTMLElement): Map<HTMLElement, string> => {
    const around = on.closest('dialog, [role=dialog], [role=alertdialog], form')
    return new Map([...(around?.querySelectorAll<Field>('input, textarea, select') ?? [])].filter((one) => !isLocked(one) && one.value !== '').map((one) => [one, shown(one) ?? one.value]))
  }
  let last: Press | null = null
  /** What the page said before anything was pressed: it is not about a press. */
  let atFirst: string[] | null = null
  let isOurs = false
  const begins = (on: EventTarget | null, isKey: boolean, saves: KeyboardEventInit | null = null): void => {
    if (isOurs || !(on instanceof HTMLElement)) return
    // the test presses it again by itself: this is the second press already, unless the first one has no answer yet
    if (how === 'refused' && last !== null && last.first !== null && !last.isAgain && last.on === on) {
      last.isAgain = last.first.status !== null
      return
    }
    atFirst ??= says(ANY)
    // at a click a box to tick and a choice show the new state already, and a switch that the page draws still the old one
    const shows = shown(on)
    const isDrawn = !isOnOff(on) && !(on instanceof HTMLSelectElement) && (shows === 'true' || shows === 'false')
    last = { at: now(), on, isKey, saves, first: null, second: [], isAgain: false, meanwhile: 'pressed', answered: null, shows: isDrawn ? String(shows === 'false') : shows, fields: fieldsAround(on), said: says(ANY), refusal: null, around: on.closest('dialog, [role=dialog], [role=alertdialog]') }
  }
  if (how === 'refused') document.addEventListener('change', ({ target }) => { if (target instanceof HTMLSelectElement) begins(target, false) }, true)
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
  const standsNow = (on: HTMLElement): Stands => (!on.isConnected ? 'gone' : isLocked(on) ? 'locked' : 'pressed')
  const says = (where = '[role=alert], [data-sonner-toast]', within: ParentNode = document): string[] => [...within.querySelectorAll<HTMLElement>(where)].filter((one) => one.getClientRects().length > 0).map((one) => one.innerText.replace(/\s+/g, ' ').trim()).filter((text) => text !== '')
  /** What came since the press; where nothing did, what stands there as wrong since an earlier one: the same words again are not new. */
  const newWords = (said: readonly string[]): string[] => {
    const now = says(ANY).filter((one) => !said.includes(one))
    return now.length > 0 ? now : says('[role=alert]')
  }
  const pressOnceMore = async (press: Press): Promise<void> => {
    const on = buttonOf(press)
    // some pages ask what is true now before they say that nobody answered
    for (const end = now() + 4_000; how !== 'twice' && now() < end && standsNow(on) === 'locked';) await wait(50)
    // a toast is drawn a moment later
    for (const end = now() + 800; how === 'refused' && now() < end && newWords(press.said).length === 0;) await wait(50)
    const before = how === 'twice' ? [] : how === 'lost' ? says() : newWords(press.said)
    const isKept = how === 'refused' && press.shows !== null && on.isConnected && shown(on) === press.shows
    const lost = how === 'refused' ? [...press.fields].filter(([one, value]) => one !== on && (!one.isConnected || (shown(one) ?? (one as Field).value) !== value)).map(([one, value]) => `${(one.getAttribute('aria-label') ?? (one as Field).labels?.[0]?.textContent ?? (one as Field).name).trim().slice(0, 60)}: ${(one as Field).type === 'password' ? 'a secret' : value.slice(0, 60)}`) : []
    // before it is pressed again. What the page behind a window says stands behind the window
    const inSight = says(ANY, press.around ?? document)
    const beside = how === 'refused' ? press.said.filter((one) => !atFirst!.includes(one) && inSight.includes(one)) : []
    const words = press.saves ? 'Ctrl+S' : (on.getAttribute('aria-label') ?? on.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)
    // the canvas: what a person does there stands on the page already, and the page sends it again. A switch that is pressed once more is as it was before
    const isByItself = how === 'lost' && ((press.first!.route.endsWith('/versions') && document.querySelector('[data-save-state]') !== null) || on.matches('[role=switch], [aria-pressed], input[type=checkbox], label:has(input[type=checkbox])'))
    const stands = press.isAgain ? 'test' : isByItself || isKept ? 'itself' : standsNow(on)
    press.isAgain = true
    if (stands === 'pressed') {
      // what it sends belongs to this press, also when the test has pressed something else meanwhile
      last = press
      isOurs = true
      if (press.saves) (on.isConnected ? on : document.body).dispatchEvent(new KeyboardEvent('keydown', press.saves))
      else if (on instanceof HTMLSelectElement) {
        on.value = press.shows!
        on.dispatchEvent(new Event('change', { bubbles: true }))
      } else on.click()
      isOurs = false
    }
    // told as soon as it has an answer: the test may open another page
    for (const end = now() + (how === 'twice' ? MOMENT_MS : 1500); now() < end && !press.second.some(({ status }) => status !== null);) await wait(20)
    const { route, key } = press.first!
    const isRefused = press.second.some(({ status }) => status !== null && status >= 400)
    if (isRefused) await wait(600)
    const second = press.second.find((one) => one.route === route) ?? press.second[0]
    const told: PressedAgain = {
      route, page: location.pathname, on: words, hasKey: key !== null, stands, says: before, saysThen: isRefused && last === press ? says() : [], meanwhile: press.meanwhile, status: second?.status ?? null,
      second: !second ? 'nothing' : second.route !== route ? 'something else' : second.key === null ? 'no key' : second.key === key ? 'same key' : 'another key',
    }
    console.debug(mark + JSON.stringify(how === 'refused' ? { ...told, with: press.refusal?.name, isKept, lost, beside } : { ...told, answered: press.answered }))
    if (how !== 'refused' || told.status === null || told.status >= 400) return
    await wait(800)
    // the next press may have been refused meanwhile
    if (last !== press) return
    const still = says('[role=alert]')
    const stillSays = before.filter((one) => still.includes(one))
    if (stillSays.length > 0) console.debug(mark + JSON.stringify({ route, page: location.pathname, on: words, stillSays }))
  }

  const refusalOf = ({ first, on }: Press): (typeof refusals)[number] => {
    // without what is another one in each run: ids, and the numbers at the end of a made-up name
    const button = `${first!.route.replace(/[0-9a-f]{8}-[0-9a-f-]{27}|\?.*$/g, '')} ${on.tagName} ${(on.getAttribute('aria-label') ?? on.innerText ?? '').replace(/[0-9a-f]{6,}/g, '')}`
    return refusals[[...button].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 65_521, 7) % refusals.length]!
  }
  const refused = ({ status, code }: (typeof refusals)[number]): Response =>
    new Response(JSON.stringify({ error: { code, message: 'made up', requestId: 'made-up' } }), { status, headers: { 'content-type': 'application/json', ...(status === 429 && { 'retry-after': '20' }) } })
  const sends = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    // one file after the other goes to the same address, and only its name stands behind it
    const { origin, pathname, search } = new URL(input instanceof Request ? input.url : String(input), location.href)
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    const press = last
    // what goes to another service, such as the one for reports of errors, is none of the page's own
    if (method === 'GET' || origin !== location.origin || !(where === 'all' ? /^\/api\// : /^\/api\/.*\/studio(\/|$)/).test(pathname) || press === null || (method === 'POST' && asks.some((one) => new RegExp(one).test(pathname)))) return real(input, init)
    const sent: Sent = { route: `${method} ${pathname}${search}`, key: new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).get('idempotency-key'), status: null }
    if (press.first === null) {
      if (now() - press.at > MOMENT_MS) return real(input, init)
      press.first = sent
      if (how === 'refused') {
        // what stood there when it was sent, not when the button went down
        press.fields = fieldsAround(press.on)
        await wait(50)
        later(() => void pressOnceMore(press), MOMENT_MS)
        const refusal = press.refusal = refusalOf(press)
        sent.status = refusal.status
        return refused(refusal)
      }
      later(() => {
        press.meanwhile = standsNow(buttonOf(press))
        if (how === 'twice') void pressOnceMore(press)
      }, 30)
      const [answer] = await Promise.all([real(input, init).catch((error: unknown) => { if (how === 'twice') throw error }), wait(MOMENT_MS)])
      press.answered = answer?.status ?? null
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
export function withPressAgain(browser: Browser, how: PressAgain | null, log: string | undefined = process.env.NEXGILE_E2E_PRESS_AGAIN_LOG, where = pressAgainIn(), refusals = pressAgainWith()): Browser {
  if (how === null) return browser
  const { newContext } = browser
  browser.newContext = async (options) => {
    const context = await newContext.call(browser, options)
    await context.addInitScript(pressEachAgain, { how, mark: MARK, asks: where === 'all' ? ASKS_ANYWHERE : ASKS, where, refusals: refusals.map((name) => ({ name, ...REFUSALS[name] })) })
    context.on('console', (message) => {
      if (log && message.text().startsWith(MARK)) appendFileSync(log, `${message.text().slice(MARK.length)}\n`)
    })
    return context
  }
  return browser
}
