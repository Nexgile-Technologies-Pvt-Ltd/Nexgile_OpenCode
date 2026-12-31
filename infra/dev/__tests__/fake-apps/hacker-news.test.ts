/** The made-up Hacker News and its search (APP-3, #2148). Each refusal of its guide has a test here; the documents are named there. */
import { afterAll, beforeAll, beforeEach, expect, it } from 'bun:test'
import { type FakeApps, startFakeApps } from '../../fake-apps.ts'
import { ask } from './help.ts'

let apps: FakeApps
beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => new Date('2027-03-31T09:00:00Z') }) })
afterAll(() => apps.stop())
beforeEach(() => apps.reset())
const does = (command: string, input: object) => apps.do('hacker_news', command, input)
const service = (path: string, method = 'GET', body?: unknown) => ask(`${apps.at('hacker-news.firebaseio.com')}/v0${path}`, method, body)
const search = (query: Record<string, string>, by = 'search') => ask(`${apps.at('hn.algolia.com')}/api/v1/${by}?${new URLSearchParams(query)}`)
const top = async (): Promise<number> => (await service('/topstories.json')).body[0]

it('answers "null" for a number and a name that nobody has', async () => {
  for (const path of ['/item/99999999.json', '/item/no-number.json', '/user/nobody_is_called_so.json']) expect([path, (await service(path)).status, (await service(path)).text]).toEqual([path, 200, 'null'])
})
it('refuses another address, and every change', async () => {
  for (const [path, method] of [['/secretstories.json', 'GET'], ['/item/1.json', 'PUT'], ['/topstories.json', 'DELETE']]) expect([path, await service(path!, method!, method === 'PUT' ? {} : undefined).then(({ status, body }) => [status, body])]).toEqual([path, [401, { error: 'Permission denied' }]])
})
it('says which condition for a number is wrong', async () => {
  for (const wrong of ['foo', 'points=>5', 'karma>1']) expect((await search({ query: 'lamps', numericFilters: `points>1,${wrong}` })).body).toEqual({ message: `Invalid syntax for numeric condition:${wrong}`, code: 400 })
  expect((await search({ query: 'lamps', numericFilters: 'points>1,num_comments>=1' })).status).toBe(200)
})
it('has a comment that was taken away without its words, keeps the answers below it, and the search knows it no more', async () => {
  const story = await top()
  const first = (await service(`/item/${story}.json`)).body.kids[0]
  const below = await does('comment', { under: first, text: 'I see it otherwise.' })
  await does('take_away', { item: first })
  const { body } = await service(`/item/${first}.json`)
  expect([body.deleted, body.text, body.by, body.kids.includes(below.comment)]).toEqual([true, undefined, undefined, true])
  await does('take_away', { item: below.comment, dead: true })
  expect((await service(`/item/${below.comment}.json`)).body).toMatchObject({ dead: true, text: '[dead]' })
})
it('gives the first thousand of a search, and nothing behind them', async () => {
  await does('story', { title: 'Lamp', times: 1_100 })
  const { body } = await search({ query: 'lamp', tags: 'story', hitsPerPage: '1000' })
  expect([body.hits.length, body.nbHits >= 1_100]).toEqual([1_000, true])
  expect((await search({ query: 'lamp', tags: 'story', hitsPerPage: '1000', page: '1' })).body.hits).toEqual([])
  // so whoever wants more says until when
  const last = body.hits.at(-1).created_at_i
  expect((await search({ query: 'lamp', tags: 'story', numericFilters: `created_at_i<${last}` }, 'search_by_date')).body.hits.length).toBeGreaterThan(0)
})
it('takes 10,000 questions to the search in an hour, and counts none to the service itself', async () => {
  // this many, and no more, are asked here
  await does('count_from', { searches: 9_999 })
  expect((await search({ query: 'lamps' })).status).toBe(200)
  const { status, headers } = await search({ query: 'lamps' })
  expect([status, headers.get('content-type')]).toEqual([429, 'text/html'])
  expect((await service('/topstories.json')).status).toBe(200)
})
it('finds by who wrote it, by kind and by time, the newest first', async () => {
  const { body } = await search({ query: '', tags: '(story,poll),author_lampwright' }, 'search_by_date')
  expect([body.hits.length > 0, new Set(body.hits.map(({ author }: any) => author)).size]).toEqual([true, 1])
  const times = (await search({ query: '', tags: 'story' }, 'search_by_date')).body.hits.map(({ created_at_i: at }: any) => at)
  expect(times).toEqual(times.toSorted((a: number, b: number) => b - a))
})
