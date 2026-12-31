/**
 * Evaluates a checked expression. The result is a value or an error that names the place in the text, and never a guess: a value that is
 * missing, a text that is no number and an amount in another currency are errors. The same expression with the same values gives the same
 * result on every machine and on every day, because `today()` is the day of the run and nothing here looks at a clock.
 */
import type { CheckedExpression } from './check.ts'
import { dayIn, parseDay, parseMoment, writeDay } from './dates.ts'
import { functionOf } from './functions.ts'
import type { Tools } from './functions.ts'
import { isHandedOnBy, isOpenedSign } from './hidden.ts'
import { TooLarge, add, divide, multiply, negate, parseExact, subtract, writeExact } from './number.ts'
import type { Exact } from './number.ts'
import { ExprError } from './problem.ts'
import type { ExprCode, ExprProblem } from './problem.ts'
import { fieldOfRunPerson, isOfRunPerson, writeReference } from './tree.ts'
import type { Expr, Reference, RunPersonField, Spot } from './tree.ts'
import type { ExprType } from './types.ts'
import { fieldOf, isMissing, isSame, order, readValue, writeValue } from './values.ts'
import type { Json, Value } from './values.ts'

/** A step that is finished: with its result, skipped, or failed in a workflow that goes on all the same. */
export type StepResult = { output: unknown } | { skipped: true } | { failed: true }

export interface ExprValues {
  input?: unknown
  output?: unknown
  item?: unknown
  /** One row of a table, by the names of its columns. */
  row?: unknown
  person?: { id: string; email: string | null }
  /** The place of the item in the list, from 0. */
  index?: number
  steps?: Readonly<Record<string, StepResult>>
  /** What the workflow keeps, as this run has found it. A name that is not here has no value yet. */
  kept?: Readonly<Record<string, unknown>>
  run?: {
    id: string
    caseId: string | null
    /** With its zone: `2027-03-31T09:30:00Z`. */
    startedAt: string
    /** The time zone of the workflow, for example `Europe/Berlin`. */
    timeZone: string
    /** For whom it works. Left out, or null: for nobody. An empty name, and an address that nobody has verified, are missing. */
    person?: RunPerson | null
  }
  /** The value of a hash key of the area. Where nothing gives them, no expression can use one. */
  hashKey?: (name: string) => string | Uint8Array | undefined
  /** Whether a text holds something that the area hides. A function that would write it in another form is an error then. */
  hides?: (text: string) => boolean
  /** In the words of an email that says something waits, as its reader says a day and a time. */
  deadline?: { day: string; time: string }
}

/** The person for whom a run works, as the sign-in service of the company knows them. */
export interface RunPerson {
  id: string
  name: string | null
  email: string | null
}

/** `currency` is there for an amount, whose value is a text such as `"12.50"`. */
export type ExprResult = { ok: true; value: Json; type: ExprType; currency?: string } | { ok: false; problem: ExprProblem }
export type ConditionResult = { ok: true; value: boolean } | { ok: false; problem: ExprProblem }

/**
 * One evaluation may do this much work, counted and not measured, so that it stops at the same place on every machine. One is about a
 * character that a pattern reads. It is far above what a rule needs and far below what a person would notice.
 */
const MAX_WORK = 10_000_000

class Evaluator {
  private work = 0
  private workBefore = 0
  private readonly read = new Map<string, Value>()

  private readonly expression: CheckedExpression
  private values: ExprValues

  constructor(expression: CheckedExpression, values: ExprValues) {
    this.expression = expression
    this.values = values
  }

  /** Goes on with another item. */
  next(item: unknown, index: number): void {
    this.values = { ...this.values, item, index }
    this.workBefore += this.work
    this.work = 0
    for (const text of this.read.keys()) if (/^\$\{(?:item|index)\b/.test(text)) this.read.delete(text)
  }

  /** What is only handed on, and not looked at: the sign of an opened day or amount goes on as it is. */
  given(expr: Expr): Value {
    const json = expr.kind === 'reference' ? this.find(expr.reference).json : undefined
    return isOpenedSign(json) ? { kind: 'other', json } : this.evaluate(expr)
  }

  evaluate(expr: Expr): Value {
    switch (expr.kind) {
      case 'literal': return literal(expr)
      case 'reference': return this.reference(expr.reference, expr)
      case 'not': return { kind: 'boolean', is: !this.condition(expr.of) }
      case 'minus': {
        const value = this.numeric(expr.of)
        return { ...value, number: negate(value.number) }
      }
      case 'logic': {
        const left = this.condition(expr.left)
        return { kind: 'boolean', is: left === (expr.op === 'or') ? left : this.condition(expr.right) }
      }
      case 'compare': {
        const [left, right] = [this.evaluate(expr.left), this.evaluate(expr.right)]
        if (expr.op === '==' || expr.op === '!=') {
          const same = isSame(left, right)
          return { kind: 'boolean', is: (same ?? this.twoCurrencies(expr)) === (expr.op === '==') }
        }
        const ordered = order(left, right) ?? this.twoCurrencies(expr)
        return { kind: 'boolean', is: expr.op === '<' ? ordered < 0 : expr.op === '<=' ? ordered <= 0 : expr.op === '>' ? ordered > 0 : ordered >= 0 }
      }
      case 'math': return this.math(expr)
      case 'call': return this.call(expr)
    }
  }

  private condition(expr: Expr): boolean {
    const value = this.evaluate(expr)
    return value.kind === 'boolean' ? value.is : fail('wrong_type', 'True or false is expected here.', expr)
  }

  private numeric(expr: Expr): Extract<Value, { number: Exact }> {
    const value = this.evaluate(expr)
    return value.kind === 'number' || value.kind === 'money' ? value : fail('wrong_type', 'A number is expected here.', expr)
  }

  private twoCurrencies(at: Spot): never {
    return fail('wrong_currency', 'Amounts in two currencies cannot be compared or added.', at)
  }

  private math(expr: Extract<Expr, { kind: 'math' }>): Value {
    const [left, right] = [this.numeric(expr.left), this.numeric(expr.right)]
    if (left.kind === 'money' && right.kind === 'money' && left.currency !== right.currency) return this.twoCurrencies(expr)
    if (expr.op === '/' && right.number.num === 0n) return fail('division_by_zero', 'This divides by zero.', expr.right)
    const work = { '+': add, '-': subtract, '*': multiply, '/': divide }[expr.op]
    let number: Exact
    try {
      number = work(left.number, right.number)
    } catch (error) {
      if (error instanceof TooLarge) return fail('too_large', 'This becomes a number with too many digits. Round one of its parts.', expr)
      throw error
    }
    // an amount divided by an amount is how many times it fits, and no amount
    if (expr.op === '/' && left.kind === 'money' && right.kind === 'money') return { kind: 'number', number }
    const money = left.kind === 'money' ? left : right.kind === 'money' ? right : null
    return money ? { ...money, number } : { kind: 'number', number }
  }

  private call(expr: Extract<Expr, { kind: 'call' }>): Value {
    const [first] = expr.args
    if (expr.name === 'is_missing' && first?.kind === 'reference') return { kind: 'boolean', is: isMissing(this.find(first.reference).json) }
    const known = functionOf(expr.name)
    if (!known) return fail('unknown_function', `There is no function "${expr.name}".`, expr)
    const args = expr.args.map((arg) => (isHandedOnBy(expr.name) ? this.given(arg) : this.evaluate(arg)))
    const tools = this.toolsFor(expr)
    if (this.values.hides && known.rewrites?.(args)) for (const arg of args) tools.rewritten(plainText(arg))
    return known.run(args, tools)
  }

  private toolsFor(at: Extract<Expr, { kind: 'call' }>): Tools {
    return {
      spend: (work) => {
        this.work += work
        if (this.work > MAX_WORK || this.workBefore + this.work > MAX_WORK_OF_ITEMS) fail('too_much_work', 'This takes too much work: a long list or text is searched too often.', at)
      },
      fail: (code, message) => fail(code, message, at),
      today: () => {
        const day = this.runDay(at)
        return { kind: 'date', day, text: writeDay(day) }
      },
      dayOf: (value) => (value.kind === 'date' ? value.day : value.kind === 'time' ? this.dayAt(value.at, at) : fail('wrong_type', 'A date or a time is expected here.', at)),
      timeZone: () => this.values.run?.timeZone ?? fail('bad_time_zone', 'The time zone of the workflow is not known here. Name one in the expression.', at),
      rewritten: (text) => {
        if (!this.values.hides?.(text)) return
        fail('hidden_value', `This holds something that the area hides, and ${at.name}(…) would write it in a form in which it could not be hidden any more.${at.name === 'hash' ? ' Name a hash key of the area, so that nobody can find it out by trying.' : ''}`, at)
      },
      hashKey: (name) => this.values.hashKey?.(name) ?? fail('missing', `The area has no hash key "${name}". An administrator adds it to the settings of the area under "hashKeys".`, at),
    }
  }

  private runDay(at: Spot): number {
    const moment = this.values.run ? parseMoment(this.values.run.startedAt) : null
    return moment === null ? fail('missing', 'The start of the run is not known here, so there is no today().', at) : this.dayAt(moment, at)
  }

  private dayAt(moment: bigint, at: Spot): number {
    const zone = this.values.run?.timeZone
    return (zone === undefined ? null : dayIn(moment, zone)) ?? fail('bad_time_zone', `The day cannot be told in the time zone "${zone ?? ''}" of the workflow.`, at)
  }

  private reference(reference: Reference, at: Spot): Value {
    const text = writeReference(reference)
    const before = this.read.get(text)
    if (before) return before
    const { json, why } = this.find(reference)
    if (isMissing(json)) return fail('missing', why ?? `${text} is missing. Ask first with is_missing(${text}).`, at)
    const type = this.expression.types.get(text)
    if (!type) return fail('unknown_reference', `${text} was not checked.`, at)
    const read = readValue(json, type, (field) => this.find(sibling(reference, field)).json)
    if (!read.ok) return fail('wrong_value', `${text} ${read.message}.`, at)
    this.read.set(text, read.value)
    return read.value
  }

  /** The JSON behind a reference, and why there is none when that has a better reason than "missing". */
  find(reference: Reference): { json: unknown; why?: string } {
    const { run } = this.values
    switch (reference.root) {
      case 'run': {
        const { field } = reference
        if (!isOfRunPerson(field)) return { json: run?.[field] }
        return { json: ofRunPerson(run?.person, fieldOfRunPerson(field)) ?? undefined, why: `${writeReference(reference)} is missing: this run works for nobody, or nothing is known of it. Ask first with is_missing(${writeReference(reference)}).` }
      }
      case 'deadline': return { json: this.values.deadline?.[reference.field] }
      case 'index': return { json: this.values.index }
      case 'person': return { json: this.values.person?.[reference.field] }
      case 'kept': {
        const { name } = reference
        const value = fieldOf(this.values.kept, name)
        if (isMissing(value)) return { json: undefined, why: `Nothing is kept as "${name}" yet. Ask first with is_missing(\${kept.${name}}).` }
        return { json: along(value, reference.path) }
      }
      case 'steps': {
        const { step } = reference
        const result = fieldOf(this.values.steps, step) as StepResult | undefined
        if (!result) return { json: undefined, why: `Step "${step}" has no result yet.` }
        if (!('output' in result)) return { json: undefined, why: `Step "${step}" ${'skipped' in result ? 'was skipped' : 'failed'}, so it has no result. Ask first with is_missing(\${steps.${step}.output}).` }
        return { json: along(result.output, reference.path) }
      }
      default: return { json: along(this.values[reference.root], reference.path) }
    }
  }
}

/** Null: there is nobody, or this is not known of them. */
export function ofRunPerson(person: RunPerson | null | undefined, field: RunPersonField): string | null {
  const value = person?.[field]
  return value === undefined || value === null || value.trim() === '' ? null : value
}

/** The reference to a field that stands beside this one. */
const sibling = (reference: Reference, field: string): Reference => ('path' in reference ? { ...reference, path: [...reference.path.slice(0, -1), field] } : reference)

const along = (json: unknown, path: readonly string[]): unknown => path.reduce(fieldOf, json)

function fail(code: ExprCode, message: string, at: Spot): never {
  throw new ExprError(code, message, at.from, at.to)
}

/** What a function reads of a value, as text: enough to find in it what the area hides. */
function plainText(value: Value): string {
  if (value.kind === 'number' || value.kind === 'money') {
    const written = writeExact(value.number)
    return 'text' in written ? written.text : ''
  }
  return 'text' in value ? value.text : ''
}

function literal(expr: Extract<Expr, { kind: 'literal' }>): Value {
  if (expr.type === 'boolean') return { kind: 'boolean', is: expr.value }
  switch (expr.type) {
    case 'text': return { kind: 'text', text: expr.value }
    case 'date': return { kind: 'date', day: parseDay(expr.value)!, text: expr.value }
    case 'time': return { kind: 'time', at: parseMoment(expr.value)!, text: expr.value }
    default: return { kind: 'number', number: parseExact(expr.value)! }
  }
}

const NOTHING: Pick<CheckedExpression, 'types'> = { types: new Map() }
/** What stands behind a reference now, whatever the package says about it. Undefined: nothing does. */
export const jsonBehind = (reference: Reference, values: ExprValues): unknown => new Evaluator(NOTHING as CheckedExpression, values).find(reference).json

/** The value of an expression, or the error that stops the run. It never throws. */
export const evaluate = (expression: CheckedExpression, values: ExprValues): ExprResult => resultOf(expression, new Evaluator(expression, values))

function resultOf(expression: CheckedExpression, evaluator: Evaluator): ExprResult {
  try {
    const value = evaluator.given(expression.expr)
    const written = writeValue(value, expression.type)
    if (!written.ok) return { ok: false, problem: { code: written.code, message: written.message, from: expression.expr.from, to: expression.expr.to } }
    return { ok: true, value: written.json, type: expression.type, ...(value.kind === 'money' && { currency: value.currency }) }
  } catch (error) {
    if (error instanceof ExprError) return { ok: false, problem: error.problem }
    throw error
  }
}

/** All items of one list together may do this much work: 100,000 items with a small calculation each are far below it. */
const MAX_WORK_OF_ITEMS = 20 * MAX_WORK

/** The same expression for one item of a list after the other. What it takes from elsewhere, such as a second list, is read once. */
export function evaluatorOfItems(expression: CheckedExpression, values: ExprValues): (item: unknown, index: number) => ExprResult {
  const evaluator = new Evaluator(expression, values)
  return (item, index) => {
    evaluator.next(item, index)
    return resultOf(expression, evaluator)
  }
}

/** The answer of a condition: true, false or an error. A value that is no condition is an error too, and never "probably false". */
export function evaluateCondition(expression: CheckedExpression, values: ExprValues): ConditionResult {
  const result = evaluate(expression, values)
  if (!result.ok) return result
  if (typeof result.value === 'boolean') return { ok: true, value: result.value }
  return { ok: false, problem: { code: 'wrong_type', message: 'A condition has to give true or false.', from: expression.expr.from, to: expression.expr.to } }
}
