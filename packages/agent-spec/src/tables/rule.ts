/**
 * Evaluates a rule of the business map. The result is what the rule decided, with the row of the table that decided it, or an error. A
 * rule never gives a part of its output, and never an output that does not fit its schema.
 */
import { checkData } from '../schema/data-check.ts'
import type { DataSchema, ObjectData } from '../schema/data.ts'
import { type Fits, givesOf, hasOrder, rowOf } from '../schema/fits.ts'
import { PACKAGE_LIMITS } from '../schema/limits.ts'
import type { Row, Rule, Table, Variant, Variants } from '../schema/rules.ts'
import { checkExpression, checkValue, decide, evaluate, evaluateValue, sayType, typeOfData, whyNotInto, whyNotOpened, whyTooLarge, writeInto } from '../expr/index.ts'
import type { CheckedExpression, CheckedValue, DecisionRow, DecisionTable, ExprProblem, ExprTypes, ExprValues, Json } from '../expr/index.ts'
import { checkCell } from './cells.ts'
import { decideTogether, type GivenByRow, isFixed, type OrderOfField, orderOf, OTHERWISE, rankOf } from './together.ts'
import { canChoose, choiceOf, sameChoice, type Side, tableOf, valueOfChoice } from './variants.ts'

export interface RuleProblem extends ExprProblem {
  /** Where in the file of the rule: `['table', 'rows', 3, 'when', 'country']`. */
  path: (string | number)[]
}

/** A rule that was checked and can be evaluated again and again. */
export interface CheckedRule {
  readonly rule: Pick<Rule, 'id' | 'input' | 'output'> & { table?: Pick<NonNullable<Rule['table']>, 'fits' | 'order'> }
  readonly way:
    | { by: 'expressions'; fields: ReadonlyArray<readonly [name: string, expression: CheckedExpression]> }
    | { by: 'table'; table: DecisionTable<Fits>; otherwise: CheckedValue | null; /** Of a table with variants. What stands beside this is the basis. */ variants?: CheckedVariants }
    | { by: 'person'; role: string }
}

export interface CheckedVariant {
  id: string
  title: string
  /** Whether somebody has approved this variant, and which content of it. */
  standing: Pick<Variant, 'state' | 'approved'>
  table: DecisionTable<Fits>
  otherwise: CheckedValue | null
}
export interface CheckedVariants {
  /** The field that chooses, as `customer.region`. */
  by: string
  /** Without a variant the table decides nothing. */
  refuses: boolean
  /** By `sameChoice` of each value. */
  byValue: ReadonlyMap<string, CheckedVariant>
  byId: ReadonlyMap<string, CheckedVariant>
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
    }
    const rows = new Rows(rule, { errors, warnings })
    const basis = rule.table.rows.map((row, index) => rows.read(row, (side, name) => ['table', 'rows', index, side, ...name]))
    way = {
      by: 'table', table: { fits, rows: basis.map(({ row }) => row) }, otherwise: rows.otherwise(rule.table.otherwise, basis, (name) => ['table', OTHERWISE, ...name]),
      ...(rule.table.variants && { variants: readVariants({ ...rule, table: rule.table }, rule.table.variants, rows) }),
    }
  } else if (rule.decided_by !== undefined) way = { by: 'person', role: rule.decided_by }

  const { id, input, output, table } = rule
  return { errors, warnings, checked: way && errors.length === 0 ? { rule: { id, input, output, ...(table && { table: { ...(table.fits && { fits: table.fits }), ...(table.order && { order: table.order }) } }) }, way } : null }
}

// --- The rows of a table ---------------------------------------------------------------------------------------------------------------------

type Path = (string | number)[]
interface ReadRow {
  row: DecisionRow
  /** The inputs that are surely there where the row does not fit. Null: it asks nothing. */
  thereWithout: readonly string[] | null
}

/** Reads rows into conditions and values that can be evaluated. The variants of a table share the rows that are as in its basis. */
class Rows {
  private readonly known = new Map<Row, ReadRow>()
  /** What was said about a row of the basis. A variant that has the same mistake from there does not say it again. */
  private readonly said = new Map<Row, Set<string>>()
  /** The same about "otherwise" of the basis, which is read first. */
  private saidOtherwise: Set<string> | null = null
  private readonly places: readonly OrderOfField[]
  private readonly input: ObjectData
  private readonly given: ObjectData
  private readonly types: ExprTypes
  private readonly found: Pick<RuleCheck, 'errors' | 'warnings'>
  constructor(rule: Parameters<typeof checkRule>[0], found: Pick<RuleCheck, 'errors' | 'warnings'>) {
    this.places = hasOrder(rule.table?.fits ?? 'one') ? orderOf(rule) : []
    this.input = rule.input
    this.given = rowOf(rule)
    this.types = { input: typeOfData(rule.input) }
    this.found = found
  }

  /** `at`: where a cell stands in the file. `like`: the row of the basis that this one is made of. */
  read(row: Row, at: (side: Side, name: Path) => Path, like?: Row): ReadRow {
    const read = this.known.get(row)
    if (read) return read
    const said = new Set<string>()
    const before = like && this.said.get(like)
    const add = (list: RuleProblem[], problems: readonly (ExprProblem & { path?: Path })[], side: Side, name: Path = []) => {
      for (const problem of problems) {
        const path = [...name, ...(problem.path ?? [])]
        const key = `${side} ${path.join('.')} ${problem.message}`
        said.add(key)
        if (!before?.has(key)) list.push({ ...problem, path: at(side, path) })
      }
    }
    const { errors, warnings } = this.found
    const conditions: CheckedExpression[] = []
    // a row gives something only where all its cells fit
    const there = new Set<string>()
    let thereWithout: string[] | null = null
    for (const [name, cell] of Object.entries(row.when)) {
      const schema: DataSchema | undefined = Object.hasOwn(this.input.properties, name) ? this.input.properties[name] : undefined
      if (!schema) continue
      const check = checkCell(name, cell, schema, this.types)
      add(errors, check.errors, 'when', [name])
      add(warnings, check.warnings, 'when', [name])
      if (check.condition) conditions.push(check.condition)
      for (const one of check.known.whenTrue) there.add(one)
      thereWithout = thereWithout === null ? [...check.known.whenFalse] : thereWithout.filter((one) => check.known.whenFalse.has(one))
    }
    const { value, errors: wrong, warnings: doubtful } = checkValue(row.then, { ...this.types, there }, this.given)
    add(errors, wrong, 'then')
    add(warnings, doubtful, 'then')
    for (const place of this.places) {
      const gives = Object.hasOwn(row.then, place.name) ? row.then[place.name]! : null
      // what an expression gives is known only when it runs
      if (wrong.some(({ path }) => path[0] === place.name) || !isFixed(gives) || !('without' in rankOf([place], row.then))) continue
      add(errors, [{ code: 'missing', message: `The row "${row.id}" gives ${JSON.stringify(gives)}, and the table does not say how important that is. Write it into "order" under "${place.name}".`, from: 0, to: 0 }], 'then', [place.name])
    }
    const made: ReadRow = { row: { id: row.id, when: conditions, gives: value ?? { kind: 'fixed', json: null } }, thereWithout }
    this.known.set(row, made)
    this.said.set(row, said)
    return made
  }

  /** What holds in all other cases: only where of each row one cell does not fit. */
  otherwise(json: Row['then'] | undefined, rows: readonly ReadRow[], at: (name: Path) => Path): CheckedValue | null {
    if (!json) return null
    const there = new Set(rows.flatMap(({ thereWithout }) => thereWithout ?? []))
    const check = checkValue(json, { ...this.types, there }, this.given)
    const before = this.saidOtherwise
    const said = new Set<string>()
    for (const list of ['errors', 'warnings'] as const) {
      for (const problem of check[list]) {
        const key = `${problem.path.join('.')} ${problem.message}`
        said.add(key)
        if (!before?.has(key)) this.found[list].push({ ...problem, path: at(problem.path) })
      }
    }
    this.saidOtherwise ??= said
    return check.value
  }

  problem(path: Path, message: string, code: ExprProblem['code'] = 'missing'): void {
    this.found.errors.push({ code, message, from: 0, to: 0, path })
  }
}

/** Reads every variant as a whole table. What is wrong in the basis is said there alone. */
function readVariants(rule: Pick<Rule, 'input' | 'output'> & { table: Table }, { by, when_none, of }: Variants, rows: Rows): CheckedVariants {
  const schema = choiceOf(rule, by)
  const at: Path = ['table', 'variants']
  if (!schema) rows.problem([...at, 'by'], `The variants are chosen by "${by}", and the input of this rule has no such field.`, 'unknown_field')
  else if (!canChoose(schema)) rows.problem([...at, 'by'], `The variants are chosen by "${by}", and that is ${sayType(typeOfData(schema))}. A variant can be chosen by a text, a whole number, or yes and no.`, 'wrong_type')
  const basis = new Map(rule.table.rows.map((row) => [row.id, row]))
  const byValue = new Map<string, CheckedVariant>()
  const byId = new Map<string, CheckedVariant>()
  const owners = new Map<string, string>()
  of.forEach((variant, index) => {
    const path: Path = [...at, 'of', index]
    const { id, title, values, cells = {}, rows: added = [], without = [], otherwise } = variant
    const missing = (row: string) => `The basis has no row "${row}" any more.`
    for (const row of Object.keys(cells)) if (!basis.has(row)) rows.problem([...path, 'cells', row], `The variant "${title}" says something else in the row "${row}". ${missing(row)} Take this out, or write the whole row under "rows".`)
    without.forEach((row, place) => {
      if (!basis.has(row)) rows.problem([...path, 'without', place], `The variant "${title}" leaves the row "${row}" out. ${missing(row)} Take it out here.`)
    })
    added.forEach(({ id: row, before }, place) => {
      if (basis.has(row)) rows.problem([...path, 'rows', place, 'id'], `The basis has a row "${row}" too. Give this one another id, or say under "cells" what is different in that one.`, 'wrong_type')
      if (before !== undefined && !basis.has(before)) rows.problem([...path, 'rows', place, 'before'], `This row stands above the row "${before}". ${missing(before)} Name another one, or take "before" out.`)
    })
    const titleOf = (id: string) => of.find((one) => one.id === id)?.title ?? id
    values.forEach((value, place) => {
      const key = sameChoice(value)
      const other = owners.get(key)
      const wrong = schema && canChoose(schema) ? whyNoChoice(schema, value) : null
      if (wrong !== null) rows.problem([...path, 'values', place], `"${by}" can never be this value, so the variant "${title}" would never hold for it. ${wrong}`, 'wrong_type')
      if (other !== undefined) rows.problem([...path, 'values', place], other === id ? `The variant "${title}" names the value ${JSON.stringify(value)} twice. Large and small letters are the same.` : `The variants "${titleOf(other)}" and "${title}" both hold for the value ${JSON.stringify(value)}. Large and small letters are the same. Leave it to one of them.`, 'wrong_type')
      else owners.set(key, id)
    })
    const whole = tableOf(rule, variant)
    if (whole.rows.length > PACKAGE_LIMITS.rows) rows.problem([...path, 'rows'], `With the rows of the basis, the variant "${title}" has ${whole.rows.length} rows. A table can have at most ${PACKAGE_LIMITS.rows}.`, 'too_long')
    const places = new Map(added.map((row, place) => [row.id, place]))
    const read = whole.rows.slice(0, PACKAGE_LIMITS.rows).map((row) => {
      const like = basis.get(row.id)
      if (!like) return rows.read(row, (side, name) => [...path, 'rows', places.get(row.id)!, side, ...name])
      // what is not in the changes of the variant comes from the basis, and is wrong only together with them
      return rows.read(row, (side, name) => [...path, 'cells', row.id, ...(Object.hasOwn(cells[row.id]?.[side] ?? {}, String(name[0])) ? [side, ...name] : [])], like)
    })
    const checked: CheckedVariant = {
      id, title, standing: { state: variant.state, ...(variant.approved && { approved: variant.approved }) }, table: { fits: rule.table.fits ?? 'one', rows: read.map(({ row }) => row) },
      otherwise: rows.otherwise(whole.otherwise, read, (name) => (otherwise ? [...path, OTHERWISE, ...(Object.hasOwn(otherwise.then, String(name[0])) ? ['then', ...name] : [])] : path)),
    }
    byId.set(id, checked)
    for (const value of values) if (!byValue.has(sameChoice(value))) byValue.set(sameChoice(value), checked)
  })
  return { by, refuses: when_none === 'refuse', byValue, byId }
}

/** Why the field can never have this value, or null. An input that is one of its choices is always written as they are. */
function whyNoChoice(schema: DataSchema, value: string | number | boolean): string | null {
  if (schema.type === 'string' && schema.enum && typeof value === 'string') return schema.enum.some((one) => sameChoice(one) === sameChoice(value)) ? null : checkData(schema, value)[0]!.message
  return checkData({ ...schema, nullable: false }, value)[0]?.message ?? null
}

/** A value that is too large has a code of its own, wherever it comes from. */
const codeOf = (problem: ExprProblem | undefined) => (problem?.code === 'value_too_large' ? problem.code : 'expression')

export type RuleResult =
  /**
   * `row` is there for a table in which one row decides: its id, or "otherwise". `rows` is there for a table in which several rows may fit: each
   * that does with what it gives, in the order of the result, or in the order in which they count. `variant` is there for a table with
   * variants: the id of the one that decided, or null when that was the basis.
   */
  | { ok: true; output: { [name: string]: Json }; row?: string; rows?: GivenByRow[]; variant?: string | null }
  | { ok: false; code: 'input' | 'output' | 'expression' | 'value_too_large' | 'no_row' | 'several_rows' | 'no_place' | 'two_currencies' | 'needs_person' | 'no_variant'; message: string; rows?: string[]; variant?: string | null }

/** The part of a table that decides about this input: a variant, the basis (null), or nothing. */
function partFor({ variants, ...basis }: Extract<CheckedRule['way'], { by: 'table' }>, input: Json): { variant: CheckedVariant | null | undefined; table: DecisionTable<Fits>; otherwise: CheckedValue | null } | null {
  if (!variants) return { ...basis, variant: undefined }
  const value = valueOfChoice(input, variants.by)
  const variant = value === undefined ? undefined : variants.byValue.get(sameChoice(value))
  if (variant) return { variant, table: variant.table, otherwise: variant.otherwise }
  return variants.refuses ? null : { ...basis, variant: null }
}

/** What the rule decides for this input. It never throws. */
export function evaluateRule(checked: CheckedRule, input: Json, run: NonNullable<ExprValues['run']>, hides?: ExprValues['hides']): RuleResult {
  const { rule, way } = checked
  const [wrong] = checkData(rule.input, input)
  if (wrong) {
    const sent = wrong.path.reduce<unknown>((inside, part) => (inside as Record<string, unknown> | undefined)?.[part], input)
    const says = wrong.whenHidden !== undefined && typeof sent === 'string' && hides?.(sent) ? wrong.whenHidden : wrong.message
    return { ok: false, code: 'input', message: `The input does not fit the rule "${rule.id}"${wrong.path.length > 0 ? `, at "${wrong.path.join('.')}"` : ''}. ${says}` }
  }
  const values: ExprValues = { input, run, ...(hides && { hides }) }
  if (way.by !== 'table' || !way.variants) return resultOf(checked, way, values)
  const part = partFor(way, input)
  // the value is not said: a case may hide it, and it can be the number of a customer
  if (!part) return { ok: false, code: 'no_variant', message: `No variant of the table holds for what stands in "${way.variants.by}", and the table says that it decides nothing then.` }
  const { variant, ...table } = part
  const result = resultOf(checked, { by: 'table', ...table }, values)
  const said = { ...result, variant: variant?.id ?? null }
  return said.ok || !variant ? said : { ...said, message: `In the variant "${variant.title}": ${said.message}` }
}

function resultOf({ rule }: CheckedRule, way: CheckedRule['way'], values: ExprValues): RuleResult {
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
