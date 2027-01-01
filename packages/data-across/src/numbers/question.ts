/**
 * What a number over several sources asks of one table (`PartQuestion` of `@nexgile/agent-ontology/numbers`), as a question of the map. From here on it goes the way of every other question: over its
 * plan, to the sources, in the name of whoever asks.
 *
 * Each row of its table counts once. Everything else only adds to it, so each way to another table is a LEFT JOIN to one row.
 */
import type { PartKey, PartQuestion, RatesQuestion } from '@nexgile/agent-ontology/numbers'
import { type AskableTable, type CheckedChoice, type CheckedColumn, type CheckedKey, type CheckedQuestion, type CheckedTable, type ColumnKind, type CommonKey, evenly, everyTableOf, FIRST_MONDAY, keyOfPart } from '@nexgile/agent-spec/asked'
import type { Expr, LiteralType } from '@nexgile/agent-spec/expr'
import { type DaySpan, type FieldAt, fieldOfThing, isObjectPlace, mapColumns, type MapForReach, placeId, type Step } from '@nexgile/agent-spec/meanings'
import type { Link, LinkEnd, ObjectField } from '@nexgile/agent-spec/schema'
import { call, ref, together } from '../plan/trees.ts'

export interface Around {
  map: MapForReach
  /** The objects that whoever asks may ask today, by their ids, each with the rows that they see. */
  tables: ReadonlyMap<string, AskableTable>
  today: string
  /** So many groups, and so many rates. One more comes back when there are others. */
  limit: number
}

/** Where a way has come to: a row of a table, or the key of a thing that is made of its fields. */
interface At { as: string; object: string; key: CommonKey | null }

const SIGNS = { '<': '<', '<=': '<=', '>': '>', '>=': '>=', '==': '==' } as const
const literal = (type: Exclude<LiteralType, 'boolean'>, value: string): Expr => ({ kind: 'literal', type, value, from: 0, to: 0 })
const compare = (op: keyof typeof SIGNS, left: Expr, right: Expr): Expr => ({ kind: 'compare', op: SIGNS[op], left, right, from: 0, to: 0 })

/** The ways of a question as tables that are put to the first one, each of them once. */
class Tables {
  readonly all: CheckedTable[]
  /** The name of the table that stands for each object. */
  readonly names = new Map<string, string>()
  private readonly reached = new Map<string, At>()
  private readonly map: MapForReach

  constructor(map: MapForReach, object: string, once?: string) {
    this.map = map
    this.all = [{ as: 't0', id: object, isOptional: false, on: null, ...(once !== undefined && { once: keyOfPart(this.partOf(once, object)) }) }]
    this.names.set(object, 't0')
    this.reached.set('', { as: 't0', object, key: null })
  }

  follow(object: string, way: readonly Step[]): void {
    let [path, at] = ['', this.reached.get('')!]
    for (const step of way) {
      path += `\n${step.from}\n${step.to}\n${step.link ?? ''}`
      at = this.reached.get(path) ?? this.next(at, step)
      this.reached.set(path, at)
    }
    this.names.set(object, at.as)
  }

  private next(at: At, { from, to, link: id }: Step): At {
    if (!isObjectPlace(from)) return this.partner(placeId(to), { own: keyOfPart(this.partOf(placeId(from), placeId(to))), other: at.key! }, at)
    // what the object is a part of: its key is that of the thing
    if (id === null) return { ...at, key: keyOfPart(this.partOf(placeId(to), at.object)) }
    const link = this.map.links[id]!
    const isForward = this.holds(link.from, at.object)
    const [own, other] = isForward ? [link.from, link.to] : [link.to, link.from]
    if (!isObjectPlace(to)) return { ...at, key: this.keyOf(own, at.object) }
    const object = placeId(to)
    const as = this.name()
    const when = link.when === undefined ? null : this.when(link.when, isForward ? at.as : as)
    // two objects are compared as they are
    if (link.from.object !== undefined && link.to.object !== undefined) {
      this.all.push({ as, id: object, isOptional: true, on: { pairs: other.fields!.map((field, index) => [`${as}.${field}`, `${at.as}.${own.fields![index]!}`] as const), only: when } })
      return { as, object, key: null }
    }
    return this.partner(object, { own: this.keyOf(other, object), other: this.keyOf(own, at.object) }, at, as, when)
  }

  /** The one row of a table with this key. */
  private partner(object: string, keys: { own: CommonKey; other: CommonKey }, at: At, as = this.name(), only: Expr | null = null): At {
    const [mine, theirs] = evenly(keys.own.fields, keys.other.fields)
    this.all.push({ as, id: object, isOptional: true, on: { pairs: mine.map((field, index) => [`${as}.${field}`, `${at.as}.${theirs[index]!}`] as const), only, keys, isOne: true } })
    return { as, object, key: null }
  }

  private name(): string { return `t${this.all.length}` }
  private partOf(thing: string, object: string) { return Object.values(this.map.things[thing]!.in).find((part) => part.object === object)! }
  /** Whether a side of a link stands in this object: as itself, or as the part of a thing that has its fields. */
  private holds(side: LinkEnd, object: string): boolean {
    return side.object !== undefined ? side.object === object : side.fields !== undefined && side.fields.every((field) => fieldOfThing(this.map, this.map.things[side.thing!]!, field)?.object === object)
  }
  private keyOf({ object, thing, fields, key_rule: rule = {} }: LinkEnd, of: string): CommonKey {
    return { fields: object === of ? fields! : fields!.map((field) => fieldOfThing(this.map, this.map.things[thing!]!, field)!.field), rule }
  }
  private when({ field, equals }: NonNullable<Link['when']>, as: string): Expr {
    const own = ref(`${as}.${field}`)
    if (typeof equals === 'boolean') return equals ? own : { kind: 'not', of: own, from: 0, to: 0 }
    return compare('==', own, typeof equals === 'number' ? literal('whole', String(equals)) : literal('text', equals))
  }
}

const KINDS: Readonly<Record<'date' | 'date-time' | 'decimal', ColumnKind>> = { date: 'day', 'date-time': 'time', decimal: 'number' }
const kindOf = (field: ObjectField): ColumnKind => (field.type === 'integer' ? 'whole' : field.type === 'boolean' ? 'flag' : field.type === 'string' && field.format !== undefined && Object.hasOwn(KINDS, field.format) ? KINDS[field.format as keyof typeof KINDS] : 'text')
/** A number comes with more digits than any source has, so that nothing is rounded before the end. */
const EVERY_DIGIT = 30
const column = (kind: ColumnKind, from: CheckedColumn['from'], digits: number | null = null): CheckedColumn => ({ title: 'value', isOwnTitle: false, how: null, kind, unit: null, digits, isPersonal: false, number: null, from })

const asked = (tables: CheckedTable[], { tables: known, today, limit }: Around, more: Pick<CheckedQuestion, 'where' | 'keys' | 'columns' | 'isGrouped' | 'chosen'>): CheckedQuestion => ({
  tables, having: null, order: [], limit, today, notes: [], ...more,
  used: { numbers: [], links: [], periods: [], partly: [...new Set(everyTableOf({ tables, ...more }).map(({ id }) => id))].filter((id) => known.get(id)?.seen?.where) },
})
/** Of a day or a time by its day, the first and the last one among them. */
const between = (path: string, from: string | null, to: string): Expr[] => [...(from === null ? [] : [compare('>=', ref(path), literal('date', from))]), compare('<=', ref(path), literal('date', to))]

const inSpans = (path: string, spans: readonly DaySpan[]): Expr =>
  spans.map(({ from, to }) => together(between(path, from, to))!).reduce((left, right): Expr => ({ kind: 'logic', op: 'or', left, right, from: 0, to: 0 }))

/** The rows that choose, beside these tables: each table gets a name behind theirs, and the first one belongs to the row of its object. */
function besides(tables: Tables, chosen: NonNullable<PartQuestion['chosen']>): CheckedChoice[] {
  const names = new Map(chosen.flatMap(({ choice }) => choice.tables).map(({ as }, at) => [as, `t${tables.all.length + at}`]))
  return chosen.map(({ at: { object }, choice: { isNot, where, tables: inside } }) => {
    // a name without a table in front is a field of the object
    const named = (path: string): string => { const at = path.indexOf('.'); return at < 0 ? `${tables.names.get(object)!}.${path}` : `${names.get(path.slice(0, at))!}${path.slice(at)}` }
    const inNames = (expr: Expr | null): Expr | null => expr && mapColumns(expr, ([path]) => [named(path!)])
    return { isNot, where: inNames(where), tables: inside.map(({ as, on, ...table }) => ({ ...table, as: names.get(as)!, on: on && { ...on, only: inNames(on.only), pairs: on.pairs.map(([own, other]) => [named(own), named(other)] as const) } })) }
  })
}

/** Its columns: one for each key, and then one for each call. */
export function questionOf(part: PartQuestion, around: Around): CheckedQuestion {
  const tables = new Tables(around.map, part.object, part.once)
  for (const [object, way] of part.ways) tables.follow(object, way)
  const pathOf = ({ object, field }: Pick<FieldAt, 'object' | 'field'>): string => `${tables.names.get(object)!}.${field}`
  const inTables = (expr: Expr): Expr => mapColumns(expr, ([object, field]) => [pathOf({ object: object!, field: field! })])
  // a field that is a day, or a time, has one group for each day
  const keys = part.keys.map(({ by, field }: PartKey): PartKey => (by === 'field' && ['day', 'time'].includes(kindOf(around.tables.get(field.object)!.fields[field.field]!)) ? { by: 'day', field } : { by, field }))
  return asked(tables.all, around, {
    where: together([...(part.where === null ? [] : [inTables(part.where)]), ...(part.days === null ? [] : [inSpans(pathOf(part.days.of), part.days.spans)])]),
    ...(part.chosen && { chosen: besides(tables, part.chosen) }),
    keys: keys.map(({ by, field }): CheckedKey => (by === 'field' ? { kind: 'field', field: pathOf(field) } : { kind: 'part', part: by, field: pathOf(field) })), isGrouped: true,
    columns: [
      ...keys.map(({ by, field }, at) => column(by === 'field' ? kindOf(around.tables.get(field.object)!.fields[field.field]!) : by, { key: at })),
      ...part.calls.map(({ name, args }) => column(name.startsWith('count') ? 'whole' : 'number', { formula: call(name, args.map(inTables)) }, name.startsWith('count') ? 0 : EVERY_DIGIT)),
    ],
  })
}

/** Its columns: the currency, the first day, and the rate. */
export function questionOfRates({ object, rates: { currency, since, rate }, where, currencies, from, to }: RatesQuestion, around: Around): CheckedQuestion {
  const pathOf = (field: string): string => `t0.${field}`
  const keys: CheckedKey[] = [{ kind: 'field', field: pathOf(currency) }, { kind: 'part', part: 'day', field: pathOf(since) }, { kind: 'field', field: pathOf(rate) }]
  return asked([{ as: 't0', id: object, isOptional: false, on: null }], around, {
    where: together([...(where === null ? [] : [mapColumns(where, ([, field]) => [pathOf(field!)])]), call('one_of', [ref(pathOf(currency)), ...currencies.map((one) => literal('text', one))]), ...between(pathOf(since), from, to)]),
    keys, isGrouped: false, columns: [column('text', { key: 0 }), column('day', { key: 1 }), column('number', { key: 2 }, EVERY_DIGIT)],
  })
}

/** Its only column: the first day in a table. */
export function questionOfFirstDay({ object, field }: FieldAt, around: Around): CheckedQuestion {
  const days = call('days_between', [literal('date', FIRST_MONDAY), ref(`t0.${field}`)])
  return { ...asked([{ as: 't0', id: object, isOptional: false, on: null }], around, { where: null, keys: [], isGrouped: true, columns: [column('day', { formula: call('min', [days]) })] }), isFirstDay: true }
}
