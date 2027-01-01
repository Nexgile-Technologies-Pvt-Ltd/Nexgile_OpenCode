/**
 * Every list of Studio that comes in pages (#2215), read from its first page to its last: each row is there once and in the same order, also when many have
 * come in the same moment, and the last page has something on it. The requests are those of the isolation suite, and each row that they have made stands there
 * many times. Run by `bun run test:platform studio/programs` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { STUDIO_ROUTE_IDS } from '../../../flags/registry.ts'
import { type FilledLists, fieldsOf, fillLists, routeOf, rowsOf, wayOf } from './filled-lists.ts'

setDefaultTimeout(600_000)

const LISTS = STUDIO_ROUTE_IDS.filter((id) => routeOf(id).method === 'GET' && wayOf(id) !== undefined && !id.startsWith('studio.companyMap.'))
/** What is in these comes from a Runtime, from Nexgile or from many saves: the file beside each has that, and turns their pages. */
const ELSEWHERE: Record<string, string> = {
  'studio.given.list': 'given/__tests__/given-limits.integration.ts', 'studio.versions.sittings': 'projects/__tests__/studio-sittings.integration.ts', 'studio.hosted.copiesHistory': 'hosted/real/copies/__tests__/copies.integration.ts',
  'studio.tries.look': 'tries/__tests__/tries.integration.ts', 'studio.map.history': 'ontology/__tests__/studio-map.integration.ts', 'studio.releases.list': 'releases/__tests__/review.integration.ts', 'studio.tries.chats': 'tries/__tests__/try-chats.integration.ts',
}

let lists: FilledLists
beforeAll(async () => {
  lists = await fillLists('every-list', LISTS)
})
afterAll(() => lists?.s.close())

test('the lists that need more than the requests of the isolation suite are turned in the files that are named here', async () => {
  for (const [id, file] of Object.entries(ELSEWHERE)) {
    expect(LISTS).toContain(id)
    expect(await Bun.file(new URL(`../../${file}`, import.meta.url)).text()).toMatch(/before=|after=/)
  }
})

describe('each row is there once, and the last page has something on it', () => {
  test.each(LISTS.filter((id) => !(id in ELSEWHERE)))('%s', async (id) => {
    const read: string[][] = []
    const hasLimit = 'limit' in fieldsOf(routeOf(id).query)
    for (const limit of hasLimit ? [null, 7] : [null]) {
      const pages = await lists.pagesOf(id, limit)
      const all = pages.flatMap((page) => rowsOf(id, page).map((row) => JSON.stringify(row)))
      expect(all.length - new Set(all).size).toBe(0)
      expect(pages.length === 1 || rowsOf(id, pages.at(-1)!).length > 0).toBe(true)
      if (read.length > 0) expect(all).toEqual(read[0]!)
      for (const page of pages) if ('total' in page) expect(page.total).toBe(all.length)
      read.push(all)
      if (limit !== null || !hasLimit) expect(pages.length).toBeGreaterThan(1)
    }
  })
})
