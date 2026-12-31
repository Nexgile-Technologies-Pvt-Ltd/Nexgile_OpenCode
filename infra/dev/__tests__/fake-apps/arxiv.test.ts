/** The made-up arXiv (APP-3, #2148). Each refusal of its guide has a test here; the documents are named there. */
import { afterAll, beforeAll, beforeEach, expect, it } from 'bun:test'
import { type FakeApps, startFakeApps } from '../../fake-apps.ts'
import { ask } from './help.ts'

let apps: FakeApps
beforeAll(async () => { apps = await startFakeApps({ port: 0, now: () => new Date('2027-03-31T09:00:00Z') }) })
afterAll(() => apps.stop())
beforeEach(() => {
  apps.reset()
  // how fast one may ask has a test of its own
  apps.limits(false)
})
const does = (command: string, input: object) => apps.do('arxiv', command, input)
const question = (query: Record<string, string>) => ask(`${apps.at('export.arxiv.org')}/api/query?${new URLSearchParams(query)}`)
const paper = (path: string) => ask(`${apps.at('arxiv.org')}/pdf/${path}`)
const all = (text: string, name: string): string[] => [...text.matchAll(new RegExp(`<${name}>([^<]*)</${name}>`, 'g'))].map(([, said]) => said!)
/** The titles of the papers, without the one of the page itself. */
const titles = (text: string): string[] => all(text.slice(text.indexOf('<entry>')), 'title')

it('refuses what is no question, with a paper that is called "Error"', async () => {
  const rows: Array<[Record<string, string>, string]> = [
    [{ id_list: '1234.12345,nothing' }, 'incorrect id format for nothing'], [{ search_query: 'all:lamp', start: 'two' }, 'start must be an integer'], [{ search_query: 'all:lamp', max_results: '-1' }, 'max_results must be non-negative'],
    [{ search_query: 'all:lamp', sortBy: 'title' }, 'sortBy must be in: relevance, lastUpdatedDate, submittedDate'], [{ search_query: 'all:lamp', sortBy: 'submittedDate', sortOrder: 'up' }, 'sortOrder must be in: ascending, descending'],
    [{}, 'Either a search_query or id_list must be specified for the classic API.'],
  ]
  for (const [query, says] of rows) {
    const { status, headers, text } = await question(query)
    expect([says, status, headers.get('content-type'), titles(text), all(text, 'summary')]).toEqual([says, 400, 'application/atom+xml; charset=utf-8', ['Error'], [says]])
  }
})
it('fails with 500 behind the first 30,000, where the document says 400', async () => {
  expect((await question({ search_query: 'all:lamp', start: '29999', max_results: '2' })).status).toBe(500)
  expect((await question({ search_query: 'all:lamp', start: '29999', max_results: '1' })).status).toBe(200)
})
it('gives nothing for a number that nobody has, and that is a good answer', async () => {
  const { status, text } = await question({ id_list: '2703.99999' })
  expect([status, all(text, 'opensearch:totalResults'), text.includes('<entry>')]).toEqual([200, ['0'], false])
})
it('says "Rate exceeded." to whoever asks again within three seconds, in both of its interfaces together, and measures the pause', async () => {
  apps.limits(true)
  expect((await question({ search_query: 'all:lamp' })).status).toBe(200)
  const { status, headers, text } = await ask(`${apps.at('oaipmh.arxiv.org')}/oai?verb=ListSets`)
  expect([status, headers.get('content-type'), text]).toEqual([429, 'text/plain; charset=utf-8', 'Rate exceeded.'])
  const { questions } = apps.state('arxiv') as unknown as { questions: { interface: number; least_pause_ms: { interface: number } } }
  expect(questions.interface).toBe(2)
  expect(questions.least_pause_ms.interface).toBeLessThan(3_000)
})
it('finds words, parts of a name, times and subjects, with AND, OR, ANDNOT and brackets', async () => {
  const found = async (search: string) => titles((await question({ search_query: search, max_results: '50' })).text)
  const agents = await found('all:agents')
  expect(agents.length).toBeGreaterThan(2)
  expect(await found('all:"half as often" AND au:"Ada Winterfeld"')).toHaveLength(1)
  expect(await found('all:agents ANDNOT all:refunds')).toHaveLength(agents.length - 1)
  expect((await found('(cat:hep-th OR cat:physics.optics)')).length).toBe((await found('cat:hep-th')).length + (await found('cat:physics.optics')).length)
  expect((await found('cat:cs.*')).length).toBeGreaterThan((await found('cat:cs.AI')).length)
  expect(await found('submittedDate:[202703290000 TO 202703310000]')).toHaveLength(2)
})
it('gives a page that is empty and must not be, as often as somebody asks for it', async () => {
  await does('empty_pages', { times: 1 })
  const [first, second] = [(await question({ search_query: 'cat:hep-th' })).text, (await question({ search_query: 'cat:hep-th' })).text]
  expect([all(first, 'opensearch:totalResults'), titles(first), titles(second)]).toEqual([['1'], [], ['Strings and Other Threads']])
})
it('has the PDF of each version, and none of one that was withdrawn', async () => {
  const good = await paper('2703.15551v1')
  expect([good.status, good.headers.get('content-type'), good.text.slice(0, 5)]).toEqual([200, 'application/pdf', '%PDF-'])
  expect((await paper('hep-th/9901999')).status).toBe(200)
  const [withdrawn, before, nobody] = [await paper('2702.07001'), await paper('2702.07001v1'), await paper('2703.99999')]
  expect([withdrawn.status, withdrawn.headers.get('content-type'), before.status, nobody.status]).toEqual([404, 'text/html; charset=utf-8', 200, 404])
})
it('lists its subjects, some of them twice, and takes no other word for it', async () => {
  const sets = all((await ask(`${apps.at('oaipmh.arxiv.org')}/oai?verb=ListSets`)).text, 'setSpec')
  expect([sets.includes('cs:cs:AI'), sets.filter((one) => one === 'physics:hep-th').length]).toEqual([true, 2])
  expect((await ask(`${apps.at('oaipmh.arxiv.org')}/oai?verb=Nothing`)).text).toContain('code="badVerb"')
})
it('takes only questions', async () => {
  expect((await ask(`${apps.at('export.arxiv.org')}/api/query`, 'POST', { search_query: 'all:lamp' })).status).toBe(405)
  expect((await ask(`${apps.at('export.arxiv.org')}/api/other`)).status).toBe(404)
})
