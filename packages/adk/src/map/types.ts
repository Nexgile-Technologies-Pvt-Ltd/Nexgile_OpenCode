/**
 * What the types of the business map are made from, for every language: which entries, under which names, and why some are not there.
 *
 * A name in the code belongs to one entry for good. When two entries want the same name, both get a longer one, so that code never
 * silently means another entry than the day before: it stops to compile.
 */
import { keyOf, type BusinessMap, type MapEntry } from '@nexgile/agent-ontology/entry'
import { DataSchemaSchema, fieldNameProblem, isObjectLink, ObjectDataSchema, ObjectFieldSchema, whyNotInUse, type DataSchema, type KeptIn, type Link, type ObjectData, type Rate, type Tax, type Validity, type WrittenDay } from '@nexgile/agent-spec/schema'

export interface TypedPart {
  name: string
  shape: DataSchema
  /** Behind the title of the entry: "the input". Empty for an object, which is only one. */
  what: '' | 'input' | 'output'
}

/** The kinds whose values a program works with. */
const KINDS = ['object', 'read', 'rule', 'action'] as const

export interface TypedEntry {
  kind: (typeof KINDS)[number]
  id: string
  title: string
  description: string | undefined
  parts: TypedPart[]
  /** Nobody has approved it. Its names say `Draft`. */
  isDraft: boolean
  /** Why code may not use it any more. Null when it may. */
  outdated: string | null
  /** The first day, when it does not hold yet. */
  from: string | null
}

export interface MapTypes {
  entries: TypedEntry[]
  /** Entries that are not there, and why. */
  left: Array<{ key: string; why: 'draft' | 'not_readable'; says: string }>
  /** Of a field of an object (`invoice.customer_id`): the fields of other objects that an approved link says are the same. */
  links: Map<string, string[]>
}

/** Names that the files use themselves, in one language or the other. */
export const OWN_NAMES = ['Objects', 'Reads', 'Rules', 'Actions', 'Decimal', 'Day', 'Moment', 'TimeOfDay', 'Array', 'None', 'True', 'False'] as const

const capital = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1)
/** `order-line` → `OrderLine`. A name cannot begin with a digit. */
const short = (id: string): string => id.split('-').map(capital).join('').replace(/^(?=\d)/, '_')
/** The same with nothing lost: no two ids of one kind have the same. */
const whole = (kind: string, id: string): string => `${id.split('-').map(capital).join('_').replace(/^(?=\d)/, '_')}_${capital(kind)}`

type Shapes = Array<{ what: TypedPart['what']; shape: DataSchema }>

/** The shapes of an entry, or a sentence when it has none that can be read: a draft is not finished. */
function shapesOf({ kind, content }: MapEntry): Shapes | string {
  if (kind === 'object') {
    const { fields } = content as { fields?: unknown }
    if (typeof fields !== 'object' || fields === null || Object.keys(fields).length === 0) return 'It has no fields.'
    const properties: ObjectData['properties'] = {}
    for (const [name, field] of Object.entries(fields)) {
      const read = ObjectFieldSchema.safeParse(field)
      const problem = fieldNameProblem(name) ?? (read.success ? null : read.error.issues[0]!.message)
      if (problem) return `Field "${name}": ${problem}`
      if (read.success) properties[name] = read.data
    }
    return [{ what: '', shape: { type: 'object', properties, required: Object.keys(properties) } }]
  }
  const { input, output } = content as { input?: unknown; output?: unknown }
  const shapes: Shapes = []
  for (const [what, value, schema] of [['input', input, ObjectDataSchema], ['output', output, kind === 'rule' ? ObjectDataSchema : DataSchemaSchema]] as const) {
    // an action may say nothing about its answer
    if (value === undefined && kind === 'action' && what === 'output') continue
    if (value === undefined) return `It has no ${what}.`
    const read = schema.safeParse(value)
    if (!read.success) return `${[what, ...read.error.issues[0]!.path].join('.')}: ${read.error.issues[0]!.message}`
    shapes.push({ what, shape: read.data })
  }
  return shapes
}

/** `day` is today, in the time zone of the person who asks. */
export function mapTypes(map: BusinessMap, { drafts, day }: { drafts: boolean; day: string }): MapTypes {
  const left: MapTypes['left'] = []
  const taken: Array<{ entry: MapEntry; shapes: Shapes }> = []
  for (const kind of KINDS) {
    for (const entry of map.entries.filter((one) => one.kind === kind).sort((a, b) => (a.content.id < b.content.id ? -1 : 1))) {
      const isOpen = entry.state === 'draft' || entry.state === 'tested'
      if (isOpen && !drafts) {
        left.push({ key: keyOf(entry), why: 'draft', says: 'Nobody has approved it.' })
        continue
      }
      const shapes = shapesOf(entry)
      if (typeof shapes === 'string') left.push({ key: keyOf(entry), why: 'not_readable', says: shapes })
      else taken.push({ entry, shapes })
    }
  }

  const markOf = ({ state }: MapEntry): string => (state === 'draft' || state === 'tested' ? 'Draft' : '')
  const partNames = (base: string, shapes: Shapes): string[] => shapes.map(({ what }) => base + capital(what))
  const wanted = new Map<string, number>(OWN_NAMES.map((name) => [name, 1]))
  for (const { entry, shapes } of taken) for (const name of partNames(short(entry.content.id) + markOf(entry), shapes)) wanted.set(name, (wanted.get(name) ?? 0) + 1)

  const entries = taken.map(({ entry, shapes }): TypedEntry => {
    const { id, title, description, valid } = entry.content
    const base = short(id) + markOf(entry)
    const isShared = partNames(base, shapes).some((name) => wanted.get(name)! > 1)
    const names = partNames(isShared ? whole(entry.kind, id) + markOf(entry) : base, shapes)
    const isDraft = markOf(entry) !== ''
    // a day that has not come yet stops no code: it is written for that day
    const holds = valid as Validity | undefined
    const early = !isDraft && holds !== undefined && day < holds.from
    return {
      kind: entry.kind as TypedEntry['kind'],
      id, title, description,
      parts: shapes.map(({ what, shape }, at) => ({ name: names[at]!, what, shape })),
      isDraft,
      outdated: isDraft || early ? null : (entry.outdated?.reason ?? whyNotInUse({ state: entry.state, valid: holds ?? { from: day, until: null } }, day)),
      from: early ? holds.from : null,
    }
  })
  return { entries, left, links: linksOf(map, day) }
}

/** The entry that a name of an older file stood for, and whether it was a draft then. Null when no entry can have it. */
export function entryOfName(map: BusinessMap, name: string): { entry: MapEntry; asDraft: boolean } | null {
  const isNameOf = ({ kind, content }: MapEntry, mark: string) => [short(content.id), whole(kind, content.id)].some((base) => (kind === 'object' ? [''] : ['Input', 'Output']).some((part) => base + mark + part === name))
  for (const entry of map.entries) if (KINDS.some((kind) => kind === entry.kind)) for (const mark of ['', 'Draft']) if (isNameOf(entry, mark)) return { entry, asDraft: mark !== '' }
  return null
}

function linksOf(map: BusinessMap, day: string): MapTypes['links'] {
  const links: MapTypes['links'] = new Map()
  for (const { kind, state, content } of map.entries) {
    if (kind !== 'link' || state !== 'approved' || whyNotInUse({ state, valid: content.valid! }, day) !== null) continue
    const link = content as unknown as Link
    // the key of a thing is no field of an object
    if (!isObjectLink(link)) continue
    const { from, to, when } = link
    from.fields.forEach((field, at) => {
      const place = `${from.object}.${field}`
      links.set(place, [...(links.get(place) ?? []), `${to.object}.${to.fields[at]}${when ? `, when ${when.field} is ${JSON.stringify(when.equals)}` : ''}`])
    })
  }
  return links
}

/** What a field is, in one line for a comment. Empty when its name and its type say it all. */
export function aboutField(name: string, shape: DataSchema & { column?: string; written?: WrittenDay; tax?: Tax; kept_in?: KeptIn; rate?: Rate; unit?: string; unit_field?: string }, links: readonly string[] = []): string {
  const parts = [shape.title, shape.description]
  if (shape.type === 'string' && shape.currency) parts.push(`Money in ${shape.currency}.`)
  if (shape.type === 'string' && shape.currency_field) parts.push(`Money in the currency that ${shape.currency_field} names.`)
  if (shape.column !== undefined && shape.column !== name) parts.push(`In the source: ${shape.column}.`)
  if (shape.tax !== undefined) parts.push({ included: 'The tax is in it.', excluded: 'Without the tax.', alone: 'The tax alone.' }[shape.tax])
  // a question has it in full, and a program reads what the source has
  if (shape.kept_in !== undefined) parts.push(`The source keeps it in ${shape.kept_in === 'minor_units' ? 'the smallest coin of its currency' : shape.kept_in.replaceAll('_', ' ')}.`)
  if (shape.rate !== undefined) parts.push(`An exchange rate: one ${shape.rate.from} is worth so many ${shape.rate.to}.`)
  if (shape.unit !== undefined) parts.push(`Counted in ${shape.unit}.`)
  if (shape.unit_field !== undefined) parts.push(`Counted in the unit that ${shape.unit_field} names.`)
  if (shape.written !== undefined) parts.push(`The source writes this day as ${shape.written === 'yyyymmdd' ? '20261104' : '2026-11-04'}.`)
  for (const link of links) parts.push(`The same as ${link}.`)
  return parts.filter(Boolean).join(' ').replaceAll(/\s+/g, ' ')
}

/** What stands above an entry: title, description, and what one has to know before using it. */
export function aboutEntry({ kind, id, title, description, isDraft, outdated, from }: TypedEntry, what: TypedPart['what']): string[] {
  return [
    `${title.replace(/\.$/, '')}${what ? `: the ${what} of the ${kind} ${id}` : ` (${kind} ${id})`}.`,
    ...(outdated ? [`OUTDATED: ${outdated}`] : []),
    ...(isDraft ? ['DRAFT: nobody has approved this. No agent uses it, and it can change any day.'] : []),
    ...(from ? [`It holds from ${from} on.`] : []),
    ...(description ? description.split('\n') : []),
  ].map((line) => line.replaceAll(/[\s\p{Cc}]+/gu, ' ').trimEnd())
}
