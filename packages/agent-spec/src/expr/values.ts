/** The values of an expression while it is evaluated, and the way from JSON to them and back. */
import { parseDay, parseMoment } from './dates.ts'
import { compare, exactOfJsonNumber, isWhole, parseExact, writeExact } from './number.ts'
import type { Exact } from './number.ts'
import { sayType } from './types.ts'
import type { ExprType } from './types.ts'

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

export type Value =
  | { kind: 'text'; text: string }
  | { kind: 'number'; number: Exact }
  | { kind: 'money'; number: Exact; currency: string }
  | { kind: 'boolean'; is: boolean }
  | { kind: 'date'; day: number; text: string }
  | { kind: 'time'; at: bigint; text: string }
  /** The items stay JSON until they are looked at. */
  | { kind: 'list'; items: readonly unknown[]; of: ExprType }
  | { kind: 'other'; json: unknown }

export type Read = { ok: true; value: Value } | { ok: false; message: string }

export const isMissing = (json: unknown): json is null | undefined => json === null || json === undefined

/** A field of an object of JSON. Only what the object itself holds: `constructor` and `__proto__` of JavaScript are not there. */
export function fieldOf(json: unknown, name: string): unknown {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return undefined
  return Object.hasOwn(json, name) ? (json as Record<string, unknown>)[name] : undefined
}

function sayJson(json: unknown): string {
  if (isMissing(json)) return 'missing'
  if (Array.isArray(json)) return 'a list'
  if (typeof json === 'string') return 'a text'
  if (typeof json === 'number') return 'a number'
  if (typeof json === 'boolean') return 'true or false'
  return 'an object'
}

const good = (value: Value): Read => ({ ok: true, value })

/** Reads JSON as the type that the package names. Nothing is converted from one type to another; the message never holds the value itself. */
export function readValue(json: unknown, type: ExprType): Read {
  const wrong = (hint = ''): Read => ({ ok: false, message: `should be ${sayType(type)} and is ${sayJson(json)}${hint}` })
  switch (type.kind) {
    case 'text': return typeof json === 'string' ? good({ kind: 'text', text: json }) : wrong()
    case 'boolean': return typeof json === 'boolean' ? good({ kind: 'boolean', is: json }) : wrong()
    case 'whole':
    case 'decimal': {
      const number = readNumber(json)
      if (!number) return wrong(typeof json === 'string' ? ' that is not written like 5000.00' : typeof json === 'number' ? ' that JSON cannot hold exactly' : '')
      return type.kind === 'whole' && !isWhole(number) ? wrong(' with digits after the point') : good({ kind: 'number', number })
    }
    case 'money': {
      const isPlain = typeof json === 'string'
      const amount = isPlain ? json : fieldOf(json, 'amount')
      const currency = isPlain ? type.currency : fieldOf(json, 'currency')
      if (typeof amount !== 'string' || typeof currency !== 'string') return wrong(isPlain ? ' without a currency' : typeof json === 'object' ? ' without "amount" and "currency" as texts' : '')
      const number = parseExact(amount)
      if (!number) return wrong(' whose amount is not written like 5000.00')
      if (type.currency !== null && type.currency !== currency) return { ok: false, message: `should be ${sayType(type)} and is in another currency` }
      return good({ kind: 'money', number, currency })
    }
    case 'date': {
      const day = typeof json === 'string' ? parseDay(json) : null
      return day === null ? wrong(typeof json === 'string' ? ' that is not a day like 2027-03-31' : '') : good({ kind: 'date', day, text: json as string })
    }
    case 'time': {
      const at = typeof json === 'string' ? parseMoment(json) : null
      return at === null ? wrong(typeof json === 'string' ? ' that is not a time with its zone, like 2027-03-31T09:30:00Z' : '') : good({ kind: 'time', at, text: json as string })
    }
    case 'list': return Array.isArray(json) ? good({ kind: 'list', items: json, of: type.of }) : wrong()
    case 'object': return typeof json === 'object' && json !== null && !Array.isArray(json) ? good({ kind: 'other', json }) : wrong()
    case 'unknown': return good({ kind: 'other', json })
  }
}

function readNumber(json: unknown): Exact | null {
  return typeof json === 'number' ? exactOfJsonNumber(json) : typeof json === 'string' ? parseExact(json) : null
}

export type Written = { ok: true; json: Json } | { ok: false; code: 'endless_number' | 'too_large'; message: string }

/** The value as JSON: a number with digits after the point and an amount as text, a whole number as a number. */
export function writeValue(value: Value, type: ExprType): Written {
  switch (value.kind) {
    case 'text': return { ok: true, json: value.text }
    case 'boolean': return { ok: true, json: value.is }
    case 'date':
    case 'time': return { ok: true, json: value.text }
    case 'list': return { ok: true, json: value.items as Json[] }
    case 'other': return { ok: true, json: value.json as Json }
    case 'number':
    case 'money': {
      const written = writeExact(value.number)
      if ('problem' in written) {
        return written.problem === 'endless'
          ? { ok: false, code: 'endless_number', message: 'The result has digits without an end. Say how many are wanted: round(…, 2).' }
          : { ok: false, code: 'too_large', message: 'The result has too many digits.' }
      }
      if (value.kind === 'money') return { ok: true, json: { amount: written.text, currency: value.currency } }
      if (type.kind !== 'whole') return { ok: true, json: written.text }
      const whole = Number(written.text)
      return Number.isSafeInteger(whole)
        ? { ok: true, json: whole }
        : { ok: false, code: 'too_large', message: 'The result is too large for a whole number in JSON. Write decimal(…) around it.' }
    }
  }
}

/** Texts are the same when a reader sees the same: "é" as one character or as two. Most texts need no work for that. */
export function normal(text: string): string {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) >= 0x300) return text.normalize('NFC')
  return text
}

/** Below zero, zero or above zero. Null when the two cannot be ordered: two currencies, or two kinds of values. */
export function order(a: Value, b: Value): number | null {
  if (a.kind === 'money' && b.kind === 'money') return a.currency === b.currency ? compare(a.number, b.number) : null
  if ((a.kind === 'number' || a.kind === 'money') && (b.kind === 'number' || b.kind === 'money')) return compare(a.number, b.number)
  if (a.kind === 'date' && b.kind === 'date') return a.day - b.day
  if (a.kind === 'time' && b.kind === 'time') return a.at < b.at ? -1 : a.at > b.at ? 1 : 0
  return null
}

export function isSame(a: Value, b: Value): boolean | null {
  if (a.kind === 'text' && b.kind === 'text') return a.text === b.text || normal(a.text) === normal(b.text)
  if (a.kind === 'boolean' && b.kind === 'boolean') return a.is === b.is
  const ordered = order(a, b)
  return ordered === null ? null : ordered === 0
}
