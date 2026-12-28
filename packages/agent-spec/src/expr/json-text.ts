/**
 * Reads a text of JSON. JSON.parse would lose what an amount needs: `12.50` becomes 12.5 there, and a long number another one. Here a number
 * with digits after the point is the text "12.50", as an amount is everywhere in a package. And a text that is no JSON is told with its line
 * and its character, in the same words on every machine.
 */
import { parseExact } from './number.ts'
import type { Json } from './values.ts'

/** JSON inside JSON goes this deep. */
const MAX_DEPTH = 100

export type ReadText<T> = { ok: true; value: T } | { ok: false; why: string }

class NoJson extends Error {}

/** `line 3, character 12`: the place in a text, counted from 1. */
export function placeInText(text: string, at: number): string {
  const before = text.slice(0, at)
  const line = before.split(/\r\n|\r|\n/)
  return `line ${line.length}, character ${line.at(-1)!.length + 1}`
}

export function readJsonText(text: string): ReadText<Json> {
  let at = text.startsWith('\ufeff') ? 1 : 0
  const fail = (what: string, place = at): never => {
    throw new NoJson(`${place >= text.length ? 'at its end' : `in ${placeInText(text, place)}`} ${what}`)
  }
  const blank = () => {
    while (at < text.length && (text[at] === ' ' || text[at] === '\n' || text[at] === '\r' || text[at] === '\t')) at++
  }
  const readText = (): string => {
    const start = at++
    let value = ''
    for (let from = at; ; ) {
      const sign = text.charCodeAt(at)
      if (Number.isNaN(sign)) return fail('a text begins with " and does not end', start)
      if (sign < 0x20) return fail('a line break or a tab stands in a text. Write it as \\n or \\t')
      if (sign === 0x22) {
        value += text.slice(from, at++)
        return value
      }
      if (sign !== 0x5c) {
        at++
        continue
      }
      value += text.slice(from, at)
      const next = text[at + 1] ?? ''
      const plain = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' }[next]
      if (plain !== undefined) {
        value += plain
        at += 2
      } else if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(text.slice(at + 2, at + 6))) {
        value += String.fromCharCode(parseInt(text.slice(at + 2, at + 6), 16))
        at += 6
      } else return fail('a \\ stands before a sign that it does not go with')
      from = at
    }
  }
  const readNumber = (): Json => {
    const pattern = /-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d{1,4})?/y
    pattern.lastIndex = at
    const [written, , after, power] = pattern.exec(text) ?? fail('a value is expected')
    if (/[\w.]/.test(text[at + written.length] ?? '')) return fail('a number is not written as JSON writes it')
    const plain = power === undefined ? written : withoutPower(written)
    if (plain === null || !parseExact(plain)) return fail('a number has too many digits')
    at += written.length
    return after === undefined && !plain.includes('.') && Number.isSafeInteger(Number(plain)) ? Number(plain) + 0 : plain
  }
  const read = (depth: number): Json => {
    blank()
    const sign = text[at]
    if (sign === '"') return readText()
    if (sign === '{' || sign === '[') {
      if (depth >= MAX_DEPTH) return fail(`the values go more than ${MAX_DEPTH} deep into each other`)
      const end = sign === '{' ? '}' : ']'
      const items: Json[] = []
      const fields = new Map<string, Json>()
      at++
      blank()
      if (text[at] === end) at++
      else {
        for (;;) {
          if (sign === '[') items.push(read(depth + 1))
          else {
            blank()
            if (text[at] !== '"') return fail('the name of a field in double quotes is expected')
            const start = at
            const name = readText()
            if (fields.has(name)) return fail('a field is there twice in the same object', start)
            blank()
            if (text[at] !== ':') return fail('a : is expected')
            at++
            fields.set(name, read(depth + 1))
          }
          blank()
          if (text[at] === end) break
          if (text[at] !== ',') return fail(`a comma or ${end} is expected`)
          at++
        }
        at++
      }
      return sign === '[' ? items : Object.fromEntries(fields)
    }
    for (const [word, value] of [['true', true], ['false', false], ['null', null]] as const) {
      if (!text.startsWith(word, at)) continue
      at += word.length
      return value
    }
    return readNumber()
  }
  try {
    const value = read(0)
    blank()
    if (at < text.length) fail('the JSON is over, and something follows')
    return { ok: true, value }
  } catch (error) {
    if (error instanceof NoJson) return { ok: false, why: error.message }
    throw error
  }
}

/** `1.25e3` as `1250`. Null when it needs more digits than a number may have. */
function withoutPower(written: string): string | null {
  const [, minus = '', before = '', after = '', power = '0'] = /^(-?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(written)!
  const shift = Number(power)
  if (Math.abs(shift) > 60) return null
  const digits = `${'0'.repeat(Math.max(0, -shift))}${before}${after}${'0'.repeat(Math.max(0, shift - after.length))}`
  const point = before.length + Math.max(0, -shift) + shift
  const [whole, rest] = [digits.slice(0, point).replace(/^0+(?=\d)/, ''), digits.slice(point)]
  return `${minus}${whole}${rest === '' ? '' : `.${rest}`}`
}
