/** The cases of one rule: each row, each edge, what is missing or wrong, the first and the last day on which it holds, and the days around them. */
import type { CheckedExpression } from '../expr/index.ts'
import { evaluateCondition } from '../expr/index.ts'
import { checkData } from '../schema/data-check.ts'
import { holdsOn } from '../schema/entry.ts'
import type { Row, Rule } from '../schema/rules.ts'
import { type CheckedRule, checkRule, evaluateRule, type RuleResult } from '../tables/index.ts'
import { type Case, chooseCases, inputOf } from './choose.ts'
import { dayOf, daysOf, noon } from './days.ts'
import { expectedOutput } from './expect.ts'
import { type Field, fieldsOf, MISSING, type Point, pointsOf } from './points.ts'
import { sayInput, sayPoints, titleOf } from './say.ts'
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

  const conditions = conditionsOf(checked)
  const points = pointsOf(fields, conditions.flat(), at)
  const decide = (input: JsonFields) => markOf(checked, evaluateRule(checked, input, runAt(at)))
  const rows = checked.way.by === 'table' ? checked.way.table.rows : []
  const { cases, notes, bases, isComplete } = chooseCases({
    fields, points, decide, most, others: 2,
    wanted: rows.map(({ id }, index) => ({ mark: `row ${id}`, may: mayLeadTo(rule.table!.rows[index]!, fields, conditions[index]!, at) })),
    // a table with many rows is asked less often, because each question goes through all of them
    budget: Math.min(20_000, Math.ceil(2_000_000 / Math.max(1, rows.length))),
  })

  const drafts = cases.map((one) => draftOf(checked, fields, one, at, 'usual'))
  const [base] = [...bases.values()].filter(({ mark }) => !isFailure(mark))
  if (base) for (const which of ['before', 'first', 'last', 'after'] as const) if (days[which] !== null && days[which] !== days.usual) drafts.push(draftOf(checked, fields, base, noon(days[which]), which))

  const unreached = isComplete ? rows.filter(({ id }) => !bases.has(`row ${id}`)).map(({ id }) => `"${id}"`) : []
  if (unreached.length > 0) notes.push(`No case was found in which ${unreached.length === 1 ? 'the row' : 'one of the rows'} ${unreached.slice(0, 10).join(', ')}${unreached.length > 10 ? ` and ${unreached.length - 10} more` : ''} decides. Look at whether it can.`)
  notes.push(...findings(checked, fields, bases, at))
  return { cases: drafts.slice(0, most), notes }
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
function mayLeadTo(row: Row, fields: readonly Field[], conditions: readonly CheckedExpression[], at: string): (readonly Point[] | null)[] {
  return fields.map((field) => {
    const { path: [name, ...inside] } = field
    const cell = Object.hasOwn(row.when, name!) ? row.when[name!] : undefined
    const mine = conditions.find(({ types }) => types.size === 1 && types.has(`\${input.${name}}`))
    if (inside.length > 0 || cell === undefined || !mine) return null
    return pointsOf([field], [mine], at)[0]!.filter(({ kind, value }) => {
      const result = evaluateCondition(mine, { input: value === MISSING ? {} : { [name!]: value }, run: runAt(at) })
      return kind !== 'wrong' && result.ok && result.value
    })
  })
}

const isFailure = (mark: string): boolean => mark.startsWith('fails ')

/** What tells two decisions apart: the row, or the fields that say yes or no. An amount that was calculated is another one each time. */
function markOf({ rule, way }: CheckedRule, result: RuleResult): string {
  if (!result.ok) return `fails ${result.code} ${(result.rows ?? []).join(' ')}`
  if (way.by === 'table') return `row ${result.row}`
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
    description: [decided, ...sayPoints(fields, points), ...(day === 'first' || day === 'last' ? [`This is the ${day} day on which the rule holds.`] : [])].join(' ').slice(0, 2_000),
    at,
    input,
    expect,
  }
}

function expectOf({ rule }: CheckedRule, result: RuleResult): { decided: string; expect: Draft['expect'] } {
  if (!result.ok) return { decided: `The rule gives an error, and the run stops. ${result.message}`, expect: FAILED }
  const { expressions, left } = expectedOutput(rule.output, result.output)
  const said = [result.row === undefined ? '' : result.row === 'otherwise' ? 'No row fits, so the output for all other cases is given.' : `The row "${result.row}" decides.`, left.length === 0 ? '' : `Not compared: ${left.join(', ')}.`]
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
