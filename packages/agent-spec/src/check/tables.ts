/** What the rows of a decision table forget together: two for one case, none for another, and one that never decides (docs/agents/checks.md). */
import { filePath } from '../schema/index.ts'
import type { Fits } from '../schema/fits.ts'
import type { Cell } from '../schema/rules.ts'
import { type Cases, checkTable, sayWhen } from '../tables/index.ts'
import { HERE, listed, type Add } from './finding.ts'
import type { Known } from './known.ts'

/** Of one table. The first ones are repaired first, and often others go with them. The editor of the table shows all. */
const MOST = 5
/** A part of what the editor spends for one table, because a package can hold many. */
const WORK = 5_000_000
/** Longer conditions are not written into a sentence. */
const LONGEST = 400

const WRONG: Partial<Record<Fits, string>> = {
  one: 'only one may',
  any: 'do not give the same',
  priority: 'they are equally important and do not give the same',
}
const FIX: Partial<Record<Fits, string>> = {
  one: `Narrow one of the two rows ${HERE}, or write "fits: first" into the table when the upper row decides.`,
  any: `Give both rows the same result ${HERE}, or narrow one of the two.`,
  priority: `Say under "order" ${HERE} which of the two results is more important, or narrow one of the two rows.`,
}

export function checkTables(known: Known, add: Add): void {
  for (const rule of Object.values(known.pkg.rules)) {
    if (!rule.table) continue
    const file = filePath('rules', rule.id)
    const { overlaps, gaps, emptyGives, never, isMore } = checkTable(rule, { most: MOST, work: WORK })
    const { fits = 'one' } = rule.table
    const placeOf = new Map(rule.table.rows.map(({ id }, index) => [id, index]))
    const more = (index: number, list: readonly unknown[], isThere: boolean) => (isThere && index === list.length - 1 ? ' There are more like this in the table.' : '')

    overlaps.forEach(({ rows: [first, second], isSame, ...cases }, index) => add({
      code: 'TABLE_ROWS_OVERLAP', file, path: ['table', 'rows', placeOf.get(second)!],
      message: `The rows "${first}" and "${second}" both fit ${when(cases)}, and ${WRONG[fits] ?? 'they give amounts in different currencies'}.${more(index, overlaps, isMore.overlaps > 0)}`,
      fix: isSame
        ? `Make one row of the two ${HERE}, because both give the same.`
        : (FIX[fits] ?? `Give both rows the same currency ${HERE}, or narrow one of the two.`),
    }))
    // with no row the table gives an empty list, 0, or nothing, and that is right
    if (!emptyGives) gaps.forEach((cases, index) => {
      const row = asRow(cases.when)
      add({
        code: 'TABLE_CASE_WITHOUT_ROW', file, path: ['table'],
        message: `No row of the table fits ${when(cases)}.${more(index, gaps, isMore.gaps)}`,
        fix: `${row === null ? 'Add a row for these cases' : `Add a row with ${row}`} to the table ${HERE}, or say under "otherwise" what is decided in all other cases.`,
      })
    })
    for (const { row, why } of never.slice(0, MOST)) {
      const isAbove = fits === 'first'
      const above = why.kind === 'above' && why.by.length > 0
        ? `the ${isAbove ? '' : 'more important '}${why.by.length === 1 ? 'row' : 'rows'} ${listed(why.by, 5)}${isAbove ? ' above' : ''} ${why.by.length === 1 ? 'takes' : 'take'}`
        : `the ${isAbove ? 'rows above' : 'more important rows'} take`
      add({
        code: 'TABLE_ROW_NEVER_REACHED', file, path: ['table', 'rows', placeOf.get(row)!],
        message: why.kind === 'impossible' ? `The row "${row}" can never fit: no value of "${why.field}" is what it asks for.` : `The row "${row}" never decides anything, because ${above} all its cases.`,
        fix: why.kind === 'impossible' ? `Correct the condition for "${why.field}" ${HERE}, or take the row out.` : isAbove ? `Move the row ${HERE} further up, or take it out.` : `Narrow the other rows ${HERE}, change what is more important under "order", or take the row out.`,
      })
    }
  }
}

function when({ when: conditions, example }: Cases): string {
  const said = sayWhen(conditions)
  if (said === '') return 'every case'
  return said.length > LONGEST ? `some cases, such as ${JSON.stringify(example).slice(0, LONGEST)}` : `when ${said}`
}

/** `"when": { amount: { more: "500.00" } }`, as it is written into the file. Null when it is long. */
function asRow(conditions: Readonly<Record<string, Cell>>): string | null {
  const write = (value: unknown): string => {
    if (Array.isArray(value)) return `[${value.map(write).join(', ')}]`
    return typeof value === 'object' && value !== null ? `{ ${Object.entries(value).map(([name, one]) => `${name}: ${write(one)}`).join(', ')} }` : JSON.stringify(value)
  }
  const row = `"when": ${write(conditions)}`
  return row.length > LONGEST ? null : row
}
