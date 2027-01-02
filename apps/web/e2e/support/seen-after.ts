/**
 * For browser tests of the web app: what a person sees after a press. With `NEXGILE_E2E_SEEN_AFTER=<log file>` each press that changed something writes
 * down what is different in the window then (`apps/web/e2e/README.md`, "What is seen after a press"). The tests stay as they are.
 */
import { appendFileSync } from 'node:fs'
import type { Browser } from '@playwright/test'

/** One press that sent something, and what came of it in the window. */
export interface SeenAfter {
  /**
   * `nothing`: nothing in the window is different. `below`: all that is different stands below the button, so whoever pressed it at the lower edge of the
   * window sees nothing. `refused`: the service said no, or nobody answered. `soon`: the test went on at once, before a person could have looked.
   */
  what: 'seen' | 'nothing' | 'below' | 'refused' | 'soon'
  /** The words on the button, and the key if it was one. */
  on: string
  page: string
  sent: string[]
  status: number[]
  came: string[]
  went: string[]
  /** So many milliseconds after the press. */
  ms: number
}

const MARK = '[seen-after] '

/** Runs in the page before its own scripts. */
function lookAfterPresses(mark: string): void {
  if (window.top !== window) return
  /** What is sent later than this after a press belongs to something else. */
  const BELONGS_MS = 1500
  /** So long after its last answer a page has drawn what it says. */
  const DRAWN_MS = 1500
  // kept now: a test may stop the page's clock later (`page.clock`)
  const [later, real, now] = [window.setTimeout.bind(window), window.fetch.bind(window), performance.now.bind(performance)]
  interface Thing { words: string; y: number; held: Element | null; /** The page brings it into the window by itself (`@nexgile/ui/answer-in-sight`). */ isBrought?: boolean }
  interface Press { at: number; on: string; button: Element; bottom: number; held: Element | null; page: string; saw: Thing[]; sent: string[]; status: number[]; open: number; isTold: boolean }
  let press: Press | null = null

  /** Something lies over what is not seen: a dialog, a bar that stays. */
  const isSeen = (one: Node, { left, top, right, bottom, width, height }: DOMRect): boolean => {
    if (width < 2 || height < 2 || bottom <= 2 || right <= 2 || top >= innerHeight - 2 || left >= innerWidth - 2) return false
    const at = document.elementFromPoint((Math.max(left, 0) + Math.min(right, innerWidth)) / 2, (Math.max(top, 0) + Math.min(bottom, innerHeight)) / 2)
    return !!at && (at.contains(one) || one.contains(at) || (one.parentElement?.contains(at) ?? false))
  }
  /** The dialog, the bar or the note that stands still while the page moves. */
  const heldIn = (one: Element | null): Element | null => {
    for (let at = one; at; at = at.parentElement) if (['fixed', 'sticky'].includes(getComputedStyle(at).position)) return at
    return null
  }
  const look = (): Thing[] => {
    const all: Thing[] = []
    if (!document.body) return all
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const words = node.textContent!.trim()
      if (!words) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      const box = range.getClientRects()[0]
      if (box && isSeen(node, box)) all.push({ words: words.slice(0, 160), y: box.top, held: heldIn(node.parentElement), isBrought: !!node.parentElement?.closest('[role=alert], [data-press-result]') })
    }
    for (const one of document.querySelectorAll<HTMLInputElement>('input, select, textarea, button, [aria-checked], [aria-pressed], [aria-expanded], [aria-selected]')) {
      const box = one.getBoundingClientRect()
      if (!isSeen(one, box)) continue
      const isField = one.matches('input, select, textarea')
      const states = [one.ariaChecked, one.ariaPressed, one.ariaExpanded, one.ariaSelected, one.disabled ? 'off' : '', one.checked ?? '', isField ? (one.value ?? '').slice(0, 40) : '']
      if (isField || states.some((state) => state !== '' && state !== null)) all.push({ words: `<${one.tagName.toLowerCase()} ${states.join('|')}>`, y: box.top, held: heldIn(one) })
    }
    return all
  }
  /** What is in `all` and not in `others`. Of the same words in two places, the ones that stand where they stood are the same. */
  const without = (all: Thing[], others: Thing[]): Thing[] => {
    const left = [...others]
    const takes = (is: (one: Thing, other: Thing) => boolean) => (one: Thing): boolean => {
      const at = left.findIndex((other) => is(one, other))
      if (at >= 0) left.splice(at, 1)
      return at < 0
    }
    return all.filter(takes((one, other) => one.words === other.words && Math.abs(one.y - other.y) < 2)).filter(takes((one, other) => one.words === other.words))
  }

  const tell = (one: Press, isEarly: boolean): void => {
    if (one.isTold || one.sent.length === 0) return
    one.isTold = true
    const is = look()
    const [came, went] = [without(is, one.saw), without(one.saw, is)]
    const bottom = one.button.isConnected ? one.button.getBoundingClientRect().bottom : one.bottom
    const isSure = (edge: number) => ({ y, held, isBrought }: Thing): boolean => !!isBrought || held !== one.held || y < edge
    const isRefused = one.status.length < one.sent.length || one.status.some((status) => status === 0 || status >= 400)
    const told: SeenAfter = {
      what: isRefused ? 'refused' : came.some(isSure(bottom)) || went.some(isSure(one.bottom)) ? 'seen' : isEarly ? 'soon' : came.length + went.length === 0 ? 'nothing' : 'below',
      on: one.on, page: one.page, sent: one.sent, status: one.status, ms: Math.round(now() - one.at),
      came: came.slice(0, 12).map(({ words }) => words), went: went.slice(0, 12).map(({ words }) => words),
    }
    console.debug(mark + JSON.stringify(told))
  }
  const begins = (target: EventTarget | null, key: string): void => {
    if (!(target instanceof Element)) return
    if (press) tell(press, true)
    const button = target.closest<HTMLElement>('button, a, label, input, [role=button], [role=menuitem], [role=option], [role=switch], [role=tab]') ?? target
    const words = (button.getAttribute('aria-label') ?? button.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)
    press = {
      at: now(), on: `${key}${words}`, button, bottom: button.getBoundingClientRect().bottom, held: heldIn(button), page: location.pathname + location.search,
      saw: look(), sent: [], status: [], open: 0, isTold: false,
    }
  }
  document.addEventListener('click', ({ target, isTrusted }) => { if (isTrusted) begins(target, '') }, true)
  document.addEventListener('keydown', ({ target, key, ctrlKey, metaKey, isTrusted }) => {
    const saves = (ctrlKey || metaKey) && key.toLowerCase() === 's'
    if (isTrusted && (key === 'Enter' || saves)) begins(target, saves ? 'Ctrl+S: ' : 'Enter: ')
  }, true)
  window.addEventListener('pagehide', () => { if (press) tell(press, true) })

  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const { pathname } = new URL(input instanceof Request ? input.url : String(input), location.href)
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    const one = press
    if (method === 'GET' || !pathname.startsWith('/api/') || !one || one.isTold || now() - one.at > BELONGS_MS) return real(input, init)
    one.sent.push(`${method} ${pathname}`)
    one.open += 1
    try {
      const answer = await real(input, init)
      one.status.push(answer.status)
      return answer
    } catch (error) {
      one.status.push(0)
      throw error
    } finally {
      one.open -= 1
      later(() => { if (one.open === 0) tell(one, false) }, DRAWN_MS)
    }
  }) as typeof window.fetch
}

/** Every page of the browser looks at itself after each press. Without a log it is the browser as it was. */
export function withSeenAfter(browser: Browser, log = process.env.NEXGILE_E2E_SEEN_AFTER): Browser {
  if (!log) return browser
  const { newContext } = browser
  browser.newContext = async (options) => {
    const context = await newContext.call(browser, options)
    await context.addInitScript(lookAfterPresses, MARK)
    context.on('console', (message) => {
      if (message.text().startsWith(MARK)) appendFileSync(log, `${message.text().slice(MARK.length)}\n`)
    })
    return context
  }
  return browser
}
