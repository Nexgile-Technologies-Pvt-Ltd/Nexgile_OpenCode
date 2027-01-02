/**
 * For browser tests: somebody who goes on writing while a page saves, and right after it. A form that puts itself back to what the server says
 * takes the words of that moment away, and nobody sees it on a fast computer. With `NEXGILE_E2E_WRITES_ON=<file>` every page of the web app and of
 * the Console writes a letter into one of its fields after each press that changes something, holds the next answers back for that long, looks for
 * the letter when they are there, and writes down where it is gone (`apps/web/e2e/README.md`, "Whoever goes on writing").
 *
 * The letter goes away again. Tests may still be red with it, because the answers come later and a form counts as changed for that moment.
 */
import { appendFileSync } from 'node:fs'

/** What is needed of Playwright's `Browser`, which this package does not depend on. */
interface OpensContexts {
  newContext(...options: never[]): Promise<{
    addInitScript(script: (mark: string) => void, mark: string): Promise<unknown>
    on(event: 'console', listener: (message: { text(): string }) => void): unknown
  }>
}

export interface LostWords {
  path: string
  /** What was changed: `PATCH /api/v1/…`. */
  request: string
  /** `while`: the change was on its way. `after`: it was done, and the page had not asked yet what holds. */
  when: 'while' | 'after'
  /** The name of the field. */
  field: string
  /**
   * `back`: it shows something else again. `new`: another field of that name stands in its place. `gone`: there is none any more. `before`: nobody wrote into it, and until
   * the page knew what holds, it showed what had stood there before the change.
   */
  how: 'back' | 'new' | 'gone' | 'before'
  shows: string | null
}

const MARK = '[writes on] '

/** Runs in the page before its own scripts. */
export function writeOn(mark: string): void {
  if (mark in window) return
  Object.assign(window, { [mark]: true })
  const LETTER = 'ʘ'
  /** So long the page waits for the answer to the change, and then for what it asks after it. */
  const [WHILE_MS, AFTER_MS] = [450, 800]
  /** So long after the press, and after the answer, somebody writes. */
  const WRITES_MS = 150
  const { fetch } = window
  // kept now: a test may stop the page's clock later (`page.clock`)
  const later = window.setTimeout
  const wait = (ms: number): Promise<void> => new Promise((done) => void later(done, ms))
  type Field = HTMLInputElement | HTMLTextAreaElement
  const FIELDS = 'textarea, input:not([type]), input[type="text"], input[type="search"], input[type="email"], input[type="url"], input[type="number"]'
  let heldUntil = 0
  let round = 0
  let isMine = false
  let isBusy = false
  const touched = new WeakSet<Element>()
  addEventListener('input', ({ target }) => { if (!isMine && target instanceof Element) touched.add(target) }, true)

  const nameOf = (field: Field | HTMLSelectElement): string => (field.getAttribute('aria-label') ?? [...(field.labels ?? [])].map((label) => label.textContent ?? '').join(' ') ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) || field.name || field.id || ('placeholder' in field ? field.placeholder : '')
  const openWindow = (): Element | undefined => [...document.querySelectorAll('dialog:modal, [role="dialog"][aria-modal="true"]')].at(-1)
  const canWrite = (field: Field): boolean => {
    if (field.matches(':disabled') || field.readOnly || !field.checkVisibility({ checkVisibilityCSS: true }) || field.closest('[inert], [aria-hidden="true"]')) return false
    return openWindow()?.contains(field) ?? true
  }
  const put = (field: Field, value: string): void => {
    isMine = true
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value)
    field.dispatchEvent(new InputEvent('input', { bubbles: true, data: LETTER, inputType: 'insertText' }))
    isMine = false
  }
  const has = (field: Field): boolean => field.value.includes(field.type === 'number' ? '7' : LETTER)

  /** What stands in the fields of the page, and what is chosen in its lists and boxes. */
  const valueOf = (field: Field | HTMLSelectElement): string => (field.type === 'checkbox' || field.type === 'radio' ? String((field as HTMLInputElement).checked) : field.value)
  const values = (): Map<Field | HTMLSelectElement, string> =>
    new Map([...document.querySelectorAll<Field | HTMLSelectElement>(`${FIELDS}, select, input[type="checkbox"], input[type="radio"]`)].filter((field) => field.checkVisibility()).map((field) => [field, valueOf(field)]))
  /** Writes into one field. While a window lies over the page, nobody can write behind it, and the window itself goes away with the change. */
  const write = (when: 'while' | 'after'): { field: Field; before: string; name: string } | null => {
    if (when === 'while' && openWindow()) return null
    const fields = [...document.querySelectorAll<Field>(FIELDS)].filter((field) => canWrite(field) && !has(field))
    if (fields.length === 0) return null
    const field = fields[round++ % fields.length]!
    const before = field.value
    touched.delete(field)
    put(field, field.type === 'number' ? `${before}7` : `${before}${LETTER}`)
    return { field, before, name: nameOf(field) }
  }
  const look = ({ field, name }: { field: Field; name: string }, request: string, when: 'while' | 'after', path: string): void => {
    if (touched.has(field) || location.pathname + location.search !== path) return
    const say = (how: string, shows: string | null): void => console.debug(mark + JSON.stringify({ path, request, when, field: name, how, shows }))
    if (field.isConnected) return has(field) ? undefined : say('back', field.value.slice(0, 60))
    const other = [...document.querySelectorAll<Field>(FIELDS)].find((one) => nameOf(one) === name)
    if (!other) say('gone', null)
    else if (!has(other)) say('new', other.value.slice(0, 60))
  }
  /** The letter goes, and nothing else: what the page did to the field meanwhile (a question that was sent leaves its box) stays. */
  const takeBack = ({ field, before, name }: { field: Field; before: string; name: string }): void => {
    const there = field.isConnected ? field : [...document.querySelectorAll<Field>(FIELDS)].find((one) => nameOf(one) === name)
    if (there && has(there) && !touched.has(there)) put(there, there.type === 'number' ? before : there.value.replaceAll(LETTER, ''))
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
    const path = location.pathname + location.search
    const request = `${method} ${address.pathname}`
    const isFirst = !isBusy
    if (!isFirst) return fetch(input, init)
    isBusy = true
    const began = performance.now()
    const sent = values()
    for (const field of sent.keys()) touched.delete(field)
    let first: ReturnType<typeof write> = null
    later(() => { first = write('while') }, WRITES_MS)
    let answer: Response
    try {
      answer = await fetch(input, init)
    } catch (error) {
      isBusy = false
      throw error
    }
    await wait(Math.max(0, WHILE_MS - (performance.now() - began)))
    heldUntil = performance.now() + AFTER_MS
    later(() => {
      if (first) {
        look(first, request, 'while', path)
        takeBack(first)
      }
      const other = new Map([...values()].filter(([field, value]) => answer.ok && sent.has(field) && value !== sent.get(field) && !touched.has(field)))
      const second = answer.ok ? write('after') : null
      later(() => {
        if (second) {
          look(second, request, 'after', path)
          takeBack(second)
        }
        if (location.pathname + location.search === path) {
          for (const [field, value] of other) {
            if (field.isConnected && !touched.has(field) && valueOf(field) === sent.get(field)) console.debug(mark + JSON.stringify({ path, request, when: 'after', field: nameOf(field), how: 'before', shows: value.slice(0, 60) }))
          }
        }
        isBusy = false
      }, AFTER_MS + 400)
    }, WRITES_MS)
    return answer
  }) as typeof window.fetch
}

/** A browser whose pages write on while they save, when a file is named for it. */
export function withWritingOn<Browser extends OpensContexts>(browser: Browser, log: string | undefined = process.env.NEXGILE_E2E_WRITES_ON): Browser {
  if (!log) return browser
  const { newContext } = browser
  browser.newContext = async (...options) => {
    const context = await newContext.apply(browser, options)
    await context.addInitScript(writeOn, MARK)
    context.on('console', (message) => {
      if (message.text().startsWith(MARK)) appendFileSync(log, `${message.text().slice(MARK.length)}\n`)
    })
    return context
  }
  return browser
}
