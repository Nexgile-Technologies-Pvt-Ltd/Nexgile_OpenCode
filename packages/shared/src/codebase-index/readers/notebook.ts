/**
 * A Jupyter notebook in words (CIX-10): its texts and its code, cell by cell in their order, with the tables and files
 * that the code names. **Its outputs are never read**: they show data, often that of customers. Nor are the pictures in a
 * text and what the editor keeps about a cell.
 *
 * A text with a heading starts a part of its own, so a search finds the part by what it is about. Browser-safe and free of
 * Node imports.
 */
import { extractSymbols } from '../symbols.ts'
import { addStore } from './load-text.ts'
import { fieldOf, itemsOf, readJson, stringOf, type JsonNode } from './json-lines.ts'
import { nameLine, oneLine, RulesWriter, type RulesRead } from './rules-text.ts'
import { sqlTables } from './sql-tables.ts'

/** What of a notebook is never kept, whatever else it holds. */
const NOT_READ: ReadonlySet<string> = new Set(['outputs', 'output', 'attachments', 'widgets', 'execution_count', 'prompt_number'])

interface Line {
  text: string
  line: number
}

/** The lines of a cell with their lines in the file: the format keeps each in a string of its own, or all in one. */
function linesOf(source: JsonNode | undefined): Line[] {
  if (source === undefined) return []
  const parts = source.kind === 'array' ? source.items.map(i => ({ text: stringOf(i), line: i.line })) : [{ text: stringOf(source), line: source.line }]
  const out: Line[] = []
  let open = false
  for (const part of parts) {
    const rows = part.text.split(/\r?\n/)
    rows.forEach((text, i) => {
      if (i === 0 && open) out[out.length - 1]!.text += text
      else if (i < rows.length - 1 || text !== '') out.push({ text, line: part.line })
      open = i < rows.length - 1 ? false : text !== ''
    })
  }
  return out
}

const LANGUAGES: Readonly<Record<string, string>> = { python: 'Python', py: 'Python', python3: 'Python', r: 'R', ir: 'R', scala: 'Scala', sql: 'SQL', julia: 'Julia', javascript: 'JavaScript', bash: 'Shell', sh: 'Shell' }
const EXTENSIONS: Readonly<Record<string, string>> = { Python: 'py', R: 'r', Scala: 'scala', Julia: 'jl', JavaScript: 'js', SQL: 'sql', Shell: 'sh' }

/** What a first line such as `%%sql` or `%scala` says the cell is in. */
const MAGIC_RE = /^\s*%%?(sql|bigquery|python3?|r|scala|javascript|bash|sh|md|markdown)\b/i

/** A line that filters or computes: a rule of whoever wrote the notebook. */
const DECIDES_RE = /^\s*[\w.]+(?:\.loc)?\[[^=]+\]\s*=(?!=)|\.(?:query|filter|where|withColumn|assign|group_?by|agg|merge|join|drop_?duplicates|fillna)\s*\(/i

const STRING = String.raw`[rbuf]{0,2}["'${'`'}]([^"'${'`'}\n]+)["'${'`'}]`
/** What reads and writes a table or a file, by the first text it is called with. */
const READS_RE = new RegExp(String.raw`(?:\bread[_.](?:csv|csv2|excel|parquet|json|table|orc|feather|sas|stata|sql_table|delim|text|xlsx|gbq|hdf|fwf|xml)|\bread\.(?:format\([^)]*\)[^\n]*?\.)?(?:load|table)|\bspark\.table|\bDeltaTable\.for(?:Name|Path)|\bopen|\bdbReadTable|\bfread)\s*\(\s*(?:\w+\s*,\s*)?(?:\w+\s*=\s*)?${STRING}`, 'gi')
const WRITES_RE = new RegExp(String.raw`(?:\bto_(?:csv|excel|parquet|json|sql|orc|feather|stata|gbq|hdf)|\bwrite[_.](?:csv2?|excel|parquet|json|table|orc|xlsx)|\.saveAsTable|\.insertInto|\.save|\bdbWriteTable|\bfwrite)\s*\(\s*(?:\w+\s*,\s*)?(?:\w+\s*=\s*)?${STRING}`, 'gi')
const SQL_TEXT_RE = /("""|''')([^]*?)\1|"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'/g
const IS_SQL_RE = /^\s*(?:--[^\n]*\n\s*)*(?:select\s[^]*?\sfrom\s|with\s+\w+\s+as\s*\(|insert\s+(?:into|overwrite)\s|merge\s+into\s|update\s+\S+\s+set\s|delete\s+from\s|create\s+(?:or\s+replace\s+)?(?:temp\w*\s+)?(?:table|view)\s|truncate\s+table\s)/i

interface Used {
  name: string
  use: 'source' | 'target'
  line: number
}

/** The tables and files that the code of a cell names, and the rows of it that are SQL. */
function usedIn(lines: readonly Line[], sql: boolean): { used: Used[]; queries: Set<number> } {
  const text = lines.map(l => l.text).join('\n')
  const starts = [0]
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1)
  const rowAt = (offset: number): number => {
    let [low, high] = [0, starts.length - 1]
    while (low < high) {
      const middle = (low + high + 1) >> 1
      if (starts[middle]! <= offset) low = middle
      else high = middle - 1
    }
    return low
  }
  const lineAt = (offset: number): number => lines[rowAt(offset)]?.line ?? lines[0]!.line
  const out: Used[] = []
  const queries = new Set<number>()
  const take = (code: string, at: number) => {
    for (let row = rowAt(at); row <= rowAt(at + code.length); row++) queries.add(row)
    for (const t of sqlTables(code)) if (t.use !== 'routine') out.push({ name: t.name, use: t.use, line: lineAt(at + t.at) })
  }
  if (sql) take(text.replace(/^\s*%%?\w+/, m => ' '.repeat(m.length)), 0)
  else {
    for (const m of text.matchAll(READS_RE)) out.push({ name: m[1]!, use: 'source', line: lineAt(m.index) })
    for (const m of text.matchAll(WRITES_RE)) out.push({ name: m[1]!, use: 'target', line: lineAt(m.index) })
    for (const m of text.matchAll(SQL_TEXT_RE)) {
      const code = m[2] ?? m[3] ?? m[4] ?? ''
      if (IS_SQL_RE.test(code)) take(code, m.index + (m[1]?.length ?? 1))
    }
  }
  return { used: out, queries }
}

const HEADING_RE = /^\s{0,3}(#{1,6})\s+(?!\s)(.+?)(?<!\s)\s*(?:(?<!#)#+\s*)?$/
/** Emphasis and code marks; the underscores inside a name (`customer_orders`) are part of it. */
const MARKS_RE = /[*`]|(?<![\p{L}\p{N}_])_+|_+(?![\p{L}\p{N}_])/gu

export function readNotebook(text: string, file: string): RulesRead {
  const root = readJson(text, NOT_READ)
  const cells = [...itemsOf(fieldOf(root ?? undefined, 'cells')), ...itemsOf(fieldOf(root ?? undefined, 'worksheets')).flatMap(w => itemsOf(fieldOf(w, 'cells')))]
  // a file without cells is no notebook: what else is in it is not known, so nothing of it is shown
  if (root === null || (cells.length === 0 && fieldOf(root, 'cells') === undefined && fieldOf(root, 'worksheets') === undefined)) return { problem: 'damaged' }
  const said = (stringOf(fieldOf(root, 'metadata', 'language_info', 'name')) || stringOf(fieldOf(root, 'metadata', 'kernelspec', 'language')) || stringOf(fieldOf(root, 'metadata', 'kernelspec', 'name'))).toLowerCase()
  const main = LANGUAGES[said] ?? (said ? nameLine(said) : 'Python')
  const writer = new RulesWriter()
  const title = nameLine(file.replace(/^.*\//, '').replace(/\.\w+$/, ''))
  const start = (name: string, line: number) => writer.entry('notebook', name === title ? `## Notebook "${title}"` : `## ${name} (notebook "${title}")`, { name, id: null, from: line, to: line })
  if (cells.length === 0) {
    start(title, root.line)
    writer.add('It has no cells.', root.line)
  }
  cells.forEach((cell, i) => {
    const type = stringOf(fieldOf(cell, 'cell_type')) || 'code'
    const lines = linesOf(fieldOf(cell, 'source') ?? fieldOf(cell, 'input'))
    const magic = MAGIC_RE.exec(lines[0]?.text ?? '')?.[1]?.toLowerCase()
    const prose = type !== 'code' || magic === 'md' || magic === 'markdown'
    const level = fieldOf(cell, 'level')
    const heading = prose ? (type === 'heading' && level ? lines[0]?.text : lines.map(l => HEADING_RE.exec(l.text)?.[2]).find(Boolean)) : undefined
    if (i === 0 || heading) start(heading ? nameLine(heading.replace(MARKS_RE, '')) || title : title, cell.line)
    if (lines.every(l => l.text.trim() === '')) return
    if (prose) {
      writer.add(`Cell ${i + 1}, text:`, cell.line)
      // a picture inside the text is data, not words
      for (const l of lines) if (l.text.trim() !== '') writer.add(l.text.trimEnd().replace(/data:[\w/+.-]+;base64,[^)\s"']+/g, 'data:…'), l.line)
      return
    }
    const language = magic === 'bigquery' ? 'SQL' : magic ? (LANGUAGES[magic] ?? main) : main
    const tags = itemsOf(fieldOf(cell, 'metadata', 'tags')).map(stringOf)
    writer.add(`Cell ${i + 1}, ${language}${tags.includes('parameters') ? ', its parameters' : ''}:`, cell.line)
    const { used, queries } = usedIn(lines, language === 'SQL')
    for (const [use, word] of [['source', 'Reads'], ['target', 'Writes']] as const) {
      const own = used.filter(u => u.use === use)
      if (own.length > 0) writer.add(`${word}: ${[...new Set(own.map(u => oneLine(u.name)))].join(', ')}`, Math.min(...own.map(u => u.line)), Math.max(...own.map(u => u.line)))
      for (const u of own) addStore(writer, u.name, use, u.line)
    }
    for (const [row, l] of lines.entries()) {
      if (l.text.trim() === '') continue
      if (DECIDES_RE.test(l.text) || (queries.has(row) && /\b(?:where|having|case|when|join)\b/i.test(l.text))) writer.rule(`  ${l.text.trimEnd()}`, l.line)
      else writer.add(`  ${l.text.trimEnd()}`, l.line)
    }
    const extension = EXTENSIONS[language]
    if (extension) for (const s of extractSymbols(`cell.${extension}`, lines.map(l => l.text))) writer.names.push({ ...s, line: lines[s.line - 1]?.line ?? cell.line })
  })
  return { rules: writer.result('Jupyter') }
}
