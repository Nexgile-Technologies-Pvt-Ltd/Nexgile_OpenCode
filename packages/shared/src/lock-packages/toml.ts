/**
 * TOML as far as the lock files of package managers and the files beside them use it (https://toml.io/en/v1.0.0): tables, lists of tables, strings of
 * all four kinds, lists and inline tables. Numbers, dates and truth values come back as their text or value. A line that cannot be read is left out:
 * these files are written by programs, and one odd line must not hide the packages of the others.
 */
type Table = Record<string, unknown>

export function parseToml(text: string): Table {
  const root: Table = Object.create(null) as Table
  let table = root
  const at = { i: 0 }
  while (at.i < text.length) {
    blank(text, at)
    if (at.i >= text.length) break
    const start = at.i
    if (text[at.i] === '[') {
      const isList = text[at.i + 1] === '['
      at.i += isList ? 2 : 1
      const keys = keysOf(text, at)
      if (keys.length > 0 && text.startsWith(isList ? ']]' : ']', at.i)) table = open(root, keys, isList) ?? (Object.create(null) as Table)
      toLineEnd(text, at)
      continue
    }
    const keys = keysOf(text, at)
    if (keys.length === 0 || text[at.i] !== '=') {
      at.i = Math.max(at.i, start)
      toLineEnd(text, at)
      continue
    }
    at.i++
    const value = valueOf(text, at, 0)
    if (value !== undefined) put(table, keys, value)
    toLineEnd(text, at)
  }
  return root
}

interface At {
  i: number
}

/** Over spaces, line ends and comments. */
function blank(text: string, at: At): void {
  for (;;) {
    const c = text[at.i]
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') at.i++
    else if (c === '#') toLineEnd(text, at)
    else return
  }
}

const spaces = (text: string, at: At): void => {
  while (text[at.i] === ' ' || text[at.i] === '\t') at.i++
}

function toLineEnd(text: string, at: At): void {
  const end = text.indexOf('\n', at.i)
  at.i = end < 0 ? text.length : end + 1
}

/** A key with its parts (`a."b.c".d`); empty when there is none. */
function keysOf(text: string, at: At): string[] {
  const keys: string[] = []
  for (;;) {
    spaces(text, at)
    const c = text[at.i]
    if (c === '"' || c === "'") {
      const key = stringOf(text, at)
      if (key === undefined) return []
      keys.push(key)
    } else {
      const start = at.i
      while (/[A-Za-z0-9_-]/.test(text[at.i] ?? '')) at.i++
      if (at.i === start) return []
      keys.push(text.slice(start, at.i))
    }
    spaces(text, at)
    if (text[at.i] !== '.') return keys
    at.i++
  }
}

const isTable = (value: unknown): value is Table => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The table that a heading opens; of a list of tables the newest one. */
function open(root: Table, keys: readonly string[], isList: boolean): Table | null {
  let table = root
  for (const [n, key] of keys.entries()) {
    const isLast = n === keys.length - 1
    if (isLast && isList) {
      const list = (table[key] ??= []) as unknown
      if (!Array.isArray(list)) return null
      const next = Object.create(null) as Table
      list.push(next)
      return next
    }
    const there = (table[key] ??= Object.create(null)) as unknown
    const next = Array.isArray(there) ? there.at(-1) : there
    if (!isTable(next)) return null
    table = next
  }
  return table
}

function put(table: Table, keys: readonly string[], value: unknown): void {
  let to = table
  for (const key of keys.slice(0, -1)) {
    const next = (to[key] ??= Object.create(null)) as unknown
    if (!isTable(next)) return
    to = next
  }
  to[keys.at(-1)!] = value
}

const DEEPEST = 20

function valueOf(text: string, at: At, depth: number): unknown {
  spaces(text, at)
  const c = text[at.i]
  if (c === undefined || depth > DEEPEST) return undefined
  if (c === '"' || c === "'") return stringOf(text, at)
  if (c === '[') {
    at.i++
    const list: unknown[] = []
    for (;;) {
      blank(text, at)
      if (text[at.i] === ']') {
        at.i++
        return list
      }
      const value = valueOf(text, at, depth + 1)
      if (value === undefined) return undefined
      list.push(value)
      blank(text, at)
      if (text[at.i] === ',') at.i++
      else if (text[at.i] !== ']') return undefined
    }
  }
  if (c === '{') {
    at.i++
    const table = Object.create(null) as Table
    for (;;) {
      blank(text, at)
      if (text[at.i] === '}') {
        at.i++
        return table
      }
      const keys = keysOf(text, at)
      if (keys.length === 0 || text[at.i] !== '=') return undefined
      at.i++
      const value = valueOf(text, at, depth + 1)
      if (value === undefined) return undefined
      put(table, keys, value)
      blank(text, at)
      if (text[at.i] === ',') at.i++
      else if (text[at.i] !== '}') return undefined
    }
  }
  const start = at.i
  while (at.i < text.length && !',]}#\n\r'.includes(text[at.i]!)) at.i++
  const word = text.slice(start, at.i).trim()
  if (word === '') return undefined
  return word === 'true' ? true : word === 'false' ? false : /^[+-]?\d[\d_]*$/.test(word) ? Number(word.replaceAll('_', '')) : word
}

const ESCAPES: Readonly<Record<string, string>> = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', e: '\x1b', '"': '"', '\\': '\\' }

function stringOf(text: string, at: At): string | undefined {
  const quote = text[at.i]!
  const isLong = text.startsWith(quote.repeat(3), at.i)
  at.i += isLong ? 3 : 1
  if (isLong && text[at.i] === '\r') at.i++
  if (isLong && text[at.i] === '\n') at.i++
  let out = ''
  let from = at.i
  while (at.i < text.length) {
    const c = text[at.i]!
    if (c === quote && (!isLong || text.startsWith(quote.repeat(3), at.i))) {
      out += text.slice(from, at.i)
      at.i += isLong ? 3 : 1
      // up to two quotes may stand before the closing three
      while (isLong && text[at.i] === quote) {
        out += quote
        at.i++
      }
      return out
    }
    if (c === '\n' && !isLong) return undefined
    if (c === '\\' && quote === '"') {
      out += text.slice(from, at.i)
      const next = text[at.i + 1] ?? ''
      if (next === 'u' || next === 'U') {
        const digits = text.slice(at.i + 2, at.i + (next === 'u' ? 6 : 10))
        const code = Number.parseInt(digits, 16)
        if (/^[0-9a-fA-F]+$/.test(digits) && code <= 0x10ffff) out += String.fromCodePoint(code)
        at.i += 2 + digits.length
      } else if (/\s/.test(next)) {
        at.i++
        while (/\s/.test(text[at.i] ?? '')) at.i++
      } else {
        out += ESCAPES[next] ?? next
        at.i += 2
      }
      from = at.i
      continue
    }
    at.i++
  }
  return undefined
}
