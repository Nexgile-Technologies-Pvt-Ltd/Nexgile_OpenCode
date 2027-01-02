/** The made-up company of the tests in `agent-spec/src/meanings/across`, with the same tables: a CRM, an ERP and a support desk, with orders and lines, claims, rates and targets. */
import { ObjectSchema, type BusinessObject, type Link, type MapThing, type PackageNumber } from '@nexgile/agent-spec/schema'
import type { MapForNumbers } from '@nexgile/agent-spec/meanings'

const head = { state: 'approved', owner: 'role:finance', valid: { from: '2026-01-01', until: null }, source: { kind: 'person', ref: 'finance' } } as const
type Field = Record<string, unknown>
const text = (more: Field = {}): Field => ({ type: 'string', agents_may: ['show', 'group', 'join'], ...more })
const day = (more: Field = {}): Field => text({ format: 'date', ...more })
const amount = (more: Field = {}): Field => ({ type: 'string', format: 'decimal', agents_may: ['show', 'add_up'], ...more })
const whole = (more: Field = {}): Field => ({ type: 'integer', agents_may: ['show', 'group', 'add_up'], ...more })

const title = (id: string): string => `${id[0]!.toUpperCase()}${id.slice(1).replaceAll('-', ' ')}s`
export const object = (id: string, connection: string, key: string[], fields: Record<string, Field>, more: Record<string, unknown> = {}): BusinessObject =>
  ObjectSchema.parse({ ...head, id, title: title(id), table: id.replaceAll('-', '_'), key, fields, questions: { connection, rows: [{ who: 'role:sales', all: true }] }, ...more })
export const number = (id: string, more: Partial<PackageNumber>): PackageNumber => ({ ...head, id, title: title(id), formula: 'count()', ...more }) as PackageNumber
type Side = string | { thing: string }
/** `link('a-b', 'a', 'b_no', 'b', 'no')`: a row of `a` leads to one of `b`. */
export const link = (id: string, from: string, field: string, to: Side, toField?: string, many: Link['many'] = 'from'): Link =>
  ({ ...head, id, title: id, from: { object: from, fields: [field] }, to: typeof to === 'string' ? { object: to, fields: [toField!] } : to, many }) as Link
export const thing = (id: string, parts: MapThing['in'], more: Partial<MapThing> = {}): MapThing => ({ ...head, id, title: title(id), in: parts, ...more }) as MapThing

const byId = <T extends { id: string }>(...all: T[]): Record<string, T> => Object.fromEntries(all.map((one) => [one.id, one]))

export const company = (): { [K in Exclude<keyof MapForNumbers, 'matches' | 'words'>]: Record<string, MapForNumbers[K][string]> } => ({
  objects: byId(
    object('account', 'crm', ['account_no'], { account_no: text(), region: text(), country: text(), is_test: { type: 'boolean', agents_may: ['show', 'group'] }, since: day(), note: text({ agents_may: 'never' }) }),
    object('buyer', 'erp', ['buyer_no'], { buyer_no: text(), country: text(), credit: amount({ currency: 'EUR' }), changed_on: day({ nullable: true }) }),
    object('order', 'erp', ['order_no'], {
      order_no: text({ agents_may: ['show', 'join'] }), buyer_no: text(), ordered_on: day(), sent_on: day({ nullable: true }), state: text({ enum: ['open', 'done', 'cancelled'] }), channel: text({ enum: ['web', 'shop'] }),
      currency: text({ enum: ['EUR', 'USD'] }), net_amount: amount({ currency_field: 'currency' }), shipping: amount({ currency: 'EUR' }), weight: amount(),
    }),
    object('order-line', 'erp', ['order_no', 'line_no'], { order_no: text(), line_no: whole(), product_no: text(), pieces: whole(), net_amount: amount({ currency_field: 'order.currency' }) }),
    object('article', 'erp', ['product_no'], { product_no: text(), group: text(), cost: amount({ currency: 'EUR' }) }),
    object('letter', 'support', ['id'], { id: whole(), claim_no: whole({ agents_may: ['show', 'group', 'join'] }), client_ref: text(), order_ref: text({ nullable: true }), reason: text(), written_at: text({ format: 'date-time' }), stars: whole({ nullable: true }) }, { questions: { connection: 'support', rows: [{ who: 'role:sales', all: true }], time_zone: 'Europe/Berlin' } }),
    object('rate', 'erp', ['month', 'currency'], { month: day(), currency: text(), euros: amount(), kind: text({ enum: ['M', 'B'] }) }, { rates: { currency: 'currency', since: 'month', rate: 'euros', into: 'EUR', where: 'kind == "M"' } }),
    object('target', 'warehouse', ['month', 'region'], { month: day(), region: text(), euros: amount({ currency: 'EUR' }) }),
  ),
  things: byId(
    thing('customer', { crm: { object: 'account', key: 'account_no' }, erp: { object: 'buyer', key: 'buyer_no' } }, { leading: 'crm', leads: { country: 'erp' } }),
    thing('order', { erp: { object: 'order', key: 'order_no' } }),
    thing('product', { erp: { object: 'article', key: 'product_no' } }),
    thing('claim', { support: { object: 'letter', key: 'claim_no' } }),
  ),
  links: byId(
    link('order-buyer', 'order', 'buyer_no', 'buyer', 'buyer_no'),
    link('line-order', 'order-line', 'order_no', 'order', 'order_no'),
    link('line-article', 'order-line', 'product_no', 'article', 'product_no'),
    link('letter-customer', 'letter', 'client_ref', { thing: 'customer' }),
    link('letter-order', 'letter', 'order_ref', { thing: 'order' }),
  ),
  numbers: byId(
    number('orders', { title: 'Orders', thing: 'order', formula: 'count()', where: 'state != "cancelled"', day: 'ordered_on' }),
    number('claims', { title: 'Claims', thing: 'claim', formula: 'count()', day: 'written_at' }),
    number('claims-per-thousand', { title: 'Claims for each 1,000 orders', thing: 'customer', formula: '1000 * claims / orders' }),
    number('turnover', { title: 'Turnover', thing: 'order', formula: 'sum(net_amount)', where: 'state != "cancelled"', unit: 'EUR', day: 'ordered_on', rates: { object: 'rate' } }),
  ),
})
