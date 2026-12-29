/**
 * The texts and names of a source file, for finding the addresses it calls (IMP-4): a rough reader that works for every
 * language of the index. It knows comments, quotes and the ways a text holds a value (`${id}`, `{id}`, `#{id}`, `%s`),
 * nothing else of a language. A quote that it takes for the wrong one costs the rest of a line, never of the file.
 */
import { fileTypeOf } from '../file-types.ts'
import { fileExtension } from '../symbols.ts'

/**
 * A piece of a text: words as written, a value the text names (`code`), or one that comes from outside it: the `index`th
 * of a format's values. `colon` and `angle` say that it was written as `:id` or `<id>`, as servers write their routes;
 * `braces` as `{id}`, which is a name of the program in some languages only.
 */
export type TextPart = string | { code: string; style?: 'colon' | 'angle' | 'braces' } | { index: number | null }

export type Token =
  | { kind: 'text'; parts: TextPart[]; at: number; end: number }
  /** A name with what it belongs to: `process.env`, `this.client.get`; with a dot in front where it goes on after a bracket. */
  | { kind: 'name'; text: string; at: number; end: number }
  | { kind: 'number'; text: string; at: number; end: number }
  | { kind: 'sign'; text: string; at: number; end: number }

export interface Syntax {
  language: string
  /** What puts two texts together. */
  join: ReadonlySet<string>
  comments: readonly string[]
  hasBlockComments: boolean
  /** `'` holds one character only. */
  hasCharacters: boolean
  /** A backtick holds a text. */
  hasBackticks: boolean
  /** `.` puts texts together, so it is no part of a name. */
  joinsWithDot: boolean
  hasPatterns: boolean
  /** A word needs no quotes, and ends at a space: `curl $BASE/orders/42`. */
  hasBareWords: boolean
}

const HASH: ReadonlySet<string> = new Set(['Python', 'Ruby', 'Perl', 'Shell', 'PowerShell', 'R', 'Julia', 'Elixir', 'Nim', 'PHP'])
const NO_SLASHES: ReadonlySet<string> = new Set(['Python', 'Ruby', 'Perl', 'Shell', 'PowerShell', 'R', 'Julia', 'Elixir', 'Nim', 'Erlang', 'Clojure', 'Haskell', 'Lua', 'Visual Basic', 'Visual Basic 6', 'Windows batch'])
const CHARACTERS: ReadonlySet<string> = new Set(['Java', 'Kotlin', 'C#', 'Go', 'Rust', 'C', 'C++', 'Scala', 'Haskell', 'F#', 'Apex or Visual Basic 6'])
const BARE_WORDS: ReadonlySet<string> = new Set(['Shell', 'PowerShell', 'Windows batch', 'Dockerfile', 'Make'])
const JOINS: Readonly<Record<string, readonly string[]>> = {
  PHP: ['.'],
  Perl: ['.'],
  'Visual Basic': ['&', '+'],
  'Visual Basic 6': ['&', '+'],
  Elixir: ['<>'],
  Haskell: ['<>', '++'],
  Lua: ['..'],
  ABAP: ['&&', '&'],
  'PL/SQL': ['||'],
  SQL: ['||'],
}

export function syntaxOf(path: string): Syntax {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  const type = fileTypeOf(name, fileExtension(name))
  const language = type?.language ?? ''
  const isBasic = language.startsWith('Visual Basic')
  const comments = [...(HASH.has(language) ? ['#'] : []), ...(NO_SLASHES.has(language) ? [] : ['//']), ...(language === 'Lua' || language === 'Haskell' ? ['--'] : []), ...(isBasic ? ["'"] : [])]
  return {
    language,
    join: new Set(JOINS[language] ?? ['+']),
    comments,
    hasBlockComments: !NO_SLASHES.has(language),
    hasCharacters: CHARACTERS.has(language),
    hasBackticks: /^(?:TypeScript|JavaScript|Vue|Svelte|Astro|Go|HTML)$/.test(language),
    joinsWithDot: language === 'PHP' || language === 'Perl',
    hasPatterns: /^(?:TypeScript|JavaScript|Vue|Svelte|Astro)$/.test(language),
    hasBareWords: BARE_WORDS.has(language),
  }
}

/** A value in a text, in the ways languages write it. `%2F` is a character of an address, no value. */
const HOLE =
  /\$\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}|#\{([^{}]*)\}|\$\(([^()]*)\)|\\\(([^()]*)\)|\{\{\s*(?!\s)((?:[^{}]*[^{}\s])?)\s*\}\}|\{([^{}]*)\}|%(?:(\d+)\$)?[sdvi@](?![A-Za-z0-9])|%\((\w+)\)s|\$([A-Za-z_]\w*(?:(?:->|\.)[A-Za-z_]\w*)*|\d)|<(?:[a-z_]+:)?([A-Za-z_]\w*)>|(?<=^|\/):([A-Za-z_]\w*)\??/g

/** A text as written, cut where it holds a value. */
export function partsOf(text: string): TextPart[] {
  if (!/[$#%{<:\\]/.test(text)) return [text]
  const parts: TextPart[] = []
  let from = 0
  let nth = 0
  for (const m of text.matchAll(HOLE)) {
    if (m.index > from) parts.push(text.slice(from, m.index))
    from = m.index + m[0].length
    const code = m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? m[6]
    if (m[10] !== undefined) parts.push({ code: m[10], style: 'angle' })
    else if (m[11] !== undefined) parts.push({ code: m[11], style: 'colon' })
    else if (m[8] !== undefined || m[9] !== undefined) parts.push({ code: (m[8] ?? m[9])! })
    else if (code === undefined) parts.push({ index: m[7] === undefined ? nth++ : Number(m[7]) - 1 })
    else if (/^\d*(?::[^}]*)?$/.test(code)) parts.push({ index: /^\d/.test(code) ? Number.parseInt(code, 10) : nth++ })
    else if (m[6] !== undefined && !code.startsWith('$')) parts.push({ code, style: 'braces' })
    else parts.push({ code })
  }
  if (from < text.length) parts.push(text.slice(from))
  return parts
}

/** Files are read up to here: what is longer is made by a tool, and its addresses stand in what it was made from. */
export const MAX_SOURCE_CHARS = 2_000_000

const NAME = /[A-Za-z_$@][\w$]*(?:(?:\?\.|!\.|\.|->|::)[A-Za-z_$][\w$]*)*/y
const NAME_WITHOUT_DOTS = /[A-Za-z_$@][\w$]*(?:(?:->|::)[A-Za-z_$][\w$]*)*/y
const FOLLOWING_NAME = /(?:\?\.|!\.|\.|->|::)\s*[A-Za-z_$][\w$]*/y
const NUMBER = /\d[\w.]*/y
const LONG_SIGNS: ReadonlySet<string> = new Set(['=>', '||', '??', '&&', '::', ':=', '->', '..', '<>', '++', '==', '!=', '<=', '>='])
/** After one of these a `/` starts a pattern, not a division. */
const BEFORE_PATTERN = /[(,=:[!&|?{};+]$|^(?:return|case|typeof)$/

/** The end of a quoted text that starts at `from` (after its quote), and its words; it ends with its line. */
function quoted(source: string, from: number, quote: string, manyLines: boolean, isVerbatim: boolean): { text: string; end: number } {
  let text = ''
  let i = from
  while (i < source.length) {
    if (source.startsWith(quote, i)) {
      if (isVerbatim && source.startsWith(quote + quote, i)) {
        text += quote
        i += 2 * quote.length
        continue
      }
      return { text, end: i + quote.length }
    }
    const c = source[i]!
    if (c === '\n' && !manyLines) return { text, end: i }
    // `\(id)` is a value (Swift): its backslash stays
    if (c === '\\' && !isVerbatim && source[i + 1] !== '(') {
      const next = source[i + 1] ?? ''
      text += next === 'n' || next === 't' || next === 'r' || next === '\n' ? ' ' : next
      i += 2
      continue
    }
    text += c
    i++
  }
  return { text, end: i }
}

/**
 * A whole address on a command line, whose start needs no quotes: `http://host/orders/42`, `$BASE/orders/"$ID"`,
 * `"$BASE"/orders`. Null for every other word: a path, an option, a text in quotes.
 */
function bareAddress(source: string, from: number): { text: string; end: number } | null {
  if (!BARE_ADDRESS.test(source.slice(from, from + 200))) return null
  let text = ''
  let i = from
  while (i < source.length) {
    const c = source[i]!
    if (/[\s;|&<>()]/.test(c)) break
    if (c === '"' || c === "'") {
      const part = quoted(source, i + 1, c, false, c === "'")
      text += part.text
      i = part.end
      continue
    }
    // a value, with what stands in its brackets: `$(cat id)`, `${ID:-1}`
    const value = c === '$' ? /^\$(?:\([^()\n]*\)|\{[^{}\n]*\})/.exec(source.slice(i, i + 300)) : null
    if (value) {
      text += value[0]
      i += value[0].length
      continue
    }
    if (c === '\\') {
      if (source[i + 1] === '\n' || source[i + 1] === '\r') break
      text += source[i + 1] ?? ''
      i += 2
      continue
    }
    text += c
    i++
  }
  // %BASE% of Windows, as the other languages write a value
  return { text: text.replace(/%([A-Za-z_]\w*)%/g, '${$1}'), end: i }
}
const BARE_ADDRESS = /^(?:https?:\/\/|(?:\$(?:\w+|\{[^{}\s]*\}|\([^()\n]*\))|"\$(?:\w+|\{[^{}\s]*\})"|%\w+%)\/[\w$"%])/

export function tokensOf(source: string, syntax: Syntax): Token[] {
  const tokens: Token[] = []
  const end = Math.min(source.length, MAX_SOURCE_CHARS)
  const commentStarts = new Set(syntax.comments.map(s => s[0]!))
  const namePattern = syntax.joinsWithDot ? NAME_WITHOUT_DOTS : NAME
  let i = 0
  const text = (words: string, at: number, to: number) => tokens.push({ kind: 'text', parts: partsOf(words), at, end: to })
  const match = (pattern: RegExp): string | null => {
    pattern.lastIndex = i
    return pattern.exec(source)?.[0] ?? null
  }
  const name = (words: string) => {
    tokens.push({ kind: 'name', text: /[?!>:\s]/.test(words) ? words.replace(/\?\.|!\.|->|::/g, '.').replace(/\s+/g, '') : words, at: i, end: i + words.length })
    i += words.length
  }
  while (i < end) {
    const code = source.charCodeAt(i)
    if (code <= 32) {
      i++
      continue
    }
    const c = source[i]!
    if (syntax.hasBareWords && (i === 0 || /[\s=(]/.test(source[i - 1]!))) {
      const address = bareAddress(source, i)
      if (address) {
        text(address.text, i, address.end)
        i = address.end
        continue
      }
    }
    if ((code >= 97 && code <= 122) || (code >= 65 && code <= 90) || c === '_' || c === '$' || c === '@') {
      // C#'s and Python's letters before a quote belong to the text: `$"…"`, `f'…'`
      const next = source[i + 1]
      if (next === '"' || next === "'" || ((next === '@' || next === '$' || /[a-zA-Z]/.test(next ?? '')) && (source[i + 2] === '"' || source[i + 2] === "'"))) {
        const prefix = /^(?:\$@|@\$|[$@]|[fFrRbBuU]{1,2})(?=["'])/.exec(source.slice(i, i + 3))
        if (prefix) {
          i += prefix[0].length
          continue
        }
      }
      const words = match(namePattern)
      if (words !== null) {
        name(words)
        continue
      }
    }
    if (commentStarts.has(c) && syntax.comments.some(s => source.startsWith(s, i)) && !(c === '#' && source[i + 1] === '[')) {
      const newLine = source.indexOf('\n', i)
      i = newLine < 0 ? end : newLine
      continue
    }
    if (c === '/' || c === '<') {
      const block = syntax.hasBlockComments && source.startsWith('/*', i) ? '*/' : source.startsWith('<!--', i) ? '-->' : null
      if (block) {
        const close = source.indexOf(block, i + 2)
        i = close < 0 ? end : close + block.length
        continue
      }
    }
    if (c === '"' || c === "'" || c === '`') {
      const long = c !== '`' && source.startsWith(c.repeat(3), i) ? c.repeat(3) : null
      if (long) {
        const { text: words, end: to } = quoted(source, i + 3, long, true, false)
        text(words.trim(), i, to)
        i = to
        continue
      }
      if (c === '"' || (c === "'" && !syntax.hasCharacters) || (c === '`' && syntax.hasBackticks)) {
        const before = source[i - 1]
        const isVerbatim = syntax.language === 'C#' ? before === '@' || (before === '$' && source[i - 2] === '@') : syntax.language === 'Go' && c === '`'
        const { text: words, end: to } = quoted(source, i + 1, c, c === '`' || isVerbatim, isVerbatim)
        text(words, i, to)
        i = to
        continue
      }
      if (c === "'") {
        // one character; an apostrophe that is none (a lifetime in Rust) is left out
        i += source[i + 1] === '\\' ? Math.max(2, source.indexOf("'", i + 3) - i + 1) : source[i + 2] === "'" ? 3 : 1
        continue
      }
    }
    if (c === '/' && syntax.hasPatterns) {
      const last = tokens.at(-1)
      if (!last || ((last.kind === 'sign' || last.kind === 'name') && BEFORE_PATTERN.test(last.text))) {
        const pattern = /^\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/[a-z]*/.exec(source.slice(i, i + 1_000))
        if (pattern) {
          i += pattern[0].length
          continue
        }
      }
    }
    if (code >= 48 && code <= 57) {
      const digits = match(NUMBER)!
      tokens.push({ kind: 'number', text: digits, at: i, end: i + digits.length })
      i += digits.length
      continue
    }
    if (c === '.' || c === '?' || c === '!' || c === '-' || c === ':') {
      const last = tokens.at(-1)
      const isAfterBracket = last?.kind === 'sign' && /[)\]}?!]$/.test(last.text)
      const following = isAfterBracket || !syntax.joinsWithDot ? match(FOLLOWING_NAME) : null
      if (following !== null) {
        name(following)
        continue
      }
    }
    const pair = source.slice(i, i + 2)
    const sign = LONG_SIGNS.has(pair) ? pair : c
    tokens.push({ kind: 'sign', text: sign, at: i, end: i + sign.length })
    i += sign.length
  }
  return tokens
}
