/** SRC-4.2 (#902): what a person pastes to name a page of Confluence, without a request: the forms of an address and the short links. */
import { describe, expect, test } from 'bun:test'
import { confluencePicker, idOfShortLink, pageRefOf } from '../connectors/confluence-picker.ts'

/** The other way round, as Confluence writes a short link: the number's bytes, lowest first, in base64 for addresses, without the zeros at the end. */
function shortLink(id: bigint): string {
  const bytes = Buffer.alloc(8)
  bytes.writeBigUInt64LE(id)
  return bytes.toString('base64').replace(/A*=*$/, '').replaceAll('/', '-').replaceAll('+', '_')
}

describe('a short link', () => {
  test('is the page\'s number', () => {
    // each number whose writing has a letter of its own: `-` and `_` in place of `/` and `+`, one byte, and the largest
    for (const id of [1n, 62n, 63n, 255n, 65_535n, 98_304n, 1_048_575n, 123_456_789n, 4_294_967_295n, 98_765_432_109_876n, 9_007_199_254_740_993n, 9_223_372_036_854_775_807n]) expect([id, idOfShortLink(shortLink(id))]).toEqual([id, String(id)])
  })
  test('that is none answers null', () => {
    for (const code of ['', 'A', 'AAAA', '%%%', 'abc def', 'a'.repeat(40), 'é']) expect([code, idOfShortLink(code)]).toEqual([code, null])
  })
})

describe('what names a page', () => {
  const cloud = 'https://fabrikam.atlassian.net/wiki'
  const own = 'https://confluence.fabrikam.test:8443/docs'
  test('each form of an address, on both products', () => {
    for (const base of [cloud, own]) {
      for (const [text, ref] of [
        ['/spaces/ENG/pages/123/Travel+rates', { by: 'id', id: '123' }],
        ['/spaces/ENG/pages/123', { by: 'id', id: '123' }],
        ['/spaces/ENG/pages/123/456', { by: 'id', id: '123' }],
        ['/spaces/ENG/pages/edit-v2/123?draft=1#h', { by: 'id', id: '123' }],
        ['/spaces/~71202/pages/123/Mine', { by: 'id', id: '123' }],
        ['/pages/viewpage.action?pageId=123&focusedCommentId=9', { by: 'id', id: '123' }],
        ['/pages/viewpage.action?spaceKey=ENG&pageId=123', { by: 'id', id: '123' }],
        [`/x/${shortLink(123n)}`, { by: 'id', id: '123' }],
        ['/display/ENG/Travel+rates+%2B+%E2%82%AC', { by: 'title', space: 'ENG', title: 'Travel rates + €' }],
      ] as const) {
        expect([text, pageRefOf(base + text, base)]).toEqual([text, ref] as never)
        // with the host written large
        expect(pageRefOf(`${base.replace('https://', 'HTTPS://').replace('fabrikam', 'Fabrikam')}${text}`, base)).toEqual(ref as never)
      }
    }
  })
  test('an address of another site, or of something that is no page', () => {
    for (const text of ['https://fabrikam.atlassian.net.example.test/wiki/spaces/ENG/pages/123', 'https://user@elsewhere.example.test/wiki/spaces/ENG/pages/123', 'https://fabrikam.atlassian.net/jira/browse/ENG-1', `${cloud}/spaces/ENG`, `${cloud}/display/ENG`, `${cloud}/display/ENG/%E0%A4%A`, `${cloud}/x/%%`, 'https://']) {
      expect([text, pageRefOf(text, cloud)]).toEqual([text, { by: 'elsewhere' }])
    }
  })
  test('words are no address, also when they hold a number or a slash', () => {
    for (const text of ['Travel rates', '2026', 'and/or', 'www.example.test', '規則 🚀']) expect([text, pageRefOf(text, cloud)]).toEqual([text, null])
  })
})

describe('a list read in parts', () => {
  test('that leads to itself ends', async () => {
    let calls = 0
    const picker = confluencePicker('confluence_cloud', {
      config: { address: 'https://fabrikam.atlassian.net/wiki', credential: 'token', places: [] },
      get: async () => {
        if (++calls > 20) throw new Error('asked for the same part again and again')
        return { results: [{ id: String(calls), key: `K${calls}`, name: 'A space', type: 'global', status: 'current' }], _links: { next: '/wiki/api/v2/spaces?limit=250&cursor=again' } }
      },
      until: Date.now() + 60_000,
    })
    expect(await picker.places({ kind: 'space' })).toMatchObject({ places: [{ id: 'K1' }, { id: 'K2' }], nextCursor: null })
    expect(calls).toBe(2)
  })
})
