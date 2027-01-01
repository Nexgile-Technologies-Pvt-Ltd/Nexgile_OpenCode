/** Every filter of every list shows what it says, alone and with each other one (#2215). What is asked and what has to come stands in `every-filter.ts`. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ROUTES } from '../routes/index.ts'
import { ASKED, filtersOf, isInParts, VARIED, wrongOf } from './every-filter.ts'
import { type FilledLists, fillLists, type Json, LISTS, pagesOf, rowsOf } from './filled-lists.ts'

setDefaultTimeout(120_000)

/** Lists with filters that no row can answer for. */
const ELSEWHERE: Readonly<Record<string, string>> = {
  'runs.list': '500 random questions: `runs-agree.integration.ts` and `found-runs.ts`',
  'runs.rows': 'the same',
  'runs.workbench_acts': 'one step of one run: `run-workbenches.integration.ts`',
  'person_requests.finds': 'its rows are encrypted one by one: `person-requests.integration.ts`',
  'knowledge_bases.compare': 'two versions, and no filter',
  'knowledge_records.names': 'needs a source with records: `knowledge-records.integration.ts`',
  'knowledge_facts.whole_things': 'a place in the picture: `knowledge-facts.integration.ts`',
  'conversations.events': 'a stream or a list of the same',
  'events.follow': 'a stream: `follow.integration.ts`',
  'visitors.messages': 'the site on which the window stands',
  'visitors.follow': 'the same',
}
const routes = ROUTES.filter(({ id }) => id in ASKED)

let filled: FilledLists
beforeAll(async () => { filled = await fillLists([...new Set([...routes, ...ROUTES.filter(({ id }) => id === 'changes.overview')])], VARIED) }, 300_000)
afterAll(() => filled.stop())

test('each list with a filter is looked at here or elsewhere, and so is each of its filters', () => {
  expect(LISTS.filter((route) => filtersOf(route).length > 0 && !(route.id in ASKED) && !(route.id in ELSEWHERE)).map(({ id }) => id)).toEqual([])
  expect(Object.keys(ELSEWHERE).filter((id) => id in ASKED || !LISTS.some((route) => route.id === id))).toEqual([])
  expect(Object.keys(ASKED).filter((id) => !ROUTES.some((route) => route.id === id))).toEqual([])
  const left = routes.flatMap((route) => {
    const { fits, finds, whole, not = {} } = ASKED[route.id]!
    const known = new Set([...Object.keys(fits), ...Object.keys(not), ...(finds ? ['search'] : []), ...(isInParts(whole) ? [whole.each] : [])])
    const there = filtersOf(route)
    return [...there.filter((name) => !known.has(name)).map((name) => `${route.id} has a new filter ${name}`), ...[...known].filter((name) => !there.includes(name as string)).map((name) => `${route.id} has no filter ${name}`)]
  })
  expect(left).toEqual([])
})

describe('what comes is what fits', () => {
  for (const route of routes) {
    test(route.id, async () => {
      const { wrong, asked } = await wrongOf(filled, route)
      expect(wrong).toEqual([])
      expect(asked).toBeGreaterThan(1)
    })
  }
})

test('the numbers above the changes of settings are those of the lists with the same filters', async () => {
  const [changes, notDone, overview] = ['settings.changes', 'changes.not_done', 'changes.overview'].map((id) => ROUTES.find((route) => route.id === id)!)
  const ask = async (route: (typeof ROUTES)[number], query: string): Promise<Json[]> => {
    const was = filled.at.get(route.id)!
    filled.at.set(route.id, { ...was, path: `${was.path.split('?')[0]}?${query}` })
    try { return await pagesOf(filled, route, null) } finally { filled.at.set(route.id, was) }
  }
  for (const query of ['days=365', 'days=30', 'days=365&search=a', 'days=365&search=Not+now', 'days=365&result=back', 'days=365&result=refused', 'days=365&result=new&search=mia']) {
    const [done, not] = [(await ask(changes!, query)).flatMap((page) => rowsOf(changes!, page)), (await ask(notDone!, query)).flatMap((page) => rowsOf(notDone!, page))]
    const [all] = await ask(overview!, query)
    expect({ query, all: all!.sums.all, refused: all!.sums.refused, outdated: all!.sums.outdated }).toEqual({ query, all: done.length + not.length, refused: not.filter(({ result }) => result === 'refused').length, outdated: not.filter(({ result }) => result === 'outdated').length })
    const sumOf = (rows: Json[], field: string): number => rows.reduce((sum, one) => sum + one[field], 0)
    expect({ query, times: sumOf(all!.times, 'all'), results: sumOf(all!.results, 'count') }).toEqual({ query, times: done.length + not.length, results: done.length + not.length })
  }
})
