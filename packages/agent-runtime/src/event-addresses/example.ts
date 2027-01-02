/** A made-up message with which somebody can try an address, as the other system would send it (FLW-2, #2063). */
import { NUMBER_EXAMPLES } from '@nexgile/agent-spec/checked-numbers'
import type { AgentPackage, DataSchema } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject } from '../contracts/json.ts'
import type { EventAddress, Sign, SignForm } from './setting.ts'
import { placeOfAddress } from './key.ts'
import { placeInBody, readPlace } from './place.ts'

export interface MadeUpMessage {
  /** The name of what happened, for a system that sends it in a header. */
  event: string
  contentType: 'application/json' | 'text/xml'
  /** Every value of the run stands where the setting looks for it. */
  body: string
}

/** `id`: each example is an event of its own, because one that was here before starts nothing. */
export function madeUpMessage(pkg: AgentPackage, key: string, address: EventAddress, id = `example-${crypto.randomUUID().slice(0, 8)}`): MadeUpMessage | null {
  const { workflow } = placeOfAddress(key)
  if (!Object.hasOwn(pkg.workflows, workflow)) return null
  const fields = pkg.workflows[workflow]!.input.properties as Readonly<Record<string, DataSchema>>
  const { sign, take, input } = address
  const { form } = sign
  const event = take?.[0]?.replace(/\*$/, 'example') ?? (form === 'salesforce' ? 'Order' : 'example')
  // without a mapping, each value stands below its own name, and every other name in the message is one too many
  const from = input
    ? Object.entries(input).flatMap(([name, given]) => ('from' in given && given.from.startsWith('body') && Object.hasOwn(fields, name) ? [[given.from, fields[name]!] as const] : []))
    : Object.entries(fields).map(([name, field]) => [placeInBody([name]), field] as const)
  const hasNames = input !== undefined || take !== undefined || form === 'salesforce' || form === 'graph'
  const named = [...((hasNames && NAMED[form]?.(event, id, sign)) || []), [address.event, event] as const, [address.id, id] as const]
  const body: JsonObject = {}
  for (const [place, field] of from) put(body, place, valueFor(field, id))
  for (const [place, value] of named) if (place?.startsWith('body') && from.every(([one, field]) => one !== place || takesAnyText(field))) put(body, place, value)
  if (form === 'salesforce') return { event, contentType: 'text/xml', body: envelopeOf(body) }
  return { event, contentType: 'application/json', body: JSON.stringify(form === 'graph' ? { value: [body] } : body, null, 2) }
}
/** The name or the id of an event can stand there. */
const takesAnyText = (field: DataSchema): boolean => field.type === 'string' && !field.enum && field.format === undefined && (field.maxLength ?? 100) >= 16

/** Where a system writes the name and the id of an event into the message itself. */
const NAMED: Partial<Record<SignForm, (event: string, id: string, sign: Sign) => Array<readonly [string, Json]>>> = {
  standard: (event) => [['body.type', event]],
  github: (event) => (event.includes('.') ? [['body.action', behindDot(event)]] : []),
  gitlab: (event) => [['body.object_kind', event.split('.')[0]!], ...(event.includes('.') ? [['body.object_attributes.action', behindDot(event)] as const] : [])],
  jira: (event) => [['body.webhookEvent', event]],
  slack: (event, id) => [['body.type', 'event_callback'], ['body.event_id', id], ['body.event.type', event]],
  stripe: (event, id) => [['body.id', id], ['body.type', event]],
  graph: (event, id) => [
    ['body.id', id], ['body.changeType', behindDot(event)],
    ...(event.includes('.') ? [['body.resourceData["@odata.type"]', `#Microsoft.Graph.${event[0]!.toUpperCase()}${event.split('.')[0]!.slice(1)}`] as const] : []),
  ],
  salesforce: (event, id, sign) => [['body.OrganizationId', sign.form === 'salesforce' ? sign.organization : ''], ['body.Notification.Id', id], ['body.Notification.sObject._type', `sf:${event}`]],
}
/** `opened` of `issues.opened`, and of a name without a dot the name. */
const behindDot = (event: string): string => event.slice(event.indexOf('.') + 1)

/** Salesforce sends SOAP. */
function envelopeOf(body: JsonObject): string {
  const lines = Object.entries(body).map(([name, value]) => xmlOf(name, value, '      ')).join('')
  return `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:sf="urn:sobject.enterprise.soap.sforce.com">
  <soapenv:Body>
    <notifications xmlns="http://soap.sforce.com/2005/09/outbound">
${lines}    </notifications>
  </soapenv:Body>
</soapenv:Envelope>`
}
/** A name of an attribute begins with "_", as in the places of a message. */
function xmlOf(name: string, value: Json, deep: string): string {
  if (!/^[A-Za-z][\w.-]*$/.test(name)) return ''
  if (Array.isArray(value)) return value.map((one) => xmlOf(name, one, deep)).join('')
  if (typeof value !== 'object' || value === null) return `${deep}<${name}>${escaped(value === null ? '' : String(value))}</${name}>\n`
  const { _type: type, ...parts } = value
  const inside = Object.entries(parts).map(([part, one]) => xmlOf(part, one as Json, `${deep}  `)).join('')
  return `${deep}<${name}${typeof type === 'string' ? ` xsi:type="${escaped(type)}"` : ''}>\n${inside}${deep}</${name}>\n`
}
const escaped = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

function put(body: JsonObject, from: string, value: Json): void {
  const place = readPlace(from)
  if (place?.of !== 'body' || place.way.length === 0) return
  let at: JsonObject | Json[] = body
  for (const [index, step] of place.way.entries()) {
    const isLast = index === place.way.length - 1
    const holder = at as Record<string | number, Json>
    if (Array.isArray(at) && typeof step === 'number') while (at.length < Math.min(step, 20)) at.push(null)
    const there = Object.hasOwn(holder, step) ? holder[step]! : null
    if (isLast) {
      if (there === null || typeof there !== 'object') Object.defineProperty(holder, step, { value, enumerable: true, configurable: true, writable: true })
      return
    }
    if (typeof there !== 'object' || there === null) Object.defineProperty(holder, step, { value: typeof place.way[index + 1] === 'number' ? [] : {}, enumerable: true, configurable: true, writable: true })
    at = holder[step] as JsonObject | Json[]
  }
}

/** `id`: a text is that of the example, because the case of a run is often one of its values, and the same case has no second run. */
function valueFor(schema: DataSchema, id: string): Json {
  if (schema.nullable && schema.type !== 'object') return null
  switch (schema.type) {
    case 'string':
      if (schema.enum) return schema.enum[0]!
      switch (schema.format) {
        case 'decimal': return schema.minimum ?? '1.00'
        case 'date': return '2027-01-11'
        case 'date-time': return '2027-01-11T09:12:00Z'
        case 'time': return '09:12:00'
        case 'email': return 'somebody@example.test'
        case 'uri': return 'https://example.test/'
        case 'iban': case 'bic': case 'routing-number': case 'vat-id': case 'gtin': return NUMBER_EXAMPLES[schema.format]
        default: return id.slice(-(schema.maxLength ?? id.length) || id.length).padEnd(schema.minLength ?? 0, 'x')
      }
    case 'integer': return schema.enum?.[0] ?? schema.minimum ?? Math.min(1, schema.maximum ?? 1)
    case 'boolean': return true
    case 'array': return Array.from({ length: Math.max(schema.minItems ?? 0, 1) }, () => valueFor(schema.items, id)).slice(0, Math.max(1, schema.maxItems ?? 1))
    case 'object': return Object.fromEntries(Object.entries(schema.properties).map(([name, one]) => [name, valueFor(one, id)]))
  }
}
