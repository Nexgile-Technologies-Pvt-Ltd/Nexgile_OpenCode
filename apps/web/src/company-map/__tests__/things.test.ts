/** The form of a thing (CMP-4): which parts it gets, what goes with a part that is taken out, and the fields that two sources have. */
import { describe, expect, test } from 'bun:test'
import { MapThingSchema } from '@nexgile/agent-spec/schema'
import { fieldsIn, nameInThing, objectsOfThing, type Content } from '../read'
import { withoutParts, withPart } from '@nexgile/agent-ontology/edit'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { MapWords } from '../../studio/ontology/map-text'
import { namedIn } from '../plain'
import { COMPANY_WORDS } from '../words'
import { sharedFields, ThingFields, withKeysOfObjects } from '../write/ThingFields'

setupI18n()

const ACCOUNT = { title: 'Account', key: ['account_no'], fields: { account_no: { type: 'string', title: 'Number' }, account_name: { type: 'string', title: 'Name' }, country: { type: 'string', title: 'Country' } } }
const DEBTOR = { title: 'Debtor', key: ['no'], fields: { no: { type: 'string' }, name: { type: 'string', title: 'Name in the ERP' }, country: { type: 'string', title: 'Land' }, limit: { type: 'string', title: 'Credit limit' } } }
const CUSTOMER = { in: { erp: { object: 'debtor', key: 'no', zeros: 'none' }, crm: { object: 'account', key: 'account_no', fields: { name: 'account_name' } } }, leading: 'crm', leads: { name: 'crm', country: 'erp' } }
const READ = new Map<string, Content>([['object/account', ACCOUNT], ['object/debtor', DEBTOR], ['thing/customer', CUSTOMER]])

describe('a part', () => {
  test('has the name of the source in which its object lies', () => {
    expect(withPart({ title: 'Customer' }, { id: 'account', sources: ['document a.pdf', 'database CRM Live'] })).toEqual({ title: 'Customer', in: { 'crm-live': { object: 'account', key: '' } } })
    expect(withPart({}, { id: 'account', sources: [] }).in).toEqual({ account: { object: 'account', key: '' } })
    expect(withPart({}, { id: 'account', sources: ['database 2024'] }).in).toEqual({ account: { object: 'account', key: '' } })
  })

  test('says where it lies when another one has that name', () => {
    const once = withPart({}, { id: 'account', sources: ['database crm'] })
    const twice = withPart(once, { id: 'lead', sources: ['database crm'] })
    expect(twice.in).toEqual({ crm: { object: 'account', key: '' }, 'crm-2': { source: 'crm', object: 'lead', key: '' } })
    expect(Object.keys(withPart(twice, { id: 'contact', sources: ['database crm'] }).in as object)).toEqual(['crm', 'crm-2', 'crm-3'])
  })

  test('that somebody has just added takes the key of its object as soon as it was read, and never another one', () => {
    const made = withPart(withPart({}, { id: 'account', sources: ['database crm'] }), { id: 'visit', sources: ['database crm'] })
    expect(withKeysOfObjects(made, new Set(['crm', 'crm-2']), new Map())).toBeNull()
    const read = new Map<string, Content>([['object/account', ACCOUNT], ['object/visit', { key: ['day', 'number'] }]])
    expect(withKeysOfObjects(made, new Set(['crm', 'crm-2']), read)).toEqual({
      done: ['crm', 'crm-2'],
      thing: { in: { crm: { object: 'account', key: 'account_no' }, 'crm-2': { source: 'crm', object: 'visit', key: ['day', 'number'], join: '-' } } },
    })
    // what a person chose stays, an object without a key proposes none, and a part that was taken out again is forgotten
    const chosen = { in: { crm: { object: 'account', key: 'country' }, erp: { object: 'nothing', key: '' } } }
    expect(withKeysOfObjects(chosen, new Set(['crm', 'erp', 'gone']), new Map<string, Content>([['object/account', ACCOUNT], ['object/nothing', {}]]))).toEqual({ done: ['crm', 'erp', 'gone'], thing: chosen })
    expect(withKeysOfObjects(made, new Set(), read)).toBeNull()
  })

  test('two of them, filled in, are a thing that the format takes', () => {
    const made = withPart(withPart({ id: 'customer', title: 'Customer' }, { id: 'account', sources: ['database crm'] }), { id: 'debtor', sources: ['database ERP Süd'] })
    const parts = Object.fromEntries(Object.entries(made.in as Record<string, object>).map(([name, part]) => [name, { ...part, key: 'no' }]))
    expect(MapThingSchema.safeParse({ ...made, in: parts, leading: 'crm', state: 'draft', source: { kind: 'person', ref: 'Eddie' }, owner: 'role:sales', valid: { from: '2027-01-01', until: null } }).error?.issues ?? []).toEqual([])
  })

  test('takes what was said about it along when it goes', () => {
    expect(withoutParts(CUSTOMER, ['crm'])).toEqual({ in: { erp: CUSTOMER.in.erp }, leads: { country: 'erp' } })
    expect(withoutParts(CUSTOMER, ['erp'])).toEqual({ in: { crm: CUSTOMER.in.crm }, leading: 'crm', leads: { name: 'crm' } })
    expect(withoutParts({ in: { crm: CUSTOMER.in.crm }, leads: { name: 'crm' } }, ['crm'])).toEqual({ in: {} })
  })
})

describe('several rows for one', () => {
  const objects = new Map<string, Content>([
    ['object/account', { ...ACCOUNT, fields: { ...ACCOUNT.fields, merged: { type: 'string', title: 'Goes on as' }, written: { type: 'string', format: 'date-time', title: 'Written on' } } }], ['object/debtor', DEBTOR],
  ])
  const shown = (part: Content, read = objects) => renderToStaticMarkup(createElement(I18nextProvider, { i18n }, createElement(MapWords.Provider, { value: COMPANY_WORDS },
    createElement(ThingFields, { content: { in: { crm: part } }, disabled: false, calls: { list: () => Promise.reject(new Error('asks nothing by itself')) }, named: namedIn({ names: [] }, read), read, onPick: () => {}, onChange: () => {} }))))
  /** What can be chosen in one of the two lists. */
  const offered = (html: string, label: string): string[] | null => {
    const from = html.indexOf(label)
    return from < 0 ? null : [...html.slice(from, html.indexOf('</select>', from)).matchAll(/<option[^>]*>([^<]*)</g)].map((one) => one[1]!)
  }
  const [MOVED, FIRST] = ['A new number stands in', 'Only the first one counts, by']

  test('can be said with a field of the same row: no day for the number, and only a day for the first', () => {
    const html = shown({ object: 'account', key: 'account_no' })
    expect(offered(html, MOVED)).toEqual(['No row gets a new number', 'Name', 'Country', 'Goes on as'])
    expect(offered(html, FIRST)).toEqual(['Each row is one', 'Written on'])
    expect(html).toContain('data-several-rows="0"')
  })
  test('stand there when the map says them, also with a field that is no day', () => {
    const html = shown({ object: 'account', key: 'account_no', moved_to: 'merged', first_by: 'country' })
    expect(html).toContain('data-several-rows="2"')
    expect(html).toContain('A row with something in “Goes on as” belongs to that number')
    expect(offered(html, FIRST)).toEqual(['Each row is one', 'Country', 'Written on'])
  })
  test('are not asked for where they can not be: a new number with a key of two fields, a first one without a day, and both with a match', () => {
    const two = shown({ object: 'account', key: ['account_no', 'country'], join: '-' })
    expect([offered(two, MOVED), offered(two, FIRST)]).toEqual([null, ['Each row is one', 'Written on']])
    const noDay = shown({ object: 'debtor', key: 'no' })
    expect([offered(noDay, MOVED), offered(noDay, FIRST)]).toEqual([['No row gets a new number', 'Name in the ERP', 'Land', 'Credit limit'], null])
    const match = shown({ object: 'account', key: 'account_no', match: 'callers' })
    expect([offered(match, MOVED), offered(match, FIRST)]).toEqual([null, null])
  })
  test('a part that says them is one that the format takes', () => {
    const thing = { id: 'customer', title: 'Customer', in: { crm: { object: 'account', key: 'account_no', moved_to: 'merged', first_by: 'written' } }, state: 'draft', source: { kind: 'person', ref: 'Eddie' }, owner: 'role:sales', valid: { from: '2027-01-01', until: null } }
    expect(MapThingSchema.safeParse(thing).error?.issues ?? []).toEqual([])
  })
})

describe('the fields of a thing', () => {
  test('have the names of the thing, and the words of the source that leads', () => {
    const fields = fieldsIn(READ, 'thing', 'customer') as Record<string, { title?: string }>
    expect(Object.fromEntries(Object.entries(fields).map(([name, { title }]) => [name, title]))).toEqual({ account_no: 'Number', name: 'Name', country: 'Country', no: undefined, limit: 'Credit limit' })
  })
  test('are none of a thing that nobody read, or whose objects this person may not see', () => {
    expect(fieldsIn(READ, 'thing', 'plant')).toEqual({})
    expect(fieldsIn(new Map([['thing/customer', CUSTOMER]]), 'thing', 'customer')).toEqual({})
  })
  test('a name that the thing uses for another field of the part is none', () => {
    expect(nameInThing({ name: 'title' }, 'title')).toBe('name')
    expect(nameInThing({ name: 'title' }, 'name')).toBeNull()
    expect(nameInThing({ name: 'title' }, 'country')).toBe('country')
  })
  test('each object is read once', () => expect(objectsOfThing({ in: { a: { object: 'x' }, b: { object: 'x' }, c: { object: '' }, d: 'nothing' } })).toEqual(['x']))
})

describe('which source counts', () => {
  test('is asked for each field that two parts have, and never for the key', () => {
    expect(sharedFields(CUSTOMER, READ)).toEqual([{ name: 'name', title: 'Name in the ERP', parts: ['erp', 'crm'] }, { name: 'country', title: 'Land', parts: ['erp', 'crm'] }])
    expect(sharedFields({ in: { erp: { object: 'debtor', key: 'no' }, crm: { object: 'account', key: 'country' } } }, READ)).toEqual([])
  })
  test('what somebody said before stays to be seen, also where one part has it alone', () => {
    expect(sharedFields({ ...CUSTOMER, leads: { limit: 'erp' } }, READ).map(({ name, parts }) => [name, parts])).toEqual([['name', ['erp', 'crm']], ['country', ['erp', 'crm']], ['limit', ['erp']]])
  })
})
