/**
 * The functions of an expression, each with its check and its work. Nothing else can be called: a name is looked up in this list and
 * nowhere else.
 */
import { startOf } from '../cut/index.ts'
import { whyNeverEqual, whyNotComparable, wider } from './comparable.ts'
import { DATE_FUNCTIONS } from './date-functions.ts'
import { minuteOf } from './dates.ts'
import { LIST_FUNCTIONS, itemOf } from './list-functions.ts'
import { compare, isWhole, parseExact, round, wholeNumber } from './number.ts'
import { MAX_MATCHED_LENGTH, Pattern, PatternError } from './pattern.ts'
import { SHAPE_FUNCTIONS } from './shape-functions.ts'
import { SHARE_FUNCTIONS } from './share-functions.ts'
import { TEXT_FUNCTIONS } from './text-functions.ts'
import { DATE, DECIMAL, BOOLEAN, TEXT, WHOLE, isNumber, sayType } from './types.ts'
import type { ExprType } from './types.ts'
import type { ExprCode, ExprProblem } from './problem.ts'
import { isMissing, isSame, normal, order } from './values.ts'
import type { Value } from './values.ts'
import type { Expr, Reference } from './tree.ts'

export interface CheckedArg {
  expr: Expr
  /** Null when this part has a mistake of its own, which is reported already. */
  type: ExprType | null
}

/** What a check can say: the mistake, and which argument has it. Without an argument the whole call is marked. */
export type Complain = (code: ExprCode, message: string, arg?: CheckedArg) => void

export interface Tools {
  /** Ends the evaluation when it takes too much work. */
  spend: (work: number) => void
  fail: (code: ExprCode, message: string) => never
  /** The day of the run in the time zone of the workflow, as text. */
  today: () => Value
  /** The day of a date, or the day on which a time falls in the time zone of the workflow. */
  dayOf: (value: Value) => number
  /** The time zone of the workflow. */
  timeZone: () => string
  /** This text will stand in the result in another form, as in `rewrites`: an error when the area hides something in it. */
  rewritten: (text: string) => void
  /** A hash key of the area by its name. Only a step `data` has them. */
  hashKey: (name: string) => string | Uint8Array
}

export interface ExprFunction {
  /** How it is written, for messages, the documentation and the editor. */
  usage: string
  /** One sentence for the person who writes a rule. */
  help: string
  min: number
  max: number
  check: (args: readonly CheckedArg[], complain: Complain) => ExprType
  /**
   * Why a run can stop here because something of a list has no value, or null. `mayBeEmpty`: nothing says that the first argument, a list, holds
   * an item. Asked only when the arguments are right.
   */
  mayStop?: (args: readonly CheckedArg[], mayBeEmpty: boolean) => string | null
  /**
   * Whether it writes a value in another form, in which nobody would know it again: base64 of an account number is still the account number.
   * With something that the area hides it is an error, because the result could not be hidden any more.
   */
  rewrites?: (args: readonly Value[]) => boolean
  /** It opens a text, and what comes out was never looked at. So only a step `data`, where the area looks at it, can hand it on. */
  opens?: true
  run: (args: readonly Value[], tools: Tools) => Value
}

const patterns = new Map<string, Pattern>()

function patternOf(source: string): Pattern {
  let pattern = patterns.get(source)
  if (!pattern) {
    pattern = new Pattern(source)
    if (patterns.size >= 200) patterns.clear()
    patterns.set(source, pattern)
  }
  return pattern
}

const boolean = (is: boolean): Value => ({ kind: 'boolean', is })

function textOf(value: Value | undefined, tools: Tools): string {
  if (value?.kind !== 'text') return tools.fail('wrong_type', 'A text is expected here.')
  tools.spend(value.text.length >> 4)
  return normal(value.text)
}

function wantTexts(args: readonly CheckedArg[], complain: Complain): void {
  for (const arg of args) {
    if (arg.type && arg.type.kind !== 'text') complain('wrong_type', `A text is expected here, and this is ${sayType(arg.type)}.`, arg)
  }
}

const notEmpty = (arg: CheckedArg | undefined, complain: Complain) => {
  if (arg?.expr.kind === 'literal' && arg.expr.value === '') complain('wrong_arguments', 'Every text holds the empty text, so this is always true.', arg)
}

const partOfText = (name: string, help: string, test: (text: string, part: string) => boolean): ExprFunction => ({
  usage: `${name}(text, part)`,
  help,
  min: 2,
  max: 2,
  check: (args, complain) => {
    wantTexts(args, complain)
    notEmpty(args[1], complain)
    return BOOLEAN
  },
  run: ([text, part], tools) => boolean(test(textOf(text, tools), textOf(part, tools))),
})

/** `min` and `max`: of several values, or of one list. */
const extreme = (name: 'min' | 'max', help: string): ExprFunction => ({
  usage: `${name}(a, b, …) or ${name}(list)`,
  help,
  min: 1,
  max: 100,
  check: (args, complain) => {
    const types = args.map((arg) => arg.type)
    if (types.includes(null)) return DECIMAL
    let common = types[0]!
    if (args.length === 1) {
      if (common.kind !== 'list') {
        complain('wrong_arguments', `${name} needs two values or a list, and this is ${sayType(common)}.`, args[0])
        return DECIMAL
      }
      common = common.of
    }
    if (!isNumber(common) && common.kind !== 'money' && common.kind !== 'date' && common.kind !== 'time') {
      complain('wrong_type', `Only numbers, amounts, dates and times have a smallest and a largest value. This is ${args.length === 1 ? 'a list of something else' : sayType(common)}.`, args[0])
      return DECIMAL
    }
    for (const arg of args.slice(1)) {
      const problem = whyNotComparable(common, arg.type!)
      if (problem) {
        complain(problem.code, problem.message, arg)
        return common
      }
      common = wider(common, arg.type!)
    }
    return common
  },
  run: (args, tools) => {
    let values = args
    const [only] = args
    if (args.length === 1 && only?.kind === 'list') {
      tools.spend(only.items.length * 4)
      values = only.items.map((item) => itemOf(item, only.of, tools))
      if (values.length === 0) return tools.fail('missing', `The list is empty, so it has no ${name === 'min' ? 'smallest' : 'largest'} value. Ask with len(…) > 0 first.`)
    }
    // a number beside an amount is an amount in the same currency: the result has it, and a third value in another one is refused
    const amount = values.find((value) => value.kind === 'money')
    if (amount) values = values.map((value) => (value.kind === 'number' ? { ...amount, number: value.number } : value))
    return values.reduce((best, value) => {
      const ordered = order(value, best)
      if (ordered === null) return tools.fail('wrong_currency', 'Amounts in two currencies cannot be compared.')
      return (name === 'min' ? ordered < 0 : ordered > 0) ? value : best
    })
  },
})

const FUNCTIONS: Readonly<Record<string, ExprFunction>> = {
  contains: {
    usage: 'contains(text, part) or contains(list, value)',
    help: 'True when the text holds the part, or the list holds the value. Capital letters count: write lower(…) around both when they should not.',
    min: 2,
    max: 2,
    check: ([where, what], complain) => {
      if (!where?.type || !what?.type) return BOOLEAN
      if (where.type.kind === 'text') {
        if (what.type.kind !== 'text') complain('wrong_type', `A text can only hold a text, and this is ${sayType(what.type)}.`, what)
        notEmpty(what, complain)
      } else if (where.type.kind === 'list') {
        const problem = whyNotComparable(where.type.of, what.type)
        const never = problem ? null : whyNeverEqual(where.type.of, what.expr)
        if (problem) complain(problem.code, problem.message, what)
        else if (never) complain('never_equal', never, what)
      } else complain('wrong_type', `contains looks into a text or a list, and this is ${sayType(where.type)}.`, where)
      return BOOLEAN
    },
    run: ([where, what], tools) => {
      if (where?.kind !== 'list') return boolean(textOf(where, tools).includes(textOf(what, tools)))
      const { items, of } = where
      tools.spend(items.length)
      if (of.kind === 'text' && what?.kind === 'text') {
        const wanted = normal(what.text)
        for (const item of items) {
          if (item === wanted) return boolean(true)
          if (isMissing(item)) continue
          if (typeof item !== 'string') return itemOf(item, of, tools)
          if (normal(item) === wanted) return boolean(true)
        }
        return boolean(false)
      }
      for (const item of items) {
        // an empty place holds no value, so it is not this one
        if (isMissing(item)) continue
        const same = isSame(itemOf(item, of, tools), what!)
        if (same === null) return tools.fail('wrong_currency', 'Amounts in two currencies cannot be compared.')
        if (same) return boolean(true)
      }
      return boolean(false)
    },
  },
  starts_with: partOfText('starts_with', 'True when the text begins with the part.', (text, part) => text.startsWith(part)),
  ends_with: partOfText('ends_with', 'True when the text ends with the part.', (text, part) => text.endsWith(part)),
  matches: {
    usage: 'matches(text, "pattern")',
    help: 'True when the pattern is found in the text. "^" and "$" stand for its start and its end: "^[A-Z]{2}[0-9]+$" fits the whole text.',
    min: 2,
    max: 2,
    check: ([text, pattern], complain) => {
      if (text) wantTexts([text], complain)
      if (pattern?.expr.kind !== 'literal' || pattern.expr.type !== 'text') {
        complain('bad_pattern', 'The pattern is written in quotes. It cannot come from a value.', pattern)
        return BOOLEAN
      }
      try {
        patternOf(pattern.expr.value as string)
      } catch (error) {
        if (!(error instanceof PatternError)) throw error
        complain('bad_pattern', error.message, pattern)
      }
      return BOOLEAN
    },
    run: ([text, pattern], tools) => {
      const [read, source] = [textOf(text, tools), textOf(pattern, tools)]
      if (read.length > MAX_MATCHED_LENGTH) return tools.fail('too_large', `matches reads texts of at most ${MAX_MATCHED_LENGTH} characters, and this one has ${read.length}.`)
      return boolean(patternOf(source).test(read, tools.spend))
    },
  },
  lower: {
    usage: 'lower(text)',
    help: 'The text in small letters, the same in every language.',
    min: 1,
    max: 1,
    check: (args, complain) => (wantTexts(args, complain), TEXT),
    run: ([text], tools) => ({ kind: 'text', text: normal(textOf(text, tools).toLowerCase()) }),
  },
  trim: {
    usage: 'trim(text)',
    help: 'The text without spaces and line ends at its start and its end.',
    min: 1,
    max: 1,
    check: (args, complain) => (wantTexts(args, complain), TEXT),
    run: ([text], tools) => ({ kind: 'text', text: textOf(text, tools).trim() }),
  },
  len: {
    usage: 'len(text) or len(list)',
    help: 'The number of characters of a text, or of items of a list.',
    min: 1,
    max: 1,
    check: ([arg], complain) => {
      if (arg?.type && arg.type.kind !== 'text' && arg.type.kind !== 'list') complain('wrong_type', `len counts a text or a list, and this is ${sayType(arg.type)}.`, arg)
      return WHOLE
    },
    run: ([value], tools) => {
      if (value?.kind === 'list') return { kind: 'number', number: wholeNumber(value.items.length) }
      let count = 0
      for (const _ of textOf(value, tools)) count++
      return { kind: 'number', number: wholeNumber(count) }
    },
  },
  number: {
    usage: 'number(text)',
    help: 'The whole number that the text holds, for example number("42"). Everything else is an error, never 0.',
    min: 1,
    max: 1,
    check: (args, complain) => (wantNumberText('number', args, complain), WHOLE),
    run: ([value], tools) => {
      const number = numberIn(value, tools)
      return isWhole(number) ? { kind: 'number', number } : tools.fail('wrong_value', 'This number has digits after the point. Write decimal(…) or round(…).')
    },
  },
  decimal: {
    usage: 'decimal(text)',
    help: 'The number that the text holds, exactly: decimal("0.10"). Everything else is an error, never 0.',
    min: 1,
    max: 1,
    check: (args, complain) => (wantNumberText('decimal', args, complain), DECIMAL),
    run: ([value], tools) => ({ kind: 'number', number: numberIn(value, tools) }),
  },
  round: {
    usage: 'round(number) or round(number, digits)',
    help: 'Rounds to a whole number, or to 0 to 6 digits after the point. A half goes away from zero: round(0.125, 2) is 0.13.',
    min: 1,
    max: 2,
    check: ([value, digits], complain) => {
      if (value?.type && !isNumber(value.type) && value.type.kind !== 'money') {
        complain('wrong_type', `Only a number can be rounded, and this is ${sayType(value.type)}.${value.type.kind === 'text' ? ' Write decimal(…) around it.' : ''}`, value)
      }
      if (digits?.type && digits.type.kind !== 'whole') complain('wrong_type', 'The number of digits is a whole number from 0 to 6.', digits)
      else if (digits?.expr.kind === 'literal' && !isDigits(Number(digits.expr.value))) complain('wrong_arguments', 'The number of digits is a whole number from 0 to 6.', digits)
      return value?.type?.kind === 'money' ? value.type : digits ? DECIMAL : WHOLE
    },
    run: ([value, digits], tools) => {
      if (value?.kind !== 'number' && value?.kind !== 'money') return tools.fail('wrong_type', 'Only a number can be rounded.')
      const count = digits?.kind === 'number' && compare(digits.number, wholeNumber(1000)) < 0 ? Number(digits.number.num / digits.number.den) : digits ? -1 : 0
      if (!isDigits(count)) return tools.fail('wrong_value', 'The number of digits is a whole number from 0 to 6.')
      return { ...value, number: round(value.number, count) }
    },
  },
  min: extreme('min', 'The smallest of several numbers, amounts, dates or times, or of a list.'),
  max: extreme('max', 'The largest of several numbers, amounts, dates or times, or of a list.'),
  days_between: {
    usage: 'days_between(start, end)',
    help: 'How many days the end is after the start, by the calendar: below zero when it is before. A time counts as the day it falls on in the time zone of the workflow.',
    min: 2,
    max: 2,
    check: (args, complain) => {
      for (const arg of args) {
        if (arg.type && arg.type.kind !== 'date' && arg.type.kind !== 'time') {
          complain('wrong_type', `A date or a time is expected here, and this is ${sayType(arg.type)}.${arg.type.kind === 'text' ? ' Write a date without quotes: 2027-03-31.' : ''}`, arg)
        }
      }
      return WHOLE
    },
    run: ([start, end], tools) => ({ kind: 'number', number: wholeNumber(tools.dayOf(end!) - tools.dayOf(start!)) }),
  },
  minutes_between: {
    usage: 'minutes_between(start, end)',
    help: 'How many minutes the end is after the start, each of them without its seconds: below zero when it is before. Hours are round(minutes_between(start, end) / 60, 2).',
    min: 2,
    max: 2,
    check: (args, complain) => {
      for (const arg of args) {
        if (!arg.type || (arg.type.kind === 'date' && arg.type.ofTime)) continue
        if (arg.type.kind === 'time' && !args.some(({ type }) => type?.kind === 'date' && type.ofTime)) continue
        // beside a column a time that is written out means another moment in each database
        if (arg.type.kind === 'time') { complain('wrong_type', 'Two columns with a time stand here, and not a time that is written out.', arg); continue }
        complain('wrong_type', arg.type.kind === 'date' ? 'A day has no minutes, and a time is expected here. For days use days_between(start, end).' : `A time is expected here, and this is ${sayType(arg.type)}.`, arg)
      }
      return WHOLE
    },
    run: ([start, end], tools) => {
      if (start?.kind !== 'time' || end?.kind !== 'time') return tools.fail('wrong_type', 'A time is expected here.')
      return { kind: 'number', number: wholeNumber(Number(minuteOf(end.at) - minuteOf(start.at))) }
    },
  },
  today: {
    usage: 'today()',
    help: 'The date on which the run started, in the time zone of the workflow. It stays the same when a run is continued on another day.',
    min: 0,
    max: 0,
    check: () => DATE,
    run: (_, tools) => tools.today(),
  },
  ...LIST_FUNCTIONS,
  ...SHAPE_FUNCTIONS,
  ...SHARE_FUNCTIONS,
  ...DATE_FUNCTIONS,
  ...TEXT_FUNCTIONS,
  one_of: {
    usage: 'one_of(value, a, b, …)',
    help: 'True when the value is one of those that follow: one_of(${input.country}, "DE", "AT").',
    min: 2,
    max: 200,
    check: ([value, ...options], complain) => {
      if (!value?.type) return BOOLEAN
      if (options.length === 1 && options[0]?.type?.kind === 'list') {
        complain('wrong_arguments', 'To look into a list, write contains(list, value).', options[0])
        return BOOLEAN
      }
      for (const option of options) {
        if (!option.type) continue
        const problem = whyNotComparable(value.type, option.type)
        const never = problem ? null : whyNeverEqual(value.type, option.expr)
        if (problem) complain(problem.code, problem.message, option)
        else if (never) complain('never_equal', never, option)
      }
      return BOOLEAN
    },
    run: ([value, ...options], tools) => {
      tools.spend(options.length)
      // every value is looked at, so that two currencies are an error in every order
      const same = options.map((option) => isSame(value!, option))
      return same.includes(null) ? tools.fail('wrong_currency', 'Amounts in two currencies cannot be compared.') : boolean(same.includes(true))
    },
  },
  is_missing: {
    usage: 'is_missing(${input.field})',
    help: 'True when there is no value: the field is not there or is null, or its step was skipped. An empty text is a value.',
    min: 1,
    max: 1,
    check: ([arg], complain) => {
      if (arg && arg.expr.kind !== 'reference') complain('wrong_arguments', 'is_missing asks about one reference, for example is_missing(${input.note}).', arg)
      return BOOLEAN
    },
    // evaluate.ts answers it, because its argument has no value to give
    run: (_, tools) => tools.fail('wrong_arguments', 'is_missing asks about one reference.'),
  },
}

const isDigits = (count: number) => Number.isInteger(count) && count >= 0 && count <= 6

function wantNumberText(name: string, [arg]: readonly CheckedArg[], complain: Complain): void {
  if (!arg?.type || arg.type.kind === 'text' || isNumber(arg.type)) {
    if (arg?.expr.kind === 'literal' && arg.expr.type === 'text' && !parseExact(arg.expr.value)) {
      complain('wrong_arguments', `"${startOf(arg.expr.value, 60)}" is not written like 5000.00.`, arg)
    }
    return
  }
  // the way to say: whatever the currency is, take the number
  if (name === 'decimal' && arg.type.kind === 'money') return
  complain('wrong_type', `${name} reads a text, and this is ${sayType(arg.type)}.`, arg)
}

function numberIn(value: Value | undefined, tools: Tools) {
  if (value?.kind === 'number' || value?.kind === 'money') return value.number
  const number = parseExact(textOf(value, tools))
  return number ?? tools.fail('wrong_value', 'The text is not a number that is written like 5000.00.')
}

/** The function with this name, or null. Names of JavaScript such as `constructor` are not in the list. */
export const functionOf = (name: string): ExprFunction | null => (Object.hasOwn(FUNCTIONS, name) ? FUNCTIONS[name]! : null)

export const FUNCTION_NAMES: readonly string[] = Object.keys(FUNCTIONS)

type Call = Extract<Expr, { kind: 'call' }>
/** Every call in an expression, the outer one before those in its brackets. */
function* callsIn(expr: Expr): Generator<Call, void> {
  switch (expr.kind) {
    case 'literal':
    case 'reference': return
    case 'not':
    case 'minus': return yield* callsIn(expr.of)
    case 'logic':
    case 'compare':
    case 'math':
      yield* callsIn(expr.left)
      return yield* callsIn(expr.right)
    case 'call':
      yield expr
      for (const arg of expr.args) yield* callsIn(arg)
  }
}

/** What comes out of an opened text was never looked at, so only a step `data` hands it on. A condition gives yes or no, and shows nothing. */
export function whyNotOpened(expr: Expr): ExprProblem | null {
  for (const { name, from, to } of callsIn(expr)) {
    if (functionOf(name)?.opens) return { code: 'wrong_arguments', from, to, message: `${name}(…) opens a text, and nobody has looked at what is in it. Open it in a step of the kind "data", where the area checks it, and use its result here.` }
  }
  return null
}

/** Everything that an expression takes from elsewhere. */
export function* referencesOf(expr: Expr): Generator<Reference, void> {
  switch (expr.kind) {
    case 'literal': return
    case 'reference': return yield expr.reference
    case 'not':
    case 'minus': return yield* referencesOf(expr.of)
    case 'call':
      for (const arg of expr.args) yield* referencesOf(arg)
      return
    default:
      yield* referencesOf(expr.left)
      yield* referencesOf(expr.right)
  }
}

/** Whether something comes out of an expression that nobody has looked at. */
export const opensText = (expr: Expr): boolean => whyNotOpened(expr) !== null

/** The hash keys of the area that an expression uses: whoever calculates it has to have them before. */
export function hashKeysIn(expr: Expr): string[] {
  const names = new Set<string>()
  for (const { name, args: [, key] } of callsIn(expr)) if (name === 'hash' && key?.kind === 'literal' && key.type === 'text') names.add(key.value)
  return [...names]
}
