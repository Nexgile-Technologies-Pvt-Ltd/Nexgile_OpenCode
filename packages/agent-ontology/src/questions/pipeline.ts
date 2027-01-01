/**
 * Writes a question to documents as a pipeline of MongoDB (KNW-6, docs/agents/questions.md), from the same tree from which `question.ts` writes SQL. The model never writes
 * a stage or an operator: it writes what it wants to know, the check holds that against the map, and this program puts the pipeline together. `guard.ts` looks at it again.
 *
 * It goes in four steps. A filter leaves away what cannot matter. Then each document becomes the rows that the question is about, with the fields that it needs and nothing
 * else. The rows that the person may see and that the question asks for go on, with those of the other tables beside them. At the end they become the lines of the answer.
 *
 * A list inside of a document is a table of its own, such as `orders.lines[]`: each of its items is a row, and has the fields of the document above it too.
 */
import type { CheckedKey, CheckedQuestion, CheckedTable } from '@nexgile/agent-spec/asked'
import type { Expr } from '@nexgile/agent-spec/expr'
import { columnsIn } from '@nexgile/agent-spec/meanings'
import type { TableDescription } from '../from-sql/describe.ts'
import { DocumentRows, partsOf, type DocumentField } from './document-rows.ts'
import { allOf, chosen, converted, divided, isThere, listsIn, number, readAs, withoutLists, type Part } from './documents.ts'
import { exactOf } from './exact.ts'
import { firstLook } from './first-look.ts'
import { onlyAsks } from './guard.ts'
import type { QuestionTable } from './question.ts'
import { bare, functionOf, holds, keyRead, lastOf, nameOf, numberRead, readFormula, type FunctionKind, type ReadFormula } from './read.ts'
import { briefOf, wayOf, type WayStep } from './way.ts'
import { NotWritten, type Asking } from './write.ts'

export type Stage = { [name: string]: Part }
export interface WrittenPipeline {
  /** Where it begins. */
  collection: string
  stages: Stage[]
  /** The filter at its beginning, for whoever wants to know what the database has to look at. */
  first: Stage | null
  /** The other collections that it reads. */
  others: string[]
  /** The texts of the question, which stand in it as values. */
  values: string[]
  /** The names of the fields that come back. */
  names: string[]
  /** A line of the answer, one value for each column of the question. Null: the condition of the question leaves it away. */
  read(cells: ReadonlyArray<string | null>): Array<string | null> | null
  /** What a question about all rows gives when there is none. Null: no line. */
  nothing(): Array<string | null> | null
  /** For a person: the steps in one line, and what they did, for a page that says it in words. */
  brief: string
  way: WayStep[]
}

/** Without an index a collection is read whole for each row beside it. So many documents are read at once. */
const FEW_DOCUMENTS = 1_000
/** With more keys of another source than this, every document is read: the rows that do not belong to them change nothing. */
const MOST_KEYS = 1_000

/** `orders.lines[]`: the list `lines[]` in the documents of `orders`. */
export const placeIn = ({ name, list }: TableDescription): { collection: string; list: string } => (list ? { collection: list.of, list: list.path } : { collection: name, list: '' })
/** Fields that no two documents have alike. */
const keysOf = (table: TableDescription): string[][] => table.list?.keys ?? [...(table.primaryKey ? [table.primaryKey] : []), ...table.uniqueKeys]

export function writePipeline(question: CheckedQuestion, tables: ReadonlyMap<string, QuestionTable>, asking: Asking): WrittenPipeline {
  const rows = new DocumentRows(tables, asking)
  // the planner asks such rows in a question of their own, and gives their keys to this one
  if (question.chosen !== undefined) throw new NotWritten('A database of documents cannot choose its rows by those of another collection in the same question.')
  const first = question.tables[0]!
  const { collection } = placeIn(tables.get(first.as)!.table)
  const seen = ({ as }: { as: string }): Array<{ expr: Expr; own: string }> => { const { seen: expr } = tables.get(as)!; return expr === null ? [] : [{ expr, own: as }] }

  // what lies in the same document as the first table
  const same = new Set([first.as])
  for (const table of question.tables) if (table.on && isSameDocument(table, collection, tables, rows, same)) same.add(table.as)

  // the stages behind the rows say which fields they need, so they are written first
  const wheres = question.where ? partsOf(question.where, 'and') : []
  const isAbout = (expr: Expr, as: string): boolean => columnsIn(expr).every((path) => path.startsWith(`${as}.`))
  const ofFirst = [...seen(first).map(({ expr, own }) => rows.condition(expr, own)), ...wheres.filter((expr) => isAbout(expr, first.as)).map((expr) => rows.condition(expr))]
  const others: string[] = []
  const joins = question.tables.slice(1).map((table) => {
    const pairs = table.on!.pairs.map(([own, other]) => [rows.field(own), rows.field(other)] as const)
    const cond = rows.among(table.as, () => allOf([...pairs.map(([own, other]) => isSame(rows, own, other)), ...(table.on!.only ? [rows.condition(table.on!.only)] : []), ...seen(table).map(({ expr, own }) => rows.condition(expr, own))]))
    const place = placeIn(tables.get(table.as)!.table)
    if (same.has(table.as)) return { table, cond, find: null }
    others.push(place.collection)
    const [own, other] = pairs.find(([one]) => beginsAnIndex(tables.get(table.as)!.table, one.path)) ?? pairs[0]!
    const { table: described } = tables.get(table.as)!
    const documents = described.list ? described.list.documents : described.rows.count
    if (!beginsAnIndex(described, own.path) && (documents === null || documents > FEW_DOCUMENTS)) {
      throw new NotWritten(`Each row needs its documents of "${place.collection}", and no index of that collection begins with "${withoutLists(own.path)}". Let an administrator make one: without it the database reads the whole collection again for each row.`)
    }
    return { table, cond, find: { from: place.collection, foreignField: withoutLists(own.path), key: formsOf(rows, other) } }
  })
  const rest = wheres.filter((expr) => !isAbout(expr, first.as)).map((expr) => rows.condition(expr))
  const lines = new Lines(question, rows)

  const look = firstLook(rows, [...amongKeys(asking.among, rows), ...seen(first), ...wheres.map((expr) => ({ expr })), ...question.tables.slice(1).filter(({ as, isOptional }) => same.has(as) && !isOptional).flatMap((table) => [...(table.on!.only ? [{ expr: table.on!.only }] : []), ...seen(table)])], (as) => same.has(as))

  const rowsAt = (as: string, root: string): Part => rowsIn(rows, as, placeIn(tables.get(as)!.table).list, root)
  const isList = (as: string): boolean => placeIn(tables.get(as)!.table).list !== ''
  const stages: Stage[] = [
    ...(look ? [{ $match: look }] : []),
    { $project: { _id: 0, [first.as]: isList(first.as) ? rowsAt(first.as, '$') : rows.row(first.as, at('$')), ...Object.fromEntries(joins.filter(({ find }) => !find).map(({ table }) => [table.as, rowsAt(table.as, '$')])) } },
    ...(isList(first.as) ? [{ $unwind: `$${first.as}` }] : []),
    ...(ofFirst.length > 0 ? [{ $match: { $expr: allOf(ofFirst) } }] : []),
    ...joins.flatMap(({ table: { as, isOptional }, cond, find }): Stage[] => {
      const input: Part = find ? (isList(as) ? together({ $map: { input: `$${as}`, as: 'd', in: rowsAt(as, '$$d.') } }) : { $map: { input: `$${as}`, as: 'd', in: rows.row(as, at('$$d.')) } }) : `$${as}`
      return [
        ...(find ? [{ $set: { key: find.key } }, { $lookup: { from: find.from, localField: 'key', foreignField: find.foreignField, as } }] : []),
        { $set: { [as]: { $filter: { input, as, cond } } } },
        { $unwind: isOptional ? { path: `$${as}`, preserveNullAndEmptyArrays: true } : `$${as}` },
        ...(isOptional ? [{ $set: { [as]: { $ifNull: [`$${as}`, rows.nobody(as)] } } }] : []),
      ]
    }),
    ...(rest.length > 0 ? [{ $match: { $expr: allOf(rest) } }] : []),
    ...lines.stages,
  ]
  const beside = [...new Set(others)]
  onlyAsks(stages, beside)
  const { values } = rows.texts
  const lists = question.tables.map(({ as }) => placeIn(tables.get(as)!.table).list).filter((list) => list !== '')
  const brief = briefOf(stages, question.limit).split('  ')
  // a list is taken apart by the step that reads the fields, which says nothing to a person
  brief.splice(look ? 1 : 0, 0, ...new Set(lists.map((list) => `$unwind ${withoutLists(list)}`)))
  return { collection, stages, first: look, others: beside, values, names: lines.names, read: lines.read, nothing: lines.nothing, brief: brief.join('  '), way: wayOf(question, values, asking.most) }
}

/** The keys of another source are only looked for in the filter in front, where an index can help. What it lets through is not looked at again, and may be too much. */
function amongKeys(among: Asking['among'], rows: DocumentRows): Array<{ expr: Expr }> {
  const [column, ...others] = among?.columns ?? []
  // a key that is made of fields by a rule has no index
  if (!among || column === undefined || others.length > 0 || among.rule !== null || among.keys.length > MOST_KEYS) return []
  const at = { from: 0, to: 0 }
  const { sort } = rows.field(column)
  const type = sort === 'number' ? 'decimal' : sort === 'text' ? 'text' : 'date'
  const of: Expr = { kind: 'reference', reference: { root: 'row', path: [column] }, ...at }
  return [{ expr: { kind: 'call', name: 'one_of', args: [of, ...among.keys.map((value): Expr => ({ kind: 'literal', type, value, ...at }))], ...at } }]
}

const at = (root: string) => (path: string): string => `${root}${path}`

/** The rows of a list inside of a document, or of a list inside of the items of another one. `root`: `$`, or `$$d.` for a document that is an item itself. */
function rowsIn(rows: DocumentRows, as: string, list: string, root: string): Part {
  const levels = listsIn(list).map((path, index) => ({ path, item: `i${index + 1}` }))
  if (levels.length === 0) return [rows.row(as, at(root))]
  const place = (path: string): string => {
    const inside = levels.findLast((level) => path === level.path || path.startsWith(`${level.path}.`))
    return inside ? `$$${inside.item}${withoutLists(path.slice(inside.path.length))}` : `${root}${withoutLists(path)}`
  }
  return levels.reduceRight((made: Part, { path, item }, index) => {
    const each: Part = { $map: { input: itemsOf(place(path.slice(0, -2))), as: item, in: made } }
    return index === levels.length - 1 ? each : together(each)
  }, rows.row(as, place)) as Part
}
/** The items that hold something. One value where the others have a list is a list of one. */
const itemsOf = (path: string): Part => ({ $filter: { input: chosen({ $isArray: [path] }, path, [path]), as: 'i', cond: isThere('$$i') } })
/** One list out of several. */
const together = (lists: Part): Part => ({ $reduce: { input: lists, initialValue: [], in: { $concatArrays: ['$$value', '$$this'] } } })

/** Whether the rows of a table lie in the document that the question begins with: the link goes over a field that no two documents have alike. */
function isSameDocument({ as, on }: CheckedTable, collection: string, tables: ReadonlyMap<string, QuestionTable>, rows: DocumentRows, same: ReadonlySet<string>): boolean {
  const { table } = tables.get(as)!
  if (placeIn(table).collection !== collection) return false
  const alike = on!.pairs.map(([own, other]) => [rows.field(own), rows.field(other)] as const).filter(([own, other]) => same.has(other.as) && own.path === other.path && own.sort === other.sort && !own.path.includes('[]')).map(([own]) => own.path)
  return keysOf(table).some((key) => key.every((path) => alike.includes(path)))
}

const beginsAnIndex = ({ indexes = [] }: TableDescription, path: string): boolean => indexes.some(([begin]) => begin === withoutLists(path))

/** Two fields that are the same thing, as the link of the map says. What is empty is the same as nothing. */
function isSame(rows: DocumentRows, own: DocumentField, other: DocumentField): Part {
  const [a, b] = [rows.value(own), rows.value(other)]
  return allOf([isThere(a), { $eq: own.sort === other.sort ? [a, b] : [asText(own, a), asText(other, b)] }])
}
const asText = ({ sort }: DocumentField, at: string): Part => (sort === 'text' ? at : converted(at, 'string'))

/** The forms in which another collection can keep the same key: 4711 as a number or as a text, an id as an id or as its signs. */
function formsOf(rows: DocumentRows, field: DocumentField): Part {
  const at = rows.value(field)
  const forms = field.sort === 'text' ? [at, readAs(at, 'decimal'), readAs(at, 'double'), readAs(at, 'objectId')] : field.sort === 'number' ? [at, converted(at, 'double'), converted(at, 'string')] : [at]
  return { $setDifference: [forms, [null]] }
}

/** Names that every part of a pipeline takes, each of them once. */
class Names {
  private readonly taken = new Set<string>(['by'])

  add(wanted: string): string {
    const base = wanted.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^[_0-9]+/, '').slice(0, 30) || 'value'
    let name = base
    for (let index = 2; this.taken.has(name); index++) name = `${base}_${index}`
    this.taken.add(name)
    return name
  }
}

interface Function {
  name: string
  kind: FunctionKind
  /** The field with what it takes of each row. */
  of: string
}
interface Outer {
  part: Part
  mayBeEmpty: boolean
}

/** From the rows to the lines of the answer. */
class Lines {
  readonly stages: Stage[]
  readonly names: string[] = []
  readonly read: WrittenPipeline['read']
  readonly nothing: WrittenPipeline['nothing']

  private readonly functions: Function[] = []
  private readonly known = new Map<string, number>()
  private readonly taken = new Map<string, string>()
  /** What each row has. */
  private readonly inner: { [name: string]: Part } = {}
  private readonly own = new Names()
  private readonly rows: DocumentRows

  constructor(question: CheckedQuestion, rows: DocumentRows) {
    this.rows = rows
    const keys = question.keys.map((key) => { const name = this.own.add(nameOf(key)); this.inner[name] = this.keyOf(key); return name })
    const asks = question.columns.map((column) => ('key' in column.from ? null : this.formula(column.from.formula)))
    // one line about all rows is there without a row too, so its condition is held against the numbers that come back
    const isOne = question.isGrouped && keys.length === 0
    const keeps = isOne && question.having ? holds(question.having, (kind, value, when) => this.add(kind, value, when)) : null
    const having = !isOne && question.having ? this.condition(question.having) : null
    const keyAt = (name: string): string => (question.isGrouped ? `$_id.${name}` : `$${name}`)
    const order = question.order.map(({ by: what, isDescending }) => ({ ...('key' in what ? { part: keyAt(keys[what.key]!), mayBeEmpty: true } : this.written(what.formula)), isDescending }))
    const ordered = isOne ? [] : [...order, ...(question.isGrouped && !question.isPart ? keys.map((name) => ({ part: keyAt(name) as Part, mayBeEmpty: true, isDescending: false })) : [])].filter((one, index, all) => all.findIndex((other) => bare(other.part) === bare(one.part)) === index)

    // each column of the answer, and those of a formula that is worked out here
    const back = new Map<string, Part>()
    const place = (name: string, part: Part): number => { if (!back.has(name)) back.set(name, part); return [...back.keys()].indexOf(name) }
    const functionPlaces = new Map<number, number>()
    const readers = question.columns.map((column, index) => {
      const { from: source } = column
      if ('key' in source) {
        const [key, name] = [question.keys[source.key]!, keys[source.key]!]
        const cell = place(name, keyAt(name))
        return (cells: ReadonlyArray<string | null>) => keyRead(key, column, cells[cell] ?? null, question.isPart)
      }
      const { uses, read } = asks[index]!
      return (cells: ReadonlyArray<string | null>) => numberRead(column, read((value) => cells[functionPlaces.get(value)!] ?? null), uses.isDivided, question.isPart)
    })
    for (const one of [...asks, keeps]) for (const index of one?.uses.functions ?? []) functionPlaces.set(index, place(this.functions[index]!.name, `$${this.functions[index]!.name}`))

    const [sorts, by]: [Stage, Stage] = [{}, {}]
    ordered.forEach(({ part, mayBeEmpty, isDescending }, index) => {
      if (mayBeEmpty) { by[`empty_${index + 1}`] = chosen({ $eq: [part, null] }, 1, 0); sorts[`by.empty_${index + 1}`] = 1 }
      const path = typeof part === 'string' ? part.slice(1) : `by.value_${index + 1}`
      if (typeof part !== 'string') by[`value_${index + 1}`] = part
      sorts[path] = isDescending ? -1 : 1
    })
    this.stages = [
      { $project: Object.keys(this.inner).length > 0 ? this.inner : { [this.own.add('line')]: { $literal: 1 } } },
      ...(question.isGrouped ? this.grouped(keys) : []),
      ...(having === null ? [] : [{ $match: { $expr: having } }]),
      ...(Object.keys(by).length > 0 ? [{ $set: { by } }] : []),
      ...(ordered.length > 0 ? [{ $sort: sorts }] : []),
      // one more, so that somebody notices that there are others
      ...(isOne ? [] : [{ $limit: question.limit + 1 }]),
      ...(question.isGrouped ? [{ $project: { _id: 0, ...Object.fromEntries(back) } }] : []),
    ]
    this.names = [...back.keys()]
    const lineOf = (cells: ReadonlyArray<string | null>): Array<string | null> | null => (keeps && !keeps.read((value) => cells[functionPlaces.get(value)!] ?? null) ? null : readers.map((read) => read(cells)))
    this.read = lineOf
    const empty = this.names.map((name) => { const one = this.functions.find((own) => own.name === name); return one && (one.kind === 'min' || one.kind === 'max') ? null : '0' })
    this.nothing = () => (isOne ? lineOf(empty) : null)
  }

  private keyOf(key: CheckedKey): Part {
    switch (key.kind) {
      case 'field': return this.rows.shown(key.field)
      case 'part': return this.rows.part(key.field, key.part)
      case 'number': return this.rows.number(key.expr)
      // only the number of the group: its name is a text that the model wrote
      default: return { $switch: { branches: key.cases.map(({ when }, index) => ({ case: this.rows.condition(when), then: { $literal: index } })), default: { $literal: key.cases.length } } }
    }
  }

  /** The groups. With one number of different values there are two steps, so that no group has to remember all of its values at once. */
  private grouped(keys: readonly string[]): Stage[] {
    const id: Part = keys.length === 0 ? null : Object.fromEntries(keys.map((name) => [name, `$${name}`]))
    const different = this.functions.filter(({ kind }) => kind === 'count_different')
    const takes = ({ kind, of }: Function): Part => {
      if (kind === 'count') return { $sum: of === '' ? 1 : chosen(isThere(`$${of}`), 1, 0) }
      return kind === 'count_different' ? { $addToSet: `$${of}` } : { [`$${kind}`]: `$${of}` }
    }
    if (different.length !== 1) {
      const sets = different.map(({ name }): [string, Part] => [name, { $size: { $setDifference: [`$${name}`, [null]] } }])
      return [{ $group: { _id: id, ...Object.fromEntries(this.functions.map((one) => [one.name, takes(one)])) } }, ...(sets.length > 0 ? [{ $set: Object.fromEntries(sets) }] : [])]
    }
    const [one] = different as [Function]
    const others = this.functions.filter((other) => other !== one)
    return [
      { $group: { _id: { ...Object.fromEntries(keys.map((name) => [name, `$${name}`])), [one.of]: `$${one.of}` }, ...Object.fromEntries(others.map((other) => [other.name, takes(other)])) } },
      { $group: { _id: keys.length === 0 ? null : Object.fromEntries(keys.map((name) => [name, `$_id.${name}`])), [one.name]: { $sum: chosen(isThere(`$_id.${one.of}`), 1, 0) }, ...Object.fromEntries(others.map(({ name, kind }) => [name, { [kind === 'min' || kind === 'max' ? `$${kind}` : '$sum']: `$${name}` }])) } },
    ]
  }

  /** What a function takes of each row. */
  private value(name: string, key: unknown, write: () => Part): string {
    const same = bare([name, key])
    const known = this.taken.get(same)
    if (known !== undefined) return known
    const own = this.own.add(name)
    this.inner[own] = write()
    this.taken.set(same, own)
    return own
  }
  private add(kind: FunctionKind, of: Expr | undefined, when: Expr | undefined): number {
    const same = bare([kind, of, when])
    const before = this.known.get(same)
    if (before !== undefined) return before
    const name = of ? lastOf(columnsIn(of)[0] ?? 'value') : 'line'
    const only = (write: () => Part): Part => (when ? chosen(this.rows.condition(when), write(), null) : write())
    const taken = kind === 'count' && !of && !when ? ''
      : kind === 'count_different' ? this.value(`different_${name}`, [of, when], () => only(() => this.rows.counted(columnsIn(of!)[0]!)))
        : this.value(name, [of, when], () => only(() => (of ? this.rows.number(of) : { $literal: 1 })))
    const index = this.functions.push({ kind, of: taken, name: this.own.add(kind === 'count' || kind === 'count_different' ? 'count' : `${kind}_${name}`) }) - 1
    this.known.set(same, index)
    return index
  }
  private formula(expr: Expr): ReadFormula {
    return readFormula(expr, (kind, value, when) => this.add(kind, value, when))
  }

  /** The same as an expression, for an order and for HAVING. */
  private written(expr: Expr): Outer {
    switch (expr.kind) {
      case 'literal': {
        if (!exactOf(String(expr.value))) throw new NotWritten('This is no number.')
        return { part: number(String(expr.value)), mayBeEmpty: false }
      }
      case 'minus': { const of = this.written(expr.of); return { ...of, part: { $multiply: [of.part, -1] } } }
      case 'math': {
        const [left, right] = [this.written(expr.left), this.written(expr.right)]
        if (expr.op === '/') return { part: divided(left.part, right.part), mayBeEmpty: true }
        return { part: { [MATH[expr.op]]: [left.part, right.part] }, mayBeEmpty: left.mayBeEmpty || right.mayBeEmpty }
      }
      case 'call': {
        const { kind, value, when } = functionOf(expr)
        const of = (one: FunctionKind): Part => `$${this.functions[this.add(one, value, when)]!.name}`
        return kind === 'average' ? { part: divided(of('sum'), of('count')), mayBeEmpty: true } : { part: of(kind), mayBeEmpty: kind === 'min' || kind === 'max' }
      }
      default: throw new NotWritten('A formula is made of functions and numbers.')
    }
  }
  private condition(expr: Expr): Part {
    switch (expr.kind) {
      case 'not': return { $not: [this.condition(expr.of)] }
      case 'logic': return { [`$${expr.op}`]: partsOf(expr, expr.op).map((part) => this.condition(part)) }
      case 'compare': {
        if (expr.op === '!=') return { $not: [this.condition({ ...expr, op: '==' })] }
        const [left, right] = [this.written(expr.left), this.written(expr.right)]
        return allOf([...[left, right].filter(({ mayBeEmpty }) => mayBeEmpty).map(({ part }) => isThere(part)), { [SIGNS[expr.op]]: [left.part, right.part] }])
      }
      default: throw new NotWritten('HAVING needs a comparison.')
    }
  }
}
const MATH = { '+': '$add', '-': '$subtract', '*': '$multiply' } as const
const SIGNS = { '==': '$eq', '<': '$lt', '<=': '$lte', '>': '$gt', '>=': '$gte' } as const

