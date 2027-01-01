/** What the map knows around a record (USE-7): which parts of a thing are the same one, and which lists name it. With the sources behind it: gateway/__tests__/records-around.integration.ts. */
import { describe, expect, test } from 'bun:test'
import { linksAround, partsAround, shownOf, sourceAt } from '../around.ts'
import type { Maps } from '../source.ts'

const text = (rest: object = {}) => ({ type: 'string', agents_may: ['show', 'join'], ...rest })
const table = (title: string, connection: string | null, fields: Record<string, unknown>) => ({ title, table: title.toLowerCase(), key: [Object.keys(fields)[0]!], fields, ...(connection && { questions: { connection, rows: [] } }) })
/** A customer in the CRM and the ERP, and orders, invoices and letters that name it. */
const map = (change: (made: any) => void = () => {}): Maps => {
  const made = {
    objects: {
      account: table('Accounts', 'crm', { no: text(), name: text() }),
      debtor: table('Debtors', 'erp', { kunnr: text(), name: text() }),
      invoice: table('Invoices', 'erp', { id: text(), customer: text(), paid: { type: 'boolean', agents_may: ['show'] }, kind: text() }),
      order: table('Orders', 'shop', { id: text(), account_no: text() }),
    },
    things: { customer: { title: 'Customer', leading: 'crm', in: { crm: { object: 'account', key: 'no', strip: 'C-' }, erp: { object: 'debtor', key: 'kunnr', zeros: 'none' } } } },
    links: {
      'invoice-customer': { title: 'went to', from: { object: 'invoice', fields: ['customer'], key_rule: { zeros: 'none' } }, to: { thing: 'customer' }, many: 'from' },
      'order-account': { title: 'was placed by', from: { object: 'order', fields: ['account_no'] }, to: { object: 'account', fields: ['no'] }, many: 'from' },
    },
  }
  change(made)
  return made as unknown as Maps
}
const around = (change?: (made: any) => void) => { const maps = map(change); return { parts: partsAround('customer', maps), links: linksAround('customer', maps) } }

describe('the same one in each source', () => {
  test('is a part with its own key and its own way to write it', () => {
    const maps = map()
    expect(partsAround('customer', maps)).toEqual(['crm', 'erp'])
    expect(sourceAt('customer', maps, { part: 'erp' })).toMatchObject({ object: 'debtor', connection: 'erp', key: 'kunnr', rule: { zeros: 'none' }, from: 'Debtors' })
    expect(sourceAt('customer', maps)).toMatchObject({ object: 'account', connection: 'crm', key: 'no', rule: { strip: 'C-' } })
  })
  test('is left out where only a match finds it, its key takes several fields, or agents may not use the key', () => {
    expect(around(({ things }) => { things.customer.in.erp.match = 'by-name' }).parts).toEqual(['crm'])
    expect(around(({ things }) => { things.customer.in.erp.key = ['kunnr', 'name'] }).parts).toEqual(['crm'])
    expect(around(({ objects }) => { objects.debtor.fields.kunnr.agents_may = 'never' }).parts).toEqual(['crm'])
    expect(partsAround('nothing', map())).toEqual([])
    for (const name of ['constructor', '__proto__', 'hr']) expect(sourceAt('customer', map(), { part: name })).toBeNull()
  })
})

describe('a list that names it', () => {
  test('is the object on the other side of a link, to the thing or to one of its objects, with the key as it is written there', () => {
    const maps = map()
    expect(linksAround('customer', maps)).toEqual(['invoice-customer', 'order-account'])
    expect(sourceAt('customer', maps, { link: 'invoice-customer' })).toMatchObject({ object: 'invoice', connection: 'erp', key: 'customer', rule: { zeros: 'none' } })
    // the orders write the number as the accounts do
    expect(sourceAt('customer', maps, { link: 'order-account' })).toMatchObject({ object: 'order', connection: 'shop', key: 'account_no', rule: { strip: 'C-' } })
    expect(sourceAt('customer', maps, { link: 'order-account' })!.only).toBeUndefined()
  })
  test('can stand on either side of the link', () => {
    expect(around(({ links }) => { const { from, to } = links['invoice-customer']; Object.assign(links['invoice-customer'], { from: to, to: from }) }).links).toContain('invoice-customer')
  })
  test('of some rows is asked for those alone, and a quote in the value stays in the text', () => {
    const only = (equals: unknown, field = 'kind') => sourceAt('customer', map(({ links }) => { links['invoice-customer'].when = { field, equals } }), { link: 'invoice-customer' })!.only
    expect([only('credit note'), only("o'neill' or 1=1 --"), only(true, 'paid'), only(3)]).toEqual(["kind = 'credit note'", "kind = 'o''neill'' or 1=1 --'", 'paid = true', 'kind = 3'])
    // the condition is about the other side, whose rows nobody has here
    expect(around(({ links }) => { const link = links['invoice-customer']; Object.assign(link, { from: link.to, to: link.from, when: { field: 'kind', equals: 'x' } }) }).links).toEqual(['order-account'])
  })
  test('is left out where the link is about another thing or another field, where it takes several fields, and where nobody may ask the object', () => {
    for (const change of [
      (link: any) => { link.to = { thing: 'product' } }, (link: any) => { link.to = { thing: 'customer', fields: ['name'] } }, (link: any) => { link.from.fields = ['customer', 'kind'] },
      (link: any) => { link.to = { object: 'account', fields: ['name'] } }, (link: any) => { link.to = { object: 'order', fields: ['id'] } }, (link: any) => { link.from = { object: 'gone', fields: ['x'] } },
    ]) expect(around(({ links }) => change(links['invoice-customer'])).links).toEqual(['order-account'])
    expect(around(({ objects }) => { delete objects.invoice.questions }).links).toEqual(['order-account'])
    expect(around(({ objects }) => { objects.invoice.fields.customer.agents_may = 'never' }).links).toEqual(['order-account'])
    expect(around((made) => { delete made.links })).toEqual({ parts: ['crm', 'erp'], links: [] })
    expect(sourceAt('customer', map(), { link: 'toString' })).toBeNull()
  })
  test('of a list that is a part of the thing itself is none', () => {
    expect(around(({ links }) => { links.same = { title: 'is', from: { object: 'debtor', fields: ['kunnr'] }, to: { object: 'account', fields: ['no'] } } }).links).not.toContain('same')
  })
})

test('the fields of a row are those that agents may show, and an amount goes with its currency', () => {
  const amount = { type: 'string', format: 'decimal', currency_field: 'money', agents_may: ['show'] }
  const fields = (money: unknown) => shownOf({ fields: { id: text(), secret: text({ agents_may: 'never' }), joined: text({ agents_may: ['join'] }), none: { type: 'string' }, net: amount, money } } as never)
  expect(fields(text())).toEqual(['id', 'net', 'money'])
  expect(fields(text({ agents_may: ['group'] }))).toEqual(['id'])
})
