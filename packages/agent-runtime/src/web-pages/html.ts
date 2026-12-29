/**
 * From a page of the web to what a person reads there: its title, its date and its text, without the menu, the foot of the page and the
 * notice about cookies. What a browser does not show is left out, as in every document (`../documents/html.ts`).
 */
import { Blocks, type Converted } from '@nexgile/agent-spec/documents'
import { Parser } from 'htmlparser2'
import { addHtml, type OfPage } from '../documents/index.ts'

export interface PageLink {
  /** The whole address, without what stands behind "#". */
  address: string
  words: string
}
export interface WebPage {
  title: string | null
  /** The last change that the page names, or else the day on which it was published. As ISO 8601. */
  changedAt: string | null
  /** As the page says it: `de`, `en-GB`. */
  language: string | null
  text: Converted
  /** Each address once, in the order of the page. */
  links: PageLink[]
  /** The page has nearly no text of its own: its programs write it when a browser opens it. */
  needsBrowser: boolean
}

const MOST_LINKS = 2_000
/** A part of the page with less text than this is not the page itself. */
const LEAST_MAIN = 80
/** With less than this, the menu and the notices are all that there is. */
const LEAST = 20
/** A page with programs and less text than this shows more in a browser. */
const LITTLE = 200

type Attributes = Readonly<Record<string, string>>
type Within = Parameters<NonNullable<OfPage['isOut']>>[2]

const OUT = new Set(['nav', 'footer', 'button', 'dialog'])
const OUT_ROLES = new Set(['navigation', 'contentinfo', 'dialog', 'alertdialog', 'search', 'menu', 'menubar', 'toolbar'])
/** Beside the page itself. In an article, a head holds the title and an aside a note that belongs to the text: a page of news has twenty of them. */
const isBesideHere = (name: string, { article, section }: Within): boolean => (name === 'header' && !article && !section) || (name === 'aside' && !article)
const BESIDE_ROLES = new Set(['banner', 'complementary'])
/** Notices that lie over a page have no element of their own, and nearly all of them say so in a name. */
const NOTICE = /(?:^|[\s_-])(?:cookie|cookies|consent|gdpr|onetrust|cookiebot|usercentrics)(?:$|[\s_-])|cookie[-_]?(?:banner|notice|bar|consent|wall|layer|hint|popup|modal|overlay)/i

const isOut = (name: string, { role = '', id = '', class: classes = '' }: Attributes): boolean => OUT.has(name) || OUT_ROLES.has(role) || (name !== 'body' && name !== 'html' && NOTICE.test(`${id} ${classes}`))
const isBeside = (name: string, attributes: Attributes, within: Within): boolean => isOut(name, attributes) || isBesideHere(name, within) || BESIDE_ROLES.has(attributes.role ?? '')
const isMain = (name: string, { role }: Attributes): boolean => name === 'main' || role === 'main'
const isArticle = (name: string): boolean => name === 'article'

function textOf(html: string, part: OfPage): Converted {
  const blocks = new Blocks()
  addHtml(html, blocks, part)
  return blocks.result()
}
const lengthOf = (read: Converted): number => (read.kind === 'text' ? read.blocks.reduce((sum, { text }) => sum + text.length, 0) : 0)

/** `address`: where the page was read, for the links in it. */
export function readWebPage(html: string, address: string): WebPage {
  const about = aboutOf(html, address)
  // the first one that holds enough text. The last one is the whole page: a page that is only a menu is one
  const ways: OfPage[] = [...(about.mains > 0 ? [{ isIn: outermost(isMain), isOut }] : []), ...(about.articles === 1 ? [{ isIn: outermost(isArticle), isOut }] : []), { isOut: isBeside }, { isOut }, {}]
  let text: Converted = textOf(html, ways[0]!)
  for (const way of ways.slice(1)) {
    if (lengthOf(text) >= (way === ways.at(-1) ? LEAST : LEAST_MAIN)) break
    const next = textOf(html, way)
    if (lengthOf(next) > lengthOf(text)) text = next
  }
  const { title, heading, changed, published, language, links, hasPrograms } = about
  return { title: title ?? heading, changedAt: changed ?? published, language, text, links, needsBrowser: hasPrograms && lengthOf(text) < LITTLE }
}

/** One element in another of the same kind counts once. The state is that of one pass over the page. */
function outermost(is: (name: string, attributes: Attributes) => boolean): NonNullable<OfPage['isIn']> {
  let found = false
  return (name, attributes) => {
    if (found || !is(name, attributes)) return false
    found = true
    return true
  }
}

const CHANGED = new Set(['article:modified_time', 'og:updated_time', 'last-modified', 'dcterms.modified', 'dc.date.modified', 'datemodified', 'date.modified'])
const PUBLISHED = new Set(['article:published_time', 'date', 'dcterms.date', 'dcterms.created', 'dc.date', 'datepublished', 'pubdate', 'publishdate'])

/** A date that a page writes, or null. A page can write anything there. */
export function dateOf(written: string | undefined): string | null {
  const text = written?.trim() ?? ''
  if (!/\d{4}/.test(text) || text.length > 60) return null
  // without a zone, the clock of this machine would say which day it was
  const at = Date.parse(/^\d{4}-\d\d-\d\d$|(?:Z|GMT|UTC?|[+-]\d\d:?\d\d|\([A-Z]+\))\s*$/i.test(text) ? text : /^\d{4}-\d\d-\d\dT[\d:.]+$/.test(text) ? `${text}Z` : `${text} UTC`)
  return Number.isNaN(at) || at < 0 || at > 4_102_444_800_000 ? null : new Date(at).toISOString()
}

const said = (text: string): string | null => {
  const words = text.replace(/\s+/g, ' ').trim()
  return words === '' ? null : words.slice(0, 500).toWellFormed()
}

function aboutOf(html: string, address: string): Pick<WebPage, 'language' | 'links'> & { title: string | null; heading: string | null; changed: string | null; published: string | null; mains: number; articles: number; hasPrograms: boolean } {
  let [title, heading, ofSite, changed, published, language]: Array<string | null> = [null, null, null, null, null, null]
  let [mains, articles] = [0, 0]
  let hasPrograms = false
  let base = address
  const links = new Map<string, PageLink>()
  /** What is being read: the title, the first heading, a link, or the data of a page for search engines. */
  let reading: { of: 'title' | 'h1' | 'script'; text: string } | null = null
  let link: { address: string; text: string } | null = null
  const parser = new Parser({
    onopentag(name, attributes) {
      if (name === 'html') language = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(attributes.lang ?? '') ? attributes.lang! : null
      if (name === 'base' && attributes.href && base === address) base = URL.parse(attributes.href, address)?.href ?? address
      if (isMain(name, attributes)) mains++
      if (isArticle(name)) articles++
      if (name === 'meta') {
        const key = (attributes.property ?? attributes.name ?? attributes.itemprop ?? '').toLowerCase()
        if (key === 'og:title') ofSite ??= said(attributes.content ?? '')
        if (CHANGED.has(key)) changed ??= dateOf(attributes.content)
        if (PUBLISHED.has(key)) published ??= dateOf(attributes.content)
      }
      if (name === 'time' || attributes.itemprop) {
        const written = attributes.datetime ?? attributes.content
        if (attributes.itemprop === 'dateModified') changed ??= dateOf(written)
        else if (attributes.itemprop === 'datePublished') published ??= dateOf(written)
      }
      if (name === 'script') {
        if (attributes.type === 'application/ld+json') reading = { of: 'script', text: '' }
        else if (attributes.type === undefined || /javascript|module/i.test(attributes.type)) hasPrograms = true
      }
      if (name === 'title' && title === null) reading = { of: 'title', text: '' }
      if (name === 'h1' && heading === null) reading = { of: 'h1', text: '' }
      if (name === 'a' && attributes.href) link = { address: attributes.href, text: '' }
    },
    ontext(text) {
      if (reading) reading.text += text
      if (link) link.text += text
    },
    onclosetag(name) {
      if (reading?.of === name) {
        if (name === 'title') title ??= said(reading.text)
        else if (name === 'h1') heading ??= said(reading.text)
        else for (const [key, written] of datesInData(reading.text)) key === 'dateModified' ? (changed ??= dateOf(written)) : (published ??= dateOf(written))
        reading = null
      }
      if (name === 'a' && link) {
        const at = URL.parse(link.address, base)
        if (at && (at.protocol === 'https:' || at.protocol === 'http:')) {
          at.hash = ''
          if (!links.has(at.href) && links.size < MOST_LINKS) links.set(at.href, { address: at.href, words: said(link.text) ?? '' })
        }
        link = null
      }
    },
  })
  parser.write(html)
  parser.end()
  return { title: title ?? ofSite, heading, changed, published, language, links: [...links.values()], mains, articles, hasPrograms }
}

/** `dateModified` and `datePublished` of schema.org. The data is not read as a whole: whoever wrote it can have put anything there, and only a date is taken. */
const datesInData = (text: string): Array<[string, string]> => [...text.matchAll(/"(dateModified|datePublished)"\s*:\s*"([^"\\]{4,60})"/g)].map(([, key, value]) => [key!, value!])
