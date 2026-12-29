/**
 * The code of mainframes and of IBM i (CIX-6): COBOL with its copybooks, JCL, PL/I, RPG, CL, assembler, and the
 * descriptions of screens and files (BMS, DDS).
 *
 * - A member of a library has no ending: its first lines say what it is (`memberLanguageOf`). The runner, which has the
 *   content, decides, and reports the members to platform-api (`ContentReason` `member`, repository-rules.ts). What the
 *   code graph takes for COBOL, JCL or PL/I is the same here (`nxgraph`'s mainframe-members.ts); the index also knows
 *   copybooks, assembler and maps by their first lines, which the graph finds by other ways or does not read.
 * - Five endings are other languages' too: `.prc`, `.inc`, `.mac`, `.dds` and `.s` (`languageIn`).
 * - Sources are cards of 80 columns: what stands in the first six and the last eight of them is no code, and none of the
 *   words of a file (`wordColumns`). Lines that are kept as the evidence of a rule are kept without it (`cardCode`).
 *
 * Of assembler only the names are read: the sections, entries, macros and labels.
 *
 * Browser-safe and free of Node imports.
 */
import { fileTypeOf } from './file-types.ts'
import type { CodeSymbol, SymbolKind } from './symbols.ts'

const LINE_CHARS = 2_000
/** The code of a card ends here; the rest is its number. */
const CARD_CODE = 72
const CARD = 80

/** The part of a file that says what it is: 100 whole cards, where a file has no line ends. */
export const MEMBER_HEAD_LINES = 40
export const MEMBER_HEAD_BYTES = 100 * CARD
/** How far an include file is looked at: a long comment can stand above its first statement. */
const INCLUDE_HEAD_LINES = 400

const nameOf = (relPath: string): string => relPath.slice(relPath.lastIndexOf('/') + 1).toLowerCase()

const endingOf = (relPath: string): string => {
  const name = nameOf(relPath)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1) : ''
}

const MEMBER_ENDINGS: ReadonlySet<string> = new Set(['dds', 's'])

/**
 * Whether only its content can say that the file at `relPath` is mainframe code: it has no ending and no name that says
 * what it is (`PAY001`; no `Makefile`), or one of two endings that others use more: that of DDS, which DirectX's pictures
 * have too, and `.s`, the assembler of every machine.
 */
export function canBeMember(relPath: string): boolean {
  const name = nameOf(relPath)
  return name.includes('.') ? MEMBER_ENDINGS.has(endingOf(name)) : name !== '' && fileTypeOf(name, '') === undefined
}

// ── which language ──────────────────────────────────────────────────────────

export type MemberLanguage = 'COBOL' | 'JCL' | 'PL/I' | 'Assembler' | 'BMS' | 'DDS'

const JCL_HEAD_RE = /^\/\/[A-Z@#$][A-Z0-9@#$]{0,7} +(?:JOB|PROC)(?:[ ,]|$)/
const COBOL_HEAD_RE = /^(?:.{6})?\s*(?:IDENTIFICATION|ID)\s+DIVISION\s*\./i
/** The first level of a record, in the columns that COBOL keeps for it, and a field with its picture. */
const COPYBOOK_LEVEL_RE = /^[\s\w]{6} {1,5}0?1\s+[A-Z0-9][A-Z0-9-]*(?:\s*\.|\s+(?:REDEFINES|PIC|COPY|VALUE|IS|GLOBAL|EXTERNAL)\b)/i
const COPYBOOK_FIELD_RE = /^[\s\w]{6}\s+(?:\d{1,2}\s+[A-Z0-9][A-Z0-9-]*\s+)?(?:.*\s)?PIC(?:TURE)?\s+(?:IS\s+)?[-+$*,.()\dASXZVPN9B/]+/i
const ASSEMBLER_HEAD_RE = /^(?:[A-Z@#$][A-Z0-9@#$]{0,62})?\s+(?:CSECT|RSECT|DSECT|START(?:\s+\d+)?|USING\s+\S+,\S+)\s*(?:\s.*)?$/
const MACRO_RE = /^\s+MACRO\s*(?:\s.*)?$/
const BMS_HEAD_RE = /^[A-Z@#$][A-Z0-9@#$]{0,6}\s+DFHMSD\s/
/** A line of DDS has an A in its sixth column. */
const DDS_LINE_RE = /^[\s\w]{5}A[ *\w]/i

const isComment = (line: string): boolean => /^.{6}[*/]/.test(line) || /^\s*\*/.test(line)
const withoutPliComments = (text: string): string => text.replace(/\/\*[^]*?(?:\*\/|$)/g, ' ')

function isPliProgram(head: string): boolean {
  const code = withoutPliComments(head).replace(/'[^'\n]*'/g, "''")
  return /(?:^|[;\s])[A-Z@#$_][A-Z0-9@#$_]*\s*:\s*PROC(?:EDURE)?\b[^;]*\bOPTIONS\s*\(/i.test(code)
}

/** What the first lines of a member say it is; undefined for a file that is none, such as a script or a licence. */
export function memberLanguageOf(lines: readonly string[]): Exclude<MemberLanguage, 'DDS'> | undefined {
  const head = lines.slice(0, MEMBER_HEAD_LINES)
  if (head.some(line => JCL_HEAD_RE.test(line))) return 'JCL'
  if (head.some(line => !isComment(line) && COBOL_HEAD_RE.test(line))) return 'COBOL'
  if (isPliProgram(head.join('\n'))) return 'PL/I'
  if (head.some(line => BMS_HEAD_RE.test(line))) return 'BMS'
  if (head.some(line => ASSEMBLER_HEAD_RE.test(line)) || startsWithMacro(head)) return 'Assembler'
  const code = head.filter(line => line.trim() !== '' && !isComment(line))
  return COPYBOOK_LEVEL_RE.test(code[0] ?? '') && code.some(line => COPYBOOK_FIELD_RE.test(line)) ? 'COBOL' : undefined
}

/** Whether nothing but comments stands above the word MACRO, and a line with a name below it. */
function startsWithMacro(head: readonly string[]): boolean {
  const code = head.filter(line => line.trim() !== '' && !/^\.?\*/.test(line))
  return MACRO_RE.test(code[0] ?? '') && /^(?:&?[A-Z@#$][A-Z0-9@#$]*)?\s+[A-Z@#$][A-Z0-9@#$]*(?:\s|$)/.test(code[1] ?? '')
}

/** Whether most of a file's first lines are such of DDS. */
function isDds(lines: readonly string[]): boolean {
  const head = lines.slice(0, MEMBER_HEAD_LINES).filter(line => line.trim() !== '')
  return head.length > 0 && head.filter(line => DDS_LINE_RE.test(line)).length > head.length / 2
}

/** Whether an include file holds PL/I: declarations or procedures of it come first. The graph asks the same. */
function isPliInclude(lines: readonly string[]): boolean {
  const code = withoutPliComments(lines.slice(0, INCLUDE_HEAD_LINES).join('\n').replace(/^\uFEFF/, '')).trimStart()
  return /^%?(?:DCL|DECLARE)\s+(?:\(?\s*)?(?:1\s+[A-Z@#$_][\w@#$]*\b|[A-Z@#$_][\w@#$]*(?:\s*,\s*[A-Z@#$_][\w@#$]*)*\s*\)?\s*(?:\([^)]*\)\s*)?(?:FIXED|FLOAT|BIN|DEC|CHAR|BIT|PIC|PTR|POINTER|ENTRY|FILE|LABEL|BASED|STATIC|EXT|INIT|BUILTIN|AREA|OFFSET|GRAPHIC|WIDECHAR))/i.test(code)
    || /^[A-Z@#$_][\w@#$]*\s*:\s*PROC(?:EDURE)?\b[^;]*;/i.test(code)
}

/** Whether a `.mac` file is a macro of assembler: other programs keep macros of their own under this ending. */
const isAssemblerMacro = (lines: readonly string[]): boolean =>
  startsWithMacro(lines.slice(0, INCLUDE_HEAD_LINES)) || lines.slice(0, INCLUDE_HEAD_LINES).some(line => ASSEMBLER_HEAD_RE.test(line))

/**
 * Whether a `.s` file is assembler of a mainframe, as Unix System Services name it, and not of another machine. Its
 * comments are cards with an asterisk in the first column, and a program can begin with hundreds of them.
 */
function isMainframeAssembler(lines: readonly string[]): boolean {
  const head = lines.slice(0, MEMBER_HEAD_LINES).filter(line => line.trim() !== '')
  return isAssemblerMacro(lines) || (head.length > 0 && head.every(line => /^\.?\*/.test(line)))
}

/** The languages of this file, by the ending for which the content decides; undefined when it is none of them. */
const BY_CONTENT: Record<string, (lines: readonly string[]) => MemberLanguage | undefined> = {
  prc: lines => (memberLanguageOf(lines) === 'JCL' ? 'JCL' : undefined),
  inc: lines => (isPliInclude(lines) ? 'PL/I' : undefined),
  mac: lines => (isAssemblerMacro(lines) ? 'Assembler' : undefined),
  dds: lines => (isDds(lines) ? 'DDS' : undefined),
  s: lines => (isMainframeAssembler(lines) ? 'Assembler' : undefined),
}

/** What a file is whose ending does not say it, or says another language; undefined for every other file. */
export function languageByContent(relPath: string, lines: readonly string[]): MemberLanguage | undefined {
  const ending = endingOf(relPath)
  return ending in BY_CONTENT ? BY_CONTENT[ending]!(lines) : canBeMember(relPath) ? memberLanguageOf(lines) : undefined
}

/** The language of a file by its ending in the table of file types, or by its content where the ending does not say it. */
export const languageIn = (relPath: string, lines: readonly string[]): string =>
  languageByContent(relPath, lines) ?? fileTypeOf('', endingOf(relPath))?.language ?? ''

/** Whether a `.mac` file is one of assembler; true for every other file. */
export const isMainframeFile = (relPath: string, lines: readonly string[]): boolean => endingOf(relPath) !== 'mac' || isAssemblerMacro(lines)

// ── the columns ─────────────────────────────────────────────────────────────

type CobolFormat = 'fixed' | 'variable' | 'free'

const COBOL_DIRECTIVE_RE = /(?:>>\s*SOURCE(?:\s+FORMAT)?(?:\s+IS)?\s+|\$\s*SET\b.*\bSOURCEFORMAT\s*[("']?\s*["']?)(FREE|FIXED|VARIABLE)\b/i
const COBOL_MARKER_RE = /^([ \t]*)(?:(?:IDENTIFICATION|ID|ENVIRONMENT|DATA|PROCEDURE)\s+DIVISION|(?:PROGRAM|FUNCTION|CLASS)-ID\b|(?:WORKING-STORAGE|LINKAGE)\s+SECTION|FD\s+[A-Z]|\d{1,2}[ \t]+[A-Z])/i
const CODE_CHAR_RE = /[A-Z0-9'"():.-]/i

/**
 * How a COBOL source is written: on cards (`fixed`), on cards that may be longer (`variable`), or anywhere in a line
 * (`free`). A directive says it; else the column of the first line that is a header, else whether words run over column 7,
 * where a card has no code.
 */
export function cobolFormat(lines: readonly string[]): CobolFormat {
  let over = 0
  let code = 0
  for (const line of lines) {
    const said = COBOL_DIRECTIVE_RE.exec(line.slice(0, LINE_CHARS))?.[1]
    if (said) return said.toLowerCase() as CobolFormat
    const marker = COBOL_MARKER_RE.exec(line)
    // `100    IDENTIFICATION DIVISION.` is a number and a header, not a level with a name
    if (marker && !/^\d{1,6} +(?:\S+ DIVISION|\S+-ID\b|\S+ SECTION)/i.test(line)) return marker[1]!.includes('\t') || marker[1]!.length >= 7 ? longerThanCards(lines) : 'free'
    if (line.trim() === '' || isComment(line) || code >= 200) continue
    code++
    const word = /^ {0,5}[A-Z][A-Z0-9-]*/i.exec(line)?.[0]
    if (word && word.length > 7) over++
  }
  return over >= 2 || (code > 0 && over === code) ? 'free' : longerThanCards(lines)
}

/** Whether code runs over column 72 on two lines or more, where no line has a number there. */
function longerThanCards(lines: readonly string[]): CobolFormat {
  let over = 0
  let short = 0
  let numbered = false
  for (const line of lines) {
    if (line.length <= CARD_CODE || line.includes('\t') || isComment(line)) continue
    const rest = line.slice(CARD_CODE).trimEnd()
    if (rest === '') continue
    if (CODE_CHAR_RE.test(line[CARD_CODE - 1]!) && CODE_CHAR_RE.test(line[CARD_CODE]!)) {
      if (rest.length > CARD - CARD_CODE) over++
      else short++
    } else if (line[CARD_CODE - 1] === ' ' && rest.length <= CARD - CARD_CODE) numbered = true
  }
  return over >= 2 || (!numbered && over + short >= 2) ? 'variable' : 'fixed'
}

/** Whether the cards of a file are numbered behind their code: most of the lines that are so long have a number there. */
function isNumbered(lines: readonly string[]): boolean {
  let long = 0
  let numbers = 0
  for (const line of lines) {
    if (line.length <= CARD_CODE) continue
    if (line.trimEnd().length > CARD) return false
    const rest = line.slice(CARD_CODE).trim()
    if (rest === '') continue
    long++
    if (/^[A-Z@#$]{0,5}\d{2,8}$/i.test(rest)) numbers++
  }
  return numbers > 0 && numbers >= long * 0.8
}

/** A line of COBOL without the columns that hold no code; a tab in front of the code stands for them. */
const cobolColumns = (line: string, format: CobolFormat): string => {
  if (format === 'free') return line
  const tab = line.slice(0, 7).indexOf('\t')
  return tab >= 0 ? line.slice(tab + 1) : line.slice(6, format === 'fixed' ? CARD_CODE : undefined)
}

/** The code of a card at the columns it has: those before it empty, those behind it gone. A tab in front of the code stands for the first. */
function onlyCode(line: string, format: CobolFormat | null): string {
  const tab = format ? line.slice(0, 7).indexOf('\t') : -1
  if (tab >= 0) return line.slice(0, tab).replace(/\S/g, ' ') + line.slice(tab)
  const front = format && /\S/.test(line.slice(0, 6)) ? ' '.repeat(Math.min(6, line.length)) + line.slice(6) : line
  return front.length <= CARD_CODE || format === 'variable' ? front : front.slice(0, CARD_CODE).trimEnd()
}

/** How the cards of a file are read; null where whole lines are code. */
function cardsIn(language: string, lines: readonly string[]): ((line: string) => string) | null {
  switch (language) {
    case 'COBOL': {
      const format = cobolFormat(lines)
      return format === 'free' ? null : line => onlyCode(line, format)
    }
    case 'JCL': {
      // what a step reads has numbers of its own when the statements around it have them
      const all = isNumbered(lines.filter(line => line.startsWith('//')))
      return line => (all || line.startsWith('//') ? onlyCode(line, null) : line)
    }
    case 'PL/I':
    case 'RPG':
    case 'Assembler':
    case 'BMS':
      return isNumbered(lines) ? line => onlyCode(line, null) : null
    default:
      return null
  }
}

export interface CardCode {
  /** The lines with their code only, each at the columns it had; the very lines that were given, where whole lines are code. */
  lines: readonly string[]
  /** The same of whole lines that were kept of this file, or of an earlier one in its place. */
  of(kept: string): string
}

/**
 * A file without what its cards hold beside the code: their numbers, or a mark of who changed one. An editor of a mainframe
 * writes all of them anew when somebody adds a line, and the program is the same. Taken twice it is the same again.
 */
export function cardCode(relPath: string, lines: readonly string[]): CardCode {
  const language = languageIn(relPath, lines)
  const cut = cardsIn(language, lines)
  return {
    lines: cut ? lines.map(cut) : lines,
    of: kept => {
      const own = kept.split('\n')
      // the numbers may have been taken off, or put on, since; how COBOL stands in its lines only a whole file says
      const cuts = [cut, language === 'COBOL' ? null : cardsIn(language, own)].filter(c => c !== null)
      return cuts.length === 0 ? kept : own.map(line => cuts.reduce((rest, c) => c(rest), line)).join('\n')
    },
  }
}

/** The lines of a file of `language` as its words are taken from them: without the numbers of its cards. */
export function wordColumns(language: string, lines: readonly (string | null)[]): readonly (string | null)[] {
  const all = lines.map(line => line ?? '')
  switch (language) {
    case 'COBOL': {
      const format = cobolFormat(all)
      return format === 'free' ? lines : lines.map(line => line && cobolColumns(line, format))
    }
    case 'JCL':
      return lines.map(line => (line?.startsWith('//') ? line.slice(0, CARD_CODE) : line))
    case 'PL/I':
    case 'RPG':
    case 'Assembler':
    case 'BMS':
      return isNumbered(all) ? lines.map(line => line && line.slice(0, CARD_CODE)) : lines
    default:
      return lines
  }
}

// ── COBOL ───────────────────────────────────────────────────────────────────

const COBOL_NAME = String.raw`([\p{L}\p{N}][\p{L}\p{N}_-]*)`
const DIVISION_RE = /^\s*(IDENTIFICATION|ID|ENVIRONMENT|DATA|PROCEDURE)\s+DIVISION\b/i
const SECTION_RE = new RegExp(String.raw`^\s*${COBOL_NAME}\s+SECTION(?:\s+\d+)?\s*(?:\.|$)`, 'iu')
const PARAGRAPH_RE = new RegExp(String.raw`^\s*${COBOL_NAME}\s*\.(?:\s|$)`, 'u')
const RECORD_RE = new RegExp(String.raw`^\s*0?1\s+${COBOL_NAME}`, 'u')
const ENTRY_RE = /^\s*ENTRY\s+["']([^"']{1,60})["']/i
const ID_RE = /^\s*(PROGRAM|FUNCTION|CLASS|METHOD)-ID\s*\.?\s*(?:["']?([\p{L}\p{N}@#$][\p{L}\p{N}_@#$-]*)["']?)?/iu
const ID_KINDS: Record<string, SymbolKind> = { program: 'program', function: 'function', class: 'class', method: 'method' }
/** A statement of one word: with its period it looks like a paragraph's name. */
const ONE_WORD = /^(?:exit|goback|continue|else|declaratives|eject|skip[123]|stop|return|end-[a-z]+|next|sentence|file-control|i-o-control|special-names|source-computer|object-computer|repository|author|installation|date-written|date-compiled|security|remarks)$/i
const DATA_SECTION = /^(?:file|working-storage|local-storage|linkage|report|screen|communication|configuration|input-output)$/i

function cobolSymbols(lines: readonly string[]): CodeSymbol[] {
  const format = cobolFormat(lines)
  const out: CodeSymbol[] = []
  let division = ''
  let section: string | undefined
  /** `PROGRAM-ID.` whose name is on a line below. */
  let unnamed: { kind: SymbolKind; line: number } | null = null
  /** The statement above has ended: only then does a name begin. */
  let ended = true
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!
    if (raw.length > LINE_CHARS) continue
    const card = cobolColumns(raw, format)
    if (format === 'free' ? /^[*/$]|^\s*(?:\*>|>>)/.test(card) : /^[*/D$]/i.test(card) && !raw.slice(0, 7).includes('\t')) continue
    const code = (format === 'free' || raw.slice(0, 7).includes('\t') ? card : card.slice(1)).replace(/\*>.*$/, '')
    if (code.trim() === '') continue
    // a name of a section, a paragraph or a record begins in the first four columns of the code
    const inFront = format === 'free' ? ended : /^\s{0,3}\S/.test(code)
    ended = /\.\s*$/.test(code)
    if (unnamed) {
      const name = /^\s*["']?([\p{L}\p{N}@#$][\p{L}\p{N}_@#$-]*)/u.exec(code)?.[1]
      if (name) out.push({ name, ...unnamed })
      unnamed = null
      continue
    }
    const next = DIVISION_RE.exec(code)?.[1]
    if (next) {
      division = next.toLowerCase()
      section = undefined
      continue
    }
    const id = ID_RE.exec(code)
    if (id) {
      const at = { kind: ID_KINDS[id[1]!.toLowerCase()]!, line: i + 1 }
      if (id[2]) out.push({ name: id[2], ...at })
      else unnamed = at
      continue
    }
    const entry = division === 'data' ? undefined : ENTRY_RE.exec(code)?.[1]
    if (entry) {
      out.push({ name: entry, kind: 'program', line: i + 1 })
      continue
    }
    if (!inFront) continue
    // a copybook has no divisions: it holds either
    const record = division === 'data' || division === '' ? RECORD_RE.exec(code)?.[1] : undefined
    if (record) {
      if (!/^filler$/i.test(record)) out.push({ name: record, kind: 'record', line: i + 1 })
      continue
    }
    if (division !== 'procedure' && division !== '') continue
    const named = SECTION_RE.exec(code)?.[1]
    if (named) {
      if (DATA_SECTION.test(named)) continue
      section = named
      out.push({ name: named, kind: 'section', line: i + 1 })
      continue
    }
    const paragraph = PARAGRAPH_RE.exec(code)?.[1]
    // a level alone in a line, and a statement of one word, are no names
    if (paragraph && !ONE_WORD.test(paragraph) && !(division === '' && /^\d+$/.test(paragraph))) out.push({ name: paragraph, kind: 'paragraph', line: i + 1, ...(section ? { of: section } : {}) })
  }
  return out
}

// ── JCL ─────────────────────────────────────────────────────────────────────

const JCL_NAME = String.raw`([A-Z@#$][A-Z0-9@#$]{0,7})`
const JOB_RE = new RegExp(String.raw`^\/\/${JCL_NAME}\s+(JOB|PROC)(?:[\s,]|$)`, 'i')
const EXEC_RE = new RegExp(String.raw`^\/\/(?:${JCL_NAME})?\s+EXEC\s+(\S+)`, 'i')
/** The program of a step, or the procedure it runs with or without the word; `*.` points at another step. */
const RUNS_RE = new RegExp(String.raw`^(?:(PGM|PROC)=)?${JCL_NAME}(?:,|$)`, 'i')
const DATA_RE = /^\/\/\S*\s+DD\s+(\*|DATA)(?:,|\s|$)(?:.*\bDLM=(?:'([^']{2})'|(\S{2})))?/i
/** What TSO is told to run, in the lines that a step reads. */
const RUN_PROGRAM_RE = /\bRUN\s+PROG(?:RAM)?\s*\(\s*([A-Z@#$][A-Z0-9@#$]{0,7})\s*\)/i

function jclSymbols(lines: readonly string[]): CodeSymbol[] {
  const out: CodeSymbol[] = []
  /** The jobs and procedures the line is in: a job can hold procedures. */
  const inside: string[] = []
  let step: CodeSymbol | undefined
  /** What ends the lines that a step reads; null outside of them. */
  let until: string | null = null
  let slashesAreData = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.slice(0, CARD_CODE)
    if (until !== null) {
      if (line.startsWith(until)) until = null
      else if (slashesAreData || !line.startsWith('//')) {
        const program = RUN_PROGRAM_RE.exec(line)?.[1]
        if (program && step) step.text = step.text ? `${step.text}, RUN PROGRAM(${program})` : `RUN PROGRAM(${program})`
        continue
      } else until = null
    }
    if (!line.startsWith('//') || line.startsWith('//*')) continue
    const job = JOB_RE.exec(line)
    if (job) {
      const isJob = job[2]!.toUpperCase() === 'JOB'
      if (isJob) inside.length = 0
      out.push({ name: job[1]!, kind: isJob ? 'job' : 'procedure', line: i + 1, ...(inside[0] ? { of: inside[0] } : {}) })
      inside.unshift(job[1]!)
      step = undefined
      continue
    }
    if (/^\/\/\S*\s+PEND\b/i.test(line)) {
      inside.shift()
      step = undefined
      continue
    }
    const exec = EXEC_RE.exec(line)
    if (exec) {
      const runs = RUNS_RE.exec(exec[2]!)
      step = {
        name: exec[1] ?? `STEP@${i + 1}`,
        kind: 'step',
        line: i + 1,
        ...(inside[0] ? { of: inside[0] } : {}),
        ...(runs ? { text: `${(runs[1] ?? 'PROC').toUpperCase()}=${runs[2]!}` } : {}),
      }
      out.push(step)
      continue
    }
    const data = DATA_RE.exec(line)
    if (data) {
      until = data[2] ?? data[3] ?? '/*'
      slashesAreData = data[1]!.toUpperCase() === 'DATA' || until !== '/*'
    }
  }
  return out
}

// ── PL/I ────────────────────────────────────────────────────────────────────

const PLI_NAME = String.raw`([\p{L}@#$_][\p{L}\p{N}@#$_]*)`
const PLI_PROCEDURE_RE = new RegExp(String.raw`(?<=^|[;\s:)])${PLI_NAME}\s*:\s*(PROC(?:EDURE)?|ENTRY|PACKAGE)\b(?!\s*[:=])([^;]*)`, 'giu')
const PLI_RECORD_RE = new RegExp(String.raw`(?<=^|[;\s])%?(?:DCL|DECLARE)\s+1\s+${PLI_NAME}`, 'giu')

/** The text without its comments and strings, which leave their room behind. */
const blankPli = (text: string): string => text.replace(/\/\*[^]*?(?:\*\/|$)|'(?:[^'\n]|'')*'/g, found => found.replace(/[^\n]/g, ' '))

function pliSymbols(lines: readonly string[]): CodeSymbol[] {
  const cards = isNumbered(lines) ? lines.map(line => line.slice(0, CARD_CODE)) : lines
  const text = blankPli(cards.join('\n'))
  const found: Array<{ at: number; name: string; kind: SymbolKind }> = []
  for (const m of text.matchAll(PLI_PROCEDURE_RE)) {
    const what = m[2]!.toUpperCase()
    found.push({ at: m.index, name: m[1]!, kind: what === 'PACKAGE' ? 'package' : /\bOPTIONS\s*\([^)]*\bMAIN\b/i.test(m[3]!) ? 'program' : 'procedure' })
  }
  for (const m of text.matchAll(PLI_RECORD_RE)) found.push({ at: m.index + m[0].length - m[1]!.length, name: m[1]!, kind: 'record' })
  found.sort((a, b) => a.at - b.at)
  const out: CodeSymbol[] = []
  let line = 1
  let from = 0
  for (const { at, name, kind } of found) {
    for (let next = text.indexOf('\n', from); next >= 0 && next < at; next = text.indexOf('\n', from)) {
      line++
      from = next + 1
    }
    out.push({ name, kind, line })
  }
  return out
}

// ── RPG and CL ──────────────────────────────────────────────────────────────

const RPG_NAME = String.raw`([\p{L}@#$_][\p{L}\p{N}@#$_]*)`
const RPG_FREE_RE = new RegExp(String.raw`^\s*(dcl-proc|dcl-ds|begsr)\s+${RPG_NAME}`, 'iu')
const RPG_KINDS: Record<string, SymbolKind> = { 'dcl-proc': 'procedure', 'dcl-ds': 'record', begsr: 'function' }

/** Free form anywhere in a line, or the columns of RPG IV (`.rpgle`) and RPG III, whose sixth says what a line is. */
function rpgSymbols(lines: readonly string[]): CodeSymbol[] {
  const out: CodeSymbol[] = []
  /** A long name has a line of its own, with three dots behind it. */
  let long = ''
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (line.length > LINE_CHARS || line[6] === '*' || /^\s*\/\//.test(line)) continue
    const free = RPG_FREE_RE.exec(line)
    if (free) {
      out.push({ name: free[2]!, kind: RPG_KINDS[free[1]!.toLowerCase()]!, line: i + 1 })
      continue
    }
    const what = line[5]?.toUpperCase()
    if (what === 'P' || what === 'D') {
      const dots = /^\s*([\p{L}\p{N}@#$_]+)\.\.\.\s*$/u.exec(line.slice(6))?.[1]
      if (dots) {
        long += dots
        continue
      }
      const name = long + line.slice(6, 21).trim()
      long = ''
      const isBegin = what === 'P' ? line[23]?.toUpperCase() === 'B' : line.slice(23, 25).toUpperCase() === 'DS'
      if (isBegin && name) out.push({ name, kind: what === 'P' ? 'procedure' : 'record', line: i + 1 })
    } else if (what === 'C') {
      const name = line.slice(25, 30).toUpperCase() === 'BEGSR' ? line.slice(11, 25) : line.slice(27, 32).toUpperCase() === 'BEGSR' ? line.slice(17, 27) : ''
      if (name.trim()) out.push({ name: name.trim(), kind: 'function', line: i + 1 })
    } else if (what === 'I' && line.slice(18, 20).toUpperCase() === 'DS' && line.slice(6, 12).trim()) {
      out.push({ name: line.slice(6, 12).trim(), kind: 'record', line: i + 1 })
    }
  }
  return out
}

function clSymbols(lines: readonly string[]): CodeSymbol[] {
  const out: CodeSymbol[] = []
  blankPli(lines.join('\n')).split('\n').forEach((line, i) => {
    if (line.length > LINE_CHARS) return
    const routine = /^\s*(?:[A-Z$#@][\w.$#@]*:\s*)?SUBR\s+(?:SUBR\(\s*)?([A-Z$#@][\w.$#@]*)/i.exec(line)?.[1]
    const label = routine ? undefined : /^\s*([A-Z$#@][\w.$#@]*):(?!=)/i.exec(line)?.[1]
    if (routine) out.push({ name: routine, kind: 'function', line: i + 1 })
    else if (label) out.push({ name: label, kind: 'label', line: i + 1 })
  })
  return out
}

// ── REXX ────────────────────────────────────────────────────────────────────

/** The routines of a script: a label begins each, and nothing else tells them from a place that `signal` goes to. */
function rexxSymbols(lines: readonly string[]): CodeSymbol[] {
  const out: CodeSymbol[] = []
  blankPli(lines.join('\n')).split('\n').forEach((line, i) => {
    if (line.length > LINE_CHARS) return
    const name = /^\s*([A-Z_$#@!?][\w.$#@!?]*):(?![:=])/i.exec(line)?.[1]
    if (name) out.push({ name, kind: 'function', line: i + 1 })
  })
  return out
}

// ── assembler, screens and files ────────────────────────────────────────────

/** A statement of IBM's assembler: a name in the first column or none, the operation, its operands. */
const STATEMENT_RE = /^([A-Z@#$_&][A-Z0-9@#$_&]*)?\s+([A-Z@#$][A-Z0-9@#$]*)(?:\s+(\S+))?/
/** What a name stands in front of without being a place in the code. */
const NO_PLACE: ReadonlySet<string> = new Set([
  'DC', 'EQU', 'DCB', 'ACB', 'RPL', 'EXLST', 'CCW', 'CCW0', 'CCW1', 'LTORG', 'ORG', 'USING', 'DROP', 'TITLE', 'COPY', 'EJECT', 'SPACE', 'PRINT', 'END',
  'AMODE', 'RMODE', 'EXTRN', 'WXTRN', 'MEND', 'SETA', 'SETB', 'SETC', 'GBLA', 'GBLB', 'GBLC', 'LCLA', 'LCLB', 'LCLC', 'OPSYN', 'ALIAS', 'CATTR', 'XATTR',
])

function assemblerSymbols(lines: readonly string[]): CodeSymbol[] {
  const out: CodeSymbol[] = []
  /** The line of the word MACRO: the next statement has the macro's name. */
  let macroAt: number | null = null
  let inFields = false
  /** The names that other programs may call, with the lines that say so. */
  const entries = new Map<string, number>()
  const place = (name: string, line: number, kind: SymbolKind) => {
    out.push({ name, kind: entries.delete(name) ? 'function' : kind, line })
  }
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!
    if (raw.length > LINE_CHARS || /^(?:\.?\*|\s*;)/.test(raw)) continue
    // assemblers of other machines: `main:`, `main PROC`, `swap MACRO a, b`, `%macro swap 2`
    const other = /^\s*([A-Za-z_.$?@][\w.$?@]*):(?!=)/.exec(raw)?.[1]
    if (other) {
      out.push({ name: other, kind: 'label', line: i + 1 })
      continue
    }
    const named = /^\s*([A-Za-z_$?@][\w$?@]*)\s+(PROC|MACRO)\b/i.exec(raw) ?? /^\s*()%i?(macro)\s+([\w$?@.]+)/i.exec(raw)
    if (named && macroAt === null) {
      out.push({ name: named[3] ?? named[1]!, kind: /^proc$/i.test(named[2]!) ? 'function' : 'macro', line: i + 1 })
      continue
    }
    const statement = STATEMENT_RE.exec(raw.slice(0, CARD_CODE))
    if (!statement) continue
    const [, name, op, operands = ''] = statement as unknown as [string, string | undefined, string, string | undefined]
    if (macroAt !== null) {
      out.push({ name: op, kind: 'macro', line: i + 1 })
      macroAt = null
      continue
    }
    if (op === 'MACRO') macroAt = i
    else if (op === 'CSECT' || op === 'RSECT' || op === 'START') {
      inFields = false
      if (name) {
        entries.delete(name)
        out.push({ name, kind: 'section', line: i + 1 })
      }
    } else if (op === 'DSECT') {
      inFields = true
      if (name) out.push({ name, kind: 'record', line: i + 1 })
    } else if (op === 'ENTRY') {
      for (const entry of operands.split(',')) if (/^[A-Z@#$_][A-Z0-9@#$_]*$/.test(entry) && !out.some(s => s.name === entry)) entries.set(entry, i + 1)
    } else if (name && !inFields && !name.startsWith('&')) {
      // `LOOP DS 0H` and `LOOP EQU *` name the place where they stand
      const isPlace = op === 'DS' ? /^0[A-Z]$/.test(operands) : op === 'EQU' ? operands === '*' : !NO_PLACE.has(op)
      if (isPlace) place(name, i + 1, 'label')
    }
  }
  // what stands before data, or in another file
  for (const [name, line] of entries) out.push({ name, kind: 'function', line })
  return out.sort((a, b) => a.line - b.line)
}

/** A set of maps, its maps and their named fields. */
function bmsSymbols(lines: readonly string[]): CodeSymbol[] {
  const out: CodeSymbol[] = []
  let map: string | undefined
  lines.forEach((line, i) => {
    const m = /^([A-Z@#$][A-Z0-9@#$]*)?\s+DFHM(SD|DI|DF)\b(.*)$/i.exec(line.slice(0, CARD_CODE))
    const name = m?.[1]
    if (!m || !name || /\bTYPE=FINAL\b/i.test(m[3]!)) return
    const what = m[2]!.toUpperCase()
    out.push({ name, kind: what === 'DF' ? 'control' : 'map', line: i + 1, ...(what === 'DF' && map ? { of: map } : {}) })
    if (what === 'DI') map = name
  })
  return out
}

/** The record formats of a file, a display or a printer of IBM i. */
function ddsSymbols(lines: readonly string[]): CodeSymbol[] {
  const out: CodeSymbol[] = []
  lines.forEach((line, i) => {
    if (!DDS_LINE_RE.test(line) || line[6] === '*' || line[16]?.toUpperCase() !== 'R') return
    const name = line.slice(18, 28).trim()
    if (name) out.push({ name, kind: 'record', line: i + 1 })
  })
  return out
}

/** The readers of this file, by the name of the language in the table of file types. */
export const MAINFRAME_READERS: Record<string, (lines: readonly string[]) => CodeSymbol[]> = {
  'COBOL': cobolSymbols,
  'JCL': jclSymbols,
  'PL/I': pliSymbols,
  'RPG': rpgSymbols,
  'IBM i CL': clSymbols,
  'REXX': rexxSymbols,
  'Assembler': assemblerSymbols,
  'BMS': bmsSymbols,
  'DDS': ddsSymbols,
}
