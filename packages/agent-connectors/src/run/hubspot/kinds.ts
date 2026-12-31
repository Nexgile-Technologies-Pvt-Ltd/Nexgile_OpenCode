/**
 * The kinds of records: those that HubSpot has by itself, and those that a company has made, with the properties of each.
 *
 * - The numbers of the kinds: https://developers.hubspot.com/docs/api-reference/latest/crm/understanding-the-crm
 * - The company's own: https://developers.hubspot.com/docs/api-reference/latest/crm/objects/schemas/guide
 * - The properties: https://developers.hubspot.com/docs/api-reference/latest/crm/properties/guide
 */
import { BadInput } from '../../calls/fill.ts'
import type { Json } from '../../json.ts'
import { fieldNameOf } from '../../names.ts'
import { isText } from '../common.ts'
import { type FieldType, noKind, type RecordField, type RecordKind } from '../fields.ts'
import type { AppFunction, FieldReader, PrepareParts } from '../index.ts'
import { type Asks, HUBSPOT_MARK, type Kind } from './shared.ts'

export const KINDS: readonly Kind[] = [
  { one: 'contact', many: 'contacts', title: 'Contact', fields: { mail: 'email', firstName: 'firstname', lastName: 'lastname', phone: 'phone', jobTitle: 'jobtitle', stage: 'lifecyclestage', owner: 'hubspot_owner_id' }, changed: 'lastmodifieddate', belongsTo: { company: 1 } },
  { one: 'company', many: 'companies', title: 'Company', fields: { name: 'name', domain: 'domain', phone: 'phone', city: 'city', country: 'country', about: 'description', owner: 'hubspot_owner_id' }, changed: 'hs_lastmodifieddate', belongsTo: {} },
  { one: 'deal', many: 'deals', title: 'Deal', fields: { name: 'dealname', amount: 'amount', stage: 'dealstage', pipeline: 'pipeline', closesAt: 'closedate', about: 'description', owner: 'hubspot_owner_id' }, changed: 'hs_lastmodifieddate', belongsTo: { contact: 3, company: 5 } },
  { one: 'ticket', many: 'tickets', title: 'Ticket', fields: { subject: 'subject', text: 'content', stage: 'hs_pipeline_stage', pipeline: 'hs_pipeline', priority: 'hs_ticket_priority', owner: 'hubspot_owner_id' }, changed: 'hs_lastmodifieddate', belongsTo: { contact: 16, company: 26 } },
]

/** `named`: the properties of which the name of a record is made. */
interface Standard { object: string; title: string; number: string; named: readonly string[] }
const HERE: readonly Standard[] = [
  { object: 'contacts', title: 'Contact', number: '0-1', named: ['firstname', 'lastname', 'email'] },
  { object: 'companies', title: 'Company', number: '0-2', named: ['name', 'domain'] },
  { object: 'deals', title: 'Deal', number: '0-3', named: ['dealname'] },
  { object: 'tickets', title: 'Ticket', number: '0-5', named: ['subject'] },
  { object: 'products', title: 'Product', number: '0-7', named: ['name'] },
  { object: 'line_items', title: 'Line item', number: '0-8', named: ['name'] },
  { object: 'quotes', title: 'Quote', number: '0-14', named: ['hs_title'] },
  { object: 'leads', title: 'Lead', number: '0-136', named: ['hs_lead_name'] },
  { object: 'orders', title: 'Order', number: '0-123', named: ['hs_order_name'] },
  { object: 'invoices', title: 'Invoice', number: '0-53', named: ['hs_number'] },
  { object: 'services', title: 'Service', number: '0-162', named: ['hs_name'] },
  { object: 'appointments', title: 'Appointment', number: '0-421', named: ['hs_appointment_name'] },
  { object: 'courses', title: 'Course', number: '0-410', named: ['hs_course_name'] },
  { object: 'listings', title: 'Listing', number: '0-420', named: ['hs_name'] },
  { object: 'projects', title: 'Project', number: '0-970', named: ['hs_name'] },
  { object: 'calls', title: 'Call', number: '0-48', named: ['hs_call_title'] },
  { object: 'emails', title: 'Email', number: '0-49', named: ['hs_email_subject'] },
  { object: 'meetings', title: 'Meeting', number: '0-47', named: ['hs_meeting_title'] },
  { object: 'tasks', title: 'Task', number: '0-27', named: ['hs_task_subject'] },
  { object: 'notes', title: 'Note', number: '0-46', named: ['hs_note_body'] },
  { object: 'feedback_submissions', title: 'Feedback', number: '0-19', named: ['hs_survey_name'] },
]
/** The company's own kind of record says itself which property is its name. */
export interface OwnKind { number: string; name: string; full: string; title: string; about: string | null; shown: string | null }

/** `2-3465404`, `p1234567_machine` or a word such as `contacts`: what HubSpot takes in an address. */
const OBJECT = /^(?:\d{1,3}-\d{1,20}|p\d{1,20}_[a-z0-9_]{1,100}|[a-z][a-z0-9_]{1,100})$/
/** The kind of record that an input names, as HubSpot calls it in an address. */
export function objectOf(value: Json | undefined, what = 'object'): string {
  const said = typeof value === 'string' ? value.trim() : ''
  const found = HERE.find(({ object, number, title }) => [object, number].includes(said) || title.toLowerCase() === said.toLowerCase())
  if (found) return found.object
  if (!OBJECT.test(said)) throw new BadInput(`"${what}" has to be a kind of record as HubSpot calls it, such as contacts or 2-3465404. "list-kinds-of-object" says which there are.`)
  return said
}
export const titleOf = (object: string): string => HERE.find((one) => one.object === object)?.title ?? object
/** The property with the time of the last change. */
export const changedIn = (object: string): string => (object === 'contacts' ? 'lastmodifieddate' : 'hs_lastmodifieddate')

/** Null: the account may not see them, or the plan of the account has none. */
export async function ownKinds({ ask }: Asks): Promise<OwnKind[] | null> {
  const { status, value } = await ask({ method: 'GET', path: '/crm-object-schemas/2026-09/schemas', query: { includePropertyDefinitions: false, includeAssociationDefinitions: false } }, {}, { takes: [403] })
  if (status === 403) return null
  const { results } = value as unknown as { results: Array<{ name: string; fullyQualifiedName: string; objectTypeId: string; labels?: { singular?: string }; description?: string; primaryDisplayProperty?: string; archived?: boolean }> }
  return results.filter(({ archived }) => archived !== true).map(({ name, fullyQualifiedName: full, objectTypeId: number, labels, description, primaryDisplayProperty }) => ({ number, name, full, title: labels?.singular || name, about: description || null, shown: primaryDisplayProperty || null }))
}
/** The properties that make the name of a record of this kind. */
export async function namedBy(parts: Asks, object: string): Promise<readonly string[]> {
  const found = HERE.find((one) => one.object === object)
  if (found) return found.named
  const own = (await ownKinds(parts))?.find(({ number, name, full }) => [number, name, full].includes(object))
  return own?.shown ? [own.shown] : []
}
/** What people call a record. A contact has two names, or only an address. */
export function nameFrom(values: Readonly<Record<string, string | null>>, named: readonly string[]): string | null {
  const [first, second, last] = named.map((name) => values[name]?.trim() || null)
  if (named.length < 3) return first ?? second ?? null
  return [first, second].filter(Boolean).join(' ') || (last ?? null)
}

const listKinds: AppFunction = async (parts) => {
  const own = await ownKinds(parts)
  if (own === null) parts.note('The account of the connection may not read which kinds of records the company has made. Only those that HubSpot has by itself are here.')
  return { kinds: [...(own ?? []).map(({ number, title, about }) => ({ object: number, title, about, isOwn: true })), ...(parts.input.onlyOwn === true ? [] : HERE.map(({ object, title }) => ({ object, title, about: null, isOwn: false })))] }
}
export const RUN: Readonly<Record<string, AppFunction>> = { 'list-kinds-of-object': listKinds }

// ── The properties of a kind ──────────────────────────────────────────────────────────────────

export interface Property {
  name: string
  label: string
  type: string
  fieldType: string
  groupName?: string
  description?: string
  options?: Array<{ label: string; value: string; displayOrder?: number; hidden?: boolean; description?: string }>
  hidden?: boolean
  archived?: boolean
  calculated?: boolean
  hubspotDefined?: boolean
  hasUniqueValue?: boolean
  createdAt?: string
  modificationMetadata?: { readOnlyValue?: boolean; readOnlyDefinition?: boolean; archivable?: boolean }
}
const TYPES: Readonly<Record<string, FieldType>> = { string: 'text', phone_number: 'text', number: 'decimal', bool: 'boolean', date: 'date', datetime: 'date-time', enumeration: 'choice' }

export async function propertiesOf({ ask }: Pick<PrepareParts, 'ask'>, object: string): Promise<Property[]> {
  // for a kind that is not there, it says that it cannot tell what is meant
  const { status, value } = await ask({ method: 'GET', path: '/crm/properties/2026-09/{object}' }, { object }, { takes: [400, 404] })
  if (status >= 400) throw noKind('HubSpot', object)
  const all = (value as unknown as { results: Property[] }).results.filter(({ archived }) => archived !== true)
  // those of the company come first: hundreds of others are there too
  return [...all.filter(({ hubspotDefined }) => hubspotDefined !== true), ...all.filter(({ hubspotDefined }) => hubspotDefined === true)]
}
export const FIELDS: FieldReader = {
  async kinds(parts) {
    return [...HERE.map(({ object, title }) => ({ kind: object, title })), ...((await ownKinds(parts)) ?? []).map(({ number, title }) => ({ kind: number, title }))]
  },
  async of(kind, parts): Promise<RecordKind> {
    if (!OBJECT.test(kind)) throw noKind('HubSpot', kind)
    const all = (await propertiesOf(parts, kind)).filter(({ name, hidden, hasUniqueValue }) => (name === HUBSPOT_MARK ? hasUniqueValue === true : hidden !== true))
    return { kind, title: titleOf(kind), fields: all.map(fieldOf) }
  },
}

/** What a property holds. One for choices without any holds what stands in another place, as the colleagues do. */
export function kindOfProperty({ type, fieldType, options = [] }: Property): FieldType {
  const known = TYPES[type] ?? 'other'
  return known !== 'choice' ? known : options.every(({ hidden }) => hidden === true) ? 'text' : fieldType === 'checkbox' ? 'choices' : 'choice'
}
function fieldOf(property: Property): RecordField {
  const { name, label, type, description, options = [], calculated, modificationMetadata } = property
  const kind = kindOfProperty(property)
  const safe = isText(name) ? fieldNameOf(name) : ''
  return {
    name: safe, ...(safe !== name && { key: name }), title: label, type: kind,
    ...((kind === 'choice' || kind === 'choices') && { choices: options.filter(({ hidden }) => hidden !== true).map(({ value, label: title }) => ({ value, title })) }),
    ...(kind === 'text' && type === 'string' && { most: 65_536 }),
    ...((calculated === true || modificationMetadata?.readOnlyValue === true || name === HUBSPOT_MARK) && { isFixed: true as const }),
    ...(typeof description === 'string' && description !== '' && description !== label && { about: description }),
  }
}
