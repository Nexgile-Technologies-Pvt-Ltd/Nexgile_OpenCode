/**
 * For browser tests: somebody who saves in a window and opens the same window again at once, because they forgot something. A page that knows only from its next answers what was
 * saved shows them the values of before, as if nothing had been saved, and sends these values when they press "Save". On a fast computer nobody sees it. With
 * `NEXGILE_E2E_OPENS_AGAIN=<file>` every page of the web app and of the Console does it after each change that was sent from a window: the next answers come later, the button that has the
 * focus then is pressed once more, and the file says which field shows what stood there before the change (`apps/web/e2e/README.md`, "Whoever opens a window again").
 *
 * The second window is closed again. Tests may still be red with it, because the answers come later.
 */
import { appendFileSync } from 'node:fs'

/** What is needed of Playwright's `Browser`, which this package does not depend on. */
interface OpensContexts {
  newContext(...options: never[]): Promise<{
    addInitScript(script: (mark: string) => void, mark: string): Promise<unknown>
    on(event: 'console', listener: (message: { text(): string }) => void): unknown
  }>
}

export interface OldValue {
  path: string
  /** What was changed: `PATCH /api/v1/…`. */
  request: string
  /** The name of the button that opens the window. */
  button: string
  /** The name of the field. */
  field: string
  /** What was saved, and what the window shows all the same. */
  saved: string
  shows: string
}

const MARK = '[opens again] '

/** Runs in the page before its own scripts. */
export function openAgain(mark: string): void {
  if (mark in window) return
  Object.assign(window, { [mark]: true })
  /** So long the page waits for what it asks after the change, and so long after that a window can still come. */
  const [AFTER_MS, LATE_MS] = [1_000, 700]
  const { fetch } = window
  // kept now: a test may stop the page's clock later (`page.clock`)
  const later = window.setTimeout
  const wait = (ms: number): Promise<void> => new Promise((done) => void later(done, ms))
  const until = async (is: () => boolean, ms: number): Promise<boolean> => {
    for (const end = performance.now() + ms; !is(); await wait(20)) if (performance.now() > end) return false
    return true
  }
  type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
  const textOf = (element: Element | null | undefined): string => (element?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)
  const nameOf = (field: Field): string => (field.getAttribute('aria-label') ?? [...(field.labels ?? [])].map(textOf).join(' ')) || field.name
  const valueOf = (field: Field): string => (field instanceof HTMLInputElement && /^(checkbox|radio)$/.test(field.type) ? (field.checked ? 'on' : 'off') : field.value)
  const windowNow = (): Element | null => [...document.querySelectorAll('dialog:modal, [role="dialog"]')].findLast((one) => one.checkVisibility()) ?? null
  const valuesIn = (place: Element): Map<string, string> => new Map([...place.querySelectorAll<Field>('input:not([type="file"], [type="password"]), textarea, select')].map((field) => [nameOf(field), valueOf(field)]))

  /** The window that is open, with what stood in it until somebody wrote. */
  let opened: { place: Element; values: Map<string, string>; isWritten: boolean } | null = null
  let isMine = false
  let hasActed = false
  let heldUntil = 0
  let isBusy = false
  const look = (): void => {
    const place = windowNow()
    if (place === null) opened = null
    else if (place !== opened?.place) opened = { place, values: valuesIn(place), isWritten: false }
    else if (!opened.isWritten) opened.values = valuesIn(place)
  }
  new MutationObserver(look).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'value'] })
  // before the page hears of it: what stands there then is still what stood there first
  addEventListener('input', () => { if (opened) opened.isWritten = true }, true)
  for (const event of ['pointerdown', 'keydown'] as const) addEventListener(event, ({ isTrusted }) => { if (isTrusted && !isMine) hasActed = true }, true)

  const again = async (first: NonNullable<typeof opened>, sent: Map<string, string>, request: string, path: string): Promise<void> => {
    if (!(await until(() => windowNow() !== first.place, AFTER_MS / 2)) || windowNow() !== null || hasActed || location.pathname + location.search !== path) return
    // the focus goes back with the next drawing
    await wait(60)
    const button = document.activeElement
    if (!(button instanceof HTMLButtonElement) || hasActed) return
    isMine = true
    button.click()
    const end = heldUntil - performance.now() + LATE_MS
    if (await until(() => hasActed || windowNow() !== null, end)) {
      await wait(60)
      const second = windowNow()
      if (second && !hasActed) {
        const now = valuesIn(second)
        for (const [field, saved] of sent) {
          const before = first.values.get(field)
          const shows = now.get(field)
          if (shows !== undefined && shows !== '' && shows === before && shows !== saved) console.debug(mark + JSON.stringify({ path, request, button: button.getAttribute('aria-label') ?? textOf(button), field, saved: saved.slice(0, 60), shows: shows.slice(0, 60) }))
        }
        // as with Escape: a page that keeps for itself which window is open hears of it. Closed behind its back, the window would never open again
        if (second instanceof HTMLDialogElement) { if (second.dispatchEvent(new Event('cancel', { cancelable: true }))) second.close() }
        else (second.contains(document.activeElement) ? document.activeElement! : second).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }))
      }
    }
    isMine = false
  }

  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const asked = input instanceof Request ? input : null
    const address = new URL(asked?.url ?? String(input), window.location.href)
    const method = (init?.method ?? asked?.method ?? 'GET').toUpperCase()
    if (!address.pathname.includes('/api/')) return fetch(input, init)
    if (method === 'GET') {
      const answer = await fetch(input, init)
      const isStream = answer.headers.get('content-type')?.includes('text/event-stream')
      if (!isStream && performance.now() < heldUntil) await wait(heldUntil - performance.now())
      return answer
    }
    look()
    const first = opened
    if (isBusy || first === null) return fetch(input, init)
    isBusy = true
    hasActed = false
    const path = location.pathname + location.search
    const sent = valuesIn(first.place)
    try {
      const answer = await fetch(input, init)
      if (answer.ok) {
        heldUntil = performance.now() + AFTER_MS
        void again(first, sent, `${method} ${address.pathname}`, path).finally(() => { isBusy = false })
      } else isBusy = false
      return answer
    } catch (error) {
      isBusy = false
      throw error
    }
  }) as typeof window.fetch
}

/** A browser in whose pages somebody opens each window again, when a file is named for it. */
export function withOpeningAgain<Browser extends OpensContexts>(browser: Browser, log: string | undefined = process.env.NEXGILE_E2E_OPENS_AGAIN): Browser {
  if (!log) return browser
  const { newContext } = browser
  browser.newContext = async (...options) => {
    const context = await newContext.apply(browser, options)
    await context.addInitScript(openAgain, MARK)
    context.on('console', (message) => {
      if (message.text().startsWith(MARK)) appendFileSync(log, `${message.text().slice(MARK.length)}\n`)
    })
    return context
  }
  return browser
}
