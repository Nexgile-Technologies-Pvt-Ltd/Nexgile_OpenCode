/** Which fields the documents of a table have. Nothing in the database lists them, so they are those of the documents that were looked at. */
import type { ColumnDescription, ColumnKind, SeenInDocuments } from '@nexgile/agent-ontology/from-sql'
import { WRITTEN_NUMBER } from '@nexgile/agent-ontology/questions'
import { type Doc, Exact, type Value } from './value.ts'

/** A document with more names than these inside of one field uses them as keys, such as days, and not as names of fields. */
const MOST_INSIDE = 60
const DEEPEST = 4

/** What the database holds every document to, by the place of a field: from a rule of the table, or from its keys. */
export type Declared = ReadonlyMap<string, Pick<ColumnDescription, 'comment' | 'choices' | 'maxLength'> & { isNeeded?: boolean; type?: string }>

interface Seen {
  types: Set<string>
  /** So many values of each kind, and how many of the texts can be read as something else. */
  kinds: Map<ColumnKind, number>
  textsOf: { number: number; fraction: number; day: number; time: number }
  /** The digits before and behind the point. */
  whole: number
  fraction: number
  inside: Doc[]
  items: Seen | null
}
const nothing = (): Seen => ({ types: new Set(), kinds: new Map(), textsOf: { number: 0, fraction: 0, day: 0, time: 0 }, whole: 0, fraction: 0, inside: [], items: null })

const IS_NUMBER = new RegExp(WRITTEN_NUMBER)

function look(seen: Seen, value: Value): void {
  if (value === null) return
  const count = (kind: ColumnKind) => seen.kinds.set(kind, (seen.kinds.get(kind) ?? 0) + 1)
  if (typeof value === 'string') {
    seen.types.add('string')
    // a text without a letter is nothing, as everywhere
    if (value.trim() === '') return
    count('text')
    if (IS_NUMBER.test(value)) {
      seen.textsOf.number++
      if (!/^[+-]?\d{1,15}$/.test(value)) seen.textsOf.fraction++
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) seen.textsOf.day++
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) seen.textsOf.time++
    return
  }
  if (typeof value === 'boolean') {
    count('boolean')
    return void seen.types.add('bool')
  }
  if (value instanceof Map) {
    seen.types.add('object')
    count('json')
    return void seen.inside.push(value)
  }
  if (Array.isArray(value)) {
    seen.types.add('array')
    count('list')
    seen.items ??= nothing()
    for (const item of value) look(seen.items, item)
    return
  }
  seen.types.add(value.type)
  count(NUMBERS.includes(value.type) ? 'decimal' : (KINDS[value.type] ?? 'other'))
  if (!NUMBERS.includes(value.type)) return
  const [whole = '', fraction = ''] = value.text.replace('-', '').split('.')
  seen.whole = Math.max(seen.whole, whole.length)
  seen.fraction = Math.max(seen.fraction, fraction.length)
}

/** From the one that holds the least. A field with several of them is of the last one. */
const NUMBERS: readonly string[] = ['int', 'long', 'double', 'decimal', 'number']
const KINDS: Record<string, ColumnKind> = { string: 'text', bool: 'boolean', int: 'integer', long: 'integer', double: 'decimal', decimal: 'decimal', date: 'moment', timestamp: 'moment', objectId: 'uuid', uuid: 'uuid', binData: 'binary', object: 'json' }

/** The sort of a field. One with values of several sorts is a text, because every value can be read as one. */
function sortOf({ types, whole, fraction, items }: Seen): Pick<ColumnDescription, 'kind' | 'type' | 'items' | 'big' | 'digits'> {
  const numbers = NUMBERS.filter((type) => types.has(type))
  const all = [...[...types].filter((type) => !NUMBERS.includes(type)), ...numbers.slice(-1)].sort()
  const type = all.join(' or ')
  if (all.length === 0) return { kind: 'text', type: 'null' }
  if (all.includes('object') || (all.includes('array') && all.length > 1)) return { kind: 'json', type }
  if (all.length > 1) return { kind: 'text', type }
  if (type === 'array') {
    const inside = items ? sortOf(items) : null
    return inside === null || inside.type === 'null' ? { kind: 'list', type, items: 'text' } : inside.kind === 'json' || inside.kind === 'list' ? { kind: 'json', type: `array of ${inside.type}` } : { kind: 'list', type: `array of ${inside.type}`, items: inside.kind }
  }
  // one system has a single sort for all numbers, and there the digits say which one it is
  const kind = type === 'number' ? (fraction === 0 ? 'integer' : 'decimal') : (KINDS[type] ?? 'other')
  return {
    kind, type,
    ...(kind === 'integer' && (type === 'long' || whole > 15) && { big: true }),
    // more than an amount of a package can have, so it is read as a text with every digit
    ...(kind === 'decimal' && type !== 'double' && (fraction > 6 || whole > 18) && { digits: fraction }),
  }
}

/** So many of a hundred values have to be of one kind, or can be read so, for a field to be of this kind. */
const NEARLY_ALL = 90
const MOST_UNNAMED = 20

/** What a person should know about a field before somebody asks it. Null: every document has it, with values of one kind. */
function noticedIn({ kinds, textsOf, whole, fraction }: Seen, documents: number, kind: ColumnKind): SeenInDocuments | null {
  const values = [...kinds.values()].reduce((sum, count) => sum + count, 0)
  if (values === 0) return null
  const texts = kinds.get('text') ?? 0
  const [usual, most] = [...kinds].reduce((before, one) => (one[1] > before[1] ? one : before))
  const isNearlyAll = (count: number): boolean => count * 100 >= values * NEARLY_ALL
  const [numbers, moments] = [kinds.get('decimal') ?? 0, kinds.get('moment') ?? 0]
  const mostly = (): ColumnKind | null => {
    // a text of digits alone can be a number of a street, so only numbers beside it make a number of it
    if (numbers > texts && isNearlyAll(numbers + textsOf.number)) return fraction === 0 && textsOf.fraction === 0 && whole <= 15 ? 'integer' : 'decimal'
    if (moments > 0 && isNearlyAll(moments + textsOf.day + textsOf.time)) return 'moment'
    if (texts === values && textsOf.day === texts) return 'date'
    if (texts === values && textsOf.time === texts) return 'moment'
    return isNearlyAll(most) ? usual : null
  }
  const own = mostly()
  const others = [...kinds].filter(([one]) => one !== usual).map(([one, count]) => ({ kind: one, count })).sort((a, b) => b.count - a.count)
  const missing = Math.max(0, documents - values)
  // one sort holds every number, so a field that holds only them says itself which one it is
  const isOther = own !== null && own !== kind && !(others.length === 0 && usual === 'decimal')
  return missing === 0 && others.length === 0 && !isOther ? null : { documents, missing, others, ...(isOther && { mostly: own }) }
}

/** No read could name such a field: a point leads into a document, and a dollar sign begins a command. */
const hasNoName = (name: string): boolean => name === '' || name.includes('.') || name.startsWith('$')

/** The fields of these documents that nobody can ask for, as they are there, in the documents themselves and in those inside of them. */
export function unnamedIn(documents: readonly Doc[]): string[] {
  const found = new Set<string>()
  const look = (value: unknown, before: string, depth: number): void => {
    if (depth > DEEPEST || found.size >= MOST_UNNAMED) return
    if (Array.isArray(value)) for (const item of value) look(item, before.replace(/\.$/, '[].'), depth)
    if (!(value instanceof Map)) return
    for (const [name, inside] of value as Doc) {
      if (hasNoName(name)) found.add(`${before}${name}`)
      else look(inside, `${before}${name}.`, depth + 1)
    }
  }
  for (const document of documents) look(document, '', 0)
  return [...found].slice(0, MOST_UNNAMED)
}

/** Each field of these documents, and for one that is a document itself those inside of it: `customer.city`. */
export function fieldsIn(documents: readonly Doc[], declared: Declared = new Map()): ColumnDescription[] {
  const found: ColumnDescription[] = []
  const inside = (all: readonly Doc[], before: string, depth: number): void => {
    const fields = new Map<string, Seen>()
    for (const document of all) {
      for (const [name, value] of document) {
        if (hasNoName(name)) continue
        if (!fields.has(name)) fields.set(name, nothing())
        look(fields.get(name)!, value)
      }
    }
    for (const place of declared.keys()) {
      const [name = ''] = place.startsWith(before) ? place.slice(before.length).split('.') : []
      if (name !== '' && !fields.has(name)) fields.set(name, nothing())
    }
    for (const [name, seen] of fields) {
      const place = `${before}${name}`
      const names = new Set(seen.inside.flatMap((one) => [...one.keys()]))
      const isObject = seen.types.size === 0 ? [...declared.keys()].some((one) => one.startsWith(`${place}.`)) : seen.types.size === 1 && seen.types.has('object') && names.size > 0
      if (isObject && names.size <= MOST_INSIDE && depth < DEEPEST) {
        inside(seen.inside, `${place}.`, depth + 1)
        continue
      }
      const { isNeeded = false, type, ...said } = declared.get(place) ?? {}
      const sort = sortOf(seen.types.size === 0 && type !== undefined ? { ...seen, types: new Set([type]) } : seen)
      const noticed = noticedIn(seen, documents.length, sort.kind)
      found.push({ name: place, ...sort, nullable: !isNeeded, ...(noticed && { seen: noticed }), ...(sort.kind === 'text' ? said : { ...(said.comment !== undefined && { comment: said.comment }) }) })
    }
  }
  inside(documents, '', 1)
  return found
}
