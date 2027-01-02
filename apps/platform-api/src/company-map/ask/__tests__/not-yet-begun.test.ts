/** "A running contract" that only looks at the last day of it (#2481). */
import { expect, test } from 'bun:test'
import { askableOf } from '@nexgile/agent-spec/asked'
import { object } from '../../../../../../packages/agent-spec/src/meanings/across/__tests__/company.ts'
import { notYetBegun } from '../not-yet-begun.ts'

type Field = Parameters<typeof object>[3][string]
const code = { type: 'string', agents_may: ['show', 'group', 'join'] } as Field
const day = (title?: string) => ({ type: 'string', format: 'date', agents_may: ['show', 'group'], ...(title && { title }) }) as Field
const objects = {
  contract: { ...object('contract', 'crm', ['no'], { no: code, buyer: code, kind: code, begins_on: day('First day'), ends_on: day('Last day') }), title: 'Contracts' },
  price: { ...object('price', 'erp', ['no'], { no: code, datab: day(), datbi: day(), sent_from: code }), title: 'Prices' },
  // the day on which it was written says from when it holds only in its title
  rent: { ...object('rent', 'erp', ['no'], { no: code, d1: day('Gültig ab'), d2: day('Gültig bis') }), title: 'Mieten' },
  bill: { ...object('bill', 'erp', ['no'], { no: code, buyer: code, sent_on: day(), paid_on: day(), sent_from: code }), title: 'Bills' },
  buyer: object('buyer', 'crm', ['id'], { id: code }),
}
const askable = askableOf({ objects, links: {}, matches: {}, examples: {}, things: {}, numbers: {} } as never, Object.keys(objects), () => true, ['sales'], { things: [], connections: ['crm', 'erp'] })
const of = (query: string) => notYetBegun(query, askable, '2026-12-31')
const CONTRACT = { table: { name: 'contract', title: 'Contracts' }, ends: 'ends_on', begins: { name: 'begins_on', title: 'First day' } }

test.each([
  ['SELECT count(*) FROM contract WHERE ends_on IS NULL OR ends_on >= today()'],
  ["SELECT count(*) FROM contract c WHERE c.kind = 'service' AND (c.ends_on >= CURRENT_DATE OR is_missing(c.ends_on))"],
  ["SELECT count(*) FROM contract c WHERE ('2026-12-31' <= c.ends_on OR c.ends_on IS NULL)"],
  ["SELECT count(*) FROM contract c WHERE (c.ends_on IS NULL OR c.ends_on > '2026-06-30')"],
  ['SELECT count(*) FROM buyer b WHERE EXISTS (SELECT 1 FROM contract k WHERE k.buyer = b.id AND (k.ends_on IS NULL OR k.ends_on >= today()))'],
  ['SELECT count(*) FROM buyer b WHERE NOT EXISTS (SELECT 1 FROM contract k WHERE k.buyer = b.id AND (k.ends_on IS NULL OR k.ends_on >= today()))'],
  ['SELECT count(*) FILTER (WHERE ends_on IS NULL OR ends_on >= today()) AS runs, count(*) AS n FROM contract'],
  ["SELECT count(*) FROM contract WHERE (ends_on IS NULL OR ends_on >= today()) AND kind <> 'begins_on'"],
])('%s', (query) => { expect(of(query)).toEqual(CONTRACT) })
test('a number of the company can look at the first day by itself', () => {
  const query = 'SELECT fees FROM contract WHERE ends_on IS NULL OR ends_on >= today()'
  expect([notYetBegun(query, askable, '2026-12-31', ['{"where":"begins_on <= today()"}']), notYetBegun(query, askable, '2026-12-31', ['{"where":"kind == \\"rent\\""}'])]).toEqual([null, CONTRACT])
})
test('finds the first day by the names that systems give it, and by its title', () => {
  expect(of('SELECT count(*) FROM price WHERE datbi IS NULL OR datbi >= today()')?.begins).toEqual({ name: 'datab', title: 'datab' })
  expect(of('SELECT count(*) FROM rent WHERE d2 IS NULL OR d2 >= today()')?.begins).toEqual({ name: 'd1', title: 'Gültig ab' })
})
test.each([
  // it looks at the first day, wherever that stands
  ['SELECT count(*) FROM contract WHERE begins_on <= today() AND (ends_on IS NULL OR ends_on >= today())'],
  ["SELECT count(*) FROM contract WHERE during(begins_on, '2026') AND (ends_on IS NULL OR ends_on >= today())"],
  ['SELECT date_trunc(\'month\', "begins_on") AS m, count(*) FROM contract WHERE ends_on IS NULL OR ends_on >= today() GROUP BY 1'],
  // those that still run in two years begin whenever they like, and no end at all says nothing of today
  ["SELECT count(*) FROM contract WHERE ends_on IS NULL OR ends_on >= '2028-01-01'"], ['SELECT count(*) FROM contract WHERE ends_on IS NULL'], ['SELECT count(*) FROM contract WHERE ends_on >= today()'], ['SELECT count(*) FROM contract WHERE ends_on IS NULL OR ends_on < today()'],
  ["SELECT count(*) FROM contract WHERE ends_on IS NULL OR kind = 'rent'"],
  // what is sent and not paid yet has no first day, and "sent from" is a place
  ["SELECT count(*) FROM bill WHERE paid_on IS NULL OR paid_on >= '2026-12-01'"],
  ['SELECT count(*) FROM parcel WHERE ends_on IS NULL OR ends_on >= today()'], ['SELECT count(*) FROM contract'], ['no query'], [''],
])('says nothing of: %s', (query) => { expect(of(query)).toBeNull() })
