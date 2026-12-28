/** Whether the value of a condition fits its column, and how it is written for it. A value that does not fit is refused, and never becomes another one. */
import type { Scalar } from './driver.ts'
import { SqlFailure } from './failure.ts'
import { numberText, timeForColumn, type SimpleKind } from './values.ts'

export const doesNotFit = (column: string, holds: string): SqlFailure => new SqlFailure('refused', 'bad_input', `The value for "${column}" does not fit: the column holds ${holds}.`)

const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,9})?)?$/
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** `zone`: the one of the times that the database keeps without one. `digits`: of the longest number. A text stays as it is, and so does whatever the database has no sort for. */
export function fitting(column: string, kind: SimpleKind, value: Scalar, zone: string, digits?: number): string {
  switch (kind) {
    case 'integer':
    case 'decimal':
    case 'money':
    case 'float': {
      const number = numberText(value, digits)
      if (number === null) throw doesNotFit(column, 'numbers')
      return number
    }
    case 'boolean':
      if (!/^(true|false|0|1)$/.test(String(value))) throw doesNotFit(column, 'only true and false')
      return String(value)
    // it can be asked for with yes and no, and with a number
    case 'flag':
    case 'digit': return value === true || value === 'true' ? '1' : value === false || value === 'false' ? '0' : fitting(column, 'integer', value, zone, digits)
    case 'date':
    case 'moment':
    case 'local_moment': {
      const time = timeForColumn(String(value), kind, zone)
      if (time === null) throw doesNotFit(column, kind === 'date' ? 'days, such as 2027-03-31' : 'times, such as 2027-03-31T14:00:00Z')
      return time
    }
    case 'time':
    case 'clock':
      if (!TIME_OF_DAY.test(String(value))) throw doesNotFit(column, 'times of the day, such as 14:30')
      return String(value)
    case 'binary': throw doesNotFit(column, 'files')
    default: return String(value)
  }
}

/** The value for a column that holds ids alone. A longer text would be cut by the database, and then found. */
export function fittingId(column: string, value: Scalar): string {
  if (!ID.test(String(value))) throw doesNotFit(column, 'ids, such as 7c9e6679-7425-40de-944b-e07fc1f90ae7')
  return String(value)
}

/** A number of 24 bits comes with the digits of one with 53 (0.10000000149011612). The shortest one that is the same there is what was written. */
export function shortest(number: number): number {
  if (!Number.isFinite(number)) return number
  for (let digits = 1; digits <= 9; digits++) {
    const less = Number(number.toPrecision(digits))
    if (Math.fround(less) === number) return less
  }
  return number
}
