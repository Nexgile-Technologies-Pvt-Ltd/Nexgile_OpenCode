/**
 * What only Confluence writes, as HTML that `html.ts` can read (DRD-4): its exported pages, which are HTML with
 * Confluence's own classes, and its storage format, the XML that the REST API gives
 * (https://confluence.atlassian.com/conf100/confluence-storage-format-1627456916.html).
 *
 * Panels, notes, expand blocks, columns, code blocks and status labels keep their words. A macro whose content is not
 * in the page (tickets, a drawing, another page) reads `[Confluence macro: jira, not included]`, followed by what it
 * names: a ticket's key, a drawing, another page's title. A page is a link where the file knows its address (`data-href`,
 * `confluence-pages.ts` of Specs).
 */
import { childElement, childrenOf, element, elementsOf, hasClass, hasWords, isElement, isText, remove, replace, type HtmlElement } from './html-dom.ts'
import { MACRO_ELEMENT } from './html-markdown.ts'

const VOID = new Set('area base br col embed hr img input link meta source track wbr'.split(' '))
const escapeText = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

/** The page with what is outside of CDATA and what is in it each changed in its own way. */
export function mapCdata(html: string, outside: (part: string) => string, inside: (part: string) => string): string {
  const parts: string[] = []
  let at = 0
  for (;;) {
    const start = html.indexOf('<![CDATA[', at)
    const end = start < 0 ? -1 : html.indexOf(']]>', start)
    if (end < 0) return parts.join('') + outside(html.slice(at))
    parts.push(outside(html.slice(at, start)), inside(html.slice(start + 9, end)))
    at = end + 3
  }
}

/**
 * The storage format as text an HTML parser reads alike: CDATA as text, `<ri:page/>` with its end tag, and paragraphs
 * as `div`, because Confluence puts panels inside paragraphs and HTML ends a paragraph there. Any other page as it is.
 */
export function readableStorage(html: string): string {
  if (!/<ac:[a-z]|<html [^>]*xmlns:ac=/i.test(html)) return html
  return mapCdata(html, (part) => part, escapeText)
    .replace(/<([a-z][\w:.-]*)(?![\w:.-])((?:[^<>"']|"[^"<]*"|'[^'<]*')*)\/>/gi, (tag, name: string, attributes: string) => (VOID.has(name.toLowerCase()) ? tag : `<${name}${attributes}></${name}>`))
    .replace(/<(\/?)p(?=[\s>])/gi, '<$1div')
}

/** A label in front of a panel's or a code block's text. */
const titleLine = (near: HtmlElement, title: string) => (title ? [element(near, 'p', [element(near, 'strong', [title])])] : [])

/** A macro's settings by name; the one without a name is ''. */
function parametersOf(macro: HtmlElement): Map<string, HtmlElement> {
  const found = new Map<string, HtmlElement>()
  for (const c of childrenOf(macro)) if (isElement(c) && (c.localName === 'ac:parameter' || c.localName === 'ac:default-parameter')) found.set(c.getAttribute('ac:name') ?? '', c)
  return found
}

const MACROS = new Set(['ac:structured-macro', 'ac:macro'])

/** An excerpt that its page does not show (`hidden`): other pages may. */
export const isHiddenExcerpt = (el: HtmlElement): boolean => MACROS.has(el.localName) && el.getAttribute('ac:name') === 'excerpt' && parametersOf(el).get('hidden')?.textContent.trim() === 'true'

/** The label of the button that unfolds a code block in an exported page. It is hidden there, and no text of the page. */
export const isFoldLabel = (el: HtmlElement): boolean => hasClass(el, 'expand-control') && hasClass(el, 'collapse-source')

/** The name of what a link or a macro points to: a page's title, a file's name. */
function resourceName(resource: HtmlElement): string {
  if (resource.localName === 'ri:user') return `@${resource.getAttribute('ri:username') ?? 'user'}`
  const name = resource.getAttribute('ri:content-title') ?? resource.getAttribute('ri:filename') ?? resource.getAttribute('ri:value') ?? ''
  return name.startsWith('@') ? '' : name
}
/** The page a link or a macro points to, as a link when its address is known, or else its title. */
function linkTo(resource: HtmlElement): HtmlElement | string {
  const name = resourceName(resource)
  const href = resource.getAttribute('data-href')
  if (!href || !name) return name
  const link = element(resource, 'a', [name])
  link.setAttribute('href', href)
  return link
}
const resourceIn = (el: HtmlElement): HtmlElement | null => elementsOf(el).find((e) => e.localName.startsWith('ri:')) ?? null

/** The setting that says in words what a macro shows, where it is not a page or a file: a ticket, a search, a drawing. */
const NAMING: Readonly<Record<string, readonly string[]>> = { jira: ['key', 'jqlQuery'], drawio: ['diagramName'], 'drawio-sketch': ['diagramName'], 'inc-drawio': ['diagramName'] }

/** What a macro's settings name, each once: a ticket's key, a drawing, the titles of pages. */
function namesIn(macro: HtmlElement): Array<HtmlElement | string> {
  const parameters = parametersOf(macro)
  const words = (NAMING[macro.getAttribute('ac:name') ?? ''] ?? []).map((setting) => parameters.get(setting)?.textContent.trim() ?? '')
  const resources = [...parameters.values()].map((p) => resourceIn(p)).filter((r) => r !== null)
  const byName = new Map<string, HtmlElement | string>()
  for (const name of [...words, ...resources.map(linkTo)]) {
    const text = typeof name === 'string' ? name : name.textContent
    if (text !== '' && !byName.has(text)) byName.set(text, name)
  }
  return [...byName.values()]
}

/** Macros that only point into their own page: nothing is missing without them. */
const OF_THE_PAGE = new Set(['anchor', 'toc'])

const macroName = (name: string | null) => (name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/[\ud800-\udbff]$/, '') || 'unknown'

function storageMacro(macro: HtmlElement, names: ReadonlyArray<HtmlElement | string>, leftOut: string[]): void {
  const name = macroName(macro.getAttribute('ac:name'))
  const parameters = parametersOf(macro)
  const setting = (key: string) => parameters.get(key)?.textContent.trim() ?? ''
  const body = childElement(macro, 'ac:rich-text-body', 'ac:plain-text-body')
  if (name === 'status') return replace(macro, element(macro, 'span', [setting('title')]))
  if (body?.localName === 'ac:rich-text-body') return replace(macro, element(macro, 'div', [...titleLine(macro, setting('title')), ...childrenOf(body)]))
  if (body) {
    const code = element(macro, 'code', [body.textContent])
    if (setting('language')) code.setAttribute('class', `language-${setting('language')}`)
    return replace(macro, element(macro, 'div', [...titleLine(macro, setting('title')), element(macro, 'pre', [code])]))
  }
  if (OF_THE_PAGE.has(name)) return remove(macro)
  leftOut.push(name)
  const named = names.flatMap((n, i) => [i === 0 ? ' (' : ', ', n])
  replace(macro, element(macro, 'span', [' ', element(macro, MACRO_ELEMENT, [name]), ...named, named.length > 0 ? ') ' : ' ']))
}

/** Elements of the storage format that say something about the page, or repeat it, and are not its text. */
const NOT_TEXT = new Set(['ac:placeholder', 'ac:adf-attribute', 'ac:adf-mark', 'ac:task-id', 'ac:task-uuid'])
const isRepeated = (el: HtmlElement) => el.localName === 'ac:adf-fallback' && !!el.parentNode && elementsOf(el.parentNode).some((e) => e.localName === 'ac:adf-content')

const STORAGE_BLOCKS = new Set(['ac:layout', 'ac:layout-section', 'ac:layout-cell', 'ac:adf-content', 'ac:adf-extension'])

function storageElement(el: HtmlElement): void {
  const name = el.localName
  if (name === 'ac:link') {
    const body = childElement(el, 'ac:link-body', 'ac:plain-text-link-body')
    const resource = resourceIn(el)
    const href = resource?.getAttribute('data-href')
    const link = element(el, href ? 'a' : 'span', body && (hasWords(body.textContent) || !resource) ? childrenOf(body) : [resource ? resourceName(resource) : ''])
    if (href) link.setAttribute('href', href)
    replace(el, link)
  } else if (name === 'ac:image') {
    const caption = childElement(el, 'ac:caption')
    const picture = element(el, 'img')
    picture.setAttribute('alt', el.getAttribute('ac:alt') ?? '')
    replace(el, element(el, 'span', [picture, ...(caption ? [element(el, 'div', childrenOf(caption))] : [])]))
  } else if (name === 'ac:emoticon') replace(el, element(el, 'span', [el.getAttribute('ac:emoji-fallback') || `(${el.getAttribute('ac:name') ?? ''})`]))
  else if (name === 'time' && !hasWords(el.textContent)) replace(el, element(el, 'span', [el.getAttribute('datetime') ?? '']))
  else if (name === 'ac:task') {
    const done = childElement(el, 'ac:task-status')?.textContent.trim() === 'complete'
    const item = element(el, 'li', childrenOf(childElement(el, 'ac:task-body') ?? el))
    if (done) item.setAttribute('class', 'checked')
    replace(el, item)
  } else if (name === 'ac:task-list') {
    const list = element(el, 'ul', childrenOf(el).filter((c) => !isText(c)))
    list.setAttribute('class', TASK_LIST)
    replace(el, list)
  } else if (STORAGE_BLOCKS.has(name)) replace(el, element(el, 'div', childrenOf(el)))
}

/** The class of a list of tasks in an exported page; an item that is done has the class `checked`. */
export const TASK_LIST = 'inline-task-list'

/** The parts of an exported page that a macro without words left behind: a drawing, a list a script would load. */
function exportedMacros(root: HtmlElement, leftOut: string[]): void {
  for (const el of elementsOf(root).reverse()) {
    const attribute = el.getAttribute('data-macro-name')
    if (attribute === null) continue
    const inside = elementsOf(el)
    if (hasWords(el.textContent) || inside.some((e) => e.localName === MACRO_ELEMENT || hasWords(e.getAttribute('alt') ?? ''))) continue
    // an empty panel holds nothing; one with a picture shows something that has no words
    if (el.getAttribute('data-hasbody') === 'true' && !inside.some((e) => ['img', 'svg', 'canvas', 'iframe'].includes(e.localName))) continue
    const name = macroName(attribute)
    if (OF_THE_PAGE.has(name)) continue
    leftOut.push(name)
    const note = element(el, MACRO_ELEMENT, [name])
    replace(el, el.localName === 'span' ? element(el, 'span', [' ', note, ' ']) : element(el, 'div', [note]))
  }
}

/** Rewrites what only Confluence writes, and gives the names of the macros that are not in the page, in its order. */
export function readConfluence(root: HtmlElement): string[] {
  const leftOut: string[] = []
  const elements = elementsOf(root)
  if (elements.some((el) => el.localName.startsWith('ac:'))) {
    for (const el of elements) if (NOT_TEXT.has(el.localName) || isRepeated(el)) remove(el)
    const macros = new Map(elements.filter((el) => MACROS.has(el.localName)).map((el) => [el, namesIn(el)]))
    // from the inside out: what a macro holds is HTML by the time it is read
    for (const el of elementsOf(root).reverse()) {
      const names = macros.get(el)
      if (names) storageMacro(el, names, leftOut)
      else storageElement(el)
    }
  }
  exportedMacros(root, leftOut)
  return leftOut.reverse()
}
