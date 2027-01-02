/**
 * The rules of the guide alone (LIB-5), on a page that is only a list of selectors: which step stands where, what is left out, where a tour goes on, and when none is
 * offered. That each place is really there is tested in a browser: `apps/agent-console/e2e/tours.e2e.ts` and `apps/web/e2e/studio/tours.e2e.ts`.
 */
import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test'
import { Guide, type TourLeft, type ToursSeen, type TourWorld } from '../guide.ts'
import { addressOf, partsOf, type Tour } from '../tour.ts'

type Place = { at: string; clicked: number; isMarked: boolean; brought: number }
/** Where a place stands in the window, which is 800 pixels high. */
let top = 100
/** How far the page is scrolled. */
let scrolled = 0
/** The person scrolls until the place stands there. */
const scrollTo = (to: number): void => { scrolled += top - to; top = to }
/** What listens to the window. */
let listeners: Record<string, () => void> = {}
/** The part of the page that scrolls by itself, with the places in it; null: the whole page scrolls. */
let part: { overflowY: string; top: number; bottom: number } | null = null
/** What is on the page now: each selector that finds something. */
let page = new Map<string, Place>()
let tellChange = (): void => {}
/** What the window keeps while it is open. */
const kept = new Map<string, string>()
const real = { HTMLInputElement: globalThis.HTMLInputElement, HTMLElement: globalThis.HTMLElement, document: globalThis.document, window: globalThis.window, sessionStorage: globalThis.sessionStorage, MutationObserver: globalThis.MutationObserver, getComputedStyle: globalThis.getComputedStyle, BroadcastChannel: globalThis.BroadcastChannel }

/** An element of which only the guide's questions are answered. */
const elementOf = (place: Place) => ({
  getBoundingClientRect: () => ({ width: 100, height: 20, top, bottom: top + 20, left: 0, right: 100 }),
  setAttribute: () => void (place.isMarked = true),
  removeAttribute: () => void (place.isMarked = false),
  scrollIntoView: () => { place.brought += 1; scrollTo(100) },
  matches: () => true,
  focus: () => {},
  get parentElement() {
    const { overflowY, ...rect } = part ?? { overflowY: 'visible', top: 0, bottom: 800 }
    return { overflowY, scrollHeight: 2_000, clientHeight: 700, scrollTop: scrolled, parentElement: null, getBoundingClientRect: () => rect }
  },
  click: () => void (place.clicked += 1),
})
const elements = new WeakMap<Place, ReturnType<typeof elementOf>>()
const channels = new Set<{ onmessage: ((event: { data: unknown }) => void) | null }>()

beforeEach(() => {
  jest.useFakeTimers()
  page = new Map()
  kept.clear()
  top = 100
  scrolled = 0
  listeners = {}
  part = null
  Object.assign(globalThis, {
    document: {
      body: {}, activeElement: null, documentElement: {},
      querySelectorAll: (selector: string) => [...page].filter(([one]) => one === selector).map(([, place]) => elements.get(place) ?? (elements.set(place, elementOf(place)), elements.get(place))),
    },
    window: { innerHeight: 800, innerWidth: 1280, addEventListener: (kind: string, tell: () => void) => void (listeners[kind] = tell), removeEventListener: () => {} },
    getComputedStyle: (one: { overflowY?: string }) => ({ visibility: 'visible', scrollPaddingTop: 'auto', overflowY: one.overflowY ?? 'visible' }),
    sessionStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) },
    HTMLInputElement: class {}, HTMLElement: class {},
    MutationObserver: class {
      constructor(look: () => void) { tellChange = look }
      observe(): void {}
      disconnect(): void {}
    },
    BroadcastChannel: class {
      onmessage: ((event: { data: unknown }) => void) | null = null
      constructor() { channels.add(this) }
      postMessage(data: unknown): void { for (const one of channels) if (one !== this) one.onmessage?.({ data }) }
      close(): void { channels.delete(this) }
    },
  })
})
/** The windows that a test has opened. */
const opened: Array<() => void> = []
afterEach(() => {
  for (const end of opened.splice(0)) end()
  jest.useRealTimers()
  channels.clear()
  Object.assign(globalThis, real)
})

type Need = 'edit' | 'audit'
const TOUR = {
  id: 'first', title: 'title', about: 'about', needs: 'edit',
  pages: {
    home: { address: 'o/:org/home', ready: '#home' },
    list: { address: 'o/:org/list', ready: '#list' },
    one: { address: 'o/:org/list/:item', ready: '#one' },
  },
  steps: [
    { id: 'a', on: 'home', places: [{ at: '#a', says: 'says a' }] },
    { id: 'b', on: 'home', places: [{ at: '#b', says: 'says b' }, { at: '#b2', says: 'says b2' }] },
    { id: 'c', on: 'list', leads: true, places: [{ at: '#none', says: 'nothing here', isEnd: true }, { at: '#c', says: 'says c' }] },
    { id: 'd', on: 'one', needs: 'audit', places: [{ at: '#d', says: 'says d' }] },
    { id: 'e', on: 'one', places: [{ at: '#e', says: 'says e' }] },
  ],
} as const satisfies Tour<string, Need>

interface Options {
  tours?: readonly Tour<string, Need>[]
  has?: Need[]
  seen?: Partial<ToursSeen>
  at?: string
  org?: string
  person?: string
  keep?: TourWorld<string, Need>['keep']
  read?: TourWorld<string, Need>['read']
}
/** A window at an address, with what stands on each page. */
function open({ tours = [TOUR], has = ['edit', 'audit'], seen = {}, at = 'o/acme/home', org = 'acme', person = 'mia', keep, read }: Options = {}) {
  let [here, moved] = [at, (): void => {}]
  const rights = new Set(has)
  const sent: Array<[string, TourLeft]> = []
  const pages: Record<string, string[]> = { 'o/acme/home': ['#home', '#a', '#b'], 'o/acme/list': ['#list', '#c'], 'o/acme/list/x': ['#one', '#d', '#e'], 'o/acme/list/y': ['#one', '#e'], 'o/acme/other': [] }
  const show = (): void => {
    page = new Map((pages[here.split('?')[0]!] ?? []).map((one) => [one, { at: one, clicked: 0, isMarked: false, brought: 0 }]))
    tellChange()
  }
  const state = { hasUnsaved: false }
  const guide = new Guide<string, Need>({
    tours, person, parts: { org },
    here: () => here,
    go: (address) => { here = address; show(); moved() },
    onMove: (tell) => { moved = tell; return () => {} },
    may: (need) => rights.has(need),
    read: read ?? (async () => ({ tours: [], quiet: false, ...seen })),
    keep: keep ?? (async (tour, left) => void sent.push([tour, left])),
    hasUnsaved: () => state.hasUnsaved,
  })
  show()
  const end = guide.start()
  opened.push(end)
  const settle = async (ms = 100): Promise<void> => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve()
    jest.advanceTimersByTime(ms)
    for (let i = 0; i < 5; i += 1) await Promise.resolve()
  }
  return {
    guide, end, kept: sent, pages, rights, state, settle,
    get here() { return here },
    async go(address: string) { here = address; show(); moved(); await settle() },
    /** Something on the page changes. */
    async change(...now: string[]) { pages[here.split('?')[0]!] = now; show(); await settle() },
    /** `2 of 5: says b`, or what else the card is. */
    get says(): string {
      const view = guide.get()
      if (view.kind === 'step') return `${view.number} of ${view.count}: ${view.says ?? (view.isStuck ? 'stuck' : 'reading')}`
      return view.kind === 'offer' ? `offer of ${view.count}` : view.kind === 'away' ? `away from ${view.number} of ${view.count}` : 'none'
    },
  }
}

describe('the address of a page', () => {
  test('a part with a colon is anything, the query counts only where a page names it, and a star is the rest', () => {
    expect(partsOf('o/:org/list/:item', 'o/acme/list/x?tab=1')).toEqual({ org: 'acme', item: 'x' })
    expect(partsOf('o/:org/list', 'o/acme/list/x')).toBeNull()
    expect(partsOf('o/:org/list', 'o/acme/lost')).toBeNull()
    expect(partsOf('o/:org/list', 'o//list')).toBeNull()
    expect(partsOf('o/:org/try?chat=:chat', 'o/acme/try')).toBeNull()
    expect(partsOf('o/:org/try?chat=:chat', 'o/acme/try?a=1&chat=new')).toEqual({ org: 'acme', chat: 'new' })
    expect(partsOf('o/:org/*', 'o/acme')).toEqual({ org: 'acme', '*': '' })
    expect(partsOf('o/:org/*', 'o/acme/list/x')).toEqual({ org: 'acme', '*': 'list/x' })
    expect(addressOf('o/:org/list/:item', { org: 'acme' })).toBeNull()
    expect(addressOf('o/:org/try?chat=:chat', { org: 'acme', chat: 'new' })).toBe('o/acme/try?chat=new')
    expect([addressOf('o/:org/*', { org: 'acme' }), addressOf('o/:org/*', { org: 'acme', '*': 'list/x' })]).toEqual(['o/acme', 'o/acme/list/x'])
  })
})

describe('the way through a tour', () => {
  test('offered, walked with the buttons to its end, and kept at each step', async () => {
    const it = open()
    await it.settle()
    expect([it.says, it.kept]).toEqual(['offer of 5', [['first', { step: null, address: null }]]])
    it.guide.take('first')
    await it.settle()
    expect([it.says, page.get('#a')!.isMarked]).toEqual(['1 of 5: says a', true])
    it.guide.next()
    await it.settle()
    expect([it.says, page.get('#a')!.isMarked, page.get('#b')!.isMarked]).toEqual(['2 of 5: says b', false, true])
    it.guide.next()
    await it.settle()
    expect([it.says, it.here]).toEqual(['3 of 5: says c', 'o/acme/list'])
    // the place of this step leads to the next page: the button presses it, and nothing else goes there
    it.guide.next()
    await it.settle()
    expect([page.get('#c')!.clicked, it.says]).toEqual([1, '3 of 5: says c'])
    await it.go('o/acme/list/x')
    expect(it.says).toBe('4 of 5: says d')
    it.guide.back()
    await it.settle()
    expect([it.says, it.here]).toEqual(['3 of 5: says c', 'o/acme/list'])
    // where the person was already, the way there is no second press
    it.guide.next()
    await it.settle()
    expect([it.says, it.here, page.get('#d')!.clicked]).toEqual(['4 of 5: says d', 'o/acme/list/x', 0])
    it.guide.next()
    await it.settle()
    expect([it.says, it.guide.get()]).toEqual(['5 of 5: says e', expect.objectContaining({ isLast: true })])
    it.guide.next()
    await it.settle()
    expect([it.says, page.get('#e')!.isMarked, it.kept.at(-1)]).toEqual(['none', false, ['first', { step: null, address: null }]])
    expect(it.kept.filter(([, { step }]) => step !== null).map(([, { step, address }]) => `${step} ${address}`)).toEqual(['a o/acme/home', 'b o/acme/home', 'c o/acme/list', 'd o/acme/list/x', 'c o/acme/list', 'd o/acme/list/x', 'e o/acme/list/x'])
  })

  test('the person goes on by themselves: the tour follows, forward and back, and waits on any other page', async () => {
    const it = open()
    await it.settle()
    it.guide.take('first')
    await it.settle()
    await it.go('o/acme/list')
    expect(it.says).toBe('3 of 5: says c')
    await it.go('o/acme/other')
    expect(it.says).toBe('away from 3 of 5')
    it.guide.goOn()
    await it.settle()
    expect([it.here, it.says]).toEqual(['o/acme/list', '3 of 5: says c'])
    await it.go('o/acme/home')
    expect(it.says).toBe('2 of 5: says b')
  })

  test('a step whose place is not there is left out, in both directions, and one of several places is enough', async () => {
    const it = open()
    await it.change('#home', '#a', '#b2')
    it.guide.take('first')
    await it.settle()
    it.guide.next()
    await it.settle()
    expect(it.says).toBe('2 of 5: says b2')
    // it goes while its step is shown, because the person did something: the sentence stays
    await it.change('#home', '#a')
    expect(it.says).toBe('2 of 5: says b2')
    it.guide.back()
    await it.settle()
    expect(it.says).toBe('1 of 4: says a')
    it.guide.next()
    await it.settle()
    expect(it.says).toBe('2 of 4: says c')
    it.guide.back()
    await it.settle()
    expect(it.says).toBe('1 of 4: says a')
  })

  test('without the right for step 4 there is none, and it is not counted', async () => {
    const it = open({ has: ['edit'] })
    await it.settle()
    expect(it.says).toBe('offer of 4')
    it.guide.take('first')
    await it.go('o/acme/list')
    await it.go('o/acme/list/x')
    expect(it.says).toBe('4 of 4: says e')
  })

  test('the right for the step that is shown goes, or that for the whole tour: nothing is left on the page', async () => {
    const it = open()
    await it.settle()
    it.guide.take('first')
    await it.settle()
    it.rights.delete('edit')
    await it.change('#home', '#a')
    expect([it.says, it.guide.offers()]).toEqual(['none', []])
  })

  test('nothing is there yet: the tour ends with the sentence that says so, and goes on from Help later', async () => {
    const it = open()
    it.pages['o/acme/list'] = ['#list', '#none']
    await it.settle()
    it.guide.take('first')
    await it.go('o/acme/list')
    expect([it.says, it.guide.get()]).toEqual(['3 of 3: nothing here', expect.objectContaining({ isLast: true })])
    it.guide.close()
    await it.change('#list', '#c')
    it.guide.take('first')
    await it.settle()
    expect(it.says).toBe('3 of 5: says c')
  })

  test('a page that takes long: the card says that it is being read, and after ten seconds that it may never come', async () => {
    const it = open()
    it.pages['o/acme/list'] = []
    await it.settle()
    it.guide.take('first')
    await it.go('o/acme/list')
    expect(it.says).toBe('3 of 5: reading')
    await it.settle(10_100)
    await it.settle()
    expect(it.says).toBe('3 of 5: stuck')
    await it.change('#list', '#c')
    expect(it.says).toBe('3 of 5: says c')
  })

  test('the place comes into the window once for each step, and again in a window of another width, not when only the keyboard of a phone takes some of its height', async () => {
    const it = open()
    await it.settle()
    top = 900
    it.guide.take('first')
    await it.settle()
    const brought = () => [page.get('#a')!.brought, page.get('#b')!.brought]
    expect(brought()).toEqual([1, 0])
    const change = async (size: Record<string, number>, ms?: number) => { Object.assign(window, size); tellChange(); await it.settle(ms) }
    // once the page stands still, whoever scrolls away from the place is left alone
    await it.settle(600)
    scrollTo(900)
    await change({ innerHeight: 400 })
    expect(brought()).toEqual([1, 0])
    await change({ innerWidth: 640 })
    expect(brought()).toEqual([2, 0])
    // the page goes on moving for a moment, also without a word about it
    top = 900
    await it.settle(600)
    expect(brought()).toEqual([3, 0])
    scrollTo(900)
    await change({ innerWidth: 640 }, 600)
    expect(brought()).toEqual([3, 0])
    top = 100
    it.guide.next()
    await it.settle()
    await change({ innerWidth: 320 })
    expect(brought()).toEqual([3, 0])
    // what is in a wide window would be under the card in a narrow one, where that stands from one side to the other
    top = 200
    await change({ innerWidth: 1280 })
    expect(brought()).toEqual([3, 0])
    await change({ innerWidth: 390 })
    expect(brought()).toEqual([3, 1])
  })

  test('what comes late moves the place: it is brought back, and not when the person has scrolled or pressed something since', async () => {
    const it = open()
    await it.settle()
    it.guide.take('first')
    await it.settle(600)
    const late = async (by: number) => { top += by; tellChange(); await it.settle() }
    const brought = () => page.get('#a')!.brought
    // still in the window
    await late(50)
    expect(brought()).toBe(0)
    await late(900)
    expect(brought()).toBe(1)
    await late(-200)
    expect(brought()).toBe(2)
    // they read something else on the page
    scrollTo(-300)
    await late(-50)
    expect(brought()).toBe(2)
    it.guide.next()
    await it.settle()
    const next = () => page.get('#b')!.brought
    expect(next()).toBe(1)
    // they open something above the place, and look at that
    listeners.pointerdown!()
    await late(900)
    expect(next()).toBe(1)
  })

  test('a place that has gone under the bar of an app whose page scrolls by itself is brought back', async () => {
    const it = open()
    await it.settle()
    it.guide.take('first')
    await it.settle(600)
    expect(page.get('#a')!.brought).toBe(0)
    // 54 pixels of bar, and the page scrolls below it
    part = { overflowY: 'auto', top: 54, bottom: 800 }
    top = 40
    Object.assign(window, { innerWidth: 640 })
    tellChange()
    await it.settle()
    expect(page.get('#a')!.brought).toBe(1)
  })

  test('one address is another page for somebody else: the step of the page that is not theirs is left out, and one that comes back is found', async () => {
    const tour = {
      ...TOUR,
      pages: { choose: { address: 'o/:org/chat', ready: '#choose' }, talk: { address: 'o/:org/chat/*', ready: '#talk' } },
      steps: [{ id: 'choose', on: 'choose', leads: true, places: [{ at: '#tile', says: 'choose one' }] }, { id: 'write', on: 'talk', places: [{ at: '#field', says: 'write' }] }],
    } as const satisfies Tour<string, Need>
    const one = open({ tours: [tour], at: 'o/acme/chat' })
    await one.change('#talk', '#field')
    expect(one.says).toBe('offer of 1')
    one.guide.take('first')
    await one.settle()
    expect(one.says).toBe('1 of 1: write')
    one.end()
    const many = open({ tours: [tour], at: 'o/acme/chat', person: 'ben' })
    many.pages['o/acme/chat/new'] = ['#talk', '#field']
    await many.change('#choose', '#tile')
    many.guide.take('first')
    await many.settle()
    expect(many.says).toBe('1 of 2: choose one')
    await many.go('o/acme/chat/new')
    expect(many.says).toBe('2 of 2: write')
    await many.go('o/acme/chat')
    expect(many.says).toBe('1 of 2: choose one')
  })
})

describe('left and gone on with', () => {
  test('at the step where it was left, in another browser, on the page where that step stood', async () => {
    const it = open({ seen: { tours: [{ tour: 'first', step: 'd', address: 'o/acme/list/x' }] }, at: 'o/acme/other' })
    await it.settle()
    expect([it.says, it.guide.offers().map(({ at }) => at)]).toEqual(['none', [4]])
    it.guide.take('first')
    await it.settle()
    expect([it.here, it.says]).toEqual(['o/acme/list/x', '4 of 5: says d'])
  })

  test('the page where it was left cannot be known, or is one of another organisation: the last step before it', async () => {
    for (const address of [null, 'o/globex/list/x', 'somewhere/else']) {
      const it = open({ seen: { tours: [{ tour: 'first', step: 'd', address }] }, at: 'o/acme/other' })
      await it.settle()
      it.guide.take('first')
      await it.settle()
      expect([address, it.here, it.says]).toEqual([address, 'o/acme/list', '3 of 5: says c'])
      it.guide.close()
      it.end()
    }
  })

  test('the page is loaded again in the middle: the tour is there again, for the same person and the same organisation only', async () => {
    const before = open()
    await before.settle()
    before.guide.take('first')
    await before.go('o/acme/list')
    before.end()
    const seen = { tours: [{ tour: 'first', step: 'c', address: 'o/acme/list' }] }
    for (const other of [{ person: 'ben' }, { org: 'globex' }]) {
      const it = open({ at: 'o/acme/list', seen, ...other })
      await it.settle()
      expect(it.says).toBe('none')
      it.end()
    }
    const it = open({ at: 'o/acme/list', seen })
    await it.settle()
    expect(it.says).toBe('3 of 5: says c')
  })

  test('in another project a step without a place there is left out, and the pages of the first project are not on the way any more', async () => {
    const it = open()
    await it.settle()
    it.guide.take('first')
    await it.go('o/acme/list')
    await it.go('o/acme/list/x')
    expect(it.says).toBe('4 of 5: says d')
    await it.go('o/acme/list/y')
    expect(it.says).toBe('4 of 4: says e')

    const tour = {
      ...TOUR,
      pages: { one: { address: 'o/:org/list/:item', ready: '#one' }, more: { address: 'o/:org/list/:item/more', ready: '#more' } },
      steps: [{ id: 'one', on: 'one', places: [{ at: '#e', says: 'one' }] }, { id: 'more', on: 'more', places: [{ at: '#m', says: 'more' }] }],
    } as const satisfies Tour<string, Need>
    const deep = open({ tours: [tour], at: 'o/acme/list/x', person: 'ben' })
    deep.pages['o/acme/list/x/more'] = deep.pages['o/acme/list/y/more'] = ['#more', '#m']
    deep.guide.take('first')
    await deep.settle()
    deep.guide.next()
    await deep.settle()
    expect([deep.here, deep.says]).toEqual(['o/acme/list/x/more', '2 of 2: more'])
    await deep.go('o/acme/list/y')
    deep.guide.next()
    await deep.settle()
    expect(deep.here).toBe('o/acme/list/y/more')
  })

  test('back from a page behind the star of another one leads to that one, and forward again', async () => {
    const tour = { ...TOUR, pages: { scores: { address: 'o/:org/quality/*', ready: '#scores' }, judged: { address: 'o/:org/quality/judged', ready: '#judged' } }, steps: [{ id: 'one', on: 'scores', places: [{ at: '#one', says: 'one' }] }, { id: 'two', on: 'scores', places: [{ at: '#two', says: 'two' }] }, { id: 'three', on: 'judged', places: [{ at: '#three', says: 'three' }] }] } as const satisfies Tour<string, Need>
    const it = open({ tours: [tour], at: 'o/acme/quality' })
    Object.assign(it.pages, { 'o/acme/quality': ['#scores', '#one', '#two'], 'o/acme/quality/agents/x': ['#scores', '#one', '#two'], 'o/acme/quality/judged': ['#judged', '#three'] })
    await it.go('o/acme/quality')
    it.guide.take('first')
    await it.settle()
    const stands: string[] = []
    for (const way of ['next', 'next', 'back', 'back', 'next', 'next'] as const) {
      it.guide[way]()
      await it.settle()
      stands.push(`${it.here.slice(7)} ${it.says}`)
    }
    expect(stands).toEqual(['quality 2 of 3: two', 'quality/judged 3 of 3: three', 'quality 2 of 3: two', 'quality 1 of 3: one', 'quality 2 of 3: two', 'quality/judged 3 of 3: three'])
    // the same page with a part of an address of its own needs no way
    await it.go('o/acme/quality/agents/x')
    it.guide.back()
    await it.settle()
    expect(`${it.here} ${it.says}`).toBe('o/acme/quality/agents/x 1 of 3: one')
  })

  test('a page that is anything below an address begins at that address, wherever the person is', async () => {
    const tour = { ...TOUR, pages: { talk: { address: 'o/:org/chat/*', ready: '#talk' }, all: { address: 'o/:org/*', ready: '#menu' } }, steps: [{ id: 'write', on: 'talk', places: [{ at: '#field', says: 'write' }] }, { id: 'menu', on: 'all', places: [{ at: '#m', says: 'menu' }] }] } as const satisfies Tour<string, Need>
    const it = open({ tours: [tour], at: 'o/acme/other' })
    it.guide.take('first')
    await it.settle()
    expect(it.here).toBe('o/acme/chat')
  })
})

describe('when a tour comes by itself', () => {
  test.each<[string, Options & { unsaved?: boolean }]>([
    ['it was offered before', { seen: { tours: [{ tour: 'first', step: null, address: null }] } }],
    ['the person wants none any more', { seen: { quiet: true } }],
    ['they have not the right for it', { has: ['audit'] }],
    ['it is not known what they have seen', { read: async () => { throw new Error('500') } }],
    ['the page is not the first one of a tour', { at: 'o/acme/list' }],
  ])('never when %s', async (_, options) => {
    const it = open(options)
    await it.settle()
    await it.settle(20_000)
    expect([it.says, it.kept]).toEqual(['none', []])
  })

  test('never over something that is not saved, and not before it is', async () => {
    const it = open()
    it.state.hasUnsaved = true
    await it.settle()
    expect(it.says).toBe('none')
    it.state.hasUnsaved = false
    await it.change('#home', '#a', '#b')
    expect(it.says).toBe('offer of 5')
  })

  test('a dialog that opens hides the card, and it comes back behind it', async () => {
    const it = open()
    const DIALOG = 'dialog[open], [role="dialog"], [role="alertdialog"]'
    await it.change('#home', '#a', '#b', DIALOG)
    expect([it.says, it.kept]).toEqual(['none', []])
    await it.change('#home', '#a', '#b')
    expect(it.says).toBe('offer of 5')
    it.guide.take('first')
    await it.change('#home', '#a', '#b', DIALOG)
    expect(it.says).toBe('none')
    await it.change('#home', '#a', '#b')
    expect(it.says).toBe('1 of 5: says a')
  })

  test('the service cannot keep it: the tour goes on, and is not offered a second time in this window', async () => {
    const keep = async (): Promise<void> => { throw new Error('500') }
    const it = open({ keep })
    await it.settle()
    expect(it.says).toBe('offer of 5')
    it.guide.take('first')
    await it.settle()
    it.guide.next()
    await it.settle()
    expect(it.says).toBe('2 of 5: says b')
    it.guide.close()
    it.end()
    const again = open({ keep })
    await again.settle()
    expect([again.says, again.guide.offers()]).toEqual(['none', [{ tour: TOUR, at: null }]])
  })

  test('the answer comes after the person has gone to another area: nothing is offered there any more, and nothing is kept', async () => {
    const it = open()
    it.end()
    await it.settle()
    await it.settle()
    expect([it.says, it.kept]).toEqual(['none', []])
  })

  test('two windows: what one has answered is not asked in the other, and "do not show this again" holds in both', async () => {
    const second = { ...TOUR, id: 'second' } as const
    const one = open()
    await one.settle()
    const two = open({ tours: [TOUR, second] })
    await two.settle()
    expect([one.says, two.says]).toEqual(['offer of 5', 'offer of 5'])
    // the first tour was offered in one window, so the other one offers the second
    expect(two.guide.get()).toMatchObject({ tour: { id: 'second' } })
    one.guide.finish(true)
    await two.settle()
    await two.change('#home', '#a', '#b')
    expect([one.says, two.says, one.kept.at(-1)]).toEqual(['none', 'none', ['first', { step: null, address: null, quiet: true }]])
  })

  test('a window that was open on another page offers nothing that was offered elsewhere meanwhile, except to another person', async () => {
    const [mia, ben] = [open({ at: 'o/acme/other' }), open({ at: 'o/acme/other', person: 'ben' })]
    await mia.settle()
    await ben.settle()
    const one = open()
    await one.settle()
    expect(one.says).toBe('offer of 5')
    // each window keeps things of its own
    kept.clear()
    await mia.go('o/acme/home')
    await ben.go('o/acme/home')
    expect([mia.says, ben.says]).toEqual(['none', 'offer of 5'])
  })

  test('the page on which a tour ended offers no other one right away', async () => {
    const second = { ...TOUR, id: 'second' } as const
    const it = open({ tours: [TOUR, second] })
    await it.settle()
    it.guide.close()
    await it.change('#home', '#a', '#b')
    expect(it.says).toBe('none')
    await it.go('o/acme/other')
    await it.go('o/acme/home')
    expect(it.guide.get()).toMatchObject({ kind: 'offer', tour: { id: 'second' } })
  })
})
