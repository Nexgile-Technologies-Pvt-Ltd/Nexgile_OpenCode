/** Answers the questions of a number out of rows in the memory, for the tests: one source that has every table, and does literally what `PartQuestion` says. */
import { valueAt } from '@nexgile/agent-spec/asked'
import { commonKeyMaker } from '@nexgile/agent-spec/key-rules'
import type { Expr } from '@nexgile/agent-spec/expr'
import { isObjectPlace, placeId, type FieldAt, type MapForNumbers, type Step } from '@nexgile/agent-spec/meanings'
import { by, exactOf, minus, plus, times, written, type Exact } from '../../questions/exact.ts'
import { partRead } from '../../questions/read.ts'
import type { Ask, DaySplit, PartCall, PartLine, PartQuestion, RatesQuestion } from '../index.ts'

export type Row = Record<string, string | null>
export type Rows = Record<string, Row[]>
type Part = MapForNumbers['things'][string]['in'][string]

const keyFields = ({ key }: { key: string | string[] }): string[] => [key].flat()
const DAY = 86_400_000
const FIRST = Date.UTC(1900, 0, 1)
/** The word of a day as an answer has it, worked out with the calendar of JavaScript. */
function dayWord(day: string, as: DaySplit): string {
  const [year, month] = [Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1]
  const days = (Date.parse(`${day.slice(0, 10)}T00:00:00Z`) - FIRST) / DAY
  const date = new Date(`${day.slice(0, 10)}T00:00:00Z`)
  const ofAllYears = { quarter_of_year: Math.floor(month / 3) + 1, month_of_year: month + 1, weekday: date.getUTCDay() || 7, day_of_month: date.getUTCDate() }
  return partRead(as, { year, quarter: year * 4 + Math.floor(month / 3), month: year * 12 + month, week: Math.floor(days / 7), day: days, ...ofAllYears }[as])
}

export class Memory implements Ask {
  readonly asked: PartQuestion[] = []
  readonly askedRates: RatesQuestion[] = []
  readonly askedFirst: string[] = []
  constructor(readonly map: MapForNumbers, readonly rows: Rows, readonly today = '2026-12-31') {}

  /** The row to which another one leads, or null. */
  private at(object: string, row: Row, way: readonly Step[]): Row | null {
    let [here, now, key]: [string, Row | null, string | null] = [object, row, null]
    for (const { from, to, link } of way) {
      if (now === null && key === null) return null
      if (!isObjectPlace(from)) {
        const part = Object.values(this.map.things[placeId(from)]!.in).find((one) => one.object === placeId(to))!
        here = placeId(to)
        now = this.ofThing(part, key)
        key = null
      } else if (link === null) {
        const part = Object.values(this.map.things[placeId(to)]!.in).find((one) => one.object === here)!
        key = this.keyInPart(now!, part)
        now = null
      } else {
        const { from: a, to: b } = this.map.links[link]!
        const [own, other] = 'object' in a && a.object === here ? [a, b] : [b, a]
        const fields = own.fields!
        if (other.object === undefined) { key = this.keyOf(now!, fields, own.key_rule ?? {}); now = null } else {
          const values: (string | null)[] = fields.map((field) => now![field] ?? null)
          here = other.object
          now = values.includes(null) ? null : this.partner(here, (one) => other.fields!.every((field, at) => one[field] === values[at]))
        }
      }
    }
    return now
  }
  private keyOf(row: Row, fields: readonly string[], rule: object): string | null { return commonKeyMaker(fields, rule)(fields.map((field) => row[field] ?? null)) }
  /** The key under which a row counts: the new number where it got one. */
  private keyInPart(row: Row, part: Part): string | null { return (part.moved_to === undefined ? null : this.keyOf(row, [part.moved_to], part)) ?? this.keyOf(row, keyFields(part), part) }
  /** The one row that stands for a thing: one that never moved, then the first one, then the one with the smallest key of its own. */
  private ofThing(part: Part, key: string | null): Row | null {
    if (part.moved_to === undefined && part.first_by === undefined) return this.partner(part.object, (row) => this.keyInPart(row, part) === key)
    const rank = (row: Row): string[] => [this.keyOf(row, keyFields(part), part) === key ? '0' : '1', (part.first_by === undefined ? '' : row[part.first_by]) || '~', ...this.map.objects[part.object]!.key.map((field) => row[field] ?? '~')]
    return key === null ? null : this.rows[part.object]!.filter((row) => this.keyInPart(row, part) === key)
      .toSorted((a, b) => { const [one, other] = [rank(a), rank(b)]; const at = one.findIndex((word, index) => word !== other[index]); return at < 0 ? 0 : one[at]! < other[at]! ? -1 : 1 })[0] ?? null
  }
  private partner(object: string, fits: (row: Row) => boolean): Row | null {
    const all = this.rows[object]!.filter(fits)
    if (all.length > 1) throw new Error(`A row leads to ${all.length} of ${object}, and the map says to one.`)
    return all[0] ?? null
  }

  private inRow(question: PartQuestion, row: Row) {
    const others = new Map<string, Row | null>([[question.object, row], ...[...question.ways].map(([object, way]) => [object, this.at(question.object, row, way)] as const)])
    const field = ({ object, field: name }: FieldAt): string | null => {
      if (!others.has(object)) throw new Error(`${object} is not among the ways of the question.`)
      const value = others.get(object)?.[name]
      return value === undefined || value === '' ? null : value
    }
    const column = (expr: Expr): string | null => {
      if (expr.kind === 'literal') return String(expr.value)
      if (expr.kind === 'call' && expr.name === 'today') return this.today
      if (expr.kind !== 'reference' || expr.reference.root !== 'row') throw new Error(`no value: ${expr.kind}`)
      return field({ object: expr.reference.path[0]!, field: expr.reference.path[1]! })
    }
    const isNumber = (expr: Expr): boolean => expr.kind === 'math' || expr.kind === 'minus' || (expr.kind === 'literal' && (expr.type === 'whole' || expr.type === 'decimal'))
    const amount = (expr: Expr): Exact | null => {
      if (expr.kind === 'minus') { const of = amount(expr.of); return of && { ...of, over: -of.over } }
      if (expr.kind !== 'math') { const text = column(expr); return text === null ? null : exactOf(text) }
      const [a, b] = [amount(expr.left), amount(expr.right)]
      return a && b && { '+': plus, '-': minus, '*': times, '/': by }[expr.op](a, b)
    }
    const fits = (expr: Expr): boolean => {
      switch (expr.kind) {
        case 'logic': return expr.op === 'and' ? fits(expr.left) && fits(expr.right) : fits(expr.left) || fits(expr.right)
        case 'not': return !fits(expr.of)
        case 'reference': return column(expr) === 'true'
        case 'compare': {
          if (isNumber(expr.left) || isNumber(expr.right)) {
            const [a, b] = [amount(expr.left), amount(expr.right)]
            if (!a || !b) return expr.op === '!='
            const less = minus(a, b).over
            return { '==': less === 0n, '!=': less !== 0n, '<': less < 0n, '<=': less <= 0n, '>': less > 0n, '>=': less >= 0n }[expr.op]
          }
          const [a, b] = [column(expr.left), column(expr.right)]
          if (a === null || b === null) return expr.op === '!='
          return { '==': a === b, '!=': a !== b, '<': a < b, '<=': a <= b, '>': a > b, '>=': a >= b }[expr.op]
        }
        case 'call': {
          const [first, ...rest] = expr.args
          const value = column(first!)
          if (expr.name === 'is_missing') return value === null
          if (expr.name === 'one_of') return value !== null && rest.some((one) => column(one) === value)
          throw new Error(`no condition: ${expr.name}`)
        }
        default: throw new Error(`no condition: ${expr.kind}`)
      }
    }
    return { field, column, amount, fits }
  }

  async part(question: PartQuestion): Promise<PartLine[]> {
    this.asked.push(question)
    const groups = new Map<string, { keys: (string | null)[]; rows: ReturnType<Memory['inRow']>[] }>()
    if (question.keys.length === 0) groups.set('[]', { keys: [], rows: [] })
    const part = question.once === undefined ? undefined : Object.values(this.map.things[question.once]!.in).find((one) => one.object === question.object)!
    for (const row of this.rows[question.object]!) {
      // a row without a key stands for itself
      const key = part ? this.keyInPart(row, part) : null
      if (part && key !== null && this.ofThing(part, key) !== row) continue
      const one = this.inRow(question, row)
      if (question.where && !one.fits(question.where)) continue
      if (question.days) { const day = one.field(question.days.of)?.slice(0, 10) ?? null; if (day === null || !question.days.spans.some(({ from, to }) => day >= from && day <= to)) continue }
      const keys = question.keys.map((key) => { if (key.by === 'level') throw new Error('Nothing lies in anything here.'); const value = one.field(key.field); return value === null || key.by === 'field' ? value : dayWord(value, key.by) })
      // not the value at a place, but all of them with how often each is there
      if (question.isOfValues) { const value = one.amount(question.calls[0]!.args[0]!); keys.push(value && written(value, 40)) }
      const name = JSON.stringify(keys)
      const group = groups.get(name) ?? { keys, rows: [] }
      groups.set(name, group)
      group.rows.push(one)
    }
    return [...groups.values()].map(({ keys, rows }) => ({ keys, values: question.calls.map((call) => this.value(question.isOfValues ? { name: 'count', args: call.args.slice(1) } : call, rows)) }))
  }

  private value({ name, args, share }: PartCall, rows: ReturnType<Memory['inRow']>[]): string | null {
    const only = name === 'count' ? args[0] : args[1]
    const counting = only ? rows.filter((row) => row.fits(only)) : rows
    if (name === 'count') return String(counting.length)
    if (name === 'count_different') return String(new Set(counting.flatMap((row) => row.column(args[0]!) ?? [])).size)
    const values = counting.flatMap((row) => row.amount(args[0]!) ?? [])
    if (name === 'percentile') { const found = valueAt(values.map(({ over, under }) => ({ value: { num: over, den: under, digits: 0 }, many: 1n })), share!); return found && written({ over: found.num, under: found.den }, 40) }
    if (name === 'sum') return written(values.reduce(plus, { over: 0n, under: 1n }), 40)
    return values.length === 0 ? null : written(values.reduce((a, b) => ((minus(a, b).over < 0n) === (name === 'min') ? a : b)), 40)
  }

  async firstDay({ object, field }: FieldAt): Promise<string | null> {
    this.askedFirst.push(`${object}.${field}`)
    return this.rows[object]!.flatMap((row) => row[field] || []).sort()[0] ?? null
  }

  async rates(question: RatesQuestion) {
    this.askedRates.push(question)
    const { object, rates: { currency, since, rate }, where, currencies, from, to } = question
    return this.rows[object]!.flatMap((row) => {
      const one = this.inRow({ object, ways: new Map(), where, days: null, keys: [], calls: [] }, row)
      const [code, day, worth] = [row[currency], row[since]?.slice(0, 10), row[rate]]
      return (where && !one.fits(where)) || !code || !currencies.includes(code) || !day || (from !== null && day < from) || day > to ? [] : [{ currency: code, since: day, rate: worth! }]
    })
  }
}
