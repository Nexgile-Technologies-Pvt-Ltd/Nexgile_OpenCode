/**
 * The messages of the gRPC interface, made out of the calls (`calls.ts`) and the schemas of the routes behind them, as the API document has them.
 * `scripts/proto.ts` writes them down: as the .proto file for programs, and as the table with which `codec.ts` reads and writes.
 *
 * A field keeps its number and its type for good: `sdks/proto/numbers.json` remembers both, and a change that would break programs of others is
 * refused here.
 */
import { CALLS, type Call, methodPath, OWN_FIELDS } from './calls.ts'
import { camel, ShapeError, snake } from './names.ts'

/** A schema of the API document. */
export interface Schema {
  $ref?: string
  type?: string | string[]
  properties?: Record<string, Schema>
  required?: string[]
  additionalProperties?: boolean | Schema
  items?: Schema
  enum?: unknown[]
  const?: unknown
  anyOf?: Schema[]
  oneOf?: Schema[]
  allOf?: Schema[]
  description?: string
}
interface Parameter { name: string; in: string; required?: boolean; schema: Schema; description?: string }
interface Operation { operationId?: string; parameters?: Parameter[]; requestBody?: { content: Record<string, { schema?: Schema }> }; responses: Record<string, { content?: Record<string, { schema?: Schema }> }> }
export interface ApiDocument { paths: Record<string, Record<string, Operation>>; components?: { schemas?: Record<string, Schema> } }

export const SCALARS = ['string', 'bool', 'int64', 'double', 'bytes'] as const
/** One of `SCALARS`, a well-known type for values of any shape, or the name of a message with a dot in front. */
export type FieldType = (typeof SCALARS)[number] | 'Struct' | 'Value' | `.${string}`

export interface Field {
  /** As in the JSON of REST. */
  name: string
  type: FieldType
  many: 'list' | 'map' | null
  /** Whether it can be seen that it was left out. */
  isOptional: boolean
  /** REST wants it, also when it is null: a call that leaves it out says null. */
  isNullable: boolean
  /** REST wants it. */
  isNeeded: boolean
  /** A list that can be null in REST: a message with `items` stands for it, so that "no list" and "an empty one" stay two things. */
  isWrapped: boolean
  says: string | null
}
export type Messages = Map<string, Map<string, Field>>

const upper = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1)
/** `entries` → `Entry`: what one thing of a list is called. */
function one(name: string): string {
  if (name === 'children') return 'Child'
  if (/ies$/.test(name)) return upper(name.replace(/ies$/, 'y'))
  if (/(ch|sh|x|ss)es$/.test(name)) return upper(name.replace(/es$/, ''))
  return upper(/[^su]s$/.test(name) ? name.slice(0, -1) : name)
}

/** What stays the same for good: for each message its fields with number and type, and for each call what goes in and out. */
export interface Kept {
  messages: Record<string, Record<string, KeptField>>
  calls: Record<string, [request: string, answer: string, kind: string]>
}
/** The third one says why nobody gets this field any more: only then may it go. Its number and its name are never given again. */
export type KeptField = [number: number, type: string, goneBecause?: string]

const typeText = ({ type, many }: Pick<Field, 'type' | 'many'>): string => (many === null ? type : `${many} ${type}`)

/** Shapes that stand in several messages, and what they are called: by the place where they stand first. */
const SHARED: Readonly<Record<string, string>> = {
  'Started.waitsFor': 'LimitWait',
  'Run.startedBy': 'Starter',
  'Run.waitsFor': 'Waiting',
  'Run.names': 'Names',
  'Run.door': 'Door',
  'Run.facts': 'RunFacts',
  'Run.budget': 'LimitWait',
  'Question.sentences': 'SentenceCheck',
  'Question.outside': 'OutsidePerson',
  'Question.outsideRule': 'OutsideRule',
  'Question.run': 'RunOfCase',
  'Question.cameAgain': 'CameAgain',
  'Approval.cameAgain': 'CameAgain',
  'Inbox.Entry.wanted': 'WantedDay',
  'Question.wanted': 'WantedDay',
  'Approval.wanted': 'WantedDay',
  'CameAgain.fields': 'Approval.InputFields',
  'Run.cameAgain': 'CameCount',
  'Answered.problem': 'InputProblem',
  'File.madeBy': 'FileMaker',
  'Found.parts': 'FoundPart',
  'SearchRequest.where': 'Condition',
}

export function shapesOf(api: ApiDocument, kept: Kept): { messages: Messages; requests: Map<Call, string> } {
  const operations = new Map(Object.values(api.paths).flatMap((ways) => Object.values(ways)).filter((o) => o.operationId !== undefined).map((o) => [o.operationId!, o]))
  const messages: Messages = new Map()
  const byShape = new Map<string, string>()

  const whole = (schema: Schema | undefined): Schema => {
    if (!schema) return {}
    if (schema.$ref !== undefined) {
      const found = api.components?.schemas?.[schema.$ref.split('/').at(-1)!]
      if (!found) throw new ShapeError(`${schema.$ref} is not in the API document.`)
      return { ...whole(found), ...(schema.description !== undefined && { description: schema.description }) }
    }
    return schema.allOf?.length === 1 ? { ...whole(schema.allOf[0]), ...(schema.description !== undefined && { description: schema.description }) } : schema
  }
  /** The schema without its null, and whether it had one. */
  const withoutNull = (given: Schema | undefined): { schema: Schema; isNullable: boolean } => {
    const schema = whole(given)
    const ways = schema.anyOf ?? schema.oneOf
    if (ways) {
      const real = ways.map(whole).filter(({ type }) => type !== 'null')
      const isNullable = real.length < ways.length
      if (real.length === 1) {
        const inner = withoutNull(real[0])
        return { schema: { ...inner.schema, ...(schema.description !== undefined && { description: schema.description }) }, isNullable: isNullable || inner.isNullable }
      }
      return { schema: { anyOf: real, ...(schema.description !== undefined && { description: schema.description }) }, isNullable }
    }
    if (Array.isArray(schema.type)) {
      const types = schema.type.filter((type) => type !== 'null')
      if (types.length === 1) return { schema: { ...schema, type: types[0]! }, isNullable: types.length < schema.type.length }
    }
    return { schema, isNullable: false }
  }
  const isObject = (schema: Schema): boolean => schema.type === 'object' && schema.properties !== undefined
  /** Has values that nobody knows before. */
  const isFree = (schema: Schema): boolean => schema.type === 'object' && (schema.properties === undefined || (schema.additionalProperties !== undefined && schema.additionalProperties !== false))

  /** Without words, so that two places with the same fields are the same. */
  const bare = (given: Schema | undefined): unknown => {
    const { schema, isNullable } = withoutNull(given)
    const own = schema.anyOf ? { any: schema.anyOf.map(bare) }
      : schema.properties ? { fields: Object.fromEntries(Object.entries(schema.properties).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, of]) => [name, bare(of)])), needed: [...(schema.required ?? [])].sort() }
      : schema.items ? { items: bare(schema.items) }
      : schema.type === 'object' ? { map: typeof schema.additionalProperties === 'object' ? bare(schema.additionalProperties) : 'free' }
      : schema.const !== undefined ? typeof schema.const : schema.type ?? 'any'
    return isNullable ? { null: own } : own
  }

  const scalar = (schema: Schema): FieldType | null => {
    if (schema.const !== undefined) return typeof schema.const === 'string' ? 'string' : typeof schema.const === 'boolean' ? 'bool' : null
    if (schema.type === 'string' || schema.type === 'boolean') return schema.type === 'string' ? 'string' : 'bool'
    if (schema.type === 'integer' || schema.type === 'number') return schema.type === 'integer' ? 'int64' : 'double'
    // a parameter in an address can be written in several ways, and is text in each of them
    if (schema.anyOf) {
      const types = new Set(schema.anyOf.map((way) => scalar(whole(way))))
      return types.size === 1 ? [...types][0]! : null
    }
    return null
  }

  /** The name of the message at a place: the one that it has kept, that of the same shape elsewhere, or a new one inside of its parent. `list`: what holds a list that can be null. */
  const nameFor = (parent: string, field: string, schema: Schema, isOneOfMany: boolean, list: string | null): string => {
    const before = (list === null ? kept.messages[parent]?.[snake(field)] : kept.messages[list]?.items)?.[1].match(/\.([A-Za-z.]+)$/)?.[1]
    if (before !== undefined) return before
    const shared = SHARED[`${parent}.${field}`]
    if (shared !== undefined) return shared
    const same = byShape.get(JSON.stringify(bare(schema)))
    if (same !== undefined) return same
    const own = isOneOfMany ? one(field) : upper(field)
    // Java has no class inside of one with the same name
    return `${parent}.${parent.split('.').includes(own) ? `${own}Item` : own}`
  }

  const saysOf = (schema: Schema): string | null => {
    const values = schema.enum ?? schema.items?.enum
    const text = schema.description?.trim() ?? ''
    const oneOf = values && values.every((value) => typeof value === 'string') ? `One of: ${values.join(', ')}.` : ''
    return [text, oneOf].filter((part) => part !== '').join(text === '' || /[.!?:]$/.test(text) ? ' ' : '. ') || null
  }

  const put = (message: string, field: Field): void => {
    if (!messages.has(message)) messages.set(message, new Map())
    const fields = messages.get(message)!
    const name = snake(field.name)
    const there = fields.get(name)
    if (!there) return void fields.set(name, field)
    if (typeText(there) !== typeText(field) || there.isWrapped !== field.isWrapped) throw new ShapeError(`${message}.${name} is ${typeText(there)} at one place and ${typeText(field)} at another. Give them names of their own in SHARED of shapes.ts.`)
    fields.set(name, { ...there, isOptional: there.isOptional || field.isOptional, isNullable: there.isNullable || field.isNullable, isNeeded: there.isNeeded && field.isNeeded, says: there.says ?? field.says })
  }

  /** One field with everything below it. */
  const add = (message: string, name: string, given: Schema, { isNeeded, isRequest }: { isNeeded: boolean; isRequest: boolean }): void => {
    const { schema, isNullable } = withoutNull(given)
    const says = saysOf({ ...schema, description: whole(given).description ?? schema.description })
    const base = { name, isNullable: isNeeded && isNullable, isNeeded, isWrapped: false, says }
    const isOptional = !isNeeded || isNullable
    const kind = scalar(schema)
    if (kind !== null) return put(message, { ...base, type: kind, many: null, isOptional })
    if (schema.type === 'array') {
      const item = withoutNull(schema.items)
      if (item.isNullable || item.schema.type === 'array') return put(message, { ...base, type: 'Value', many: null, isOptional: true })
      const type = valueType(message, name, item.schema, isRequest, true, isNullable ? `${message}.${upper(name)}List` : null)
      if (!isNullable) return put(message, { ...base, type, many: 'list', isOptional: false })
      const list = type === 'string' ? 'Strings' : `${message}.${upper(name)}List`
      put(list, { name: 'items', type, many: 'list', isOptional: false, isNullable: false, isNeeded: true, isWrapped: false, says: null })
      return put(message, { ...base, type: `.${list}`, many: null, isOptional: false, isWrapped: true })
    }
    if (schema.type === 'object' && typeof schema.additionalProperties === 'object' && Object.keys(schema.additionalProperties).length > 0 && schema.properties === undefined) {
      const value = withoutNull(schema.additionalProperties)
      const isPlain = !value.isNullable && !isNullable && value.schema.type !== 'array'
      return put(message, isPlain ? { ...base, type: valueType(message, name, value.schema, isRequest), many: 'map', isOptional: false } : { ...base, type: 'Struct', many: null, isOptional: false })
    }
    put(message, { ...base, type: valueType(message, name, schema, isRequest, false), many: null, isOptional: false })
  }
  const valueType = (message: string, name: string, schema: Schema, isRequest: boolean, isOneOfMany = true, list: string | null = null): FieldType => {
    const kind = scalar(schema)
    if (kind !== null) return kind
    if (isFree(schema)) return 'Struct'
    const objects = schema.anyOf?.map((way) => withoutNull(way).schema)
    if (!isObject(schema) && !objects?.every(isObject)) return 'Value'
    const own = nameFor(message, name, schema, isOneOfMany, list)
    byShape.set(JSON.stringify(bare(schema)), own)
    for (const way of objects ?? [schema]) fill(own, way, isRequest, objects !== undefined && objects.length > 1 ? sharedBy(objects) : null)
    return `.${own}`
  }
  /** Of several shapes that can stand at one place, what each of them has. */
  const sharedBy = (ways: readonly Schema[]): Set<string> => new Set(Object.keys(ways[0]!.properties!).filter((name) => ways.every((way) => way.required?.includes(name))))
  const fill = (message: string, schema: Schema, isRequest: boolean, always: ReadonlySet<string> | null = null): void => {
    if (!messages.has(message)) messages.set(message, new Map())
    for (const [name, of] of Object.entries(schema.properties ?? {})) add(message, name, of, { isNeeded: (schema.required ?? []).includes(name) && (always === null || always.has(name)), isRequest })
  }

  const answerOf = (route: string, shape: (json: Schema) => Schema = (json) => json): Schema | null => {
    const operation = operations.get(route)
    if (!operation) throw new ShapeError(`There is no route "${route}".`)
    const json = Object.entries(operation.responses).find(([status, { content }]) => status.startsWith('2') && content?.['application/json']?.schema)?.[1].content!['application/json']!.schema
    return json ? shape(whole(json)) : null
  }
  const own = (message: string, name: string, type: FieldType, says: string, isOptional = false): void => put(message, { name, type, many: null, isOptional, isNullable: false, isNeeded: false, isWrapped: false, says })

  const requests = new Map<Call, string>()
  for (const call of CALLS) {
    const { kind, route } = call
    const request = call.request ?? `${call.name}Request`
    if (messages.has(request)) throw new ShapeError(`Two calls take ${request}. Give one of them a \`request\` in calls.ts.`)
    requests.set(call, request)
    if (!messages.has(request)) messages.set(request, new Map())
    const all = kind === 'talk' ? [route, 'conversations.begin'] : [route]
    for (const id of all) {
      const operation = operations.get(id)
      if (!operation) throw new ShapeError(`There is no route "${id}", which ${methodPath(call)} asks.`)
      const wants = { isNeeded: all.length === 1, isRequest: true }
      for (const { name, in: where, required, schema, description } of operation.parameters ?? []) {
        if (where === 'header') continue
        add(request, call.named?.[name] ?? name, { ...schema, ...(description !== undefined && { description }) }, { ...wants, isNeeded: name === 'area' || (wants.isNeeded && required === true) })
      }
      const body = whole(operation.requestBody?.content['application/json']?.schema)
      for (const [name, schema] of Object.entries(body.properties ?? {})) {
        if (call.fixed?.[name] !== undefined || call.without?.includes(name)) continue
        const named = call.named?.[name]
        add(request, named ?? name, named === undefined ? schema : withoutNull(schema).schema, { ...wants, isNeeded: named !== undefined || (wants.isNeeded && (body.required ?? []).includes(name)) })
      }
    }
    if (call.hasKey) own(request, 'key', 'string', OWN_FIELDS.key, true)
    if (kind === 'wait' || (kind === 'follow' && route === 'runs.events')) own(request, 'stopWithCall', 'bool', OWN_FIELDS.stop_with_call)
    if (kind === 'talk') own(request, 'stopWithCall', 'bool', OWN_FIELDS.stop_talk_with_call)
    if (route === 'questions.answer') own(request, 'noAnswer', 'bool', OWN_FIELDS.no_answer)
    if (kind === 'give') {
      if (route === 'files.begin') {
        own(request, 'file', 'string', OWN_FIELDS.file, true)
        own(request, 'received', 'int64', OWN_FIELDS.received, true)
      }
      own(request, 'data', 'bytes', OWN_FIELDS.data)
    }

    if (kind === 'take') own(call.answer, 'data', 'bytes', 'The next bytes.')
    else if (kind === 'talk') {
      if (!messages.has(call.answer)) messages.set(call.answer, new Map())
      const ways = withoutNull(answerOf('conversations.events')!.properties!.events!.items).schema.anyOf!.map((way) => withoutNull(way).schema)
      for (const way of ways) fill(call.answer, way, false, sharedBy(ways))
      own(call.answer, 'conversation', 'string', 'In the first part, whose `type` is "conversation": in which one this is said.', true)
      own(call.answer, 'run', 'string', 'In the first part: the run that answers.', true)
      own(call.answer, 'isNew', 'bool', 'In the first part: false when this `key` had come before.', true)
    } else if (kind === 'follow') {
      if (messages.has(call.answer)) continue
      own(call.answer, 'type', 'string', 'What happened, such as "run.done". New ones can come: leave out what you do not know.')
      own(call.answer, 'run', 'string', 'The run.')
      fill(call.answer, whole(answerOf('runs.events')!.properties!.events!.items), false)
      for (const [name, says] of Object.entries(EVENT_SAYS)) own(call.answer, name, 'string', says, true)
      for (const name of ['people', 'keys']) add(call.answer, name, answerOf('runs.events')!.properties![name]!, { isNeeded: true, isRequest: false })
    } else {
      const answer = answerOf(route)
      if (!messages.has(call.answer)) messages.set(call.answer, new Map())
      if (answer) {
        byShape.set(JSON.stringify(bare(answer)), call.answer)
        fill(call.answer, answer, false)
      }
    }
  }
  for (const [message, fields] of messages) messages.set(message, writable(message, fields, kept))
  return { messages, requests }
}

/**
 * Java writes several methods for each field, and two of them can have one name: beside a text `max` it has `getMaxBytes`, which is also the method of a
 * field `max_bytes`, and beside a list `under` it has `getUnderCount`. The first one cannot be compiled, and for the second one it puts numbers behind
 * the names. So these are `max_size` and `under_total` here. Two others that would meet are a mistake, before anybody has the file.
 */
function writable(message: string, fields: Map<string, Field>, kept: Kept): Map<string, Field> {
  const next = new Map<string, Field>()
  for (const [name, field] of fields) {
    const [, first = '', last = ''] = /^(.+)_(bytes|count)$/.exec(name) ?? []
    const beside = fields.get(first)
    const isTaken = beside !== undefined && (last === 'bytes' ? beside.type === 'string' && beside.many !== 'map' : beside.many !== null)
    if (isTaken && kept.messages[message]?.[name]) throw new ShapeError(`${message}.${first} is new, and Java cannot write it beside ${message}.${name}. Give the field of the route another name.`)
    next.set(isTaken ? `${first}_${last === 'bytes' ? 'size' : 'total'}` : name, field)
  }
  const taken = new Map<string, string>()
  for (const [name, { type, many, isOptional }] of next) {
    const own = upper(camel(name))
    const isMessage = type.startsWith('.') || type === 'Struct' || type === 'Value'
    const all = [
      `get${own}`, `${own}FieldNumber`,
      ...(many === 'list' ? [`get${own}List`, `get${own}Count`] : []),
      ...(many === 'map' ? [`get${own}Map`, `get${own}Count`, `get${own}OrDefault`, `get${own}OrThrow`, `contains${own}`] : []),
      ...(many === null && (isMessage || isOptional) ? [`has${own}`] : []),
      ...(type === 'string' && many !== 'map' ? [`get${own}Bytes`] : []),
      ...(isMessage && many !== 'map' ? [`get${own}OrBuilder`, `get${own}Builder`, ...(many === 'list' ? [`get${own}OrBuilderList`, `get${own}BuilderList`] : [])] : []),
    ]
    for (const method of all) {
      if (taken.has(method)) throw new ShapeError(`${message}.${name} and ${message}.${taken.get(method)} would both be ${method} in Java. Give one of the two fields of the route another name.`)
      taken.set(method, name)
    }
  }
  return next
}

/** What stands in front of an event for programs (packages/agent-runtime/src/programs/said.ts), and where it is in the area. */
const EVENT_SAYS: Readonly<Record<string, string>> = {
  for: 'With "run.waits": "approval" or "question".',
  id: 'With "run.waits" and "approval.decided": which one.',
  role: 'With "run.waits": who is asked. Not set when a person was asked by name.',
  until: 'With "run.waits": how long there is time.',
  result: 'With "run.done", "run.failed" and "approval.decided": how it ended.',
  code: 'With "run.failed": why.',
  step: 'With the events of a step: which one.',
  kind: 'With "step.started": what kind of step it is.',
  place: 'In `FollowArea`: for `after` of the next call.',
  package: 'In `FollowArea`: the package of the run.',
  workflow: 'In `FollowArea`: the workflow of the run.',
}

/** What would break a program that was made with `before`. */
export function breaksOf(before: Kept, now: Kept): string[] {
  const all: string[] = []
  for (const [message, fields] of Object.entries(before.messages)) {
    for (const [name, [number, type, gone]] of Object.entries(fields)) {
      const next = now.messages[message]?.[name]
      if (!next) all.push(`${message}.${name} is gone`)
      else if (next[0] !== number) all.push(`${message}.${name} had the number ${number} and has ${next[0]}`)
      else if (next[1] !== type) all.push(`${message}.${name} was ${type} and is ${next[1]}`)
      else if (gone !== undefined && next[2] === undefined) all.push(`${message}.${name} was gone and is there again: give it another name`)
    }
  }
  for (const [name, call] of Object.entries(before.calls)) {
    if (!now.calls[name]) all.push(`the call ${name} is gone`)
    else if (now.calls[name].join() !== call.join()) all.push(`the call ${name} was ${call.join(', ')} and is ${now.calls[name].join(', ')}`)
  }
  return all
}

/** The same, with a number for what is new. Throws when something of before would be another thing now. */
export function numbered(kept: Kept, messages: Messages, requests: ReadonlyMap<Call, string>): Kept {
  const next: Kept = { messages: {}, calls: {} }
  for (const name of [...Object.keys(kept.messages), ...[...messages.keys()].filter((one) => !kept.messages[one])]) {
    const before = kept.messages[name] ?? {}
    const fields = messages.get(name) ?? new Map<string, Field>()
    const own: Record<string, KeptField> = {}
    for (const [field, keptField] of Object.entries(before)) {
      const now = fields.get(field)
      own[field] = now && keptField[2] === undefined ? [keptField[0], typeText(now)] : keptField
      if (!now && keptField[2] === undefined) delete own[field]
    }
    // 19000 to 19999 belong to the protocol, and no message of ours comes near
    let last = Math.max(0, ...Object.values(before).map(([number]) => number))
    for (const [field, now] of fields) own[field] ??= [++last, typeText(now)]
    next.messages[name] = own
  }
  for (const call of CALLS) next.calls[`${call.service}.${call.name}`] = [requests.get(call)!, call.answer, call.kind]
  const breaks = breaksOf(kept, next)
  if (breaks.length > 0) throw new ShapeError(`This would break programs that were made with the .proto file of before:\n${breaks.map((one) => `  ${one}`).join('\n')}\nKeep the field of the route as it was, and add one with another name. For one that nobody may get any more, write why as its third value in sdks/proto/numbers.json.`)
  return next
}
