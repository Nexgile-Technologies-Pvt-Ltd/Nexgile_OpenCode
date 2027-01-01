/**
 * What the page of a clickable design or of slides says to our page, and what we say to it (KNW-5, docs/specs/clickable-designs.md).
 *
 * The drawing stands in a frame of the frames origin (`IsolatedFrame`): another site, a sandbox without `allow-same-origin`, no network, no
 * way out. `drawingPage` puts one script of ours before the drawing. It says which criterion a pressed part carries, marks the parts of a
 * criterion, tells the place of a comment, draws the numbers of the comments, shows one slide at a time, answers whether the page still
 * runs, and says when something in it fails.
 *
 * - `runDrawingBridge.toString()` goes into the page, so it uses nothing outside its own body and arguments.
 * - The drawing runs beside our script and could say anything in its name. So a message is data: `readDrawingMessage` takes only what has
 *   the right shape, and all that a message changes is what is shown. Nothing is stored, sent or decided because of one.
 * - In slides, and for the PDF, no script of the page itself runs: a policy with a nonce lets only ours through.
 */
import type { DrawingKind, DrawingPlace } from '@nexgile/platform-client'
import { SLIDE } from './sizes'

export const DRAWING_PROTOCOL = 'nexgile-drawing/v1'
/** What each loop of the page's scripts calls first (`loops.ts`). */
export const LOOP_CALL = '__nexgileLoop'
/** So long may a page work without a break. */
const LOOP_MS = 3000
/** So small may a slide get that has too much on it; one with more than that is scrolled. */
const LEAST_SIZE = 0.3

export interface DrawingPin {
  id: string
  /** What stands on it. */
  number: number
  label: string
  x: number
  y: number
  slide: number | null
  isOpen: boolean
}

/** What our page wants the drawing to show. */
export interface DrawingWish {
  /** A press says a place instead of doing what the page does with it. */
  isCommenting: boolean
  pins: readonly DrawingPin[]
  /** The criterion whose parts are marked. */
  marked: string | null
  /** Slides: which one, from 1. */
  slide: number
  /** The comment that the person looks at. */
  pin: string | null
}

export type DrawingMessage =
  /** `endless`: a loop of the page did not end by itself. */
  | { op: 'begun' | 'alive' | 'printed' | 'escape' | 'endless' | 'gone' }
  | { op: 'ready'; marks: string[]; slides: number }
  /** The part that was pressed carries these criteria. */
  | { op: 'pressed'; ids: string[] }
  /** The parts of the criterion that was asked for: none, or none in sight. */
  | { op: 'marked'; id: string; found: 'none' | 'hidden' | 'shown' }
  | { op: 'place'; place: DrawingPlace }
  | { op: 'pin'; id: string }
  | { op: 'slide'; slide: number }
  | { op: 'failed'; words: string }

interface BridgeConfig {
  type: string
  /** The origin of our page: nobody else gets a message. */
  app: string
  isSlides: boolean
  isPrint: boolean
  maxWords: number
  loopCall: string
  loopMs: number
  leastSize: number
}

/** Put before the drawing, as text. The types are gone there, and nothing of this module is. */
export function runDrawingBridge(win: Window, config: BridgeConfig): void {
  const doc = win.document
  const root = doc.documentElement
  const parent = win.parent
  const say = (message: Record<string, unknown>) => {
    try { parent.postMessage({ type: config.type, ...message }, config.app) } catch { /* our page went away */ }
  }
  say({ op: 'begun' })

  // ── a loop without an end ───────────────────────────────────────────────────
  // one that waits in between, such as for the next picture of a film, gives the browser its turn: then the time begins anew
  let began = 0
  let calls = 0
  let isEndless = false
  const loop = () => {
    if (!isEndless) {
      if (++calls % 64 !== 0) return
      const now = performance.now()
      if (began === 0) {
        began = now
        win.setTimeout(() => {
          began = 0
          isEndless = false
        }, 0)
      }
      if (now - began <= config.loopMs) return
      isEndless = true
      say({ op: 'endless' })
    }
    // from now on each loop ends, so that also one around this one does, which catches what is thrown
    throw new Error('A loop of this page does not end')
  }
  Object.defineProperty(win, config.loopCall, { value: loop })

  const wish: DrawingWish = { isCommenting: false, pins: [], marked: null, slide: 1, pin: null }
  const idsOf = (part: Element) => (part.getAttribute('data-criterion') || '').split(/[\s,]+/).filter(Boolean)
  const parts = () => Array.from(doc.querySelectorAll('[data-criterion]'))
  const slides = () => (config.isSlides ? Array.from(doc.querySelectorAll('section[data-slide]')) : [])
  const partAt = (at: EventTarget | null) => (at instanceof Element ? at.closest('[data-criterion]') : null)

  // ── what fails ──────────────────────────────────────────────────────────────
  const fail = (what: unknown) => {
    const words = what && typeof what === 'object' && 'message' in what ? String((what as { message: unknown }).message) : String(what)
    say({ op: 'failed', words: words.slice(0, 300) })
  }
  // it is about to go to another page
  win.addEventListener('beforeunload', () => say({ op: 'gone' }))
  // Safari keeps the browser's words from a page that belongs to no origin, as this one does: its two words say nothing to a person
  win.addEventListener('error', (event) => fail(event.message === 'Script error.' && !event.error ? '' : event.message || event.error))
  win.addEventListener('unhandledrejection', (event) => fail(event.reason))

  // ── the numbers of the comments ──────────────────────────────────────────────
  const holder = doc.createElement('div')
  holder.setAttribute('data-ng-pins', '')
  holder.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;z-index:2147483647'
  const shadow = holder.attachShadow({ mode: 'closed' })
  const drawPins = () => {
    if (config.isPrint) return
    if (!holder.isConnected) root.appendChild(holder)
    const width = Math.max(root.scrollWidth, 1)
    const height = Math.max(root.scrollHeight, 1)
    const within = (at: number, size: number) => Math.min(Math.max(at * size, 14), Math.max(size - 14, 14))
    const seen = wish.pins.filter((pin) => pin.slide === null || !config.isSlides || pin.slide === wish.slide)
    while (shadow.children.length > seen.length) shadow.lastElementChild!.remove()
    seen.forEach((pin, i) => {
      let button = shadow.children[i] as HTMLButtonElement | undefined
      if (!button) {
        button = doc.createElement('button')
        button.type = 'button'
        shadow.appendChild(button)
      }
      button.dataset.id = pin.id
      button.textContent = String(pin.number)
      button.setAttribute('aria-label', pin.label)
      button.title = pin.label
      button.style.cssText =
        `position:absolute;left:${within(pin.x, width) - 14}px;top:${within(pin.y, height) - 14}px;width:28px;height:28px;padding:0;border-radius:14px 14px 14px 2px;` +
        `border:2px solid #fff;font:600 13px/1 system-ui,sans-serif;cursor:pointer;box-shadow:0 1px 4px rgb(0 0 0/.4);color:#fff;background:${pin.isOpen ? '#9a3412' : '#0f766e'}${pin.id === wish.pin ? ';outline:3px solid #9a3412;outline-offset:2px' : ''}`
    })
  }
  shadow.addEventListener('click', (event) => {
    event.stopPropagation()
    const pin = (event.target as Element).closest('button')
    if (pin) say({ op: 'pin', id: pin.dataset.id })
  })

  // ── the parts of a criterion ─────────────────────────────────────────────────
  const isInSight = (part: Element) => part.getClientRects().length > 0
  const mark = (id: string | null, isAsked: boolean) => {
    for (const part of Array.from(doc.querySelectorAll('[data-ng-marked]'))) part.removeAttribute('data-ng-marked')
    if (id === null) return
    const own = parts().filter((part) => idsOf(part).includes(id))
    for (const part of own) part.setAttribute('data-ng-marked', '')
    if (!isAsked) return
    // a design with several screens can open the one that has the part
    if (own.length > 0 && !own.some(isInSight)) doc.dispatchEvent(new CustomEvent('drawing-show', { detail: { criterion: id } }))
    win.setTimeout(() => {
      const first = own.find(isInSight)
      if (first) first.scrollIntoView({ block: 'center', inline: 'nearest' })
      say({ op: 'marked', id, found: own.length === 0 ? 'none' : first ? 'shown' : 'hidden' })
    }, 30)
  }

  // ── slides ──────────────────────────────────────────────────────────────────
  // whoever writes a slide does not see it. One that is higher or wider than the screen is shown smaller, as a whole: nobody has to know that it goes on
  const isWhole = (slide: HTMLElement, size: number) => {
    slide.toggleAttribute('data-ng-smaller', size < 1)
    slide.style.setProperty('--ng-size', String(size))
    slide.style.setProperty('--ng-height', `${win.innerHeight / size}px`)
    const more = (all: number, seen: number) => (all > seen + 1 ? all / seen : 1)
    return slide.getBoundingClientRect().height * more(slide.scrollHeight, slide.clientHeight) <= win.innerHeight + 1 && more(slide.scrollWidth, slide.clientWidth) === 1
  }
  const fit = (slide: Element | undefined) => {
    if (!(slide instanceof HTMLElement)) return
    // text in a narrow column gets the whole width before anything gets smaller
    for (const isWide of [false, true]) {
      slide.toggleAttribute('data-ng-wide', isWide)
      if (isWhole(slide, 1)) return
    }
    let [small, large] = [config.leastSize, 1]
    for (let i = 0; i < 7; i++) {
      const size = (small + large) / 2
      if (isWhole(slide, size)) small = size
      else large = size
    }
    isWhole(slide, small)
  }
  const toSlide = (asked: number, isTold: boolean) => {
    const all = slides()
    if (all.length === 0) return
    wish.slide = Math.min(Math.max(Math.round(asked) || 1, 1), all.length)
    all.forEach((slide, i) => slide.toggleAttribute('data-ng-now', i === wish.slide - 1))
    fit(all[wish.slide - 1])
    win.scrollTo(0, 0)
    drawPins()
    if (isTold) say({ op: 'slide', slide: wish.slide })
  }
  const STEPS: Record<string, (now: number, of: number) => number> = { ArrowRight: (n) => n + 1, PageDown: (n) => n + 1, ' ': (n) => n + 1, ArrowLeft: (n) => n - 1, PageUp: (n) => n - 1, Home: () => 1, End: (_, of) => of }

  // ── presses ─────────────────────────────────────────────────────────────────
  const place = (event: MouseEvent, at: Element) => {
    const box = at.getBoundingClientRect()
    // Enter on something that has the focus is a press without a place. Firefox counts it on a link like one of a mouse, and says that it came from the keys
    const isByKey = (event.detail === 0 || (event as { mozInputSource?: number }).mozInputSource === 6) && event.clientX === 0 && event.clientY === 0
    const x = (isByKey ? box.left + box.width / 2 : event.clientX) + win.scrollX
    const y = (isByKey ? box.top + box.height / 2 : event.clientY) + win.scrollY
    const share = (value: number, size: number) => Math.min(Math.max(value / Math.max(size, 1), 0), 1)
    const text = (at instanceof HTMLElement && at !== doc.body && at !== root ? at.innerText || at.getAttribute('aria-label') || at.getAttribute('alt') || at.getAttribute('placeholder') : '') || ''
    const part = partAt(at)
    return {
      x: share(x, root.scrollWidth),
      y: share(y, root.scrollHeight),
      words: text.replace(/\s+/g, ' ').trim().slice(0, config.maxWords),
      criterion: (part && idsOf(part)[0]) || null,
      slide: config.isSlides && slides().length > 0 ? wish.slide : null,
    }
  }
  const stop = (event: Event) => {
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  const isOurs = (event: Event) => event.target === holder
  for (const name of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'touchstart', 'touchend', 'dblclick'] as const) {
    win.addEventListener(name, (event) => { if (wish.isCommenting && !isOurs(event)) event.stopImmediatePropagation() }, { capture: true })
  }
  win.addEventListener('click', (event) => {
    if (isOurs(event) || !(event.target instanceof Element)) return
    if (wish.isCommenting) {
      stop(event)
      say({ op: 'place', place: place(event, event.target) })
      return
    }
    // a link that leads out of the page leads nowhere; one to a place in it does, which its address alone would not do in a frame
    const link = event.target.closest('a[href], area[href]')
    if (link) {
      event.preventDefault()
      const to = link.getAttribute('href') || ''
      let isStopped = false
      event.preventDefault = () => { isStopped = true }
      if (to.length > 1 && to.startsWith('#')) win.setTimeout(() => { if (!isStopped) win.location.hash = to }, 0)
    }
    const part = partAt(event.target)
    if (part) say({ op: 'pressed', ids: idsOf(part).slice(0, 20) })
  }, { capture: true })
  // a form asks nobody
  win.addEventListener('submit', (event) => event.preventDefault(), { capture: true })
  win.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') return say({ op: 'escape' })
    const step = STEPS[event.key]
    if (!config.isSlides || !step || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]')) return
    event.preventDefault()
    toSlide(step(wish.slide, slides().length), true)
  })

  // ── what our page says ───────────────────────────────────────────────────────
  win.addEventListener('message', (event) => {
    const data = event.data as { type?: unknown; op?: unknown; wish?: DrawingWish; isAsked?: boolean } | null
    if (event.source !== parent || !data || data.type !== config.type) return
    if (data.op === 'ping') return say({ op: 'alive' })
    if (data.op !== 'wish' || !data.wish) return
    const { isCommenting, pins, marked, slide, pin } = data.wish
    Object.assign(wish, { isCommenting, pins, marked, pin })
    root.toggleAttribute('data-ng-commenting', isCommenting)
    if (slide !== wish.slide) toSlide(slide, false)
    mark(marked, data.isAsked === true && pin === null)
    drawPins()
    const own = data.isAsked === true && pins.find((one) => one.id === pin)
    if (own) win.scrollTo(own.x * root.scrollWidth - win.innerWidth / 2, own.y * root.scrollHeight - win.innerHeight / 2)
  })

  const begin = () => {
    const ids = new Set<string>()
    for (const part of parts()) for (const id of idsOf(part)) if (ids.size < 200) ids.add(id)
    if (config.isSlides) {
      root.setAttribute('data-ng-slides', '')
      if (!config.isPrint) toSlide(1, false)
      // on paper all of them stand there, and each is measured as if it were the only one
      else for (const slide of slides()) {
        slide.setAttribute('data-ng-now', '')
        fit(slide)
        slide.removeAttribute('data-ng-now')
      }
    }
    say({ op: 'ready', marks: Array.from(ids), slides: slides().length })
    if (config.isPrint) {
      win.addEventListener('afterprint', () => say({ op: 'printed' }))
      win.setTimeout(() => win.print(), 100)
      return
    }
    const again = () => {
      fit(slides()[wish.slide - 1])
      drawPins()
    }
    if (config.isSlides) win.addEventListener('resize', again)
    if (typeof ResizeObserver === 'function' && doc.body) new ResizeObserver(again).observe(doc.body)
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', begin, { once: true })
  else begin()
}

/** Our marks in the page, and slides: one at a time on the screen, each a page of its own on paper. */
const STYLE = [
  '[data-ng-marked]{outline:3px solid #0f766e!important;outline-offset:3px!important;border-radius:6px}',
  'html[data-ng-commenting],html[data-ng-commenting] *{cursor:crosshair!important}',
  // Safari of an iPhone tells a page only about a press on what looks like a thing to press: any part of a design is one while somebody comments
  '@media (pointer:coarse){[data-criterion]{cursor:pointer}html[data-ng-commenting] body *{cursor:pointer!important}}',
  'html[data-ng-commenting] :hover:not(:has(:hover)):not(html):not(body){outline:2px dashed #9a3412!important;outline-offset:1px!important}',
  'html[data-ng-slides],html[data-ng-slides] body{margin:0;padding:0;max-width:none;background:#fff}',
  'html[data-ng-slides] section[data-slide]{box-sizing:border-box;width:100%;max-width:none;min-height:100vh;margin:0}',
  // the space above a heading stays in its slide, or the page would be higher than the screen; `:where` lets the slide's own layout win
  ':where(html[data-ng-slides] section[data-slide]){display:flow-root}',
  'html[data-ng-slides] section[data-slide][data-ng-wide]>:is(p,ul,ol,dl,blockquote){max-width:none!important}',
  'html[data-ng-slides] section[data-slide][data-ng-smaller]{zoom:var(--ng-size)!important;min-height:var(--ng-height)!important;max-height:none!important}',
  '@media screen{html[data-ng-slides] section[data-slide]:not([data-ng-now]){display:none!important}}',
  '@page{margin:0}',
  '@media print{*{print-color-adjust:exact!important;-webkit-print-color-adjust:exact!important}[data-ng-pins]{display:none}html[data-ng-slides] section[data-slide]{break-after:page;break-inside:avoid}html[data-ng-slides] section[data-slide]:last-of-type{break-after:auto}}',
].join('')

export interface DrawingPageOf {
  kind: DrawingKind
  /** The origin of our page. */
  app: string
  /** Opens the print dialog of the browser, which can save a PDF. */
  isPrint?: boolean
  nonce?: string
}

const newNonce = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(18))
  return btoa(String.fromCharCode(...bytes))
}

/** The page as its frame gets it: our script and marks, and then the drawing as it was written. */
export function drawingPage(html: string, { kind, app, isPrint = false, nonce = newNonce() }: DrawingPageOf): string {
  const isSlides = kind === 'slides'
  const isStill = isSlides || isPrint
  const config: BridgeConfig = { type: DRAWING_PROTOCOL, app, isSlides, isPrint, maxWords: 120, loopCall: LOOP_CALL, loopMs: LOOP_MS, leastSize: LEAST_SIZE }
  return [
    '<meta charset="utf-8">',
    isStill ? `<meta http-equiv="Content-Security-Policy" content="script-src 'nonce-${nonce}'">` : '',
    `<style>${STYLE}${isSlides && isPrint ? `@page{size:${SLIDE.width}px ${SLIDE.height}px}` : ''}</style>`,
    `<script${isStill ? ` nonce="${nonce}"` : ''}>(${runDrawingBridge.toString()})(window,${JSON.stringify(config).replaceAll('<', '\\u003c')})</script>`,
    html,
  ].join('')
}

// ---- what the frame said ----

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/
const UUID = /^[0-9a-f-]{36}$/
const isShare = (value: unknown): value is number => typeof value === 'number' && value >= 0 && value <= 1
const isCount = (value: unknown, max: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max
const ids = (value: unknown, max: number): string[] => (Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string' && ID.test(id)).slice(0, max) : [])
const MAX_SLIDES = 1000

function placeOf(value: unknown): DrawingPlace | null {
  if (value === null || typeof value !== 'object') return null
  const { x, y, words, criterion, slide } = value as Record<string, unknown>
  if (!isShare(x) || !isShare(y) || typeof words !== 'string') return null
  return {
    x,
    y,
    // nothing that turns a line round or breaks it: the words stand in a sentence of ours
    words: words.replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, 120),
    criterion: typeof criterion === 'string' && ID.test(criterion) ? criterion : null,
    slide: isCount(slide, 20) && slide > 0 ? slide : null,
  }
}

/** A message of the drawing's frame, or null when it is none. The caller has compared `event.source` with the frame's window. */
export function readDrawingMessage(data: unknown): DrawingMessage | null {
  if (data === null || typeof data !== 'object' || (data as { type?: unknown }).type !== DRAWING_PROTOCOL) return null
  const said = data as Record<string, unknown>
  switch (said.op) {
    case 'begun':
    case 'alive':
    case 'printed':
    case 'escape':
    case 'endless':
    case 'gone':
      return { op: said.op }
    case 'ready':
      return { op: 'ready', marks: ids(said.marks, 200), slides: isCount(said.slides, MAX_SLIDES) ? said.slides : 0 }
    case 'pressed': {
      const own = ids(said.ids, 20)
      return own.length > 0 ? { op: 'pressed', ids: own } : null
    }
    case 'marked':
      return typeof said.id === 'string' && ID.test(said.id) && (said.found === 'none' || said.found === 'hidden' || said.found === 'shown') ? { op: 'marked', id: said.id, found: said.found } : null
    case 'place': {
      const place = placeOf(said.place)
      return place && { op: 'place', place }
    }
    case 'pin':
      return typeof said.id === 'string' && UUID.test(said.id) ? { op: 'pin', id: said.id } : null
    case 'slide':
      return isCount(said.slide, MAX_SLIDES) && said.slide > 0 ? { op: 'slide', slide: said.slide } : null
    case 'failed':
      return typeof said.words === 'string' ? { op: 'failed', words: said.words.replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, 300) } : null
    default:
      return null
  }
}

export const wishMessage = (wish: DrawingWish, isAsked: boolean) => ({ type: DRAWING_PROTOCOL, op: 'wish', wish: { ...wish, pins: wish.pins.map((pin) => ({ ...pin })) }, isAsked })
export const PING = { type: DRAWING_PROTOCOL, op: 'ping' } as const
