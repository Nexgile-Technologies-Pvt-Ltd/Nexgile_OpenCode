/**
 * What somebody has to see beside some lines of code to say what they decide (OLD-3): the routine they stand in, what the names
 * in it mean, the routines it calls, and the places that call it. Of a short file all of it.
 *
 * It reads one file and guesses nothing: what the file does not say itself is asked for by name (`namesUsed`, `declaredIn`).
 * Pure: it runs no command and reads no file.
 */
import { CODE_PIECE_LIMITS, codePieces, type CodePiece } from './code-pieces.ts'
import { languageIn, wordColumns } from './mainframe-code.ts'

export const CODE_AROUND_LIMITS = {
  /** A file of so many lines is shown whole. */
  wholeFile: 250,
  /** Lines before and behind the ones that are meant, of a piece that is no routine (a long record, a script). */
  besides: 40,
  /** Lines of one declaration, and of one routine that is called. */
  declaration: 25,
  called: 80,
  /** Lines before and behind a call. */
  call: 4,
  calls: 3,
  /** Lines of declarations, called routines and calls together. */
  more: 300,
} as const
const L = CODE_AROUND_LIMITS

export interface LineSpan {
  /** 1-based, both inclusive. */
  from: number
  to: number
}

export interface CodePart extends LineSpan {
  /** What the code calls it. */
  name: string
  why: 'evidence' | 'names' | 'caller'
}

const lastName = (name: string): string => name.slice(name.lastIndexOf('.') + 1).toLowerCase()
const fileName = (relPath: string): string => relPath.slice(relPath.lastIndexOf('/') + 1)
const linesOf = (text: string): string[] => {
  const lines = text.split(/\r\n|\r|\n/)
  while (lines.length > 0 && lines.at(-1)!.trim() === '') lines.pop()
  return lines
}

/** Words that are no name in any of the languages that matter: they would find half of a file. */
const COMMON = new Set(
  `accept add address after all alter also and any array as assert async await begin before bool boolean break byte call case catch char class close compute const continue convert copy corresponding count cursor data date day days declare default delete
  display divide division do double else elseif end error evaluate exec exit export extends false final finally float for foreach from function get giving goback goto group have having high if implements import in index inner input insert instanceof int integer
  interface into invalid is join key length let like line list long low merge message mod month move multiply name namespace new next none not null number object occurs of on open or order organization other otherwise output over override package paragraph
  perform pic picture private procedure program protected public put raise range read record redefines ref replace return returns rounded run search section select self set short sign size sort spaces sql sqlca sqlcode start state static stop store string struct
  subtract sum super switch table temp test text than that the then this throw throws through thru time times to true try type undefined union until update usage using value values var varying void when where while with write year years zero zeros zeroes`.split(/\s+/),
)
const NAME = /[\p{L}_$#@][\p{L}\p{N}_$#@]*(?:-[\p{L}\p{N}_]+)*|\p{N}+(?:-[\p{L}\p{N}_]+)+/gu

const namesIn = (line: string): string[] => [...line.matchAll(NAME)].map(([name]) => name.toLowerCase()).filter((name) => name.length > 2 && name.length <= 80 && !COMMON.has(name))

/** The names in some lines, in small letters: of fields, tables, routines and programs, also those in quotes. */
export function namesUsed(relPath: string, text: string, spans: readonly LineSpan[]): Set<string> {
  const lines = linesOf(text)
  const words = wordColumns(languageIn(relPath, lines), lines)
  return new Set(spans.flatMap(({ from, to }) => words.slice(Math.max(1, from) - 1, to).flatMap((line) => namesIn(line ?? ''))))
}

/** `05  POL-LOAN  PIC …`, `88  ST-OFFER  VALUE 'O'.` */
const COBOL_ITEM = /^\s*(\d{2})\s+([\p{L}\p{N}_-]+)/u
/** The lines of a COBOL item with what stands below it; of a condition name (88) the item it belongs to. */
function cobolItem(words: readonly string[], at: number): LineSpan {
  let from = at
  const levelOf = (i: number) => Number(COBOL_ITEM.exec(words[i] ?? '')?.[1] ?? Number.NaN)
  if (levelOf(at) === 88) while (from > 0 && !(levelOf(from) < 88)) from--
  const level = levelOf(from)
  let to = at
  for (let i = from + 1; i < words.length && i - from < L.declaration; i++) {
    const next = levelOf(i)
    if (next <= level || /\b(?:SECTION|DIVISION)\s*\.?\s*$/i.test(words[i]!)) break
    to = i
  }
  return { from: from + 1, to: to + 1 }
}

/** `const LIMIT = 5`, `static final int DAYS = 30;`, `LIMIT: 5,`, `RATE EQU 5`, `#define RATE 5`, `DCL RATE FIXED`. The name is what `m[1]` or `m[2]` holds. */
const DECLARES = /^\s*(?:(?:#define|dcl|declare|dim|local|global)\s+([\p{L}_$][\p{L}\p{N}_$-]*)\b|(?:[\p{L}_$@#][\p{L}\p{N}_$<>[\],.?*]*\s+){0,6}['"]?([\p{L}_$][\p{L}\p{N}_$-]*)['"]?\s*(?::[^=]{0,80})?(?:=(?![=>])|:=|:(?!:)|\s(?:EQU|DC|DS|CONSTANT|DCL)\b))/iu
const OPENS = /[[({]\s*(?:(?:\/\/|#|--).*)?$/

/** A declaration to the bracket that ends it. */
function toItsEnd(lines: readonly string[], at: number): LineSpan {
  let to = at
  if (OPENS.test(lines[at]!)) {
    const indent = lines[at]!.length - lines[at]!.trimStart().length
    for (to = at + 1; to < lines.length - 1 && to - at + 1 < L.declaration; to++) if (lines[to]!.trim() !== '' && lines[to]!.length - lines[to]!.trimStart().length <= indent) break
  }
  return { from: at + 1, to: Math.min(to, lines.length - 1) + 1 }
}

/** Where a file says what some names (in small letters) mean: the declarations of fields, tables and constants, and the routines of these names. */
export function declaredIn(relPath: string, text: string, names: ReadonlySet<string>): CodePart[] {
  const lines = linesOf(text)
  return declaredAmong(relPath, lines, codePieces(relPath, text), names)
}

function declaredAmong(relPath: string, lines: readonly string[], pieces: readonly CodePiece[], names: ReadonlySet<string>): CodePart[] {
  const language = languageIn(relPath, lines)
  const words = wordColumns(language, lines).map((l) => l ?? '')
  const out: CodePart[] = []
  const found = new Set<string>()
  for (const p of pieces) {
    const key = lastName(p.name)
    if (p.kind === 'declarations' || p.kind === 'lines' || !names.has(key) || found.has(key)) continue
    found.add(key)
    out.push({ name: p.name, from: p.from, to: Math.min(p.to, p.from + L.called - 1), why: 'names' })
  }
  for (let i = 0; i < lines.length; i++) {
    const line = words[i]!
    if (line.length > 400 || line.trim() === '') continue
    if (language === 'COBOL') {
      const name = COBOL_ITEM.exec(line)?.[2]
      const key = name?.toLowerCase()
      if (!key || !names.has(key) || found.has(key)) continue
      found.add(key)
      out.push({ name: name!, ...cobolItem(words, i), why: 'names' })
      continue
    }
    const m = DECLARES.exec(line)
    const name = m?.[1] ?? m?.[2]
    const key = name?.toLowerCase()
    if (!key || !names.has(key) || found.has(key)) continue
    found.add(key)
    out.push({ name: name!, ...toItsEnd(lines, i), why: 'names' })
  }
  return out.sort((a, b) => a.from - b.from)
}

const overlap = (a: LineSpan, b: LineSpan): boolean => a.from <= b.to && b.from <= a.to

/** Parts that touch become one; what is evidence of either stays it. In the order of the file. */
export function joinedParts(parts: readonly CodePart[]): CodePart[] {
  const out: CodePart[] = []
  for (const p of parts.toSorted((a, b) => a.from - b.from || b.to - a.to)) {
    const last = out.at(-1)
    if (last && p.from <= last.to + 1) {
      if (last.why !== 'evidence' && p.why === 'evidence') Object.assign(last, { why: p.why, name: p.name })
      last.to = Math.max(last.to, p.to)
    } else out.push({ ...p })
  }
  return out
}

/** The parts of a file that somebody has to see to say what these lines decide. The lines are inside of the file; those beyond its end show nothing. */
export function codeAround(relPath: string, text: string, spans: readonly LineSpan[]): CodePart[] {
  const lines = linesOf(text)
  const meant = spans.filter((s) => s.from <= lines.length && s.from >= 1)
  if (meant.length === 0) return []
  const file = fileName(relPath)
  if (lines.length <= L.wholeFile && lines.reduce((n, l) => n + l.length + 1, 0) <= CODE_PIECE_LIMITS.chars) return [{ name: file, from: 1, to: lines.length, why: 'evidence' }]
  const pieces = codePieces(relPath, text)
  const own = pieces.filter((p) => meant.some((s) => overlap(s, p)))
  const isRoutine = (p: CodePiece) => p.kind !== 'declarations' && p.kind !== 'lines'
  const parts: CodePart[] = meant.flatMap((s): CodePart[] => {
    const in_ = own.filter((p) => overlap(s, p))
    // lines between two pieces, such as a comment
    if (in_.length === 0) return [{ name: file, from: s.from, to: Math.min(s.to, lines.length), why: 'evidence' }]
    return in_.map((p) => (isRoutine(p) ? { name: p.name, from: p.from, to: p.to, why: 'evidence' } : { name: p.name, from: Math.max(p.from, s.from - L.besides), to: Math.min(p.to, s.to + L.besides), why: 'evidence' }))
  })
  const shown = joinedParts(parts)
  const covered = (p: LineSpan) => shown.some((s) => s.from <= p.from && s.to >= p.to)
  let room: number = L.more
  const take = (p: CodePart) => {
    const size = p.to - p.from + 1
    if (covered(p) || size > room) return
    room -= size
    shown.push(p)
  }
  const routines = new Set(own.filter(isRoutine).map((p) => lastName(p.name)))
  const words = wordColumns(languageIn(relPath, lines), lines).map((l) => l ?? '')
  const names = new Set(parts.flatMap((p) => words.slice(p.from - 1, p.to).flatMap(namesIn)))
  for (const name of routines) names.delete(name)
  for (const p of declaredAmong(relPath, lines, pieces, names)) take(p)
  // who calls it says when it counts, and with what
  let calls = 0
  for (const p of pieces) {
    if (calls >= L.calls) break
    if (own.includes(p) || routines.size === 0) continue
    const at = words.slice(p.from - 1, p.to).findIndex((line) => namesIn(line).some((name) => routines.has(name)))
    if (at < 0) continue
    calls++
    take({ name: p.name, from: Math.max(p.from, p.from + at - L.call), to: Math.min(p.to, p.from + at + L.call), why: 'caller' })
  }
  return joinedParts(shown)
}

/** `COPY POLREC`, `EXEC SQL INCLUDE RATES`, `%INCLUDE LIB(RATES)`, `#include "rates.h"`, `from './rates.ts'`, `import a.b.Rates;`, `from .rates import X`: the files a file takes in, by their names without folder and ending, in small letters. */
export function filesTakenIn(relPath: string, text: string): Set<string> {
  const lines = linesOf(text)
  const words = wordColumns(languageIn(relPath, lines), lines)
  const out = new Set<string>()
  const add = (name: string | undefined) => {
    const base = name?.replace(/['"<>;.]+$|^['"<]+/g, '').split(/[\\/]/).at(-1)?.replace(/\.(?:[jt]sx?|mjs|cjs|py|h|hpp|cpy|cbl|inc|css|vue)$/i, '')
    if (base && base.length > 1 && base !== '.' && base !== '..') out.add(base.toLowerCase())
  }
  for (const line of words) {
    if (!line || line.length > 400) continue
    const copy = /^\s*(?:\+\+|\/)?(?:COPY|%INCLUDE|EXEC\s+SQL\s+INCLUDE)\s+(?:[\p{L}\p{N}_#$@]+\s*[(,]\s*)?['"]?([\p{L}\p{N}_#$@-]+)/iu.exec(line)
    if (copy) add(copy[1])
    const quoted = /^\s*(?:#include\s+["<]([^">]+)[">]|(?:import|export)\b.*?['"]([^'"]+)['"]|.*\brequire\(\s*['"]([^'"]+)['"]|\}\s*from\s+['"]([^'"]+)['"])/.exec(line)
    if (quoted) add(quoted[1] ?? quoted[2] ?? quoted[3] ?? quoted[4])
    const dotted = /^\s*(?:from\s+([\w.]+)\s+import|import\s+(?:static\s+)?([\w.]+)\s*;?\s*$)/.exec(line)
    if (dotted) for (const part of (dotted[1] ?? dotted[2]!).split('.').slice(-2)) add(part)
  }
  return out
}
