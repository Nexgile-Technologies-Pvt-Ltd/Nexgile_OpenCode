/**
 * AGT-8 without a database (web-reads.ts): what an answer keeps of the web as stored and read back, each page once by
 * its citation key, a read page's title over a search result's, the limits of the column, and the links' hashes.
 */
import { describe, expect, test } from 'bun:test'
import { WEB_LINKS_KEPT, WEB_PAGES_KEPT, webLinkHash, webPagesByKey, webReadsOf, withWebFound, type WebReads } from '../web-reads.ts'

const empty: WebReads = { searches: 0, reads: 0, pages: [], links: [] }

describe("an answer's web reads", () => {
  test('read back with anything malformed dropped; nothing stored is nothing found', () => {
    expect(webReadsOf(null)).toEqual(empty)
    expect(webReadsOf('x')).toEqual(empty)
    expect(webReadsOf({ searches: -1, reads: 2.5, pages: 'no', links: {} })).toEqual(empty)
    expect(
      webReadsOf({
        searches: 3,
        reads: 1,
        pages: [{ url: 'https://a.test/', title: 'A' }, { url: 1, title: 'B' }, null, { url: 'https://c.test/' }],
        links: ['0123456789ab', 'not-a-hash', 7, 'ABCDEF012345'],
      }),
    ).toEqual({ searches: 3, reads: 1, pages: [{ url: 'https://a.test/', title: 'A' }], links: ['0123456789ab'] })
  })

  test('each page once by its citation key (a trailing slash or a fragment is the same page); a read page takes the place of a search result', () => {
    const searched = withWebFound(empty, [
      { url: 'https://gdpr-info.eu/art-5-gdpr/', title: 'Art. 5 GDPR – result' },
      { url: 'https://gdpr-info.eu/art-5-gdpr', title: 'the same, again' },
      { url: 'https://gdpr-info.eu/art-5-gdpr/#par1', title: 'the same, with a fragment' },
      { url: 'javascript:alert(1)', title: 'never' },
    ], [])
    expect(searched.pages).toEqual([{ url: 'https://gdpr-info.eu/art-5-gdpr/', title: 'Art. 5 GDPR – result' }])
    // another search keeps the first title
    expect(withWebFound(searched, [{ url: 'https://gdpr-info.eu/art-5-gdpr', title: 'Other' }], []).pages[0]!.title).toBe('Art. 5 GDPR – result')
    // a read page says what the page is
    const read = withWebFound(searched, [{ url: 'https://gdpr-info.eu/art-5-gdpr', title: 'Art. 5 GDPR' }], ['0123456789ab'], true)
    expect(read.pages).toEqual([{ url: 'https://gdpr-info.eu/art-5-gdpr', title: 'Art. 5 GDPR' }])
    expect(webPagesByKey(read).get('https://gdpr-info.eu/art-5-gdpr')).toEqual({ url: 'https://gdpr-info.eu/art-5-gdpr', title: 'Art. 5 GDPR' })
    expect(read.links).toEqual(['0123456789ab'])
    // the counts are the tools', not this function's
    expect([read.searches, read.reads]).toEqual([0, 0])
  })

  test('at most WEB_PAGES_KEPT pages and WEB_LINKS_KEPT links, each link once; a known page is still replaced by a read at the limit', () => {
    const many = Array.from({ length: WEB_PAGES_KEPT + 5 }, (_, i) => ({ url: `https://example.test/${i}`, title: `P${i}` }))
    const full = withWebFound(empty, many, [])
    expect(full.pages).toHaveLength(WEB_PAGES_KEPT)
    expect(withWebFound(full, [{ url: 'https://example.test/0', title: 'Read' }], [], true).pages[0]!.title).toBe('Read')
    const hashes = Array.from({ length: WEB_LINKS_KEPT + 10 }, (_, i) => webLinkHash(`https://example.test/l${i}`))
    const linked = withWebFound(empty, [], [...hashes, hashes[0]!])
    expect(linked.links).toHaveLength(WEB_LINKS_KEPT)
    expect(new Set(linked.links).size).toBe(WEB_LINKS_KEPT)
  })

  test('a link is kept as 12 hexadecimal characters of its key, the same on every call', () => {
    expect(webLinkHash('https://gdpr-info.eu/art-6-gdpr')).toMatch(/^[0-9a-f]{12}$/)
    expect(webLinkHash('https://gdpr-info.eu/art-6-gdpr')).toBe(webLinkHash('https://gdpr-info.eu/art-6-gdpr'))
    expect(webLinkHash('https://gdpr-info.eu/art-6-gdpr')).not.toBe(webLinkHash('https://gdpr-info.eu/art-7-gdpr'))
  })
})
