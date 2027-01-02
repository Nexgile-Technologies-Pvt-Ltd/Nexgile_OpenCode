/**
 * Checks an expression against the types of its place in the package, before anything runs. Every mistake has its place in the text. A
 * mistake inside a part is said once and does not make the parts around it wrong too.
 */
import { whyNotAsked, whyNotComparable, wider } from './comparable.ts'
import { FUNCTION_NAMES, functionOf } from './functions.ts'
import { handsOn, hidesSomething, ofHidden } from './hidden.ts'
import type { CheckedArg } from './functions.ts'
import { parseExpression } from './parse.ts'
import { nameOfSign, written } from '../signs/index.ts'
import { closest, shown } from './problem.ts'
import type { ExprCode, ExprProblem } from './problem.ts'
import { changedBy, rateOfMath, type RateSide, type RateType, sayWrongRate } from './rates.ts'
import { amountsLikeThousands } from './thousands.ts'
import { isOfRunPerson, writeReference } from './tree.ts'
import type { Expr, Reference, Spot } from './tree.ts'
import { BOOLEAN, DECIMAL, FIELDS_OF_FILE, isFileField, TEXT, TIME, WHOLE, isNumber, sayType } from './types.ts'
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
  /** For an expression that is one reference and nothing else: the warning that it may have no value. */
  mayBeMissing?: ExprProblem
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

/** `optional`: the parts of a reference that may be missing. `holder`: the group in which its last field stands. */
interface Found {
  type: ExprType
  optional: string[]
  holder?: ExprType
}

/** Every blank but the one of the keyboard. */
const ODD_BLANK = /[^\P{Zs} ]/u
const NOTHING: ReadonlySet<string> = new Set()
const NOTHING_KNOWN: Known = { whenTrue: NOTHING, whenFalse: NOTHING }

const both = (a: ReadonlySet<string>, b: ReadonlySet<string>): ReadonlySet<string> => (a.size === 0 ? b : b.size === 0 ? a : new Set([...a, ...b]))
const shared = (a: ReadonlySet<string>, b: ReadonlySet<string>): ReadonlySet<string> => (a.size === 0 || b.size === 0 ? NOTHING : new Set([...a].filter((one) => b.has(one))))

class Checker {
  readonly references: ExprReference[] = []
  readonly errors: ExprProblem[] = []
  readonly warnings: ExprProblem[] = []
  readonly found = new Map<string, ExprType>()
  /** The first warning about each reference that may have no value. */
  readonly missing = new Map<string, ExprProblem>()
  private guesses = 0

  private readonly types: ExprTypes
  private readonly canAsk: boolean
  /** The whole text, for a sentence that gives a part of it back. */
  private readonly whole: string

  constructor(types: ExprTypes, canAsk: boolean, whole: string) {
    this.whole = whole
    this.types = types
    this.canAsk = canAsk
  }

  readonly complain = (code: ExprCode, message: string, at: Spot): void => {
    this.errors.push({ code, message, from: at.from, to: at.to })
  }

  check(expr: Expr, there: ReadonlySet<string>): Part {
    switch (expr.kind) {
      case 'literal':
        if (expr.type === 'text') this.oddBlank(expr.value, expr)
        return this.plain({ kind: expr.type })
      case 'reference': return this.plain(this.reference(expr.reference, expr, there))
      case 'not': {
        const of = this.check(expr.of, there)
        this.wantBoolean(of.type, expr.of, 'not')
        return { type: BOOLEAN, known: { whenTrue: of.known.whenFalse, whenFalse: of.known.whenTrue } }
      }
      case 'minus': {
        const { type } = this.check(expr.of, there)
        this.wantKnown(type, expr.of)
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
        this.wantKnown(left, expr.left)
        this.wantKnown(right, expr.right)
        if (left && right) this.comparison(expr, left, right)
        return { type: BOOLEAN, known: knownOfLength(expr) }
      }
      case 'math': {
        const [left, right] = [this.check(expr.left, there).type, this.check(expr.right, there).type]
        this.wantKnown(left, expr.left)
        this.wantKnown(right, expr.right)
        return this.plain(left && right ? this.math(expr, left, right) : null)
      }
      case 'call': return this.call(expr, there)
    }
  }

  /** Word and web pages put blanks of another width into a text. It looks the same, and is another text. For signs that nobody sees the package has a check of its own. */
  private oddBlank(text: string, at: Spot): void {
    const [blank] = ODD_BLANK.exec(text) ?? []
    if (blank === undefined) return
    this.warnings.push({ code: 'odd_blank', message: `The text ${shown(written(text))} has another blank than the one of the keyboard (${nameOfSign(blank)}), and fits only a text that has it too. Write it again with the keyboard.`, from: at.from, to: at.to })
  }

  /** The name that was probably meant. Only for the first mistakes, because it is compared with every name of a schema. */
  private guess(name: string, names: readonly string[]): string | null {
    return ++this.guesses > 10 ? null : closest(name, names)
  }

  private plain(type: ExprType | null): Part {
    return { type, known: NOTHING_KNOWN }
  }

  /** Where only the sign of an opened value is known, nothing can be calculated with it. */
  private wantKnown(type: ExprType | null, at: Spot): void {
    if (!type || this.types.knowsHidden || !hidesSomething(type)) return
    this.complain('hidden_value', 'A step "protect" has opened this, so only a sign of it is known here, such as "[opened 1 kfzqt]", and nothing can be calculated or compared with a sign. Do it in a step of the kind "data", and use its result here.', at)
  }

  wantBoolean(type: ExprType | null, at: Spot, op: string): void {
    this.wantKnown(type, at)
    if (type && type.kind !== 'boolean') {
      this.complain('wrong_type', `"${op}" needs true or false, and this is ${sayType(type)}. Compare it with something.`, at)
    }
  }

  private comparison(expr: Extract<Expr, { kind: 'compare' }>, left: ExprType, right: ExprType): void {
    const problem = whyNotAsked(expr.op, left, right, expr.left, expr.right)
    if (problem) this.complain(problem.code, problem.message, expr)
  }

  private math(expr: Extract<Expr, { kind: 'math' }>, left: ExprType, right: ExprType): ExprType | null {
    const { op } = expr
    for (const [type, side] of [[left, expr.left], [right, expr.right]] as const) {
      if (isNumber(type) || type.kind === 'money') continue
      const hint = type.kind === 'text'
        ? op === '+' ? ' Texts are not added. Write decimal(…) around a text that holds a number.' : ' Write decimal(…) around a text that holds a number.'
        : type.kind === 'date' || type.kind === 'time' ? ` Use days_between(start, end)${type.kind === 'time' || type.ofTime ? ', or minutes_between(start, end) for two times' : ''}.` : ''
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
    const rates = [rateIn(left), rateIn(right)] as const
    if (left.kind === 'money') return rates[1] ? this.changed(op, left, expr.left, rates[1], expr.right, expr) : left
    if (right.kind === 'money') return rates[0] ? this.changed(op, right, expr.right, rates[0], expr.left, expr) : right
    const rate = rateOfMath(op, ...rates)
    return rate ? { kind: 'decimal', rate } : op === '*' && left.kind === 'whole' && right.kind === 'whole' ? WHOLE : DECIMAL
  }

  /** An amount and the exchange rate of its row. */
  private changed(op: '*' | '/', { currency, currencyField }: Extract<ExprType, { kind: 'money' }>, amount: Expr, rate: RateType, by: Expr, at: Expr): ExprType | null {
    const of: RateSide = { currency, holder: currencyField ?? null }
    const made = changedBy(op, of, rate)
    if ('to' in made) return { kind: 'money', currency: made.to.currency, ...(made.to.currency === null && made.to.holder !== null && { currencyField: made.to.holder }) }
    const written = (one: Expr): string => this.whole.slice(one.from, one.to)
    this.complain('wrong_currency', sayWrongRate(made.isWrong, { amount: written(amount), by: written(by), rate, of }), at)
    return null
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
    if (expr.name === 'hash' && args.length > 1 && !this.types.hasHashKeys) this.complain('wrong_arguments', 'Only a step of the kind "data" can use a hash key of the area. Hash the text there, and use its result here.', expr.args[1]!)
    for (const arg of args) if (arg.type && !handsOn(expr.name, arg.type)) this.wantKnown(arg.type, arg.expr)
    const before = this.errors.length
    const given = known.check(args, (code, message, arg) => this.complain(code, message, arg?.expr ?? expr))
    // a text that was put together out of opened ones holds their signs
    const type = given?.kind === 'text' && expr.name === 'join' ? ofHidden(given, args[0]?.type ?? null) : given
    if (expr.name === 'min' || expr.name === 'max') this.extreme(expr.name, args, there)
    const [list] = args
    if (known.mayStop && list?.type?.kind === 'list' && type && this.errors.length === before) {
      const why = known.mayStop(args, !holdsItems(list, there))
      if (why !== null) this.mayBeMissing(expr, why)
    }
    if (list?.type?.kind === 'list' && list.expr.kind === 'reference' && expr.name !== 'len') this.withoutCurrency(`An item of ${writeReference(list.expr.reference)}`, list.type.of, expr)
    // a list that holds something is not empty
    if (expr.name === 'contains' && args[0]?.type?.kind === 'list') return { type, known: { whenTrue: filled(args[0].expr), whenFalse: NOTHING } }
    if (!asked) return this.plain(type)
    return { type, known: { whenTrue: NOTHING, whenFalse: new Set(prefixesOf(asked.reference)) } }
  }

  /** The smallest or the largest of a list: there is none in an empty one, and none that is sure when a place in it is empty. */
  private extreme(name: 'min' | 'max', args: readonly CheckedArg[], there: ReadonlySet<string>): void {
    const [only] = args
    if (args.length !== 1 || only?.type?.kind !== 'list') return
    const { type, expr } = only
    const text = writeList(sameLength(expr))
    if (type.gaps) this.mayBeMissing(expr, `An item of ${text} may be null, and then this stops the run. Take "nullable" out of its items where the list comes from, or look at one item after the other in "each".`)
    if (holdsItems(only, there)) return
    const none = `${text} may be empty, and then it has no ${name === 'min' ? 'smallest' : 'largest'} value and this stops the run.`
    this.mayBeMissing(expr, this.canAsk ? `${none} Ask first: "len(${text}) > 0 and …".` : `${none} Write "minItems: 1" where the list comes from.`)
  }

  private mayBeMissing(at: Spot, message: string): ExprProblem {
    const problem: ExprProblem = { code: 'may_be_missing', message, from: at.from, to: at.to }
    this.warnings.push(problem)
    return problem
  }

  /** How to make sure that this value is there. */
  private howToAsk(text: string): string {
    return this.canAsk ? `Ask first: "not is_missing(${text}) and …" or "is_missing(${text}) or …".` : `Come here only when it is there: "when: not is_missing(${text})".`
  }

  /** `there` holds what is known to be there. Null: the expression only asks whether it is. */
  private reference(reference: Reference, at: Spot, there: ReadonlySet<string> | null): ExprType | null {
    const text = writeReference(reference)
    const found = this.find(reference, at)
    this.references.push({ text, reference, type: found?.type ?? null, from: at.from, to: at.to })
    if (!found) return null
    this.found.set(text, found.type)
    if (!there) return found.type
    const open = this.missing.has(text) ? undefined : found.optional.find((one) => !there.has(one))
    if (open !== undefined) this.missing.set(text, this.mayBeMissing(at, `${open} may be missing, and then this stops the run. ${this.howToAsk(open)}`))
    this.currency(text, reference, found, at, there)
    return found.type
  }

  /** An amount whose currency stands in the field beside it cannot be read without that field. */
  private currency(text: string, reference: Reference, { type, holder }: Found, at: Spot, there: ReadonlySet<string>): void {
    this.withoutCurrency(text, type, at)
    if (type.kind !== 'money' || type.currency !== null || type.currencyField === undefined || !holder || !('path' in reference) || reference.root === 'row') return
    if (!fieldIn(holder, type.currencyField)?.optional) return
    const name = writeReference({ ...reference, path: [...reference.path.slice(0, -1), type.currencyField] })
    if (there.has(name) || this.missing.has(name)) return
    this.missing.set(name, this.mayBeMissing(at, `${name} may be missing, and without it ${text} is no amount: then this stops the run. ${this.howToAsk(name)}`))
  }

  private withoutCurrency(what: string, type: ExprType, at: Spot): void {
    if (type.kind !== 'money' || type.lost === undefined || this.missing.has(type.lost)) return
    this.missing.set(type.lost, this.mayBeMissing(at, `${what} is an amount without its currency, and then this stops the run. The step that gives it has to hand on ${type.lost} in a field beside it.`))
  }

  private find(reference: Reference, at: Spot): Found | null {
    const unknown = (message: string): null => {
      this.complain('unknown_reference', message, at)
      return null
    }
    switch (reference.root) {
      case 'run': {
        const isPerson = isOfRunPerson(reference.field)
        if (isPerson && !(this.types.hasRunPerson ?? !this.types.hasNoRun)) return unknown(this.types.hasNoRun ? 'For whom the run works is not known here.' : 'For whom the run works is not known yet here. This is made before the run is there.')
        if (!isPerson && this.types.hasNoRun) return unknown(`What the run is called is not known in the call of a business system. Only the input is${this.types.hasRunPerson ? ', and the person for whom the run works: ${run.person.email}' : ''}.`)
        // a schedule and an event have nobody
        return { type: reference.field === 'startedAt' ? TIME : TEXT, optional: isPerson && !this.types.hasRunPerson ? [writeReference(reference)] : [] }
      }
      case 'deadline': return this.types.hasDeadline ? { type: TEXT, optional: [] } : unknown(`"\${deadline.${reference.field}}" is only known in the words of an email that says something waits ("mail").`)
      case 'index': return this.types.item ? { type: WHOLE, optional: [] } : unknown('"${index}" is only known inside "each".')
      case 'item': return this.types.item ? this.inside({ type: this.types.item, optional: this.types.optional?.item }, '${item', reference.path, at) : unknown('"${item}" is only known inside "each".')
      case 'row': return this.column(reference.path[0]!, at)
      case 'person': return this.types.person ? this.inside({ type: this.types.person }, '${person', [reference.field], at) : unknown('The person who asks is only known where it stands which rows a role sees.')
      case 'input': return this.types.input ? this.inside({ type: this.types.input }, '${input', reference.path, at) : unknown('There is no input here, because no input schema is written.')
      case 'output': return this.types.output ? this.inside({ type: this.types.output, optional: this.types.optional?.output }, '${output', reference.path, at) : unknown('"${output}" is only known where a result is checked, such as in the "check" of an action. The result of a step is ${steps.<id>.output}.')
      case 'kept': {
        const { kept, keptLists = [] } = this.types
        const { name } = reference
        if (!kept) return unknown('What a workflow keeps for its next run is only known in the steps and in the output of the workflow.')
        if (Object.hasOwn(kept, name)) return this.inside(kept[name]!, `\${kept.${name}`, reference.path, at)
        if (keptLists.includes(name)) return unknown(`${shown(name)} is a long list that only answers whether something is in it. Ask it in a step of the kind "remember" with "look".`)
        const near = this.guess(name, Object.keys(kept))
        return unknown(`This workflow keeps nothing with the name ${shown(name)}.${near ? ` Did you mean "${near}"?` : ' Name it in "kept" of the workflow.'}`)
      }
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

  /** A column of the table. That it can be empty is no question here: a database answers a comparison with nothing by "no". */
  private column(name: string, at: Spot): Found | null {
    const { row } = this.types
    if (row?.kind !== 'object') {
      this.complain('unknown_reference', `${shown(name)} would be a column, and there is no table here.`, at)
      return null
    }
    const field = fieldIn(row, name)
    if (field) return { type: field.type, optional: [], holder: row }
    const names = Object.keys(row.fields)
    const near = this.guess(name, names)
    const some = `${names.slice(0, 12).join(', ')}${names.length > 12 ? ` and ${names.length - 12} more` : ''}`
    this.complain('unknown_field', `This table has no column ${shown(name)}.${near ? ` Did you mean "${near}"?` : names.length > 0 ? ` It has ${some}.` : ''}`, at)
    return null
  }

  private inside(root: ExprField, start: string, path: readonly string[], at: Spot): Found | null {
    let { type } = root
    let holder: ExprType | undefined
    let written = start
    const optional = root.optional ? [`${start}}`] : []
    for (const name of path) {
      const ofFile = this.types.opensFiles && type.kind === 'text' && type.isFile
      const field = ofFile ? (isFileField(name) ? { type: FIELDS_OF_FILE[name] } : null) : fieldIn(type, name)
      if (!field) {
        const names = type.kind === 'object' ? Object.keys(type.fields) : ofFile ? Object.keys(FIELDS_OF_FILE) : []
        const near = this.guess(name, names)
        const where = `${written}}`
        this.complain(
          'unknown_field',
          type.kind === 'object' || ofFile
            ? `${where}${ofFile ? ' is a file and' : ''} has no field ${shown(name)}.${near ? ` Did you mean "${near}"?` : names.length > 0 ? ` It has ${names.slice(0, 12).join(', ')}${names.length > 12 ? ` and ${names.length - 12} more` : ''}.` : ''}`
            : type.kind === 'list'
              ? `${where} is a list and has no field ${shown(name)}. Use "each" to look at its items.`
              : `${where} is ${sayType(type)} and has no field ${shown(name)}.${type.kind === 'unknown' ? ' Describe it in the schema.' : ''}`,
          at,
        )
        return null
      }
      holder = type
      type = field.type
      written += `.${name}`
      if (field.optional) optional.push(`${written}}`)
    }
    return { type, optional, ...(holder && { holder }) }
  }
}

const rateIn = (type: ExprType): RateType | null => (type.kind === 'decimal' ? (type.rate ?? null) : null)
const fieldIn = (type: ExprType, name: string): ExprField | null => (type.kind === 'object' && Object.hasOwn(type.fields, name) ? type.fields[name]! : null)

/** The list from which this one is made and which is empty exactly when this one is: the order, one field, or the first ones change nothing about that. */
function sameLength(list: Expr): Expr {
  while (list.kind === 'call' && list.args[0] && (list.name === 'sort' || list.name === 'unique' || list.name === 'pick' || list.name === 'group' || list.name === 'group_sum' || list.name === 'chunk' || (list.name === 'first' && list.args[1]?.kind === 'literal'))) list = list.args[0]
  return list
}

/** A list as a person would write it, to compare it and to name it in a message. */
function writeList(expr: Expr): string {
  if (expr.kind === 'reference') return writeReference(expr.reference)
  if (expr.kind === 'call') return `${expr.name}(${expr.args.map(writeList).join(', ')})`
  if (expr.kind === 'literal') return expr.type === 'text' ? JSON.stringify(expr.value) : String(expr.value)
  return '…'
}

/** How a list that is not empty stands among the values that are there. */
const filled = (list: Expr): ReadonlySet<string> => {
  const text = writeList(sameLength(list))
  return text.includes('…') ? NOTHING : new Set([`len(${text})`])
}

const holdsItems = ({ expr, type }: CheckedArg, there: ReadonlySet<string>): boolean =>
  (type?.kind === 'list' && (type.least ?? 0) > 0) || [...filled(expr)].some((one) => there.has(one))

/** What `len(${input.lines}) > 0` and every other comparison of a length with a number says about an empty list. */
function knownOfLength({ op, left, right }: Extract<Expr, { kind: 'compare' }>): Known {
  const isLeft = left.kind === 'call'
  const [call, number] = isLeft ? [left, right] : [right, left]
  if (call.kind !== 'call' || call.name !== 'len' || call.args.length !== 1 || number.kind !== 'literal' || (number.type !== 'whole' && number.type !== 'decimal')) return NOTHING_KNOWN
  const [a, b] = isLeft ? [0, Number(number.value)] : [Number(number.value), 0]
  const isTrueForNone = { '==': a === b, '!=': a !== b, '<': a < b, '<=': a <= b, '>': a > b, '>=': a >= b }[op]
  return isTrueForNone ? { whenTrue: NOTHING, whenFalse: filled(call.args[0]!) } : { whenTrue: filled(call.args[0]!), whenFalse: NOTHING }
}

/** `${input.a.b}` is there only when `${input.a}` and `${input}` are. */
function prefixesOf(reference: Reference): string[] {
  if (!('path' in reference) || reference.root === 'row') return [writeReference(reference)]
  return Array.from({ length: reference.path.length + 1 }, (_, length) => writeReference({ ...reference, path: reference.path.slice(0, length) }))
}

/**
 * Checks an expression: `checkExpression('${input.amount} > 500', { input })`. It never throws, and it says every mistake that does not
 * follow from another one.
 */
export function checkExpression(text: string, types: ExprTypes, options: ExprCheckOptions = {}): ExprCheck {
  const parsed = parseExpression(text, { inRows: types.row !== undefined })
  if (!parsed.ok) return { type: null, references: [], errors: [parsed.problem], warnings: [], expression: null, known: NOTHING_KNOWN }
  return checkTree(parsed.expr, text, types, options)
}

/** The same for a tree that was not written as a text, such as a cell of a decision table. `text` is what a person sees of it. */
export function checkTree(expr: Expr, text: string, types: ExprTypes, options: ExprCheckOptions = {}): ExprCheck {
  const wanted = options.result === undefined ? null : [options.result].flat()
  const checker = new Checker(types, !options.isInText && (wanted === null || wanted.includes('boolean')), text)
  const { type, known } = checker.check(expr, types.there ?? NOTHING)
  if (type && wanted && !wanted.includes(type.kind) && !(type.kind === 'whole' && wanted.includes('decimal'))) {
    const names = wanted.map((kind) => sayType(kind === 'money' ? { kind, currency: null } : kind === 'list' ? { kind, of: TEXT } : kind === 'object' ? { kind, fields: {} } : { kind }))
    checker.complain('wrong_type', `The result has to be ${names.join(' or ')}, and it is ${sayType(type)}.${wanted.includes('boolean') ? ' Compare it with something.' : ''}`, expr)
  }
  const { errors, warnings, references } = checker
  const mayBeMissing = expr.kind === 'reference' ? checker.missing.get(writeReference(expr.reference)) : undefined
  for (const { at, message } of amountsLikeThousands(expr, ({ reference }) => checker.found.get(writeReference(reference)))) warnings.push({ code: 'like_thousands', message, from: at.from, to: at.to })
  errors.sort((a, b) => a.from - b.from || a.to - b.to)
  return { type, references, errors, warnings, expression: type && errors.length === 0 ? { text, expr, type, types: checker.found } : null, known, ...(mayBeMissing && { mayBeMissing }) }
}
