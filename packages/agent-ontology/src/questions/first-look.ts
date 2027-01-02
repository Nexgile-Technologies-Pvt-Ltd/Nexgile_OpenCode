/**
 * The filter in front of a question to documents (KNW-6): it lets through every document that can matter, and leaves away most of the others with the help of an index.
 * What is let through is looked at again, exactly (`document-rows.ts`). So this one may let too many through, and never too few: a number that a program has written as
 * a text, or a day that another one has written so, is let through and read afterwards.
 */
import type { Expr } from '@nexgile/agent-spec/expr'
import { moved } from '@nexgile/agent-spec/meanings'
import { dayAfter, FAR } from './clock.ts'
import { beginAt, nameOf, partsOf, type DocumentField, type DocumentRows } from './document-rows.ts'
import { Beside, withoutLists, WRITABLE, type Part } from './documents.ts'
import { textOf } from './write.ts'

type Filter = { [name: string]: Part }
/** Values between two ends, and besides them those of these types. */
interface Range {
  path: string
  ends: { $gte?: Beside; $lt?: Beside; $lte?: Beside; $gt?: Beside }
  types: string[]
}

/** `mayUse`: whether the document that the filter looks at is the one that holds the rows of this table. */
export function firstLook(rows: DocumentRows, conditions: ReadonlyArray<{ expr: Expr; own?: string }>, mayUse: (as: string) => boolean): Filter | null {
  const all = conditions.flatMap(({ expr, own = '' }) => looksOf(rows, expr, own, mayUse) ?? [])
  return written(joined(all))
}

type Look = Range | { filter: Filter }
const written = (looks: readonly Look[]): Filter | null => {
  const filters = looks.map((look) => ('filter' in look ? look.filter : filterOf(look)))
  return filters.length === 0 ? null : filters.length === 1 ? filters[0]! : { $and: filters }
}
const filterOf = ({ path, ends, types }: Range): Filter => ({ $or: [{ [path]: { ...ends } }, { [path]: { $type: types } }] })

/** The begin and the end of the same days are one range, so that an index is read between them and not from one to the end. */
function joined(looks: readonly Look[]): Look[] {
  const kept: Look[] = []
  for (const look of looks) {
    const other = 'filter' in look ? undefined : kept.find((one): one is Range => !('filter' in one) && one.path === look.path && String(one.types) === String(look.types) && !Object.keys(one.ends).some((end) => end.slice(0, 2) === Object.keys(look.ends)[0]!.slice(0, 2)))
    if (other && !('filter' in look)) Object.assign(other.ends, look.ends)
    else kept.push('filter' in look ? look : { ...look, ends: { ...look.ends } })
  }
  return kept
}

/** Null: nothing can be said about it. Several of them hold together. */
function looksOf(rows: DocumentRows, expr: Expr, own: string, mayUse: (as: string) => boolean): Look[] | null {
  if (expr.kind === 'logic' && expr.op === 'and') {
    const all = partsOf(expr, 'and').flatMap((part) => looksOf(rows, part, own, mayUse) ?? [])
    return all.length === 0 ? null : all
  }
  if (expr.kind === 'logic') {
    const all = partsOf(expr, 'or').map((part) => { const looks = looksOf(rows, part, own, mayUse); return looks && written(joined(looks)) })
    return all.every((one) => one !== null) ? [{ filter: oneOf(all as Filter[]) }] : null
  }
  if (expr.kind === 'call' && expr.name === 'one_of') {
    const [of, ...others] = expr.args
    const all = others.map((right) => looksOf(rows, { kind: 'compare', op: '==', left: of!, right, from: expr.from, to: expr.to }, own, mayUse))
    return all.every((one) => one !== null) ? [{ filter: oneOf(all.map((one) => written(one)!)) }] : null
  }
  const words = expr.kind === 'call' ? WORDS[expr.name] : undefined
  if (expr.kind === 'call' && words) {
    const field = rows.field(nameOf(expr.args[0]!), own)
    return field.sort === 'text' && mayUse(field.as) ? [{ filter: anyCase(rows, withoutLists(field.path), textOf(expr.args[1]!), words) }] : null
  }
  if (expr.kind !== 'compare' || expr.op === '!=') return null
  const [op, left, right] = rows.sides(expr, own)
  const field = left.is === 'text field' || left.is === 'day field' || left.is === 'number' ? left.field : null
  if (!field || !mayUse(field.as)) return null
  const path = withoutLists(field.path)
  if (left.is === 'text field') return op !== '==' ? null : right.is === 'text' ? sameText(rows, path, right.text) : right.is === 'address' ? [{ filter: anyCase(rows, path, right.text, 'whole') }] : null
  if (left.is === 'day field') {
    const look = right.is === 'day' ? dayLook(field, path, op, right.day) : null
    return look && [look]
  }
  if (right.is !== 'number' || right.fixed === null) return null
  // of cents the currency of each row can say how many of them make one
  if (field.kept !== null && !('moves' in field.kept)) return null
  const fixed = field.kept === null ? right.fixed : moved(right.fixed, -field.kept.moves)
  const near = fixed === null ? null : around(fixed)
  if (!near) return null
  const ends = op === '==' ? { $gte: near.low, $lte: near.high } : op === '<' || op === '<=' ? { $lte: near.high } : { $gte: near.low }
  return [{ path, ends, types: ['string'] }]
}

/** Several values of one field are one list, which an index can be read for. */
function oneOf(filters: readonly Filter[]): Filter {
  const [path] = Object.keys(filters[0]!)
  const lists = filters.map((filter) => { const inside = Object.keys(filter).length === 1 ? filter[path!] : undefined; return typeof inside === 'object' && inside !== null && '$in' in inside ? (inside as { $in: Part[] }).$in : null })
  return !path!.startsWith('$') && lists.every((list) => list !== null) ? { [path!]: { $in: lists.flat() } } : { $or: [...filters] }
}

/** A number of 64 bits is only close to what somebody has written, and it counts as what is written. So the ends lie a little outside. */
function around(text: string): { low: Beside; high: Beside } | null {
  const value = Number(text)
  if (!Number.isFinite(value) || Math.abs(value) > 1e300) return null
  const more = Math.abs(value) * 1e-14
  return { low: new Beside('about', String(value - more)), high: new Beside('about', String(value + more)) }
}

const WORDS: Readonly<Record<string, 'whole' | 'begin'>> = { same_word: 'whole', begins_word: 'begin' }
/** A text in which capitals do not count: an address, or what somebody looks for. Its first letters are in the index in one of few ways. A number and an id can be this text too when somebody writes them down. */
const anyCase = (rows: DocumentRows, path: string, text: string, where: 'whole' | 'begin'): Filter =>
  ({ $or: [{ [path]: { $in: rows.texts.beside(text, 'begins'), $regex: rows.pattern(text, where), $options: 'i' } }, { [path]: { $type: [...WRITABLE] } }] })

/** Everything that is this text when somebody writes it down: also a number, yes or no, a time and an id. */
function sameText(rows: DocumentRows, path: string, text: string): Look[] | null {
  if (/^-?(infinity|nan)$/i.test(text)) return null
  const values: Part[] = [rows.texts.beside(text)]
  if (text === 'true' || text === 'false') values.push(text === 'true')
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(text) && !Number.isNaN(Date.parse(text))) values.push(new Beside('moment', text))
  if (/^[0-9a-f]{24}$/i.test(text)) values.push(new Beside('id', text.toLowerCase()), text.toLowerCase())
  if (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(text)) values.push(new Beside('uuid', text.toLowerCase()))
  const near = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(text) ? around(text) : null
  const same: Filter = { [path]: { $in: values } }
  return [{ filter: near ? { $or: [same, { [path]: { $gte: near.low, $lte: near.high } }] } : same }]
}

/** What is beyond the last day there is counts as this day, and what is before the first one as that one, so there the range is open. */
function dayLook(field: DocumentField, path: string, op: string, day: string): Range | null {
  if (field.isInDigits) {
    const digits = new Beside('about', day.replaceAll('-', ''))
    const ends = op === '==' ? { $gte: digits, $lte: digits } : op === '>=' ? { $gte: digits } : op === '>' ? { $gt: digits } : op === '<' ? { $lt: digits } : { $lte: digits }
    return { path, ends, types: ['string', 'timestamp', 'date'] }
  }
  const begin = (one: string): Beside => beginAt(one, field.sort === 'day' ? field.clocks.from : field.clocks.to)
  const from = day !== FAR.first && { $gte: begin(day) }
  const until = day !== FAR.last && { $lt: begin(dayAfter(day)) }
  const ends: { [name: string]: Part } = op === '==' ? { ...from, ...until } : op === '>=' ? { ...from } : op === '>' ? { $gte: begin(day === FAR.last ? day : dayAfter(day)) } : op === '<' ? { $lt: begin(day) } : { ...until }
  if (Object.keys(ends).length === 0) return null
  return { path, ends, types: ['string', 'timestamp'] }
}
