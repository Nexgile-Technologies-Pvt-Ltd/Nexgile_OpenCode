/**
 * Lines and the one-line tests the block parser and the serializer share. Every test reads one line
 * and runs in time linear in it: no regular expression here has a quantifier inside a quantifier
 * that could match the same text two ways.
 */

export interface Line {
  /** Without its line ending. */
  text: string
  /** Offset of the line's first character in the whole text. */
  start: number
  /** Offset just past `text`, where the line ending starts. */
  end: number
  /** `\r\n`, `\n`, or `''` on a last line without one. */
  eol: string
}

/** Split text into lines from `from`, keeping each line's own ending. */
export function splitLines(text: string, from = 0): Line[] {
  const lines: Line[] = []
  let offset = from
  while (offset <= text.length) {
    const newline = text.indexOf('\n', offset)
    const stop = newline === -1 ? text.length : newline
    // A carriage return ends a line only before a line feed (as both tasks.md readers split lines).
    const crlf = newline !== -1 && stop > offset && text.charCodeAt(stop - 1) === 13
    const end = crlf ? stop - 1 : stop
    lines.push({ text: text.slice(offset, end), start: offset, end, eol: newline === -1 ? '' : crlf ? '\r\n' : '\n' })
    if (newline === -1) break
    offset = newline + 1
  }
  return lines
}

export function isBlank(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    if (ch !== 32 && ch !== 9) return false
  }
  return true
}

/** Columns of leading whitespace; a tab counts 4 (as the spec grammar reads indentation). */
export function indentOf(text: string): number {
  let width = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    if (ch === 32) width++
    else if (ch === 9) width += 4
    else break
  }
  return width
}

/** The leading spaces and tabs of a line, as written. */
export function leadingWhitespace(text: string): string {
  let i = 0
  while (i < text.length && (text[i] === ' ' || text[i] === '\t')) i++
  return text.slice(0, i)
}

/** The line without up to `columns` columns of leading whitespace (a tab counts 4). */
export function stripColumns(text: string, columns: number): string {
  let width = 0
  let i = 0
  while (i < text.length && width < columns) {
    if (text[i] === ' ') width++
    else if (text[i] === '\t') {
      if (width + 4 > columns) break
      width += 4
    } else break
    i++
  }
  return text.slice(i)
}

/** A fence opener as the spec grammar reads one (`lines.ts` FENCE): up to three spaces, then three or more backticks or tildes. */
export const FENCE_OPEN = /^( {0,3})(`{3,}|~{3,})(.*)$/

/** Whether `text` closes a fence opened with `fence`: the same character, at least as many, nothing else but whitespace (as the grammar closes one). */
export function closesFence(text: string, fence: string): boolean {
  const open = FENCE_OPEN.exec(text)
  if (!open) return false
  const run = open[2]!
  return run[0] === fence[0] && run.length >= fence.length && text.trim() === run
}

/** An ATX heading: level and text without the closing `#`s, as the grammar's `headingOf` reads it. */
export function atxHeading(text: string): { level: number; text: string } | undefined {
  const match = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/.exec(trimEndSpaces(text))
  if (!match) return undefined
  let content = match[2] ?? ''
  // A closing sequence: `#`s at the end, after a space or making up the whole text.
  let end = content.length
  while (end > 0 && content[end - 1] === '#') end--
  if (end < content.length && (end === 0 || content[end - 1] === ' ' || content[end - 1] === '\t')) content = content.slice(0, end)
  return { level: match[1]!.length, text: content.trim() }
}

/** The text without trailing spaces and tabs (a loop: a regular expression anchored only at the end scans every run). */
export function trimEndSpaces(text: string): string {
  let end = text.length
  while (end > 0 && (text.charCodeAt(end - 1) === 32 || text.charCodeAt(end - 1) === 9)) end--
  return end === text.length ? text : text.slice(0, end)
}

/** The text without trailing whitespace of any kind, as `\s*$` reads it. */
export function trimEndWhitespace(text: string): string {
  let end = text.length
  while (end > 0 && /\s/.test(text[end - 1]!)) end--
  return end === text.length ? text : text.slice(0, end)
}

/** `***`, `---`, `___` (three or more, spaces between allowed), indented at most three spaces. */
export function isThematicBreak(text: string): boolean {
  if (indentOf(text) > 3) return false
  let char = ''
  let count = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (ch === ' ' || ch === '\t') continue
    if (ch !== '-' && ch !== '*' && ch !== '_') return false
    if (char && ch !== char) return false
    char = ch
    count++
  }
  return count >= 3
}

/** A setext underline: `===` or `---` alone, indented at most three spaces. */
export function setextLevel(text: string): 1 | 2 | undefined {
  const match = /^ {0,3}(=+|-+)[ \t]*$/.exec(text)
  if (!match) return undefined
  return match[1]![0] === '=' ? 1 : 2
}

export interface ListMarker {
  /** Leading whitespace as written. */
  indent: string
  /** `-`, `*`, `+`, or digits followed by `.` or `)`. */
  marker: string
  ordered: boolean
  /** The number of an ordered marker. */
  start: number
  /** `.` or `)` for an ordered marker; the bullet character otherwise. */
  delimiter: string
  /** Columns from the line start to the item's content. */
  contentOffset: number
  /** The rest of the line after the marker and the spaces after it. */
  content: string
}

/** A list item's marker, when the line starts one (the marker followed by a space, a tab, or the end of the line). */
export function listMarker(text: string): ListMarker | undefined {
  const match = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]*)(.*)$/.exec(text)
  if (!match) return undefined
  const [, indent, marker, spaces, rest] = match as unknown as [string, string, string, string, string]
  if (!spaces && rest) return undefined
  const ordered = /\d/.test(marker[0]!)
  const markerStart = indentOf(indent)
  const spaceWidth = indentOf(spaces)
  // One to four spaces belong to the marker; with five or more (indented code) or none, only one.
  const gap = !rest ? 1 : spaceWidth >= 5 ? 1 : spaceWidth
  return {
    indent,
    marker,
    ordered,
    start: ordered ? Number(marker.slice(0, -1)) : 1,
    delimiter: ordered ? marker.slice(-1) : marker,
    contentOffset: markerStart + marker.length + gap,
    content: spaceWidth >= 5 && rest ? spaces.slice(1) + rest : rest,
  }
}

/** A block quote line: up to three spaces, then `>`. */
export function isQuoteLine(text: string): boolean {
  return /^ {0,3}>/.test(text)
}

/** The line without its `>` marker and the one space or tab after it. */
export function stripQuote(text: string): string {
  return text.replace(/^ {0,3}>[ \t]?/, '')
}

const HTML_BLOCK_6 = new Set(
  'address article aside base basefont blockquote body caption center col colgroup dd details dialog dir div dl dt fieldset figcaption figure footer form frame frameset h1 h2 h3 h4 h5 h6 head header hr html iframe legend li link main menu menuitem nav noframes ol optgroup option p param search section summary table tbody td tfoot th thead title tr track ul'.split(
    ' ',
  ),
)

/**
 * A hint of a template that has a line of its own: `<What is being built and the approach in a few sentences.>`. CommonMark
 * reads a tag with ten attributes in it. A sentence begins with a capital letter, has three words or more and no `=`.
 */
const HINT_LINE = /^<(?:[A-Z][^A-Z\s<>=/]*)(?:[ \t]+[^\s<>=]+)*[ \t]+[^\s<>=]+[ \t]+[^\s<>=]*[^\s<>=/]>[ \t]*$/

export const isHintLine = (line: string): boolean => HINT_LINE.test(line)

/** The CommonMark HTML block type (1–7) a line starts, or 0. Type 7 cannot interrupt a paragraph. */
export function htmlBlockStart(text: string, inParagraph: boolean): number {
  const match = /^ {0,3}<(.*)$/.exec(text)
  if (!match) return 0
  const rest = match[1]!
  if (/^(?:script|pre|style|textarea)(?:[ \t>]|$)/i.test(rest)) return 1
  if (rest.startsWith('!--')) return 2
  if (rest.startsWith('?')) return 3
  if (/^![A-Za-z]/.test(rest)) return 4
  if (rest.startsWith('![CDATA[')) return 5
  if (isHintLine('<' + rest)) return 0
  const tag = /^\/?([A-Za-z][A-Za-z0-9-]*)(?:[ \t]|\/?>|$)/.exec(rest)
  if (tag && HTML_BLOCK_6.has(tag[1]!.toLowerCase())) return 6
  if (!inParagraph && /^\/?[A-Za-z][A-Za-z0-9-]*(?:[ \t][^<>]*)?\/?>[ \t]*$/.test(rest)) return 7
  return 0
}

/** Whether a line ends an HTML block of `type` (types 1–5 end on the line holding their end marker). */
export function endsHtmlBlock(text: string, type: number): boolean {
  switch (type) {
    case 1:
      return /<\/(?:script|pre|style|textarea)>/i.test(text)
    case 2:
      return text.includes('-->')
    case 3:
      return text.includes('?>')
    case 4:
      return text.includes('>')
    case 5:
      return text.includes(']]>')
    default:
      return false
  }
}

/** A GFM table delimiter row (`| --- | :-: |`), which must hold a pipe. */
export function isTableDelimiterRow(text: string): boolean {
  if (!text.includes('|') || indentOf(text) > 3) return false
  let body = text.trim()
  if (body.startsWith('|')) body = body.slice(1)
  if (body.endsWith('|')) body = body.slice(0, -1)
  const cells = body.split('|')
  return cells.length > 0 && cells.every((cell) => /^[ \t]*:?-+:?[ \t]*$/.test(cell))
}

/** A link reference or footnote definition: `[label]: …`. */
export function isDefinitionStart(text: string): boolean {
  return /^ {0,3}\[(?:[^\]\\\n]|\\.){1,999}\]:/.test(text)
}

// ─────────────────────────────────────────────────────────────────────────────
// tasks.md lines

// The three line patterns of the two tasks.md readers, rewritten to run on a line whose trailing
// whitespace is already cut: theirs end in a lazy group before `[ \t]*$`, which scans every run of
// spaces again from each of its positions. They accept the same lines and capture the same parts.

/** The spec grammar's task line (`grammar/spec/tasks.ts` TASK_LINE), on a line without trailing spaces and tabs. */
const GRAMMAR_TASK_LINE = /^([ \t]*)([-*+])[ \t]+\[([ xX-])\](\*?)[ \t]+(\d+(?:\.\d+)*)(\.?)(?:[ \t]+(.*))?$/

/**
 * The Conductor's task line (`tasks-md.ts` TASK_LINE_RE): also `[~]`, `1.` markers and lines without
 * an id. On a line without trailing whitespace plus one space when it had any, which is all the id's
 * `\s+` ever needs of it.
 */
const TASKS_MD_TASK_LINE = /^(\s*)([-*+]|\d+[.)])\s+\[([ xX~-])\](\*)?\s+(?:(\d+(?:\.\d+)*)(\.?)\s+)?(.*)$/

/** The grammar's meta line (`grammar/spec/tasks.ts` META_LINE), on a line without trailing spaces and tabs. */
const META_LINE = /^([ \t]*)(?:([-*+])[ \t]+)?_([A-Za-z][A-Za-z0-9 -]{0,39}?)[ \t]*:[ \t]*(.*)_$/

export interface TaskLineParts {
  indent: string
  marker: string
  state: string
  optional: boolean
  id: string | null
  idDot: boolean
  title: string
}

/** A task line as the grammar reads it, else as the Conductor's reader does; undefined when neither does. */
export function taskLine(text: string): TaskLineParts | undefined {
  const spaced = trimEndSpaces(text)
  const grammar = GRAMMAR_TASK_LINE.exec(spaced)
  if (grammar && grammar[5]!.split('.').length <= 3) {
    return {
      indent: grammar[1]!,
      marker: grammar[2]!,
      state: grammar[3]!,
      optional: grammar[4] === '*',
      id: grammar[5]!,
      idDot: grammar[6] === '.',
      title: grammar[7] ?? '',
    }
  }
  const trimmed = trimEndWhitespace(text)
  const md = TASKS_MD_TASK_LINE.exec(trimmed.length < text.length ? trimmed + ' ' : trimmed)
  if (!md) return undefined
  return {
    indent: md[1]!,
    marker: md[2]!,
    state: md[3]!,
    optional: md[4] === '*',
    id: md[5] ?? null,
    idDot: md[6] === '.',
    title: trimEndWhitespace(md[7] ?? ''),
  }
}

export interface MetaLineParts {
  indent: string
  bullet: string
  key: string
  value: string
}

/** A `_Key: value_` line as the grammar reads it (the bullet optional). */
export function metaLine(text: string): MetaLineParts | undefined {
  const match = META_LINE.exec(trimEndSpaces(text))
  if (!match) return undefined
  return { indent: match[1]!, bullet: match[2] ?? '', key: match[3]!, value: trimEndSpaces(match[4]!) }
}
