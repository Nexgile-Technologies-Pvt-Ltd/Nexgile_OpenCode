/** A column in which the source keeps its days as digits (docs/agents/questions.md, "Days that are kept as digits"): what the form offers, and what a column becomes. */
import { itemsOf, type Fields } from './form-parts'

/** 4 November 2026, as it can stand in a source. */
const DAYS_LIKE = [['yyyymmdd', '20261104'], ['yyyy-mm-dd', '2026-11-04']] as const
const isNumber = ({ type, format }: Fields): boolean => type === 'integer' || (type === 'string' && format === 'decimal')

/** In how many ways the column could hold days, each with an example. None: an amount of money, a list, a choice of a few words. A whole number has no lines between its digits. */
export function waysOfDays(field: Fields): ReadonlyArray<readonly [string, string]> {
  const { type, format, enum: choices, currency, currency_field: holder, unit, unit_field: unitHolder, kept_in: kept, rate } = field
  if (type === 'string' && format === 'date') return DAYS_LIKE
  if ([choices, currency, holder, unit, unitHolder, kept, rate].some((one) => one !== undefined)) return []
  return isNumber(field) ? DAYS_LIKE.slice(0, 1) : type === 'string' && format === undefined ? DAYS_LIKE : []
}

/** What a column says whatever it holds. */
const OF_ANY = new Set(['title', 'description', 'column', 'also', 'personal', 'ignore_changes', 'agents_may'])

/** The column with days that are written in this way. Null: they are no days, or real ones. `before`: what it was before somebody said that it holds days. */
export function withDays(field: Fields, way: string | null, before: Fields | null): Record<string, unknown> {
  const own = Object.entries(field).filter(([name]) => OF_ANY.has(name))
  if (way === null) {
    if (before) return Object.fromEntries([...own, ...Object.entries(before).filter(([name]) => !OF_ANY.has(name))])
    const { written: _way, ...others } = field
    return others
  }
  const made: Record<string, unknown> = { ...Object.fromEntries(own), type: 'string', format: 'date', nullable: true, written: way }
  if (!Array.isArray(field.agents_may)) return made
  // nobody adds days up
  const may = itemsOf(field.agents_may).filter((right) => right !== 'add_up')
  const { agents_may: _may, ...others } = made
  return may.length > 0 ? { ...others, agents_may: may } : others
}
