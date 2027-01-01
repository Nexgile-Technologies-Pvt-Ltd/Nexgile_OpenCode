/** Is a link what the map says? The values on the side "from" find their row on the other side, and as many of them as the entry says. */
import type { EntryContent } from '../entry/entry.ts'
import { placeOf, type TableDescription } from '../from-sql/describe.ts'
import { failed, fieldsAt, namesIn, notRun, passed, sideOf, WHY_NOT, type Checked, type FieldAt, type Finding } from './look.ts'
import { noRows, suchAs } from './objects.ts'
import type { RowQuestions } from './rows.ts'
import { count, listed, of, percent } from './say.ts'

/** From this share of rows with a partner on, the link is right and the others are wrong rows. Below it, the link itself is in doubt. */
export const HOLDS = 0.9

export interface LinkNumbers {
  /** Rows with a value, and how many of them find a partner. Null: nobody could look. */
  rows: number | null
  found: number
  several: number
}
export interface LinkLook {
  results: Checked[]
  numbers: LinkNumbers
  /** Across two sources: which side of it holds the key. Missing when nobody could count. */
  holds?: 'from' | 'to'
}

export interface LinkEnd {
  object: EntryContent
  table: TableDescription
}

/** The objects come from `withPersonalMarks`: what they mark as personal is never shown. */
export async function checkLink(link: EntryContent, from: LinkEnd, to: LinkEnd, rows: RowQuestions): Promise<LinkLook> {
  const unknown = (note: string): LinkLook => ({ results: [notRun('partner', note), notRun('how many', note)], numbers: { rows: null, found: 0, several: 0 } })
  const [fromFields, toFields] = [fieldsAt(from.object), fieldsAt(to.object)]
  const pick = (fields: readonly FieldAt[], names: readonly string[]) => names.map((name) => fields.find(({ field }) => field === name))
  const [left, right] = [pick(fromFields, sideOf(link, 'from')), pick(toFields, sideOf(link, 'to'))]
  if (left.length === 0 || left.length !== right.length || left.includes(undefined) || right.includes(undefined)) return { ...unknown(''), results: [failed('partner', [], 'One of its fields is no field of its object any more.')] }
  const [ours, theirs] = [left as FieldAt[], right as FieldAt[]]
  const columns = ours.map(({ column }) => column)
  const when = whenOf(link, fromFields)
  // the key names the row, and the value says what is wrong with it. What is personal of the two stays where it is
  const key = pick(fromFields, namesIn(from.object.key)).filter((one) => one !== undefined)
  const shown = [...new Map([...key, ...ours].map((one) => [one.field, one])).values()].filter(({ personal }) => !personal)

  const answer = await rows.partners({ from: { table: from.table, columns }, to: { table: to.table, columns: theirs.map(({ column }) => column) }, ...(when ? { when } : {}), show: shown.map(({ column }) => column) })
  if (!answer.ok) return unknown(WHY_NOT[answer.why])
  const { rows: looked, all, found, several, without, withSeveral } = answer.value
  if (looked === 0) return unknown(from.table.rows.count === 0 || from.table.someRowsOnly ? noRows(from.table) : `No row of "${placeOf(from.table)}" has a value in ${listed(ours.map(({ field }) => field))}${when ? ' when this link holds' : ''}.`)

  const names = ours.map(({ field }) => field)
  const missing = looked - found
  const partner: Finding[] = missing === 0 ? [] : [{ code: 'no_partner', fields: names, count: missing, of: looked, text: `${of(missing, looked)} (${percent(missing, looked)}) ${missing === 1 ? 'finds' : 'find'} no partner${suchAs(shown, without)}.` }]
  const more = all ? undefined : `Only ${count(looked, 'row')} were looked at.`
  const holds = found >= HOLDS * looked
  const results = [holds ? passed('partner', partner, more) : failed('partner', partner, more)]

  const { many } = link
  const findings: Finding[] = several === 0 ? [] : [{ code: 'several_partners', fields: names, count: several, of: looked, text: `${of(several, looked)} ${several === 1 ? 'finds' : 'find'} more than one partner${suchAs(shown, withSeveral)}.` }]
  const saysOne = many === 'from' || many === 'none'
  if (many !== 'to' && many !== 'none') results.push(several > 0 && saysOne ? failed('how many', findings, 'This entry says that there is only one.') : passed('how many', findings))
  else {
    // the other way round: no two rows of "from" may mean the same one
    const other = await rows.twice({ table: from.table, columns, ...(when ? { when } : {}), show: ours.filter(({ personal }) => !personal).map(({ column }) => column) })
    if (!other.ok) results.push(notRun('how many', WHY_NOT[other.why]))
    else {
      const { twice, rows: whole, examples } = other.value
      if (twice > 0) findings.push({ code: 'several_from', fields: names, count: twice, of: whole, text: `${of(twice, whole)} mean the same partner as another one${suchAs(ours.filter(({ personal }) => !personal), examples)}.` })
      results.push(twice > 0 || (several > 0 && saysOne) ? failed('how many', findings, 'This entry says that there is only one.') : passed('how many', findings))
    }
  }
  return { results, numbers: { rows: looked, found, several } }
}

function whenOf(link: EntryContent, fields: readonly FieldAt[]): { column: string; equals: string } | null {
  const when = link.when as { field?: unknown; equals?: unknown } | undefined
  const at = fields.find(({ field }) => field === when?.field)
  return when && at ? { column: at.column, equals: String(when.equals) } : null
}
