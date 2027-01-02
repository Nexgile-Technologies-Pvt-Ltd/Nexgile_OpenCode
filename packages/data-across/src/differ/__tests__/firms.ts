/** Customers in three systems that do not say the same: what the map says of them, and the rows. */
import type { AskableTable, MapEntries } from '@nexgile/agent-spec/asked'
import { LinkSchema, MapThingSchema, NumberSchema, ObjectSchema } from '@nexgile/agent-spec/schema'
import type { Row } from '../../join/index.ts'
import { MadeUpSources } from '../../run/__tests__/made-up-sources.ts'

const head = { state: 'approved' as const, source: { kind: 'person' as const, ref: 'person:owner@acme.test' }, owner: 'person:owner@acme.test', valid: { from: '2026-01-01', until: null } }
const show = ['show', 'group', 'join'] as const
const text = { type: 'string', agents_may: show }
const object = (id: string, title: string, connection: string, key: string[], fields: Record<string, object>, zone?: string) =>
  ObjectSchema.parse({ id, title, table: `main.${id}`, key, fields, questions: { connection, rows: [{ who: 'role:boss', all: true }], ...(zone && { time_zone: zone }) }, ...head })
const money = (currency: string) => ({ type: 'string', format: 'decimal', currency, title: 'Credit limit', agents_may: ['show', 'add_up'] })
export const OBJECTS = {
  account: object('account', 'Account', 'crm', ['no'], { no: text, name: { ...text, title: 'Name' }, country: { ...text, title: 'Country' }, in_charge: { ...text, title: 'Person in charge', personal: true }, since: { type: 'string', format: 'date', title: 'Since', agents_may: show }, secret: { ...text, title: 'Secret' } }),
  debtor: object('debtor', 'Debtor', 'erp', ['kunnr'], { kunnr: text, new_no: text, name1: { ...text, column: 'name1' }, country: { ...text, title: 'Country' }, in_charge: { ...text, title: 'Person in charge' }, credit_limit: money('EUR'), stock: { type: 'integer', unit_field: 'meins', title: 'In store', agents_may: show }, meins: text, created: { type: 'string', format: 'date-time', title: 'Since', agents_may: show }, secret: { ...text, title: 'Secret', agents_may: 'never' } }, 'Europe/Berlin'),
  shopper: object('shopper', 'Shopper', 'shop', ['id'], { id: { type: 'integer', agents_may: show }, customer: text, country: text, credit_limit: { type: 'string', format: 'decimal', currency_field: 'currency', agents_may: ['show', 'add_up'] }, currency: text, stock: { type: 'string', format: 'decimal', unit_field: 'uom', agents_may: show }, uom: text }),
  invoice: object('invoice', 'Invoice', 'erp', ['no'], { no: text, kunnr: text, amount: money('EUR') }),
}
const customer = (more: object = {}) => MapThingSchema.parse({
  id: 'customer', title: 'Customer', leading: 'crm', leads: { name: 'crm', country: 'erp', credit_limit: 'erp' }, ...head,
  in: {
    crm: { object: 'account', key: 'no', strip: 'C-', zeros: 'none' }, erp: { object: 'debtor', key: 'kunnr', zeros: 'none', fields: { name: 'name1', since: 'created' } },
    shop: { object: 'shopper', key: 'customer', only: 'digits', zeros: 'none' },
  }, ...more,
})
export const mapWith = (thing: object): MapEntries => ({
  objects: OBJECTS, things: { customer: customer(thing) }, examples: {},
  links: { 'invoice-debtor': LinkSchema.parse({ id: 'invoice-debtor', title: 'is for', from: { object: 'invoice', fields: ['kunnr'] }, to: { object: 'debtor', fields: ['kunnr'] }, many: 'from', ...head }) },
  numbers: { limits: NumberSchema.parse({ id: 'limits', title: 'Limits', object: 'debtor', formula: 'sum(credit_limit)', ...head }) },
})

export const ACCOUNTS: Array<Record<string, string>> = [
  { no: 'C-0001', name: 'Nordwerk GmbH', country: 'DE', in_charge: 'Berg', since: '2020-03-01', secret: 'a' }, { no: 'C-0002', name: 'Lind AG', country: 'FR', in_charge: 'Lind', since: '2021-05-05', secret: 'b' },
  { no: 'C-0003', name: 'Kern KG', country: 'PL', in_charge: 'Kern' }, { no: 'C-0004', name: 'Only here' },
]
export const DEBTORS: Array<Record<string, string>> = [
  { kunnr: '0001', name1: 'NORDWERK GMBH', country: 'DE', in_charge: 'Lind', credit_limit: '1000', stock: '12', meins: 'KGM', created: '2020-02-29 23:30', secret: 'x' }, { kunnr: '0002', name1: 'Lind & Söhne AG', country: 'DE', in_charge: 'Lind', credit_limit: '20', stock: '12', meins: 'KGM', created: '2021-05-07 08:00' },
  { kunnr: '0003', name1: 'Kern KG', in_charge: 'Kern', credit_limit: '5' },
]
export const SHOPPERS: Array<Record<string, string>> = [{ id: '1', customer: 'c1', country: 'DE', credit_limit: '900', currency: 'EUR', stock: '13.0', uom: 'kg' }, { id: '2', customer: 'c2', country: 'AT', credit_limit: '20', currency: 'USD', stock: '12', uom: 'pcs' }, { id: '3', customer: 'c3', country: 'AT', credit_limit: '5', currency: 'EUR' }]
const INVOICES = [{ no: '1', kunnr: '0001', amount: '10' }, { no: '2', kunnr: '0001', amount: '5' }, { no: '3', kunnr: '0002', amount: '7' }]
const rowsOf = (id: keyof typeof OBJECTS, all: Array<Record<string, string>>) => ({ id, fields: OBJECTS[id].fields as AskableTable['fields'], rows: all.map((one): Row => Object.keys(OBJECTS[id].fields).map((name) => one[name] ?? null)) })
export const made = (more: { accounts?: Array<Record<string, string>>; debtors?: Array<Record<string, string>> } = {}) => MadeUpSources.with([rowsOf('account', more.accounts ?? ACCOUNTS), rowsOf('debtor', more.debtors ?? DEBTORS), rowsOf('shopper', SHOPPERS), rowsOf('invoice', INVOICES)])
