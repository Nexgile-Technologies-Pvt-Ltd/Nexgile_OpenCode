/**
 * Out of a condition of a statement the one that goes to the system. What goes there can find more than the statement means, and never less: the engine looks at each
 * row once more with the whole statement. `isWhole` says that nothing is left for it to look at.
 */
import { timeForColumn } from '../values.ts'
import type { AppField, Comparison, Test } from './app.ts'
import { beginOf, type Clock, type Constant, constantOf, plus, timeIn, type Unit, unitOf } from './constants.ts'
import { argumentsOf, functionName, isPart, type Json, only, type Part, withoutBrackets } from './tree.ts'

export interface Found {
  test: Test | null
  isWhole: boolean
}
const NOTHING: Found = { test: null, isWhole: false }
const whole = (test: Test | null): Found => (test === null ? NOTHING : { test, isWhole: true })
const not = (test: Test): Test | null => ('is' in test && test.is in NOT ? ({ ...test, is: NOT[test.is as Comparison] } as Test) : null)
const NOT: Readonly<Record<Comparison, Comparison>> = { '=': '<>', '<>': '=', '<': '>=', '<=': '>', '>': '<=', '>=': '<' }
const SIGNS: Readonly<Record<string, Comparison>> = { Eq: '=', NotEq: '<>', Lt: '<', LtEq: '<=', Gt: '>', GtEq: '>=' }
const TURNED: Readonly<Record<Comparison, Comparison>> = { '=': '=', '<>': '<>', '<': '>', '<=': '>=', '>': '<', '>=': '<=' }

export interface Looking extends Clock {
  /** The field of this table that a name of the statement stands for, or null. */
  fieldOf(expr: Json): AppField | null
  /** For the system "Berlin" and "BERLIN" are one text, so a comparison of capitals says nothing more. */
  ignoresCase: boolean
}

/** Each condition of `a and b and c`. */
export function eachOf(expr: Json): Json[] {
  const one = withoutBrackets(expr)
  const [kind, inside] = only(one)
  return kind === 'BinaryOp' && (inside as Part).op === 'And' ? [...eachOf((inside as Part).left!), ...eachOf((inside as Part).right!)] : [one]
}

export function conditionIn(expr: Json, at: Looking): Found {
  const one = withoutBrackets(expr)
  const [kind, inside] = only(one)
  const own = at.fieldOf(one)
  if (own) return own.type === 'yes_no' ? whole({ field: own, is: '=', value: 'true' }) : NOTHING
  if (!isPart(inside)) return NOTHING
  switch (kind) {
    case 'BinaryOp': {
      const { left, op, right } = inside as { left: Json; op: Json; right: Json }
      if (op === 'And') {
        const all = eachOf(one).map((part) => conditionIn(part, at))
        const tests = all.flatMap(({ test }) => (test === null ? [] : [test]))
        return { test: tests.length === 0 ? null : tests.length === 1 ? tests[0]! : { all: tests }, isWhole: all.every(({ isWhole }) => isWhole) }
      }
      if (op === 'Or') {
        const [a, b] = [conditionIn(left, at), conditionIn(right, at)]
        if (a.test === null || b.test === null) return NOTHING
        const any = [a.test, b.test].flatMap((test) => ('any' in test ? test.any : [test]))
        return { test: { any }, isWhole: a.isWhole && b.isWhole }
      }
      const sign = typeof op === 'string' ? SIGNS[op] : undefined
      if (!sign) return NOTHING
      return compared(left, sign, right, at) ?? compared(right, TURNED[sign], left, at) ?? NOTHING
    }
    case 'UnaryOp': {
      if (inside.op !== 'Not') return NOTHING
      // "is true" and "is false" say no of an empty field, so their opposite says yes
      const [what, flag] = only(withoutBrackets(inside.expr!))
      if (what === 'IsTrue' || what === 'IsFalse') return isNot(flag, what === 'IsTrue', at)
      const { test, isWhole } = conditionIn(inside.expr!, at)
      // what finds more than it means would find less when it is turned around
      return test === null || !isWhole ? NOTHING : whole(turned(test))
    }
    case 'IsNull': case 'IsNotNull': {
      const field = at.fieldOf(withoutBrackets(inside))
      return field ? whole({ field, is: kind === 'IsNull' ? 'empty' : 'not_empty' }) : NOTHING
    }
    case 'IsTrue': case 'IsFalse': {
      const field = at.fieldOf(withoutBrackets(inside))
      return field?.type === 'yes_no' ? whole({ field, is: '=', value: String(kind === 'IsTrue') }) : NOTHING
    }
    case 'IsNotTrue': case 'IsNotFalse': return isNot(inside, kind === 'IsNotTrue', at)
    case 'Between': {
      const { expr: what, low, high, negated } = inside as { expr: Json; low: Json; high: Json; negated: Json }
      if (negated === true) return NOTHING
      const [from, to] = [compared(what, '>=', low, at), compared(what, '<=', high, at)]
      const tests = [from, to].flatMap((found) => (found?.test ? [found.test] : []))
      return tests.length === 0 ? NOTHING : { test: tests.length === 1 ? tests[0]! : { all: tests }, isWhole: from?.isWhole === true && to?.isWhole === true }
    }
    // "= any([1, 2])" and "<> all([1, 2])" are how a list among the values of a question is written
    case 'AnyOp': case 'AllOp': {
      const list = only(inside.right)
      const items = list[0] === 'Array' && isPart(list[1]) ? (list[1].elem ?? null) : null
      const isNot = kind === 'AllOp'
      return Array.isArray(items) && inside.compare_op === (isNot ? 'NotEq' : 'Eq') ? conditionIn({ In: { expr: inside.left!, target: { List: items }, negated: isNot } }, at) : NOTHING
    }
    case 'In': {
      const { expr: what, target, negated } = inside as { expr: Json; target: Json; negated: Json }
      const list = isPart(target) && Array.isArray(target.List) ? target.List : null
      const side = list && sideOf(what, at)
      if (!list || !side || side.unit) return NOTHING
      const values = list.map((item) => { const value = constantOf(item, at); return value && fitting(side.field, value, at) })
      if (!values.every((value) => value !== null) || values.length === 0 || values.some((value) => isTooFine(side.field, value!)) || (side.isText && !values.every((value) => side.isText!(value)))) return NOTHING
      const different = [...new Set(values)]
      if (negated === true) return whole({ all: different.map((value): Test => ({ field: side.field, is: '<>', value })) })
      return whole(different.length === 1 ? { field: side.field, is: '=', value: different[0]! } : { field: side.field, is: 'in', values: different })
    }
    case 'Like': case 'ILike': return like(inside, kind === 'ILike', at)
    default: return NOTHING
  }
}

/** A flag that has the other value or none. */
function isNot(expr: Json, value: boolean, at: Looking): Found {
  const field = at.fieldOf(withoutBrackets(expr))
  return field?.type === 'yes_no' ? whole({ any: [{ field, is: '=', value: String(!value) }, { field, is: 'empty' }] }) : NOTHING
}

/** The other way around, or null when nobody can say it in one condition. Where the field is empty, neither holds. */
function turned(test: Test): Test | null {
  if ('all' in test || 'any' in test) return null
  if (test.is === 'empty' || test.is === 'not_empty') return { field: test.field, is: test.is === 'empty' ? 'not_empty' : 'empty' }
  if (test.is === 'in') return { all: test.values.map((value): Test => ({ field: test.field, is: '<>', value })) }
  return not(test)
}

/** One side of a comparison: a field, or what a field says of a day. */
interface Side {
  field: AppField
  /** The beginning of a month, a year: everything within it is the same. */
  unit?: Unit
  /** How a text or a number on the other side is such a beginning. */
  begins?: (value: Constant) => string | null
  /** The statement made small or large letters of it. Only such a text on the other side can be found. */
  isText?: (value: string) => boolean
}

const PATTERNS: ReadonlyArray<readonly [format: string, form: RegExp, unit: Unit, rest: string]> = [
  ['%Y-%m-%d', /^\d{4}-\d\d-\d\d$/, 'day', ''], ['%Y-%m', /^\d{4}-\d\d$/, 'month', '-01'], ['%Y', /^\d{4}$/, 'year', '-01-01'],
]

function sideOf(expr: Json, at: Looking): Side | null {
  const one = withoutBrackets(expr)
  const field = at.fieldOf(one)
  if (field) return { field }
  const [kind, inside] = only(one)
  if (!isPart(inside)) return null
  const isTime = (found: AppField | null): found is AppField => found?.type === 'day' || found?.type === 'moment' || found?.type === 'local'
  const yearOf = (found: AppField): Side => ({ field: found, unit: 'year', begins: (value) => (value.is === 'number' && /^\d{4}$/.test(value.value) ? `${value.value}-01-01` : null) })
  if (kind === 'Cast') {
    const found = at.fieldOf(withoutBrackets(inside.expr!))
    return isTime(found) && timeIn(inside.data_type) === 'day' && (inside.kind === 'Cast' || inside.kind === 'DoubleColon') ? { field: found, unit: 'day' } : null
  }
  if (kind === 'Extract') {
    const found = at.fieldOf(withoutBrackets(inside.expr!))
    return isTime(found) && inside.field === 'Year' ? yearOf(found) : null
  }
  if (kind !== 'Function') return null
  const [name, args] = [functionName(inside), argumentsOf(inside)]
  const [first, second] = args ?? []
  if (name === 'year' && args?.length === 1) { const found = at.fieldOf(withoutBrackets(first!)); return isTime(found) ? yearOf(found) : null }
  if (name === 'date_trunc' && args?.length === 2) {
    const [word, found] = [constantOf(first!, at), at.fieldOf(withoutBrackets(second!))]
    const unit = word?.is === 'text' ? unitOf(word.value) : null
    return unit && isTime(found) ? { field: found, unit } : null
  }
  if (name === 'strftime' && args?.length === 2) {
    const [found, word] = [at.fieldOf(withoutBrackets(first!)), constantOf(second!, at)]
    const pattern = PATTERNS.find(([format]) => word?.is === 'text' && word.value === format)
    return pattern && isTime(found) ? { field: found, unit: pattern[2], begins: (value) => (value.is === 'text' && pattern[1].test(value.value) ? `${value.value}${pattern[3]}` : null) } : null
  }
  if ((name === 'lower' || name === 'upper') && args?.length === 1 && at.ignoresCase) {
    const found = at.fieldOf(withoutBrackets(first!))
    // "upper(name) = 'berlin'" is never true
    return found?.type === 'text' ? { field: found, isText: (value) => value === (name === 'lower' ? value.toLowerCase() : value.toUpperCase()) } : null
  }
  return null
}

function compared(left: Json, sign: Comparison, right: Json, at: Looking): Found | null {
  const side = sideOf(left, at)
  const value = side && constantOf(right, at)
  if (!side || !value) return null
  const { field, unit, begins, isText } = side
  if (unit) return within(field, unit, sign, begins ? begins(value) : dayIn(value, unit, at.zone), at.zone)
  const text = fitting(field, value, at)
  if (text !== null && isTooFine(field, text)) return betweenSteps(field, sign, text)
  if (text === null && field.type === 'day') return aroundNoon(field, sign, value, at.zone)
  if (text === null || (isText && (!isText(text) || (sign !== '=' && sign !== '<>')))) return null
  return whole({ field, is: sign, value: text })
}

const behindPoint = (text: string): number => text.split('.')[1]?.length ?? 0
/** No value of the field has as many digits behind the point as this one. */
const isTooFine = ({ type, digits }: AppField, text: string): boolean => (type === 'whole' || (type === 'decimal' && digits !== undefined)) && behindPoint(text) > (type === 'whole' ? 0 : digits![1])

/** A number between two that the field can have: some systems take such a question for a mistake, and others round it. */
function betweenSteps(field: AppField, sign: Comparison, text: string): Found | null {
  if (sign === '=') return null
  if (sign === '<>') return whole({ field, is: 'not_empty' })
  const behind = field.type === 'whole' ? 0 : field.digits![1]
  const [before, after] = text.replace('-', '').split('.') as [string, string]
  // what is cut off makes a number below zero larger
  const cut = BigInt(before + after.slice(0, behind))
  const below = text.startsWith('-') ? -cut - 1n : cut
  const written = (steps: bigint): string => {
    const digits = String(steps < 0n ? -steps : steps).padStart(behind + 1, '0')
    return `${steps < 0n ? '-' : ''}${digits.slice(0, digits.length - behind)}${behind > 0 ? `.${digits.slice(-behind)}`.replace(/\.?0+$/, '') : ''}`
  }
  return whole(sign.startsWith('<') ? { field, is: '<=', value: written(below) } : { field, is: '>=', value: written(below + 1n) })
}

/** A day and a time in the middle of another one: the day after it is the first that is later. */
function aroundNoon(field: AppField, sign: Comparison, value: Constant, zone: string): Found | null {
  if (value.is !== 'clock' && value.is !== 'moment') return null
  const day = (value.is === 'clock' ? value.value : timeForColumn(value.value, 'local_moment', zone)!).slice(0, 10)
  return sign === '=' || sign === '<>' ? null : whole({ field, is: sign.startsWith('<') ? '<=' : '>', value: day })
}

/** The day on the other side of "date_trunc", as long as it is one on which such a part begins. */
function dayIn(value: Constant, unit: Unit, zone: string): string | null {
  if (value.is === 'flag' || value.is === 'number') return null
  const local = value.is === 'moment' ? timeForColumn(value.value, 'local_moment', zone)! : value.value.trim().replace(' ', 'T')
  const day = /^(\d{4}-\d\d-\d\d)(?:T00:00(?::00(?:\.0+)?)?)?$/.exec(local)?.[1]
  return day !== undefined && timeForColumn(day, 'date', zone) !== null && beginOf(day, unit) === day ? day : null
}

/** "The month of it is December" as a time from and a time to. */
function within(field: AppField, unit: Unit, sign: Comparison, begin: string | null, zone: string): Found | null {
  if (begin === null) return null
  const edge = (day: string): string => (field.type === 'day' ? day : field.type === 'local' ? `${day}T00:00:00` : timeForColumn(day, 'moment', zone)!)
  const [from, to] = [edge(begin), edge(plus(begin, 1, unit))]
  const one = (is: Comparison, value: string): Test => ({ field, is, value })
  switch (sign) {
    case '=': return whole({ all: [one('>=', from), one('<', to)] })
    case '<>': return whole({ any: [one('<', from), one('>=', to)] })
    case '<': return whole(one('<', from))
    case '<=': return whole(one('<', to))
    case '>': return whole(one('>=', to))
    case '>=': return whole(one('>=', from))
  }
}

/** The value in the form of the field, as DuckDB would read it too, or null when it is not sure what the two come to. */
export function fitting(field: Pick<AppField, 'type'>, value: Constant, { zone }: Pick<Clock, 'zone'>): string | null {
  switch (field.type) {
    case 'text': return value.is === 'text' ? value.value : null
    case 'whole': case 'decimal': case 'double': {
      const text = value.is === 'number' || value.is === 'text' ? value.value.trim() : ''
      return /^-?\d{1,30}(?:\.\d{1,20})?$/.test(text) ? text.replace(/\.0+$|(\.\d*?[1-9])0+$/, '$1') : null
    }
    case 'yes_no': return value.is === 'flag' ? String(value.value) : value.is === 'text' && /^(?:true|false)$/i.test(value.value) ? value.value.toLowerCase() : null
    case 'day': {
      if (value.is === 'flag' || value.is === 'number') return null
      // a day is compared with a time at its midnight
      return dayIn(value, 'day', zone)
    }
    case 'moment': {
      if (value.is === 'flag' || value.is === 'number') return null
      const text = value.value.trim().replace(' ', 'T')
      return timeForColumn(/T\d\d:\d\d$/.test(text) ? `${text}:00` : text, 'moment', zone)
    }
    case 'local': {
      if (value.is === 'flag' || value.is === 'number') return null
      const text = value.value.trim().replace(' ', 'T')
      const whole = /T\d\d:\d\d$/.test(text) ? `${text}:00` : /T/.test(text) ? text : `${text}T00:00:00`
      const local = timeForColumn(whole, 'local_moment', zone)
      // a clock shows some hours twice, and nobody knows which one is meant
      return local !== null && (value.is !== 'moment' || Date.parse(timeForColumn(local, 'moment', zone) ?? '') === Date.parse(value.value)) ? local : null
    }
    case 'clock': return null
  }
}

/** `like 'A%'`, `like '%tower%'`. Another pattern is left to the engine. */
function like(inside: Part, isForAnyCase: boolean, at: Looking): Found {
  const { expr, pattern, negated, any, escape_char: escape } = inside
  const side = sideOf(expr!, at)
  const value = constantOf(pattern!, at)
  if (!side || side.unit || side.field.type !== 'text' || value?.is !== 'text' || any === true || (escape ?? null) !== null) return NOTHING
  if ((isForAnyCase && !at.ignoresCase) || (side.isText && !side.isText(value.value))) return NOTHING
  const [, before, text, behind] = /^(%*)([^%_]*)(%*)$/.exec(value.value) ?? []
  if (text === undefined || text === '') return NOTHING
  const { field } = side
  if (!before && !behind) return whole({ field, is: negated === true ? '<>' : '=', value: text })
  return negated === true ? NOTHING : whole({ field, is: before && behind ? 'has' : before ? 'ends' : 'begins', value: text })
}
