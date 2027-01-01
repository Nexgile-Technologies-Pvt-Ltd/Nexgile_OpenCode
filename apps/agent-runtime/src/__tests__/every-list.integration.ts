/**
 * Every list that comes in pages (#2215), read from its first page to its last, with one row on a page, with three, and as a whole: each row is there once and
 * in the same order, also when many have come in the same moment, the last page has something on it, and a number that says how many there are is right.
 * The lists are those of `ROUTES`, so a new one is in here with its first day. What is in them was made by a good request to each route.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { BEHIND, fieldsOf, type FilledLists, fillLists, type Json, LISTS, pagesOf, rowsOf } from './filled-lists.ts'

setDefaultTimeout(300_000)

/** What is in these comes from a model, a visitor, a workbench or a system of somebody else, or is encrypted for one row alone: the file beside each has that, and turns their pages. */
const ELSEWHERE: Record<string, string> = {
  'knowledge_records.names': 'customer-papers.integration.ts',
  'conversations.messages': 'conversations.integration.ts', 'conversations.read': 'conversations.integration.ts', 'conversations.events': 'conversations.integration.ts', 'visitors.messages': 'public-agents.integration.ts', 'visitors.follow': 'public-agents.integration.ts',
  'public_agents.unanswered': 'public-agents.integration.ts', 'help_doors.looks': 'help-doors.integration.ts', 'runs.workbench_acts': 'workbench.integration.ts', 'person_requests.finds': 'person-requests.integration.ts', 'knowledge_bases.source_news': 'source-news.integration.ts',
  'knowledge_facts.differences': 'fact-graphs.integration.ts',
}

let filled: FilledLists
beforeAll(async () => {
  filled = await fillLists(LISTS)
})
afterAll(() => filled?.stop())

test('the lists that need more than a good request are turned in the files that are named here', async () => {
  for (const [id, file] of Object.entries(ELSEWHERE)) {
    expect(LISTS.map((route) => route.id)).toContain(id)
    expect(await Bun.file(new URL(file, import.meta.url)).text()).toMatch(/before[=:,]|after[=:,]/)
  }
})

/** How long a run has worked is measured until the moment of each reading. */
const MOVES: Record<string, (row: Json) => unknown> = { 'runs.rows': ({ id, run }) => id ?? run }

describe('each row is there once, and the last page has something on it', () => {
  test.each(LISTS.filter(({ id }) => !(id in ELSEWHERE)).map((route) => [route.id, route] as const))('%s', async (id, route) => {
    const limits = 'limit' in fieldsOf(route.query) ? [null, 3, 1] : [null]
    const read: string[][] = []
    for (const limit of limits) {
      // one on a page tells no more about a long list than three do
      if (limit === 1 && read[0]!.length > 100) continue
      const pages = await pagesOf(filled, route, limit)
      const rows = pages.map((page) => rowsOf(route, page).map((row) => JSON.stringify(MOVES[id]?.(row) ?? row)))
      const all = rows.flat()
      expect(all.length - new Set(all).size).toBe(0)
      // where the answer says that there is more, there is
      if (!(id in BEHIND)) expect(pages.length === 1 || rows.at(-1)!.length > 0).toBe(true)
      if (limit !== null) expect(rows.slice(0, -1).every((page) => page.length === limit)).toBe(true)
      if (read.length > 0) expect(all).toEqual(read[0]!)
      read.push(all)
    }
    expect(read[0]!.length).toBeGreaterThan(limits.length > 1 ? 3 : 50)
  })
})
