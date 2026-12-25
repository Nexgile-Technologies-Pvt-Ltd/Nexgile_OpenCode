/**
 * Checks an expression against the types of its place in the package, before anything runs. Every mistake has its place in the text. A
 * mistake inside a part is said once and does not make the parts around it wrong too.
 */
import { FUNCTION_NAMES, functionOf, whyNeverEqual, whyNotComparable, wider } from './functions.ts'
import type { CheckedArg } from './functions.ts'
import { parseExpression } from './parse.ts'
import { closest, shown } from './problem.ts'
import type { ExprCode, ExprProblem } from './problem.ts'
import { writeReference } from './tree.ts'
import type { Expr, Reference, Spot } from './tree.ts'
import { BOOLEAN, DECIMAL, TEXT, TIME, WHOLE, isNumber, sayType } from './types.ts'
import type { ExprField, ExprType, ExprTypes } from './types.ts'

export interface ExprReference extends Spot {
  /** As it is written without spaces: `${steps.read.output.amount}`. */
  text: string
  reference: Reference
  /** Null when the reference is a mistake. */
  type: ExprType | null
}

/** An expression that was checked. `evaluate` takes nothing else, so an unchecked text can never be evaluated. */
export interface CheckedExpression {
  readonly text: string
  readonly expr: Expr
  readonly type: ExprType
  /** The type of each reference, by its text. */
  readonly types: ReadonlyMap<string, ExprType>
}

export interface ExprCheck {
  /** The type of the result. Null when a mistake hides it. */
  type: ExprType | null
  /** Every reference in the order of the text, also one that is a mistake. The same one can be in it more than once. */
  references: ExprReference[]
  errors: ExprProblem[]
  /** What is allowed and still stops a run: a value that may be missing, and that nobody asked about. */
  warnings: ExprProblem[]
  /** Null when there is an error. */
  expression: CheckedExpression | null
  /** The values that are surely there where this condition was true, and where it was false. */
  known: { whenTrue: ReadonlySet<string>; whenFalse: ReadonlySet<string> }
}

export interface ExprCheckOptions {
  /** What the place needs, for example `boolean` for a condition. */
  result?: ExprType['kind'] | ReadonlyArray<ExprType['kind']>
  /** True for a reference in a text or a value, where nothing can be asked: a question belongs into the condition before it. */
  isInText?: boolean
}

/** What is known to be there after a part was evaluated and gave true, or gave false. */
interface Known {
  whenTrue: ReadonlySet<string>
  whenFalse: ReadonlySet<string>
}

interface Part {
  type: ExprType | null
  known: Known
}

const NOTHING: ReadonlySet<string> = new Set()
const NOTHING_KNOWN: Known = { whenTrue: NOTHING, whenFalse: NOTHING }

const both = (a: ReadonlySet<string>, b: ReadonlySet<string>): ReadonlySet<string> => (a.size === 0 ? b : b.size === 0 ? a : new Set([...a, ...b]))
const shared = (a: ReadonlySet<string>, b: ReadonlySet<string>): ReadonlySet<string> => (a.size === 0 || b.size === 0 ? NOTHING : new Set([...a].filter((one) => b.has(one))))

class Checker {
  readonly references: ExprReference[] = []
  readonly errors: ExprProblem[] = []
  readonly warnings: ExprProblem[] = []
  readonly found = new Map<string, ExprType>()
  private readonly warned = new Set<string>()
  private guesses = 0

  private readonly types: ExprTypes
  private readonly canAsk: boolean

  constructor(types: ExprTypes, canAsk: boolean) {
    this.types = types
    this.canAsk = canAsk
  }

  readonly complain = (code: ExprCode, message: string, at: Spot): void => {
    this.errors.push({ code, message, from: at.from, to: at.to })
  }

  check(expr: Expr, there: ReadonlySet<string>): Part {
    switch (expr.kind) {
      case 'literal': return this.plain({ kind: expr.type })
      case 'reference': return this.plain(this.reference(expr.reference, expr, there))
      case 'not': {
        const of = this.check(expr.of, there)
        this.wantBoolean(of.type, expr.of, 'not')
        return { type: BOOLEAN, known: { whenTrue: of.known.whenFalse, whenFalse: of.known.whenTrue } }
      }
      case 'minus': {
        const { type } = this.check(expr.of, there)
        if (type && !isNumber(type) && type.kind !== 'money') {
          this.complain('wrong_type', `A minus sign needs a number, and this is ${sayType(type)}.`, expr.of)
          return this.plain(null)
        }
        return this.plain(type)
      }
      case 'logic': {
        const left = this.check(expr.left, there)
        // the right side is only looked at when the left side did not decide
        const right = this.check(expr.right, both(there, expr.op === 'and' ? left.known.whenTrue : left.known.whenFalse))
        this.wantBoolean(left.type, expr.left, expr.op)
        this.wantBoolean(right.type, expr.right, expr.op)
        const known: Known = expr.op === 'and'
          ? { whenTrue: both(left.known.whenTrue, right.known.whenTrue), whenFalse: shared(left.known.whenFalse, both(left.known.whenTrue, right.known.whenFalse)) }
          : { whenTrue: shared(left.known.whenTrue, both(left.known.whenFalse, right.known.whenTrue)), whenFalse: both(left.known.whenFalse, right.known.whenFalse) }
        return { type: BOOLEAN, known }
      }
      case 'compare': {
        const [left, right] = [this.check(expr.left, there).type, this.check(expr.right, there).type]
        if (left && right) this.comparison(expr, left, right)
        return this.plain(BOOLEAN)
      }
      case 'math': {
        const [left, right] = [this.check(expr.left, there).type, this.check(expr.right, there).type]
        return this.plain(left && right ? this.math(expr, left, right) : null)
      }
      case 'call': return this.call(expr, there)
    }
  }

  /** The name that was probably meant. Only for the first mistakes, because it is compared with every name of a schema. */
  private guess(name: string, names: readonly string[]): string | null {
    return ++this.guesses > 10 ? null : closest(name, names)
  }

  private plain(type: ExprType | null): Part {
    return { type, known: NOTHING_KNOWN }
  }

  wantBoolean(type: ExprType | null, at: Spot, op: string): void {
    if (type && type.kind !== 'boolean') {
      this.complain('wrong_type', `"${op}" needs true or false, and this is ${sayType(type)}. Compare it with something.`, at)
    }
  }

  private comparison(expr: Extract<Expr, { kind: 'compare' }>, left: ExprType, right: ExprType): void {
    const problem = whyNotComparable(left, right)
    if (problem) return this.complain(problem.code, problem.message, expr)
    if (expr.op === '==' || expr.op === '!=') {
      const never = whyNeverEqual(left, expr.right) ?? whyNeverEqual(right, expr.left)
      if (never) this.complain('never_equal', never, expr)
    } else if (left.kind === 'text' || left.kind === 'boolean') {
      this.complain('wrong_type', `${left.kind === 'text' ? 'Texts have' : 'True and false have'} no order. Compare with "==" or "!="${left.kind === 'text' ? ', or write decimal(…) around a text that holds a number' : ''}.`, expr)
    }
  }

  private math(expr: Extract<Expr, { kind: 'math' }>, left: ExprType, right: ExprType): ExprType | null {
    const { op } = expr
    for (const [type, side] of [[left, expr.left], [right, expr.right]] as const) {
      if (isNumber(type) || type.kind === 'money') continue
      const hint = type.kind === 'text'
        ? op === '+' ? ' Texts are not added. Write decimal(…) around a text that holds a number.' : ' Write decimal(…) around a text that holds a number.'
        : type.kind === 'date' || type.kind === 'time' ? ' Use days_between(start, end).' : ''
      this.complain('wrong_type', `"${op}" needs numbers, and this is ${sayType(type)}.${hint}`, side)
      return null
    }
    const isMoney = [left.kind === 'money', right.kind === 'money']
    if (op === '+' || op === '-') {
      if (!isMoney[0] && !isMoney[1]) return left.kind === 'whole' && right.kind === 'whole' ? WHOLE : DECIMAL
      const problem = whyNotComparable(left, right)
      if (problem) {
        this.complain(problem.code, problem.message, expr)
        return null
      }
      return wider(left, right)
    }
    if (isMoney[0] && isMoney[1]) {
      if (op === '*') {
        this.complain('wrong_type', 'An amount cannot be multiplied by an amount.', expr)
        return null
      }
      const problem = whyNotComparable(left, right)
      if (problem) this.complain(problem.code, problem.message, expr)
      return DECIMAL
    }
    if (isMoney[1] && op === '/') {
      this.complain('wrong_type', 'A number cannot be divided by an amount.', expr)
      return null
    }
    if (op === '/' && expr.right.kind === 'literal' && /^-?[0.]+$/.test(String(expr.right.value))) this.complain('division_by_zero', 'This divides by zero.', expr.right)
    if (isMoney[0]) return left
    if (isMoney[1]) return right
    return op === '*' && left.kind === 'whole' && right.kind === 'whole' ? WHOLE : DECIMAL
  }

  private call(expr: Extract<Expr, { kind: 'call' }>, there: ReadonlySet<string>): Part {
    const known = functionOf(expr.name)
    if (!known) {
      const near = this.guess(expr.name, FUNCTION_NAMES)
      this.complain('unknown_function', `There is no function ${shown(expr.name)}. ${near ? `Did you mean ${near}?` : `There are ${FUNCTION_NAMES.join(', ')}.`}`, expr)
      for (const arg of expr.args) this.check(arg, there)
      return this.plain(null)
    }
    // is_missing is the question, so its reference may be missing
    const isQuestion = expr.name === 'is_missing'
    const asked = isQuestion && expr.args.length === 1 && expr.args[0]!.kind === 'reference' ? expr.args[0]! : null
    const args: CheckedArg[] = expr.args.map((arg) => ({ expr: arg, type: arg === asked ? this.reference(asked.reference, asked, null) : this.check(arg, there).type }))
    if (args.length < known.min || args.length > known.max) {
      this.complain('wrong_arguments', `Write ${known.usage}. ${args.length === 0 ? 'Nothing stands' : args.length === 1 ? 'One value stands' : `${args.length} values stand`} between its brackets.`, expr)
      return this.plain(null)
    }
    const type = known.check(args, (code, message, arg) => this.complain(code, message, arg?.expr ?? expr))
    if (!asked) return this.plain(type)
    return { type, known: { whenTrue: NOTHING, whenFalse: new Set(prefixesOf(asked.reference)) } }
  }

  /** `there` holds what is known to be there. Null: the expression only asks whether it is. */
  private reference(reference: Reference, at: Spot, there: ReadonlySet<string> | null): ExprType | null {
    const text = writeReference(reference)
    const found = this.find(reference, at)
    this.references.push({ text, reference, type: found?.type ?? null, from: at.from, to: at.to })
    if (!found) return null
    this.found.set(text, found.type)
    const open = there && !this.warned.has(text) ? found.optional.find((one) => !there.has(one)) : undefined
    if (open !== undefined) {
      this.warned.add(text)
      this.warnings.push({
        code: 'may_be_missing',
        message: `${open} may be missing, and then this stops the run. ${this.canAsk ? `Ask first: "not is_missing(${open}) and …" or "is_missing(${open}) or …".` : `Come here only when it is there: "when: not is_missing(${open})".`}`,
        from: at.from,
        to: at.to,
      })
    }
    return found.type
  }

  private find(reference: Reference, at: Spot): { type: ExprType; optional: string[] } | null {
    const unknown = (message: string): null => {
      this.complain('unknown_reference', message, at)
      return null
    }
    switch (reference.root) {
      case 'run': return this.types.hasNoRun ? unknown('What the run is called is not known in the call of a business system. Only the input is.') : { type: reference.field === 'startedAt' ? TIME : TEXT, optional: [] }
      case 'index': return this.types.item ? { type: WHOLE, optional: [] } : unknown('"${index}" is only known inside "each".')
      case 'item': return this.types.item ? this.inside({ type: this.types.item }, '${item', reference.path, at) : unknown('"${item}" is only known inside "each".')
      case 'input': return this.types.input ? this.inside({ type: this.types.input }, '${input', reference.path, at) : unknown('There is no input here, because no input schema is written.')
      case 'output': return this.types.output ? this.inside({ type: this.types.output }, '${output', reference.path, at) : unknown('"${output}" is only known where a result is checked, such as in the "check" of an action. The result of a step is ${steps.<id>.output}.')
      case 'steps': {
        const steps = this.types.steps ?? {}
        const step = Object.hasOwn(steps, reference.step) ? steps[reference.step] : undefined
        if (step) return this.inside(step, `\${steps.${reference.step}.output`, reference.path, at)
        const kind = Object.hasOwn(this.types.withoutResult ?? {}, reference.step) ? this.types.withoutResult![reference.step]! : undefined
        if (kind === 'end') return unknown(`Step ${shown(reference.step)} ends the run and has no result that another step could use.`)
        if (kind) return unknown(`Step ${shown(reference.step)} is a "${kind}" and has no result of its own. Use the results of the steps in its branches.`)
        const near = this.guess(reference.step, Object.keys(steps))
        if (this.types.otherSteps?.includes(reference.step)) {
          return unknown(`Step ${shown(reference.step)} is not always finished before this place. Name it in "after", or use its value in a later step. A step inside "each" or "repeat" is used through the output of that step.`)
        }
        const hint = near ? ` Did you mean "${near}"?` : ''
        return unknown(this.types.otherSteps ? `There is no step ${shown(reference.step)} in this workflow.${hint}` : `No step ${shown(reference.step)} is finished before this place.${hint}`)
      }
    }
  }

  private inside(root: ExprField, start: string, path: readonly string[], at: Spot): { type: ExprType; optional: string[] } | null {
    let { type } = root
    let written = start
    const optional = root.optional ? [`${start}}`] : []
    for (const name of path) {
      const field = fieldIn(type, name)
      if (!field) {
        const names = type.kind === 'object' ? Object.keys(type.fields) : []
        const near = this.guess(name, names)
        const where = `${written}}`
        this.complain(
          'unknown_field',
          type.kind === 'object'
            ? `${where} has no field ${shown(name)}.${near ? ` Did you mean "${near}"?` : names.length > 0 ? ` It has ${names.slice(0, 12).join(', ')}${names.length > 12 ? ` and ${names.length - 12} more` : ''}.` : ''}`
            : type.kind === 'list'
              ? `${where} is a list and has no field ${shown(name)}. Use "each" to look at its items.`
              : `${where} is ${sayType(type)} and has no field ${shown(name)}.${type.kind === 'unknown' ? ' Describe it in the schema.' : ''}`,
          at,
        )
        return null
      }
      type = field.type
      written += `.${name}`
      if (field.optional) optional.push(`${written}}`)
    }
    return { type, optional }
  }
}

const fieldIn = (type: ExprType, name: string): ExprField | null => (type.kind === 'object' && Object.hasOwn(type.fields, name) ? type.fields[name]! : null)

/** `${input.a.b}` is there only when `${input.a}` and `${input}` are. */
function prefixesOf(reference: Reference): string[] {
  if (reference.root === 'run' || reference.root === 'index') return [writeReference(reference)]
  return Array.from({ length: reference.path.length + 1 }, (_, length) => writeReference({ ...reference, path: reference.path.slice(0, length) }))
}

/**
 * Checks an expression: `checkExpression('${input.amount} > 500', { input })`. It never throws, and it says every mistake that does not
 * follow from another one.
 */
export function checkExpression(text: string, types: ExprTypes, options: ExprCheckOptions = {}): ExprCheck {
  const parsed = parseExpression(text)
  if (!parsed.ok) return { type: null, references: [], errors: [parsed.problem], warnings: [], expression: null, known: NOTHING_KNOWN }
  return checkTree(parsed.expr, text, types, options)
}

/** The same for a tree that was not written as a text, such as a cell of a decision table. `text` is what a person sees of it. */
export function checkTree(expr: Expr, text: string, types: ExprTypes, options: ExprCheckOptions = {}): ExprCheck {
  const wanted = options.result === undefined ? null : [options.result].flat()
  const checker = new Checker(types, !options.isInText && (wanted === null || wanted.includes('boolean')))
  const { type, known } = checker.check(expr, types.there ?? NOTHING)
  if (type && wanted && !wanted.includes(type.kind) && !(type.kind === 'whole' && wanted.includes('decimal'))) {
    const names = wanted.map((kind) => sayType(kind === 'money' ? { kind, currency: null } : kind === 'list' ? { kind, of: TEXT } : kind === 'object' ? { kind, fields: {} } : { kind }))
    checker.complain('wrong_type', `The result has to be ${names.join(' or ')}, and it is ${sayType(type)}.${wanted.includes('boolean') ? ' Compare it with something.' : ''}`, expr)
  }
  const { errors, warnings, references } = checker
  errors.sort((a, b) => a.from - b.from || a.to - b.to)
  return { type, references, errors, warnings, expression: type && errors.length === 0 ? { text, expr, type, types: checker.found } : null, known }
}
