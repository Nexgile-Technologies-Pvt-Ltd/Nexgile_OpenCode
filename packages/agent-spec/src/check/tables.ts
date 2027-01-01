/** What the rows of a decision table forget together: two for one case, none for another, and one that never decides (docs/agents/checks.md). */
import { startOf } from '../cut/index.ts'
import { filePath, type ProblemPath } from '../schema/index.ts'
import type { Fits } from '../schema/fits.ts'
import type { Cell, Rule, Table } from '../schema/rules.ts'
import type { Json } from '../schema/values.ts'
import { type Cases, checkTable, heldCells, inputOf, sayCell, sayWhen, tableOf } from '../tables/index.ts'
import { HERE, listed, type Add, type Found } from './finding.ts'
import type { Known } from './known.ts'

/** Of one table. The first ones are repaired first, and often others go with them. The editor of the table shows all. */
const MOST = 5
/** A part of what the editor spends for one table, because a package can hold many. */
const WORK = 5_000_000
/** Of all variants of one table together. */
const MOST_OF_VARIANTS = 20
const OTHERWISE = 'otherwise'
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

/** One part of a table that decides alone: the basis, or a variant with everything that it has from there. */
interface Part {
  rule: Pick<Rule, 'input' | 'output'> & { table: Table }
  /** Where a row stands in the file, or the part itself. */
  pathOf: (row: string | null) => ProblemPath
}
type Problem = Pick<Found, 'code' | 'path' | 'message' | 'fix'>

export function checkTables(known: Known, add: Add): void {
  for (const rule of Object.values(known.pkg.rules)) {
    if (!rule.table) continue
    const file = filePath('rules', rule.id)
    const { table } = rule
    const whole = { ...rule, table }
    const { variants } = table
    const placeOf = new Map(table.rows.map(({ id }, index) => [id, index]))
    const inBasis = (row: string | null): ProblemPath => (row === null ? ['table'] : ['table', 'rows', placeOf.get(row)!])
    // a basis that never decides alone is looked at in its variants
    const basis = variants?.when_none === 'refuse' ? [] : problemsOf({ rule: variants ? { ...rule, input: inputOf(whole, null), table: tableOf(whole, null) } : whole, pathOf: inBasis }, WORK)
    for (const problem of basis) add({ ...problem, file })
    if (!variants) continue
    // what a variant has from the basis is said there, and what several of them have alike is said once
    const said = new Set(basis.map(({ message }) => message))
    const found = new Map<string, { problem: Problem; titles: string[]; nth: number }>()
    variants.of.forEach((variant, index) => {
      const own = new Map(variant.rows?.map(({ id }, place) => [id, place]))
      const at: ProblemPath = ['table', 'variants', 'of', index]
      const pathOf = (row: string | null): ProblemPath =>
        row === null ? at : own.has(row) ? [...at, 'rows', own.get(row)!] : Object.hasOwn(variant.cells ?? {}, row) ? [...at, 'cells', row] : at
      problemsOf({ rule: { ...rule, input: inputOf(whole, variant), table: tableOf(whole, variant) }, pathOf }, Math.ceil(WORK / Math.min(10, variants.of.length))).forEach((problem, nth) => {
        if (said.has(problem.message)) return
        const one = found.get(problem.message)
        if (one) one.titles.push(variant.title)
        else found.set(problem.message, { problem, titles: [variant.title], nth })
      })
    })
    // a case that nothing decides comes first, and the first problem of each variant before the second one of any, so that no variant stands behind the others
    const all = [...found.values()].sort((a, b) => Number(b.problem.code === 'TABLE_CASE_WITHOUT_ROW') - Number(a.problem.code === 'TABLE_CASE_WITHOUT_ROW') || a.nth - b.nth)
    const [told, left] = [all.slice(0, MOST_OF_VARIANTS), all.slice(MOST_OF_VARIANTS)]
    const others = [...new Set(left.flatMap(({ titles }) => titles))]
    told.forEach(({ problem, titles }, index) => {
      const more = left.length > 0 && index === told.length - 1 ? ` This table has ${left.length === 1 ? 'one more problem' : `${left.length} more problems`} of this sort, in ${others.length === 1 ? 'the variant' : 'the variants'} ${listed(others, 5)}.` : ''
      add({ ...problem, file, message: `${titles.length === 1 ? `In the variant "${titles[0]}"` : `In the variants ${listed(titles, 5)}`}: ${problem.message}${more}` })
    })
    variants.of.forEach((variant, index) => {
      const held = heldCells(whole, variant)
      if (held.length === 0) return
      const [first] = held
      const cell: ProblemPath = first!.row === OTHERWISE ? [OTHERWISE, 'then', first!.name] : ['cells', first!.row, first!.side, first!.name]
      add({
        code: 'VARIANT_HOLDS_AGAINST_CHANGE', file, path: ['table', 'variants', 'of', index, ...cell],
        message: `The basis has changed "${first!.name}" in the row "${first!.row}" from ${say(first!.side, first!.was!)} to ${say(first!.side, first!.basis!)}, and the variant "${variant.title}" keeps its own value, ${say(first!.side, first!.own)}.${held.length > 1 ? ` There ${held.length === 2 ? 'is one more cell' : `are ${held.length - 1} more cells`} like this in the variant.` : ''}`,
        fix: `Look whether the own value still holds ${HERE}. If it does, write what the basis says now under "basis" of that row; if not, take the cell out of the variant.`,
      })
    })
  }
}

const say = (side: 'when' | 'then', value: Json): string => (value === null ? (side === 'when' ? '"anything"' : 'nothing') : `"${side === 'when' ? sayCell(value as Cell) : typeof value === 'string' ? value : JSON.stringify(value)}"`)

function problemsOf({ rule, pathOf }: Part, work: number): Problem[] {
  const found: Problem[] = []
  const { overlaps, gaps, emptyGives, never, isMore } = checkTable(rule, { most: MOST, work })
  const { fits = 'one' } = rule.table
  const more = (index: number, list: readonly unknown[], isThere: boolean) => (isThere && index === list.length - 1 ? ' There are more like this in the table.' : '')

  overlaps.forEach(({ rows: [first, second], isSame, ...cases }, index) => found.push({
    code: 'TABLE_ROWS_OVERLAP', path: pathOf(second),
    message: `The rows "${first}" and "${second}" both fit ${when(cases)}, and ${WRONG[fits] ?? 'they give amounts in different currencies'}.${more(index, overlaps, isMore.overlaps > 0)}`,
    fix: isSame
      ? `Make one row of the two ${HERE}, because both give the same.`
      : (FIX[fits] ?? `Give both rows the same currency ${HERE}, or narrow one of the two.`),
  }))
  // with no row the table gives an empty list, 0, or nothing, and that is right
  if (!emptyGives) gaps.forEach((cases, index) => {
    const row = asRow(cases.when)
    found.push({
      code: 'TABLE_CASE_WITHOUT_ROW', path: pathOf(null),
      message: `No row of the table fits ${when(cases)}.${more(index, gaps, isMore.gaps)}`,
      fix: `${row === null ? 'Add a row for these cases' : `Add a row with ${row}`} to the table ${HERE}, or say under "otherwise" what is decided in all other cases.`,
    })
  })
  for (const { row, why } of never.slice(0, MOST)) {
    const isAbove = fits === 'first'
    const above = why.kind === 'above' && why.by.length > 0
      ? `the ${isAbove ? '' : 'more important '}${why.by.length === 1 ? 'row' : 'rows'} ${listed(why.by, 5)}${isAbove ? ' above' : ''} ${why.by.length === 1 ? 'takes' : 'take'}`
      : `the ${isAbove ? 'rows above' : 'more important rows'} take`
    found.push({
      code: 'TABLE_ROW_NEVER_REACHED', path: pathOf(row),
      message: why.kind === 'impossible' ? `The row "${row}" can never fit: no value of "${why.field}" is what it asks for.` : `The row "${row}" never decides anything, because ${above} all its cases.`,
      fix: why.kind === 'impossible' ? `Correct the condition for "${why.field}" ${HERE}, or take the row out.` : isAbove ? `Move the row ${HERE} further up, or take it out.` : `Narrow the other rows ${HERE}, change what is more important under "order", or take this row out.`,
    })
  }
  return found
}

function when({ when: conditions, example }: Cases): string {
  const said = sayWhen(conditions)
  if (said === '') return 'every case'
  return said.length > LONGEST ? `some cases, such as ${startOf(JSON.stringify(example), LONGEST)}` : `when ${said}`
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
