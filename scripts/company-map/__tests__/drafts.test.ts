/** What the agent drafted, held against the right map (DRF-1, #2446), without a database. */
import { readFileSync } from 'node:fs'
import { expect, test } from 'bun:test'
import { entriesOf } from '../../../infra/dev/company/right-map.ts'
import { makeCompany } from '../../../infra/dev/company/truth.ts'
import { draftedOf, DRAFT_RUNS, guideWithDrafts, minutesOf, readDraftRuns } from '../drafts.ts'
import { countProposals } from '../proposals.ts'

const object = (id: string, ref: string, table: string, fields: string[], more: object = {}) => ({ kind: 'object', id, content: { id, title: id, table, key: [fields[0]], fields: Object.fromEntries(fields.map((name) => [name, {}])), source: { kind: 'database', ref }, ...more } })
const ENTRIES = [
  object('account', 'crm', 'crm.accounts', ['account_no', 'name']), object('kna1', 'erp', 'dbo.KNA1', ['KUNNR']), object('vbak', 'erp', 'dbo.VBAK', ['VBELN', 'KUNNR']), object('export', 'crm', 'crm.orders_export', ['id']),
  object('contact', 'crm', 'crm.contacts', ['id', 'account'], { fields: { id: {}, account: { column: 'account_no' } } }),
  { kind: 'thing', id: 'customer', content: { id: 'customer', in: { crm: { object: 'account', key: 'account_no', only: 'digits', zeros: 'none' }, erp: { object: 'kna1', key: 'KUNNR', zeros: 'none' } } } },
  { kind: 'thing', id: 'order', content: { id: 'order', in: { erp: { object: 'vbak', key: 'VBELN' } } } },
  { kind: 'link', id: 'a', content: { from: { object: 'vbak', fields: ['KUNNR'] }, to: { thing: 'customer' } } }, { kind: 'link', id: 'b', content: { from: { object: 'contact', fields: ['account'] }, to: { object: 'account', fields: ['account_no'] } } },
  { kind: 'link', id: 'c', content: { from: { object: 'contact', fields: ['id'] }, to: { object: 'kna1', fields: ['KUNNR'] } } },
]

test('entries of the map are read as places in the systems: a field by its column, a thing by the part of the same system, and a thing of one system is no proposal of its own', () => {
  const { tables, links, across, things } = draftedOf(ENTRIES)
  expect(tables).toContainEqual({ system: 'crm', table: 'orders_export' })
  expect(links).toEqual([
    { from: { system: 'erp', table: 'VBAK', columns: ['KUNNR'] }, to: { system: 'erp', table: 'KNA1', columns: ['KUNNR'] } }, { from: { system: 'crm', table: 'contacts', columns: ['account_no'] }, to: { system: 'crm', table: 'accounts', columns: ['account_no'] } },
  ])
  expect(across).toEqual([{ from: { system: 'crm', table: 'contacts', columns: ['id'] }, to: { system: 'erp', table: 'KNA1', columns: ['KUNNR'] } }])
  expect(things.map(({ parts }) => parts.map(({ system, table, columns, ...rest }) => [system, table, columns, 'reading' in rest && rest.reading]))).toEqual([[['crm', 'accounts', ['account_no'], { only: 'digits', zeros: 'none' }], ['erp', 'KNA1', ['KUNNR'], { zeros: 'none' }]]])
})

test('each wrong entry and each missing one costs a person time, and nothing drafted costs as much as by hand', async () => {
  const counted = async (entries: typeof ENTRIES) => (await countProposals(draftedOf(entries as never), makeCompany(), async () => [])).counts
  const nothing = await counted([])
  const none = minutesOf(nothing, { unnamed: 0, questions: 0, points: 0 })
  expect(none.draft).toBe(none.hand)
  expect(none.rest).toBe((entriesOf('numbers').size + entriesOf('words').size) * 6)
  const counts = await counted(ENTRIES as never)
  expect(counts.tables).toMatchObject({ proposed: 5, right: 4, wrong: ['crm: orders_export'] })
  const some = minutesOf(counts, { unnamed: 0, questions: 0, points: 0 })
  expect(some.draft).toBeLessThan(none.draft)
  // a question is a minute, a point half of one, and a table without a name of its own one more
  expect(minutesOf(counts, { unnamed: 2, questions: 3, points: 4 }).draft).toBe(some.draft + 7)
})

test('every number of the guide comes from a run that is in the file', () => {
  const guide = readFileSync(new URL('../../../docs/agents/company-map-measured.md', import.meta.url), 'utf8')
  expect(DRAFT_RUNS).toEndWith('docs/agents/company-map-drafts-measured.json')
  expect(guideWithDrafts(guide, readDraftRuns())).toBe(guide)
  // what one draft may cost: five US dollars (#2446). No source refused a question because there were too many
  for (const { at, usd, asked } of readDraftRuns()) expect({ at, isCheap: (usd ?? 0) < 5, tooMany: asked.refused.too_many_at_once ?? 0 }).toEqual({ at, isCheap: true, tooMany: 0 })
})
