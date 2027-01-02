/**
 * What a question reads of an entry is kept by the digest of its text (`readOf` in map.ts). The words out of a document that a person may not open are left out for them, and the digest stays the same: so
 * they once got the description that somebody else had read before them (#2530).
 */
import { expect, test } from 'bun:test'
import { withoutPapers } from '../../papers/hide.ts'
import { askableFrom, type EntryToAsk } from '../map.ts'

const SAYS = 'Customers who pay late get no discount.'
const content = {
  id: 'customer', title: 'Customer', description: SAYS, table: 'sales.customer', key: ['no'], owner: 'person:one', valid: { from: '2026-01-01', until: null }, questions: { connection: 'crm', rows: [] },
  fields: { no: { type: 'string', agents_may: ['show'] } }, source: { kind: 'document', ref: 'Discounts.pdf', quote: SAYS },
} as unknown as EntryToAsk['content']
const entry = (digest: string, closed: readonly string[]): EntryToAsk => ({ kind: 'object', id: 'customer', title: 'Customer', digest, content: withoutPapers(content as never, new Set(closed)), more: false, missing: [] })
const said = (one: EntryToAsk): Array<string | null> => askableFrom([one]).askable.tables.map(({ description }) => description)

test('the words of a document are for whoever may open it, whoever asks first', () => {
  for (const [digest, order] of [['one', [[], ['Discounts.pdf'], []]], ['two', [['Discounts.pdf'], [], ['Discounts.pdf']]]] as const) {
    for (const closed of order) expect([digest, closed, said(entry(digest, closed))]).toEqual([digest, closed, [closed.length > 0 ? null : SAYS]])
  }
})
