/**
 * The rules of a Drools file (CIX-8): of a `.drl` each rule with what it asks for and what it does, its attributes and
 * the comment above it; of a decision table in a workbook or a `.csv` one table of Markdown for each `RuleTable`, with what its
 * columns mean above it.
 *
 * The lines of a `.drl` are shown as they are, so that they can be quoted: it is text already, and a search shows the
 * file itself. Browser-safe and free of Node imports.
 */
import { cellText, nameLine, oneLine, RulesWriter, type RulesText } from './rules-text.ts'

/** `text` with the inside of its comments and strings blanked, so that no word in them counts; its lines stay. */
function withoutTexts(text: string): string {
  return text.replace(/\/\/[^\n]*|^[ \t]*#[^\n]*|\/\*[^]*?(?:\*\/|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?/gm, part => {
    const quote = part[0] === '"' || part[0] === "'" ? part[0] : ''
    const inside = part.replace(/[^\n]/g, ' ')
    return quote && part.length > 1 ? `${quote}${inside.slice(2)}${quote}` : inside
  })
}

/** What starts a part of the file. `rule` and `query` have a name behind them. */
const PART_RE = /^[ \t]*(?:(rule|query)(?=[ \t"'])|(declare|function|global)[ \t]+([^\n]*))/gm
const NAME = String.raw`(?:"((?:\\.|[^"\\\n])*)"|'((?:\\.|[^'\\\n])*)'|([^\s("']+))`
const NAME_RE = new RegExp(String.raw`^[ \t]*(?:rule|query)[ \t]*${NAME}`)
const EXTENDS_RE = new RegExp(String.raw`^\s*extends[ \t]+${NAME}`)
const ATTRIBUTE_RE =
  /(?:^|[\s,])(salience|no-loop|lock-on-active|agenda-group|ruleflow-group|activation-group|auto-focus|dialect|duration|timer|calendars|date-effective|date-expires|enabled)\b[ \t]*(\([^)\n]*\)|"[^"\n]*"|[^\s,"@][^\s,]*)?/g

interface Part {
  word: string
  start: number
  rest: string
}

const pick = (m: RegExpExecArray | null): string => (m ? (m[1] ?? m[2] ?? m[3] ?? '') : '')

export function readDrl(text: string): RulesText {
  const writer = new RulesWriter()
  const masked = withoutTexts(text)
  const lines = text.split('\n')
  const starts: number[] = [0]
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1)
  const lineAt = (offset: number): number => {
    let [low, high] = [0, starts.length - 1]
    while (low < high) {
      const middle = (low + high + 1) >> 1
      if (starts[middle]! <= offset) low = middle
      else high = middle - 1
    }
    return low + 1
  }
  const parts: Part[] = [...masked.matchAll(PART_RE)].map(m => ({ word: m[1] ?? m[2]!, start: m.index + m[0].search(/\S/), rest: m[3] ?? '' }))
  const beside: string[] = []
  parts.forEach((part, i) => {
    const line = lineAt(part.start)
    const next = parts[i + 1]?.start ?? text.length
    if (part.word !== 'rule') {
      const name = part.word === 'query' ? pick(NAME_RE.exec(text.slice(part.start, next))) : part.rest.replace(/[{;].*$/, '')
      beside.push(`${part.word} ${nameLine(name)} (line ${line})`)
      return
    }
    writeRule(writer, { text: text.slice(part.start, next), masked: masked.slice(part.start, next), line, lines, lineOf: offset => lineAt(part.start + offset) })
  })
  if (beside.length > 0) {
    if (writer.lines.length > 0) writer.add('', lines.length)
    const at = parts.find(p => p.word !== 'rule')!
    writer.add(`Also in the file: ${beside.join('; ')}.`, lineAt(at.start))
  }
  return writer.result('Drools')
}

interface RuleSource {
  text: string
  masked: string
  line: number
  lines: readonly string[]
  /** The line of the file that a place of `text` is in. */
  lineOf: (offset: number) => number
}

function writeRule(writer: RulesWriter, rule: RuleSource): void {
  const { text, masked } = rule
  const named = NAME_RE.exec(text)
  const name = nameLine(pick(named)) || 'without a name'
  const after = named?.[0].length ?? 4
  const then = after + Math.max(0, masked.slice(after).search(/\bthen\b/))
  const hasThen = /\bthen\b/.test(masked.slice(after))
  const when = after + masked.slice(after, hasThen ? then : undefined).search(/\bwhen\b/)
  const hasWhen = when >= after
  // the line that has only `end`; else the last `end` before what comes next in the file
  const from = hasThen ? then : after
  const ends = [...masked.slice(from).matchAll(/^[ \t]*end[ \t]*;?[ \t]*$/gm)]
  const last = [...masked.slice(from).matchAll(/\bend\b/g)].at(-1)
  const end = from + (ends[0] ? ends[0].index + ends[0][0].indexOf('end') : (last?.index ?? masked.length - from))
  const head = text.slice(after, hasWhen ? when : from)
  const base = pick(EXTENDS_RE.exec(head))
  const attributes = [...head.replace(EXTENDS_RE, '').matchAll(ATTRIBUTE_RE)].map(m => oneLine(`${m[1]} ${m[2] ?? ''}`))
  const metadata = [...head.matchAll(/@\w+(?:\([^)\n]*\))?/g)].map(m => m[0])
  const more = [base && `extends "${nameLine(base)}"`, ...attributes, ...metadata].filter(Boolean).join('; ')
  const to = Math.max(rule.line, rule.lineOf(Math.min(end, Math.max(0, text.length - 1))))
  writer.entry('rule', `## Rule "${name}"${more ? ` (${more})` : ''}`, { name, id: null, from: rule.line, to })
  const own = writer.lines[writer.lines.length - 1]!
  own.to = to
  own.rule = true
  writer.entries[writer.entries.length - 1]!.rules = 1
  for (const [i, note] of commentAbove(rule.lines, rule.line).entries()) writer.add(`${i === 0 ? 'Note: ' : ''}${note.text}`, note.line)
  const asks = hasWhen && masked.slice(when + 4, hasThen ? then : end).trim() !== ''
  writer.add(asks ? 'When:' : 'When: always', hasWhen ? rule.lineOf(when) : rule.line)
  if (asks) writeBlock(writer, rule, when + 4, hasThen ? then : end)
  if (!hasThen) return
  writer.add('Then:', rule.lineOf(then))
  writeBlock(writer, rule, then + 4, end)
}

/** The lines between two places of a rule, moved to the left as one. */
function writeBlock(writer: RulesWriter, rule: RuleSource, from: number, to: number): void {
  const first = rule.lineOf(from)
  const rows = rule.text.slice(from, to).split('\n').map((text, i) => ({ text: text.trimEnd(), line: first + i })).filter(r => r.text.trim() !== '')
  // the first one can start behind the word on its line
  const left = Math.min(...rows.filter(r => r.line !== first).map(r => r.text.search(/\S/)))
  for (const { text, line } of rows) writer.add(`  ${line === first || !Number.isFinite(left) ? text.trim() : text.slice(left)}`, line)
}

/** The comment that stands right above a line of the file: often the only place that says why there is a rule. */
function commentAbove(lines: readonly string[], line: number): Array<{ text: string; line: number }> {
  const out: Array<{ text: string; line: number }> = []
  let inBlock = false
  for (let i = line - 2; i >= 0 && out.length < 20; i--) {
    const text = lines[i]!.trim()
    if (!inBlock && text.endsWith('*/')) inBlock = true
    if (!inBlock && !/^(?:\/\/|#)/.test(text)) break
    const said = text.replace(/^(?:\/\*+|\*+(?!\/)|\/\/+|#+)\s?/, '').replace(/\s*\*+\/$/, '').trim()
    if (said && !/^[-=*#]+$/.test(said)) out.unshift({ text: oneLine(said), line: i + 1 })
    if (inBlock && text.startsWith('/*')) inBlock = false
  }
  return out
}

// ── decision tables ─────────────────────────────────────────────────────────

/** A row of the first sheet of a workbook or of a `.csv`, with its lines there. */
export interface TableRow {
  cells: readonly string[]
  from: number
  to: number
}

const RULE_TABLE_RE = /^\s*RuleTable\b\s*(.*)$/i

/** The kinds of a column, by the words and letters that Drools takes for them. */
const COLUMN_KINDS = new Map<string, 'condition' | 'action' | 'name' | 'note' | 'attribute'>([
  ['CONDITION', 'condition'], ['C', 'condition'], ['ACTION', 'action'], ['A', 'action'], ['NAME', 'name'], ['N', 'name'], ['DESCRIPTION', 'note'], ['I', 'note'],
  ...['PRIORITY', 'P', 'DURATION', 'D', 'TIMER', 'T', 'CALENDARS', 'E', 'NO-LOOP', 'U', 'LOCK-ON-ACTIVE', 'L', 'AUTO-FOCUS', 'F', 'ACTIVATION-GROUP', 'X', 'AGENDA-GROUP', 'G',
    'RULEFLOW-GROUP', 'R', 'DATE-EFFECTIVE', 'V', 'DATE-EXPIRES', 'Z', 'METADATA', '@'].map(k => [k, 'attribute'] as const),
])

/** Whether these rows hold a decision table of Drools: other sheets have the same ending. */
export const hasRuleTable = (rows: readonly TableRow[]): boolean => rows.some(row => row.cells.some(cell => RULE_TABLE_RE.test(cell)))

/** A cell of a `.csv` that is one with the next ends with three points. */
const merged = (cell: string): string => cell.replace(/\s*\.{3}\s*$/, '').trim()

interface TableColumn {
  at: number
  kind: 'condition' | 'action' | 'name' | 'note' | 'attribute'
  label: string
}

export function readDecisionRows(rows: readonly TableRow[]): RulesText {
  const writer = new RulesWriter()
  const starts = rows.flatMap((row, i) => {
    const at = row.cells.findIndex(cell => RULE_TABLE_RE.test(cell))
    return at < 0 ? [] : [{ i, at }]
  })
  const set = rows.slice(0, starts[0]?.i ?? 0).map(row => /^\s*RuleSet\s*$/i.test(row.cells.find(c => c.trim() !== '') ?? '') && row.cells.filter(c => c.trim() !== '')[1]).find(Boolean)
  starts.forEach(({ i, at }, n) => {
    const end = starts[n + 1]?.i ?? rows.length
    writeRuleTable(writer, rows.slice(i, end), at, set ? nameLine(set) : '')
  })
  return writer.result('Drools decision table')
}

function writeRuleTable(writer: RulesWriter, rows: readonly TableRow[], left: number, set: string): void {
  const start = rows[0]!
  const [kinds, patterns, snippets, labels] = [rows[1], rows[2], rows[3], rows[4]]
  const cell = (row: TableRow | undefined, i: number): string => (row?.cells[i] ?? '').trim()
  const name = nameLine(RULE_TABLE_RE.exec(start.cells[left]!)![1]!) || 'without a name'
  const data = rows.slice(5).filter(row => row.cells.slice(left).some(c => c.trim() !== ''))
  const last = data.at(-1) ?? labels ?? start
  writer.entry('decision', `## Decision table "${name}"${set ? ` (rule set ${set})` : ''}`, { name, id: null, from: start.from, to: last.to })
  const columns: TableColumn[] = []
  const width = Math.max(0, ...rows.slice(1, 5).map(r => r.cells.length))
  for (let i = left; i < width; i++) {
    const word = cell(kinds, i).toUpperCase()
    const kind = COLUMN_KINDS.get(word)
    if (!kind) continue
    const own = { condition: 'Condition', action: 'Action', name: 'Name', note: 'Note', attribute: word }[kind]
    columns.push({ at: i, kind, label: cellText(cell(labels, i)) || own })
    if (kind !== 'condition' && kind !== 'action') continue
    const pattern = merged(cell(patterns, i))
    const snippet = oneLine(cell(snippets, i))
    // the objects of a condition stand above its test; those of an action are what it calls on
    const says = !pattern ? snippet : kind === 'condition' ? `${pattern}${/\)\s*$/.test(pattern) ? ' ' : ''}( ${snippet} )` : `${pattern}.${snippet}`
    writer.add(`- ${kind === 'condition' ? 'Condition' : 'Then'} ${columns.at(-1)!.label}: ${says || '(nothing)'}`, (patterns ?? start).from, (snippets ?? start).to)
  }
  if (columns.length === 0 || data.length === 0) {
    writer.add(columns.length === 0 ? 'The table has no columns.' : 'The table has no rules.', start.from, last.to)
    return
  }
  const heads = columns.map(c => (c.kind === 'action' ? `then ${c.label}` : c.label))
  writer.add(`| Rule | ${heads.join(' | ')} |`, (labels ?? start).from)
  writer.add(`|${' --- |'.repeat(heads.length + 1)}`, (labels ?? start).from)
  writer.headEnds()
  data.forEach((row, n) => {
    const cells = columns.map(c => cellText(cell(row, c.at)) || (c.kind === 'condition' ? 'any' : c.kind === 'action' ? '(nothing)' : ''))
    writer.rule(`| ${n + 1} | ${cells.join(' | ')} |`, row.from, row.to)
  })
}

/** The rows of a `.csv`: cells between commas, in quotes where they hold a comma, a quote or a line break. */
export function csvRows(text: string): TableRow[] {
  const rows: TableRow[] = []
  let cells: string[] = []
  let line = 1
  let from = 1
  const cell = /(?:"((?:[^"]|"")*)"|([^,\r\n]*))[^,\r\n]*(,|\r\n|\r|\n|$)/gy
  while (cell.lastIndex < text.length) {
    const m = cell.exec(text)
    if (!m) break
    cells.push(m[1]?.replace(/""/g, '"') ?? m[2] ?? '')
    line += m[1]?.split('\n').length ? m[1].split('\n').length - 1 : 0
    if (m[3] === ',') continue
    rows.push({ cells, from, to: line })
    cells = []
    line++
    from = line
  }
  if (cells.length > 0) rows.push({ cells: [...cells, ''], from, to: line })
  return rows
}
