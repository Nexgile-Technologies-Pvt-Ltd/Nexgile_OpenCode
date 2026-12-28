/**
 * A page of Confluence as a file (SRC-4): its title and its body in storage format, in one HTML page that `confluence.ts`
 * of `@nexgile/file-readers` reads. The same page gives the same bytes, so that a page whose content did not change makes no version. It is apart from
 * confluence-pages.ts because the relay (apps/relay, SRC-10) writes such files too, and reads no HTML.
 */

/** What says that a page is in storage format, also when nothing in its body does. */
const NAMESPACES = 'xmlns:ac="http://www.atlassian.com/schema/confluence/4/ac/" xmlns:ri="http://www.atlassian.com/schema/confluence/4/ri/"'

export const escaped = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

export const storageDocument = (title: string, storage: string): string =>
  `<!doctype html>\n<html ${NAMESPACES}>\n<head><meta charset="utf-8"><title>${escaped(title)}</title></head>\n<body>\n<h1>${escaped(title)}</h1>\n${storage}\n</body>\n</html>\n`
