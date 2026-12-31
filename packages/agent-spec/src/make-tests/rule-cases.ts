/** The cases of one rule: each row, each edge, what is missing or wrong, the first and the last day on which it holds, and the days around them. */
import type { CheckedExpression } from '../expr/index.ts'
import { evaluateCondition } from '../expr/index.ts'
import { checkData } from '../schema/data-check.ts'
import { holdsOn } from '../schema/entry.ts'
import { givesList, takesAll } from '../schema/fits.ts'
import type { Row, Rule } from '../schema/rules.ts'
import type { Variant } from '../schema/variants.ts'
import { type CheckedRule, checkRule, evaluateRule, inputFor, type RuleResult, sameChoice, tableOf, valueOfChoice } from '../tables/index.ts'
import { type Case, chooseCases, inputOf } from './choose.ts'
import { dayOf, daysOf, noon } from './days.ts'
import { expectedOutput } from './expect.ts'
import { type Field, fieldsOf, MISSING, type Point, pointsOf } from './points.ts'
import { describedBy, sayInput, sayPoints, titleOf } from './say.ts'
import { type Draft, type Drafts, type JsonFields, type MakeOptions, runAt } from './types.ts'

const FAILED = { state: 'failed' } as const

export function casesOfRule(rule: Rule, { most }: MakeOptions): Drafts {
  if (rule.decided_by !== undefined) return { cases: [], notes: [`A person decides here (${rule.decided_by}), so there is nothing that code could expect.`] }
  const { checked, errors } = checkRule(rule)
  if (!checked) return { cases: [], notes: [`The rule has a mistake: ${errors[0]?.message ?? ''}`] }
  const days = daysOf([rule])!
  const at = noon(days.usual)
  const fields = fieldsOf(rule.input)
  if (fields.length === 0) return { cases: [], notes: ['The rule has no input.'] }

  const parts = partsOfRule(rule, checked, most)
  const drafts: Draft[] = []
  const notes: string[] = []
  for (const part of parts) {
    const { conditions, rows } = part
    const points = pointsIn(rule, part, fields, pointsOf(fields, conditions.flat(), at))
    if (points === null) {
      notes.push(`Every value of "${rule.table!.variants!.by}" has a variant, so the basis alone decides nothing, and there is no case for it.`)
      continue
    }
    const decide = (input: JsonFields) => markOf(checked, evaluateRule(checked, input, runAt(at)))
    const wanted = rows.flatMap((row, index) => (part.isOwn(row.id) ? [{ mark: `row ${row.id}`, may: mayLeadTo(row, fields, conditions[index]!, at, { points, chosenBy: rule.table?.variants?.by }) }] : []))
    const { cases, notes: said, bases, seen, isComplete } = chooseCases({
      fields, points, decide, most: part.most, others: part.variant === undefined ? 2 : 0, partsOf, wanted,
      // a table with many rows is asked less often, because each question goes through all of them
      budget: Math.ceil(Math.min(20_000, Math.ceil(2_000_000 / Math.max(1, rows.length))) / parts.length),
    })
    drafts.push(...cases.map((one) => draftOf(checked, fields, one, at, 'usual')))
    const [base] = [...bases.values()].filter(({ mark }) => !isFailure(mark))
    if (base && part === parts[0]) for (const which of ['before', 'first', 'last', 'after'] as const) if (days[which] !== null && days[which] !== days.usual) drafts.push(draftOf(checked, fields, base, noon(days[which]), which))

    const where = part.variant ? `In the variant "${part.variant.title}": ` : ''
    // what a small share of the cases leaves out is said once, for all variants
    if (part.variant === undefined || part.variant === null) notes.push(...said)
    const unreached = isComplete || part.variant ? wanted.filter(({ mark }) => !seen.has(mark)).map(({ mark }) => `"${mark.slice('row '.length)}"`) : []
    if (unreached.length > 0) notes.push(`${where}No case was found in which ${unreached.length === 1 ? 'the row' : 'one of the rows'} ${unreached.slice(0, 10).join(', ')}${unreached.length > 10 ? ` and ${unreached.length - 10} more` : ''} decides. Look at whether it can ever fit, or write a test of it by hand.`)
    if (!part.refuses) notes.push(...findings(checked, fields, bases, at).filter((finding) => !notes.includes(finding)))
  }
  const cases = [...new Map(drafts.map((draft) => [JSON.stringify(draft.same), draft])).values()]
  if (cases.length > most && parts.length > 1) notes.push(`Not every variant has cases: there is room for ${most}. Write a test over all variants for what has to hold in each of them.`)
  return { cases: cases.slice(0, most), notes }
}

// --- Variants -----------------------------------------------------------------------------------------------------------------------------

/** What gets cases of its own: the rule, or the basis of its table and each variant. */
interface Part {
  /** Undefined: the rule has no variants. Null: the basis. */
  variant: Variant | null | undefined
  rows: readonly Row[]
  conditions: (readonly CheckedExpression[])[]
  /** Whether a row is looked for. In a variant only those that are not as in the basis. */
  isOwn: (row: string) => boolean
  most: number
  /** The table decides nothing without a variant, so an error is what it is meant to give. */
  refuses?: boolean
}

function partsOfRule(rule: Rule, checked: CheckedRule, most: number): Part[] {
  const { way } = checked
  const whole = { isOwn: () => true, most, rows: rule.table?.rows ?? [] }
  if (way.by !== 'table' || !way.variants) return [{ ...whole, variant: undefined, conditions: conditionsOf(checked) }]
  const { variants } = way
  const all = rule.table!.variants!.of
  const own = Math.max(2, Math.floor(most / 2 / all.length))
  const refuses = variants.refuses
  return [
    { ...whole, variant: null, conditions: conditionsOf(checked), most: refuses ? 1 : Math.max(1, Math.ceil(most / 2)), ...(refuses && { refuses, isOwn: () => false }) },
    ...all.map((variant): Part => {
      const { table } = variants.byValue.get(sameChoice(variant.values[0]!))!
      const mine = new Set([...Object.keys(variant.cells ?? {}), ...(variant.rows ?? []).map(({ id }) => id)])
      return { variant, rows: tableOf({ ...rule, table: rule.table! }, variant).rows, conditions: table.rows.map(({ when }) => when), isOwn: (row) => mine.has(row), most: own }
    }),
  ]
}

/** The values to try in this part: the field that chooses the variant has only those that lead there. Null: there are none. */
function pointsIn(rule: Rule, { variant, conditions }: Part, fields: readonly Field[], points: Point[][]): Point[][] | null {
  if (variant === undefined) return points
  const { by, of } = rule.table!.variants!
  const place = fields.findIndex(({ name }) => name === by)
  if (variant) {
    const isColumn = conditions.flat().some(({ types }) => types.has(`\${input.${by}}`))
    const mine = (isColumn ? variant.values : variant.values.slice(0, 1)).map((value): Point => ({ value, kind: 'choice', note: '' }))
    return points.map((some, index) => (index === place ? mine : some))
  }
  const held = new Set(of.flatMap(({ values }) => values.map(sameChoice)))
  const isFree = ({ value }: Point) => value === MISSING || typeof value === 'object' || !held.has(sameChoice(value))
  const free = points[place]!.filter(isFree)
  if (free.some(({ kind }) => kind !== 'wrong' && kind !== 'shape')) return points.map((some, index) => (index === place ? free : some))
  const input = inputFor(rule, rule.table!.variants!, null, {})
  if (input === null) return null
  const value = valueOfChoice(input, by)!
  return points.map((some, index) => (index === place ? [{ value, kind: 'usual', note: '' }, ...free] : some))
}

/** The conditions of each row, or of each expression. */
function conditionsOf({ way }: CheckedRule): (readonly CheckedExpression[])[] {
  if (way.by === 'table') return way.table.rows.map(({ when }) => when)
  return way.by === 'expressions' ? way.fields.map(([, expression]) => [expression]) : []
}

/**
 * Values that let a row fit, for each field that has a plain cell in it: from the edges of this cell alone, so that a table with a thousand
 * rows does not look at the edges of all of them for each. An expression over several fields is left to trying.
 */
function mayLeadTo(row: Row, fields: readonly Field[], conditions: readonly CheckedExpression[], at: string, { points, chosenBy }: { points: readonly (readonly Point[])[]; chosenBy: string | undefined }): (readonly Point[] | null)[] {
  return fields.map((field, index) => {
    const { path: [name, ...inside] } = field
    const cell = Object.hasOwn(row.when, name!) ? row.when[name!] : undefined
    const mine = conditions.find(({ types }) => types.size === 1 && types.has(`\${input.${name}}`))
    if (inside.length > 0 || cell === undefined || !mine) return null
    return (field.name === chosenBy ? points[index]! : pointsOf([field], [mine], at)[0]!).filter(({ kind, value }) => {
      const result = evaluateCondition(mine, { input: value === MISSING ? {} : { [name!]: value }, run: runAt(at) })
      return kind !== 'wrong' && result.ok && result.value
    })
  })
}

const isFailure = (mark: string): boolean => mark.startsWith('fails ')

/** Of several rows, each one: a case for every combination of them would be far too many. */
const partsOf = (mark: string): string[] => (mark.startsWith('rows ') ? mark.slice('rows '.length).split(' ').map((row) => (row === '' ? 'no row' : `row ${row}`)) : [mark])

/** What tells two decisions apart: the row or the rows, or the fields that say yes or no. An amount that was calculated is another one each time. */
function markOf({ rule, way }: CheckedRule, result: RuleResult): string {
  if (!result.ok) return `fails ${result.code} ${(result.rows ?? []).join(' ')}`
  if (way.by === 'table') return takesAll(way.table.fits) && result.rows ? `rows ${result.rows.map(({ row }) => row).join(' ')}` : `row ${result.row}`
  const told = Object.entries(rule.output.properties).flatMap(([name, { type }]) => (type === 'boolean' ? [`${name} ${String(result.output[name])}`] : []))
  return `gives ${told.join(' ')}`
}

function draftOf(checked: CheckedRule, fields: readonly Field[], { points }: Pick<Case, 'points'>, at: string, day: 'usual' | 'before' | 'first' | 'last' | 'after'): Draft {
  const input = inputOf(fields, points)
  const holds = day !== 'before' && day !== 'after'
  const { decided, expect } = holds ? expectOf(checked, evaluateRule(checked, input, runAt(at))) : { decided: `The rule does not hold ${day === 'before' ? 'yet' : 'any more'}, so it decides nothing.`, expect: FAILED }
  const when = { usual: '', before: ', a day too early', first: ', on the first day', last: ', on the last day', after: ', a day too late' }[day]
  return {
    same: { input, day },
    title: titleOf(checked.rule.id, fields, points, when),
    ...describedBy(decided, ...sayPoints(fields, points), day === 'first' || day === 'last' ? `This is the ${day} day on which the rule holds.` : ''),
    at,
    input,
    expect,
  }
}

function expectOf({ rule }: CheckedRule, result: RuleResult): { decided: string; expect: Draft['expect'] } {
  if (!result.ok) return { decided: `The rule gives an error, and the run stops. ${result.message}`, expect: FAILED }
  const fits = rule.table?.fits ?? 'one'
  const { expressions, left } = expectedOutput(rule.output, result.output, { fromRows: givesList(fits) })
  const rows = takesAll(fits) && result.row !== 'otherwise' ? result.rows : undefined
  const names = (rows ?? []).slice(0, 10).map(({ row }) => `"${row}"`)
  const together = rows && (rows.length === 0 ? 'No row fits.' : rows.length === 1 ? `The row ${names[0]} fits.` : rows.length > names.length ? `The rows ${names.join(', ')} and ${rows.length - names.length} more fit.` : `The rows ${names.slice(0, -1).join(', ')} and ${names.at(-1)} fit.`)
  const said = [together ?? (result.row === undefined ? '' : result.row === 'otherwise' ? 'No row fits, so the output for all other cases is given.' : `The row "${result.row}" decides.`), left.length === 0 ? '' : `Not compared: ${left.join(', ')}.`]
  return { decided: said.filter((one) => one !== '').join(' '), expect: { state: 'done', ...(expressions.length > 0 && { output: expressions }) } }
}

/** What the rule expects now for the input of a case that was made before. */
export function decidedNow(rule: Rule, input: JsonFields, at: string): Draft['expect'] | null {
  const { checked } = checkRule(rule)
  if (checked && checked.way.by !== 'person' && !holdsOn(rule, dayOf(at))) return FAILED
  return checked && checked.way.by !== 'person' ? expectOf(checked, evaluateRule(checked, input, runAt(at))).expect : null
}

/** An error for an input that fits is a hole in the rule: nobody said what happens then. */
function findings(checked: CheckedRule, fields: readonly Field[], bases: ReadonlyMap<string, Case>, at: string): string[] {
  return [...bases.values()]
    .filter(({ mark, points }) => isFailure(mark) && checkData(checked.rule.input, inputOf(fields, points)).length === 0)
    .slice(0, 5)
    .map(({ points }) => {
      const result = evaluateRule(checked, inputOf(fields, points), runAt(at))
      return `With ${sayInput(fields, points)} the rule gives an error: ${result.ok ? '' : result.message}`
    })
}
