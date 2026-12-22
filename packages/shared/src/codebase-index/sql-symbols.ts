/**
 * What the files of a database define (CIX-4): packages with their specification and body, procedures and functions,
 * also inside a package or type body, triggers with their table, and tables, views, types, indexes, sequences and
 * synonyms. For Oracle first, and for what the other databases write the same way or nearly so (PL/pgSQL, T-SQL, Db2,
 * MySQL, Hive).
 *
 * SQL's statements span lines and its comments and texts hold what looks like statements, so this reads words with their
 * lines instead of single lines: comments, texts (`'it''s'`, `q'[…]'`, `$body$ … $body$`) and SQL*Plus's own `PROMPT` and
 * `REM` lines are skipped. It is no parser: a statement it does not know costs nothing but its own symbol.
 *
 * It also finds what Oracle's `wrap` encoded (`create or replace package body pay wrapped`, then lines of letters):
 * nobody can read that, so the index leaves it out.
 *
 * Browser-safe and free of Node imports.
 */
import type { CodeSymbol } from './symbols.ts'

interface Token {
  /** `word`: a keyword or a name; `name`: a quoted name, without its quotes; `mark`: one character; `end`: a line of `/` or `GO`. */
  type: 'word' | 'name' | 'mark' | 'end'
  text: string
  /** In capitals for a word, else ''. */
  key: string
  line: number
}

// ── encoded code ────────────────────────────────────────────────────────────

/** Lines of a file that hold encoded code, 1-based and inclusive. */
export interface EncodedLines {
  start: number
  end: number
}

const NAME = String.raw`(?:"[^"\n]{1,128}"|[\p{L}_&$#{}][\p{L}\p{N}_$#&{}]*)`
/** The end of a unit's first statement when `wrap` wrote it; the statement may span lines. */
const WRAPPED_HEADER_RE = new RegExp(String.raw`(?:^|[\s;/])(?:package|procedure|function|trigger|type)\s+(?:body\s+)?${NAME}(?:\s*\.{1,2}\s*${NAME})?\s+wrapped\s*$`, 'iu')
/** What `wrap` writes below it: its version, in the hexadecimal digits of every number there. */
const WRAPPED_VERSION_RE = /^\s*[0-9a-f]{1,8}\s*$/i
/** A line of SQL*Plus that ends a unit. */
const SLASH_RE = /^\s*\/\s*$/

/** The parts of a file that Oracle's `wrap` encoded. */
export function encodedLines(lines: readonly string[]): EncodedLines[] {
  const out: EncodedLines[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (line.length > 1_000 || !/wrapped\s*$/i.test(line)) continue
    if (!WRAPPED_HEADER_RE.test(lines.slice(Math.max(0, i - 3), i + 1).map(l => l.slice(0, 1_000).replace(/--.*/, '')).join('\n'))) continue
    let first = i + 1
    while (first < lines.length && lines[first]!.trim() === '') first++
    if (first >= lines.length || !WRAPPED_VERSION_RE.test(lines[first]!)) continue
    let last = first
    while (last + 1 < lines.length && !SLASH_RE.test(lines[last + 1]!)) last++
    out.push({ start: first + 1, end: last + 1 })
    i = last
  }
  return out
}

/** What stands in a search result for lines that are encoded. */
export const ENCODED_NOTE = '-- encoded by Oracle (wrapped): not readable'

/** A file's lines as a reader can use them: the first line of each encoded part is a note, the others are null. */
export function readableLines(lines: readonly string[]): readonly (string | null)[] {
  const parts = encodedLines(lines)
  if (parts.length === 0) return lines
  const out: Array<string | null> = [...lines]
  for (const { start, end } of parts) {
    out.fill(null, start - 1, end)
    out[start - 1] = ENCODED_NOTE
  }
  return out
}

/** Statements whose text is worth a search of its own beside an encoded unit. */
const READABLE_KINDS: ReadonlySet<string> = new Set(['package', 'procedure', 'function', 'trigger'])
const READABLE_DEFINITIONS = /^(?:TABLE|VIEW|TYPE)$/

/** Whether a file holds encoded code and nothing beside it that a search could use (grants and synonyms are none). */
export function isEncodedFile(lines: readonly string[]): boolean {
  const parts = encodedLines(lines)
  if (parts.length === 0) return false
  // the statement above an encoded part is that part's own
  const own = new Set<number>()
  const found = definitions(lines, parts)
  for (const part of parts) {
    const header = found.filter(d => d.symbol.line < part.start).at(-1)
    if (header) own.add(header.symbol.line)
  }
  return !found.some(d => !own.has(d.symbol.line) && (READABLE_KINDS.has(d.symbol.kind) || READABLE_DEFINITIONS.test(d.what)))
}

// ── words ───────────────────────────────────────────────────────────────────

const TOKEN_RE = /\s+|--[^\n]*|\/\*|'|"[^"\n]{1,128}"|\[[^\]\n]{1,128}\]|`[^`\n]{1,128}`|\$(?:[\p{L}_][\p{L}\p{N}_]{0,60})?\$|[\p{L}_#][\p{L}\p{N}\p{M}_$#]*|\d+(?:\.\d+)?\w*|[^]/gu
const Q_CLOSE: Record<string, string> = { '[': ']', '(': ')', '{': '}', '<': '>' }
/** SQL*Plus's lines of free text: an apostrophe there opens nothing. */
const FREE_TEXT: ReadonlySet<string> = new Set(['PROMPT', 'PRO', 'REM', 'REMARK'])
/** Words before a text of PostgreSQL's that starts with `$$` and a letter. */
const DOLLAR_BEFORE: ReadonlySet<string> = new Set(['AS', 'DO', 'IS', 'EXECUTE', 'PLPGSQL', 'SQL'])

/** After so many quotes that open no text, none is looked at: the rest of such a file is no SQL. */
const LONE_QUOTES = 200

function tokensOf(lines: readonly string[]): Token[] {
  const text = lines.join('\n')
  const out: Token[] = []
  /** Ends that are nowhere in the rest of the file: not looked for again, so that no file costs more than a few passes. */
  const missing = new Set<string>()
  let line = 1
  let slashAt = -2
  const find = (end: string, from: number): number => {
    if (missing.has(end)) return -1
    const at = text.indexOf(end, from)
    // `$tag$` can have many forms: after some that never end, none is looked for
    if (at < 0 && missing.size < 64) missing.add(end)
    return at
  }
  /** Where the next line of `/` is, at or after `from`. */
  const nextSlash = (from: number): number => {
    if (slashAt !== -1 && slashAt < from) slashAt = text.indexOf('\n/\n', from)
    return slashAt
  }
  const lineCount = (from: number, to: number): number => {
    let n = 0
    for (let i = from; i < to; i++) if (text.charCodeAt(i) === 10) n++
    return n
  }
  const isBlank = (code: number): boolean => code === 32 || code === 9
  /** Whether nothing but blanks is on the line before `at`. */
  const startsLine = (at: number): boolean => {
    let i = at - 1
    while (i >= 0 && isBlank(text.charCodeAt(i))) i--
    return i < 0 || text.charCodeAt(i) === 10
  }
  const endsLine = (at: number): boolean => {
    while (at < text.length && isBlank(text.charCodeAt(at))) at++
    return at >= text.length || text.charCodeAt(at) === 10
  }
  let lone = 0
  /**
   * The end, after its closing quote, of a text in single quotes that starts before `from`; -1 when it has none, or when
   * it would run across a line of `/`: SQL*Plus ends a unit there, so that quote is a lone one and hides one unit at most.
   */
  const textEnd = (from: number, backslash: boolean): number => {
    if (lone >= LONE_QUOTES) return -1
    const slash = nextSlash(from)
    for (let at = from; ;) {
      const quote = find("'", at)
      if (quote < 0 || (slash >= 0 && quote > slash)) {
        lone++
        return -1
      }
      if (text[quote + 1] === "'") at = quote + 2
      else if (backslash && text[quote - 1] === '\\' && text[quote - 2] !== '\\') at = quote + 1
      else return quote + 1
    }
  }

  TOKEN_RE.lastIndex = 0
  for (let m = TOKEN_RE.exec(text); m; m = TOKEN_RE.exec(text)) {
    const at = m.index
    const raw = m[0]
    const first = raw.charCodeAt(0)
    const to = at + raw.length
    let skipTo = -1
    if (first <= 32 || raw.trim() === '') {
      line += lineCount(at, to)
      continue
    }
    if (raw.length > 1 && raw.startsWith('--')) continue
    const before = out.at(-1)
    if (raw === '/*') {
      const end = find('*/', to)
      if (end >= 0) skipTo = end + 2
    } else if (raw === "'") {
      const end = textEnd(to, before?.key === 'E' && text[at - 1]?.toUpperCase() === 'E')
      if (end >= 0) skipTo = end
    } else if (raw.length > 1 && first === 36 && raw.endsWith('$')) {
      // Oracle writes `$$PLSQL_UNIT` where PostgreSQL opens a text with `$$`
      if (raw !== '$$' || !/[\p{L}_]/u.test(text[to] ?? '') || (before !== undefined && DOLLAR_BEFORE.has(before.key))) {
        const end = missing.size < 64 ? find(raw, to) : -1
        if (end >= 0) skipTo = end + raw.length
      }
    } else if ((raw.length === 1 || raw.length === 2) && text[to] === "'" && /^n?q$/i.test(raw)) {
      const open = text[to + 1] ?? ''
      const end = open.trim() ? find(`${Q_CLOSE[open] ?? open}'`, to + 2) : -1
      if (end >= 0) skipTo = end + 2
    }
    if (skipTo >= 0) {
      line += lineCount(at, skipTo)
      TOKEN_RE.lastIndex = skipTo
      continue
    }
    if (raw.length > 1 && (first === 34 || first === 91 || first === 96)) {
      out.push({ type: 'name', text: raw.slice(1, -1).trim(), key: '', line })
      continue
    }
    if (!/[\p{L}_#]/u.test(raw[0]!)) {
      out.push({ type: raw === '/' && startsLine(at) && endsLine(to) ? 'end' : 'mark', text: raw, key: '', line })
      continue
    }
    const key = raw.toUpperCase()
    // `prompt,` in a list of columns is one of them
    if (FREE_TEXT.has(key) && startsLine(at) && !/^\s*[:=;,.(]/.test(text.slice(to, to + 20))) {
      const end = text.indexOf('\n', to)
      TOKEN_RE.lastIndex = end < 0 ? text.length : end
      continue
    }
    out.push({ type: key === 'GO' && startsLine(at) && endsLine(to) ? 'end' : 'word', text: raw, key, line })
  }
  return out
}

// ── statements ──────────────────────────────────────────────────────────────

interface Definition {
  symbol: CodeSymbol
  /** The word of the statement: `PACKAGE`, `TABLE`, … */
  what: string
}

/** Words between CREATE and what is created. */
const MODIFIERS: ReadonlySet<string> = new Set([
  'OR', 'REPLACE', 'ALTER', 'EDITIONABLE', 'NONEDITIONABLE', 'EDITIONING', 'FORCE', 'NOFORCE', 'NO', 'MATERIALIZED', 'GLOBAL', 'LOCAL', 'PRIVATE',
  'TEMPORARY', 'TEMP', 'UNLOGGED', 'EXTERNAL', 'PUBLIC', 'UNIQUE', 'BITMAP', 'CLUSTERED', 'NONCLUSTERED', 'COLUMNSTORE', 'RECURSIVE', 'SHARDED',
  'DUPLICATED', 'IMMUTABLE', 'BLOCKCHAIN', 'SECURE', 'CONSTRAINT', 'FOREIGN',
])
const DEFINERS: ReadonlySet<string> = new Set(['DEFINER', 'ALGORITHM'])
const KINDS: Readonly<Record<string, CodeSymbol['kind']>> = {
  PACKAGE: 'package', PROCEDURE: 'procedure', PROC: 'procedure', FUNCTION: 'function', TRIGGER: 'trigger',
  TYPE: 'type', TABLE: 'type', VIEW: 'type', INDEX: 'type', SEQUENCE: 'type', SYNONYM: 'type',
}
/** What T-SQL changes by writing it again, as `create or replace` does elsewhere. */
const ALTERED: ReadonlySet<string> = new Set(['PROCEDURE', 'PROC', 'FUNCTION', 'TRIGGER', 'VIEW'])
/** What stands before a procedure or function that is declared or defined there, not only named (`drop procedure`). */
const BEFORE_ROUTINE: ReadonlySet<string> = new Set([
  'IS', 'AS', 'MEMBER', 'STATIC', 'CONSTRUCTOR', 'OVERRIDING', 'FINAL', 'INSTANTIABLE', 'DECLARE',
])
/** The same for Oracle's `$if … $then procedure … $end`. */
const BEFORE_ROUTINE_IF: ReadonlySet<string> = new Set(['THEN', 'ELSE', 'END'])
/** Words that are no name: `create index on t (a)`, `grant create procedure to hr`. */
const NO_NAME: ReadonlySet<string> = new Set(['ON', 'TO', 'IS', 'AS', 'FROM', 'BODY', 'FOR', 'IF'])
/** How many words of a statement's head are read. */
const HEAD_WORDS = 2_000
/** How many words and marks of a name are: `[server].[database].[schema].[name]`, with what a deployment tool fills in. */
const NAME_WORDS = 24
const NAME_MARKS = '&}$:'

/** The words of what a file defines, with its encoded parts taken out. */
function definitions(lines: readonly string[], encoded: readonly EncodedLines[] = encodedLines(lines)): Definition[] {
  let read = lines
  if (encoded.length > 0) {
    const cut = [...lines]
    for (const part of encoded) cut.fill('', part.start - 1, part.end)
    read = cut
  }
  const tokens = tokensOf(read)
  const out: Definition[] = []
  /** The package or type whose half is being read. */
  let unit = null as CodeSymbol | null

  /** The name at `i`: its parts without quotes, and the word after it; null when there is none. */
  const nameAt = (i: number): { parts: string[]; next: number } | null => {
    const parts: string[] = []
    let expected = true
    for (const stop = Math.min(tokens.length, i + NAME_WORDS); i < stop; i++) {
      const t = tokens[i]!
      if (t.text === '{' && t.type === 'mark') {
        // `${schema}.pay`: what a deployment tool fills in
        while (i < stop - 1 && tokens[i]!.text !== '}') i++
        continue
      }
      if (t.type === 'mark' && NAME_MARKS.includes(t.text)) continue
      if (t.type === 'mark' && t.text === '.') expected = true
      else if (expected && (t.type === 'name' || t.type === 'word') && !(parts.length === 0 && NO_NAME.has(t.key))) {
        parts.push(t.text)
        expected = false
      } else break
    }
    return parts.length > 0 && !expected ? { parts, next: i } : null
  }
  /** Whether what starts at `i` has a body (`is`, `as` or `begin` comes before the statement ends). */
  const hasBody = (i: number): boolean => {
    let depth = 0
    for (const stop = Math.min(tokens.length, i + HEAD_WORDS); i < stop; i++) {
      const t = tokens[i]!
      if (t.type === 'end') return false
      if (t.text === '(') depth++
      else if (t.text === ')' && --depth < 0) return false
      if (depth > 0) continue
      if (t.type === 'mark' && (t.text === ';' || t.text === ',')) return false
      if (t.key === 'IS' || t.key === 'BEGIN') return true
      // `constructor function t return self as result`
      if (t.key === 'AS' && tokens[i + 1]?.key !== 'RESULT') return true
      if (t.key === 'CREATE') return false
    }
    return false
  }
  /** The table or view of the trigger whose head starts at `i`; undefined for one on a schema or a database. */
  const tableOf = (i: number): string | undefined => {
    for (const stop = Math.min(tokens.length, i + HEAD_WORDS); i < stop; i++) {
      const t = tokens[i]!
      if (t.type === 'end' || t.text === ';' || t.key === 'BEGIN' || t.key === 'DECLARE') return undefined
      if (t.key !== 'ON') continue
      // `on nested table lines of orders_view`
      if (tokens[i + 1]?.key === 'NESTED') {
        while (i < stop && tokens[i]!.key !== 'OF') i++
      }
      const first = tokens[i + 1]
      const name = nameAt(i + 1)
      if (!name || (first!.key === 'ALL' && tokens[i + 2]?.key === 'SERVER')) return undefined
      const last = tokens[name.next - 1]!
      return last.key === 'DATABASE' || last.key === 'SCHEMA' || (last.key === 'PLUGGABLE' && tokens[name.next]?.key === 'DATABASE') ? undefined : name.parts.at(-1)
    }
    return undefined
  }

  const add = (what: string, name: string, line: number, more: Partial<CodeSymbol> = {}): CodeSymbol => {
    const symbol: CodeSymbol = { name: name.slice(0, 120), kind: KINDS[what]!, line, ...more }
    out.push({ symbol, what })
    return symbol
  }
  /** Reads a unit from its own word (`package`, `table`, …) at `i`, whose statement starts on `line`; the word after its name, or -1. */
  const unitAt = (i: number, line: number, altered: boolean): number => {
    const what = tokens[i]!.key
    if (!(what in KINDS)) return -1
    let at = i + 1
    const body = (what === 'PACKAGE' || what === 'TYPE') && tokens[at]?.key === 'BODY'
    if (body) at++
    if (what === 'INDEX' && tokens[at]?.key === 'CONCURRENTLY') at++
    if (tokens[at]?.key === 'IF' && tokens[at + 1]?.key === 'NOT') at += 3
    const name = nameAt(at)
    if (!name || (altered && !hasBody(name.next))) return -1
    const own = name.parts.at(-1)!
    unit = null
    if (what === 'PACKAGE' || what === 'TYPE') {
      const schema = name.parts.at(-2)
      unit = add(what, own, line, { half: body ? 'body' : 'spec', ...(schema ? { schema: schema.slice(0, 120) } : {}) })
    } else {
      const table = what === 'TRIGGER' ? tableOf(name.next) : undefined
      add(what, own, line, table ? { of: table.slice(0, 120) } : {})
    }
    return name.next
  }

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!
    if (t.type === 'end') {
      unit = null
      continue
    }
    if (t.type !== 'word') continue
    const before = tokens[i - 1]
    const starts = before === undefined || before.type === 'end'
    if (t.key === 'CREATE' || t.key === 'ALTER') {
      if (before?.key === 'GRANT' || before?.key === 'REVOKE' || before?.text === ',' || before?.text === '.') continue
      let at = i + 1
      if (t.key === 'CREATE') {
        // MySQL: `create definer = `x`@`y` procedure p`
        let loose = 0
        while (at < tokens.length && (MODIFIERS.has(tokens[at]!.key) || loose > 0 || DEFINERS.has(tokens[at]!.key)) && !(tokens[at]!.key in KINDS)) {
          loose = DEFINERS.has(tokens[at]!.key) ? 12 : loose - 1
          at++
        }
      }
      const what = tokens[at]?.key ?? ''
      if (t.key === 'ALTER' && !ALTERED.has(what)) continue
      const next = tokens[at] ? unitAt(at, t.line, t.key === 'ALTER') : -1
      if (next > 0) i = next - 1
      continue
    }
    if (t.key === 'PROCEDURE' || t.key === 'FUNCTION') {
      if (!starts && before.text !== ';' && !BEFORE_ROUTINE.has(before.key) && !(BEFORE_ROUTINE_IF.has(before.key) && tokens[i - 2]?.text === '$')) continue
      const name = nameAt(i + 1)
      if (!name) continue
      // in a body, a procedure that is only announced is defined further down: that is the line to show
      if (!starts && (unit === null || unit.half === 'body') && !hasBody(name.next)) continue
      add(t.key, name.parts.at(-1)!, t.line, unit ? { of: unit.name } : {})
      i = name.next - 1
      continue
    }
    // as the data dictionary keeps a unit: without CREATE
    if (starts && (t.key === 'PACKAGE' || t.key === 'TYPE' || t.key === 'TRIGGER')) {
      const next = unitAt(i, t.line, false)
      if (next > 0) i = next - 1
    }
  }
  return out
}

/** The definitions of a file of a database, in line order. */
export function sqlSymbols(lines: readonly string[]): CodeSymbol[] {
  return definitions(lines).map(d => d.symbol)
}

/**
 * The symbols of a `.sql` file, from those the index has always had for it (`known`, by single lines). They stay as they
 * are, and so does what a search finds in them. Only PL/SQL kept in a `.sql` file gets more on top: packages with what
 * is in them, type bodies (whose name was read as `body`), and the triggers, procedures and functions nothing saw.
 * It is PL/SQL when it has a package or a line of `/`, SQL*Plus's end of a unit.
 */
export function withPackagesAndTriggers(known: readonly CodeSymbol[], lines: readonly string[]): CodeSymbol[] {
  const slash = lines.some(l => SLASH_RE.test(l))
  if (!slash && !lines.some(l => /\bpackage\b/i.test(l))) return [...known]
  const all = definitions(lines)
  if (!slash && !all.some(d => d.symbol.kind === 'package')) return [...known]
  const found = all.filter(d => READABLE_KINDS.has(d.symbol.kind) || (d.what === 'TYPE' && d.symbol.half === 'body')).map(d => d.symbol)
  const bodies = new Set(found.filter(s => s.kind === 'type').map(s => s.line))
  const kept = known.filter(s => !(bodies.has(s.line) && /^body$/i.test(s.name)))
  const taken = new Set(kept.map(s => s.line))
  return [...kept, ...found.filter(s => !taken.has(s.line))].sort((a, b) => a.line - b.line)
}
