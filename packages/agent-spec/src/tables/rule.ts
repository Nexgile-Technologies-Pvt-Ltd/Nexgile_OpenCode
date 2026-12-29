/**
 * Evaluates a rule of the business map. The result is what the rule decided, with the row of the table that decided it, or an error. A
 * rule never gives a part of its output, and never an output that does not fit its schema.
 */
import { checkData } from '../schema/data-check.ts'
import type { DataSchema } from '../schema/data.ts'
import { type Fits, givesOf, hasOrder, rowOf } from '../schema/fits.ts'
import type { Rule } from '../schema/rules.ts'
import { checkExpression, checkValue, decide, evaluate, evaluateValue, typeOfData, whyNotInto, whyNotOpened, whyTooLarge, writeInto } from '../expr/index.ts'
import type { CheckedExpression, CheckedValue, DecisionTable, ExprProblem, ExprTypes, ExprValues, Json } from '../expr/index.ts'
import { checkCell } from './cells.ts'
import { decideTogether, type GivenByRow, isFixed, orderOf, OTHERWISE, rankOf } from './together.ts'

export interface RuleProblem extends ExprProblem {
  /** Where in the file of the rule: `['table', 'rows', 3, 'when', 'country']`. */
  path: (string | number)[]
}

/** A rule that was checked and can be evaluated again and again. */
export interface CheckedRule {
  readonly rule: Pick<Rule, 'id' | 'input' | 'output'> & { table?: Pick<NonNullable<Rule['table']>, 'fits' | 'order'> }
  readonly way:
    | { by: 'expressions'; fields: ReadonlyArray<readonly [name: string, expression: CheckedExpression]> }
    | { by: 'table'; table: DecisionTable<Fits>; otherwise: CheckedValue | null }
    | { by: 'person'; role: string }
}

export interface RuleCheck {
  errors: RuleProblem[]
  warnings: RuleProblem[]
  /** Null when there is an error. */
  checked: CheckedRule | null
}

export function checkRule(rule: Pick<Rule, 'id' | 'input' | 'output' | 'expressions' | 'table' | 'decided_by'>): RuleCheck {
  const errors: RuleProblem[] = []
  const warnings: RuleProblem[] = []
  const types: ExprTypes = { input: typeOfData(rule.input) }
  const add = (list: RuleProblem[], problems: readonly (ExprProblem & { path?: (string | number)[] })[], path: (string | number)[]) =>
    list.push(...problems.map((problem) => ({ ...problem, path: [...path, ...(problem.path ?? [])] })))
  const given = rowOf(rule)
  const value = (json: Record<string, Json>, path: (string | number)[], there: ReadonlySet<string>): CheckedValue | null => {
    const check = checkValue(json, { ...types, there }, given)
    add(errors, check.errors, path)
    add(warnings, check.warnings, path)
    return check.value
  }

  let way: CheckedRule['way'] | null = null
  if (rule.expressions) {
    const fields: Array<readonly [string, CheckedExpression]> = []
    for (const [name, text] of Object.entries(rule.expressions)) {
      const check = checkExpression(text, types)
      add(errors, check.errors, ['expressions', name])
      const opened = check.expression && check.type?.kind !== 'boolean' ? whyNotOpened(check.expression.expr) : null
      if (opened) add(errors, [opened], ['expressions', name])
      add(warnings, check.warnings, ['expressions', name])
      const field = Object.hasOwn(rule.output.properties, name) ? rule.output.properties[name] : undefined
      const why = field && check.expression ? whyNotInto(check.expression.type, field) : null
      if (why) add(errors, [{ code: 'wrong_type', message: why, from: 0, to: text.length }], ['expressions', name])
      if (check.expression) fields.push([name, check.expression])
    }
    for (const name of rule.output.required ?? []) {
      if (!Object.hasOwn(rule.expressions, name)) add(errors, [{ code: 'missing', message: `The field "${name}" of the output is required and has no expression.`, from: 0, to: 0 }], ['expressions'])
    }
    way = { by: 'expressions', fields }
  } else if (rule.table) {
    // a row gives something only where all its cells fit, and "otherwise" counts only where of each row one does not
    const thereOtherwise = new Set<string>()
    const rows = rule.table.rows.map((row, index) => {
      const path = ['table', 'rows', index]
      const conditions: CheckedExpression[] = []
      const there = new Set<string>()
      let thereWithout: string[] | null = null
      for (const [name, cell] of Object.entries(row.when)) {
        const schema: DataSchema | undefined = Object.hasOwn(rule.input.properties, name) ? rule.input.properties[name] : undefined
        if (!schema) continue
        const check = checkCell(name, cell, schema, types)
        add(errors, check.errors, [...path, 'when', name])
        add(warnings, check.warnings, [...path, 'when', name])
        if (check.condition) conditions.push(check.condition)
        for (const one of check.known.whenTrue) there.add(one)
        thereWithout = thereWithout === null ? [...check.known.whenFalse] : thereWithout.filter((one) => check.known.whenFalse.has(one))
      }
      for (const one of thereWithout ?? []) thereOtherwise.add(one)
      return { id: row.id, when: conditions, gives: value(row.then, [...path, 'then'], there) ?? { kind: 'fixed' as const, json: null } }
    })
    const { fits = 'one', order = {} } = rule.table
    const gives = givesOf(rule)
    if ('problem' in gives) add(errors, [{ code: 'wrong_type', message: gives.problem, from: 0, to: 0 }], ['output'])
    if (hasOrder(fits)) {
      for (const [name, values] of Object.entries(order)) {
        const schema = Object.hasOwn(given.properties, name) ? given.properties[name] : undefined
        values.forEach((one, index) => {
          const [wrong] = schema ? checkData(schema, one) : []
          if (wrong) add(errors, [{ code: 'wrong_type', message: `No row can give this for "${name}". ${wrong.message}`, from: 0, to: 0 }], ['table', 'order', name, index])
        })
      }
      const places = orderOf(rule)
      rule.table.rows.forEach(({ id, then }, index) => {
        for (const place of places) {
          const said = Object.hasOwn(then, place.name) ? then[place.name]! : null
          // what an expression gives is known only when it runs
          if (errors.some(({ path }) => path[2] === index && path[4] === place.name) || !isFixed(said) || !('without' in rankOf([place], then))) continue
          add(errors, [{ code: 'missing', message: `The row "${id}" gives ${JSON.stringify(said)}, and the table does not say how important that is. Write it into "order" under "${place.name}".`, from: 0, to: 0 }], ['table', 'rows', index, 'then', place.name])
        }
      })
    }
    way = { by: 'table', table: { fits, rows }, otherwise: rule.table.otherwise ? value(rule.table.otherwise, ['table', OTHERWISE], thereOtherwise) : null }
  } else if (rule.decided_by !== undefined) way = { by: 'person', role: rule.decided_by }

  const { id, input, output, table } = rule
  return { errors, warnings, checked: way && errors.length === 0 ? { rule: { id, input, output, ...(table && { table: { ...(table.fits && { fits: table.fits }), ...(table.order && { order: table.order }) } }) }, way } : null }
}

/** A value that is too large has a code of its own, wherever it comes from. */
const codeOf = (problem: ExprProblem | undefined) => (problem?.code === 'value_too_large' ? problem.code : 'expression')

export type RuleResult =
  /**
   * `row` is there for a table in which one row decides: its id, or "otherwise". `rows` is there for a table in which several rows may fit: each
   * that does with what it gives, in the order of the result, or in the order in which they count.
   */
  | { ok: true; output: { [name: string]: Json }; row?: string; rows?: GivenByRow[] }
  | { ok: false; code: 'input' | 'output' | 'expression' | 'value_too_large' | 'no_row' | 'several_rows' | 'no_place' | 'two_currencies' | 'needs_person'; message: string; rows?: string[] }

/** What the rule decides for this input. It never throws. */
export function evaluateRule({ rule, way }: CheckedRule, input: Json, run: NonNullable<ExprValues['run']>, hides?: ExprValues['hides']): RuleResult {
  const [wrong] = checkData(rule.input, input)
  if (wrong) return { ok: false, code: 'input', message: `The input does not fit the rule "${rule.id}"${wrong.path.length > 0 ? `, at "${wrong.path.join('.')}"` : ''}. ${wrong.message}` }
  const values: ExprValues = { input, run, ...(hides && { hides }) }
  let gives: Json
  let row: string | undefined
  let rows: GivenByRow[] | undefined
  if (way.by === 'person') return { ok: false, code: 'needs_person', message: `This rule is decided by a person: ${way.role}.` }
  if (way.by === 'expressions') {
    const fields: Array<[string, Json]> = []
    for (const [name, expression] of way.fields) {
      const result = evaluate(expression, values)
      if (!result.ok) return { ok: false, code: 'expression', message: `The expression for "${name}": ${result.problem.message}` }
      fields.push([name, result.value])
    }
    gives = Object.fromEntries(fields)
  } else if (way.table.fits !== 'one' && way.table.fits !== 'first') {
    const together = decideTogether(rule, way.table, way.otherwise, values)
    if (!together.ok) return { ok: false, code: together.code === 'row_failed' || together.code === 'otherwise_failed' ? codeOf(together.problem) : together.code, message: together.code === 'otherwise_failed' ? `The output for all other cases: ${together.message}` : together.message, rows: together.rows }
    ;({ output: gives, row, rows } = together)
  } else {
    const decision = decide({ fits: way.table.fits, rows: way.table.rows }, values)
    if (decision.ok) ({ row, gives } = decision)
    else if (decision.code === 'no_row' && way.otherwise) {
      const result = evaluateValue(way.otherwise, values)
      if (!result.ok) return { ok: false, code: codeOf(result.problem), message: `The output for all other cases: ${result.problem.message}` }
      ;[row, gives] = [OTHERWISE, result.value]
    } else return { ok: false, code: decision.code === 'row_failed' ? codeOf(decision.problem) : decision.code, message: decision.message, rows: decision.rows }
  }
  const problem = whyTooLarge(gives)
  if (problem) return { ok: false, code: 'value_too_large', message: `The output of the rule "${rule.id}": ${problem.message}` }
  const output = writeInto(gives, rule.output)
  const [misfit] = checkData(rule.output, output)
  if (misfit) return { ok: false, code: 'output', message: `The rule "${rule.id}" gives something that does not fit its output${misfit.path.length > 0 ? `, at "${misfit.path.join('.')}"` : ''}. ${misfit.message}` }
  return { ok: true, output: output as { [name: string]: Json }, ...(row !== undefined && { row }), ...(rows && { rows }) }
}
