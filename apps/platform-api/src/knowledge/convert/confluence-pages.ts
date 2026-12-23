/**
 * A Confluence page of the REST API as a file (SRC-4): its title and its body in storage format, in one HTML page that
 * `confluence.ts` reads. The same page gives the same bytes, so that a page whose content did not change makes no version.
 *
 * The storage format names another page by its space and title (`<ri:page ri:space-key="HB" ri:content-title="Rates"/>`),
 * which no reader of the file could open. Its address goes into the tag as `data-href`, where it is known.
 */
import { mapCdata } from './confluence.ts'
import { elementsOf, parseHtml } from './html-dom.ts'

/** What says that a page is in storage format, also when nothing in its body does. */
const NAMESPACES = 'xmlns:ac="http://www.atlassian.com/schema/confluence/4/ac/" xmlns:ri="http://www.atlassian.com/schema/confluence/4/ri/"'
const PAGE_TAG = /<ri:page(?=[\s/>])(?:[^<>"']|"[^"]*"|'[^']*')*>/gi

const escaped = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

export interface LinkedPage {
  /** The key of its space; null: the space of the page itself. */
  space: string | null
  title: string
}

/** The pages that a page's links and macros name, each once. */
export function linkedPages(storage: string): LinkedPage[] {
  const tags: string[] = []
  mapCdata(storage, (part) => part.replace(PAGE_TAG, (tag) => (tags.push(tag), tag)), (part) => part)
  return [...new Map([...new Set(tags)].map(linkOf).flatMap((link) => (link ? [[JSON.stringify(link), link] as const] : []))).values()]
}

function linkOf(tag: string): LinkedPage | null {
  const [page] = elementsOf(parseHtml(tag))
  const title = page?.getAttribute('ri:content-title')
  return title ? { space: page!.getAttribute('ri:space-key') || null, title } : null
}

/** The storage format with the address of each linked page that has one. */
export function withPageAddresses(storage: string, addressOf: (link: LinkedPage) => string | null): string {
  const withAddress = (tag: string) => {
    const link = linkOf(tag)
    const address = link && addressOf(link)
    return address ? `<ri:page data-href="${escaped(address)}"${tag.slice('<ri:page'.length)}` : tag
  }
  return mapCdata(storage, (part) => part.replace(PAGE_TAG, withAddress), (part) => `<![CDATA[${part}]]>`)
}

export const storageDocument = (title: string, storage: string): string =>
  `<!doctype html>\n<html ${NAMESPACES}>\n<head><meta charset="utf-8"><title>${escaped(title)}</title></head>\n<body>\n<h1>${escaped(title)}</h1>\n${storage}\n</body>\n</html>\n`
