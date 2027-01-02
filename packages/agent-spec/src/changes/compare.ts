/** Goes through the fields of two things along the table, and notes what is different. */
import { compareDecimals } from '../schema/data.ts'
import type { PartName } from '../schema/package.ts'
import type { Json } from '../schema/values.ts'
import { meaningOf, sameExpression } from './conditions.ts'
import { flip, neutral, type Around, type RiskRule, type Weight } from './risk.ts'
import { DATA, type Field, type JsonObject, keyOf, type Shape } from './table.ts'
import type { Change, ChangeKind, Risk, Thing, ValuePath } from './types.ts'
import { canonical, equal, movedAmong, pairBy } from './values.ts'

/** Where the comparison is. */
export interface At {
  file: string
  part: PartName
  id?: string
  title?: string
  inside: Thing[]
  before: ValuePath
  after: ValuePath
  around: Around
  /** What the steps in a branch do, for the two sides of it. */
  weigh?: (before: JsonObject | undefined, after: JsonObject | undefined) => Weight
}

/**
 * So many changes of each risk are kept. The lists of a package at its limits can have millions of other values, which nobody reads one by
 * one, and which need more memory than the program has. The numbers count all of them.
 */
export const MOST_OF_A_RISK = 20_000

/** What was found so far. */
export class Sink {
  readonly changes: Change[] = []
  readonly total: Record<Risk, number> = { riskier: 0, unclear: 0, neutral: 0, safer: 0 }
  /** The files in which something is different. */
  readonly files = new Set<string>()

  add(change: Change): void {
    this.files.add(change.file)
    if (++this.total[change.risk] <= MOST_OF_A_RISK) this.changes.push(change)
  }
}

const asObject = (value: Json | undefined): JsonObject => (value ?? {}) as JsonObject
const titleOf = (value: Json | undefined): string | undefined => {
  const { title, label } = asObject(value)
  return typeof title === 'string' ? title : typeof label === 'string' ? label : undefined
}
export const thing = (what: Thing['what'], id?: string, title?: string): Thing => ({ what, ...(id !== undefined && { id }), ...(title !== undefined && { title }) })

/** The place of something that is there on both sides. A side without it has no path. */
const under = (at: At, before: ValuePath, after: ValuePath, inside?: Thing): At => ({
  ...at,
  before: [...at.before, ...before],
  after: [...at.after, ...after],
  inside: inside ? [...at.inside, inside] : at.inside,
})

export function note(out: Sink, at: At, key: string, kind: ChangeKind, risk: Risk, before: Json | undefined, after: Json | undefined): void {
  out.add({
    key,
    kind,
    risk,
    file: at.file,
    part: at.part,
    ...(at.id !== undefined && { id: at.id }),
    ...(at.title !== undefined && { title: at.title }),
    inside: at.inside,
    path: { ...(kind !== 'added' && { before: at.before }), ...(kind !== 'removed' && { after: at.after }) },
    ...(before !== undefined && { before }),
    ...(after !== undefined && { after }),
  })
}
/** One value on each side; the kind follows from which of them is there. */
function noteValue(out: Sink, at: At, key: string, rule: RiskRule, before: Json | undefined, after: Json | undefined): void {
  note(out, at, key, before === undefined ? 'added' : after === undefined ? 'removed' : 'changed', rule(before, after, at.around), before, after)
}

/** All fields that a thing of this form has, without those that it shares with other shapes. */
function fieldsOf(shape: Shape, form: string | undefined): { key: string; name: string; field: Field }[] {
  const own = (of: Shape) => Object.entries(of.fields).map(([name, field]) => ({ key: keyOf(of, name, field), name, field }))
  if (form === undefined) return own(shape)
  const of = shape.forms!.shapes[form]!
  // a form can have less of a field than the others, such as the limit of a trigger: its own line counts
  return [...own(shape).filter(({ name }) => !Object.hasOwn(of.fields, name)), ...own(of)]
}
/** The fields that make the form: what a rule says when it becomes a table, and not its title. */
function formOf(shape: Shape, form: string, value: JsonObject): JsonObject {
  const names = ['kind', ...Object.keys(shape.forms!.shapes[form]!.fields).filter((name) => !Object.hasOwn(shape.fields, name))]
  return Object.fromEntries(names.filter((name) => value[name] !== undefined).map((name) => [name, value[name]!]))
}

/** `over`: shapes that share the fields of this one. What one of them says about a field counts, so that one change is told once. */
export function compareFields(out: Sink, at: At, shape: Shape, before: JsonObject, after: JsonObject, over: readonly Shape[] = []): void {
  if (shape === DATA) return compareData(out, at, before, after)
  const [was, is] = [shape.forms?.of(before), shape.forms?.of(after)]
  if (was !== is) note(out, at, `${shape.name}.kind`, 'changed', shape.forms!.risk(before, after, at.around), formOf(shape, was!, before), formOf(shape, is!, after))
  for (const { key, name, field } of fieldsOf(shape, was === is ? was : undefined)) if (!over.some(({ fields }) => Object.hasOwn(fields, name))) compareField(out, at, key, name, field, before, after)
  if (shape.and) compareFields(out, at, shape.and, before, after, [shape, ...over])
}

function compareField(out: Sink, at: At, key: string, name: string, field: Field, before: JsonObject, after: JsonObject): void {
  if (field.as === 'id' || field.as === 'steps') return
  const here = under(at, [name], [name])
  let [b, a]: (Json | undefined)[] = [before[name], after[name]]
  if (b === undefined && a === undefined) return
  if (field.absent) {
    b ??= field.absent(before)
    a ??= field.absent(after)
  }
  if (field.as === 'value' && field.means) [b, a] = [field.means(b), field.means(a)]
  if (equal(b, a)) return
  switch (field.as) {
    case 'value':
      if (b !== undefined && a !== undefined && field.same?.(b, a)) return
      return noteValue(out, here, key, field.risk, b, a)
    case 'text':
      return noteValue(out, here, key, field.risk ?? neutral, b, a)
    case 'expression':
      if (typeof b === 'string' && typeof a === 'string' && sameExpression(b, a, field)) return
      return noteValue(out, here, key, field.risk, b, a)
    case 'group':
      if (b === undefined || a === undefined) return noteValue(out, here, key, field.risk ?? neutral, b, a)
      return compareFields(out, here, field.shape, asObject(b), asObject(a))
    case 'data':
      if (b === undefined || a === undefined) return noteValue(out, here, key, neutral, b, a)
      return compareData(out, { ...under(at, [name], [name], thing(field.in ?? 'field')), around: { ...at.around, wide: at.around.wide || (at.part === 'actions' && name === 'input') } }, asObject(b), asObject(a))
    case 'set':
      return compareSet(out, here, key, field, b as Json[] | undefined, a as Json[] | undefined)
    case 'values': {
      const [was, is] = [asObject(b), asObject(a)]
      for (const one of new Set([...Object.keys(was), ...Object.keys(is)])) {
        const [x, y] = [was[one], is[one]]
        if (equal(x, y) || (field.expressions && sameCondition(field.expressions, x, y))) continue
        noteValue(out, under(here, [one], [one], thing('field', one)), key, field.one, x, y)
      }
      return
    }
    case 'items':
      return compareItems(out, here, key, field, (b ?? []) as JsonObject[], (a ?? []) as JsonObject[])
    case 'things':
      return compareThings(out, here, field, field.ordered?.(before) === true || field.ordered?.(after) === true, b, a)
    case 'limits':
      return compareLimits(out, here, key, b!, a!)
  }
}

/** `a > 1` and `a  >  1`. A text in a cell of a table is a value, and no expression. */
function sameCondition(form: 'text' | 'cell', a: Json | undefined, b: Json | undefined): boolean {
  const [x, y] = form === 'text' ? [a, b] : [asObject(a).expr, asObject(b).expr]
  return typeof x === 'string' && typeof y === 'string' && sameExpression(x, y)
}

function compareSet(out: Sink, at: At, key: string, field: Extract<Field, { as: 'set' }>, before: Json[] | undefined, after: Json[] | undefined): void {
  if (field.whole && (before === undefined || after === undefined)) return noteValue(out, at, key, field.whole, before, after)
  const [b, a] = [before ?? [], after ?? []]
  const name = field.whole ? `${key}.value` : key
  const says = (value: Json) => (field.expressions === true && typeof value === 'string' ? meaningOf(value) : value)
  const [had, has] = [new Set(b.map(says)), new Set(a.map(says))]
  b.forEach((value, index) => {
    if (!has.has(says(value))) noteValue(out, under(at, [index], []), name, field.one, value, undefined)
  })
  a.forEach((value, index) => {
    if (!had.has(says(value))) noteValue(out, under(at, [], [index]), name, field.one, undefined, value)
  })
}

function compareItems(out: Sink, at: At, key: string, field: Extract<Field, { as: 'items' }>, before: JsonObject[], after: JsonObject[]): void {
  const numbered = (list: JsonObject[]) => list.map((value, index) => ({ value, index }))
  const same = pairBy(numbered(before), numbered(after), ({ value }) => canonical(value))
  // one condition that is written in two ways is no change. An item without one is only like itself
  const { expression } = field
  const says = ({ value, index }: (typeof same.added)[number], side: string) => (expression !== undefined && typeof value[expression] === 'string' ? `${canonical(value, expression)} ${meaningOf(value[expression], field)}` : `${side} ${index}`)
  const written = pairBy(same.removed.map((item) => ({ ...item, says: says(item, 'before') })), same.added.map((item) => ({ ...item, says: says(item, 'after') })), (item) => item.says)
  const { pairs, removed, added } = pairBy(written.removed, written.added, ({ value }) => field.like(value))
  for (const [b, a] of pairs) noteValue(out, under(at, [b.index], [a.index]), key, field.one, b.value, a.value)
  for (const { value, index } of removed) noteValue(out, under(at, [index], []), key, field.one, value, undefined)
  for (const { value, index } of added) noteValue(out, under(at, [], [index]), key, field.one, undefined, value)
}

// --- Things with a name -----------------------------------------------------------------------------------------------------------------

export interface Named {
  id: string
  /** Its place under the list: a number or a name. */
  key: string | number
  value: JsonObject
}

export const byId = (list: readonly Json[] | undefined): Named[] => (list ?? []).map((value, index) => ({ id: asObject(value).id as string, key: index, value: asObject(value) }))
const byName = (group: Json | undefined): Named[] => Object.entries(asObject(group)).map(([name, value]) => ({ id: name, key: name, value: asObject(value) }))

/** Pairs by id, and what is left by what it says: then it only has another name. */
export function pairNamed(before: readonly Named[], after: readonly Named[]) {
  const ids = pairBy(before, after, ({ id }) => id)
  const renamed = pairBy(ids.removed, ids.added, ({ value }) => canonical(value, 'id'))
  return { pairs: ids.pairs, renamed: renamed.pairs, removed: renamed.removed, added: renamed.added }
}

function compareThings(out: Sink, at: At, field: Extract<Field, { as: 'things' }>, ordered: boolean, before: Json | undefined, after: Json | undefined): void {
  const { shape, one } = field
  const { what } = shape
  const [was, is] = field.by === 'id' ? [byId(before as Json[]), byId(after as Json[])] : [byName(before), byName(after)]
  // two connections often say the same, so another name is another connection there
  const { pairs, renamed, removed, added } = field.by === 'id' ? pairNamed(was, is) : { ...pairBy(was, is, ({ id }) => id), renamed: [] }
  const place = (b: Named | undefined, a: Named | undefined): At => {
    const from = under(at, b ? [b.key] : [], a ? [a.key] : [], thing(what, (a ?? b)!.id, titleOf((a ?? b)!.value)))
    return at.weigh && ((b ?? a)!.value.steps !== undefined) ? { ...from, around: { ...at.around, weight: at.weigh(b?.value, a?.value) } } : from
  }
  for (const thing of removed) noteValue(out, place(thing, undefined), shape.name, one, thing.value, undefined)
  for (const thing of added) noteValue(out, place(undefined, thing), shape.name, one, undefined, thing.value)
  for (const [b, a] of renamed) note(out, place(b, a), shape.name, 'renamed', 'neutral', b.id, a.id)
  for (const [b, a] of pairs) compareFields(out, place(b, a), shape, b.value, a.value)
  if (!ordered) return
  const newId = new Map(renamed.map(([b, a]) => [b.id, a.id]))
  const [old, now] = [was.map(({ id }) => newId.get(id) ?? id), is.map(({ id }) => id)]
  const moved = movedAmong(old, now)
  for (const id of moved) {
    const [b, a] = [was[old.indexOf(id)]!, is[now.indexOf(id)]!]
    const behind = (list: Named[], index: number): Json => (index === 0 ? {} : { behind: { ...thing(what, list[index - 1]!.id, titleOf(list[index - 1]!.value)) } })
    const here = place(b, a)
    note(out, here, shape.name, 'moved', (field.moved ?? neutral)(b.value, a.value, here.around), behind(was, old.indexOf(id)), behind(is, now.indexOf(id)))
  }
}

// --- Shapes of data ---------------------------------------------------------------------------------------------------------------------

function compareData(out: Sink, at: At, before: JsonObject, after: JsonObject): void {
  const [was, is] = [before.type as string, after.type as string]
  if (was !== is) note(out, at, 'data.kind', 'changed', DATA.forms!.risk(before, after, at.around), formOf(DATA, was, before), formOf(DATA, is, after))
  for (const { key, name, field } of fieldsOf(DATA, was === is ? was : undefined)) {
    if (name === 'properties') compareProperties(out, at, before, after)
    else if (name !== 'required') compareField(out, at, key, name, field, before, after)
  }
}

function compareProperties(out: Sink, at: At, before: JsonObject, after: JsonObject): void {
  const needed = (data: JsonObject, name: string) => ((data.required ?? []) as string[]).includes(name)
  const [was, is] = [asObject(before.properties), asObject(after.properties)]
  const wide = at.around.wide
  for (const name of new Set([...Object.keys(was), ...Object.keys(is)])) {
    const [b, a] = [was[name], is[name]]
    const here = under(at, ['properties', name], ['properties', name], thing('field', name, titleOf(a ?? b)))
    if (b === undefined || a === undefined) {
      const risk: Risk = !wide ? 'neutral' : b === undefined ? 'riskier' : 'safer'
      note(out, here, 'data.field', b === undefined ? 'added' : 'removed', risk, b && { ...asObject(b), required: needed(before, name) }, a && { ...asObject(a), required: needed(after, name) })
      continue
    }
    if (needed(before, name) !== needed(after, name)) {
      const added = needed(after, name)
      note(out, here, 'data.required', added ? 'added' : 'removed', wide ? (added ? 'safer' : 'riskier') : at.around.matters ? 'unclear' : 'neutral', undefined, undefined)
    }
    compareData(out, here, asObject(b), asObject(a))
  }
}

// --- Limits -----------------------------------------------------------------------------------------------------------------------------

const WINDOWS: readonly string[] = ['hour', 'day', 'week', 'month']

/** Below zero when `b` lets less through than `a`, above zero when it lets more through, null when nobody can say. */
function compareLimit(a: JsonObject, b: JsonObject): number | null {
  if ('sum_of' in a !== 'sum_of' in b) return null
  if ('sum_of' in a && (a.currency !== b.currency || !sameExpression(a.sum_of as string, b.sum_of as string))) return null
  const max = typeof a.max === 'string' ? compareDecimals(b.max as string, a.max) : Math.sign((b.max as number) - (a.max as number))
  // 5,000 an hour is more than 5,000 a day
  const [was, is] = [WINDOWS.indexOf(a.per as string), WINDOWS.indexOf(b.per as string)]
  if (a.per !== b.per && (was < 0 || is < 0)) return null
  const window = Math.sign(was - is)
  // one limit for the whole area is less than one for each agent in it
  if (a.for !== b.for && a.for !== 'area' && b.for !== 'area') return null
  const scope = a.for === b.for ? 0 : a.for === 'area' ? 1 : -1
  const signs = [max, window, scope]
  if (signs.some((sign) => sign > 0) && signs.some((sign) => sign < 0)) return null
  return Math.sign(max + window + scope)
}
function compareLimits(out: Sink, at: At, key: string, before: Json, after: Json): void {
  const none = (limit: Json) => !Array.isArray(limit) && asObject(limit).max === 'none'
  if (none(before) || none(after)) {
    if (none(before) !== none(after)) return note(out, at, `${key}.kind`, 'changed', none(after) ? 'riskier' : 'safer', before, after)
    return note(out, under(at, ['reason'], ['reason']), `${key}.reason`, 'changed', 'neutral', asObject(before).reason, asObject(after).reason)
  }
  const listed = (limit: Json) => (Array.isArray(limit) ? limit : [limit]).map((value, index) => ({ value: asObject(value), path: Array.isArray(limit) ? [index] : [] }))
  let left = pairBy(listed(before), listed(after), ({ value }) => canonical(value))
  const found: (typeof left)['pairs'] = []
  // first those that only differ in how much, then those that count the same thing
  for (const like of [['count_of', 'currency', 'per', 'for'], ['count_of', 'currency'], []]) {
    left = pairBy(left.removed, left.added, ({ value }) => canonical([...like.map((name) => value[name] ?? null), 'sum_of' in value]))
    found.push(...left.pairs)
  }
  for (const [b, a] of found) {
    const order = compareLimit(b.value, a.value)
    if (order === 0) continue
    note(out, under(at, b.path, a.path), key, 'changed', order === null ? 'unclear' : order > 0 ? 'riskier' : 'safer', b.value, a.value)
  }
  for (const { value, path } of left.removed) note(out, under(at, path, []), key, 'removed', 'riskier', value, undefined)
  for (const { value, path } of left.added) note(out, under(at, [], path), key, 'added', flip('riskier'), undefined, value)
}
