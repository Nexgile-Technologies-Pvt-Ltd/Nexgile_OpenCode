/**
 * The package of a sales team that works in HubSpot (ACT-7), for tests with a whole program: a deal that was won becomes a shared quote, a table brings a
 * thousand contacts up to date, a newsletter goes to those who want it, and a person is forgotten.
 */
import type { FakeApps } from '../../../../infra/dev/fake-apps.ts'
import { deskToken } from '../../../../infra/dev/fake-apps/desk.ts'
import { type Decided, entry, filesOfOffice, FREE } from './google-office.ts'

export const [NUMBER, NAME] = [{ type: 'string', maxLength: 30 }, { type: 'string', maxLength: 100 }]
/** An entry of the business map that is about this object: what an action rests on are the reads of its own object. */
export function hub(object: string, id: string, action: string, title: string, more: Partial<Decided> = {}): [path: string, text: string] {
  const [path, text] = entry(id, { app: 'hubspot', values: {}, limit: 200, action, title, ...more })
  return [path, JSON.stringify({ ...JSON.parse(text), object })]
}
const object = (id: string, title: string): [path: string, text: string] => [`ontology/objects/${id}.yaml`, JSON.stringify({
  id, title, description: `${title} in HubSpot.`, key: [id], fields: { [id]: { type: 'string' } }, source: { kind: 'service', ref: 'hubspot' }, valid: { from: '2026-01-01', until: null }, state: 'approved', owner: 'role:shop-lead',
})]
/** A change that nobody has to say yes to because of the package, and that nothing takes back. */
export const back = (key: string[], check: object) => ({ key, ...FREE, check: { late: '90s', ...check } })
export const free = (key: string[], check: object) => ({ ...back(key, check), effect: 'final', undo: null })

export const step = (id: string, title: string, more: object) => ({ id, title, ...more })
export const doing = (id: string, title: string, input: object) => step(id, title, { kind: 'action', action: id, with: input, on_failure: 'stop' })
export const workflow = (id: string, title: string, key: string, fields: Record<string, object>, steps: object[], more: object = {}): [string, string] => [`workflows/${id}.yaml`, JSON.stringify({
  id, title, time_zone: 'Europe/Berlin', case: { key }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { type: 'object', properties: fields, required: Object.keys(fields) }, steps, deadline: '1d', ...more,
})]
export const hubFiles = (...own: Array<[path: string, text: string]>): Record<string, string> => filesOfOffice({ hubspot: { kind: 'app', app: 'hubspot', title: 'HubSpot', access: 'itself' } },
  ...['deal', 'product', 'quote', 'call', 'contact', 'email', 'ticket'].map((id) => object(id, id[0]!.toUpperCase() + id.slice(1))), ...own)

/** One contact with new values for some fields, as `change-many` takes it. */
export const CHANGED = { type: 'array', minItems: 1, maxItems: 1_000, items: { type: 'object', properties: { record: NUMBER, values: { type: 'array', maxItems: 5, items: { type: 'object', properties: { field: NAME, value: NAME }, required: ['field', 'value'] } } }, required: ['record', 'values'] } }
/** What a program sees afterwards of each action. */
export const READS = [
  hub('quote', 'quotes', 'find-quotes', 'Quotes of a deal', { takes: ['deal'] }),
  hub('contact', 'last-changed', 'find-objects', 'Contacts with a level, those that were changed last first', { takes: [], values: { object: 'contacts', conditions: [{ field: 'contract_level', is: 'not_empty' }], sortBy: 'lastmodifieddate', descending: true } }),
  hub('email', 'one-email', 'read-marketing-email', 'One marketing email', { takes: ['email'] }),
  hub('product', 'products', 'find-products', 'Products with this number', { takes: ['number'] }),
  hub('call', 'calls', 'find-events', 'Calls with somebody', { takes: ['contact'], values: { kinds: ['call'] } }),
]
export const HAS_LEVEL = { read: 'last-changed', expect: 'len(merge(${output}, ${input.records}, "record", "both")) > 0' }
export const IS_OUT = { read: 'one-email', with: { email: '${input.email}' }, expect: '${output.state} != "draft"' }

/** The line of the area for the connection, with the token of a private app. */
export const hubLine = ({ url }: Pick<FakeApps, 'url'>, more: object = {}): string =>
  `      hubspot: ${JSON.stringify({ kind: 'app', settings: { app: 'hubspot', sign_in: 'key', made_up: url, ...more }, secret: { env: 'HUBSPOT_TOKEN' }, test: true })}`
export const HUB_KEY = { HUBSPOT_TOKEN: deskToken('hubspot', 'mia') }
