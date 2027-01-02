/**
 * For browser tests of the web app: does a page that somebody just changed say the same as the page opened anew? With
 * `NEXGILE_E2E_OPENED_ANEW=<log file>` a second tab opens the same address after each change that the server took, and the log says what
 * stands on only one of the two (`apps/web/e2e/README.md`, "The page opened anew"). The tests stay as they are.
 * With `NEXGILE_E2E_OPEN_BESIDE=<log file>` the page that is compared is another one: a tab that has stood open at the same address since
 * before the change, as a colleague has it, or the same person in another window. It is given twelve seconds to follow.
 * With `NEXGILE_E2E_ASLEEP=1` beside it that tab belongs to a computer that sleeps while the change is made, for so long that the workspace
 * has forgotten it: it wakes up after the change, and has twelve seconds too.
 */
import { appendFileSync } from 'node:fs'
import type { Browser, BrowserContext, Locator, Page, Request } from '@playwright/test'
import { CLOUD_CHANNELS } from '../../../../packages/protocol/src/cloud-availability.ts'

/** One change, and the two pages after it. */
export interface OpenedAnew {
  /**
   * `same`: both say the same. `differs`: `here` stands only on the page that was changed, `anew` only on the one that was opened after it. `moved`: the page
   * went on by itself while it was looked at, which says nothing. `failed`: the second one did not open.
   */
  what: 'same' | 'differs' | 'moved' | 'failed'
  test: string
  after: string
  page: string
  here?: string[]
  anew?: string[]
  why?: string
  /** How long the page that stood open took to follow, in seconds. */
  followed?: number
}

/** A page that stands open may take this long to say what another one changed. */
const MAY_TAKE_MS = 12_000

/** What stays open for as long as the page does. */
const STAYS_OPEN = /stream|\/events|\/live|\/talk\/|\/follow|\/work(\?|$)|waiting/
/** What a page tells of itself, and what only the person's own view goes by. */
const TELLS = /drafts?$|read-marks|seen|visited|\/errors|csp|\/current-org$|\/profile$|\/look$/
/** The same change on the same page of a test run says nothing new after this. */
const TIMES_EACH = 2

const unnamed = (path: string): string => path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '*')

/** The change that `method` and `path` are, or null where they only ask, or tell what no page shows. */
export function changeOf(method: string, path: string): string | null {
  return method === 'GET' || method === 'HEAD' || !path.startsWith('/api/') || TELLS.test(path) ? null : `${method} ${unnamed(path)}`
}

/** A call on the line of a workspace, by its text. `change`: what it changes, or null: what a Viewer may call only reads. */
export function callOnLine(frame: string): { id: string; change: string | null } | null {
  if (!frame.startsWith('{') || !frame.includes('"request"')) return null
  try {
    const { id, type, channel } = JSON.parse(frame) as { id?: unknown; type?: unknown; channel?: unknown }
    if (type !== 'request' || typeof id !== 'string' || typeof channel !== 'string') return null
    const entry = Object.hasOwn(CLOUD_CHANNELS, channel) ? CLOUD_CHANNELS[channel] : undefined
    return { id, change: entry?.kind === 'invoke' && (entry.minRole === 'editor' || entry.minRole === 'owner') ? channel : null }
  } catch {
    return null
  }
}

/** A chat of a workspace says that its agent is done: now it has to read as the saved one does. Where the page shows each chat in its own way, every test counts. */
export const TURN_ENDED = 'a turn of a chat ended'
export const isTurnsEnd = (frame: string): boolean => /\{"type":"(?:complete|interrupted)","sessionId":/.test(frame)

/** Runs in the page: each block of text, and how each control stands. Without what lies over the page, and what is said once. */
function linesOf(): string[] {
  const AWAY = 'dialog, [role=dialog], [role=alertdialog], [role=status], [role=alert], [aria-live], [role=menu], [role=listbox], [role=tooltip], script, style, .sr-only'
  const out: string[] = []
  const isAway = (one: Element): boolean => {
    const { display, position } = getComputedStyle(one)
    return one.matches(AWAY) || (one instanceof HTMLElement && one.offsetParent === null && position !== 'fixed' && display !== 'contents')
  }
  const stateOf = (one: Element): string => {
    if (one instanceof HTMLSelectElement) return `<${one.selectedOptions[0]?.textContent?.trim() ?? ''}>`
    const isOn = one instanceof HTMLInputElement && ['checkbox', 'radio'].includes(one.type) ? one.checked : { true: true, false: false }[one.ariaChecked ?? one.ariaPressed ?? '']
    return isOn === undefined ? '' : isOn ? '<on>' : '<off>'
  }
  const walk = (node: Element, line: string[]): void => {
    for (const one of node.childNodes) {
      if (one.nodeType === Node.TEXT_NODE) {
        const text = one.textContent!.trim()
        if (text) line.push(text)
        continue
      }
      if (!(one instanceof Element) || one instanceof SVGElement || isAway(one)) continue
      const state = stateOf(one)
      if (state) line.push(`${one.getAttribute('aria-label') ?? ''}${state}`)
      if (one instanceof HTMLSelectElement) continue
      const { display } = getComputedStyle(one)
      if (display.startsWith('inline') || display === 'contents') {
        walk(one, line)
        continue
      }
      const own: string[] = []
      walk(one, own)
      if (own.length > 0) out.push(own.join(' '))
    }
  }
  const main = document.querySelector('main') ?? document.body
  const rest: string[] = []
  walk(main, rest)
  if (rest.length > 0) out.push(rest.join(' '))
  for (const one of document.querySelectorAll('nav a, nav button')) if (!main.contains(one) && one.textContent?.trim()) out.push(`nav: ${one.textContent.trim()}`)
  return out
}

/** Without what time alone changes. */
export function timeless(lines: readonly string[]): string[] {
  return lines
    .map((line) =>
      line.replace(/\s+/g, ' ')
        .replace(/(\d+|an?|one) (second|minute|moment)s? ago|just now|in \d+ (second|minute)s?|\d+ ?(s|ms|min)\b/g, '~')
        .replace(/\b\d{1,2}:\d{2}(:\d{2})?( ?[AP]M)?\b/g, '~')
        .trim())
    .filter((line) => line !== '' && line !== '~')
}

/** The lines of `all` that `others` has not, each as often as it is missing there. */
export function onlyIn(all: readonly string[], others: readonly string[]): string[] {
  const left = [...others]
  return all.filter((line) => {
    const at = left.indexOf(line)
    if (at >= 0) left.splice(at, 1)
    return at < 0
  })
}

/** What a tab says when it comes back, without who it was: the workspace knows a tab for a minute after its line broke. */
export function forgotten(message: string): string {
  if (!message.includes('"reconnectClientId"')) return message
  const { reconnectClientId: _, lastSeq: __, ...rest } = JSON.parse(message) as Record<string, unknown>
  return JSON.stringify(rest)
}

/** Lets the computer of a tab sleep and wake up. What the workspace said meanwhile is told to nobody. */
export async function sleeperOf(tab: Page): Promise<(isAsleep: boolean) => Promise<void>> {
  await tab.routeWebSocket(/\/workspaces\/[^/]+\/rpc(\?|$)/, (line) => {
    const server = line.connectToServer()
    line.onMessage((message) => server.send(typeof message === 'string' ? forgotten(message) : message))
  })
  return async (isAsleep) => {
    await tab.evaluate((asleep) => {
      if (navigator.onLine !== asleep) return
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => !asleep })
      window.dispatchEvent(new Event(asleep ? 'offline' : 'online'))
    }, isAsleep)
  }
}

type IsIt = (page: Page) => boolean | Promise<boolean>
type WaitHow = IsIt | { predicate?: IsIt; timeout?: number }

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))

/** Every page of the browser is compared after each change. Without a log it is the browser as it was. */
export function withOpenedAnew(browser: Browser, titleOf: () => string, anewLog = process.env.NEXGILE_E2E_OPENED_ANEW, besideLog = process.env.NEXGILE_E2E_OPEN_BESIDE, isSleeper = process.env.NEXGILE_E2E_ASLEEP === '1'): Browser {
  if (!anewLog && !besideLog) return browser
  /** The tab that stands open beside a page, and the address at which it is ready. */
  const beside = new Map<Page, { tab: Page; at: string; tried: string; sleeps: Awaited<ReturnType<typeof sleeperOf>> | null }>()
  /** What a page has asked and nobody has answered yet. */
  const open = new WeakMap<Page, Set<Request | string>>()
  const comparing = new Map<Page, Promise<void>>()
  const waits = new WeakSet<Page>()
  const second = new WeakSet<Page>()
  const times = new Map<string, number>()
  let opening = 0
  const writeTo = (log: string | undefined) => (line: OpenedAnew): void => { if (log) appendFileSync(log, `${JSON.stringify(line)}\n`) }
  const words = async (page: Page): Promise<string[]> => timeless(await page.evaluate(linesOf))

  /** Until the page has asked nothing for `ms`, or for `most` at the longest. */
  const quiet = async (page: Page, ms: number, most: number): Promise<void> => {
    const end = Date.now() + most
    for (let since = Date.now(); Date.now() < end && Date.now() - since < ms; await sleep(50)) {
      if ([...(open.get(page) ?? [])].some((one) => typeof one === 'string' || !STAYS_OPEN.test(one.url()))) since = Date.now()
    }
  }

  const openTab = async (page: Page): Promise<Page> => {
    opening += 1
    const tab = await page.context().newPage().finally(() => { opening -= 1 })
    const size = page.viewportSize()
    if (size) await tab.setViewportSize(size)
    return tab
  }

  /** Opens `at`, until it says the same in two looks: what has arrived is not drawn yet on a computer that is busy. */
  const read = async (tab: Page, at: string): Promise<string[]> => {
    await tab.goto(at, { waitUntil: 'domcontentloaded', timeout: 15_000 })
    await tab.locator('main').first().waitFor({ timeout: 10_000 })
    await quiet(tab, 900, 8_000)
    let lines = await words(tab)
    for (let looks = 0, last: string[] = []; looks < 6 && lines.join('\n') !== last.join('\n'); looks += 1) {
      await sleep(700)
      last = lines
      lines = await words(tab)
    }
    return lines
  }

  /** Before the test does something on `page`, the other tab stands where it is. */
  const standBeside = async (page: Page): Promise<void> => {
    const at = page.url()
    if (page.isClosed() || second.has(page)) return
    const was = beside.get(page)
    if (was?.tried === at || !/^https?:\/\/[^/]+\/o\//.test(at)) return was?.sleeps?.(true)
    const tab = was?.tab ?? await openTab(page)
    const one = was ?? { tab, at: '', tried: '', sleeps: isSleeper ? await sleeperOf(tab) : null }
    beside.set(page, Object.assign(one, { at: '', tried: at }))
    await read(tab, at).then(() => { one.at = at }, () => {})
    await one.sleeps?.(true)
  }

  /** `tab` has stood open at the address where the change was made. */
  const compareBeside = async (page: Page, after: string): Promise<void> => {
    const one = beside.get(page)
    if (!besideLog || !one?.at) return
    const { tab, at } = one
    const of = { test: titleOf(), after, page: unnamed(at.replace(/^https?:\/\/[^/]+/, '')) }
    const write = writeTo(besideLog)
    const since = Date.now()
    let other: Page | undefined
    try {
      await sleep(1_000)
      await one.sleeps?.(false)
      other = await openTab(page)
      let anew = await read(other, at)
      for (const end = Date.now() + MAY_TAKE_MS; ; await sleep(500)) {
        const stood = await words(tab)
        anew = await words(other)
        const [here, there] = [onlyIn(stood, anew), onlyIn(anew, stood)]
        if (here.length + there.length === 0) return write({ what: 'same', ...of, followed: Math.round((Date.now() - since) / 1000) })
        if (Date.now() > end) return write({ what: 'differs', ...of, here: here.slice(0, 20).map((line) => line.slice(0, 200)), anew: there.slice(0, 20).map((line) => line.slice(0, 200)) })
      }
    } catch (error) {
      if (!page.isClosed()) write({ what: 'failed', ...of, why: String(error).split('\n')[0]!.slice(0, 200) })
    } finally {
      await other?.close()
    }
  }

  const compareAnew = async (page: Page, after: string): Promise<void> => {
    if (!anewLog) return
    const write = writeTo(anewLog)
    const url = page.url()
    const of = { test: titleOf(), after, page: unnamed(url.replace(/^https?:\/\/[^/]+/, '')) }
    try {
      await sleep(1_400)
      await quiet(page, 700, 6_000)
      if (page.isClosed()) return
      const [at, before] = [page.url(), await words(page)]
      const other = await openTab(page)
      try {
        const anew = await read(other, at)
        const now = await words(page)
        if (page.url() !== at || now.join('\n') !== before.join('\n')) return write({ what: 'moved', ...of })
        const [here, there] = [onlyIn(now, anew), onlyIn(anew, now)].map((lines) => lines.slice(0, 20).map((line) => line.slice(0, 200))) as [string[], string[]]
        write(here.length + there.length === 0 ? { what: 'same', ...of } : { what: 'differs', ...of, page: unnamed(at.replace(/^https?:\/\/[^/]+/, '')), here, anew: there })
      } finally {
        await other.close()
      }
    } catch (error) {
      if (!page.isClosed()) write({ what: 'failed', ...of, why: String(error).split('\n')[0]!.slice(0, 200) })
    }
  }
  const changed = (page: Page, change: string): void => {
    const now = comparing.get(page)
    // an answer ends while the page is still looked at because of its question
    if (page.isClosed() || (now && (change !== TURN_ENDED || waits.has(page)))) return
    const { pathname, searchParams } = new URL(page.url())
    const key = change === TURN_ENDED ? titleOf() : [change, unnamed(pathname).replace(/^\/o\/[^/]+/, ''), ...[...searchParams.keys()].sort()].join(' ')
    const before = times.get(key) ?? 0
    if (before >= TIMES_EACH) return
    times.set(key, before + 1)
    if (now) waits.add(page)
    const next = (now ?? Promise.resolve()).then(async () => {
      waits.delete(page)
      await compareAnew(page, change)
      await compareBeside(page, change)
    }).finally(() => { if (comparing.get(page) === next) comparing.delete(page) })
    comparing.set(page, next)
  }

  const watch = (page: Page): void => {
    const asked = new Set<Request | string>()
    open.set(page, asked)
    page.on('request', (one) => void asked.add(one))
    page.on('requestfinished', (one) => void asked.delete(one))
    page.on('requestfailed', (one) => void asked.delete(one))
    if (opening > 0) second.add(page)
    page.on('response', (answer) => {
      if (second.has(page) || !answer.ok()) return
      const change = changeOf(answer.request().method(), new URL(answer.url()).pathname)
      if (change) changed(page, change)
    })
    page.on('websocket', (line) => {
      const calls = new Map<string, string | null>()
      line.on('framesent', ({ payload }) => {
        const call = typeof payload === 'string' ? callOnLine(payload) : null
        if (!call) return
        calls.set(call.id, call.change)
        asked.add(call.id)
      })
      line.on('framereceived', ({ payload }) => {
        if (typeof payload !== 'string') return
        if (!second.has(page) && isTurnsEnd(payload)) changed(page, TURN_ENDED)
        if (calls.size === 0 || !payload.includes('"response"')) return
        for (const [id, change] of calls) {
          if (!payload.includes(`"${id}"`)) continue
          calls.delete(id)
          asked.delete(id)
          if (change !== null && !second.has(page) && !/"error":\{/.test(payload)) changed(page, change)
        }
      })
      line.on('close', () => { for (const id of calls.keys()) asked.delete(id) })
    })
  }

  /** What a test does behind the page waits too, or the second page would know more than the first. */
  let isHeld = false
  const holdTheTest = (page: Page): void => {
    if (isHeld) return
    isHeld = true
    type Methods = Record<string, (...all: unknown[]) => unknown>
    const hold = (of: object, names: readonly string[]): void => {
      const methods = Object.getPrototypeOf(of) as Methods
      for (const name of names) {
        const old = methods[name]!
        methods[name] = async function (this: object, ...all: unknown[]) {
          if (!second.has(this as Page)) await Promise.all(comparing.values())
          if (besideLog && 'page' in this && typeof this.page === 'function') await standBeside((this as Locator).page())
          return old.apply(this, all)
        }
      }
    }
    hold(page.locator('body'), ['click', 'dblclick', 'press', 'pressSequentially', 'fill', 'check', 'uncheck', 'setChecked', 'selectOption', 'setInputFiles', 'tap', 'dragTo', 'hover', 'focus'])
    hold(page.request, ['fetch', 'get', 'post', 'put', 'patch', 'delete'])
    hold(page, ['goto', 'reload', 'goBack', 'goForward', 'close'])
    hold(page.keyboard, ['press', 'type', 'down'])
    hold(page.mouse, ['click', 'down', 'move'])
  }

  const { newContext } = browser
  browser.newContext = async (options) => {
    const context: BrowserContext = await newContext.call(browser, options)
    // a test that waits for the page that a link opens does not get one of ours
    const waitForEvent = context.waitForEvent.bind(context) as (event: string, how?: WaitHow) => Promise<unknown>
    context.waitForEvent = ((event: string, how?: WaitHow) => {
      if (event !== 'page') return waitForEvent(event, how)
      const { predicate, ...rest } = typeof how === 'function' ? { predicate: how } : (how ?? {})
      return waitForEvent(event, { ...rest, predicate: (page: Page) => !second.has(page) && (predicate?.(page) ?? true) })
    }) as typeof context.waitForEvent
    context.on('page', (page) => {
      watch(page)
      holdTheTest(page)
    })
    return context
  }
  return browser
}
