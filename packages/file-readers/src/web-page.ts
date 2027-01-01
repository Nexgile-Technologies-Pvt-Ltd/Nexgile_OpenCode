/**
 * One page of a website for a knowledge base that reads it by itself (KBS-6, #1999): the text that the page is there for, without its menus, its
 * footer and its questions about cookies, and what a program has to know to go on from it: its links, where it sends whoever opens it, and what it
 * asks of programs. The text is written as every other web page is (`html.ts`).
 *
 * - `main` says where the text stands, on most sites. Elsewhere everything is taken but what says that it is something else (`nav`, `footer`, a
 *   class called `menu`), and lists that hold nothing but links.
 * - Too much text is better than too little: what holds a large part of the words is never left out for its name.
 * - A part that a visitor opens with a button, as in lists of questions and answers, belongs to the text. Other hidden parts do not (`html.ts`).
 */
import { childrenOf, elementsOf, hasWords, inlineStyle, isElement, isText, parseHtml, remove, type HtmlElement, type HtmlNode } from './html-dom.ts'
import { dropLinksToThemselves, setApart } from './html-of-sites.ts'
import { convertPage, hasStyles } from './html.ts'
import { withoutMarks } from './marks.ts'
import type { ReadingNote } from './notes.ts'

export interface WebPage {
  title: string | null
  markdown: string
  notes: ReadingNote[]
  /** Where each heading stands in the page, in their order: whoever opens `address#anchor` sees it. */
  headings: Array<{ level: number; text: string; anchor: string | null }>
  /** As they are written, together with what they are relative to. */
  links: string[]
  base: string | null
  /** The address under which the site itself knows this page. */
  canonical: string | null
  /** The page only sends whoever opens it to this address. */
  goesTo: string | null
  /** The page asks programs not to keep its text, or not to follow its links. */
  isClosed: boolean
  isEnd: boolean
  /** The day of the last change, when the page says one. */
  changedOn: string | null
  /** The day on which it came out first, when the page says one. */
  madeOn: string | null
  /** It asks for a password. */
  asksForPassword: boolean
  /** Without scripts, it shows nothing or only that they are missing. */
  needsScripts: boolean
  /** It has come empty, or nearly so, and the place in which its scripts would put the text is there. A page that has its text is never one of them. */
  comesEmpty: boolean
  /** Whether the element of `waitsFor` is there, with something in it. Null: nobody has asked for one. */
  hasAwaited: boolean | null
  hasPictures: boolean
  /** Every word of the page that is not shown, also in the parts that are not in its text: somebody may have put an order for a model there. */
  hidden: string
}

const attribute = (el: HtmlElement, name: string): string => el.getAttribute(name)?.trim() ?? ''
const words = (text: string): number => text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0
const line = (text: string): string => text.replace(/\s+/g, ' ').trim()
const textOf = (el: HtmlElement | undefined): string => (el ? line(el.textContent) : '')

/** Never a part of the text, wherever it stands. */
const BESIDE = new Set(['nav', 'dialog', 'select', 'datalist', 'textarea'])
const BESIDE_ROLES = new Set(['navigation', 'search', 'banner', 'contentinfo', 'menu', 'menubar', 'toolbar', 'dialog', 'alertdialog', 'complementary', 'tablist'])
/** Around the text of the whole page. The same elements inside of an article belong to it. */
const AROUND = new Set(['header', 'footer', 'aside'])
const OF_A_TEXT = new Set(['main', 'article', 'section'])
/** What sites call such parts. */
const BESIDE_NAMES = /(?:^|[\s_-])(?:nav|navbar|navigation|menu|submenu|breadcrumbs?|footer|cookies?|consent|gdpr|skip|skiplink|pagination|pager|share|sharing|social|sidebar|toc)(?:$|[\s_-])/i
/** One of them that holds more than this part of the words of the page is the text itself, whatever it is called. */
const MOST_BESIDE = 0.3
/** A list with so many links and hardly another word is a menu. */
const LINKS_OF_A_MENU = 5
const MOST_PLAIN = 0.2
/** Cloudflare writes "[email protected]" where a site has an address, and shows it only to a browser. What a site keeps from programs stays with it, and nobody shall take this for an address. */
const KEPT_FROM_PROGRAMS = '[an email address that this page shows only to people]'
/** Into such an element a site draws its page with scripts. */
const DRAWN_INTO = new Set(['root', 'app', '__next', '__nuxt', 'gatsby-focus-wrapper'])

/** What whoever looks after a website has said about its pages, as in a style sheet: `main article`, `nav, .cookie`. */
export interface PageRules {
  waitsFor?: string | null
  leavesOut?: string | null
}

const LONGEST_SELECTOR = 500
/** Whether this names elements of a page. */
export function isSelector(text: string): boolean {
  if (text.trim() === '' || text.length > LONGEST_SELECTOR) return false
  return elementsFor(parseHtml(''), text) !== null
}
/** Null: this is no selector. */
function elementsFor(page: HtmlElement, selector: string): HtmlElement[] | null {
  try {
    const found = page.ownerDocument.querySelectorAll(selector)
    return Array.from({ length: found.length }, (_, n) => found.item(n))
  } catch {
    return null
  }
}

export function readWebPage(html: string, { waitsFor = null, leavesOut = null }: PageRules = {}): WebPage {
  // a sign that no text can have, and that no browser shows
  const page = parseHtml(withoutMarks(html).replaceAll('\0', ''))
  const hasAwaited = waitsFor === null ? null : (elementsFor(page, waitsFor) ?? []).some((el) => hasWords(el.textContent) || HOLDS.has(el.localName) || elementsOf(el).some(({ localName }) => HOLDS.has(localName)))
  const head = page.parentNode && isElement(page.parentNode) ? page.parentNode : page
  let all = elementsOf(head)
  let named = Map.groupBy(all, ({ localName }) => localName)
  const of = (name: string): HtmlElement[] => named.get(name) ?? []
  const meta = (...names: string[]): string => of('meta').flatMap((el) => (names.includes((attribute(el, 'name') || attribute(el, 'property') || attribute(el, 'itemprop')).toLowerCase()) ? [attribute(el, 'content')] : [])).find((content) => content !== '') ?? ''

  const links = [...of('a'), ...of('area')].flatMap((el) => (el.hasAttribute('href') ? [attribute(el, 'href')] : []))
  links.push(...[...of('frame'), ...of('iframe')].flatMap((el) => (el.hasAttribute('src') ? [attribute(el, 'src')] : [])))
  const robots = of('meta').flatMap((el) => (['robots', 'nexgile-agent-runtime'].includes(attribute(el, 'name').toLowerCase()) ? attribute(el, 'content').toLowerCase().split(/[\s,]+/) : []))
  const says = (word: string) => robots.includes(word) || robots.includes('none')
  const about = {
    base: of('base').map((el) => attribute(el, 'href')).find((href) => href !== '') ?? null,
    canonical: of('link').flatMap((el) => (attribute(el, 'rel').toLowerCase().split(/\s+/).includes('canonical') ? [attribute(el, 'href')] : [])).find((href) => href !== '') ?? null,
    goesTo: of('meta').flatMap((el) => (attribute(el, 'http-equiv').toLowerCase() === 'refresh' ? (/^\s*0*(?:\.\d+)?\s*[;,]\s*(?:url\s*=\s*)?["']?([^"']+)/i.exec(attribute(el, 'content'))?.[1]?.trim() ?? []) : []))[0] ?? null,
    isClosed: says('noindex'), isEnd: says('nofollow'),
    changedOn: meta('article:modified_time', 'og:updated_time', 'datemodified', 'last-modified', 'dcterms.modified') || null,
    madeOn: meta('article:published_time', 'datepublished', 'dcterms.created', 'dcterms.issued', 'dc.date', 'dcterms.date', 'date', 'pubdate') || null,
  }
  // what is left out is no text. A menu among it still says where the other pages are, and what the page asks of programs holds
  const without = leavesOut === null ? [] : (elementsFor(page, leavesOut) ?? []).filter((el) => el !== page && el.localName !== 'html' && el.parentNode)
  if (without.length > 0) {
    without.forEach(remove)
    all = elementsOf(head)
    named = Map.groupBy(all, ({ localName }) => localName)
  }
  const shown = {
    asksForPassword: of('input').some((el) => attribute(el, 'type').toLowerCase() === 'password'),
    hasPictures: [...of('img'), ...of('svg'), ...of('canvas'), ...of('picture')].length > 0,
  }
  const hasScripts = of('script').some((el) => !/json/i.test(attribute(el, 'type')))
  const isDrawn = all.some((el) => DRAWN_INTO.has(attribute(el, 'id')) || el.localName === 'app-root') || of('noscript').some((el) => hasWords(el.textContent))
  const titles = { site: textOf(of('title').find((el) => el.parentNode?.localName !== 'svg')), shown: meta('og:title') }

  openWhatOpens(all)
  const hidden = hiddenWords(page)
  dropLinksToThemselves(page)
  for (const el of all) if (el.hasAttribute('data-cfemail')) el.textContent = KEPT_FROM_PROGRAMS
  const counts = countAll(page)
  const text = mainOf(page, counts)
  const places = hasScripts ? emptyPlaces(text === page ? all : [...elementsOf(text), ...all.filter(isForTheText)]) : []
  const isElsewhere = elementsOf(text).some((el) => (el.localName === 'canvas' && hasScripts) || isOwnFrame(el))
  leaveOutBeside(text, text !== page, counts)
  setApart(text)
  const ones = elementsOf(text).filter(({ localName }) => localName === 'h1').map(textOf).filter(hasWords)
  const headings = headingsOf(text)
  // the address of a link is no word of the text
  for (const el of elementsOf(text)) if (el.localName === 'a') el.removeAttribute('href')
  const { markdown, notes } = convertPage(text, { hasStyleSheet: hasStyles(html) })
  const count = words(markdown)
  return {
    ...about, ...shown, links, markdown, notes, headings,
    title: (ones.length === 1 ? ones[0]! : titles.shown || titles.site || ones[0]) || null,
    needsScripts: hasScripts && (count === 0 ? isDrawn || !shown.hasPictures : isDrawn && count < 10),
    comesEmpty: (isElsewhere && count < NEARLY_EMPTY) || (hasScripts && (count === 0 || (count < NEARLY_EMPTY && (isDrawn || places.length > 0 || WAITS.test(markdown))) || (count < HARDLY_ANY && places.some(isForTheText)))),
    hasAwaited, hidden,
  }
}

/** Fewer words than this are a heading and a footer around a place that is still empty. */
const NEARLY_EMPTY = 30
/** And so few when the place is the one for the text of the page itself: some sites have much around it. */
const HARDLY_ANY = 60
const FEW = 8
/** Something to see or to fill in, so a place with it is not empty. */
const HOLDS = new Set(['img', 'picture', 'video', 'audio', 'iframe', 'object', 'embed', 'input', 'select', 'textarea', 'button', 'svg', 'form'])
const isForTheText = (el: HtmlElement): boolean => ['main', 'article', 'app-root'].includes(el.localName) || attribute(el, 'role').toLowerCase() === 'main' || DRAWN_INTO.has(attribute(el, 'id')) || ['content', 'main'].includes(attribute(el, 'id').toLowerCase())
/** "Loading…", in a line of its own, or that a page needs scripts. Each line is looked at once: a page of empty lines would take long otherwise. */
const WAITS = /^[^\w\r\n]*(?:(?:loading|please wait|one moment|just a moment|lädt|laden|wird geladen|inhalte? wird|bitte warten|einen moment|chargement|cargando|caricamento|carregando|ładowanie|laddar|načítání)(?!\p{L})(?:\s+\S+){0,3}[^\w\r\n]*|.{0,80}enable javascript.{0,80})$/imu

/** A page of the same website that is shown in a part of this one. */
const isOwnFrame = (el: HtmlElement): boolean => ['iframe', 'frame'].includes(el.localName) && !isHiddenHere(el) && /^(?!\s*(?:[a-z][a-z\d+.-]*:|\/\/|#|$))/i.test(attribute(el, 'src'))

/** Places without a word and without anything to see, into which a script can put a part of the text. */
function emptyPlaces(all: readonly HtmlElement[]): HtmlElement[] {
  return all.filter((el) => {
    const [name, id] = [el.localName, attribute(el, 'id')]
    // an element of the page's own can have a few words that stand there until its script has run
    const isOwn = name.includes('-') && !BESIDE_THE_TEXT.test(name)
    const isPlace = isOwn || isForTheText(el) || ['article', 'section'].includes(name) || (name === 'div' && id !== '' && !BESIDE_THE_TEXT.test(id))
    return isPlace && !isHiddenHere(el) && (isOwn ? words(el.textContent ?? '') < FEW : !hasWords(el.textContent)) && !elementsOf(el).some(({ localName }) => HOLDS.has(localName))
  })
}
/** What scripts put there is no text of the page: a chat, a window, what counts the visitors. */
const BESIDE_THE_TEXT = /fb-root|chat|captcha|modal|popup|toast|snack|portal|tooltip|overlay|dialog|gtm|analytics|tracking|cookie|consent|banner|search|newsletter|advert|(?:^|[-_])ads?(?:$|[-_])|sentinel|progress|backdrop/i

/** The words in parts that nobody sees who opens the page. */
function hiddenWords(page: HtmlElement): string {
  const found: string[] = []
  const go = (el: HtmlElement, isHidden: boolean): void => {
    for (const node of childrenOf(el)) {
      if (isText(node)) {
        if (isHidden && hasWords(node.textContent)) found.push(node.textContent)
      } else if (isElement(node) && !['script', 'style', 'template', 'noscript'].includes(node.localName)) go(node, isHidden || isHiddenHere(node))
    }
  }
  go(page, false)
  return line(found.join(' '))
}
const isHiddenHere = (el: HtmlElement): boolean => el.hasAttribute('hidden') || attribute(el, 'aria-hidden').toLowerCase() === 'true' || /^none\b/.test(inlineStyle(el, 'display'))

/** What a button, a tab or a link of the page opens is for whoever reads it, and it stands in the page as hidden only until then. */
function openWhatOpens(all: readonly HtmlElement[]): void {
  const opened = new Set<string>()
  for (const el of all) {
    if (isHiddenHere(el)) continue
    const names = [attribute(el, 'aria-controls'), ...['data-bs-target', 'data-target', ...(el.localName === 'a' ? ['href'] : [])].flatMap((name) => /^#(\S+)$/.exec(attribute(el, name))?.[1] ?? [])]
    for (const id of names.join(' ').split(/\s+/)) if (id !== '') opened.add(id)
  }
  for (const el of all) {
    if (!isHiddenHere(el) || !(opened.has(attribute(el, 'id')) || attribute(el, 'hidden').toLowerCase() === 'until-found')) continue
    // a menu that a button opens stays a menu, and is left out as one
    el.removeAttribute('hidden')
    el.removeAttribute('aria-hidden')
    const style = el.getAttribute('style')
    if (style !== null) el.setAttribute('style', style.replace(/(^|;)\s*display\s*:\s*none[^;]*/gi, '$1'))
  }
}

interface Counts {
  words: number
  /** Of them, those of links, and how many links there are. */
  linked: number
  links: number
  /** The heading of the page is in it, or what a page calls its text. */
  holdsText: boolean
}
const NOTHING: Counts = { words: 0, linked: 0, links: 0, holdsText: false }

/** For each element, in one walk: some pages have five hundred boxes inside of each other. */
function countAll(page: HtmlElement): Map<HtmlNode, Counts> {
  const counts = new Map<HtmlNode, Counts>()
  const count = (el: HtmlElement, isLink: boolean): Counts => {
    const sum = { ...NOTHING }
    for (const node of childrenOf(el)) {
      if (isText(node)) {
        const own = words(node.textContent)
        sum.words += own
        if (isLink) sum.linked += own
      } else if (isElement(node)) {
        const one = count(node, isLink || node.localName === 'a')
        sum.words += one.words
        sum.linked += one.linked
        sum.links += one.links + Number(node.localName === 'a')
        sum.holdsText ||= one.holdsText || ['h1', 'main', 'article'].includes(node.localName)
      }
    }
    counts.set(el, sum)
    return sum
  }
  count(page, false)
  return counts
}

/** The element with the text of the page: its `main`, its one article, or all of it. */
function mainOf(page: HtmlElement, counts: ReadonlyMap<HtmlNode, Counts>): HtmlElement {
  const all = elementsOf(page).filter((el) => !isHiddenHere(el))
  const wordsIn = (el: HtmlElement) => counts.get(el)!.words
  const [main] = all.filter((el) => el.localName === 'main' || attribute(el, 'role').toLowerCase() === 'main').toSorted((a, b) => wordsIn(b) - wordsIn(a))
  if (main && wordsIn(main) > 0) return main
  const articles = all.filter(({ localName }) => localName === 'article')
  const [article] = articles
  return articles.length === 1 && wordsIn(article!) >= wordsIn(page) / 2 ? article! : page
}

function leaveOutBeside(text: HtmlElement, isMain: boolean, counts: ReadonlyMap<HtmlNode, Counts>): void {
  const of = (el: HtmlNode) => counts.get(el) ?? NOTHING
  const total = Math.max(1, of(text).words)
  let left = total
  const take = (el: HtmlElement) => {
    left -= of(el).words
    remove(el)
  }
  const isBeside = (el: HtmlElement, isInText: boolean, isInHeading: boolean): boolean => {
    if (BESIDE.has(el.localName) || BESIDE_ROLES.has(attribute(el, 'role').toLowerCase())) return true
    const { words: count, holdsText } = of(el)
    // the question of an answer that opens stands in a button, and so does "Copy"
    if (el.localName === 'button') return !isInHeading && !(count >= 3 && (/[?？]\s*$/.test(textOf(el)) || el.hasAttribute('aria-controls') || el.hasAttribute('aria-expanded')))
    if (AROUND.has(el.localName) && !isMain && !isInText && (el.localName === 'footer' || !holdsText)) return true
    return BESIDE_NAMES.test(`${attribute(el, 'class')} ${attribute(el, 'id')}`) && !holdsText && count / total <= MOST_BESIDE
  }
  const menus: HtmlElement[] = []
  const go = (el: HtmlElement, isInText: boolean, isInHeading: boolean): void => {
    for (const node of childrenOf(el)) {
      if (!isElement(node)) continue
      if (isBeside(node, isInText, isInHeading)) take(node)
      else if (!isMain && ['ul', 'ol', 'div', 'table', 'p'].includes(node.localName) && isMenu(of(node))) menus.push(node)
      else go(node, isInText || OF_A_TEXT.has(node.localName), isInHeading || /^(?:h[1-6]|dt|summary)$/.test(node.localName))
    }
  }
  go(text, false, false)
  const ofMenus = menus.reduce((sum, el) => sum + of(el).words, 0)
  // a page that is a list of links is there for these links
  if (left - ofMenus >= Math.max(10, ofMenus / 2)) for (const el of menus) take(el)
}
const isMenu = ({ words: all, linked, links, holdsText }: Counts): boolean => links >= LINKS_OF_A_MENU && !holdsText && (all - linked) / Math.max(1, all) < MOST_PLAIN

function headingsOf(text: HtmlElement): WebPage['headings'] {
  const found: WebPage['headings'] = []
  /** The last place with a name that no heading has yet. */
  let named: string | null = null
  for (const el of [text, ...elementsOf(text)]) {
    const level = /^h([1-6])$/.exec(el.localName)?.[1]
    if (level === undefined) {
      // "<section id=…><h2>" and "<a name=…></a><h2>" lead to the heading as well
      const name = attribute(el, 'id') || (el.localName === 'a' ? attribute(el, 'name') : '')
      if (name !== '' && !startsWithText(el)) named = name
      else if (hasOwnWords(el)) named = null
      continue
    }
    const inside = elementsOf(el).map((one) => attribute(one, 'id') || (one.localName === 'a' ? attribute(one, 'name') : '')).find((name) => name !== '')
    const words = textOf(el)
    if (hasWords(words)) found.push({ level: Number(level), text: words, anchor: attribute(el, 'id') || inside || named })
    named = null
  }
  return found
}
/** Whether words come before the first heading in it. */
function startsWithText(el: HtmlElement): boolean {
  for (let at: HtmlNode | null = el.firstChild; at; at = at.nextSibling) {
    if (isText(at) && hasWords(at.textContent)) return true
    if (isElement(at) && hasWords(at.textContent)) return !/^h[1-6]$/.test(at.localName) && startsWithText(at)
  }
  return false
}
const hasOwnWords = (el: HtmlElement): boolean => childrenOf(el).some((node) => isText(node) && hasWords(node.textContent))
