/** What a model has to know of the days of a table before it writes SQL itself, where no map describes the table (#2481). With a map `tell.ts` says it, and the question takes care of most of it. */
import type { ObjectField } from '../schema/objects.ts'
import type { AskableTable } from './askable.ts'
import { historyOf } from './histories.ts'
import { mayFind, standingOf } from './standings.ts'

/** A table as a database describes it. `isHidden`: whoever asks sees nothing of this column, or only a part. */
export interface DatabaseTable { name: string; primaryKey: readonly string[] | null; columns: ReadonlyArray<{ name: string; type: string; isHidden?: boolean }> }

/** What the types of all databases have in common: `numeric(12,2)`, `INT64`, `timestamp with time zone`, `tinyint(1)`. */
function fieldOf(type: string): ObjectField {
  const own = type.toLowerCase()
  const may = ['show', 'group', 'add_up']
  const text = { type: 'string', agents_may: may }
  if (/^(?:bool|bit$|bit\(1\)|tinyint\(1\))/.test(own)) return { type: 'boolean', agents_may: may } as unknown as ObjectField
  if (/^date$|^date\b(?!time)/.test(own)) return { ...text, format: 'date' } as unknown as ObjectField
  if (/^(?:timestamp|datetime|smalldatetime)/.test(own)) return { ...text, format: 'date-time' } as unknown as ObjectField
  if (/^(?:u?int|integer|bigint|smallint|tinyint|mediumint|serial|bigserial|hugeint|long|short|byte$)/.test(own)) return { type: 'integer', agents_may: may } as unknown as ObjectField
  if (/^(?:numeric|decimal|dec\b|number|bignumeric|real|double|float|money|smallmoney)/.test(own)) return { ...text, format: 'decimal' } as unknown as ObjectField
  return text as unknown as ObjectField
}

/** Null: there is nothing to say of its days. */
export function saysOfItsDays({ name, primaryKey, columns }: DatabaseTable): string | null {
  const fields = Object.fromEntries(columns.flatMap((column) => (column.isHidden ? [] : [[column.name, fieldOf(column.type)] as const])))
  const key = primaryKey ?? []
  // a key with a hidden column says nothing of how often one thing stands there
  if (key.some((one) => !Object.hasOwn(fields, one))) return null
  const table: Pick<AskableTable, 'key' | 'fields' | 'name' | 'title'> = { key: [...key], fields, name, title: name }
  const history = historyOf(table)
  if (history) {
    const { of, from, until, isToday } = history
    const today = isToday === undefined ? `${from} is not after today and ${until} is empty or not before today` : `${isToday} is true`
    return `Each row says what held from ${from} until ${until}, so one ${of.join(', ')} can have several rows. Today holds the row of which ${today}, and a question that names no time is about today. Beside a row of another table belongs the one that held on the day of that row.`
  }
  const standing = standingOf(table)
  if (!standing) return null
  const { each, times, of, amounts, isCopy } = standing
  const named = amounts.slice(0, 4).join(', ')
  const never = `${named} ${amounts.length > 1 ? 'are' : 'is'} never added up over several`
  const time = times.join(' and ')
  if (isCopy) {
    const now = each === 'reading' ? `the newest copy of each ${of.join(', ')}` : `the rows of the last ${time}`
    return `Each row is a copy of one ${of.join(', ')} as it was ${{ day: 'on', period: 'in', reading: 'at' }[each]} one ${time}, so each of them stands there again and again. A question that names no time is about ${now}, also when it only counts. Nothing is counted or added up over several ${each === 'period' ? 'periods' : each === 'day' ? 'days' : 'of these times'}.`
  }
  if (each === 'day') return `Each row says how it stood on one ${time}, so ${never} days: how it stands is the sum over the rows of the last ${time} of the time that is meant, and for each month over those of the last ${time} that stands there in that month.`
  if (each === 'reading') return `Each row says how it stood at the time of one reading (${time}), so ${never} readings: how it stands is the newest reading${of.length === 0 ? '' : ` of each ${of.join(', ')}`} of the time that is meant.`
  return `Each row says how it stood in one period (${time}), so ${never} periods: how it stands is the sum over the rows of the last ${time} of the time that is meant${mayFind(standing) ? '' : `. They are texts, so look first how they are written: "9" comes after "12"`}.`
}
