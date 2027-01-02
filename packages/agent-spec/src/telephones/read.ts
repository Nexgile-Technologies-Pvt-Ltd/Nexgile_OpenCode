/**
 * Telephone numbers that an agent writes, held against those that it has read (docs/agents/telephone-numbers.md). Most people write a number as they dial it at
 * home, `0171 2345678`, and the service that sends the text message wants it with its country. Who puts a wrong country in front, or loses a digit on the way,
 * reaches somebody else, and nothing in a row of digits shows it.
 */
import { phoneOf } from '../other-writings/index.ts'
import { aboutPhone, atHomeIn, callingCodeOf } from './numbers.ts'
import { codeNamed, codesAround, opened } from './where.ts'

/**
 * `read`: it stands there as it is, or the country in front of it is the right one. `added`: it was read without a country, and nothing says that it is this
 * one. `other_country`: it was read with another one. `dropped`: it was read with a country, and now it has none. `nowhere`: it stands in nothing.
 */
export type PhoneReading = 'read' | 'added' | 'other_country' | 'dropped' | 'nowhere'
export interface HeldPhone {
  is: PhoneReading
  /** As it stands in what was read, for `added`, `other_country` and `dropped`. */
  read?: string
  /** What is meant most likely, written in the way of the number that was asked about. */
  near: string[]
}

/** Between two digits of one number. A new line never stands there. */
const BETWEEN = '[ \\u00a0\\u2009\\u202f().\\/\\-\\u2010-\\u2013\\u00b7]{1,3}'
const RUN = new RegExp(`[+(]{0,2}\\d(?:(?:${BETWEEN})?\\d){3,80}`, 'gu')
const MOST_NEAR = 3
const SHORTEST = 7
const LONGEST = 15

interface Run {
  /** Digits alone, and a `+` where one stands. */
  signs: string
  /** Before which of `signs` something stands between: there a number can begin or end. */
  breaks: ReadonlySet<number>
  /** From where until where it stands in the text, for each sign. */
  at: number[]
  text: number
}

export class ReadPhones {
  private readonly instructions: string
  private readonly home: string | null
  private readonly texts: string[]
  private runs: Run[] | null = null

  /** `instructions`: what the company has written for the agent. `home`: the country of a number that says none, by ISO 3166. */
  constructor(instructions: string, texts: readonly string[], home: string | null = null) {
    this.instructions = instructions
    this.home = home
    this.texts = [instructions, ...texts].filter((text) => /\p{Nd}/u.test(text)).map(opened)
  }

  /** `written`: one number, as the agent has given it. */
  holds(written: string): HeldPhone {
    const own = partsOf(written)
    const found = own.ways.flatMap(({ code, national }) => this.placesOf(national).map((place) => ({ ...place, asked: code, national })))
    const homes = this.home === null ? null : callingCodeOf(this.home)
    const same = found.filter(({ asked, code }) => code === asked)
    if (same.length > 0) {
      // it has no country here either, and what stands beside it says that it is not at home where such a number is taken to be
      const codes = own.ways.length > 1 || same[0]!.code !== null || homes === null ? [[]] : same.map(({ run, from }) => codesAround(this.texts[run.text]!, from))
      if (codes.some((all) => all.length === 0 || all.includes(homes!))) return { is: 'read', near: [] }
      return { is: 'dropped', read: same[0]!.read, near: [...new Set(codes.flat())].slice(0, MOST_NEAR).map((code) => `+${code}${same[0]!.national}`) }
    }

    const alone = found.filter((one) => one.code === null && one.asked !== null)
    if (alone.length > 0) {
      const around = alone.map((one) => ({ ...one, codes: codesAround(this.texts[one.run.text]!, one.from) }))
      const fits = around.find(({ asked, codes }) => codes.length === 0 ? asked === homes : codes.includes(asked!))
      if (fits) return { is: 'read', near: [] }
      // nothing beside it says another country, and what the company has written for the agent or anything that it has read speaks of this one
      if (around.some(({ asked, codes }) => codes.length === 0 && this.speaksOf(asked!))) return { is: 'read', near: [] }
      const [first] = around as [(typeof around)[number]]
      const meant = [...new Set(around.flatMap(({ codes }) => codes))]
      const near = (meant.length > 0 ? meant.map((code) => code + first.national) : homes === null ? [] : [homes + first.national]).filter((digits) => aboutPhone(digits) !== null)
      return { is: 'added', read: first.read, near: near.slice(0, MOST_NEAR).map((digits) => inWayOf(written, digits)) }
    }

    const abroad = found.filter((one) => one.code !== null)
    if (abroad.length > 0) {
      const { code, national, asked, read } = abroad[0]!
      if (asked === null && code === homes) return { is: 'read', near: [] }
      return { is: asked === null ? 'dropped' : 'other_country', read, near: [...new Set(abroad.map((one) => one.code! + national))].slice(0, MOST_NEAR).map((digits) => inWayOf(asked === null ? '+' : written, digits)) }
    }
    return { is: 'nowhere', near: this.near(written, own.ways, homes) }
  }

  /** Every place at which somebody has written these digits, as a number of their own. `code`: the country in front of it there. */
  private placesOf(national: string): Array<{ run: Run; from: number; code: string | null; read: string }> {
    if (national.length < 4) return []
    return this.allRuns().flatMap((run) => {
      const places = []
      for (let at = run.signs.indexOf(national); at !== -1; at = run.signs.indexOf(national, at + 1)) {
        const end = at + national.length
        if (end < run.signs.length && !run.breaks.has(end)) continue
        const before = frontOf(run, at)
        if (before === null) continue
        const from = run.at[before.start]!
        places.push({ run, from, code: before.code, read: this.asRead(run, before.start, end) })
      }
      return places
    })
  }

  private asRead({ text, at }: Run, start: number, end: number): string {
    const all = this.texts[text]!
    const read = all.slice(at[start]!, at[end - 1]! + 1)
    return /^[^(]*\)/u.test(read) && all[at[start]! - 1] === '(' ? `(${read}` : read
  }

  /** In the instructions as a rule, "put +43 in front of each number", or the name of the country in anything that it has read. */
  private speaksOf(code: string): boolean {
    return new RegExp(`(?:\\+|\\b00)\\s?${code}(?![\\d])`, 'u').test(this.instructions) || this.texts.some((text) => codeNamed(text, code))
  }

  /** Those that differ in one digit, or in two that have changed their places. */
  private near(written: string, ways: ReadonlyArray<{ code: string | null; national: string }>, homes: string | null): string[] {
    const found = new Map<string, { code: string | null; read: string }>()
    for (const run of this.allRuns()) {
      for (const read of numbersOf(run)) {
        if (read.national.length < SHORTEST - 1 || (found.get(read.national)?.code ?? null) !== null) continue
        if (ways.some(({ code, national }) => (code === null || read.code === null || code === read.code) && isOneOff(national, read.national))) found.set(read.national, { code: read.code, read: this.asRead(run, read.start, read.end) })
      }
    }
    return [...found].slice(0, MOST_NEAR).map(([national, { code, read }]) => {
      const country = code ?? homes
      return country === null || ways.every((way) => way.code === null) ? read : inWayOf(written, country + national)
    })
  }

  private allRuns(): Run[] {
    this.runs ??= this.texts.flatMap((text, index) => [...text.matchAll(RUN)].map((found) => runOf(found[0], found.index, index)))
    return this.runs
  }
}

function runOf(written: string, from: number, text: number): Run {
  const at: number[] = []
  const breaks = new Set<number>()
  let signs = ''
  let isApart = false
  for (let index = 0; index < written.length; index++) {
    const sign = written[index]!
    if (!/[\d+]/.test(sign)) {
      isApart = true
      continue
    }
    // `(0)` is for who dials it at home
    if (sign === '0' && written[index - 1] === '(' && written[index + 1] === ')' && /^\+/.test(signs)) continue
    if (isApart) breaks.add(signs.length)
    isApart = false
    signs += sign
    at.push(from + index)
  }
  return { signs, breaks, at, text }
}

/** What stands in front of the digits at `at`: nothing, a zero, or a country. Null: they are in the middle of another number. */
function frontOf({ signs, breaks }: Run, at: number): { start: number; code: string | null } | null {
  const begins = (index: number): boolean => index === 0 || breaks.has(index)
  const plus = signs.lastIndexOf('+', at)
  for (const [start, skip] of [...(plus === -1 ? [] : [[plus, 1] as const]), ...[at - 5, at - 4, at - 3, at - 6].filter((index) => index >= 0 && begins(index) && signs.startsWith('00', index)).map((index) => [index, 2] as const)]) {
    const between = signs.slice(start + skip, at)
    const code = between === '' ? null : phoneOf(`+${signs.slice(start + skip)}`).country
    if (code !== null && (between === code || between === `${code}0`)) return { start, code }
  }
  if (plus !== -1 && ![...breaks].some((index) => index > plus && index <= at)) return null
  if (signs[at - 1] === '0' && begins(at - 1)) return { start: at - 1, code: null }
  // `49 171 2345678`, and in one piece as the services for text messages write it
  for (const length of [1, 2, 3]) {
    const start = at - length
    if (start < 0 || !begins(start) || signs.length - start < 11) continue
    if (phoneOf(`+${signs.slice(start)}`).country === signs.slice(start, at)) return { start, code: signs.slice(start, at) }
  }
  return begins(at) ? { start: at, code: null } : null
}

/** A number can be meant in two ways when it says no `+`: `491712345678` has a country in front, and `13812345678` is a mobile telephone in China. */
function partsOf(written: string): { ways: Array<{ code: string | null; national: string }> } {
  const { country, national, hasZero } = phoneOf(written)
  if (country !== null) return { ways: [{ code: country, national }] }
  const digits = national
  const ways: Array<{ code: string | null; national: string }> = [{ code: null, national }]
  if (!hasZero && digits.length >= 11 && aboutPhone(digits) !== null) {
    const whole = phoneOf(`+${digits}`)
    ways.unshift({ code: whole.country, national: whole.national })
  }
  return { ways }
}

/** All numbers that a run can hold: from each place where one can begin to each where one can end. */
function numbersOf(run: Run): Array<{ start: number; end: number; code: string | null; national: string }> {
  const edges = [0, ...run.breaks, run.signs.length].filter((edge, index, all) => all.indexOf(edge) === index)
  if (edges.length > 14) return []
  return edges.flatMap((start, first) =>
    edges.slice(first + 1).flatMap((end) => {
      const signs = run.signs.slice(start, end)
      const count = signs.replace(/\D/g, '').length
      if (count < SHORTEST || count > LONGEST + 2 || signs.lastIndexOf('+') > 0) return []
      return partsOf(signs).ways.map(({ code, national }) => ({ start, end, code, national }))
    }),
  )
}

/** One digit is another one, is missing or is too many, or two beside each other have changed their places. */
function isOneOff(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false
  let from = 0
  while (from < a.length && a[from] === b[from]) from++
  const [restA, restB] = [a.slice(from), b.slice(from)]
  if (a.length !== b.length) return a.length > b.length ? restA.slice(1) === restB : restB.slice(1) === restA
  return restA.slice(1) === restB.slice(1) || (restA.slice(2) === restB.slice(2) && restA[0] === restB[1] && restA[1] === restB[0])
}

/** `digits` with its country, with the `+` or the two zeros that the other one has. */
const inWayOf = (written: string, digits: string): string => (/^\D*\+/.test(written) ? `+${digits}` : /^\D*00/.test(written) ? `00${digits}` : digits)

/** The whole number with its country, as digits alone. Null: it says none, and nobody knows where it is at home. */
export function wholePhone(written: string, home: string | null): string | null {
  const { country, national, hasZero } = phoneOf(written)
  if (country !== null) return aboutPhone(country + national) === null ? null : country + (country === '39' && hasZero ? '0' : '') + national
  const digits = written.replace(/\D/g, '')
  if (!hasZero && digits.length >= 11 && aboutPhone(digits) !== null) return digits
  return home === null ? null : atHomeIn(written, home)
}
