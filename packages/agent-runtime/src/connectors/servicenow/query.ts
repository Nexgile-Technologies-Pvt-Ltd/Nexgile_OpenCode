/**
 * The encoded query of a read (`state=2^category=billing^ORDERBYnumber`), made from conditions whose columns are known, and the same
 * conditions as a check of each record that comes back.
 *
 * A "^" ends a value and begins the next condition, and ServiceNow documents no way to write one inside a value. So such a value is refused.
 * The same holds for "javascript:", behind which ServiceNow would run a program.
 */
import { fillFromInput } from '@nexgile/agent-spec/expr'
import { PACKAGE_LIMITS, type Json as SpecJson, type TableReadCallSchema } from '@nexgile/agent-spec/schema'
import type { z } from 'zod'
import type { Json, ToolCall } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'
import type { ColumnKind, NamedColumn } from './columns.ts'
import { RECORD_KEY, type Searched, type SearchRight } from './rights.ts'
import { momentIn, storedMoment, toStored } from './values.ts'

type TableCall = z.infer<typeof TableReadCallSchema>
type Kind = NonNullable<TableCall['where']>[number]['is']

/** A condition with its value, before its column is known. */
export interface Condition {
  column: string
  is: Kind
  /** One for each comparison, several for `one_of`, none for `is_empty`. */
  values: Json[]
}

/** A condition whose column is known. */
interface Ready {
  path: string
  kind: ColumnKind
  is: Kind
  /** As they are stored. */
  values: string[]
}

export interface Query {
  /** `sysparm_query`. */
  text: string
  /** The columns that `fits` looks at. */
  columns: string[]
  /** What the account has to have the right to search or sort by. */
  searched: Searched[]
  /**
   * What the conditions say about a record. `no`: it is from the hours around a time. `unseen`: the account may not read what has to be
   * compared, so nobody can tell. `ignored`: the system has given a record for which another condition is not true.
   */
  fits(row: Readonly<Record<string, string>>): 'yes' | 'no' | 'unseen' | 'ignored'
}

const MAX_VALUE = 1_000
/** The largest difference between a clock on the earth and UTC, and one hour more. */
const ANY_ZONE_MS = 15 * 3_600_000

const OPERATORS = { equals: '=', not_equals: '!=', less: '<', at_most: '<=', more: '>', at_least: '>=', begins_with: 'STARTSWITH' } as const

const refused = (code: string, message: string) => new CallFailure('refused', code, message)

/** The conditions of a read with the values of its input. Nothing is asked for this. */
export function conditionsOf({ where = [] }: Pick<TableCall, 'where'>, { input, person }: Pick<ToolCall, 'input' | 'person'>): Condition[] {
  return where.map(({ column, is, value }) => {
    if (is === 'is_empty' || is === 'is_not_empty') return { column, is, values: [] }
    const what = `The value for "${column}"`
    const filled = fillFromInput(value as SpecJson, input as SpecJson, { person })
    // a condition without a value is never left out: that would give every record
    if (!filled.ok || filled.value === null) throw refused('bad_input', `${what} is missing.`)
    if (is !== 'one_of') return { column, is, values: [filled.value as Json] }
    if (!Array.isArray(filled.value) || filled.value.length === 0) throw refused('bad_input', `${what} has to be a list with at least one item.`)
    if (filled.value.length > PACKAGE_LIMITS.choices) throw refused('bad_input', `${what} has ${filled.value.length} items. At most ${PACKAGE_LIMITS.choices} are possible.`)
    return { column, is, values: filled.value as Json[] }
  })
}

function ready({ is, values }: Condition, { path, isDisplay, column: { kind } }: NamedColumn): Ready {
  if (isDisplay) throw refused('bad_operation', `"${path}" is compared by what is stored. Take ".display_value" out of the condition.`)
  if (kind === 'journal') throw refused('bad_operation', `ServiceNow ignores a condition on "${path}", because its text lies in the table "sys_journal_field". Read that table.`)
  if (is === 'begins_with' && kind !== 'text') throw refused('bad_operation', `"begins_with" is for texts, and "${path}" is none.`)
  return {
    path, kind, is,
    values: values.map((value) => {
      const stored = toStored(value, kind)
      const problem = 'problem' in stored ? stored.problem : problemOf(stored.text, is)
      if (problem !== null) throw refused('bad_input', `The value for "${path}" ${problem}.`)
      return (stored as { text: string }).text
    }),
  }
}

function problemOf(text: string, is: Kind): string | null {
  if (text === '') return 'is empty. Ask for empty columns with "is_empty"'
  if (text.length > MAX_VALUE) return `has more than ${MAX_VALUE.toLocaleString('en-US')} characters`
  if (text.includes('^')) return 'has the sign "^" in it. There it would begin another condition'
  if (/\p{Cc}/u.test(text)) return 'has a line break or another sign in it that cannot be searched'
  if (/^\s*javascript\s*:/i.test(text)) return 'begins with "javascript:". ServiceNow would run it as a program'
  if (text !== text.trim()) return 'has a space at its beginning or its end, at which an instance may not look'
  if (is === 'one_of' && text.includes(',')) return 'has a comma in it, and the items of the list are separated by commas'
  return null
}

export function queryOf(conditions: ReadonlyArray<{ condition: Condition; column: NamedColumn }>, order: ReadonlyArray<{ column: NamedColumn; down: boolean }>): Query {
  const all = conditions.map(({ condition, column }) => ready(condition, column))
  for (const { column: { path, isDisplay, column } } of order) if (isDisplay || column.kind === 'journal') throw refused('bad_operation', `Nothing can be sorted by "${path}"${isDisplay ? '.display_value' : ''}.`)
  const sorted = order.map(({ column: { path }, down }) => `ORDERBY${down ? 'DESC' : ''}${path}`)
  return {
    // the pages of a list need an order in which no two records are equal
    text: [...all.flatMap(partsOf), ...sorted, 'ORDERBYsys_id'].join('^'),
    columns: [...new Set(all.map(({ path }) => path))],
    searched: [...all.flatMap(({ path, kind, is }) => rightsFor(kind, is).map((right): Searched => [{ path, kind }, right])), ...order.map(({ column: { path, column } }): Searched => [{ path, kind: column.kind }, 'query_range']), RECORD_KEY],
    fits(row) {
      const seen = all.map((one) => {
        const stored = row[one.path]
        if (stored === undefined) return 'unseen'
        return holds(one, stored) ? 'yes' : one.kind === 'moment' ? 'no' : 'ignored'
      })
      return (['ignored', 'no', 'unseen'] as const).find((one) => seen.includes(one)) ?? 'yes'
    },
  }
}

function partsOf({ path, kind, is, values }: Ready): string[] {
  if (is === 'is_empty') return [`${path}ISEMPTY`]
  if (is === 'is_not_empty') return [`${path}ISNOTEMPTY`]
  if (kind === 'moment') return aroundMoments(path, is, values.map((value) => momentIn(value)!.getTime()))
  if (is === 'one_of') return [`${path}IN${values.join(',')}`]
  // an empty column is less than nothing
  return [...(is === 'less' || is === 'at_most' ? [`${path}ISNOTEMPTY`] : []), `${path}${OPERATORS[is]}${values[0]}`]
}

/** The rights that the parts of a condition need. */
function rightsFor(kind: ColumnKind, is: Kind): SearchRight[] {
  if (is === 'is_empty' || is === 'is_not_empty') return ['query_match']
  // the records are compared here, and nothing is asked
  if (kind === 'moment' && is === 'not_equals') return []
  if (kind !== 'moment' && (is === 'equals' || is === 'not_equals' || is === 'one_of')) return ['query_match']
  // these leave out the empty ones
  return is === 'less' || is === 'at_most' ? ['query_match', 'query_range'] : ['query_range']
}

/**
 * ServiceNow does not say in whose time zone it reads a time in a query. So it is asked for some hours more on both sides, and `fits` compares
 * what is stored, which is always UTC.
 */
function aroundMoments(path: string, is: Kind, moments: number[]): string[] {
  const from = `${path}>=${storedMoment(new Date(Math.min(...moments) - ANY_ZONE_MS))}`
  const to = `${path}<=${storedMoment(new Date(Math.max(...moments) + ANY_ZONE_MS))}`
  switch (is) {
    case 'less':
    case 'at_most': return [`${path}ISNOTEMPTY`, to]
    case 'more':
    case 'at_least': return [from]
    case 'not_equals': return []
    default: return [from, to]
  }
}

/** Capital letters and accents count for nothing in most instances, so here neither. */
const same = (one: string, other: string): boolean => one.trim().localeCompare(other.trim(), 'en', { sensitivity: 'base' }) === 0

function holds({ kind, is, values }: Ready, stored: string): boolean {
  if (is === 'is_empty') return stored === ''
  if (is === 'is_not_empty') return stored !== ''
  const [value] = values as [string]
  const isNumber = kind === 'whole' || kind === 'decimal'
  const compared = isNumber ? Number(stored) - Number(value) : stored < value ? -1 : stored > value ? 1 : 0
  switch (is) {
    case 'equals':
    case 'one_of': return values.some((one) => same(stored, one) || (isNumber && stored !== '' && Number(stored) === Number(one)))
    // whether an empty column is another one than this value is left to the system
    case 'not_equals': return !(isNumber ? stored !== '' && compared === 0 : stored === value)
    case 'begins_with': return same(stored.slice(0, value.length), value)
    default:
      // how texts are sorted is known to the system alone
      if (stored === '') return false
      if (!isNumber && kind !== 'moment' && kind !== 'day') return true
      return is === 'less' ? compared < 0 : is === 'at_most' ? compared <= 0 : is === 'more' ? compared > 0 : compared >= 0
  }
}
