/** A day that a query names without a column: a date, today, or so many days, months or years before or after it. */
import { parseDay } from '../expr/dates.ts'
import type { AskedExpr } from './parse.ts'
import { unitOf } from './parse.ts'
import { QueryError } from './problem.ts'
import { dayMoved, periodOf, unitAround, type PeriodUnit } from './periods.ts'

export const TODAY = new Set(['today', 'now', 'current_date', 'current_timestamp', 'getdate', 'getutcdate', 'sysdatetime', 'curdate', 'localtime', 'current_datetime'])
const ZERO_TIME = /^\d{4}-\d\d-\d\d(?:[ T]00:00(?::00(?:\.0+)?)?Z?)?$/

export const wholeOf = (expr: AskedExpr | undefined): number | null => (expr?.kind === 'number' && /^-?\d{1,6}$/.test(expr.value) ? Number(expr.value) : null)
/** The word of a unit, as a name, a text, or the first part of a function. */
export const unitIn = (expr: AskedExpr | undefined): PeriodUnit | null => (expr?.kind === 'text' ? (unitOf(expr.value) as PeriodUnit | null) : expr?.kind === 'name' && expr.table === null ? (unitOf(expr.name) as PeriodUnit | null) : null)

/** `'today'` and `'yesterday'`. Null: no day, or several. */
const dayOfWords = (words: string, today: string): string | null => { const days = periodOf(words, today); return days !== null && days.from === days.to ? days.from : null }

/** `isWanted`: a text can only be a day here, because it stands beside one. Null: this names no day. */
export function dayIn(expr: AskedExpr, today: string, isWanted: boolean): string | null {
  const wrong = (message: string): never => { throw new QueryError('bad_date', message, expr.from, expr.to) }
  const inside = (one: AskedExpr | undefined): string | null => (one === undefined ? null : dayIn(one, today, true))
  const later = (day: string | null, unit: PeriodUnit, by: number): string | null => (day === null ? null : (dayMoved(day, unit, by) ?? wrong('No calendar goes so far.')))
  switch (expr.kind) {
    case 'text':
    case 'day': {
      if (expr.kind === 'text' && !isWanted) return null
      const text = expr.value.trim()
      const named = expr.kind === 'text' ? dayOfWords(text, today) : null
      if (named !== null) return named
      if (!/^\d{4}-/.test(text)) return wrong(`This is no day. Write 2026-03-31, or days in words: during(column, 'last month').`)
      if (!ZERO_TIME.test(text)) return wrong('A day is written 2026-03-31. Columns with a time count by their day, so nobody asks for an hour.')
      return parseDay(text.slice(0, 10)) === null ? wrong(`There is no day ${text.slice(0, 10)}.`) : text.slice(0, 10)
    }
    case 'math': {
      if (expr.op !== '+' && expr.op !== '-') return null
      const sign = expr.op === '-' ? -1 : 1
      const [day, by] = [dayIn(expr.left, today, false), expr.right]
      if (day !== null) {
        if (by.kind === 'span') return later(day, by.unit as PeriodUnit, sign * by.count)
        const days = wholeOf(by)
        return days === null ? null : later(day, 'day', sign * days)
      }
      return expr.op === '+' && expr.left.kind === 'span' ? later(dayIn(expr.right, today, false), expr.left.unit as PeriodUnit, expr.left.count) : null
    }
    case 'call': {
      const { name, args } = expr
      if (TODAY.has(name)) return today
      // `begins_on <= during('today')`: the words of days where a day stands
      if (name === 'during' && args.length === 1 && args[0]!.kind === 'text') return dayOfWords(args[0]!.value, today) ?? wrong(`These are no day, or several of them. Write the one that is meant: today(), or '${today}'.`)
      const [first, second, third] = args
      if (name === 'date' && args.length === 1) return inside(first)
      if ((name === 'date' || name === 'make_date' || name === 'datefromparts' || name === 'date_from_parts') && args.length === 3) {
        const [year, month, day] = args.map(wholeOf)
        if (year === null || month === null || day === null) return null
        const text = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
        return parseDay(text) === null ? wrong(`There is no day ${text}.`) : text
      }
      if (name === 'date_trunc') {
        const [unit, of] = unitIn(first) ? [unitIn(first), second] : [unitIn(second), first]
        const day = unit && of ? dayIn(of, today, false) : null
        return day === null ? null : (unitAround(day, unit!)?.from ?? null)
      }
      if (name === 'last_day' || name === 'eomonth') { const day = args.length === 1 && first ? dayIn(first, today, false) : null; return day === null ? null : unitAround(day, 'month')!.to }
      if (name === 'add_months' || name === 'months_add') { const by = wholeOf(second); return by === null || !first ? null : later(dayIn(first, today, false), 'month', by) }
      if (name === 'dateadd' || name === 'timestampadd') { const [unit, by] = [unitIn(first), wholeOf(second)]; return unit === null || by === null || !third ? null : later(dayIn(third, today, false), unit, by) }
      if (name === 'date_add' || name === 'date_sub') {
        const sign = name === 'date_sub' ? -1 : 1
        const day = first ? dayIn(first, today, false) : null
        if (day === null || !second) return null
        if (second.kind === 'span') return later(day, second.unit as PeriodUnit, sign * second.count)
        const days = wholeOf(second)
        return days === null ? null : later(day, third ? (unitIn(third) ?? 'day') : 'day', sign * days)
      }
      return null
    }
    default: return null
  }
}
