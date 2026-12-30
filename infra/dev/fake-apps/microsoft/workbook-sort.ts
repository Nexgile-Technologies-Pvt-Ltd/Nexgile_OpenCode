/**
 * Sorting in the made-up Excel (ACT-1, #2135): the cells of a range, or the rows of a table.
 *
 * - https://learn.microsoft.com/en-us/graph/api/rangesort-apply, https://learn.microsoft.com/en-us/graph/api/tablesort-apply
 * - https://learn.microsoft.com/en-us/graph/api/resources/sortfield
 * - https://support.microsoft.com/en-us/office/sort-data-in-a-range-or-table-62d0b95d-2a90-4610-a6ae-2e545c4a4654
 */
import { isRecord } from '../core.ts'
import { notPlayed, wrong, type Kit } from './workbook-kit.ts'
import { crosses, reorder } from './workbook-moves.ts'
import type { Place, Sheet, Value } from './xlsx.ts'

/** Which rows come first: numbers, texts, true and false, errors, and empty cells last whatever the direction. */
interface Key { ascending: boolean; values: readonly Value[] }
function orderOf(count: number, keys: readonly Key[], matchCase: boolean): number[] {
  const rank = (value: Value) => (value === '' || value === null ? 9 : typeof value === 'number' ? 0 : typeof value === 'boolean' ? 2 : /^#[A-Z/0!?]+$/.test(value) ? 3 : 1)
  const compare = (a: Value, b: Value, ascending: boolean): number => {
    const [x, y] = [rank(a), rank(b)]
    if (x === 9 || y === 9) return x - y
    const found = x !== y ? x - y : typeof a === 'string' && typeof b === 'string' ? (matchCase ? a.localeCompare(b, 'en', { caseFirst: 'lower' }) : a.toLowerCase().localeCompare(b.toLowerCase(), 'en')) : Number(a) - Number(b)
    return ascending ? found : -found
  }
  return Array.from({ length: count }, (_x, i) => i).sort((a, b) => {
    for (const { ascending, values } of keys) {
      const found = compare(values[a]!, values[b]!, ascending)
      if (found !== 0) return found
    }
    return a - b
  })
}

export function sortRows({ valuesAt }: Kit, sheet: Sheet, place: Place, body: Record<string, unknown>, hidden: ReadonlySet<number>): void {
  const { fields, matchCase, hasHeaders, orientation = 'Rows' } = body
  if (!Array.isArray(fields) || fields.length === 0) throw wrong('fields says by which columns to sort.')
  if (orientation !== 'Rows' && orientation !== 'Columns') throw wrong('orientation is Rows or Columns.')
  if (sheet.merged?.some(one => crosses(one, place))) throw wrong('To do this, all the merged cells need to be the same size.')
  const isColumns = orientation === 'Columns'
  const area = hasHeaders !== true ? place : isColumns ? { ...place, left: place.left + 1 } : { ...place, top: place.top + 1 }
  const width = isColumns ? area.bottom - area.top + 1 : area.right - area.left + 1
  // a filter hides rows, and they stay where they are
  const seen = Array.from({ length: (isColumns ? area.right - area.left : area.bottom - area.top) + 1 }, (_x, i) => i).filter(i => isColumns || !hidden.has(area.top + i))
  const values = valuesAt(sheet, area)
  const keys = fields.map((field: unknown): Key => {
    if (!isRecord(field) || !Number.isInteger(field.key) || Number(field.key) < 0 || Number(field.key) >= width) throw wrong(`key is the number of a column in the range, from 0 to ${width - 1}.`)
    if (field.sortOn !== undefined && field.sortOn !== 'Value') throw notPlayed(`sorting on ${String(field.sortOn)}`)
    const key = Number(field.key)
    return { ascending: field.ascending !== false, values: seen.map(i => {
      const value = isColumns ? values[key]![i]! : values[i]![key]!
      return field.dataOption === 'TextAsNumber' && typeof value === 'string' && value.trim() !== '' && !Number.isNaN(Number(value)) ? Number(value) : value
    }) }
  })
  const order = Array.from({ length: (isColumns ? area.right - area.left : area.bottom - area.top) + 1 }, (_x, i) => i)
  for (const [to, from] of orderOf(seen.length, keys, matchCase === true).entries()) order[seen[to]!] = seen[from]!
  reorder(sheet, area, order, isColumns)
}
