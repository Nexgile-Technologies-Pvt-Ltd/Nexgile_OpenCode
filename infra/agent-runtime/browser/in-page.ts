/**
 * What runs inside of a page that `read.ts` reads (KNW-3, #2157). It is there before the first script of the page, and it answers one question after
 * the other: whether words still come, what covers the page, what is folded, and in the end what a person would see now, as HTML without a script.
 *
 * The browser gets the text of `install` alone, so everything that it needs stands inside of it. Whatever it says comes from the page, and is
 * believed as little as the page: `packages/agent-runtime/src/knowledge-sources/page.ts` reads it as it reads any other page.
 */

/** As much of a browser as is used here. Its own types would hold for every program beside this one. */
interface PageNode {
  readonly nodeType: number
  readonly parentNode: PageNode | null
  readonly childNodes: ArrayLike<PageNode> & Iterable<PageNode>
  readonly isConnected: boolean
  readonly textContent: string | null
  getRootNode(): PageRoot
}
interface PageRoot extends PageNode {
  readonly host?: PageElement
  querySelectorAll(what: string): Iterable<PageElement>
  querySelector(what: string): PageElement | null
  getElementById(id: string): PageElement | null
}
interface Style {
  display: string; visibility: string; opacity: string; position: string; color: string; backgroundColor: string; backgroundImage: string; fontSize: string; fontFamily: string; cursor: string; content: string
  clip: string; clipPath: string; overflow: string; overflowY: string; textDecorationLine: string; webkitBackgroundClip: string; colorScheme: string
}
interface Rect { left: number; right: number; top: number; bottom: number; width: number; height: number }
export interface PageElement extends PageNode {
  readonly localName: string
  readonly id: string
  readonly shadowRoot: PageRoot | null
  readonly children: ArrayLike<PageElement> & Iterable<PageElement>
  readonly parentElement: PageElement | null
  readonly nextElementSibling: PageElement | null
  readonly attributes: Iterable<{ name: string; value: string }>
  readonly innerText?: string
  readonly href?: unknown
  readonly value?: string
  readonly disabled?: boolean
  open?: boolean
  readonly clientHeight: number
  readonly clientWidth: number
  readonly scrollHeight: number
  scrollTop: number
  getAttribute(name: string): string | null
  hasAttribute(name: string): boolean
  setAttribute(name: string, value: string): void
  closest(what: string): PageElement | null
  matches(what: string): boolean
  contains(other: PageNode): boolean
  querySelectorAll(what: string): Iterable<PageElement>
  querySelector(what: string): PageElement | null
  getBoundingClientRect(): Rect
  assignedNodes?(options: { flatten: boolean }): PageNode[]
  checkVisibility?(options: object): boolean
  click(): void
}
interface Window2 {
  document: PageRoot & { title: string; body: PageElement | null; head: PageElement | null; documentElement: PageElement; scrollingElement: PageElement | null; getAnimations?(): Array<{ finish(): void }> }
  Element: { prototype: { attachShadow(this: PageElement, options: { mode: string }): PageRoot } }
  CanvasRenderingContext2D?: { prototype: Record<string, unknown> }
  HTMLCanvasElement?: { prototype: object }
  Geolocation?: { prototype: object }
  Notification?: { requestPermission: unknown }
  innerHeight: number
  scrollX: number
  open: unknown
  print: unknown
  getComputedStyle(el: PageElement, part?: string): Style
  scrollTo(x: number, y: number): void
  setTimeout: (...all: never[]) => number
  clearTimeout: (id?: number) => void
  nexgileReader?: InPage
}
interface Pen { canvas: object; getTransform(): { a: number; b: number; c: number; d: number; e: number; f: number } }

/** How far the page is. */
export interface Look {
  words: number
  /** Words that stood nowhere in it until now. */
  fresh: number
  /** It says itself that something is still to come, or the place for its text is empty. */
  waits: boolean
  /** While it waits: something about cookies lies over it, so perhaps it waits for that. */
  isCovered: boolean
}
export interface InPage {
  look(): Look
  has(what: string): boolean
  /** Closes what asks about cookies. `offersYes`: there is no other way out than to agree. */
  closeNotice(maySayYes: boolean): { found: boolean; pressed: boolean; offersYes: boolean; besideWords: number }
  /** Presses what opens a part of the text. How many it were. */
  unfold(): number
  /** Of these, the ones that were closed again by the next one, and tabs. Each is opened alone, and what it shows is kept. */
  alone(): number
  openAlone(at: number): boolean
  keepAlone(at: number): void
  /** One step down. `isEnd`: there is no more of the page. */
  down(): boolean
  /** Boxes with a scroll bar of their own that show a part of a long list. */
  boxes(): number
  /** One step down in this one, after its rows were noted. False: that was all of it. */
  downIn(at: number): boolean
  /** Presses "Show more". */
  more(): number
  links(): number
  signs(): { asksToSignIn: boolean }
  /** What a person sees. */
  take(): string
}

/** Marks the element of a frame, so that its page takes this place. */
export const FRAME = 'data-nexgile-frame'

export function install(): void {
  const own = globalThis as unknown as Window2
  const { document, Element: OwnElement } = own
  const letters = /[\p{L}\p{N}]+/gu
  const LETTER = /\p{L}/u
  const SKIPPED = new Set(['script', 'style', 'noscript', 'template', 'object', 'embed', 'head', 'link', 'meta', 'base'])
  const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'])
  const MOST_HTML = 4_800_000
  const [ELEMENT, TEXT] = [1, 3]
  const now = (): number => performance.now()

  // --- Before the first script of the page --------------------------------------------------------------------------------------------------

  // what a page hides from other programs, a person sees all the same
  const attach = OwnElement.prototype.attachShadow
  OwnElement.prototype.attachShadow = function (options) {
    return attach.call(this, { ...options, mode: 'open' })
  }
  own.open = () => null
  own.print = () => {}
  const denied = (_done: unknown, failed?: (why: object) => void): number => {
    setTimeout(() => failed?.({ code: 1, message: 'User denied Geolocation', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 }), 0)
    return 0
  }
  if (own.Geolocation) for (const name of ['getCurrentPosition', 'watchPosition']) Object.defineProperty(own.Geolocation.prototype, name, { value: denied, configurable: true })
  if (own.Notification) own.Notification.requestPermission = () => Promise.resolve('denied')

  /** Timers with which many a page brings its text a moment later. */
  const due = new Map<number, number>()
  const [later, never] = [own.setTimeout, own.clearTimeout]
  own.setTimeout = ((run: unknown, ms = 0, ...more: unknown[]) => {
    const isOne = typeof run === 'function' && ms >= 300 && ms <= 3_000 && now() < 4_000
    if (!isOne) return (later as (...all: unknown[]) => number)(run, ms, ...more)
    const id = (later as (...all: unknown[]) => number)((...all: unknown[]) => {
      due.delete(id)
      ;(run as (...all: unknown[]) => void)(...all)
    }, ms, ...more)
    due.set(id, now() + ms)
    return id
  }) as Window2['setTimeout']
  own.clearTimeout = (id) => {
    if (id !== undefined) due.delete(id)
    never(id)
  }

  /** What is written on a canvas is a picture for every program. Each text is noted with its place. */
  const drawn = new WeakMap<object, Map<string, { x: number; y: number; text: string }>>()
  const pens = own.CanvasRenderingContext2D?.prototype
  if (pens) {
    const placeOf = (pen: Pen, x: number, y: number) => {
      const { a, b, c, d, e, f } = pen.getTransform()
      return { x: a * x + c * y + e, y: b * x + d * y + f }
    }
    for (const name of ['fillText', 'strokeText']) {
      const write = pens[name] as (...all: unknown[]) => void
      pens[name] = function (this: Pen, text: unknown, x: number, y: number, ...more: unknown[]) {
        const texts = drawn.get(this.canvas) ?? new Map<string, { x: number; y: number; text: string }>()
        const place = placeOf(this, Number(x), Number(y))
        const key = `${Math.round(place.x)}:${Math.round(place.y)}`
        if (texts.size < 20_000) texts.set(key, { ...place, text: String(text) })
        drawn.set(this.canvas, texts)
        return write.call(this, text, x, y, ...more)
      }
    }
    for (const name of ['clearRect', 'fillRect']) {
      const clear = pens[name] as (...all: unknown[]) => void
      pens[name] = function (this: Pen, x: number, y: number, w: number, h: number) {
        const texts = drawn.get(this.canvas)
        if (texts && texts.size > 0) {
          const [one, other] = [placeOf(this, x, y), placeOf(this, x + w, y + h)]
          for (const [key, at] of texts) if (at.x >= Math.min(one.x, other.x) - 1 && at.x <= Math.max(one.x, other.x) + 1 && at.y >= Math.min(one.y, other.y) - 1 && at.y <= Math.max(one.y, other.y) + 1) texts.delete(key)
        }
        return clear.call(this, x, y, w, h)
      }
    }
    // a canvas that gets a size is empty
    for (const name of ['width', 'height']) {
      const known = own.HTMLCanvasElement && Object.getOwnPropertyDescriptor(own.HTMLCanvasElement.prototype, name)
      if (known?.set) Object.defineProperty(own.HTMLCanvasElement!.prototype, name, { ...known, set(this: object, value: unknown) { drawn.delete(this); known.set!.call(this, value) } })
    }
  }

  // --- Words --------------------------------------------------------------------------------------------------------------------------------

  const isElement = (node: PageNode): node is PageElement => node.nodeType === ELEMENT
  const countOf = (text: string | null | undefined): number => text?.match(letters)?.length ?? 0
  const line = (text: string | null | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim()

  /** Everything below, also in the parts that a page keeps to itself. In no order. */
  function nodesIn(node: PageNode): PageNode[] {
    const found: PageNode[] = []
    const open = [node]
    for (let at = open.pop(); at; at = open.pop()) {
      for (const child of at.childNodes) if (!isElement(child) || !SKIPPED.has(child.localName)) open.push(child)
      if (isElement(at) && at.shadowRoot) open.push(at.shadowRoot)
      if (at !== node) found.push(at)
    }
    return found
  }
  function* rootsIn(root: PageRoot): Generator<PageRoot> {
    yield root
    for (const el of root.querySelectorAll('*')) if (el.shadowRoot) yield* rootsIn(el.shadowRoot)
  }
  /** Each of them stands behind an element that a page has made itself, and most pages have none. */
  const all = (what: string, within: PageElement | null = null): PageElement[] => {
    const found = [...rootsIn(document)].flatMap((root) => [...root.querySelectorAll(what)])
    return within === null ? found : found.filter((el) => holds(within, el))
  }
  const holds = (outer: PageElement, inner: PageElement): boolean => {
    for (let at: PageElement | undefined = inner; at; at = at.getRootNode().host) if (outer.contains(at)) return true
    return false
  }
  const upFrom = (el: PageElement): PageElement | null => el.parentElement ?? el.getRootNode().host ?? null
  const isSeen = (el: PageElement): boolean => el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: false }) ?? true
  const styleOf = (el: PageElement, part?: string): Style => own.getComputedStyle(el, part)
  const wordsOf = (el: PageElement): string => line(el.innerText ?? el.textContent)

  const seen = new Set<string>()
  const WAITING = /^\W*(?:loading|please wait|one moment|just a moment|fetching|lädt|laden|wird geladen|bitte warten|einen moment|inhalte? wird|chargement|cargando|caricamento|carregando|ładowanie|laddar|indlæser|načítání|wczytywanie)(?!\p{L})(?:\s+\S+){0,3}\W*$/imu
  const PLACES = 'main, [role=main], article, #root, #app, #__next, #__nuxt, #content, #main'

  const look = (): Look => {
    let [words, fresh] = [0, 0]
    const add = (text: string): void => {
      for (const word of text.match(letters) ?? []) {
        words++
        if (LETTER.test(word) && !seen.has(word)) {
          fresh++
          seen.add(word)
        }
      }
    }
    if (document.body) for (const node of nodesIn(document.body)) {
      if (node.nodeType === TEXT) add(node.textContent ?? '')
      else if (isElement(node) && node.localName === 'canvas') for (const { text } of drawn.get(node)?.values() ?? []) add(text)
    }
    const isEmpty = words < 100 && ([...due.values()].some((at) => at > now() - 50) || all(PLACES).some((el) => nodesIn(el).every((node) => (node.nodeType === TEXT ? countOf(node.textContent) === 0 : !drawn.has(node)))))
    const waits = words < 10 || isEmpty || (words < 150 && (all('[aria-busy=true]').some(isSeen) || WAITING.test(document.body?.innerText ?? '')))
    return { words, fresh, waits, isCovered: waits && notices().length > 0 }
  }

  const has = (what: string): boolean => {
    try {
      return all(what).some((el) => isSeen(el) && (countOf(el.textContent) > 0 || el.shadowRoot !== null || ['img', 'svg', 'canvas', 'iframe', 'video', 'input'].includes(el.localName)))
    } catch {
      return false
    }
  }

  // --- What covers the page -----------------------------------------------------------------------------------------------------------------

  const left = new Set<PageElement>()
  const ABOUT = /cookie|consent|gdpr|dsgvo|privacy|tracking|einwillig|datenschutz|zustimm|données personnelles|vie privée|privacidad|riservatezza|prywatno/i
  const SURELY = /cookie|consent|gdpr|dsgvo|einwillig/i
  const NAMED = '[class*=cookie i], [id*=cookie i], [class*=consent i], [id*=consent i], [id*=gdpr i], [class*=gdpr i], [id*=onetrust i], [id*=didomi i], [id*=usercentrics i], [aria-label*=cookie i], [aria-label*=consent i], [aria-label*=privacy i]'
  const NO = /(?<!\p{L})(?:reject|decline|refuse|deny|disagree|continue without|(?:only|just) (?:the )?(?:necessary|essential|required|needed)|(?:necessary|essential|required)(?: cookies?)? only|use (?:necessary|essential) cookies|ablehnen|verweigern|nur (?:die )?(?:notwendige|erforderliche|essenzielle|technisch)\p{L}*|weiter ohne|ohne (?:einwilligung|zustimmung)|(?:tout )?refuser|continuer sans|rechazar|solo (?:las )?necesarias|rifiuta|solo necessari|weigeren|alleen noodzakelijk\p{L}*|odrzu\p{L}*|neka|avvis|afvis|odmítnout)(?!\p{L})/iu
  const CLOSE = /^(?:close|dismiss|hide|ok(?:ay)?|got it!?|understood|i understand|verstanden|schließen|alles klar|in ordnung|fermer|compris|cerrar|entendido|chiudi|ho capito|sluiten|begrepen|zamknij|stäng|luk|[x×✕✖⨯])$/iu
  const YES = /(?<!\p{L})(?:accept|agree|allow|consent|continue|akzeptier\p{L}*|zustimm\p{L}*|stimme zu|einverstanden|zulassen|erlauben|accepter|j['’]accepte|autoriser|aceptar|permitir|accetta\p{L}*|accepteren|akkoord|toestaan|akceptuj\p{L}*|zgadzam|godkänn|acceptera|tillad|accepter|přijmout)(?!\p{L})/iu
  const BUTTONS = 'button, [role=button], input[type=button], input[type=submit], a'
  const nameOf = (el: PageElement): string => line(el.innerText) || line(el.value) || line(el.getAttribute('aria-label')) || line(el.getAttribute('title'))
  /** It leads nowhere, so a script does something with it. */
  const leadsNowhere = (el: PageElement): boolean => el.localName !== 'a' || /^(?:#|javascript:|$)/i.test(el.getAttribute('href')?.trim() ?? '')
  const floats = (el: PageElement): boolean => ['fixed', 'sticky'].includes(styleOf(el).position) || el.localName === 'dialog' || /^(?:alert)?dialog$/.test(el.getAttribute('role') ?? '') || el.getAttribute('aria-modal') === 'true'

  function notices(): PageElement[] {
    const { body } = document
    if (!body) return []
    const near = [...body.children].flatMap((el) => [el, ...el.children]).flatMap((el) => [el, ...el.children])
    const found = new Set<PageElement>()
    const named = new Set(all(NAMED))
    for (const el of new Set([...named, ...all('dialog, [role=dialog], [role=alertdialog], [aria-modal=true]'), ...near.filter(floats)])) {
      if (el === body || el === document.documentElement || SKIPPED.has(el.localName) || !isSeen(el)) continue
      const words = wordsOf(el)
      if (!(named.has(el) ? ABOUT : SURELY).test(words) || countOf(words) > 1_000 || el.querySelector('main, article')) continue
      if (!named.has(el) && !all(BUTTONS, el).some((one) => [NO, CLOSE, YES].some((some) => some.test(nameOf(one))))) continue
      // the element itself hangs over the page, or what it stands in, or the one box in it
      let over: PageElement | null = [el, ...el.children].some(floats) ? el : null
      for (let at = upFrom(el); at && at !== body; at = upFrom(at)) if (floats(at) && countOf(at.textContent) < 1_000) over = at
      if (over) found.add(over)
    }
    return [...found].filter((el) => ![...found].some((other) => other !== el && holds(other, el)))
  }

  function closeNotice(maySayYes: boolean): ReturnType<InPage['closeNotice']> {
    const found = notices()
    let [pressed, offersYes] = [false, false]
    for (const el of found) {
      left.add(el)
      const buttons = all(BUTTONS, el).filter((one) => isSeen(one) && !one.disabled && leadsNowhere(one))
      const one = buttons.find((button) => NO.test(nameOf(button))) ?? buttons.find((button) => CLOSE.test(nameOf(button)))
      const yes = buttons.find((button) => YES.test(nameOf(button)))
      const chosen = one ?? (maySayYes ? yes : undefined)
      if (!one && yes) offersYes = true
      if (chosen) {
        pressed = true
        chosen.click()
      }
    }
    const inThem = found.reduce((sum, el) => sum + countOf(el.textContent), 0)
    return { found: found.length > 0, pressed, offersYes, besideWords: Math.max(0, look().words - inThem) }
  }

  // --- What is folded -----------------------------------------------------------------------------------------------------------------------

  const BESIDE = 'nav, footer, [role=navigation], [role=menubar], [role=menu], [role=search], [role=banner], [role=contentinfo], [role=toolbar], [role=listbox], [role=combobox], select, form [type=submit]'
  const isBeside = (el: PageElement): boolean => {
    for (let at: PageElement | undefined = el; at; at = at.getRootNode().host) if (at.closest(BESIDE)) return true
    const header = el.closest('header')
    return (header !== null && header.closest('main, article, section') === null) || [...left].some((one) => holds(one, el))
  }
  const FOLDED = '[aria-expanded=false], [data-toggle=collapse], [data-bs-toggle=collapse]'
  const MAYBE = 'h1, h2, h3, h4, h5, h6, dt, button, [class*=accordion i], [class*=collaps i], [class*=toggle i], [class*=expand i], [class*=faq i], [class*=question i], [class*=fold i]'
  const MOST_FOLDS = 400
  const isShut = (el: PageElement): boolean => (el.getAttribute('role') === 'tab' ? el.getAttribute('aria-selected') !== 'true' : el.hasAttribute('aria-expanded') ? el.getAttribute('aria-expanded') === 'false' : !isPanelSeen(el))
  /** What such a control shows and hides, as far as the page says it or as it stands there. */
  function panelOf(el: PageElement): PageElement | null {
    const id = el.getAttribute('aria-controls')?.trim().split(/\s+/)[0] || /^#(\S+)$/.exec(el.getAttribute('data-bs-target') ?? el.getAttribute('data-target') ?? el.getAttribute('href') ?? '')?.[1]
    const named = id ? el.getRootNode().getElementById?.(id) ?? document.getElementById(id) : null
    if (named) return named
    if (el.getAttribute('role') === 'tab') return all('[role=tabpanel]').find((one) => isSeen(one) && nearest(el, one)) ?? null
    for (let at: PageElement | null = el, steps = 0; at && steps < 3; at = upFrom(at), steps++) {
      const next = at.nextElementSibling
      if (next && !next.matches('h1, h2, h3, h4, h5, h6, dt, button')) return next
      if (next || (at.parentElement?.children.length ?? 0) > 1) return null
    }
    return null
  }
  /** Both stand in the same small part of the page. */
  const nearest = (one: PageElement, other: PageElement): boolean => {
    for (let at = upFrom(one), steps = 0; at && steps < 6; at = upFrom(at), steps++) if (holds(at, other)) return true
    return false
  }
  const isShown = (el: PageElement): boolean => isSeen(el) && el.getBoundingClientRect().height > 1
  const isPanelSeen = (el: PageElement): boolean => {
    const panel = panelOf(el)
    return panel === null || isShown(panel)
  }

  /** In the order of the page. Each one is pressed once. */
  const pressed: PageElement[] = []
  const known = new Set<PageElement>()
  let singles: PageElement[] = []
  function unfold(): number {
    for (const el of all('details')) if (!el.open && !isBeside(el)) el.open = true
    const hasMenu = (el: PageElement): boolean => !['', 'false'].includes(el.getAttribute('aria-haspopup') ?? '') || el.getAttribute('role') === 'combobox' || el.localName === 'input'
    const named = all(FOLDED).filter((el) => isShut(el) && !hasMenu(el))
    const others = all(MAYBE).slice(0, 5_000).filter((el) => {
      if (el.hasAttribute('aria-expanded') || hasMenu(el) || el.getAttribute('role') === 'tab' || styleOf(el).cursor !== 'pointer') return false
      const panel = panelOf(el)
      return panel !== null && countOf(panel.textContent) >= 3 && !isShown(panel) && !panel.matches(BESIDE)
    })
    const mayPress = (el: PageElement): boolean => !known.has(el) && !el.disabled && leadsNowhere(el) && isSeen(el) && !isBeside(el)
    const next = [...new Set([...named, ...others])].filter(mayPress).filter((el, _, list) => !list.some((other) => other !== el && el.contains(other))).slice(0, MOST_FOLDS - pressed.length)
    if (next.length > 0) keepOpen()
    for (const el of next) {
      known.add(el)
      pressed.push(el)
      el.click()
    }
    return next.length
  }

  const kept = new Map<PageElement, string>()
  /** What is open now, in case the next one closes it. When it is open at the end it is taken from the page itself. */
  function keepOpen(): void {
    for (const el of [...all('[aria-expanded=true]'), ...pressed].slice(0, MOST_FOLDS)) {
      if (kept.has(el) || !el.isConnected || el.getAttribute('role') === 'tab' || isShut(el) || isBeside(el)) continue
      const panel = panelOf(el)
      if (panel && isShown(panel) && !panel.matches('main, article') && !panel.contains(el)) kept.set(el, inner(panel))
    }
  }
  function alone(): number {
    const tabs = all('[role=tab]').filter((el) => isSeen(el) && !isBeside(el) && !el.disabled && leadsNowhere(el))
    const lists = Map.groupBy(tabs, (el) => el.closest('[role=tablist]') ?? el.parentElement)
    keepOpen()
    singles = [...pressed.filter((el) => el.isConnected && el.getAttribute('role') !== 'tab' && isShut(el)), ...[...lists.values()].filter((list) => list.length > 1).flat()].slice(0, 100)
    return singles.length
  }
  function openAlone(at: number): boolean {
    const el = singles[at]
    if (!el?.isConnected) return false
    if (isShut(el)) el.click()
    return true
  }
  function keepAlone(at: number): void {
    const el = singles[at]
    const panel = el && panelOf(el)
    if (el && panel && isShown(panel)) kept.set(el, inner(panel))
  }

  // --- What comes while one scrolls ---------------------------------------------------------------------------------------------------------

  function down(): boolean {
    const el = document.scrollingElement ?? document.documentElement
    const before = el.scrollTop
    own.scrollTo(0, before + own.innerHeight * 0.9)
    return el.scrollTop <= before + 1 || el.scrollTop + own.innerHeight >= el.scrollHeight - 2
  }

  let lists: PageElement[] = []
  const rows = new Map<PageElement, { box: PageElement; at: Map<number, string> }>()
  function boxes(): number {
    lists = all('div, ul, ol, section, tbody, main').filter((el) => el.scrollHeight > el.clientHeight * 1.3 && el.clientHeight > 100 && ['auto', 'scroll'].includes(styleOf(el).overflowY) && isSeen(el) && !isBeside(el)).slice(0, 10)
    return lists.length
  }
  /** The one in which the rows stand. */
  const rowsOf = (box: PageElement): PageElement => [box, ...box.querySelectorAll('*')].reduce((best, el) => (el.children.length > best.children.length ? el : best), box)
  function note(box: PageElement): void {
    const inside = [...rows].find(([, one]) => one.box === box)?.[0] ?? rowsOf(box)
    const known = rows.get(inside) ?? { box, at: new Map<number, string>() }
    const { top } = box.getBoundingClientRect()
    for (const row of inside.children) if (countOf(row.textContent) > 0 && ((size = 0), true)) known.at.set(Math.round(row.getBoundingClientRect().top - top + box.scrollTop), html(row))
    rows.set(inside, known)
  }
  function downIn(at: number): boolean {
    const box = lists[at]
    if (!box?.isConnected) return false
    note(box)
    const before = box.scrollTop
    box.scrollTop = before + Math.max(50, box.clientHeight * 0.8)
    return box.scrollTop > before + 1
  }

  const MORE = /^(?:(?:load|show|see|view|read|display)(?: \d+)? (?:more|all)(?!\p{L}).{0,40}|more(?: (?:results|articles|entries|items|posts|questions))?|(?:\d+ )?mehr(?: (?:laden|anzeigen|lesen|artikel|ergebnisse|einträge|fragen))?.{0,20}|weitere.{0,40}(?:laden|anzeigen)|alle.{0,40}anzeigen|weiterlesen|(?:afficher|charger|voir|lire)(?: les)? (?:plus|tout|suite).{0,30}|(?:cargar|mostrar|ver|leer) más.{0,30}|(?:carica|mostra|leggi)(?: di)? (?:altr[oi]|più|tutt[oi]).{0,30}|(?:meer|alles) (?:laden|tonen|weergeven|lezen).{0,30}|(?:pokaż|załaduj|czytaj) więcej.{0,30}|(?:visa|läs) (?:fler|mer).{0,30})$/iu
  const times = new Map<PageElement, number>()
  function more(): number {
    const found = all(BUTTONS).filter((el) => MORE.test(nameOf(el).replace(/[\s.…›»>↓▼+]+$/u, '')) && isSeen(el) && !el.disabled && leadsNowhere(el) && !isBeside(el) && el.getAttribute('aria-expanded') === null && (times.get(el) ?? 0) < 200)
    for (const el of found.slice(0, 50)) {
      times.set(el, (times.get(el) ?? 0) + 1)
      el.click()
    }
    return found.length
  }

  const links = (): number => new Set(all('a[href]').map((el) => String(el.href))).size
  const SIGN_IN = /(?<!\p{L})(?:sign ?in|log ?in|anmelden|einloggen|se connecter|connexion|iniciar sesión|accedi|inloggen|zaloguj|logga in)(?!\p{L})/iu
  const signs = (): ReturnType<InPage['signs']> => ({ asksToSignIn: all('input[type=password]').some(isSeen) || (look().words < 60 && all('button, a, h1, h2, [role=button]').some((el) => isSeen(el) && SIGN_IN.test(nameOf(el)))) })

  // --- What a person sees -------------------------------------------------------------------------------------------------------------------

  let size = 0
  const safe = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const quoted = (text: string): string => safe(text).replaceAll('"', '&quot;')
  /** So much of what lies under it is seen that it hides nothing. */
  const isClear = (color: string): boolean => color === 'transparent' || Number.parseFloat(/^rgba\([^,]+,[^,]+,[^,]+,([^)]+)\)$/.exec(color)?.[1] ?? /\/\s*([\d.]+)\)$/.exec(color)?.[1] ?? '1') < 0.1
  const isAround = (outer: Rect, { left: from, right, top, bottom }: Rect): boolean => outer.left <= (from + right) / 2 && outer.right >= (from + right) / 2 && outer.top <= (top + bottom) / 2 && outer.bottom >= (top + bottom) / 2
  /** White words on a white page can still stand on a picture, or on a box that somebody has laid under them. */
  function hasPictureUnder(el: PageElement): boolean {
    const place = el.getBoundingClientRect()
    for (let at: PageElement | null = el, steps = 0; at && steps < 6; at = upFrom(at), steps++) {
      for (const part of ['::before', '::after']) {
        const { content, backgroundColor, backgroundImage } = styleOf(at, part)
        if (content !== 'none' && (backgroundImage !== 'none' || !isClear(backgroundColor))) return true
      }
      const under = [...at.querySelectorAll('img, video, canvas, svg, iframe')].concat([...at.children].filter((one) => {
        const { position, backgroundColor, backgroundImage } = styleOf(one)
        return position !== 'static' && !one.contains(el) && (backgroundImage !== 'none' || !isClear(backgroundColor))
      }))
      if (under.some((one) => isAround(one.getBoundingClientRect(), place))) return true
    }
    return false
  }

  /** Nobody sees anything of it, whatever stands in it. */
  function isAway(el: PageElement, style: Style): boolean {
    if (style.display === 'none' || Number.parseFloat(style.opacity) < 0.1) return true
    if (style.display === 'contents') return false
    if (style.position === 'absolute' || style.position === 'fixed') {
      if (/^rect\((?:0|1)px,? (?:0|1)px,? (?:0|1)px,? (?:0|1)px\)$/.test(style.clip) || /^inset\((?:50|100)%\)$/.test(style.clipPath)) return true
      if (el.getBoundingClientRect().right + own.scrollX < -100) return true
    }
    if (style.overflow === 'visible') return false
    const { width, height } = el.getBoundingClientRect()
    return (height < 2 || width < 2) && style.overflow.startsWith('hidden') && countOf(el.textContent) > 0
  }

  interface Under { color: string; hasPicture: boolean }
  /** The page itself is white, unless it says that it is dark. */
  const paper = (): Under => ({ color: 'rgb(255, 255, 255)', hasPicture: /dark/.test(styleOf(document.documentElement).colorScheme) && !/light/.test(styleOf(document.documentElement).colorScheme) })
  /** What lies under this element, when nobody has come by the ones around it. */
  function underOf(node: PageNode): Under {
    const around: PageElement[] = []
    for (let at = isElement(node) ? upFrom(node) : null; at; at = upFrom(at)) around.unshift(at)
    return around.reduce((under, el) => onto(under, styleOf(el)), paper())
  }
  const onto = (under: Under, { backgroundColor, backgroundImage }: Style): Under => ({ color: isClear(backgroundColor) ? under.color : backgroundColor, hasPicture: backgroundImage !== 'none' || (under.hasPicture && isClear(backgroundColor)) })
  function html(node: PageNode, under: Under = underOf(node), isUnseen = false): string {
    if (size > MOST_HTML) return ''
    if (node.nodeType === TEXT) {
      const text = safe(node.textContent ?? '')
      size += text.length
      return isUnseen && text.trim() !== '' ? `<span hidden>${text}</span>` : text
    }
    if (!isElement(node)) return ''
    const { localName: name } = node
    if (SKIPPED.has(name) || left.has(node)) return ''
    if (name === 'canvas') return written(node)
    if (name === 'iframe' || name === 'frame') return isSeen(node) ? `<div ${FRAME_MARK}="${quoted(node.getAttribute(FRAME_MARK) ?? '')}"></div>` : ''
    if (name === 'br' || name === 'hr') return `<${name}>`
    const style = styleOf(node)
    const isGone = isAway(node, style)
    if (isGone && countOf(node.textContent) === 0 && !node.shadowRoot && !kept.size) return ''
    const below = onto(under, style)
    const isWithout = style.visibility !== 'visible' || style.fontSize === '0px' || (style.webkitBackgroundClip !== 'text' && (isClear(style.color) || (!below.hasPicture && style.color === below.color && countOf(node.textContent) > 0 && !hasPictureUnder(node))))
    let attributes = isGone ? ' hidden' : ''
    for (const { name: key, value } of node.attributes) {
      if (/^on|^(?:style|srcset|hidden|sizes|integrity|nonce|srcdoc)$/i.test(key) || !/^[a-z_:][\w:.-]*$/i.test(key) || (value.length > 2_000 && key !== 'href')) continue
      if (key === 'href' && name === 'a' && typeof node.href === 'string' && !/^\s*#(?![!/])/.test(value)) attributes += ` href="${quoted(node.href)}"`
      else if (key !== 'src' || !value.startsWith('data:')) attributes += ` ${key}="${quoted(value)}"`
    }
    size += attributes.length + name.length * 2 + 5
    if (VOID.has(name)) return `<${name}${attributes}>`
    // the name of a little picture in a font of little pictures
    const isIcon = /icons?\b|symbols?\b|awesome|glyph/i.test(style.fontFamily) && countOf(node.textContent) <= 3 && node.children.length === 0
    const inside = isIcon ? '' : childrenOf(node, below, isGone ? false : isWithout)
    const isStruck = style.textDecorationLine.includes('line-through') && !['s', 'del', 'strike'].includes(name) && !(node.parentElement && styleOf(node.parentElement).textDecorationLine.includes('line-through'))
    const [before, after] = isGone || isIcon ? ['', ''] : [said(node, '::before'), said(node, '::after')]
    const words = `${before}${inside}${after}`
    return `<${name}${attributes}>${isStruck && words.trim() !== '' ? `<s>${words}</s>` : words}</${name}>${opened(node)}`
  }

  /** Words that only a style sheet has. */
  function said(el: PageElement, part: string): string {
    const { content, display, fontFamily } = styleOf(el, part)
    const words = /^"((?:[^"\\]|\\.)*)"$/.exec(content)?.[1]?.replace(/\\(.)/g, '$1')
    return words && display !== 'none' && /\p{L}{2}|\d/u.test(words) && !/icon|symbol|awesome|glyph/i.test(fontFamily) ? `<span>${safe(words)}</span> ` : ''
  }

  function childrenOf(el: PageElement, under: Under | undefined, isUnseen: boolean): string {
    const list = rows.get(el)
    if (list && list.at.size > el.children.length + 1) return [...list.at].toSorted(([a], [b]) => a - b).map(([, row]) => row).join('')
    const nodes = el.shadowRoot ? el.shadowRoot.childNodes : el.localName === 'slot' && el.assignedNodes?.({ flatten: true }).length ? el.assignedNodes({ flatten: true }) : el.childNodes
    let text = ''
    for (const node of nodes) text += html(node, under, isUnseen)
    return text
  }
  const inner = (el: PageElement): string => ((size = 0), childrenOf(el, undefined, false))

  /** What stood under a control that was opened alone. It is closed again by now. */
  const told = new Set<PageElement>()
  function opened(el: PageElement): string {
    if (kept.size === 0) return ''
    let text = ''
    for (const [control, panel] of kept) {
      if (told.has(control)) continue
      const isTab = control.getAttribute('role') === 'tab'
      const place = isTab ? (control.closest('[role=tablist]') ?? control.parentElement) : (control.closest('h1, h2, h3, h4, h5, h6, dt') ?? control)
      if (place !== el) continue
      told.add(control)
      text += isTab ? `<section><p><strong>${safe(nameOf(control))}</strong></p>${panel}</section>` : `<div>${panel}</div>`
    }
    return text
  }

  /** The texts of a canvas, as a table when they stand in rows and columns. */
  function written(canvas: PageElement): string {
    const texts = [...(drawn.get(canvas)?.values() ?? [])].filter(({ text }) => text.trim() !== '')
    if (texts.length === 0 || !isSeen(canvas)) return ''
    const inRows: Array<typeof texts> = []
    for (const one of texts.toSorted((a, b) => a.y - b.y)) {
      const last = inRows.at(-1)
      if (last && one.y - last[0]!.y < 6) last.push(one)
      else inRows.push([one])
    }
    for (const row of inRows) row.sort((a, b) => a.x - b.x)
    const widest = inRows.reduce((best, row) => (row.length > best.length ? row : best))
    if (inRows.length < 2 || widest.length < 2 || inRows.filter((row) => row.length > 1).length < inRows.length * 0.6) return inRows.map((row) => `<p>${safe(row.map(({ text }) => text).join(' '))}</p>`).join('')
    const cells = (row: typeof texts): string[] => {
      const found = widest.map(() => '')
      for (const { x, text } of row) {
        const at = row.length === widest.length ? row.findIndex((one) => one.x === x && one.text === text) : widest.reduce((best, one, i) => (Math.abs(one.x - x) < Math.abs(widest[best]!.x - x) ? i : best), 0)
        found[at] = `${found[at]} ${text}`.trim()
      }
      return found
    }
    return `<table>${inRows.map((row, i) => `<tr>${cells(row).map((text) => (i === 0 ? `<th>${safe(text)}</th>` : `<td>${safe(text)}</td>`)).join('')}</tr>`).join('')}</table>`
  }

  const FRAME_MARK = 'data-nexgile-frame'
  function take(): string {
    size = 0
    told.clear()
    for (const one of document.getAnimations?.() ?? []) {
      try {
        one.finish()
      } catch {
        // one without an end
      }
    }
    for (const el of notices()) left.add(el)
    // the panels of these tabs were kept one by one, and the open one would come twice
    const shown = [...kept.keys()].filter((el) => el.getAttribute('role') === 'tab').flatMap((el) => panelOf(el) ?? [])
    for (const el of shown) left.add(el)
    for (const [el] of kept) if (el.getAttribute('role') !== 'tab' && !isShut(el)) kept.delete(el)
    const head = [...(document.head?.children ?? [])].flatMap((el) => {
      const isMeta = el.localName === 'meta' && el.getAttribute('http-equiv') === null && !el.hasAttribute('charset')
      const isLink = el.localName === 'link' && /(?:^|\s)canonical(?:\s|$)/i.test(el.getAttribute('rel') ?? '')
      return isMeta || isLink ? [`<${el.localName}${[...el.attributes].map(({ name, value }) => ` ${name}="${quoted(value.slice(0, 2_000))}"`).join('')}>`] : []
    })
    const body = document.body ? html(document.body) : ''
    for (const el of shown) left.delete(el)
    return `<!doctype html><html><head><meta charset="utf-8"><title>${safe(document.title)}</title>${head.join('')}</head>${body.startsWith('<body') || body.startsWith('<frameset') ? body : `<body>${body}</body>`}</html>`
  }

  Object.defineProperty(own, 'nexgileReader', { value: Object.freeze({ look, has, closeNotice, unfold, alone, openAlone, keepAlone, down, boxes, downIn, more, links, signs, take } satisfies InPage), enumerable: false })
}
