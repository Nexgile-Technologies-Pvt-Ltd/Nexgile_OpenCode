/** Who is asked before a page with unsaved words is left (`unsaved.ts`), and what the tab keeps for whom (`left-typing.ts`). The fields and the dialog are in e2e/specs/specs-leaves-page.e2e.ts. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { KEPT_TYPING_PREFIX } from '../../security/clear-browser-data'
import { readLeft, saveLeft } from '../left-typing'
import { currentPath, leaving, navigateShell } from '../router'
import { answerLeaving, holdPage } from '../unsaved'

describe('a page that holds words', () => {
  const original = (globalThis as { window?: unknown }).window
  const PAGE = '/o/acme/specs/SHOP/automations/new'
  beforeEach(() => {
    const events = new EventTarget()
    const location = { pathname: '/', search: '', hash: '', href: 'http://localhost/' }
    const go = (_state: unknown, _title: string, to: string) => {
      const url = new URL(to, location.href)
      Object.assign(location, { pathname: url.pathname, search: url.search, hash: url.hash, href: url.href })
    }
    ;(globalThis as { window?: unknown }).window = Object.assign(events, { location, history: { state: null, pushState: go, replaceState: go }, scrollTo: () => {} })
    navigateShell(PAGE)
  })
  afterEach(() => {
    ;(globalThis as { window?: unknown }).window = original
  })

  test('a link waits: who stays is asked again by the next one, and who goes is not', () => {
    const letGo = holdPage()
    navigateShell('/o/acme/specs/SHOP/tests', { byLink: true })
    expect(currentPath()).toBe(PAGE)
    answerLeaving(false)
    expect(currentPath()).toBe(PAGE)
    navigateShell('/o/acme/specs/SHOP/items', { byLink: true })
    expect(currentPath()).toBe(PAGE)
    answerLeaving(true)
    expect(currentPath()).toBe('/o/acme/specs/SHOP/items')
    letGo()
  })

  test('a form that was sent goes on by itself, and nobody is asked', () => {
    const letGo = holdPage()
    navigateShell('/o/acme/specs/SHOP/automations/1')
    expect(currentPath()).toBe('/o/acme/specs/SHOP/automations/1')
    letGo()
  })

  test('what is open can stand in the query: the page that says so is asked before another one opens', () => {
    const list = '/o/acme/settings/databases'
    const [sales, stock] = [`${list}?connection=sales`, `${list}?connection=stock`]
    const at = () => window.location.pathname + window.location.search
    navigateShell(sales)
    const text = holdPage()
    navigateShell(stock, { byLink: true })
    expect(at()).toBe(stock)
    navigateShell(sales)
    const choice = holdPage('web.data.seen.leaving', ['connection'])
    for (const to of [stock, list]) {
      navigateShell(to, { byLink: true })
      expect(at()).toBe(sales)
      answerLeaving(false)
    }
    // another part of the query is no other page, and what the app does by itself goes on
    navigateShell(`${sales}&page=2`, { byLink: true })
    expect(at()).toBe(`${sales}&page=2`)
    navigateShell(list)
    expect(at()).toBe(list)
    choice()
    text()
  })

  test('a sign-out asks too, and a page that holds two things asks until both are let go', () => {
    const [first, second] = [holdPage(), holdPage('specs.uploads.leaving')]
    let isOut = false
    leaving(() => { isOut = true }, { signsOut: true })
    expect(isOut).toBe(false)
    second()
    leaving(() => { isOut = true }, { signsOut: true })
    expect(isOut).toBe(false)
    first()
    // The question that stood goes with the last of them: an answer that comes late does nothing
    answerLeaving(true)
    expect(isOut).toBe(false)
    leaving(() => { isOut = true }, { signsOut: true })
    expect(isOut).toBe(true)
  })
})

describe('the words of the pages that were left', () => {
  const storage = (refuses = false) => {
    const map = new Map<string, string>()
    return {
      map,
      get length() { return map.size },
      key: (at: number) => [...map.keys()][at] ?? null,
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (refuses) throw new DOMException('full', 'QuotaExceededError')
        map.set(key, value)
      },
      removeItem: (key: string) => void map.delete(key),
    }
  }
  const field = { query: '', dialog: '', label: 'Add a comment', from: '', at: 0, was: '', text: 'The bank answers on Monday.' }
  const item: [string, unknown[]] = ['/o/acme/specs/SHOP/items/SHOP-3', [field]]
  const of = (userId: string) => `${KEPT_TYPING_PREFIX}${userId}.left`
  /** What the tab holds after somebody read it and the page went again. */
  const after = (pages: unknown, reads = 'olivia') => {
    const store = storage()
    store.map.set(of('olivia'), typeof pages === 'string' ? pages : JSON.stringify(pages))
    readLeft(reads, store)
    saveLeft(reads, store)
    readLeft(null, store)
    return Object.fromEntries([...store.map].map(([key, text]) => [key, typeof pages === 'string' && text === pages ? text : JSON.parse(text)]))
  }

  test('wait for the person whose they are, and for nobody else', () => {
    expect(after([item])).toEqual({ [of('olivia')]: [item] })
    // Eddie sees nothing, and what is Olivia's stays hers
    expect(after([item], 'eddie')).toEqual({ [of('olivia')]: [item] })
  })

  test('not those of the settings, where keys are entered, and nothing that is not of this page', () => {
    expect(after([item, ['/o/acme/settings/git', [field]], ['https://evil.example/o/acme/specs', [field]]])).toEqual({ [of('olivia')]: [item] })
    for (const broken of [[['/o/acme/specs/SHOP', [{ ...field, at: 'x' }]]], [['/o/acme/specs/SHOP', [null]]], [['/o/acme/specs/SHOP', null]], { page: 1 }, null]) expect(after(broken)).toEqual({})
    expect(after('{')).toEqual({})
  })

  test('those of a dialog only when its button has a name of its own on the page', () => {
    const point = { ...field, dialog: 'Add an open point', from: 'Add an open point\nAdd an open point Question' }
    expect(after([['/o/acme/specs/SHOP/open-points', [point, { ...point, from: '' }]]])).toEqual({ [of('olivia')]: [['/o/acme/specs/SHOP/open-points', [point]]] })
    expect(after([['/o/acme/specs/SHOP/open-points', [{ ...point, from: '' }]]])).toEqual({})
  })

  test('a browser that keeps nothing stops nobody', () => {
    const full = storage(true)
    full.map.set(of('olivia'), JSON.stringify([item]))
    readLeft('olivia', full)
    saveLeft('olivia', full)
    saveLeft('olivia', null)
    readLeft('olivia', null)
    readLeft(null, null)
    expect(full.map.size).toBe(0)
  })
})
