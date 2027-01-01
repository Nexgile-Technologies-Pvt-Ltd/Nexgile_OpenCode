/**
 * Which conditions are always true, and which never. A condition is looked at with every value that its parts can have: a fixed value, the
 * choices of an "enum", and what a rule can give at all. Where one of them can be anything, the answer is "sometimes".
 */
import { checkExpression, evaluate, typeOfData, writeReference, type CheckedExpression, type Expr, type ExprType, type Reference } from '../expr/index.ts'
import type { Place, PlaceCheck } from '../places/index.ts'
import { filePath, givesOf, type ProblemPath, type Rule } from '../schema/index.ts'
import { tableOf } from '../tables/index.ts'
import { HERE, type Add } from './finding.ts'
import type { Known } from './known.ts'

type Value = string | boolean
/** Every value that is possible, or null when that is not known. */
type Possible = ReadonlySet<Value> | null

/** More than these are not compared with each other. */
const MOST_VALUES = 200

export interface Truths {
  isAlways(file: string, path: ProblemPath): boolean
}

const keyOf = (file: string, path: ProblemPath) => JSON.stringify([file, path])
const only = (possible: Possible, value: Value) => possible !== null && possible.size === 1 && possible.has(value)

export class Conditions implements Truths {
  private readonly found = new Map<string, Possible>()
  private readonly ofRule = new Map<Rule, Map<string, Possible>>()

  private readonly known: Known

  constructor(known: Known) {
    this.known = known
  }

  /** Takes a place that was checked (`checkExpressions`). Only conditions of steps and branches matter. */
  see(place: Place & { file: string }, { checked }: PlaceCheck): void {
    if (place.form !== 'expression' || place.path.at(-1) !== 'when' || !place.file.startsWith('workflows/') || checked?.form !== 'expression') return
    this.found.set(keyOf(place.file, place.path), this.possible(checked.checked.expr, checked.checked, this.ruleSteps(place.file)))
  }

  isAlways(file: string, path: ProblemPath): boolean {
    return only(this.found.get(keyOf(file, path)) ?? null, true)
  }

  report(add: Add): void {
    for (const [key, possible] of this.found) {
      if (!only(possible, false)) continue
      const [file, path] = JSON.parse(key) as [string, ProblemPath]
      const isBranch = path.at(-3) === 'branches'
      add({
        code: 'CONDITION_NEVER_TRUE', file, path,
        message: `This condition can never be true, so ${isBranch ? 'this branch is never taken' : 'this step is always skipped'}.`,
        fix: `Correct the condition ${HERE}, or the rule that it asks. When it is off on purpose, take the ${isBranch ? 'branch' : 'step'} out.`,
      })
    }
  }

  private readonly stepsOfFile = new Map<string, ReadonlyMap<string, Rule>>()
  /** The rule of each step that asks one. */
  private ruleSteps(file: string): ReadonlyMap<string, Rule> {
    let rules = this.stepsOfFile.get(file)
    if (!rules) {
      const all = new Map<string, Rule>()
      const workflow = Object.values(this.known.pkg.workflows).find(({ id }) => filePath('workflows', id) === file)
      for (const { step } of workflow ? this.known.stepsOf(workflow) : []) {
        const rule = step.kind === 'rule' ? this.known.rule(step.rule) : undefined
        if (rule) all.set(step.id, rule)
      }
      this.stepsOfFile.set(file, (rules = all))
    }
    return rules
  }

  private possible(expr: Expr, { types }: Pick<CheckedExpression, 'types'>, rules: ReadonlyMap<string, Rule>): Possible {
    const of = (inner: Expr): Possible => this.possible(inner, { types }, rules)
    switch (expr.kind) {
      case 'literal': return expr.type === 'text' || expr.type === 'boolean' ? new Set([expr.value]) : null
      case 'reference': return this.ofReference(expr.reference, rules) ?? ofType(typeOf(expr.reference, types))
      case 'not': {
        const inner = of(expr.of)
        return inner && new Set([...inner].map((value) => !value))
      }
      case 'logic': {
        const [left, right] = [of(expr.left), of(expr.right)]
        const decides = expr.op === 'or'
        if (only(left, decides) || only(right, decides)) return new Set([decides])
        if (left === null || right === null) return null
        // the same reference on both sides would have to have one value: "sometimes" is said where that matters
        return new Set([...left].flatMap((a) => [...right].map((b) => (expr.op === 'or' ? a === true || b === true : a === true && b === true))))
      }
      case 'compare': {
        const [left, right] = [of(expr.left), of(expr.right)]
        if (left !== null && right !== null && (expr.op === '==' || expr.op === '!=') && left.size * right.size <= MOST_VALUES) {
          return new Set([...left].flatMap((a) => [...right].map((b) => (a === b) === (expr.op === '=='))))
        }
        return fixed(expr)
      }
      case 'call': return fixed(expr)
      default: return null
    }
  }

  /** What a rule can put into a field of its output: `${steps.decide.output.allowed}`. */
  private ofReference(reference: Reference, rules: ReadonlyMap<string, Rule>): Possible {
    const rule = reference.root === 'steps' && reference.path.length === 1 ? rules.get(reference.step) : undefined
    return rule ? this.fieldOf(rule, (reference as { path: string[] }).path[0]!) : null
  }

  private fieldOf(rule: Rule, field: string): Possible {
    let fields = this.ofRule.get(rule)
    if (!fields) this.ofRule.set(rule, (fields = new Map()))
    if (fields.has(field)) return fields.get(field)!
    const possible = rule.table ? ofTable(rule, rule.table, field) : this.ofExpression(rule, field)
    fields.set(field, possible)
    return possible
  }

  private ofExpression(rule: Rule, field: string): Possible {
    const text = rule.expressions && Object.hasOwn(rule.expressions, field) ? rule.expressions[field] : undefined
    const checked = text === undefined ? null : checkExpression(text, { input: typeOfData(rule.input) }).expression
    return checked && this.possible(checked.expr, checked, new Map())
  }
}

/** The value of an expression that asks nothing: `1 == 2`. Null when it depends on the run, as `today()` does. */
function fixed(expr: Expr): Possible {
  if (asks(expr)) return null
  const result = evaluate({ text: '', expr, type: { kind: 'boolean' }, types: new Map() }, {})
  return result.ok && (typeof result.value === 'boolean' || typeof result.value === 'string') ? new Set([result.value]) : null
}
function asks(expr: Expr): boolean {
  switch (expr.kind) {
    case 'reference': return true
    case 'literal': return false
    case 'call': return expr.args.some(asks)
    case 'not':
    case 'minus': return asks(expr.of)
    default: return asks(expr.left) || asks(expr.right)
  }
}

/** The values that the rows of a table give to a field, when each of them is a fixed value. What is made out of several rows stands in none of them. */
function ofTable(rule: Rule, table: NonNullable<Rule['table']>, field: string): Possible {
  const gives = givesOf(rule)
  if ('why' in gives || gives.as === 'list' || gives.as === 'count' || (table.fits === 'sum' && gives.as === 'value' && gives.name === field)) return null
  const values = new Set<Value>()
  for (const then of partsOf({ ...rule, table }).flatMap(({ rows, otherwise }) => [...rows.map((row) => row.then), ...(otherwise ? [otherwise] : [])])) {
    const value = Object.hasOwn(then, field) ? then[field] : undefined
    if (typeof value === 'boolean') values.add(value)
    else if (typeof value === 'string' && !value.includes('${')) values.add(value)
    else return null
  }
  return values
}

/** Every table that can decide: the basis, unless it never does so alone, and each variant. */
const partsOf = (rule: Rule & { table: NonNullable<Rule['table']> }): NonNullable<Rule['table']>[] => {
  const { variants } = rule.table
  return [...(variants?.when_none === 'refuse' ? [] : [rule.table]), ...(variants?.of ?? []).map((variant) => tableOf(rule, variant))]
}

function ofType(type: ExprType | undefined): Possible {
  if (type?.kind === 'boolean') return new Set([true, false])
  return type?.kind === 'text' && type.oneOf ? new Set(type.oneOf) : null
}

/** The type of a reference. The checked expression holds them by their text. */
function typeOf(reference: Reference, types: ReadonlyMap<string, ExprType>): ExprType | undefined {
  return types.get(writeReference(reference))
}
