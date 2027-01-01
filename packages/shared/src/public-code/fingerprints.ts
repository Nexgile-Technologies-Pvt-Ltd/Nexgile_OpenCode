/**
 * Fingerprints of code (SCN-7, docs/cloud/public-code-check.md): numbers by which two pieces of code are recognised as the same one, whatever
 * its names, its comments and its formatting are. Nobody can make the code again from them.
 *
 * 1. The text becomes tokens. Comments, spaces, line breaks, semicolons and commas before a closing bracket are left out; a text is a text and a
 *    number is a number, whatever stands in it.
 * 2. A name becomes its place: "the same name as six names ago". So a copy whose names were changed has the same tokens, and a loop over other things
 *    has not. A keyword of the language stays what it is.
 * 3. `GRAM` tokens that follow each other make one number (a hash of 53 bits). Those that say little (a list of texts, a table of numbers) make none.
 * 4. Of `WINDOW` numbers in a row the smallest one is kept ("winnowing", https://theory.stanford.edu/~aiken/publications/papers/sigmod03.pdf): a
 *    passage of `GRAM + WINDOW - 1` tokens that stands in two files has at least one number in common in both, wherever it begins.
 *
 * Pure, no Node API: the runner, the platform, the browser and the script that makes the set use the same lines.
 */

export const GRAM = 20
export const WINDOW = 12
/** The way in which fingerprints are made. A set of another way is not comparable, and is refused. */
export const PRINTS_VERSION = 1

/** What `#`, `--` and quotes mean. */
type Comments = 'c' | 'hash' | 'python' | 'sql' | 'markup'
const words = (text: string) => new Set(text.split(' '))
const JS = words('await break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof let new null return static super switch this throw true try typeof var void while with yield')
/**
 * The languages that are compared, with the words that nobody can give to their own things there: every other word is a name, because in a copy it may
 * be another one. `fn` is a name in JavaScript and none in Rust. What only some versions of a language keep for themselves (`type`, `async`) is a name.
 */
const LANGUAGES = {
  js: { ends: 'js jsx mjs cjs ts tsx mts cts', comments: 'c', keywords: JS },
  // a component holds JavaScript, and a copy goes from one to the other
  markup: { ends: 'vue svelte', comments: 'markup', keywords: JS },
  java: { ends: 'java', comments: 'c', keywords: words('abstract assert boolean break byte case catch char class const continue default do double else enum extends false final finally float for goto if implements import instanceof int interface long native new null package private protected public return short static strictfp super switch synchronized this throw throws transient true try void volatile while') },
  groovy: { ends: 'groovy gradle', comments: 'c', keywords: words('abstract as assert boolean break byte case catch char class continue def default do double else enum extends false final finally float for if implements import in instanceof int interface long new null package private protected public return short static super switch this throw throws true try void while') },
  kotlin: { ends: 'kt kts', comments: 'c', keywords: words('as break class continue do else false for fun if in interface is null object package return super this throw true try typealias typeof val var when while') },
  scala: { ends: 'scala sc', comments: 'c', keywords: words('abstract case catch class def do else extends false final finally for if implicit import lazy match new null object override package private protected return sealed super this throw trait try true type val var while with yield') },
  go: { ends: 'go', comments: 'c', keywords: words('break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var') },
  rust: { ends: 'rs', comments: 'c', keywords: words('as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while') },
  // the words that C++ and Objective-C add are names in C, and one header is for them all
  c: { ends: 'c h cc cpp cxx hh hpp hxx m mm', comments: 'c', keywords: words('auto break case char const continue default do double else enum extern float for goto if inline int long register return short signed sizeof static struct switch typedef union unsigned void volatile while') },
  cs: { ends: 'cs', comments: 'c', keywords: words('abstract as base bool break byte case catch char checked class const continue decimal default delegate do double else enum event explicit extern false finally fixed float for foreach goto if implicit in int interface internal is lock long namespace new null object operator out override params private protected public readonly ref return sbyte sealed short sizeof stackalloc static string struct switch this throw true try typeof uint ulong unchecked unsafe ushort using virtual void volatile while') },
  swift: { ends: 'swift', comments: 'c', keywords: words('as associatedtype break case catch class continue default defer deinit do else enum extension fallthrough false fileprivate for func guard if import in init inout internal is let nil operator private protocol public repeat return self Self static struct subscript super switch throw throws true try typealias var where while') },
  dart: { ends: 'dart', comments: 'c', keywords: words('assert break case catch class const continue default do else enum extends false final finally for if in is new null rethrow return super switch this throw true try var void while with') },
  php: { ends: 'php', comments: 'c', keywords: words('abstract and array as break callable case catch class clone const continue declare default do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile extends final finally fn for foreach function global goto if implements include include_once instanceof insteadof interface isset list match namespace new or print private protected public readonly require require_once return static switch throw trait try unset use var while xor yield') },
  css: { ends: 'css scss less', comments: 'c', keywords: words('') },
  python: { ends: 'py pyi pyx', comments: 'python', keywords: words('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield') },
  ruby: { ends: 'rb', comments: 'hash', keywords: words('alias and begin break case class def do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true undef unless until when while yield') },
  shell: { ends: 'sh bash', comments: 'hash', keywords: words('case do done elif else esac fi for function if in local return then until while') },
  perl: { ends: 'pl pm', comments: 'hash', keywords: words('and cmp else elsif eq for foreach ge gt if last le local lt my ne next no not or our package return sub undef unless until use while') },
  r: { ends: 'r', comments: 'hash', keywords: words('FALSE NA NULL TRUE break else for function if in next repeat while') },
  elixir: { ends: 'ex exs', comments: 'hash', keywords: words('after and catch cond case def defmodule defp do else end false fn for if in nil not or rescue true unless when with') },
  julia: { ends: 'jl', comments: 'hash', keywords: words('baremodule begin break catch const continue do else elseif end export false finally for function global if import let local macro module quote return struct true try using while') },
  sql: { ends: 'sql', comments: 'sql', keywords: words('and as begin by case create delete else end from function group having if in insert into is join left not null on or order select set table then union update values when where') },
  lua: { ends: 'lua', comments: 'sql', keywords: words('and break do else elseif end false for function goto if in local nil not or repeat return then true until while') },
  haskell: { ends: 'hs elm', comments: 'sql', keywords: words('case class data deriving do else if import in infix infixl infixr instance let module newtype of then type where') },
} as const satisfies Record<string, { ends: string; comments: Comments; keywords: ReadonlySet<string> }>
export type Language = keyof typeof LANGUAGES
const BY_END = new Map(Object.entries(LANGUAGES).flatMap(([language, { ends }]) => ends.split(' ').map((end) => [end, language as Language] as const)))

/** Null: no file whose code is compared. */
export function languageOf(path: string): Language | null {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  const dot = name.lastIndexOf('.')
  return dot > 0 ? (BY_END.get(name.slice(dot + 1)) ?? null) : null
}
export const commentsOf = (language: Language): Comments => LANGUAGES[language].comments
/** A word that nobody can give to their own things in this language. */
export const isKeyword = (language: Language, word: string): boolean => (LANGUAGES[language].keywords as ReadonlySet<string>).has(word)

/** Where they are keywords, these take each other's place in a copy that a linter went over. */
const ONE_WORD: Record<string, string> = { let: 'var', const: 'var', val: 'var' }

const NAME = 1
const NUMBER = 2
const TEXT = 3
/** The first number of the keywords and signs. */
const SIGNS = 16

/** A small, even hash of a word (FNV-1a), away from the numbers above. */
function wordHash(word: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < word.length; i++) h = Math.imul(h ^ word.charCodeAt(i), 0x01000193)
  return SIGNS + ((h >>> 0) % 0x3fffffff)
}
const wordHashes = new Map<string, number>()
function hashOf(word: string): number {
  let h = wordHashes.get(word)
  if (h === undefined) wordHashes.set(word, (h = wordHash(word)))
  return h
}

export interface Tokens {
  /** What each token is: a name, a number, a text, or a keyword or sign by its hash. */
  kind: Uint32Array
  /** Of a name: which one of the file's names. */
  name: Uint32Array
  /** The line on which it begins, from 1. */
  line: Uint32Array
  count: number
}

const isNameStart = (c: number) => (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 95 || c === 36 || c > 127
const isDigit = (c: number) => c >= 48 && c <= 57
const LF = 10
/** A single file of more characters is not compared: it is data or was made by a program. */
export const MAX_FILE_CHARS = 4_000_000

export function tokensOf(text: string, language: Language): Tokens {
  const { comments, keywords }: { comments: Comments; keywords: ReadonlySet<string> } = LANGUAGES[language]
  const size = Math.min(text.length, MAX_FILE_CHARS)
  let room = Math.max(64, size >> 2)
  let kind = new Uint32Array(room)
  let name = new Uint32Array(room)
  let line = new Uint32Array(room)
  let count = 0
  const names = new Map<string, number>()
  let at = 1
  let i = 0
  const put = (k: number, n: number, l: number) => {
    if (count === room) {
      room *= 2
      const grow = (old: Uint32Array) => { const next = new Uint32Array(room); next.set(old); return next }
      kind = grow(kind); name = grow(name); line = grow(line)
    }
    kind[count] = k; name[count] = n; line[count] = l
    count++
  }
  /** Goes on behind `end`, counting the lines on the way. */
  const over = (end: number) => {
    for (; i < end && i < size; i++) if (text.charCodeAt(i) === LF) at++
    i = Math.max(i, end)
  }
  const lineEnd = () => { const end = text.indexOf('\n', i); return end < 0 ? size : end }
  const until = (closing: string, from: number) => { const end = text.indexOf(closing, from); return end < 0 ? size : end + closing.length }

  while (i < size) {
    const c = text.charCodeAt(i)
    if (c === LF) { at++; i++; continue }
    if (c === 32 || c === 9 || c === 13 || c === 0xfeff || c === 0xa0) { i++; continue }
    const two = text.charCodeAt(i + 1)
    // comments
    if (c === 47 && (comments === 'c' || comments === 'markup')) {
      if (two === 47) { i = lineEnd(); continue }
      if (two === 42) { over(until('*/', i + 2)); continue }
    }
    if (c === 35 && (comments === 'python' || comments === 'hash')) { i = lineEnd(); continue }
    if (c === 45 && two === 45 && comments === 'sql') { i = lineEnd(); continue }
    if (c === 60 && comments === 'markup' && text.startsWith('<!--', i)) { over(until('-->', i + 4)); continue }
    // texts
    if (c === 34 || c === 39 || c === 96) {
      const start = at
      const quote = text[i]!
      if (comments === 'python' && text.startsWith(quote.repeat(3), i)) {
        // a text that stands alone is what other languages write as a comment
        const isDoc = count === 0 || line[count - 1] !== at
        over(until(quote.repeat(3), i + 3))
        if (!isDoc) put(TEXT, 0, start)
        continue
      }
      let end = i + 1
      const isLong = c === 96
      for (; end < size; end++) {
        const d = text.charCodeAt(end)
        if (d === 92) { end++; continue }
        if (d === c || (d === LF && !isLong)) break
      }
      // an apostrophe that closes nothing on its line (a lifetime, a sign in a regular expression) is a sign of its own
      if (!isLong && text.charCodeAt(end) !== c) { put(hashOf(quote), 0, start); i++; continue }
      over(end + 1)
      put(TEXT, 0, start)
      continue
    }
    if (isDigit(c)) {
      let end = i + 1
      for (; end < size; end++) {
        const d = text.charCodeAt(end)
        if (!isDigit(d) && !isNameStart(d) && !(d === 46 && isDigit(text.charCodeAt(end + 1)))) break
      }
      i = end
      put(NUMBER, 0, at)
      continue
    }
    if (isNameStart(c)) {
      let end = i + 1
      for (; end < size; end++) { const d = text.charCodeAt(end); if (!isNameStart(d) && !isDigit(d)) break }
      const word = text.slice(i, end)
      i = end
      if (keywords.has(word)) { put(hashOf(ONE_WORD[word] ?? word), 0, at); continue }
      let n = names.get(word)
      if (n === undefined) names.set(word, (n = names.size + 1))
      put(NAME, n, at)
      continue
    }
    i++
    if (c === 59) continue // a semicolon: a formatter writes or leaves out most of them
    put(hashOf(text[i - 1]!), 0, at)
  }
  // a comma before a closing bracket is a matter of formatting too
  const [comma, ...closing] = [',', ')', ']', '}'].map(hashOf)
  let to = 0
  for (let t = 0; t < count; t++) {
    if (kind[t] === comma && t + 1 < count && closing.includes(kind[t + 1]!)) continue
    kind[to] = kind[t]!; name[to] = name[t]!; line[to] = line[t]!
    to++
  }
  return { kind, name, line, count: to }
}

export interface Prints {
  /** The kept numbers in the order of the file, each a whole number below 2^53. */
  hash: Float64Array
  /** Where the passage of each number begins and ends. */
  from: Uint32Array
  to: Uint32Array
  /** The place of its first token. */
  token: Uint32Array
  tokens: number
}

/** A passage with fewer different kinds of tokens and names than this is a list or a table. */
const MIN_KINDS = 7

/** The numbers of a file. `all`: not only the kept ones, so that a passage is found wherever it was cut out. */
export function printsOf({ kind, name, line, count }: Tokens, opts: { all?: true } = {}): Prints {
  const grams = Math.max(0, count - GRAM + 1)
  const hashes = new Float64Array(grams)
  // where the same name stood last, as a distance: "the same as six names ago"
  const back = new Uint32Array(count)
  const last = new Map<number, number>()
  for (let t = 0; t < count; t++) {
    if (kind[t] !== NAME) continue
    const before = last.get(name[t]!)
    back[t] = before === undefined ? 0 : t - before
    last.set(name[t]!, t)
  }
  const seen = new Set<number>()
  for (let g = 0; g < grams; g++) {
    let a = 0x9e3779b9 | 0
    let b = 0x85ebca6b | 0
    seen.clear()
    for (let t = g; t < g + GRAM; t++) {
      const distance = back[t]!
      // a name that the passage has not had yet is a new one, wherever it stood before
      const v = kind[t] === NAME ? (distance > 0 && distance <= t - g ? 0x40000000 + distance : NAME) : kind[t]!
      seen.add(v)
      a = Math.imul(a ^ v, 0x01000193); a ^= a >>> 15
      b = Math.imul(b + v, 0x5bd1e995); b ^= b >>> 13
    }
    a = Math.imul(a ^ (a >>> 16), 0x7feb352d); a ^= a >>> 15
    b = Math.imul(b ^ (b >>> 16), 0x297a2d39); b ^= b >>> 15
    // 53 bits: a number that JSON and a Float64Array hold as it is. Nothing is a passage that says little.
    hashes[g] = seen.size < MIN_KINDS ? Number.MAX_VALUE : (a >>> 0) * 0x200000 + ((b >>> 0) & 0x1fffff)
  }
  const kept: number[] = []
  if (opts.all) {
    for (let g = 0; g < grams; g++) if (hashes[g] !== Number.MAX_VALUE) kept.push(g)
  } else {
    let picked = -1
    for (let w = 0; w + WINDOW <= grams || (w === 0 && grams > 0); w++) {
      const end = Math.min(w + WINDOW, grams)
      if (picked < w) {
        picked = w
        for (let g = w + 1; g < end; g++) if (hashes[g]! <= hashes[picked]!) picked = g
      } else if (hashes[end - 1]! <= hashes[picked]!) picked = end - 1
      else continue
      if (hashes[picked] !== Number.MAX_VALUE && kept.at(-1) !== picked) kept.push(picked)
    }
  }
  const out: Prints = { hash: new Float64Array(kept.length), from: new Uint32Array(kept.length), to: new Uint32Array(kept.length), token: new Uint32Array(kept.length), tokens: count }
  kept.forEach((g, n) => {
    out.hash[n] = hashes[g]!
    out.from[n] = line[g]!
    out.to[n] = line[g + GRAM - 1]!
    out.token[n] = g
  })
  return out
}

/** Written by a program, or made small for a browser: nobody copied that by hand. */
const MADE_BY_A_PROGRAM = /@generated\b|\bDO NOT EDIT\b|\b(?:auto-?generated|automatically generated|generated (?:by|from|with|automatically))\b/i
export function isGenerated(path: string, text: string): boolean {
  if (/(?:^|[./_-])(?:min|bundle|generated|pb2?|g)\.[a-z]+$|(?:^|\/)(?:dist|generated|__generated__)\//i.test(path)) return true
  if (MADE_BY_A_PROGRAM.test(text.slice(0, 2_000))) return true
  const lines = text.length > 5_000 ? text.split('\n', 200) : []
  return lines.length > 0 && lines.reduce((sum, l) => sum + l.length, 0) / lines.length > 300
}
