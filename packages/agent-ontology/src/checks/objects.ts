/** Is an object what the map says? Its key is different in each row, its fields hold something, and somebody still writes rows. */
import type { EntryContent } from '../entry/entry.ts'
import { columnOf, isUnique, placeOf, type TableDescription } from '../from-sql/describe.ts'
import { failed, fieldsAt, namesIn, notRun, passed, WHY_NOT, type Checked, type FieldAt, type Finding } from './look.ts'
import type { RowQuestions, Shown } from './rows.ts'
import { count, listed, of, quote, shownValue } from './say.ts'
import { daysBetween, keepsOldRows, timeColumns } from './time.ts'

/** From this share of empty rows on, a person hears that a field is nearly always empty. */
const MOSTLY = 0.9
/** After this many days without a new row, a person hears that the table may be out of use. */
export const OLD_DAYS = 365
/** With fewer rows, two fields with the same values are an accident. */
const ENOUGH = 10

export interface ObjectNumbers {
  /** Rows that were looked at. `all`: that is every row that the account sees. Null: nobody could look. */
  rows: number | null
  all: boolean
  /** The share of empty values, from 0 to 1, for each field that could be read. */
  empty: Record<string, number>
  /** The newest day that says something about the age of a row, with its field or column. */
  newest: { day: string; in: string } | null
}
export interface ObjectLook {
  results: Checked[]
  numbers: ObjectNumbers
}
export const NO_NUMBERS: ObjectNumbers = { rows: null, all: false, empty: {}, newest: null }

/**
 * `table` is what the database says about it now. Every column of the object is there: that is asked before (`places.ts`). The object comes
 * from `withPersonalMarks`: what it marks as personal is never shown. `examples` false: no value of a row is in the results, also not its day.
 */
export async function checkObject(object: EntryContent, table: TableDescription, rows: RowQuestions, today: string, examples = true): Promise<ObjectLook> {
  const fields = fieldsAt(object)
  const times = timeColumns(table)
  const asked = [...times.written, ...times.other]
  const fill = await rows.fill({ table, columns: fields.map(({ column }) => column), times: asked, today })
  const key = await checkKey(object, fields, table, rows)
  if (!fill.ok) return { results: [key, notRun('fields', WHY_NOT[fill.why])], numbers: NO_NUMBERS }

  const { rows: looked, all, empty, same, newest } = fill.value
  const shares = Object.fromEntries(fields.flatMap(({ field }, index) => (empty[index] === null || looked === 0 ? [] : [[field, empty[index]! / looked]])))
  const latest = (names: readonly string[], from: number) => names.map((name, index) => ({ day: newest[from + index] ?? null, in: name })).filter((one): one is { day: string; in: string } => one.day !== null).sort((a, b) => (a.day < b.day ? 1 : -1))[0] ?? null
  const [written, other] = [latest(times.written, 0), latest(times.other, times.written.length)]
  const isOld = (day: string) => daysBetween(day, today) > OLD_DAYS
  // a day that is not the time of the row can only show that the table is in use
  const age = written ?? (other && !isOld(other.day) ? other : null)
  const numbers: ObjectNumbers = { rows: looked, all, empty: shares, newest: age }
  return { results: [key, checkFields(fields, table, { looked, all, empty, same }), ...(age ? [checkAge(age, isOld(age.day) && !keepsOldRows(table), looked, today, examples)] : [])], numbers }
}

async function checkKey(object: EntryContent, fields: readonly FieldAt[], table: TableDescription, rows: RowQuestions): Promise<Checked> {
  const key = namesIn(object.key)
  const parts = key.map((name) => fields.find(({ field }) => field === name))
  // agents add up its rows, and never have to name one
  if (key.length === 0 && Array.isArray(object.key) && typeof object.questions === 'object' && object.questions !== null) return passed('key', [], 'It has no key: agents can count and add up its rows, and nobody can name a single one.')
  if (key.length === 0) return failed('key', [{ code: 'no_key', fields: [], count: 0, of: 0, text: 'This object has no key: nobody has said which fields make one of them different from all others.' }])
  if (parts.includes(undefined)) return failed('key', [], `${listed(key.filter((_, index) => parts[index] === undefined))} is a part of the key and no field of the object.`)
  const known = parts as FieldAt[]
  const columns = known.map(({ column }) => column)
  const isDeclared = isUnique(table, columns)
  // the database lets no row in that breaks it, but for a key other than the first one with an empty part
  if (isDeclared && columns.every((name) => columnOf(table, name)?.nullable === false)) return passed('key')

  const visible = known.filter(({ personal }) => !personal)
  const answer = await rows.twice({ table, columns, show: visible.map(({ column }) => column) })
  if (!answer.ok) return notRun('key', WHY_NOT[answer.why])
  const { rows: looked, all, twice, empty, examples } = answer.value
  if (looked === 0) return isDeclared ? passed('key') : notRun('key', noRows(table))
  const findings: Finding[] = []
  const [names, verb] = [listed(key), key.length === 1 ? 'is' : 'together are']
  if (twice > 0) findings.push({ code: 'key_twice', fields: key, count: twice, of: looked, text: `${names} ${verb} not different in each row: ${of(twice, looked)} share theirs with another one${suchAs(visible, examples)}.` })
  if (empty > 0) findings.push({ code: 'key_empty', fields: key, count: empty, of: looked, text: `${key.length === 1 ? `${names} is` : `One of ${names} is`} empty in ${of(empty, looked)}, and a key is never empty.` })
  return findings.length > 0 ? failed('key', findings) : passed('key', [], all || isDeclared ? undefined : `Only ${count(looked, 'row')} were looked at.`)
}

function checkFields(fields: readonly FieldAt[], table: TableDescription, { looked, all, empty, same }: { looked: number; all: boolean; empty: readonly (number | null)[]; same: readonly [string, string][] }): Checked {
  if (looked === 0) return notRun('fields', noRows(table))
  const findings: Finding[] = []
  const nameOf = (column: string) => fields.find((one) => one.column === column)!.field
  const wrong: Finding[] = []
  const unread: string[] = []
  fields.forEach(({ field, column, nullable }, index) => {
    const missing = empty[index]
    if (missing === null || missing === undefined) unread.push(field)
    else if (missing > 0) {
      const text = `${quote(field)} is empty in ${missing === looked ? `${looked === 1 ? 'the only row' : `all ${count(looked, 'row')}`}` : of(missing, looked)}`
      const allowsNothing = columnOf(table, column)?.nullable === true
      if (missing >= MOSTLY * looked && looked >= ENOUGH) findings.push({ code: 'mostly_empty', fields: [field], count: missing, of: looked, text: `${text}.` })
      // a column that must hold something can only hold a blank text, and then the entry is right about it
      if (!nullable && allowsNothing) wrong.push({ code: 'field_empty', fields: [field], count: missing, of: looked, text: `${text}, and this entry says that it always holds something.` })
    }
  })
  for (const [left, right] of looked >= ENOUGH ? same : []) findings.push({ code: 'always_same', fields: [nameOf(left), nameOf(right)], count: looked, of: looked, text: `${listed([nameOf(left), nameOf(right)])} say the same in all ${count(looked, 'row')} that were looked at.` })
  const notes = [all ? '' : `Only ${count(looked, 'row')} were looked at.`, unread.length > 0 ? `The account may not read ${listed(unread)}.` : ''].filter((note) => note !== '').join(' ')
  // a field that nobody could look at is no pass
  if (wrong.length === 0 && unread.length > 0) return { ...passed('fields', findings, notes), outcome: 'not_run' }
  return wrong.length > 0 ? failed('fields', [...wrong, ...findings.filter(({ fields: [name], code }) => code !== 'mostly_empty' || !wrong.some((one) => one.fields[0] === name))], notes || undefined) : passed('fields', findings, notes || undefined)
}

function checkAge(newest: { day: string; in: string }, isStale: boolean, looked: number, today: string, examples: boolean): Checked {
  if (!isStale) return passed('age')
  const years = Math.floor(daysBetween(newest.day, today) / 365.25)
  const old = `more than ${years <= 1 ? 'a year' : `${years} years`}`
  return passed('age', [{ code: 'stale', fields: [newest.in], count: looked, of: looked, text: `The newest row is ${examples ? `of ${newest.day} (${quote(newest.in)}), ${old} ago` : `${old} old (${quote(newest.in)})`}. Does anybody still use this?` }])
}

export const noRows = (table: TableDescription): string =>
  table.someRowsOnly ? `The account sees no row of "${placeOf(table)}": the database shows it only some of them.` : `"${placeOf(table)}" has no rows, so there is nothing to look at.`

/** `, such as id "7"`. The key of a row is shown, and nothing personal. */
export function suchAs(shown: readonly FieldAt[], examples: readonly Shown[]): string {
  if (examples.length === 0) return ''
  if (shown.length === 0) return ' (which ones is personal, so they are not shown here)'
  return `, such as ${examples.map((row) => shown.map(({ field }, index) => `${field} ${shownValue(row[index] ?? null)}`).join(', ')).join('; ')}`
}
