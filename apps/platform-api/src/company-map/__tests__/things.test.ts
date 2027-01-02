/** Who sees which part of a thing (CMP-1, docs/security/company-map.md: S1): worked out from its content and from the objects that its parts name. */
import { expect, test } from 'bun:test'
import type { EntryContent } from '@nexgile/agent-ontology/entry'
import { isOpen } from '../access.ts'
import { asNodes, namesIn, ownNeeds, sourceNames } from '../needs.ts'
import { cutThing } from '../parts.ts'

const open = (...keys: string[]) => ({ all: false, keys: new Set(keys), closed: new Set<string>() })
const object = (id: string, source: string, connection = source) => ({ kind: 'object' as const, content: { id, title: id, source: { kind: 'database', ref: source }, questions: { connection } } as unknown as EntryContent })
const objects = asNodes([object('account', 'crm'), object('kna1', 'erp'), object('pay', 'erp', 'payroll')])
const thing = (content: Record<string, unknown>): EntryContent => ({ id: 'customer', title: 'Customer', ...content }) as unknown as EntryContent
const sees = (content: EntryContent, ...keys: string[]) => isOpen(open(...keys), ownNeeds('thing', content, objects))

const customer = thing({
  in: { crm: { object: 'account', key: 'no' }, erp: { object: 'kna1', key: 'kunnr' } }, leading: 'erp', leads: { name: 'crm', country: 'erp' }, description: 'One of ours',
  source: [{ kind: 'database', ref: 'crm' }, { kind: 'database', ref: 'erp' }],
})

test('a thing is there for whoever may ask one of its sources, without the parts of the others', () => {
  expect([sees(customer, 'crm'), sees(customer, 'erp'), sees(customer, 'shop'), sees(customer)]).toEqual([true, true, false, false])
  expect(cutThing(customer, open('crm'), objects)).toEqual({
    content: { id: 'customer', title: 'Customer', description: 'One of ours', in: { crm: { object: 'account', key: 'no' } }, leads: { name: 'crm' }, source: [{ kind: 'database', ref: 'crm' }] } as unknown as EntryContent, more: true,
    // somebody has decided, and it is not the value that they get (ONE-5)
    elsewhere: ['country'], ledElsewhere: true,
  })
  expect(cutThing(customer, open('crm', 'erp'), objects)).toEqual({ content: customer, more: false })
})

test('a part that is called in another way than its source is hidden with its name', () => {
  const two = thing({ in: { old: { source: 'erp', object: 'kna1', key: 'kunnr' }, now: { source: 'crm', object: 'account', key: 'no' } }, leading: 'old', leads: { name: 'old' } })
  expect(cutThing(two, open('crm'), objects).content).toEqual(thing({ in: { now: { source: 'crm', object: 'account', key: 'no' } }, leads: {} }))
  expect(sourceNames('thing', two, objects)).toEqual(['database erp', 'database crm'])
})

test('a part needs the source that it says and those of its object: saying another one opens nothing', () => {
  const claims = thing({ in: { crm: { object: 'pay', key: 'no' } } })
  expect([sees(claims, 'crm'), sees(claims, 'crm', 'erp'), sees(claims, 'erp', 'payroll'), sees(claims, 'crm', 'erp', 'payroll')]).toEqual([false, false, false, true])
  const both = thing({ in: { crm: { object: 'account', key: 'no' }, erp: { object: 'pay', key: 'no' } }, leading: 'crm' })
  expect([sees(both, 'crm'), sees(both, 'erp'), sees(both, 'payroll'), sees(both, 'erp', 'payroll')]).toEqual([true, false, false, true])
  expect(Object.keys(cutThing(both, open('crm', 'erp'), objects).content.in as object)).toEqual(['crm'])
  // the table of the other part lies in the source that has the name of the hidden one, and they may ask that. The part is hidden all the same, with every word about it
  const named = thing({ in: { crm: { object: 'kna1', key: 'no' }, erp: { object: 'pay', key: 'no' } }, leading: 'erp', leads: { name: 'crm', country: 'erp' } })
  expect(cutThing(named, open('crm', 'erp'), objects)).toEqual({ content: thing({ in: { crm: { object: 'kna1', key: 'no' } }, leads: { name: 'crm' } }), more: true, elsewhere: ['country'], ledElsewhere: true })
  // so many parts of this kind that the conditions would be too many: then whoever sees it has to be allowed to ask all of them
  const many = thing({ in: Object.fromEntries(Array.from({ length: 10 }, (_, n) => [`s${n}`, { object: 'pay', key: 'no' }])), leading: 's0' })
  expect([sees(many, 's0', 'erp', 'payroll'), sees(many, 'erp', 'payroll', ...Array.from({ length: 10 }, (_, n) => `s${n}`))]).toEqual([false, true])
  expect(ownNeeds('thing', many, objects).length).toBeLessThan(13)
})

test('a thing whose parts nobody can read is no thing that everybody sees', () => {
  for (const parts of [undefined, {}, 'crm', { crm: 'account' }]) expect(ownNeeds('thing', thing({ in: parts, source: { kind: 'database', ref: 'erp' } }), objects)).toEqual(['erp'])
})

test('an example over several sources rests on every table in its query, also on those behind EXISTS and IN, and on the thing', () => {
  const fields = (...names: string[]) => Object.fromEntries(names.map((name) => [name, { type: 'text' }]))
  const known = asNodes([
    { kind: 'object', content: { id: 'account', fields: fields('no', 'name', 'city') } as unknown as EntryContent }, { kind: 'object', content: { id: 'open-invoice', fields: fields('customer', 'state') } as unknown as EntryContent },
    { kind: 'thing', content: thing({ in: { crm: { object: 'account', key: 'no', fields: { town: 'city' } } } }) },
  ])
  const names = (query: string) => namesIn('example', { id: 'e', title: 'e', query } as unknown as EntryContent, known).map(({ kind, id }) => `${kind}/${id}`)
  for (const inside of ["EXISTS (SELECT 1 FROM open_invoice i WHERE i.customer = c.no AND i.state = 'open')", "NOT EXISTS (SELECT 1 FROM open_invoice i WHERE i.customer = c.no)", "c.no IN (SELECT i.customer FROM open_invoice i WHERE i.state = 'open')"]) {
    expect([inside, names(`SELECT c.name, c.town, turnover FROM customer c WHERE ${inside} GROUP BY c.name, c.town`).sort()]).toEqual([inside, ['number/turnover', 'object/open-invoice', 'thing/customer']])
  }
  expect(names('SELECT a.name FROM account a')).toEqual(['object/account'])
})
