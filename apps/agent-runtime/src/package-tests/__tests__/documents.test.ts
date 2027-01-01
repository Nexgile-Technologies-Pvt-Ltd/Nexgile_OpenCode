/** The documents of one test, as Microsoft would answer for them. The whole way, with the real connector: documents.integration.ts. */
import { expect, test } from 'bun:test'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { TestDocumentsSchema } from '@nexgile/agent-spec/schema'
import { type Shelf, type ShelfOptions, TestDocuments } from '../documents.ts'

const BEGIN = Date.parse('2027-03-01T09:00:00Z')
const HOUR = 3_600_000
let now = BEGIN
const all = new TestDocuments()
const shelf = (documents: unknown[], more: Partial<ShelfOptions> = {}) => all.shelf({ areaId: 'test-1', connection: 'handbook', documents: TestDocumentsSchema.parse(documents), now: () => new Date(now), ...more })
const ask = (on: Shelf, account: string | null, path: string, body?: JsonObject) =>
  all.fetch(`${on.settings.url as string}${path}`, { headers: account === null ? {} : { authorization: `Bearer ${on.accountOf(account)!.access}` }, ...(body && { method: 'POST', body: JSON.stringify(body) }) })
const look = async (on: Shelf, account: string, words: string, size = 25) => {
  const { value } = (await (await ask(on, account, '/search/query', { requests: [{ query: { queryString: `(${words}) (path:"https://example.com")` }, size }] })).json()) as { value: [{ hitsContainers: [{ hits: Array<{ hitId: string }>; moreResultsAvailable: boolean }] }] }
  const [{ hits, moreResultsAvailable }] = value[0].hitsContainers
  return [...hits.map(({ hitId }) => hitId), ...(moreResultsAvailable ? ['more'] : [])]
}
const page = async (on: Shelf, account: string, number: number) => {
  const response = await ask(on, account, `/sites/test/pages/${number}/microsoft.graph.sitePage`)
  return response.ok ? ((await response.json()) as { title: string; lastModifiedDateTime: string; publishingState: { versionId: string }; canvasLayout: { horizontalSections: [{ columns: [{ webparts: [{ innerHtml: string }] }] }] } }) : response.status
}
const htmlOf = async (text: string) => {
  const found = await page(shelf([{ title: 'One', text }]), 'mia', 1)
  return typeof found === 'number' ? found : found.canvasLayout.horizontalSections[0].columns[0].webparts[0].innerHtml
}

test('the search finds all words or one of them, in every form of a word, and only what this person may see', async () => {
  const on = shelf([{ title: 'Phones', text: 'A phone is kept for two years.' }, { title: 'Laptops', text: 'Laptops are kept for three years.', seen_by: ['mia'] }, { title: 'Holidays', text: 'Everybody has thirty days.' }])
  expect(await look(on, 'mia', 'kept years')).toEqual(['1', '2'])
  expect(await look(on, 'mia', 'laptop kept')).toEqual(['2'])
  expect(await look(on, 'mia', 'laptop OR days OR kept')).toEqual(['2', '1', '3'])
  expect(await look(on, 'mia', 'kept years', 1)).toEqual(['1', 'more'])
  expect(await look(on, 'victor', 'laptop OR kept')).toEqual(['1'])
  expect([await page(on, 'victor', 2), await page(on, 'mia', 4), await page(on, 'mia', 0)]).toEqual([404, 404, 404])
})

test('a change comes at its time, and what it does not name stays', async () => {
  now = BEGIN
  const on = shelf([{ title: 'Phones', text: 'Old.', version: '3.0', changed_at: '2026-01-01T00:00:00Z', changes: [{ after: '2h', seen_by: [] }, { after: '1h', version: '4.0', text: 'New.' }] }])
  const at = async (hours: number) => {
    now = BEGIN + hours * HOUR
    const seen = await page(on, 'mia', 1)
    return typeof seen === 'number' ? seen : [seen.title, seen.publishingState.versionId, seen.lastModifiedDateTime, JSON.stringify(seen).includes('New.')]
  }
  expect([await at(0), await at(0.9), await at(1), await at(2)]).toEqual([
    ['Phones', '3.0', '2026-01-01T00:00:00Z', false], ['Phones', '3.0', '2026-01-01T00:00:00Z', false], ['Phones', '4.0', '2027-03-01T10:00:00.000Z', true], 404,
  ])
  now = BEGIN
})

test('what the owners approved: this version, from yesterday and for a year, when the test says nothing else', () => {
  const { approved } = shelf([
    { title: 'Phones', text: 'x', version: '3.0', approved: { owner: 'role:it-lead' } }, { title: 'Laptops', text: 'x' },
    { title: 'Desks', text: 'x', version: '2.0', approved: { owner: 'role:hr', version: '1.0', from: '2026-01-01', until: '2026-12-31', for: { country: ['DE'] } } },
  ], { sites: ['https://acme.sharepoint.com/sites/handbook/'] })
  expect(approved().map(({ page, version, address, owner, from, until, holdsFor }) => [page, version, address, owner, from, until, holdsFor])).toEqual([
    ['page/test/1', '3.0', 'https://acme.sharepoint.com/sites/handbook/SitePages/phones-1.aspx', 'it-lead', '2027-02-28', '2028-02-29', {}],
    ['page/test/3', '1.0', 'https://acme.sharepoint.com/sites/handbook/SitePages/desks-3.aspx', 'hr', '2026-01-01', '2026-12-31', { country: ['DE'] }],
  ])
})

test('a test sees its own documents alone, and nothing after its end or without an account', async () => {
  const [mine, council, other] = [shelf([{ title: 'Phones', text: 'Mine.' }]), shelf([], { connection: 'council' }), shelf([{ title: 'Desks', text: 'Other.' }], { areaId: 'test-2' })]
  const titleOf = async (on: Shelf) => ((found) => (typeof found === 'number' ? found : found.title))(await page(on, 'mia', 1))
  expect([await titleOf(mine), await titleOf(council), await titleOf(other), (await ask(mine, null, '/sites/test')).status, (await ask(mine, 'mia', '/users')).status]).toEqual(['Phones', 404, 'Desks', 401, 404])
  mine.close()
  expect([await titleOf(mine), await titleOf(other)]).toEqual([401, 'Desks'])
})

test('a page has the headings, quotes and lines of the text, and nothing in it is read as a sign of the page', async () => {
  expect(await htmlOf('# Phones\nUp to 600 euros.\r\nOr less.\n\n> Quoted\n> twice\nAfter it.\n#5 is no heading')).toBe('<h1>Phones</h1><p>Up to 600 euros.<br>Or less.</p><blockquote>Quoted<br>twice</blockquote><p>After it.<br>#5 is no heading</p>')
  expect(await htmlOf('<script>a && b</script>')).toBe('<p>&#60;script&#62;a &#38;&#38; b&#60;/script&#62;</p>')
})

test('a fault comes as often as it is ordered, and only one that can happen while somebody reads', async () => {
  const on = shelf([{ title: 'Phones', text: 'x' }])
  const order = (fault: Parameters<Shelf['system']['fault']>[0]['fault'], more: Partial<Parameters<Shelf['system']['fault']>[0]> = {}) => on.system.fault({ fault, times: 1, call: null, delayMs: null, ...more })
  await order('error_500', { times: 2 })
  await order('limit_429', { delayMs: 3_000 })
  await order('wrong_shape')
  const answers = []
  for (let i = 0; i < 5; i++) answers.push(await ask(on, 'mia', '/sites/test'))
  expect(answers.map(({ status }) => status)).toEqual([500, 500, 429, 200, 200])
  expect([answers[2]!.headers.get('retry-after'), await answers[3]!.json(), await answers[4]!.json()]).toEqual(['3', { value: 'another shape' }, { webUrl: 'https://example.sharepoint.com/sites/documents' }])
  await expect(order('twice')).rejects.toThrow('Documents are only read, so it is one of slow, error_500, limit_429, wrong_shape.')
  await expect(order('slow', { call: { search: 'x' } })).rejects.toThrow('only an order without "tool" is possible')
  expect(await on.system.state()).toEqual({ files: [], folders: [] })
})
