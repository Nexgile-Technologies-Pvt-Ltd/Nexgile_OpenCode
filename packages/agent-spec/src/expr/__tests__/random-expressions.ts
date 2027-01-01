/**
 * Random expressions with what they mean, for as-calculated.test.ts. Each one is made as a text and as a plain calculation beside it, which
 * knows nothing of the parser, the check and the evaluator: fractions of whole numbers, days as numbers, texts as they are.
 */
import type { ExprType, ExprTypes, ExprValues, Json } from '../index.ts'

export type Plain =
  | { t: 'text'; text: string }
  | { t: 'number'; num: bigint; den: bigint; currency?: string }
  | { t: 'boolean'; is: boolean }
  | { t: 'date'; day: string }
  | { t: 'time'; ms: number }
  | { t: 'list'; items: Plain[] }

/** Why a calculation has no result, in the words of the language. `never` is what the check has to refuse. */
export class NoResult extends Error {
  readonly code: string
  constructor(code: string) {
    super(code)
    this.code = code
  }
}
const no = (code: string): never => {
  throw new NoResult(code)
}

type Kind = 'text' | 'whole' | 'decimal' | 'euros' | 'amount' | 'boolean' | 'date' | 'time' | 'texts' | 'numbers' | 'prices' | 'days'
export interface Made {
  text: string
  /** How tightly it holds together: a part that holds less gets brackets. */
  tight: number
  run: (world: World) => Plain
}
/** The values of one run, and which currency each amount has. */
export interface World {
  values: ExprValues
  input: Record<string, Json | undefined>
}

const field = (type: ExprType, optional = false) => ({ type, ...(optional && { optional }) })
const euros: ExprType = { kind: 'money', currency: 'EUR' }

/** Every field once as needed and once as one that may be missing. */
const FIELDS: Record<Kind, ReadonlyArray<readonly [name: string, type: ExprType]>> = {
  text: [['name', { kind: 'text' }], ['country', { kind: 'text', oneOf: ['DE', 'AT'] }], ['digits', { kind: 'text' }]],
  whole: [['count', { kind: 'whole' }], ['small', { kind: 'whole' }]],
  decimal: [['rate', { kind: 'decimal' }]],
  euros: [['price', euros], ['tax', euros]],
  amount: [['fee', { kind: 'money', currency: null, currencyField: 'unit' }], ['tip', { kind: 'money', currency: null, currencyField: 'coin' }]],
  boolean: [['paid', { kind: 'boolean' }]],
  date: [['due', { kind: 'date' }]],
  time: [['sent', { kind: 'time' }]],
  texts: [['tags', { kind: 'list', of: { kind: 'text' } }]],
  numbers: [['counts', { kind: 'list', of: { kind: 'whole' } }], ['rates', { kind: 'list', of: { kind: 'decimal' } }]],
  prices: [['prices', { kind: 'list', of: euros }]],
  days: [['days', { kind: 'list', of: { kind: 'date' } }]],
}
const KINDS = Object.keys(FIELDS) as Kind[]
/** What a whole expression gives: a condition most of the time. */
const RESULTS: readonly Kind[] = ['boolean', 'boolean', 'boolean', 'whole', 'decimal', 'euros', 'amount', 'text', 'date', 'time']

export const TYPES: ExprTypes = {
  input: {
    kind: 'object',
    fields: Object.fromEntries([
      ...KINDS.flatMap((kind) => FIELDS[kind].flatMap(([name, type]) => [[name, field(type)] as const, [`maybe-${name}`, field(type, true)] as const])),
      ['unit', field({ kind: 'text' })],
      ['coin', field({ kind: 'text' })],
    ]),
  },
}

const LITERALS: Partial<Record<Kind, readonly string[]>> = {
  text: ["'DE'", '"AT"', "'Caf\u00e9'", '"5"', "''"],
  whole: ['0', '1', '5', '-2', '3'],
  decimal: ['0.5', '2.50', '-1.25', '5.00'],
  boolean: ['true', 'false'],
  date: ['2027-03-28', '2028-02-29'],
  time: ['2027-03-28T00:30:00Z', '2027-10-31T22:30:00Z'],
}

const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? (a < 0n ? -a : a) : gcd(b, a % b))
const number = (num: bigint, den = 1n, currency?: string): Plain => {
  const by = gcd(num, den) * (den < 0n ? -1n : 1n)
  return { t: 'number', num: num / by, den: den / by, ...(currency !== undefined && { currency }) }
}
const readNumber = (text: string, currency?: string): Plain => {
  const [, sign, before = '', after = ''] = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text)!
  return number(BigInt(`${sign}${before}${after}`), 10n ** BigInt(after.length), currency)
}

/** JSON as the plain value of its type. */
export function plainOf(json: Json | undefined, type: ExprType, input: World['input']): Plain {
  if (json === undefined || json === null) return no('missing')
  switch (type.kind) {
    case 'text': return { t: 'text', text: json as string }
    case 'whole': return number(BigInt(json as number))
    case 'decimal': return readNumber(json as string)
    case 'money': return readNumber(json as string, type.currency ?? (input[type.currencyField!] as string))
    case 'boolean': return { t: 'boolean', is: json as boolean }
    case 'date': return { t: 'date', day: json as string }
    case 'time': return { t: 'time', ms: Date.parse(json as string) }
    case 'list': return { t: 'list', items: (json as Json[]).map((item) => plainOf(item, type.of, input)) }
    default: throw new Error(type.kind)
  }
}

const compare = (a: Plain, b: Plain): number => {
  if (a.t === 'number' && b.t === 'number') {
    if (a.currency !== undefined && b.currency !== undefined && a.currency !== b.currency) return no('wrong_currency')
    const [x, y] = [a.num * b.den, b.num * a.den]
    return x < y ? -1 : x > y ? 1 : 0
  }
  if (a.t === 'date' && b.t === 'date') return a.day < b.day ? -1 : a.day > b.day ? 1 : 0
  if (a.t === 'time' && b.t === 'time') return Math.sign(a.ms - b.ms)
  return no('never')
}
const same = (a: Plain, b: Plain): boolean => {
  if (a.t === 'text' && b.t === 'text') return a.text.normalize('NFC') === b.text.normalize('NFC')
  if (a.t === 'boolean' && b.t === 'boolean') return a.is === b.is
  return compare(a, b) === 0
}
const textIn = (value: Plain) => (value.t === 'text' ? value.text.normalize('NFC') : no('never'))
const isTrue = (value: Plain) => (value.t === 'boolean' ? value.is : no('never'))
const numberIn = (value: Plain) => (value.t === 'number' ? value : no('never'))
const yes = (is: boolean): Plain => ({ t: 'boolean', is })
/** The day in Berlin, in summer and in winter time of the years that the values have. */
const dayOf = (value: Plain): string => {
  if (value.t === 'date') return value.day
  if (value.t !== 'time') return no('never')
  const year = new Date(value.ms).getUTCFullYear()
  const lastSunday = (month: number) => {
    const last = new Date(Date.UTC(year, month, 31, 1))
    return last.getTime() - last.getUTCDay() * 86_400_000
  }
  const isSummer = value.ms >= lastSunday(2) && value.ms < lastSunday(9)
  return new Date(value.ms + (isSummer ? 2 : 1) * 3_600_000).toISOString().slice(0, 10)
}

function literal(text: string, kind: Kind): Plain {
  switch (kind) {
    case 'text': return { t: 'text', text: text.slice(1, -1) }
    case 'boolean': return yes(text === 'true')
    case 'date': return { t: 'date', day: text }
    case 'time': return { t: 'time', ms: Date.parse(text) }
    default: return readNumber(text)
  }
}

export class Maker {
  private readonly random: (max: number) => number
  /** The values that a part before this one asked about: they are used more often then. */
  private asked: string[] = []

  constructor(random: (max: number) => number) {
    this.random = random
  }

  private one<T>(list: readonly T[]): T {
    return list[this.random(list.length)]!
  }

  world(): World {
    const digits = (count: number) => Array.from({ length: count }, () => this.random(10)).join('')
    const decimal = () => `${this.random(4) ? '' : '-'}${this.one(['0', '1', '5', '12', `${1 + this.random(9)}${digits(3)}`])}${this.random(3) ? `.${digits(1 + this.random(3))}` : ''}`
    const day = () => new Date(Date.UTC(2027, 0, 1) + this.random(700) * 86_400_000).toISOString().slice(0, 10)
    const makers: Record<string, () => Json> = {
      name: () => this.one(['Ada', 'ada ', '', 'Caf\u00e9', 'Cafe\u0301', 'DE', '😀x', '${input.count}', ' 5']),
      country: () => this.one(['DE', 'AT']),
      digits: () => this.one(['5', '5.00', '-3', '0.5', '12']),
      count: () => this.random(9) - 3,
      small: () => this.random(9),
      paid: () => this.random(2) === 1,
      due: day,
      sent: () => `${day()}T${String(this.random(24)).padStart(2, '0')}:${this.one(['00', '30', '59'])}:00${this.one(['Z', '+02:00', '-05:00'])}`,
      tags: () => Array.from({ length: this.random(4) }, () => this.one(['DE', 'Caf\u00e9', 'ada ', ''])),
      counts: () => Array.from({ length: this.random(4) }, () => this.random(5)),
      rates: () => Array.from({ length: this.random(4) }, decimal),
      prices: () => Array.from({ length: this.random(4) }, decimal),
      days: () => Array.from({ length: this.random(3) }, day),
    }
    const input: World['input'] = { unit: this.one(['EUR', 'USD']), coin: this.one(['EUR', 'EUR', 'USD']) }
    for (const kind of KINDS) for (const [name] of FIELDS[kind]) {
      input[name] = (makers[name] ?? decimal)()
      const there = this.random(3)
      if (there === 0) input[`maybe-${name}`] = (makers[name] ?? decimal)()
      else if (there === 1) input[`maybe-${name}`] = null
    }
    return { input, values: { input: Object.fromEntries(Object.entries(input).filter(([, json]) => json !== undefined)) as Json, run: { id: 'r', caseId: null, startedAt: `${day()}T22:30:00Z`, timeZone: 'Europe/Berlin' } } }
  }

  /** A whole expression. */
  expression(depth: number): Made {
    this.asked = []
    return this.make(this.one(RESULTS), depth)
  }

  /** An expression of this kind, at most so deep. Now and then a part of it has another kind than its place wants. */
  make(kind: Kind, depth: number): Made {
    const wanted = this.random(40) === 0 ? this.one(KINDS) : kind
    if (depth <= 0 || this.random(5) === 0) return this.leaf(wanted)
    switch (wanted) {
      case 'boolean': return this.condition(depth - 1)
      case 'text': return this.one([() => this.leaf('text'), () => this.words(depth - 1)])()
      case 'whole': case 'decimal': case 'euros': case 'amount': return this.number(wanted, depth - 1)
      case 'date': return this.random(3) ? this.leaf('date') : this.extreme('date', depth - 1)
      case 'time': return this.random(3) ? this.leaf('time') : this.extreme('time', depth - 1)
      default: return this.leaf(wanted)
    }
  }

  private leaf(kind: Kind): Made {
    if (this.random(3) === 0) {
      const written = LITERALS[kind]
      if (written) {
        const text = this.one(written)
        const plain = literal(text, kind)
        return { text, tight: 9, run: () => plain }
      }
    }
    if (kind === 'date' && this.random(4) === 0) return { text: 'today()', tight: 9, run: ({ values }) => ({ t: 'date', day: dayOf({ t: 'time', ms: Date.parse(values.run!.startedAt) }) }) }
    const asked = FIELDS[kind].filter(([name]) => this.asked.includes(name))
    const [plainName, type] = this.one(asked.length > 0 ? asked : FIELDS[kind])
    const name = this.random(asked.length > 0 ? 2 : 6) ? plainName : `maybe-${plainName}`
    return { text: `\${input.${name}}`, tight: 9, run: ({ input }) => plainOf(input[name], type, input) }
  }

  /** Brackets where the part holds less than its place, and now and then where nobody needs them. */
  private put({ text, tight }: Made, least: number): string {
    return tight < least || this.random(12) === 0 ? `(${text})` : text
  }

  private condition(depth: number): Made {
    switch (this.random(9)) {
      case 0: {
        const of = this.make('boolean', depth)
        return { text: `not ${this.put(of, 3)}`, tight: 2, run: (world) => yes(!isTrue(of.run(world))) }
      }
      case 1: case 2: {
        const [op, left] = [this.one(['and', 'or'] as const), this.random(2) ? this.question() : this.make('boolean', depth)]
        const right = this.make('boolean', depth)
        // "and" and "or" beside each other are refused, so both always get brackets inside each other
        return {
          text: `${this.put(left, 2)} ${op} ${this.put(right, 2)}`,
          tight: 1,
          run: (world) => (isTrue(left.run(world)) === (op === 'or') ? yes(op === 'or') : yes(isTrue(right.run(world)))),
        }
      }
      case 3: return this.question()
      case 4: {
        const kind = this.one(['text', 'whole', 'euros', 'date', 'boolean'] as const)
        const all = Array.from({ length: 2 + this.random(3) }, () => this.make(kind, depth - 1))
        return {
          text: `one_of(${all.map(({ text }) => text).join(', ')})`,
          tight: 9,
          run: (world) => {
            const [value, ...others] = all.map((one) => one.run(world))
            return yes(others.map((other) => same(value!, other)).includes(true))
          },
        }
      }
      case 5: {
        const [list, item] = this.one([['texts', 'text'], ['numbers', 'decimal'], ['prices', 'euros'], ['prices', 'amount'], ['days', 'date'], ['text', 'text']] as const)
        const [where, what] = [this.leaf(list), this.make(item, depth - 1)]
        return {
          text: `contains(${where.text}, ${what.text})`,
          tight: 9,
          run: (world) => {
            const [all, one] = [where.run(world), what.run(world)]
            if (all.t === 'text') return yes(textIn(all).includes(textIn(one)))
            return yes(all.t === 'list' ? all.items.some((other) => same(other, one)) : no('never'))
          },
        }
      }
      default: {
        const [kind, other] = this.one([['text', 'text'], ['whole', 'decimal'], ['decimal', 'whole'], ['euros', 'euros'], ['euros', 'whole'], ['euros', 'amount'], ['amount', 'amount'], ['date', 'date'], ['time', 'time'], ['boolean', 'boolean']] as const)
        const [left, right] = [this.make(kind, depth), this.make(other, depth)]
        const isEqual = kind === 'text' || kind === 'boolean' || this.random(4) === 0
        const op = this.one(isEqual ? (['==', '!='] as const) : (['<', '<=', '>', '>='] as const))
        return {
          text: `${this.put(left, 4)} ${op} ${this.put(right, 4)}`,
          tight: 3,
          run: (world) => {
            const [a, b] = [left.run(world), right.run(world)]
            if (op === '==' || op === '!=') return yes(same(a, b) === (op === '=='))
            const order = compare(a, b)
            return yes(op === '<' ? order < 0 : op === '<=' ? order <= 0 : op === '>' ? order > 0 : order >= 0)
          },
        }
      }
    }
  }

  /** `is_missing(…)` or `not is_missing(…)`. What stands after it uses the value more often than others. */
  private question(): Made {
    const [name] = this.one(FIELDS[this.one(KINDS)])
    this.asked.push(name)
    const isMissing = ({ input }: World) => input[`maybe-${name}`] === undefined || input[`maybe-${name}`] === null
    const text = `is_missing(\${input.maybe-${name}})`
    return this.random(2) ? { text, tight: 9, run: (world) => yes(isMissing(world)) } : { text: `not ${text}`, tight: 2, run: (world) => yes(!isMissing(world)) }
  }

  private words(depth: number): Made {
    const [name, of] = [this.one(['lower', 'trim'] as const), this.make('text', depth)]
    return { text: `${name}(${of.text})`, tight: 9, run: (world) => ({ t: 'text', text: name === 'lower' ? textIn(of.run(world)).toLowerCase() : textIn(of.run(world)).trim() }) }
  }

  private extreme(kind: Kind, depth: number): Made {
    const name = this.one(['min', 'max'] as const)
    const list = ({ whole: 'numbers', decimal: 'numbers', euros: 'prices', date: 'days' } as Partial<Record<Kind, Kind>>)[kind]
    const choose = (values: readonly Plain[]) => (values.length === 0 ? no('missing') : values.reduce((best, value) => (name === 'min' ? compare(value, best) < 0 : compare(value, best) > 0) ? value : best))
    if (list && this.random(3) === 0) {
      const of = this.leaf(list)
      return {
        text: `${name}(${of.text})`,
        tight: 9,
        run: (world) => {
          const all = of.run(world)
          return choose(all.t === 'list' ? all.items : no('never'))
        },
      }
    }
    const all = Array.from({ length: 2 + this.random(3) }, () => this.make(kind === 'euros' && this.random(3) === 0 ? this.one(['whole', 'amount']) : kind, depth - 1))
    return {
      text: `${name}(${all.map(({ text }) => text).join(', ')})`,
      tight: 9,
      run: (world) => {
        const values = all.map((one) => one.run(world))
        // a number beside an amount is an amount in its currency
        const currencies = new Set(values.flatMap((value) => (value.t === 'number' && value.currency !== undefined ? [value.currency] : [])))
        if (currencies.size > 1) return no('wrong_currency')
        const best = choose(values)
        return best.t === 'number' && currencies.size === 1 ? { ...best, currency: [...currencies][0]! } : best
      },
    }
  }

  private number(kind: Kind, depth: number): Made {
    const isMoney = kind === 'euros' || kind === 'amount'
    switch (this.random(8)) {
      case 0: case 1: {
        const op = this.one(['+', '-'] as const)
        const [left, right] = [this.make(kind, depth), this.make(kind === 'euros' && this.random(3) === 0 ? 'amount' : kind, depth)]
        return {
          text: `${this.put(left, 4)} ${op} ${this.put(right, 5)}`,
          tight: 4,
          run: (world) => {
            const [a, b] = [numberIn(left.run(world)), numberIn(right.run(world))]
            if (a.currency !== undefined && b.currency !== undefined && a.currency !== b.currency) return no('wrong_currency')
            return number(op === '+' ? a.num * b.den + b.num * a.den : a.num * b.den - b.num * a.den, a.den * b.den, a.currency ?? b.currency)
          },
        }
      }
      case 2: {
        const [left, right] = [this.make(kind, depth), this.make('whole', depth)]
        const [first, second] = this.random(2) ? [left, right] : [right, left]
        return {
          text: `${this.put(first, 5)} * ${this.put(second, 6)}`,
          tight: 5,
          run: (world) => {
            const [a, b] = [numberIn(first.run(world)), numberIn(second.run(world))]
            if (a.currency !== undefined && b.currency !== undefined) return no('never')
            return number(a.num * b.num, a.den * b.den, a.currency ?? b.currency)
          },
        }
      }
      case 3: {
        const isHowOften = !isMoney && this.random(3) === 0
        const [left, right] = [this.make(isHowOften ? 'euros' : kind, depth), this.make(isHowOften ? 'euros' : 'whole', depth)]
        return {
          text: `${this.put(left, 5)} / ${this.put(right, 6)}`,
          tight: 5,
          run: (world) => {
            const [a, b] = [numberIn(left.run(world)), numberIn(right.run(world))]
            if (b.currency !== undefined && a.currency === undefined) return no('never')
            if (a.currency !== undefined && b.currency !== undefined && a.currency !== b.currency) return no('wrong_currency')
            if (b.num === 0n) return no('division_by_zero')
            return number(a.num * b.den, a.den * b.num, b.currency === undefined ? a.currency : undefined)
          },
        }
      }
      case 4: {
        const of = this.make(kind, depth)
        // a minus before a number belongs to the number
        return {
          text: `-${/^-/.test(of.text) ? `(${of.text})` : this.put(of, 7)}`,
          tight: 6,
          run: (world) => {
            const a = numberIn(of.run(world))
            return number(-a.num, a.den, a.currency)
          },
        }
      }
      case 5: {
        const [of, digits] = [this.make(kind, depth), this.random(4)]
        return {
          text: `round(${of.text}, ${digits})`,
          tight: 9,
          run: (world) => {
            const a = numberIn(of.run(world))
            const by = 10n ** BigInt(digits)
            const [up, rest] = [(a.num < 0n ? -a.num : a.num) * by, a.den]
            const rounded = up / rest + ((up % rest) * 2n >= rest ? 1n : 0n)
            return number(a.num < 0n ? -rounded : rounded, by, a.currency)
          },
        }
      }
      case 6: return this.extreme(kind, depth)
      default: {
        if (isMoney) return this.leaf(kind)
        const [name, of] = this.one([['len', 'texts'], ['len', 'text'], ['decimal', 'euros'], ['decimal', 'amount'], ['decimal', 'text'], ['days_between', 'date'], ['days_between', 'time'], ['minutes_between', 'time']] as const)
        if (name === 'minutes_between') {
          const [start, end] = [this.make(of, depth - 1), this.make(of, depth - 1)]
          return {
            text: `minutes_between(${start.text}, ${end.text})`, tight: 9,
            run: (world) => { const [first, last] = [start.run(world), end.run(world)].map((one) => Math.floor((one.t === 'time' ? one.ms : no('never')) / 60_000)); return number(BigInt(last! - first!)) },
          }
        }
        if (name === 'days_between') {
          const [start, end] = [this.make(of, depth - 1), this.make(this.one(['date', 'time']), depth - 1)]
          return {
            text: `days_between(${start.text}, ${end.text})`,
            tight: 9,
            run: (world) => {
              const [first, last] = [start.run(world), end.run(world)].map((one) => Date.parse(dayOf(one)) / 86_400_000)
              return number(BigInt(last! - first!))
            },
          }
        }
        const inner = name === 'len' ? this.leaf(of) : this.make(of, depth - 1)
        return {
          text: `${name}(${inner.text})`,
          tight: 9,
          run: (world) => {
            const value = inner.run(world)
            if (name === 'decimal' && value.t === 'number') return number(value.num, value.den)
            if (name === 'decimal') return /^-?\d+(\.\d+)?$/.test(textIn(value)) ? readNumber(textIn(value)) : no('wrong_value')
            return number(BigInt(value.t === 'list' ? value.items.length : [...textIn(value)].length))
          },
        }
      }
    }
  }
}
