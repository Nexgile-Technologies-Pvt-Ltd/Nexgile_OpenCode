/**
 * The functions of an expression, each with its check and its work. Nothing else can be called: a name is looked up in this list and
 * nowhere else.
 */
import { written } from '../signs/index.ts'
import { compare, isWhole, parseExact, round, wholeNumber } from './number.ts'
import { MAX_MATCHED_LENGTH, Pattern, PatternError } from './pattern.ts'
import { DATE, DECIMAL, BOOLEAN, TEXT, WHOLE, isNumber, sayType } from './types.ts'
import type { ExprType } from './types.ts'
import type { ExprCode } from './problem.ts'
import { isMissing, isSame, normal, order, readValue } from './values.ts'
import type { Value } from './values.ts'
import type { Expr } from './tree.ts'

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
}

export interface ExprFunction {
  /** How it is written, for messages, the documentation and the editor. */
  usage: string
  /** One sentence for the person who writes a rule. */
  help: string
  min: number
  max: number
  check: (args: readonly CheckedArg[], complain: Complain) => ExprType
  run: (args: readonly Value[], tools: Tools) => Value
}

/** Why two types can never be compared, or null when they can. The sentence says what to write instead. */
export function whyNotComparable(a: ExprType, b: ExprType): { code: ExprCode; message: string } | null {
  const wrong = (message: string) => ({ code: 'wrong_type' as const, message })
  for (const type of [a, b]) {
    if (type.kind === 'unknown') return wrong('No schema says what this value is, so it cannot be compared. Describe it in the schema.')
    if (type.kind === 'object') return wrong('Two objects cannot be compared. Compare their fields.')
    if (type.kind === 'list') return wrong('A list cannot be compared. Ask with contains(list, value) whether it holds a value.')
  }
  if (a.kind === 'money' && b.kind === 'money') {
    return a.currency !== null && b.currency !== null && a.currency !== b.currency
      ? { code: 'wrong_currency', message: `An amount in ${a.currency} and one in ${b.currency} cannot be compared or added.` }
      : null
  }
  for (const [money, other] of [[a, b], [b, a]] as const) {
    if (money.kind !== 'money' || !isNumber(other)) continue
    return money.currency !== null
      ? null
      : { code: 'wrong_currency', message: `The currency of this amount is only known in the run. Compare ${money.currencyField ? `the field "${money.currencyField}"` : 'its currency'} with a text first, and write decimal(…) around the amount.` }
  }
  if (a.kind === b.kind || (isNumber(a) && isNumber(b))) return null
  for (const [text, other] of [[a, b], [b, a]] as const) {
    if (text.kind !== 'text') continue
    if (isNumber(other)) return wrong('A text and a number cannot be compared. Write decimal(…) around the text, and numbers without quotes.')
    if (other.kind === 'date') return wrong('A text and a date cannot be compared. Write a date without quotes: 2027-03-31.')
    if (other.kind === 'time') return wrong('A text and a time cannot be compared. Write a time without quotes: 2027-03-31T09:30:00Z.')
    if (other.kind === 'boolean') return wrong('A text and true or false cannot be compared. Write true and false without quotes.')
    if (other.kind === 'money') return wrong('A text and an amount cannot be compared. Write numbers without quotes.')
  }
  if ((a.kind === 'date' && b.kind === 'time') || (a.kind === 'time' && b.kind === 'date')) {
    return wrong('A date and a time cannot be compared, because the day depends on the place. Use days_between(…), which knows the time zone of the workflow.')
  }
  return wrong(`${capital(sayType(a))} and ${sayType(b)} cannot be compared.`)
}

/** A text in quotes that the other side can never be, because its schema names the possible texts. */
export function whyNeverEqual(type: ExprType, other: Expr): string | null {
  if (type.kind !== 'text' || !type.oneOf || other.kind !== 'literal' || other.type !== 'text') return null
  const text = other.value as string
  if (type.oneOf.some((one) => normal(one) === text)) return null
  const few = type.oneOf.slice(0, 8).map((one) => `"${written(one)}"`).join(', ')
  return `This value is never "${written(text)}". It is one of ${few}${type.oneOf.length > 8 ? ` and ${type.oneOf.length - 8} more` : ''}.`
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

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

function itemOf(item: unknown, type: ExprType, tools: Tools): Value {
  const read = readValue(item, type)
  return read.ok ? read.value : tools.fail(item === null || item === undefined ? 'missing' : 'wrong_value', `An item of the list ${read.message}.`)
}

/** The type of a result that can be the one or the other. */
export function wider(a: ExprType, b: ExprType): ExprType {
  if (a.kind === 'money' || b.kind === 'money') {
    const [currencyA, currencyB] = [a, b].map((type) => (type.kind === 'money' ? type.currency : null))
    return { kind: 'money', currency: currencyA ?? currencyB ?? null }
  }
  return a.kind === 'whole' && b.kind === 'whole' ? WHOLE : isNumber(a) ? DECIMAL : a
}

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
  today: {
    usage: 'today()',
    help: 'The date on which the run started, in the time zone of the workflow. It stays the same when a run is continued on another day.',
    min: 0,
    max: 0,
    check: () => DATE,
    run: (_, tools) => tools.today(),
  },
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
      complain('wrong_arguments', `"${arg.expr.value.slice(0, 60)}" is not written like 5000.00.`, arg)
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
