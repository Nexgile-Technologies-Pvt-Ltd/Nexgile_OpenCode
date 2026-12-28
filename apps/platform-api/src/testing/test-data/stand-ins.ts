/**
 * What stands in for a value that is replaced (OLD-8): made up, of the same shape, and nobody's. The same value gets the same
 * stand-in everywhere in a group of columns that belong together, so the rows of several tables still fit, and two values
 * never get the same one. No value of the original is ever a stand-in.
 *
 * - A name, a mail address (`example.test`), a street.
 * - A telephone number keeps its country and the way it is written; `000` behind the country is nobody's.
 * - An account number keeps its country and has right check digits, with a bank that does not exist. A card number has a right
 *   check digit and five zeros behind its first digit, where no bank gives cards out.
 * - A national number has the same signs and, on purpose, no right check digit: any right one can be somebody's.
 * - Anything else gets other digits for its digits and other letters for its letters. What stands before the first digit of all
 *   values of the group (`P-`) stays. When there are too few values of that length, one or more digits come behind.
 *
 * Which value got which is known only while the work runs. Nothing is worked out from the value: the stand-ins are drawn
 * by chance (`crypto`), so nobody can count back, not with the program either.
 */
import { randomFillSync } from 'node:crypto'
import { isNationalNumber, type PersonalDataKind } from '@nexgile/shared/personal-data'
import { FIRST_NAMES, ibanCheck, LAST_NAMES, madeEmail, STREETS, type MadeChance } from '@nexgile/shared/test-data'

/** Chance that nobody can guess. */
export class SecretChance implements MadeChance {
  private readonly pool = new Uint32Array(4096)
  private at = this.pool.length

  below(n: number): number {
    if (this.at === this.pool.length) {
      randomFillSync(this.pool)
      this.at = 0
    }
    return Math.floor((this.pool[this.at++]! / 4_294_967_296) * n)
  }

  between(from: number, to: number): number {
    return from + this.below(to - from + 1)
  }

  pick<T>(list: readonly T[]): T {
    return list[this.below(list.length)]!
  }
}

/** A value as it is compared with others: without the spaces around it, small and large letters alike. */
export const sameValue = (value: string): string => value.trim().toLowerCase()

/**
 * Values that were seen, in some bytes each: it never says no for one that was, and yes for one in some thousands that was not.
 * A stand-in that is refused without need costs another try only.
 */
export class SeenValues {
  private readonly bits: Uint32Array
  private readonly mask: number

  constructor(expected: number) {
    const size = Math.max(1024, 2 ** Math.ceil(Math.log2(Math.max(1, expected) * 16)))
    this.bits = new Uint32Array(size / 32)
    this.mask = size - 1
  }

  private places(value: string): number[] {
    const [a, b] = [Bun.hash.xxHash32(value, 1), Bun.hash.xxHash32(value, 2) | 1]
    return [0, 1, 2, 3, 4].map((i) => ((a + Math.imul(i, b)) >>> 0) & this.mask)
  }

  add(value: string): void {
    for (const at of this.places(value)) this.bits[at >>> 5]! |= 1 << (at & 31)
  }

  has(value: string): boolean {
    return this.places(value).every((at) => (this.bits[at >>> 5]! & (1 << (at & 31))) !== 0)
  }
}

// ── one stand-in ────────────────────────────────────────────────────────────

type Kind = PersonalDataKind | 'other'
const DIGIT = /\d/
/** Tries before a stand-in gets longer. */
const TRIES = 12
const ROOM = 4096

/** The digits of `value`, one after another, as `next` gives them; everything else stays. */
const withDigits = (value: string, next: (index: number, digit: string) => string): string => {
  let index = 0
  return value.replace(/\d/g, (digit) => next(index++, digit))
}

/** Other digits and letters of the same shape, behind the first `kept` signs; no zero in front where none was. */
function sameShape(value: string, chance: MadeChance, kept: number, longer: number): string {
  const signs = Array.from(value)
  let isFirstDigit = true
  const out = signs.map((sign, i) => {
    if (i < kept) return sign
    if (DIGIT.test(sign)) {
      const digit = isFirstDigit && sign !== '0' ? chance.between(1, 9) : chance.below(10)
      isFirstDigit = false
      return String(digit)
    }
    if (/\p{Lu}/u.test(sign)) return String.fromCharCode(65 + chance.below(26))
    return /\p{L}/u.test(sign) ? String.fromCharCode(97 + chance.below(26)) : sign
  })
  if (longer === 0) return out.join('')
  const last = out.findLastIndex((sign, i) => i >= kept && /[\p{L}\d]/u.test(sign))
  const isWord = last >= 0 && !DIGIT.test(out[last]!) && !signs.some((sign) => DIGIT.test(sign))
  out.splice(last < 0 ? out.length : last + 1, 0, ...Array.from({ length: longer }, () => (isWord ? String.fromCharCode(97 + chance.below(26)) : String(chance.below(10)))))
  return out.join('')
}

/** `ANNA SCHMIDT` is written in large letters, `schmidt` in small ones. */
const inCaseOf = (like: string, text: string): string => (like === like.toLowerCase() && like !== like.toUpperCase() ? text.toLowerCase() : like === like.toUpperCase() && /\p{Lu}{2}/u.test(like) ? text.toUpperCase() : text)

function name(value: string, chance: MadeChance, isFirst: boolean, longer: number): string {
  const lastFirst = value.includes(',')
  if (!/\s/.test(value.trim())) return inCaseOf(value, Array.from({ length: longer + 1 }, () => chance.pick(isFirst ? FIRST_NAMES : LAST_NAMES)).join('-'))
  const middle = Array.from({ length: longer }, () => ` ${String.fromCharCode(65 + chance.below(26))}.`).join('')
  const [first, last] = [`${chance.pick(FIRST_NAMES)}${middle}`, chance.pick(LAST_NAMES)]
  return inCaseOf(value, lastFirst ? `${last}, ${first}` : `${first} ${last}`)
}

const TWO_DIGIT_COUNTRIES = /^(?:2[07]|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58])/
function phone(value: string, chance: MadeChance, longer: number): string {
  const digits = value.replace(/\D/g, '')
  const isAbroad = /^\s*\(?(?:\+|00)/.test(value)
  const zeros = isAbroad && !value.includes('+') ? 2 : 0
  const number = digits.slice(zeros)
  const kept = isAbroad ? zeros + (/^[17]/.test(number) ? 1 : TWO_DIGIT_COUNTRIES.test(number) ? 2 : 3) : digits.startsWith('0') ? 1 : 0
  return withDigits(value, (i, digit) => (i < kept ? digit : i < kept + 3 ? '0' : String(chance.below(10)))) + Array.from({ length: longer }, () => chance.below(10)).join('')
}

function iban(value: string, chance: MadeChance): string {
  const plain = value.replace(/[^\p{L}\d]/gu, '').toUpperCase()
  const [country, rest] = [plain.slice(0, 2), plain.slice(4)]
  const free = Math.max(0, rest.length - 10)
  const made = Array.from(rest, (sign, i) => (i < free ? (DIGIT.test(sign) ? '0' : 'X') : DIGIT.test(sign) ? String(chance.below(10)) : String.fromCharCode(65 + chance.below(26)))).join('')
  const all = `${country}${ibanCheck(country, made)}${made}`
  let at = 0
  return value.replace(/[\p{L}\d]/gu, () => all[at++] ?? '')
}

/** The digit that makes `digits` a card number (Luhn). */
function cardCheck(digits: string): string {
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    const digit = Number(digits[digits.length - 1 - i])
    sum += i % 2 === 1 ? digit : digit * 2 > 9 ? digit * 2 - 9 : digit * 2
  }
  return String((10 - (sum % 10)) % 10)
}
function card(value: string, chance: MadeChance): string {
  const digits = value.replace(/\D/g, '')
  const made = `${digits[0]}00000${Array.from({ length: Math.max(0, digits.length - 7) }, () => chance.below(10)).join('')}`
  const all = `${made}${cardCheck(made)}`
  return withDigits(value, (i) => all[i] ?? '0')
}

function nationalNumber(value: string, chance: MadeChance, longer: number): string {
  let made = sameShape(value, chance, 0, longer)
  while (isNationalNumber(made)) made = sameShape(value, chance, 0, longer)
  return made
}

/** The nets that are kept for examples (RFC 5737, RFC 3849), then the ones that no address of the internet is in. */
function ipAddress(value: string, chance: MadeChance, longer: number): string {
  if (value.includes(':')) return `2001:db8:${Array.from({ length: 6 }, () => chance.below(65_536).toString(16)).join(':')}`
  return longer === 0 ? `${chance.pick(['192.0.2', '198.51.100', '203.0.113'])}.${chance.between(1, 254)}` : `10.${chance.below(256)}.${chance.below(256)}.${chance.between(1, 254)}`
}

function address(value: string, chance: MadeChance, longer: number): string {
  const [street, number] = [chance.pick(STREETS), chance.between(1, 10 ** (longer + 2) - 1)]
  const first = /^\s*\d+\p{L}?,?\s/u.test(value) ? `${number} ${street}` : `${street} ${number}`
  const rest = value.includes(',') || value.includes('\n') ? value.slice(value.search(/[,\n]/)) : ''
  return inCaseOf(value, first + sameShape(rest, chance, 0, 0))
}

// ── a group of columns ──────────────────────────────────────────────────────

export interface StandInsOptions {
  kind: PersonalDataKind | null
  /** Of names in one word: first names, by the heading. */
  isFirstName?: boolean
  /** How many signs at the start of every value stay (`startOf`). */
  kept?: number
  /** All values of the original that are not to be seen again, as `sameValue` writes them. */
  originals: Pick<SeenValues, 'has'>
  chance?: MadeChance
}

/** The stand-ins of one group of columns: ask `of` for each value. */
export class StandIns {
  private readonly given = new Map<string, string>()
  /** The stand-ins that were given, and how many it has room for: a set of a million texts would take a hundred MB more. */
  private used = new SeenValues(ROOM)
  private room = ROOM
  private readonly chance: MadeChance
  /** So many signs more were needed for the last value: the next one of that length needs them too. */
  private readonly longerAt = new Map<number, number>()

  constructor(private readonly options: StandInsOptions) {
    this.chance = options.chance ?? new SecretChance()
  }

  of(value: string): string {
    if (value.trim() === '') return value
    const known = this.given.get(value)
    if (known !== undefined) return known
    const kind: Kind = this.options.kind ?? 'other'
    let longer = this.longerAt.get(value.length) ?? 0
    for (let tries = 1; ; tries++) {
      const made = this.make(kind, value, longer)
      const same = sameValue(made)
      if (!this.options.originals.has(same) && !this.used.has(same)) {
        this.give(value, made, same)
        return made
      }
      if (tries % TRIES === 0) this.longerAt.set(value.length, (longer += 1))
    }
  }

  private give(value: string, made: string, same: string): void {
    this.given.set(value, made)
    if (this.given.size > this.room) {
      this.room *= 4
      this.used = new SeenValues(this.room)
      for (const one of this.given.values()) this.used.add(sameValue(one))
    }
    this.used.add(same)
  }

  private make(kind: Kind, value: string, longer: number): string {
    const { chance } = this
    // a value that has not the shape of its kind (`n/a`, `unknown`) or that must be longer than its kind can be
    if (kind === 'email' && value.includes('@')) return madeEmail(name('A B', chance, false, 0), this.given.size + 1 + longer)
    if (kind === 'person_name' && /\p{L}/u.test(value)) return name(value, chance, this.options.isFirstName === true, longer)
    if (kind === 'phone' && value.replace(/\D/g, '').length >= 7) return phone(value, chance, longer)
    if (kind === 'iban' && longer < 3 && /^\p{L}{2}\d{2}/u.test(value.replace(/[^\p{L}\d]/gu, '')) && value.length >= 15) return iban(value, chance)
    if (kind === 'card' && longer < 3 && value.replace(/\D/g, '').length >= 12) return card(value, chance)
    if (kind === 'national_id') return nationalNumber(value, chance, longer)
    if (kind === 'ip_address' && /[.:]/.test(value)) return ipAddress(value, chance, longer)
    if (kind === 'address' && /\d/.test(value)) return address(value, chance, longer)
    return sameShape(value, chance, this.options.kept ?? 0, longer)
  }
}

/** How many signs every value starts with, up to the first digit: the `P-` of `P-061`. None when a value is nothing but them. */
export function startOf(values: Iterable<string>): number {
  let start: string | null = null
  let shortest = Infinity
  for (const value of values) {
    if (value === '') continue
    shortest = Math.min(shortest, value.length)
    start ??= /^\D*/.exec(value)![0]
    while (!value.startsWith(start)) start = start.slice(0, -1)
    if (start === '') return 0
  }
  return start !== null && start.length < shortest && start.length <= 12 ? Array.from(start).length : 0
}
