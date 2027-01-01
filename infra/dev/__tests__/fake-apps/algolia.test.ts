/** The made-up Algolia, the search of a shop and one in the European Union (APP-3, #2148). Each refusal of its guide has a test here; the documents are named there. */
import { afterAll, beforeAll, beforeEach, expect, it } from 'bun:test'
import { type FakeApps, startFakeApps } from '../../fake-apps.ts'
import { algoliaKey, DEV_ALGOLIA } from '../../fake-apps/algolia.ts'

let apps: FakeApps
let time = new Date('2027-03-31T09:00:00Z')
beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => time }) })
afterAll(() => apps.stop())
beforeEach(() => { time = new Date('2027-03-31T09:00:00Z'); apps.reset() })
const later = (ms: number) => { time = new Date(time.getTime() + ms) }
const does = (command: string, input: object) => apps.do('algolia', command, input as never) as Promise<any>
interface How { method?: string; body?: unknown; key?: string | null; company?: 'fabrikam' | 'globex'; numbers?: 'us' | 'de' }
async function ask(path: string, { body, method = body === undefined ? 'GET' : 'POST', company = 'fabrikam', key = algoliaKey(company), numbers }: How = {}) {
  const host = numbers ? `analytics.${numbers}.algolia.com` : `${DEV_ALGOLIA[company]}.algolia.net`
  const answer = await fetch(`${apps.at(host)}${path}`, { method, headers: { 'x-algolia-application-id': DEV_ALGOLIA[company], ...(key !== null && { 'x-algolia-api-key': key }), 'content-type': 'application/json' }, ...(body !== undefined && { body: JSON.stringify(body) }) })
  return { status: answer.status, headers: answer.headers, body: (await answer.json()) as any }
}
const query = (body: object, how?: How & { index?: string }) => ask(`/1/indexes/${how?.index ?? 'products'}/query`, { ...how, body: { attributesToHighlight: [], ...body } })
const found = async (body: object, how?: How & { index?: string }) => (await query(body, how)).body.hits.map(({ objectID }: { objectID: string }) => objectID)
const refused = (status: number, message: string | RegExp) => ({ status, body: { message: typeof message === 'string' ? message : expect.stringMatching(message), status } })
const batch = (requests: object[], how?: How & { index?: string }) => ask(`/1/indexes/${how?.index ?? 'products'}/batch`, { ...how, body: { requests } })
const ids = async (some: string[], how?: How, index = 'products') => (await ask('/1/indexes/*/objects', { ...how, body: { requests: some.map((objectID) => ({ indexName: index, objectID })) } })).body

it('knows a key only with its own application, and a key can ask only about itself', async () => {
  for (const key of [null, 'wrong', algoliaKey('globex')]) expect(await query({}, { key })).toMatchObject(refused(403, 'Invalid Application-ID or API key'))
  const small = algoliaKey('fabrikam', 'search')
  expect((await ask(`/1/keys/${small}`, { key: small })).body).toEqual({ value: small, createdAt: expect.any(Number), acl: ['search'], validity: 0, description: '<redacted>' })
  expect((await ask(`/1/keys/${algoliaKey('fabrikam', 'products')}`, { key: algoliaKey('fabrikam', 'products') })).body).toMatchObject({ indexes: ['products*'] })
  expect(await ask(`/1/keys/${algoliaKey()}`, { key: small })).toMatchObject(refused(403, 'Method not allowed with this API key'))
})
it('lets a key do what its rights say, in the indexes for which it holds', async () => {
  const key = algoliaKey('fabrikam', 'search')
  expect((await query({}, { key })).status).toBe(200)
  for (const path of ['/1/indexes', '/1/indexes/products/settings', '/1/indexes/products/task/1']) expect(await ask(path, { key })).toMatchObject(refused(403, 'Method not allowed with this API key'))
  expect(await batch([{ action: 'addObject', body: { objectID: 'x' } }], { key })).toMatchObject(refused(403, 'Method not allowed with this API key'))
  expect(await ask('/2/searches?index=products', { key, numbers: 'us' })).toMatchObject(refused(403, 'Method not allowed with this API key'))
  const some = algoliaKey('fabrikam', 'products')
  expect(await query({}, { key: some, index: 'articles' })).toMatchObject(refused(403, 'Index not allowed with this API key'))
  expect((await ask('/1/indexes', { key: some })).body.items.map(({ name }: { name: string }) => name)).toEqual(['products', 'products_price_asc'])
})
it('says that an index or a record is not there', async () => {
  expect(await query({}, { index: 'nothing' })).toMatchObject(refused(404, 'Index nothing does not exist'))
  expect(await ask('/1/indexes/nothing/settings')).toMatchObject(refused(404, 'Index nothing does not exist'))
  expect(await ask('/1/indexes/products/nothing')).toMatchObject(refused(404, 'ObjectID does not exist'))
  expect(await ids(['chair-17', 'nothing'])).toMatchObject({ results: [{ objectID: 'chair-17' }, null], message: 'ObjectID nothing does not exist.' })
  expect(await ids(['chair-17'], {}, 'nothing')).toMatchObject({ results: [null], message: 'Index nothing does not exist.' })
})
it('finds words in the fields that are searched, in the order of the index, and keeps back what nobody may read', async () => {
  expect(await found({ query: 'chair' })).toEqual(['chair-17', 'chair-18', 'chair-19'])
  expect(await found({ query: 'chair' }, { index: 'products_price_asc' })).toEqual(['chair-19', 'chair-18', 'chair-17'])
  expect(await found({ query: 'arms cha' })).toEqual(['chair-17', 'chair-18'])
  const [hit] = (await query({ query: 'chair', attributesToRetrieve: ['name', 'purchasePrice'] })).body.hits
  expect(hit).toEqual({ objectID: 'chair-17', name: 'Chair with arms' })
  expect((await query({}, { key: algoliaKey('fabrikam', 'admin') })).body.hits[0].purchasePrice).toBe(59.6)
  expect((await ask('/1/indexes/products/query', { body: {} })).body.hits[0]._highlightResult).toBeDefined()
  expect(await query({ query: 'x'.repeat(513) })).toMatchObject(refused(400, /query/))
  expect(await query({ hitsPerPage: 1_001 })).toMatchObject(refused(400, /hitsPerPage/))
  expect(await query({ querry: 'x' })).toMatchObject(refused(400, 'Unknown parameter: querry'))
})
it('filters by what the settings open for it and by every number, and refuses what it cannot read', async () => {
  const by = (filters: string) => found({ filters })
  expect(await by('category:tables')).toEqual(['table-4', 'table-5'])
  expect(await by('category:"Tables" AND (brand:"Fabrikam" OR brand:"Northwind") AND price >= 400')).toEqual(['table-4'])
  expect(await by('NOT category:Chairs AND inStock:true')).toEqual(['lamp-1', 'table-4', 'table-5'])
  expect(await by('price = 129.5')).toEqual(['chair-18'])
  // not declared: nothing is found, and nobody says why
  expect(await by('maker.country:SE')).toEqual([])
  expect(await by('name:"Lampe „Abend“ 💡"')).toEqual([])
  for (const wrong of ['category:', '(category:a AND category:b) OR brand:c', 'NOT (category:a OR category:b)', 'price > cheap', 'category:a brand:b']) expect(await query({ filters: wrong })).toMatchObject(refused(400, /^filters: Syntax error/))
  const { facets } = (await query({ facets: ['category', 'inStock', 'price'], hitsPerPage: 0 })).body
  // one that is only for filters is not counted
  expect(facets).toEqual({ category: { Chairs: 3, Tables: 2, Lamps: 1 } })
})
it('writes all of a call or nothing, and everybody finds it only when the task is over', async () => {
  const made = await batch([{ action: 'addObject', body: { objectID: 'sofa-1', name: 'Sofa' } }, { action: 'addObject', body: { name: 'Stool' } }])
  const task = `/1/indexes/products/task/${made.body.taskID}`
  expect(made).toMatchObject({ status: 200, body: { taskID: expect.any(Number), objectIDs: ['sofa-1', expect.any(String)] } })
  expect([(await ask(task)).body.status, await found({ query: 'sofa' })]).toEqual(['notPublished', []])
  later(700)
  expect([(await ask(task)).body.status, await found({ query: 'sofa' }), await found({ query: 'sofa' }, { index: 'products_price_asc' })]).toEqual(['published', ['sofa-1'], ['sofa-1']])
  expect(await batch([{ action: 'addObject', body: { objectID: 'small' } }, { action: 'addObject', body: { objectID: 'big', text: 'x'.repeat(100_000) } }])).toMatchObject(refused(400, /^Record at the position 1 objectID=big is too big size=\d+\/100000 bytes\./))
  later(1_000)
  expect((await ids(['small'])).results).toEqual([null])
  for (const wrong of [{ action: 'fly', body: {} }, { action: 'deleteObject', body: {} }, { action: 'addObject' }]) expect((await batch([wrong])).status).toBe(400)
})
it('changes only the fields that are named, makes no record by a change unless it is asked to, and deletes', async () => {
  await batch([{ action: 'partialUpdateObjectNoCreate', body: { objectID: 'chair-17', price: 99 } }, { action: 'partialUpdateObjectNoCreate', body: { objectID: 'nothing', price: 1 } }, { action: 'partialUpdateObject', body: { objectID: 'new', price: 2 } }, { action: 'deleteObject', body: { objectID: 'chair-19' } }])
  later(1_000)
  expect((await ids(['chair-17', 'nothing', 'new', 'chair-19'])).results).toMatchObject([{ name: 'Chair with arms', price: 99 }, null, { objectID: 'new', price: 2 }, null])
})
it('makes an index with the first record that goes into it, and takes nothing into a copy that only sorts otherwise', async () => {
  expect(await batch([{ action: 'addObject', body: { objectID: 'a' } }], { index: 'product' })).toMatchObject({ status: 200 })
  expect((await ask('/1/indexes')).body.items.map(({ name }: { name: string }) => name)).toEqual(['articles', 'product', 'products', 'products_price_asc'])
  expect(await batch([{ action: 'addObject', body: { objectID: 'a' } }], { index: 'products_price_asc' })).toMatchObject(refused(403, /replica/))
})
it('counts a million records without an exact number, and gives the first thousand of them', async () => {
  await does('alike', { records: 1_000_000 })
  const { body } = await query({ hitsPerPage: 100, page: 9 })
  expect(body).toMatchObject({ nbHits: 1_000_006, nbPages: 10, exhaustive: { nbHits: false } })
  expect(body.hits).toHaveLength(100)
  expect((await query({ hitsPerPage: 100, page: 10 })).body).toMatchObject({ hits: [], message: expect.stringContaining('you can only fetch the 1000 hits') })
  expect((await ask('/1/indexes')).body.items.find(({ name }: { name: string }) => name === 'products').entries).toBe(1_000_006)
})
it('counts what visitors look for, each day, and not the searches that ask to be left out', async () => {
  const numbers = async (path: string, more = '') => (await ask(`${path}?index=products&startDate=2027-03-31&endDate=2027-03-31${more}`, { numbers: 'us' })).body
  expect(await numbers('/2/searches')).toEqual({ searches: [] })
  await does('search', { words: 'chair' })
  await does('search', { words: 'bed' })
  await query({ query: 'bed', filters: 'category:Beds' })
  await query({ query: 'bed', analytics: false })
  expect(await numbers('/2/searches')).toEqual({ searches: [{ search: 'bed', count: 2, nbHits: 0 }, { search: 'chair', count: 1, nbHits: 3 }] })
  expect(await numbers('/2/searches/noResults')).toEqual({ searches: [{ search: 'bed', count: 2, withFilterCount: 1 }] })
  expect(await numbers('/2/searches/noResultRate')).toEqual({ rate: 2 / 3, count: 3, noResultCount: 2, dates: [{ date: '2027-03-31', rate: 2 / 3, count: 3, noResultCount: 2 }] })
  const week = (await ask('/2/searches/noResultRate?index=products', { numbers: 'us' })).body
  expect([week.dates.length, week.dates[0]]).toEqual([8, { date: '2027-03-24', count: 878, noResultCount: 40, rate: 40 / 878 }])
})
it('gives numbers only of its own part of the world, for days in the right form, and a hundred times a minute', async () => {
  expect(await ask('/2/searches?index=products', { numbers: 'de' })).toMatchObject(refused(403, 'Invalid Application-ID or API key'))
  expect((await ask('/2/searches?index=products', { numbers: 'de', company: 'globex' })).status).toBe(200)
  for (const wrong of ['', '?index=products&startDate=yesterday', '?index=products&startDate=2027-03-31&endDate=2027-03-01', '?index=products&limit=1001']) expect((await ask(`/2/searches${wrong}`, { numbers: 'us' })).status).toBe(400)
  expect(await ask('/2/searches?index=nothing', { numbers: 'us' })).toMatchObject(refused(404, 'Index not found'))
  let answer = await ask('/2/searches?index=products', { numbers: 'us' })
  for (let nth = 0; nth < 100 && answer.status !== 429; nth++) answer = await ask('/2/searches?index=products', { numbers: 'us' })
  expect(answer).toMatchObject(refused(429, 'Too many requests'))
  expect(Number(answer.headers.get('x-ratelimit-reset')) * 1_000).toBeGreaterThan(time.getTime())
})
it('plays what people do in it, and says what is wrong with an order', async () => {
  await does('put', { record: 'chair-17', values: { price: 1 } })
  expect((await ids(['chair-17'])).results[0]).toMatchObject({ price: 1, name: 'Chair with arms' })
  expect(await does('delete', { record: 'chair-17' })).toEqual({ deleted: true })
  for (const [command, input] of [['put', { record: 'x', values: 1 }], ['put', { record: 'x', values: {}, index: 'nothing' }], ['alike', { records: -1 }], ['works_for', { ms: 'long' }]] as const) await expect(does(command, input)).rejects.toThrow()
  await does('works_for', { ms: 0 })
  await batch([{ action: 'addObject', body: { objectID: 'at-once' } }])
  expect((await ids(['at-once'])).results).toMatchObject([{ objectID: 'at-once' }])
  expect(await apps.state('algolia')).toMatchObject({ apps: { fabrikam: { id: DEV_ALGOLIA.fabrikam, indexes: { products: { records: 6, waiting: 0 } } } } })
})
it('takes its keys away, and breaks when it is told to', async () => {
  await apps.fault({ fault: 'token_ended', service: 'algolia', times: 1 } as never)
  expect(await query({})).toMatchObject(refused(403, 'Invalid Application-ID or API key'))
  expect(await query({})).toMatchObject(refused(403, 'Invalid Application-ID or API key'))
  apps.reset()
  await apps.fault({ fault: 'limit_429', service: 'algolia', times: 1, retry_after: 7 } as never)
  const limited = await query({})
  expect([limited.status, limited.headers.get('retry-after')]).toEqual([429, '7'])
})
