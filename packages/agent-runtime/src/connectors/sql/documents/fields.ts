/** Which fields the documents of a table have. Nothing in the database lists them, so they are those of the documents that were looked at. */
import type { ColumnDescription, ColumnKind } from '@nexgile/agent-ontology/from-sql'
import { type Doc, Exact, type Value } from './value.ts'

/** A document with more names than these inside of one field uses them as keys, such as days, and not as names of fields. */
const MOST_INSIDE = 60
const DEEPEST = 4

/** What the database holds every document to, by the place of a field: from a rule of the table, or from its keys. */
export type Declared = ReadonlyMap<string, Pick<ColumnDescription, 'comment' | 'choices' | 'maxLength'> & { isNeeded?: boolean; type?: string }>

interface Seen {
  types: Set<string>
  /** The digits before and behind the point. */
  whole: number
  fraction: number
  inside: Doc[]
  items: Seen | null
}
const nothing = (): Seen => ({ types: new Set(), whole: 0, fraction: 0, inside: [], items: null })

function look(seen: Seen, value: Value): void {
  if (value === null) return
  if (typeof value === 'string' || typeof value === 'boolean') return void seen.types.add(typeof value === 'string' ? 'string' : 'bool')
  if (value instanceof Map) {
    seen.types.add('object')
    return void seen.inside.push(value)
  }
  if (Array.isArray(value)) {
    seen.types.add('array')
    seen.items ??= nothing()
    for (const item of value) look(seen.items, item)
    return
  }
  seen.types.add(value.type)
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

/** Each field of these documents, and for one that is a document itself those inside of it: `customer.city`. */
export function fieldsIn(documents: readonly Doc[], declared: Declared = new Map()): ColumnDescription[] {
  const found: ColumnDescription[] = []
  const inside = (all: readonly Doc[], before: string, depth: number): void => {
    const fields = new Map<string, Seen>()
    for (const document of all) {
      for (const [name, value] of document) {
        // no read could name it
        if (name === '' || name.includes('.') || name.startsWith('$')) continue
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
      found.push({ name: place, ...sort, nullable: !isNeeded, ...(sort.kind === 'text' ? said : { ...(said.comment !== undefined && { comment: said.comment }) }) })
    }
  }
  inside(documents, '', 1)
  return found
}
