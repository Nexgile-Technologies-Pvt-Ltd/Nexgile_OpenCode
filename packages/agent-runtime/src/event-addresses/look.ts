/** What would come of the setting of an address before somebody saves it, and of a message that has come: which event, whether it is taken, and what the run gets (FLW-2, #2063). */
import { evaluate } from '@nexgile/agent-spec/expr'
import { type AgentPackage, checkData, type DataSchema, fitData } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject } from '../contracts/json.ts'
import { nameOfCase } from '../interpreter/index.ts'
import { checkedStart, triggerOf } from '../triggers/checked-start.ts'
import { whyNotByEvent } from '../triggers/rows.ts'
import { eventsIn, isTaken, type Message } from './forms.ts'
import { inputOf, placeOfField } from './input.ts'
import { readPlace } from './place.ts'
import type { EventAddress } from './setting.ts'
import { isOwnAddress, placeOfAddress } from './key.ts'

export interface AddressProblem {
  /** In the value of the setting. */
  path: Array<string | number>
  message: string
}
/** One event of a message, read with this setting. */
export interface EventLook {
  names: string[]
  id: string | null
  isHello: boolean
  isTaken: boolean
  /** What the run gets. Null: the event is not taken. */
  input: Json
  /** Why it does not fit the workflow: the value of the run, and where it comes from. */
  problems: Array<{ field: string; place: string | null; code: string; message: string }>
  /** Null: something is wrong, or the key is empty. */
  caseKey: string | null
}

const WHY = {
  no_such_workflow: 'No active release of this area has this workflow.',
  needs_person: 'This workflow works in the name of a person, and an event has none.',
}

/** What stands in the way of this setting. A release that is not there yet is no mistake: the address waits for it, and says so. */
export function problemsOfSetting(pkg: AgentPackage | null, key: string, address: EventAddress): AddressProblem[] {
  const place = placeOfAddress(key)
  const workflow = pkg && Object.hasOwn(pkg.workflows, place.workflow) ? pkg.workflows[place.workflow]! : null
  if (!pkg || !workflow) return [{ path: [], message: WHY.no_such_workflow }]
  if (isOwnAddress(key)) {
    const why = whyNotByEvent(pkg, place.workflow)
    if (why) return [{ path: [], message: WHY[why] }]
  } else if (workflow.triggers.find(({ id }) => id === place.name)?.kind !== 'event') return [{ path: [], message: 'No active release of this area has a start by events of this name.' }]
  const { input } = address
  if (!input) return []
  const problems: AddressProblem[] = []
  for (const [name, given] of Object.entries(input)) {
    const field = Object.hasOwn(workflow.input.properties, name) ? workflow.input.properties[name]! : null
    if (!field) {
      problems.push({ path: ['input', name], message: `is no value of the workflow "${workflow.title}"` })
      continue
    }
    const [way, value] = 'value' in given ? ['value', given.value] : ['or', given.or]
    if (value !== undefined) for (const one of checkData(field, value)) problems.push({ path: ['input', name, way, ...one.path], message: one.message })
  }
  for (const name of workflow.input.required ?? []) if (!Object.hasOwn(input, name)) problems.push({ path: ['input', name], message: 'is needed: every run of this workflow has this value' })
  return problems
}

export function lookAtMessage(pkg: AgentPackage, key: string, address: EventAddress, message: Message, body: Json): EventLook[] {
  const place = placeOfAddress(key)
  const start = checkedStart(pkg, place.workflow)
  const shape = start.workflow.input
  return eventsIn(address.sign, body, message, address).map((event): EventLook => {
    const about = { names: event.names, id: event.id, isHello: event.isHello ?? false, isTaken: event.isHello !== true && isTaken(address.take, event.names) }
    if (!about.isTaken) return { ...about, input: null, problems: [], caseKey: null }
    const made = inputOf(address.input, event, message, shape)
    const fitted = fitData(shape, made)
    if (!fitted.ok) {
      const problems = fitted.problems.map(({ path, code, message }) => ({ field: path.join('.'), place: placeOfField(address.input, path), code, message }))
      return { ...about, input: made, problems, caseKey: null }
    }
    const trigger = triggerOf(start, { id: place.id, kind: 'event', settings: {}, byArea: address as unknown as JsonObject })
    if (address.case === 'each_event') return { ...about, input: fitted.value, problems: [], caseKey: event.id ?? '' }
    const run = { id: '00000000-0000-7000-8000-000000000000', caseId: null, startedAt: '2027-01-01T00:00:00.000Z', timeZone: start.workflow.time_zone }
    const named = trigger && evaluate(trigger.key, { input: fitted.value as JsonObject, run })
    const caseKey = named?.ok ? nameOfCase(named.value) : ''
    const problems = caseKey === '' ? [{ field: '', place: null, code: 'no_case_key', message: 'The key of the case is empty. Give the values that it is made of a place.' }] : []
    return { ...about, input: fitted.value, problems, caseKey: caseKey === '' ? null : caseKey }
  })
}

/** A made-up message with which somebody can try an address: every value of the run stands where the setting looks for it. */
export function madeUpMessage(pkg: AgentPackage, key: string, address: EventAddress): JsonObject {
  const { workflow } = placeOfAddress(key)
  const shape = Object.hasOwn(pkg.workflows, workflow) ? pkg.workflows[workflow]!.input : null
  const body: JsonObject = {}
  if (!shape) return body
  if (!address.input) return valueFor(shape) as JsonObject
  for (const [name, given] of Object.entries(address.input)) {
    if (!('from' in given) || !given.from.startsWith('body') || !Object.hasOwn(shape.properties, name)) continue
    put(body, given.from, valueFor(shape.properties[name]!))
  }
  const { event, id, take } = address
  if (event !== undefined && fitsAnyWord(address, shape.properties, event)) put(body, event, take?.[0]?.replace(/\*$/, 'example') ?? 'example')
  // each example is an event of its own: one that was here before starts nothing
  if (id !== undefined && fitsAnyWord(address, shape.properties, id)) put(body, id, `example-${crypto.randomUUID().slice(0, 8)}`)
  return body
}
/** Nothing of the run comes from this place, or only a value that takes every text. */
const fitsAnyWord = ({ input = {} }: EventAddress, fields: Readonly<Record<string, DataSchema>>, place: string): boolean =>
  Object.entries(input).every(([name, given]) => {
    if (!('from' in given) || given.from !== place) return true
    const field = fields[name]
    return field?.type === 'string' && !field.enum && field.format === undefined && (field.maxLength ?? 100) >= 16
  })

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

function valueFor(schema: DataSchema): Json {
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
        default: return 'x'.repeat(Math.max(schema.minLength ?? 0, 1)).replace(/^x$/, 'example').slice(0, schema.maxLength ?? 100)
      }
    case 'integer': return schema.enum?.[0] ?? schema.minimum ?? Math.min(1, schema.maximum ?? 1)
    case 'boolean': return true
    case 'array': return Array.from({ length: Math.max(schema.minItems ?? 0, 1) }, () => valueFor(schema.items)).slice(0, Math.max(1, schema.maxItems ?? 1))
    case 'object': return Object.fromEntries(Object.entries(schema.properties).map(([name, one]) => [name, valueFor(one)]))
  }
}
