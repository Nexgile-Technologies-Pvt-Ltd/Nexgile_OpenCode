/**
 * What a package says, in words for somebody who does not write packages: conditions, durations, limits, approvals. The picture, the side
 * page and the comparison of two versions use the same words.
 */
import { isCheckedNumber } from '@nexgile/agent-spec/checked-numbers'
import type { TFunction } from 'i18next'
import { functionOf, parseExpression, type Expr, type Reference } from '@nexgile/agent-spec/expr'
import { limitsOf, type Action, type AsBefore, type ChangedSince, type AskMail, type Enough, type InParts, type Limit, type MailLanguage, type Outside, type SumLimit } from '@nexgile/agent-spec/schema'
import { isReshape, reshapeWords } from './reshape/words'
import { activeLanguage, formatDate, formatDateTime, formatLanguageName, formatList, numberFormat } from '../format'

/**
 * The titles of the steps that an expression can name, by id. In the file of an action there are none, and `input` is what the action gets.
 * An expression over the rows of a table (`columns`) names its columns instead, which have titles too.
 */
export type StepTitles = ReadonlyMap<string, string> | 'action' | ColumnTitles
export interface ColumnTitles {
  /** By the name that stands in the expression. Of a number over several tables that is also `order_line.pieces`, and the name of another number. */
  columns: ReadonlyMap<string, string>
  /** The name of a table can stand in front of a column. */
  isOfTables?: boolean
  /** The columns that hold a day or a time. One day is before another one, and not less. */
  days?: ReadonlySet<string>
  /** What the values of a column mean, by the column and the value: “cancelled” for X. */
  means?: ReadonlyMap<string, ReadonlyMap<string, string>>
  /** What is counted where it is not rows: the thing of which each one counts once. */
  counted?: string
}
const NONE: StepTitles = new Map()
/** The columns by the names that they have in the file. */
export const COLUMNS: StepTitles = { columns: new Map() }
const columnsOf = (titles: StepTitles): ReadonlyMap<string, string> | null => (typeof titles === 'object' && 'columns' in titles ? titles.columns : null)
const ofColumns = (titles: StepTitles): ColumnTitles | null => (typeof titles === 'object' && 'columns' in titles ? titles : null)
const parsed = (source: string, titles: StepTitles) => parseExpression(source, { inRows: columnsOf(titles) !== null, ofTables: ofColumns(titles)?.isOfTables === true })
export const titleOfStep = (titles: StepTitles, step: string): string | undefined => (titles === 'action' || 'columns' in titles ? undefined : titles.get(step))

const COMPARE = {
  '==': 'studio.words.compare.is', '!=': 'studio.words.compare.isNot', '<': 'studio.words.compare.less', '<=': 'studio.words.compare.atMost',
  '>': 'studio.words.compare.more', '>=': 'studio.words.compare.atLeast',
} as const
const COMPARE_DAYS: Readonly<Record<string, string>> = { '<': 'studio.words.compare.before', '<=': 'studio.words.compare.onOrBefore', '>': 'studio.words.compare.after', '>=': 'studio.words.compare.onOrAfter' }
/** A day or a time, where somebody said which columns hold one. */
function isDay(expr: Expr, titles: StepTitles): boolean {
  const { days } = ofColumns(titles) ?? {}
  if (days === undefined) return false
  if (expr.kind === 'reference') return expr.reference.root === 'row' && days.has(expr.reference.path.join('.'))
  return expr.kind === 'literal' ? expr.type === 'date' || expr.type === 'time' : expr.kind === 'call' && expr.name === 'today'
}
/** A value of a column with what it means: “cancelled” (X). Null where nobody said it. */
function meantWords(t: TFunction, expr: Expr, column: Expr, titles: StepTitles): string | null {
  if (expr.kind !== 'literal' || expr.type !== 'text' || column.kind !== 'reference' || column.reference.root !== 'row') return null
  const word = ofColumns(titles)?.means?.get(column.reference.path.join('.'))?.get(expr.value)
  return word === undefined ? null : t('studio.words.meant', { word, value: expr.value })
}
/** Functions that only change how a value is written: the words leave them out. */
const SILENT = new Set(['number', 'decimal', 'lower', 'trim'])
/** Of a sum in such a function the words are the sum, so what stands around it has to know that it is one. */
const withoutSilent = (expr: Expr): Expr => (expr.kind === 'call' && SILENT.has(expr.name) && expr.args[0] ? withoutSilent(expr.args[0]) : expr)
const isSum = (expr: Expr): boolean => expr.kind === 'math' && (expr.op === '+' || expr.op === '-')
/** A condition of its own, such as "a is b". Beside another "is" it needs brackets. */
const isCondition = (expr: Expr): boolean => ['logic', 'not', 'compare'].includes(expr.kind) || (expr.kind === 'call' && ['contains', 'starts_with', 'ends_with', 'is_missing', 'one_of', 'is_right_number'].includes(expr.name))
const CALLS: Readonly<Record<string, string>> = {
  contains: 'studio.words.call.contains', starts_with: 'studio.words.call.startsWith', ends_with: 'studio.words.call.endsWith',
  len: 'studio.words.call.length', days_between: 'studio.words.call.daysBetween', minutes_between: 'studio.words.call.minutesBetween', is_missing: 'studio.words.call.isMissing', today: 'studio.words.call.today',
}

/** Functions that make a list. In another call their words stand in brackets: the first 2 of (…) is not (the first 2 of …) in order. */
const LISTS = new Set(['where', 'sort', 'first', 'unique', 'pick'])
const OF_LISTS = new Set([...LISTS, 'sum', 'join'])
const isReshapeCall = (expr: Expr): boolean => expr.kind === 'call' && isReshape(expr.name)
/** A call whose words are a sentence of their own, so that inside of another one they stand in brackets. */
const isLong = (expr: Expr): boolean => (expr.kind === 'call' && LISTS.has(expr.name)) || isReshapeCall(expr)
/** Functions that go through the rows of a table. Each can have a condition behind its value, and `count` has only that. */
const OF_ROWS: Readonly<Record<string, string>> = {
  sum: 'studio.words.rows.sum', average: 'studio.words.rows.average', median: 'studio.words.rows.median', percentile: 'studio.words.rows.percentile', min: 'studio.words.rows.min', max: 'studio.words.rows.max', count: 'studio.words.rows.count', count_different: 'studio.words.rows.different',
}

/** "The largest of a and b": what stands beside it would be read as a part of it. Over rows it is another one, with one column. */
const isExtreme = (expr: Expr, titles: StepTitles): boolean => expr.kind === 'call' && (expr.name === 'max' || expr.name === 'min') && columnsOf(titles) === null

const OF_RUN: Readonly<Record<Extract<Reference, { root: 'run' }>['field'], string>> = {
  id: 'studio.words.from.run', caseId: 'studio.words.from.case', startedAt: 'studio.words.from.start',
  'person.email': 'studio.words.from.runPersonEmail', 'person.name': 'studio.words.from.runPersonName', 'person.id': 'studio.words.from.runPersonId',
}

const NUMBER = /^-?\d+(\.\d+)?$/
/** More digits than `Intl` keeps. */
const MOST_DIGITS = 20

/** `5000.00` as "5,000.00", with all its digits. A text that is no number stays as it is. */
export function numberWords(value: string | number): string {
  const text = String(value)
  const digits = text.split('.')[1]?.length ?? 0
  if (!NUMBER.test(text) || digits > MOST_DIGITS) return text
  // The digits are given as text, so that a large number is not rounded
  return numberFormat(activeLanguage(), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(text as `${number}`)
}

/** `2027-01-31` as "Jan 31, 2027": the same day everywhere. */
export function dayWords(value: string): string {
  const at = new Date(`${value}T00:00:00Z`)
  // a browser reads 30 February as 2 March: a day that is in no calendar stays as somebody wrote it
  return Number.isNaN(at.getTime()) || !at.toISOString().startsWith(value) ? value : formatDate(at, { timeZone: 'UTC' }) || value
}

function referenceWords(t: TFunction, reference: Reference, titles: StepTitles): string {
  const field = 'path' in reference ? reference.path.join('.') : ''
  switch (reference.root) {
    case 'input':
      if (titles === 'action') return field ? t('studio.words.text', { text: field }) : t('studio.words.from.wholeAction')
      return field ? t('studio.words.from.input', { field }) : t('studio.words.from.wholeInput')
    case 'steps': {
      const step = (titles instanceof Map && titles.get(reference.step)) || reference.step
      return field ? t('studio.words.from.step', { field, step }) : t('studio.words.from.wholeStep', { step })
    }
    case 'kept': return field ? t('studio.words.from.keptField', { field, name: reference.name }) : t('studio.words.from.kept', { name: reference.name })
    case 'item': return field ? t('studio.words.from.item', { field }) : t('studio.words.from.wholeItem')
    case 'output': return field ? t('studio.words.from.output', { field }) : t('studio.words.from.wholeOutput')
    case 'index': return t('studio.words.from.index')
    case 'deadline': return reference.field === 'day' ? t('studio.words.from.deadlineDay') : t('studio.words.from.deadlineTime')
    case 'row': return columnsOf(titles)?.get(field) ?? field
    case 'person': return t(reference.field === 'email' ? 'studio.words.from.personEmail' : 'studio.words.from.personId')
    case 'run': return t(OF_RUN[reference.field])
  }
}

/** The functions that go through a list. The field of an item stands in quotes, as the second value or not at all. */
function listWords(t: TFunction, { name, args }: Extract<Expr, { kind: 'call' }>, titles: StepTitles): string | null {
  const { min, max } = functionOf(name)!
  if (args.length < min || args.length > max) return null
  const quoted = (at: number) => { const arg = args[at]; return arg?.kind === 'literal' && arg.type === 'text' ? arg.value : null }
  const inner = args[0] && valueWords(t, args[0], titles)
  const list = inner && isLong(args[0]!) ? `(${inner})` : inner
  if (!list) return null
  const field = (at = 1) => t('studio.words.text', { text: quoted(at) ?? '' })
  switch (name) {
    case 'where': {
      if (args.length === 2) return t('studio.words.list.having', { list, field: field() })
      const isOfFields = args.length === 4
      const sign = COMPARE[quoted(isOfFields ? 2 : 1) as keyof typeof COMPARE] as string | undefined
      const right = valueWords(t, args.at(-1)!, titles)
      return sign && right ? t('studio.words.list.where', { list, condition: t(sign, { left: isOfFields ? field() : t('studio.words.from.wholeItem'), right }) }) : null
    }
    case 'sort': {
      const isDown = quoted(args.length - 1) === 'down' && args.length > 1
      if (args.length === 1 || (args.length === 2 && ['up', 'down'].includes(quoted(1) ?? ''))) return t(isDown ? 'studio.words.list.orderDown' : 'studio.words.list.order', { list })
      return t(isDown ? 'studio.words.list.orderByDown' : 'studio.words.list.orderBy', { list, field: field() })
    }
    case 'first': {
      const count = valueWords(t, args[1]!, titles)
      return count && t('studio.words.list.first', { list, amount: count })
    }
    case 'unique': return args.length === 1 ? t('studio.words.list.once', { list }) : t('studio.words.list.onceBy', { list, field: field() })
    case 'pick': return t('studio.words.list.pick', { list, field: field() })
    case 'sum': return args.length === 1 ? t('studio.words.list.sum', { list }) : t('studio.words.list.sumOf', { list, field: field() })
    case 'join': return t('studio.words.list.join', { list, between: field() })
    default: return null
  }
}

/** "the sum of Net amount where State is “shipped”". */
function rowsWords(t: TFunction, { name, args }: Extract<Expr, { kind: 'call' }>, titles: StepTitles): string | null {
  // percentile(hours, 0.9, state == "done"): the share stands between the two
  const share = name === 'percentile' ? args[1] : undefined
  const at = share?.kind === 'literal' ? Number(share.value) : null
  const [value, condition] = name === 'count' ? [undefined, args[0]] : share ? [args[0], args[2]] : args
  const what = value ? valueWords(t, value, titles) : ''
  const when = condition ? conditionOf(t, condition, titles) : ''
  if (what === null || when === null || args.length > (name === 'count' ? 1 : share ? 3 : 2) || (name === 'percentile' && at === null)) return null
  const { counted } = ofColumns(titles) ?? {}
  const words = name === 'count' && counted !== undefined ? t('studio.words.rows.countOf', { what: counted }) : t(OF_ROWS[name]!, { value: what, ...(at !== null && { share: numberFormat(activeLanguage(), { style: 'percent', maximumFractionDigits: 4 }).format(at) }) })
  return when ? t('studio.words.rows.where', { value: words, condition: when }) : words
}

/** Null for what has no words: then the expression is shown as it is written. */
function valueWords(t: TFunction, expr: Expr, titles: StepTitles): string | null {
  const words = (inner: Expr) => valueWords(t, inner, titles)
  switch (expr.kind) {
    case 'reference': return referenceWords(t, expr.reference, titles)
    case 'literal':
      if (expr.type === 'boolean') return expr.value ? t('studio.words.yes') : t('studio.words.no')
      switch (expr.type) {
        case 'text': return t('studio.words.text', { text: expr.value })
        case 'date': return dayWords(expr.value)
        case 'time': return formatDateTime(expr.value) || expr.value
        default: return numberWords(expr.value)
      }
    case 'minus': {
      const of = words(expr.of)
      return of && (isSum(withoutSilent(expr.of)) || isReshapeCall(withoutSilent(expr.of)) || isExtreme(withoutSilent(expr.of), titles) ? `−(${of})` : `−${of}`)
    }
    case 'math': {
      const side = (one: Expr, isRight: boolean) => {
        const inner = withoutSilent(one)
        const text = words(inner)
        // "a + b × 2" is not "(a + b) × 2", and "a − (b − c)" is not "a − b − c"
        const isWithCondition = columnsOf(titles) !== null && inner.kind === 'call' && inner.args.length > (inner.name === 'count' ? 0 : 1)
        const isLoose = isWithCondition || isReshapeCall(inner) || isExtreme(inner, titles) || inner.kind === 'math' && ((expr.op === '*' || expr.op === '/') && isSum(inner) || (isRight && expr.op !== '+' && !(expr.op === '*' && inner.op === '*')))
        return text && (isLoose ? `(${text})` : text)
      }
      const [left, right] = [side(expr.left, false), side(expr.right, true)]
      return left && right && `${left} ${{ '+': '+', '-': '−', '*': '×', '/': '÷' }[expr.op]} ${right}`
    }
    case 'call': {
      if (columnsOf(titles) !== null && Object.hasOwn(OF_ROWS, expr.name)) return rowsWords(t, expr, titles)
      if (OF_LISTS.has(expr.name)) return listWords(t, expr, titles)
      const inBrackets = (arg: Expr) => (isLong(arg) || isExtreme(arg, titles) ? words(arg) && `(${words(arg)})` : words(arg))
      if (isReshape(expr.name)) return reshapeWords(t, expr, inBrackets)
      const args = expr.args.map((arg, at) => (expr.name === 'one_of' && at > 0 ? meantWords(t, arg, withoutSilent(expr.args[0]!), titles) : null) ?? inBrackets(arg))
      if (args.some((arg) => arg === null)) return null
      const [first, second] = args as string[]
      if (SILENT.has(expr.name) && first) return first
      if (expr.name === 'max' || expr.name === 'min') return t(expr.name === 'max' ? 'studio.words.call.largest' : 'studio.words.call.smallest', { list: formatList(args as string[]) })
      if (expr.name === 'one_of' && args.length > 1) return t('studio.words.call.oneOf', { value: first, list: formatList(args.slice(1) as string[], { type: 'disjunction' }) })
      if (expr.name === 'is_right_number') {
        const kind = expr.args[1]?.kind === 'literal' ? String(expr.args[1].value) : undefined
        if (isCheckedNumber(kind)) return t('studio.words.call.isRightNumber', { value: first, number: t(`studio.changes.word.format.${kind}`) })
      }
      const key = CALLS[expr.name]
      return key ? t(key, { value: first, other: second }) : null
    }
    default: return conditionOf(t, expr, titles)
  }
}

function conditionOf(t: TFunction, expr: Expr, titles: StepTitles): string | null {
  const value = (inner: Expr) => valueWords(t, inner, titles)
  switch (expr.kind) {
    case 'logic': {
      const side = (inner: Expr) => {
        const words = conditionOf(t, inner, titles)
        // "a and b or c" can be read in two ways
        return words && (inner.kind === 'logic' && inner.op !== expr.op ? `(${words})` : words)
      }
      const [left, right] = [side(expr.left), side(expr.right)]
      if (!left || !right) return null
      return expr.op === 'and' ? t('studio.words.and', { left, right }) : t('studio.words.or', { left, right })
    }
    case 'not': {
      if (expr.of.kind === 'reference') return t('studio.words.compare.is', { left: value(expr.of), right: t('studio.words.no') })
      if (columnsOf(titles) !== null && expr.of.kind === 'call' && expr.of.name === 'is_missing' && expr.of.args[0]?.kind === 'reference') return t('studio.words.call.isThere', { value: value(expr.of.args[0]) })
      const of = conditionOf(t, expr.of, titles)
      return of && t('studio.words.not', { of })
    }
    case 'compare': {
      const side = (inner: Expr) => {
        const words = value(inner)
        return words && (isCondition(inner) || isReshapeCall(withoutSilent(inner)) || isExtreme(withoutSilent(inner), titles) ? `(${words})` : words)
      }
      const left = meantWords(t, expr.left, withoutSilent(expr.right), titles) ?? side(expr.left)
      const right = meantWords(t, expr.right, withoutSilent(expr.left), titles) ?? side(expr.right)
      const ofDays = isDay(withoutSilent(expr.left), titles) && isDay(withoutSilent(expr.right), titles) ? COMPARE_DAYS[expr.op] : undefined
      return left && right && t(ofDays ?? COMPARE[expr.op], { left, right })
    }
    case 'literal': return expr.type === 'boolean' ? (expr.value ? t('studio.words.always') : t('studio.words.never')) : value(expr)
    // A field that is yes or no
    case 'reference': return t('studio.words.compare.is', { left: value(expr), right: t('studio.words.yes') })
    default: return value(expr)
  }
}

/** A condition in words; as it is written when it has no words, or has a mistake. */
export function conditionWords(t: TFunction, source: string, titles: StepTitles = NONE): string {
  if (source === 'always') return t('studio.words.always')
  const read = parsed(source, titles)
  return (read.ok ? conditionOf(t, read.expr, titles) : null) ?? source
}

/** True or false for a condition that says the same each time: "always", "true". Null for any other one. */
export function fixedCondition(source: string): boolean | null {
  if (source === 'always') return true
  const read = parseExpression(source)
  return read.ok && read.expr.kind === 'literal' && read.expr.type === 'boolean' ? read.expr.value : null
}

/** A value in words, such as the list that `each` goes through. */
export function expressionWords(t: TFunction, source: string, titles: StepTitles = NONE): string {
  const read = parsed(source, titles)
  return (read.ok ? valueWords(t, read.expr, titles) : null) ?? source
}

/** A text with `${…}` in it, with words in their place. */
export function templateWords(t: TFunction, source: string, titles: StepTitles = NONE): string {
  return source.replace(/\$\{[^{}]*\}/g, (reference) => expressionWords(t, reference, titles))
}

const UNITS: Readonly<Record<string, string>> = { s: 'studio.words.time.seconds', m: 'studio.words.time.minutes', h: 'studio.words.time.hours', d: 'studio.words.time.days' }
/** `48h` as "48 hours". */
export function durationWords(t: TFunction, value: string): string {
  const [, number, unit = ''] = /^(\d+)([smhd])$/.exec(value) ?? []
  const key = UNITS[unit]
  return key ? t(key, { count: Number(number) }) : value
}

/** `role:finance-lead` as "finance-lead". */
export const roleWords = (role: string): string => role.replace(/^role:/, '')

/** An amount as it is written in a package, with all its digits: "EUR 5,000.00". */
export function amountWords(amount: string, currency: string, locale: string = activeLanguage()): string {
  const digits = amount.split('.')[1]?.length ?? 0
  if (!NUMBER.test(amount) || digits > MOST_DIGITS) return `${amount} ${currency}`
  try {
    // The digits are given as text, so that a large amount is not rounded
    const parts = numberFormat(locale, { style: 'currency', currency, currencyDisplay: 'code', minimumFractionDigits: digits, maximumFractionDigits: digits }).formatToParts(amount as `${number}`)
    // "EUR -5,000.00": in "-EUR 5,000.00" a line can end behind the minus
    const [minus, code, first] = (['minusSign', 'currency', 'integer'] as const).map((type) => parts.findIndex((part) => part.type === type)) as [number, number, number]
    if (minus >= 0 && minus < code && code < first) parts.splice(first - 1, 0, ...parts.splice(minus, 1))
    return parts.map(({ value }) => value).join('')
  } catch {
    return `${amount} ${currency}`
  }
}

const PER: Readonly<Record<SumLimit['per'], string>> = {
  hour: 'studio.words.limit.per.hour', day: 'studio.words.limit.per.day', week: 'studio.words.limit.per.week', month: 'studio.words.limit.per.month', case: 'studio.words.limit.per.case',
}
const FOR: Readonly<Record<SumLimit['for'], string>> = {
  agent: 'studio.words.limit.for.agent', workflow: 'studio.words.limit.for.workflow', person: 'studio.words.limit.for.person', area: 'studio.words.limit.for.area',
}
/** Each limit of an action as one sentence. */
export function limitWords(t: TFunction, limit: Limit): string[] {
  if ('reason' in limit) return [t('studio.words.limit.none', { reason: limit.reason })]
  return limitsOf({ limit }).map((one) => {
    const [when, who] = [t(PER[one.per]), t(FOR[one.for])]
    if ('count_of' in one) return t('studio.words.limit.count', { count: one.max, when, who })
    return t('studio.words.limit.sum', { amount: amountWords(one.max, one.currency), when, who })
  })
}

/** So long somebody has for an answer, and which part of the time counts (`clock`), where not every hour does. */
export function answerTime(t: TFunction, duration: string, clock: unknown): string {
  const time = durationWords(t, duration)
  if (clock === 'working_days') return t('studio.words.clock.working_days', { time })
  return clock === 'working_hours' ? t('studio.words.clock.working_hours', { time }) : time
}

/** Whether a person is also asked for several small ones that are a large one together. */
export function inPartsWords(t: TFunction, parts: InParts): string[] {
  if (!('sum_of' in parts)) return [t('studio.words.approval.inPartsNot', { reason: parts.reason })]
  const { name, over, currency, within, same } = parts
  const say = { over: currency === undefined ? numberWords(over) : amountWords(over, currency), time: durationWords(t, within), same: formatList(same.map((one) => templateWords(t, one, 'action'))) }
  return [
    name === undefined ? t('studio.words.approval.inParts', say) : t('studio.words.approval.inPartsWith', { ...say, name }),
    t('studio.words.limit.adds', { value: templateWords(t, parts.sum_of, 'action') }),
  ]
}

/** Whether a person is also asked when it goes somewhere else than before. */
export function asBeforeWords(t: TFunction, place: AsBefore): string[] {
  if (!('for' in place)) return [t('studio.words.approval.asBeforeNot', { reason: place.reason })]
  const list = (templates: readonly string[]): string => formatList(templates.map((one) => templateWords(t, one, 'action')))
  const say = { to: list(place.to), whose: list(place.for), time: durationWords(t, place.within) }
  return [place.name === undefined ? t('studio.words.approval.asBefore', say) : t('studio.words.approval.asBeforeWith', { ...say, name: place.name }), ...(place.first === 'fine' ? [t('studio.words.approval.asBeforeFirst')] : [])]
}

/** What has to stand in the other system as it was sent, and what may stand there otherwise. */
export const sameWords = (t: TFunction, same: Readonly<Record<string, string>>, titles?: StepTitles): string[] => Object.entries(same).map(([field, text]) => t('studio.words.keptSame', { field, value: expressionWords(t, text, titles) }))
export const mayDifferWords = (t: TFunction, fields: Readonly<Record<string, string>>): string[] => Object.entries(fields).map(([field, reason]) => t('studio.words.mayDiffer', { field, reason: typeof reason === 'string' ? reason : JSON.stringify(reason) }))

/** What happens when somebody has changed in the other system what the action left there before. */
export const changedSinceWords = (t: TFunction, { then, reason }: ChangedSince): string =>
  [t(then === 'do_it' ? 'studio.words.changedSince.doIt' : 'studio.words.changedSince.ask'), ...(reason === undefined ? [] : [t('studio.words.changedSince.reason', { reason })])].join(' ')

/** Who has to say yes to an action, and when. The first sentence says it all in short. */
export function approvalWords(t: TFunction, approval: Action['approval']): string[] {
  if ('reason' in approval) return [t('studio.words.approval.none', { reason: approval.reason })]
  const { outside } = approval
  const isTwo = approval.people === 2
  const who = outside && !isTwo ? t('studio.words.approval.orOutside', { who: roleWords(approval.by) }) : roleWords(approval.by)
  // never by itself, and still when it goes somewhere else or small ones are a large one together
  const isBelow = fixedCondition(approval.when) === false && [approval.in_parts, approval.as_before].some((one) => one && !('reason' in one))
  const when = isBelow ? t('studio.words.approval.whenBelow') : conditionWords(t, approval.when, 'action')
  const sentences = [
    fixedCondition(approval.when) === true
      ? !isTwo ? t('studio.words.approval.always', { who }) : outside ? t('studio.words.approval.alwaysTwoOutside', { who }) : t('studio.words.approval.alwaysTwo', { who })
      : !isTwo ? t('studio.words.approval.when', { who, when }) : outside ? t('studio.words.approval.whenTwoOutside', { who, when }) : t('studio.words.approval.whenTwo', { who, when }),
    t('studio.words.approval.standIn', { time: answerTime(t, approval.deadline, approval.clock), who: roleWords(approval.stand_in) }),
  ]
  if (outside) sentences.push(t('studio.words.approval.outside', { who: formatList(outsideWords(t, outside, 'action')) }), ...outsideRule(t, outside), ...outsideFiles(t, outside, 'action'))
  if (approval.give_up) sentences.push(t('studio.words.approval.giveUp', { time: durationWords(t, approval.give_up) }))
  if (approval.in_parts) sentences.push(...inPartsWords(t, approval.in_parts))
  if (approval.as_before) sentences.push(...asBeforeWords(t, approval.as_before))
  if (approval.never_by) sentences.push(t('studio.words.approval.never', { who: formatList(approval.never_by.map((one) => templateWords(t, one, 'action'))) }))
  if (approval.own) sentences.push(t(approval.own.only ? 'studio.words.approval.ownOnly' : 'studio.words.approval.own', { reason: approval.own.reason }))
  if (approval.together) sentences.push(t('studio.words.approval.together', { amount: amountWords(approval.together.max_amount.amount, approval.together.max_amount.currency), reason: approval.together.reason }))
  return sentences
}

/** A fixed language with its name, and any other one as the value from which it comes. */
const languageWords = (t: TFunction, language: string, titles: StepTitles): string => (language in IN_MAILS ? formatLanguageName(language) : templateWords(t, language, titles))
const IN_MAILS = { en: true, de: true } satisfies Record<MailLanguage, true>

/** People outside the company who may answer, each with the address, the name for the greeting and the language. */
export const outsideWords = (t: TFunction, { people }: Outside, titles: StepTitles = NONE): string[] =>
  people.map(({ email, name, language, group }) => {
    const address = templateWords(t, email, titles)
    const person = name ? t('studio.changes.value.outsidePerson', { name: templateWords(t, name, titles), email: address }) : address
    const who = group ? t('studio.words.outside.group', { who: person, group }) : person
    return language ? t('studio.words.mail.reads', { who, language: languageWords(t, language, titles) }) : who
  })
/** How many of them have to say yes, when they are reminded, and when their links end (STP-3). Nothing: the first answer counts, and the deadline holds. */
export function outsideRule(t: TFunction, { enough, yes, remind, end }: Outside): string[] {
  const sentences: string[] = []
  if (typeof enough === 'number') sentences.push(t('studio.words.outside.enough.count', { count: enough, number: numberWords(enough) }))
  else if (enough) sentences.push(t(ENOUGH[enough]))
  if (yes) sentences.push(t('studio.words.outside.yes', { is: yes.is, field: yes.field }))
  if (remind) sentences.push(t('studio.words.outside.remind', { time: durationWords(t, remind) }))
  if (end) sentences.push(t('studio.words.outside.end', { time: durationWords(t, end) }))
  return sentences
}
const ENOUGH: Readonly<Record<Exclude<Enough, number>, string>> = { one: 'studio.words.outside.enough.one', all: 'studio.words.outside.enough.all', each_group: 'studio.words.outside.enough.eachGroup' }
/** The files that they may open on their page. */
export const outsideFiles = (t: TFunction, { files }: Outside, titles: StepTitles = NONE): string[] =>
  files ? [t('studio.words.mail.files', { files: formatList(files.map((file) => templateWords(t, file, titles))) })] : []

/** The whole email of a question or an approval, in each language: a person who approves an entry of the map reads what goes out in their name. */
export function mailWords(t: TFunction, { texts, allow, design }: AskMail, titles: StepTitles = NONE): string[] {
  const lines = Object.entries(texts).flatMap(([one, words]) => {
    if (!words) return []
    const say = (key: 'subject' | 'text' | 'fact' | 'button' | 'no' | 'page' | 'field', text: string, more: object = {}): string => t(`studio.words.mail.${key}`, { language: formatLanguageName(one), text: templateWords(t, text, titles), ...more })
    const fields = Object.entries(words.fields ?? {}).map(([field, { label, help, options }]) =>
      say('field', formatList([label, help, ...Object.entries(options ?? {}).map(([value, option]) => t('studio.words.mail.option', { value, option }))].filter((part) => part !== undefined)), { field }))
    const facts = (words.facts ?? []).map(({ label, value }) => say('fact', value, { label }))
    return [say('subject', words.subject), say('text', words.text), ...facts, ...(words.button ? [say('button', words.button)] : []), ...(words.no ? [say('no', words.no)] : []), ...(words.page ? [say('page', words.page)] : []), ...fields]
  })
  if (allow) lines.push(t('studio.words.mail.allow', { kinds: formatList(allow.map((kind) => t(`studio.changes.word.inMail.${kind}`))) }))
  if (design) lines.push(t('studio.words.mail.design', { name: design }))
  return lines
}

const DAYS: Readonly<Record<string, string>> = { '*': 'studio.words.schedule.everyDay', '1-5': 'studio.words.schedule.workingDays', 'MON-FRI': 'studio.words.schedule.workingDays' }
/** The usual schedules in words; any other one as its five fields. */
export function scheduleWords(t: TFunction, cron: string, zone: string): string {
  const [minute = '', hour = '', day, month, week = ''] = cron.trim().split(/ +/)
  const key = DAYS[week.toUpperCase()]
  if (key && day === '*' && month === '*' && /^\d+$/.test(minute) && /^\d+$/.test(hour)) return t(key, { time: `${hour.padStart(2, '0')}:${minute.padStart(2, '0')}`, zone })
  return t('studio.words.schedule.other', { cron, zone })
}
