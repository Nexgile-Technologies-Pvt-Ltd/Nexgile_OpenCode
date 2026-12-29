/**
 * The pieces of a file of code that somebody would call one thing: a paragraph of COBOL, a step of a job, a function or a
 * method (OLD-2: each of them is about the business or technical). What stands between them is a piece too, so every line of
 * code is in exactly one: `declarations` are the data of a program, its imports and the fields of a class.
 *
 * - The names are those of `extractSymbols`. A piece goes from its name, with the comments and annotations right above it, to
 *   the next one. A function inside a function belongs to it, and so does the paragraph that only says EXIT.
 * - A piece of more than `CODE_PIECE_LIMITS.lines` lines is cut into parts, at a record, a label or an empty line where
 *   there is one.
 * - `words` is what the piece says without the columns that hold no code (the numbers on the cards of a mainframe) and
 *   without other spacing: two pieces with the same words are the same code. A header that stands with the first piece below
 *   it is not in its words, so that piece stays the same when another one is written in front of it.
 *
 * Pure and browser-safe. What is code at all is `isCodeToSort`'s answer: settings, data, documents, styles and what a
 * program does not run are not.
 */
import { fileTypeOf } from './file-types.ts'
import { canBeMember, languageByContent, languageIn, wordColumns } from './mainframe-code.ts'
import { DELPHI_FORM, partEnd, PASCAL, withoutNotes } from './pascal-symbols.ts'
import { extractSymbols, fileExtension, type CodeSymbol, type SymbolKind } from './symbols.ts'

export const CODE_PIECE_KINDS = ['function', 'paragraph', 'section', 'step', 'rule', 'declarations', 'lines'] as const
/** `lines`: code of a file in which nothing has a name. */
export type CodePieceKind = (typeof CODE_PIECE_KINDS)[number]

export const CODE_PIECE_LIMITS = {
  /** Lines of one piece: more are cut into parts. */
  lines: 250,
  /** Characters of one piece, for lines that are long. */
  chars: 24_000,
  /** A label starts a piece of its own only behind so many lines of code. */
  labelAfter: 30,
  nameChars: 200,
} as const

export interface CodePiece {
  kind: CodePieceKind
  /** What the code calls it, with the class or section it is in (`Invoice.total`); of what has no name the file's own. */
  name: string
  /** 1-based, both inclusive. */
  from: number
  to: number
  /** Which part of a long piece it is; absent when it is whole. */
  part?: { nth: number; of: number }
  /** Lines with code: neither empty nor a comment. */
  codeLines: number
  words: string
}

const NOT_SORTED: ReadonlySet<string> = new Set(['CSS', 'SVG', 'JSP tag library', 'IBM i binder language', 'Protocol Buffers', 'GraphQL', 'ASN.1', 'Erlang application'])
const DATABASE: ReadonlySet<string> = new Set(['SQL', 'PL/SQL'])

/** Whether a file is code of which somebody can say that it is about the business. By its name; of a mainframe's member without an ending by its lines too, once they are known. */
export function isCodeToSort(relPath: string, lines?: readonly string[]): boolean {
  const base = relPath.slice(relPath.lastIndexOf('/') + 1).toLowerCase()
  const type = fileTypeOf(base, fileExtension(relPath))
  // a member of a library, and an ending that others use too: only the lines say what it is
  if (!type) return lines === undefined ? canBeMember(relPath) || endsAsMember(base) : languageByContent(relPath, lines) !== undefined
  if (NOT_SORTED.has(type.language)) return false
  // of a window only its queries say what the business does: which of them has one, its lines say
  if (type.language === DELPHI_FORM && lines !== undefined) return extractSymbols(relPath, lines).some((s) => s.kind === 'dataset')
  return type.index && (type.group === 'source' || type.group === 'page' || DATABASE.has(type.language))
}

const endsAsMember = (base: string): boolean => /\.(?:prc|inc|dds|mac)$/.test(base)

const ROUTINES: Partial<Record<SymbolKind, CodePieceKind>> = {
  function: 'function', method: 'function', procedure: 'function', trigger: 'function', handler: 'function', macro: 'function', program: 'function', notebook: 'function',
  paragraph: 'paragraph', section: 'section', step: 'step', rule: 'rule', decision: 'rule', process: 'rule',
}
/** What stands beside the routines: it begins a piece only behind one. */
const HOLDERS: ReadonlySet<SymbolKind> = new Set(['class', 'interface', 'type', 'enum', 'module', 'package', 'variable', 'record', 'job'])
const LABELS: ReadonlySet<SymbolKind> = new Set(['label', 'map'])
const CLASSES: ReadonlySet<SymbolKind> = new Set(['class', 'interface', 'enum', 'module', 'package'])
const ON_CARDS: ReadonlySet<string> = new Set(['COBOL', 'JCL', 'PL/I', 'RPG', 'IBM i CL', 'REXX', 'Assembler', 'BMS', 'DDS', 'SAS'])

const HASH = /^#(?!include|define|if|else|endif|region|pragma)/
const NOTES: Record<string, RegExp> = {
  'JCL': /^\/\/\*/, 'Assembler': /^[*.]\*?/, 'BMS': /^\*/, 'SQL': /^(?:--|\/\*|\*)/, 'PL/SQL': /^(?:--|\/\*|\*)/, 'Lua': /^--/, 'Haskell': /^(?:--|\{-)/, 'Elm': /^--/,
  'Python': HASH, 'Shell': HASH, 'Ruby': HASH, 'Perl': HASH, 'R': HASH, 'PowerShell': /^(?:#|<#)/, 'Elixir': HASH, 'Julia': HASH, 'Nim': HASH, 'Rego': HASH,
  'Visual Basic': /^(?:'|REM\b)/i, 'Visual Basic 6': /^(?:'|REM\b)/i, 'Windows batch': /^(?:::|@?REM\b)/i, 'Erlang': /^%/, 'Clojure': /^;/, 'OCaml': /^\(\*/, 'ABAP': /^[*"]/, 'RPG': /^(?:\*|\/\/)/,
  'HTML': /^<!--/, 'Facelets': /^<!--/, 'XAML': /^<!--/,
}
const SLASHES = /^(?:\/\/|\/\*|\*(?!\w)|<!--|<%--)/
const ANNOTATION = /^(?:@\w|\[[A-Z]\w*[\])(,]|#\[)/
const COBOL_NOTE = /^(?:[*/]|\*>)/

/** Whether a line says nothing that a program does; `words`: the line without the columns that hold no code. */
function isNote(language: string, words: string): boolean {
  const text = words.trim()
  if (text === '') return true
  return language === 'COBOL' ? COBOL_NOTE.test(words) || text.startsWith('*>') : (NOTES[language] ?? SLASHES).test(text)
}

/** `own`: where its own code begins, below a header that stands with it. */
interface Range {
  kind: CodePieceKind
  name: string
  from: number
  own: number
  to: number
}

interface Start {
  line: number
  kind: CodePieceKind
  name: string
  /** It may be left out: the piece before goes on. */
  label?: true
  /** Only behind a routine. */
  holder?: true
}

const indentOf = (line: string): number => line.length - line.trimStart().length

const NO_METHOD = /^(?:return|new|else|if|for|while|switch|catch|throw|try|do|case|synchronized|using|lock|foreach|await|yield|goto|assert|super|this)$/
/** A method without a word like `public` in front of it, and a constructor: the index does not name them. */
const JAVA_METHOD = /^[ \t]+(?:(?:@\w+(?:\([^)]*\))?|public|protected|private|static|final|abstract|synchronized|internal|override|virtual|async)[ \t]+)*(?:<[^>]{1,80}>[ \t]+)?(?:([\w.$]+(?:<[^()=;]{0,120}>)?(?:\[\])*)[ \t]+)?([A-Za-z_$][\w$]*)[ \t]*\((?:[^;=]*(?:\{.*|,|\(|\)))?[ \t]*$/

/** What the index names, with the methods it does not. */
function withJavaMethods(symbols: readonly CodeSymbol[], lines: readonly string[]): CodeSymbol[] {
  const named = new Set(symbols.map((s) => s.line))
  const classes = new Set(symbols.filter((s) => CLASSES.has(s.kind)).map((s) => s.name))
  const more = lines.flatMap((line, i): CodeSymbol[] => {
    if (named.has(i + 1) || line.length > 400) return []
    const m = JAVA_METHOD.exec(line)
    if (!m || NO_METHOD.test(m[2]!) || (m[1] !== undefined && NO_METHOD.test(m[1])) || (m[1] === undefined && !classes.has(m[2]!))) return []
    // a call that runs over lines ends otherwise: the head of a method is followed by its brace
    const head = lines.slice(i, i + 12).join('\n')
    const brace = head.indexOf('{')
    return brace > 0 && !head.slice(0, brace).includes(';') ? [{ name: m[2]!, kind: 'method', line: i + 1 }] : []
  })
  return more.length === 0 ? [...symbols] : [...symbols, ...more].sort((a, b) => a.line - b.line)
}

/** The functions of a file that do not stand inside another function. */
function outerOnly(symbols: readonly CodeSymbol[], lines: readonly string[]): CodeSymbol[] {
  let open: { indent: number; line: number } | null = null
  return symbols.filter((s) => {
    if (ROUTINES[s.kind] === undefined) return true
    const indent = indentOf(lines[s.line - 1] ?? '')
    if (open && indent > open.indent) {
      const inside = open.indent
      // it goes on until something stands as far left as it does: its own closing brace, or what comes behind it
      const ended = lines.slice(open.line, s.line - 1).some((l) => l.trim() !== '' && indentOf(l) <= inside && !/^\s*[)\]{]/.test(l))
      if (!ended) return false
    }
    open = { indent, line: s.line }
    return true
  })
}

/** Where the code of a COBOL program begins, below its data. */
const PROCEDURE = /^\s*PROCEDURE\s+DIVISION\b/i
/** The name of a section, or of the part of a program below its data, on a line of its own. */
const COBOL_HEADER = /^\s*(?:PROCEDURE\s+DIVISION\b.*|[\p{L}\p{N}_-]+\s+SECTION(?:\s+\d+)?)\.\s*$/iu

/** How many lines of code a piece may have and still be only the head of what comes behind it. */
function headerLines(language: string, kind: CodePieceKind, words: readonly string[]): number {
  if (language === 'COBOL') return kind === 'section' ? words.filter((w) => COBOL_HEADER.test(w)).length : kind === 'declarations' ? 1 : 0
  return kind === 'declarations' || (language === 'JCL' && kind === 'function') ? 1 : 0
}

const ONLY_EXIT = /^(?:[\p{L}\p{N}_-]+\s*\.\s*)?(?:EXIT|CONTINUE)\s*\.?$/iu

/** The queries of a form, each with the part it stands in. How a window looks, with its pictures written out in numbers, is in no piece. */
function queriesOf(relPath: string, lines: readonly string[]): Range[] {
  const ranges: Range[] = []
  for (const s of extractSymbols(relPath, lines)) {
    if (s.kind !== 'dataset' || s.line <= (ranges.at(-1)?.to ?? 0)) continue
    ranges.push({ kind: 'function', name: (s.of ? `${s.of}.${s.name}` : s.name).slice(0, CODE_PIECE_LIMITS.nameChars), from: s.line, own: s.line, to: partEnd(lines, s.line) })
  }
  return ranges
}

function startsOf(relPath: string, language: string, lines: readonly string[], words: readonly string[], file: string): Start[] {
  const found = extractSymbols(relPath, lines)
  // the reader of Pascal says itself which routine stands inside another one
  const symbols = language === PASCAL ? found.filter((s) => s.kind !== 'function' || s.of === undefined) : ON_CARDS.has(language) ? found : outerOnly(language === 'Java' || language === 'C#' ? withJavaMethods(found, lines) : found, lines)
  const starts: Start[] = []
  const classes: Array<{ name: string; indent: number }> = []
  for (const s of symbols) {
    const kind = ROUTINES[s.kind]
    const indent = indentOf(lines[s.line - 1] ?? '')
    while (classes.length > 0 && indent <= classes.at(-1)!.indent) classes.pop()
    const of = s.of ?? classes.at(-1)?.name
    const name = (of ? `${of}.${s.name}` : s.name).slice(0, CODE_PIECE_LIMITS.nameChars)
    // PROGRAM-ID stands above the data, and no code begins there
    if (kind !== undefined && !(language === 'COBOL' && s.kind === 'program' && !/^\s*ENTRY\b/i.test(words[s.line - 1] ?? ''))) starts.push({ line: s.line, kind, name })
    else if (LABELS.has(s.kind)) starts.push({ line: s.line, kind: 'lines', name, label: true })
    else if (HOLDERS.has(s.kind)) starts.push({ line: s.line, kind: 'declarations', name, holder: true })
    if (CLASSES.has(s.kind) && !ON_CARDS.has(language)) classes.push({ name: s.name, indent })
  }
  if (language === 'COBOL') {
    const at = words.findIndex((w) => PROCEDURE.test(w.replace(/^ /, '')))
    if (at > 0) starts.push({ line: at + 1, kind: 'section', name: found.find((s) => s.kind === 'program')?.name ?? 'PROCEDURE DIVISION' })
  }
  return starts.sort((a, b) => a.line - b.line)
}

/** The pieces of a file's text, in its order; none for an empty one. */
export function codePieces(relPath: string, text: string): CodePiece[] {
  const lines = text.split(/\r\n|\r|\n/)
  while (lines.length > 0 && lines.at(-1)!.trim() === '') lines.pop()
  if (lines.length === 0) return []
  const language = languageIn(relPath, lines)
  const words = wordColumns(language, lines).map((l) => l ?? '')
  const code = language === PASCAL ? withoutNotes(lines).map((l) => l.trim() !== '') : words.map((w) => !isNote(language, w))
  const codeIn = (from: number, to: number) => {
    let n = 0
    for (let i = from; i <= to; i++) if (code[i - 1]) n++
    return n
  }
  const file = relPath.slice(relPath.lastIndexOf('/') + 1).slice(0, CODE_PIECE_LIMITS.nameChars)
  const all = startsOf(relPath, language, lines, words, file)

  const pieces: Array<Omit<Range, 'to'>> = [{ kind: all.some((s) => !s.label) ? 'declarations' : 'lines', name: file, from: 1, own: 1 }]
  for (const s of all) {
    const open = pieces.at(-1)!
    let { line } = s
    while (line - 1 > open.from && line >= 2 && words[line - 2]!.trim() !== '' && (!code[line - 2] || ANNOTATION.test(words[line - 2]!.trim()))) line--
    if (s.holder && open.kind === 'declarations') continue
    if (s.label && codeIn(open.from, line - 1) < CODE_PIECE_LIMITS.labelAfter) continue
    // a header alone, or nothing at all, stands with what comes behind it
    const alone = codeIn(open.from, line - 1) <= headerLines(language, open.kind, words.slice(open.from - 1, line - 1))
    if (alone) pieces.pop()
    pieces.push({ kind: s.kind, name: s.name, from: alone ? open.from : line, own: line })
  }

  const ranges = pieces.map((p, i) => ({ ...p, to: (pieces[i + 1]?.from ?? lines.length + 1) - 1 }))
  const joined: Range[] = language === DELPHI_FORM ? queriesOf(relPath, lines) : []
  for (const r of language === DELPHI_FORM ? [] : ranges) {
    const only = words.slice(r.from - 1, r.to).filter((_, i) => code[r.from - 1 + i]).map((w) => w.trim())
    const before = joined.at(-1)
    if (before && r.kind === 'paragraph' && ONLY_EXIT.test(only.join(' '))) before.to = r.to
    else joined.push(r)
  }
  const cuts = new Set(all.filter((s) => s.label || s.holder).map((s) => s.line))
  return joined.flatMap((r) => partsOf(r, lines, cuts).flatMap((p, i, parts): CodePiece[] => {
    const codeLines = codeIn(p.from, p.to)
    if (codeLines === 0 && parts.length === 1) return []
    return [{ kind: r.kind, name: r.name, ...p, ...(parts.length > 1 ? { part: { nth: i + 1, of: parts.length } } : {}), codeLines, words: wordsOf(words, i === 0 && r.own <= p.to ? { from: r.own, to: p.to } : p) }]
  }))
}

/** What a file of code is in an old system (OLD-1): its language, and whether it is a program or a job of the mainframe. */
export interface CodeFile {
  /** By its ending or its lines; empty: nothing says it. */
  language: string
  /** One for a file, also when several stand in it; null: a copybook, a class, a script. */
  unit: 'program' | 'job' | null
}

/** Languages of which every file is a program that is called by its name, unless others include it. */
const PROGRAMS_BY_FILE: ReadonlySet<string> = new Set(['RPG', 'IBM i CL', 'REXX', 'SAS'])
const INCLUDED = /\.(?:rpgleinc|rpginc)$/i

export function codeFileOf(relPath: string, text: string): CodeFile {
  const lines = text.split(/\r\n|\r|\n/)
  const language = languageIn(relPath, lines)
  if (PROGRAMS_BY_FILE.has(language)) return { language, unit: INCLUDED.test(relPath) || text.trim() === '' ? null : 'program' }
  const has = (...kinds: SymbolKind[]) => extractSymbols(relPath, lines).some((s) => kinds.includes(s.kind) && s.of === undefined)
  // a procedure of a library is part of the jobs that run it
  if (language === 'JCL') return { language, unit: has('job') ? 'job' : null }
  if (language === 'COBOL') return { language, unit: has('program') ? 'program' : null }
  // a procedure that others call is compiled for itself, as one with OPTIONS(MAIN) is
  if (language === 'PL/I') return { language, unit: has('program', 'procedure') ? 'program' : null }
  if (language === 'Assembler') return { language, unit: has('section') ? 'program' : null }
  return { language, unit: null }
}

const wordsOf = (words: readonly string[], { from, to }: { from: number; to: number }): string =>
  words.slice(from - 1, to).map((w) => w.trim().replace(/\s+/g, ' ')).filter((w) => w !== '').join('\n')

/** A long piece in parts, cut where a record or a label begins, else at an empty line, else where it is full. */
function partsOf(piece: { from: number; to: number }, lines: readonly string[], cuts: ReadonlySet<number>): Array<{ from: number; to: number }> {
  const parts: Array<{ from: number; to: number }> = []
  let { from } = piece
  while (from <= piece.to) {
    let to = from
    let chars = lines[from - 1]!.length
    while (to < piece.to && to - from + 1 < CODE_PIECE_LIMITS.lines && chars + lines[to]!.length + 1 <= CODE_PIECE_LIMITS.chars) chars += lines[to++]!.length + 1
    if (to < piece.to) {
      const least = from + Math.floor((to - from) * 0.6)
      const at = (test: (line: number) => boolean) => {
        for (let line = to; line > least; line--) if (test(line + 1)) return line
        return null
      }
      to = at((line) => cuts.has(line)) ?? at((line) => lines[line - 2]!.trim() === '') ?? to
    }
    parts.push({ from, to })
    from = to + 1
  }
  return parts
}

/** The lines of a piece, as they are shown and read: a very long line is cut. */
export const pieceText = (text: string, { from, to }: { from: number; to: number }): string =>
  text.split(/\r\n|\r|\n/).slice(from - 1, to).map((l) => (l.length > 1_000 ? `${l.slice(0, 1_000)}…` : l)).join('\n')

/**
 * What two pieces are called alike by: the name of a paragraph without its number (`9000-CLOSE-FILES` and `0900-CLOSE-FILES`),
 * of a method without its class. Empty for what has no name of its own.
 */
export function likeName(kind: CodePieceKind, name: string): string {
  if (kind === 'declarations' || kind === 'lines') return ''
  const last = name.slice(name.lastIndexOf('.') + 1)
  return last.toLowerCase().replace(/^[a-z]?\d+[-_]?/, '').replace(/[-_]?\d+$/, '').replace(/[-_]+/g, '-')
}
