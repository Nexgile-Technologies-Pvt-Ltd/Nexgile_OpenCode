/**
 * The path patterns of a repository's own rule files (CIX-5): `.nexgileignore` (the syntax of `.gitignore`) and
 * `.gitattributes`, as gitignore(5) and gitattributes(5) describe them.
 *
 * Why not `../ignore/matcher.ts` or the `ignore` package: both turn a pattern into a regular expression, and one such as
 * `*a*a*a*a*b` then takes minutes for one long name. platform-api reads these files from repositories it does not know,
 * so a pattern here is matched by hand: a `*` or `**` that fails is tried again only from the last one, which takes at
 * most the pattern's length times the path's. One thing differs from Git: `?` stands for one character there and here,
 * but Git counts bytes, so `?` never matches `é` there.
 *
 * Browser-safe and free of Node imports.
 */

/** One character of a pattern segment. */
type Token = string | { any: true } | { star: true } | { set: Array<readonly [string, string]>; negate: boolean }

interface Segment {
  /** `**`: any number of folders. */
  globstar?: true
  /** The segment has no wildcard: compared as it is. */
  literal?: string
  /** `*` and a literal end (`*.pb.go`). */
  suffix?: string
  tokens: Token[]
}

export interface PathPattern {
  /** Has a `/` that is not its last character: matched from the rule file's folder, not by name at any depth. */
  anchored: boolean
  /** Ends with `/`: matches folders only. */
  dirOnly: boolean
  segments: Segment[]
}

const POSIX_SETS: Record<string, Array<readonly [string, string]>> = {
  alnum: [['a', 'z'], ['A', 'Z'], ['0', '9']],
  alpha: [['a', 'z'], ['A', 'Z']],
  blank: [[' ', ' '], ['\t', '\t']],
  digit: [['0', '9']],
  lower: [['a', 'z']],
  punct: [['!', '/'], [':', '@'], ['[', '`'], ['{', '~']],
  space: [[' ', ' '], ['\t', '\r']],
  upper: [['A', 'Z']],
  xdigit: [['0', '9'], ['A', 'F'], ['a', 'f']],
}

/** The `[...]` that starts at `at`; null when it is never closed (such a pattern matches nothing, as in Git). */
function parseSet(text: string, at: number): { token: Token; end: number } | null {
  let i = at + 1
  let negate = false
  if (text[i] === '!' || text[i] === '^') {
    negate = true
    i++
  }
  const set: Array<readonly [string, string]> = []
  for (let first = true; i < text.length; first = false) {
    let c = text[i]!
    if (c === ']' && !first) return { token: { set, negate }, end: i + 1 }
    if (c === '[' && text[i + 1] === ':') {
      const close = text.indexOf(':]', i + 2)
      const named = close < 0 ? undefined : POSIX_SETS[text.slice(i + 2, close)]
      if (named) {
        set.push(...named)
        i = close + 2
        continue
      }
    }
    if (c === '\\' && i + 1 < text.length) c = text[++i]!
    i++
    if (text[i] === '-' && i + 1 < text.length && text[i + 1] !== ']') {
      let to = text[++i]!
      if (to === '\\' && i + 1 < text.length) to = text[++i]!
      i++
      // the first letter matches itself even where the range is upside down, as in Git
      set.push([c, c], [c, to])
    } else set.push([c, c])
  }
  return null
}

function parseSegment(text: string, ignoreCase: boolean): Segment | null {
  if (text === '**') return { globstar: true, tokens: [] }
  const tokens: Token[] = []
  for (let i = 0; i < text.length;) {
    const c = text[i]!
    if (c === '*') {
      while (text[i] === '*') i++
      tokens.push({ star: true })
    } else if (c === '?') {
      tokens.push({ any: true })
      i++
    } else if (c === '[') {
      const set = parseSet(text, i)
      if (!set) return null
      tokens.push(set.token)
      i = set.end
    } else if (c === '\\') {
      if (i + 1 >= text.length) return null
      tokens.push(text[i + 1]!)
      i += 2
    } else {
      tokens.push(c)
      i++
    }
  }
  const lower = (s: string) => (ignoreCase ? s.toLowerCase() : s)
  if (tokens.every((t): t is string => typeof t === 'string')) return { literal: lower(tokens.join('')), tokens }
  const [head, ...rest] = tokens
  if (typeof head === 'object' && 'star' in head && rest.every((t): t is string => typeof t === 'string')) return { suffix: lower(rest.join('')), tokens }
  return { tokens: ignoreCase ? tokens.map(t => (typeof t === 'string' ? t.toLowerCase() : t)) : tokens }
}

/** The pattern written as `text` (no `!`, no comment), or null when it can match nothing. */
export function parsePathPattern(text: string, ignoreCase = false): PathPattern | null {
  let body = text
  const dirOnly = /[^\\]\/$/.test(body)
  if (dirOnly) body = body.replace(/\/+$/, '')
  const anchored = body.includes('/')
  body = body.replace(/^\/+/, '')
  // a name between two slashes is never empty
  if (!body || body.includes('//')) return null
  // without a slash `**` is a plain `*`
  const segments = anchored ? body.split('/').map(s => parseSegment(s, ignoreCase)) : [parseSegment(body.replace(/\*+/g, '*'), ignoreCase)]
  return segments.some(s => s === null) ? null : { anchored, dirOnly, segments: segments as Segment[] }
}

function tokenMatches(token: Token, c: string, ignoreCase: boolean): boolean {
  if (typeof token === 'string') return token === c
  if ('any' in token) return true
  if ('star' in token) return false
  const inSet = (x: string) => token.set.some(([from, to]) => x >= from && x <= to)
  return (inSet(c) || (ignoreCase && inSet(c.toUpperCase()))) !== token.negate
}

/** Whether one name of a path matches a segment; the star that was tried last is the only one tried again. */
function segmentMatches(segment: Segment, name: string, ignoreCase: boolean): boolean {
  if (segment.literal !== undefined) return segment.literal === name
  if (segment.suffix !== undefined) return name.endsWith(segment.suffix)
  const { tokens } = segment
  let t = 0
  let n = 0
  let starAt = -1
  let starName = 0
  while (n < name.length) {
    const token = tokens[t]
    if (typeof token === 'object' && 'star' in token) {
      starAt = t++
      starName = n
    } else if (token !== undefined && tokenMatches(token, name[n]!, ignoreCase)) {
      t++
      n++
    } else if (starAt >= 0) {
      t = starAt + 1
      n = ++starName
    } else return false
  }
  while (t < tokens.length && typeof tokens[t] === 'object' && 'star' in (tokens[t] as object)) t++
  return t === tokens.length
}

/**
 * Whether the path of `names` (its folders and its own name), read from the folder at depth `from`, matches. With
 * `ignoreCase` the names must be lower case already.
 */
export function pathMatches(pattern: PathPattern, names: readonly string[], from: number, isDir: boolean, ignoreCase = false): boolean {
  if (pattern.dirOnly && !isDir) return false
  const { segments } = pattern
  if (!pattern.anchored) return segmentMatches(segments[0]!, names[names.length - 1]!, ignoreCase)
  let s = 0
  let n = from
  let starAt = -1
  let starName = 0
  while (n < names.length) {
    const segment = segments[s]
    if (segment?.globstar) {
      starAt = s++
      starName = n
      // a trailing `/**` takes everything inside the folder
      if (s === segments.length) return true
    } else if (segment && segmentMatches(segment, names[n]!, ignoreCase)) {
      s++
      n++
    } else if (starAt >= 0) {
      s = starAt + 1
      n = ++starName
    } else return false
  }
  return s === segments.length
}

// ── the two files ───────────────────────────────────────────────────────────

export interface IgnoreLine {
  pattern: PathPattern
  /** `!pattern`: takes a path back in. */
  negate: boolean
}

/** What a line of `.gitattributes` says of an attribute: set, off (`-name`, `=false`), or not said (`!name`). */
export type AttributeState = boolean | null

export interface AttributeLine<A extends string> {
  pattern: PathPattern
  states: Partial<Record<A, AttributeState>>
}

/** Longer patterns are not read. */
export const PATTERN_MAX_CHARS = 255

const linesOf = (text: string): string[] => text.replace(/^\uFEFF/, '').split(/\r?\n/)

/** Spaces at the end that no backslash keeps are not part of a pattern. */
function trimEnd(line: string): string {
  let end = line.length
  while (end > 0 && line[end - 1] === ' ' && !(line[end - 2] === '\\' && line[end - 3] !== '\\')) end--
  return line.slice(0, end)
}

/** The rules of an ignore file, in its order. */
export function parseIgnoreLines(text: string, ignoreCase = false): IgnoreLine[] {
  const out: IgnoreLine[] = []
  for (const raw of linesOf(text)) {
    const line = trimEnd(raw)
    if (!line || line.startsWith('#')) continue
    const negate = line.startsWith('!')
    const body = negate ? line.slice(1) : line
    if (body.length > PATTERN_MAX_CHARS) continue
    const pattern = parsePathPattern(body, ignoreCase)
    if (pattern) out.push({ pattern, negate })
  }
  return out
}

const C_ESCAPES: Record<string, string> = { a: '\x07', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' }

/** A pattern in double quotes, as Git writes names with spaces or other scripts; null when it is not closed. */
function unquote(line: string): { text: string; end: number } | null {
  const bytes: number[] = []
  const push = (s: string) => bytes.push(...new TextEncoder().encode(s))
  for (let i = 1; i < line.length;) {
    const c = String.fromCodePoint(line.codePointAt(i)!)
    if (c === '"') return { text: new TextDecoder().decode(Uint8Array.from(bytes)), end: i + 1 }
    if (c !== '\\') {
      push(c)
      i += c.length
      continue
    }
    const octal = /^[0-3][0-7]{2}/.exec(line.slice(i + 1, i + 4))
    if (octal) {
      bytes.push(Number.parseInt(octal[0], 8))
      i += 4
    } else {
      const next = line[i + 1]
      if (next === undefined) return null
      push(C_ESCAPES[next] ?? next)
      i += 2
    }
  }
  return null
}

/**
 * The lines of a `.gitattributes` that say something of `names`, in the file's order. A name with a value (`filter=lfs`) is
 * on where the attribute has that value, and off where it has another one. A pattern that starts with `!` or
 * matches folders only says nothing of a file, as in Git; macros (`[attr]name`) are not read.
 */
export function parseAttributeLines<A extends string>(text: string, names: readonly A[]): AttributeLine<A>[] {
  const out: AttributeLine<A>[] = []
  for (const raw of linesOf(text)) {
    const line = raw.trim()
    if (!line || line.startsWith('#') || line.startsWith('[attr]')) continue
    let written: string
    let rest: string
    if (line.startsWith('"')) {
      const quoted = unquote(line)
      if (!quoted) continue
      written = quoted.text
      rest = line.slice(quoted.end)
    } else {
      const end = line.search(/\s/)
      if (end < 0) continue
      written = line.slice(0, end)
      rest = line.slice(end)
    }
    if (written.startsWith('!') || written.length > PATTERN_MAX_CHARS) continue
    const states: Partial<Record<A, AttributeState>> = {}
    for (const word of rest.split(/\s+/)) {
      const m = /^([-!]?)([A-Za-z0-9_.][A-Za-z0-9_.-]*)(?:=(.*))?$/.exec(word)
      if (!m) continue
      for (const name of names) {
        if (name === m[2]) states[name] = m[1] === '!' ? null : m[1] !== '-' && m[3] !== 'false'
        else if (name.startsWith(`${m[2]}=`)) states[name] = m[1] === '!' ? null : m[1] !== '-' && name === `${m[2]}=${m[3] ?? ''}`
      }
    }
    if (Object.keys(states).length === 0) continue
    const pattern = parsePathPattern(written)
    if (pattern && !pattern.dirOnly) out.push({ pattern, states })
  }
  return out
}
