/**
 * The links in the body of a Confluence page (SRC-4), which becomes a file in confluence-storage.ts.
 *
 * The storage format names another page by its space and title (`<ri:page ri:space-key="HB" ri:content-title="Rates"/>`),
 * which no reader of the file could open. Its address goes into the tag as `data-href`, where it is known.
 */
import { escaped } from './confluence-storage.ts'
import { mapCdata } from '@nexgile/file-readers/confluence'
import { elementsOf, parseHtml } from '@nexgile/file-readers/html-dom'

const PAGE_TAG = /<ri:page(?=[\s/>])(?:[^<>"']|"[^"]*"|'[^']*')*>/gi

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
