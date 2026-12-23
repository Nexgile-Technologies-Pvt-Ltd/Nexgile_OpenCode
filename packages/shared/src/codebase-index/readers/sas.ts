/**
 * A program of SAS in words (CIX-10): its libraries, macro variables and macros, and each `data` step and `proc` as
 * sources, steps and targets, with every statement as it is written. The program itself is what the code index searches
 * and shows, for it is text already; its steps, macros, tables and computed columns are names in it.
 *
 * It reads statements, not a grammar: what a macro makes when it runs is not known here, and a name with a macro variable
 * in it (`work.pay_&month`) stays as written. Browser-safe and free of Node imports.
 */
import { maskKeepingLines } from '../../utils/redaction.ts'
import { addQuery } from './load-text.ts'
import { nameLine, oneLine, RulesWriter, type RulesText } from './rules-text.ts'

const QUOTED = String.raw`"[^"]*"|'[^']*'`
/** A password of a library, a connection or a data set: SAS writes it as an option, often without quotes. */
const PASSWORD_RE = new RegExp(String.raw`(\b\w*(?:password|passwd|passwort|pwd|pw|passphrase|encryptkey)\s*=\s*)(${QUOTED}|[^\s;)"']+)`, 'gi')
/** `payments(read=green)`: the passwords of a data set by what they protect. */
const DATA_SET_PASSWORD_RE = new RegExp(String.raw`(\b(?:read|write|alter)=)(?<=\([^();]{0,500})(${QUOTED}|\w+)`, 'gi')

/** A program without the passwords in it; its lines stay where they are. */
export const withoutSasPasswords = (text: string): string =>
  text.replace(PASSWORD_RE, (_, key: string, value: string) => key + maskKeepingLines(value)).replace(DATA_SET_PASSWORD_RE, (_, key: string, value: string) => key + maskKeepingLines(value))

interface Statement {
  /** As written, without the `;`. */
  text: string
  /** The same with its texts and comments blanked. */
  bare: string
  from: number
  to: number
}

/** `%load(month=1)` alone on its line: a macro is often called without a `;`, and the statement behind it is one of its own. */
const CALL_ALONE_RE = /^%(?!(?:let|if|else|do|end|to|then|macro|mend|put|include|global|local|goto|return|abort|sysexec|syscall)\b)\w+[ \t]*(?:\([^()]*\))?[ \t]*\n\s*/i

/** A text up to here is one: behind a quote that is never closed (`* the customer's payments;`) everything else would be lost. */
const TEXT_CHARS = 4_000

/** The end of the text that starts at `at`; `at` itself when none does. */
function textEnd(program: string, at: number): number {
  const end = program.indexOf(program[at]!, at + 1)
  return end < 0 || end - at > TEXT_CHARS ? at : end
}

/** The statements of a program: a `;` in a text or a comment ends none, and the lines of data behind `datalines;` are none. */
function statementsOf(program: string): Statement[] {
  const out: Statement[] = []
  let line = 1
  let counted = 0
  const lineAt = (offset: number): number => {
    for (let i = program.indexOf('\n', counted); i >= 0 && i < offset; i = program.indexOf('\n', i + 1)) line++
    counted = Math.max(counted, offset)
    return line
  }
  const SPECIAL_RE = /[;"']|\/\*/g
  /** What has to be blanked in the statement that is read. */
  let hidden: Array<{ from: number; to: number; by: string }> = []
  const finish = (start: number, end: number) => {
    let bare = ''
    let at = start
    for (const h of hidden) {
      bare += program.slice(at, h.from) + program.slice(h.from, h.to).replace(/[^\n]/g, h.by)
      at = h.to
    }
    bare += program.slice(at, end)
    hidden = []
    const last = bare.trimEnd().length
    for (let lead = bare.search(/\S/), next = lead; lead >= 0 && lead < last; lead = next) {
      const call = bare[lead] === '%' ? CALL_ALONE_RE.exec(bare.slice(lead, last))?.[0] : undefined
      next = call ? lead + call.length : last
      const own = bare.slice(lead, next).trimEnd()
      out.push({ text: program.slice(start + lead, start + lead + own.length), bare: own, from: lineAt(start + lead), to: lineAt(start + lead + own.length) })
    }
  }
  for (let at = 0; at < program.length; ) {
    const lead = /[^\s]/g
    lead.lastIndex = at
    const start = lead.exec(program)?.index ?? program.length
    if (start === program.length) break
    // `* a comment;` and `%* a comment;` are statements to SAS
    if (program[start] === '*' || program.startsWith('%*', start)) {
      const end = program.indexOf(';', start)
      at = end < 0 ? program.length : end + 1
      continue
    }
    SPECIAL_RE.lastIndex = start
    let end = program.length
    for (let m = SPECIAL_RE.exec(program); m; m = SPECIAL_RE.exec(program)) {
      if (m[0] === ';') {
        end = m.index
        break
      }
      const comment = m[0] === '/*'
      const close = comment ? program.indexOf('*/', m.index + 2) : textEnd(program, m.index)
      const to = close < 0 ? program.length : close + (comment ? 2 : 1)
      if (close !== m.index) hidden.push({ from: m.index, to, by: comment ? ' ' : '_' })
      SPECIAL_RE.lastIndex = to
      // a comment before a statement is none of it: the next one can be a comment of the other kind
      if (comment && program.slice(start, m.index).trim() === '') {
        end = -1
        hidden = []
        at = to
        break
      }
    }
    if (end < 0) continue
    finish(start, end)
    at = end + 1
    if (/^(?:datalines|cards|lines)4?$/i.test(out.at(-1)?.bare ?? '') && out.at(-1)!.to === lineAt(end)) {
      // the data end with the first line that has a `;`, those of `datalines4` with one of four
      const over = /4$/.test(out.at(-1)!.bare) ? /^;;;;/gm : /^[^\n]*;/gm
      over.lastIndex = at
      const m = over.exec(program)
      at = m ? m.index + m[0].length : program.length
    }
  }
  return out
}

const NAME = String.raw`[\p{L}_&%][\p{L}\p{N}_&%]*(?:\.{1,2}[\p{L}\p{N}_&][\p{L}\p{N}_&]*)*\.?`
const DATA_SET_RE = new RegExp(String.raw`(${NAME})\s*(\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))?`, 'gu')

interface DataSet {
  name: string
  /** `where=(…)` and the rest of what stands in brackets behind it. */
  options: string
}

/** The data sets that a statement names behind its first word, up to its options (`end=last`, `/ view=…`). */
function dataSetsOf(s: Statement, from: number): DataSet[] {
  const bare = s.bare.slice(from).replace(/\/[^]*$/, rest => ' '.repeat(rest.length))
  const out: DataSet[] = []
  for (const m of bare.matchAll(DATA_SET_RE)) {
    const behind = bare.slice(m.index + m[0].length).trimStart()
    if (!m[2] && behind.startsWith('=')) break
    if (/^_(?:null|last)_$/i.test(m[1]!)) continue
    // `'My table'n` is a name with a space in it
    const written = s.text.slice(from + m.index, from + m.index + m[1]!.length)
    out.push({ name: /^(["'])(.*)\1n$/i.exec(written)?.[2] ?? m[1]!, options: s.text.slice(from + m.index + m[1]!.length, from + m.index + m[0].length).trim() })
  }
  return out
}

/** The value of an option: `data=work.pay`, `out = x`, `datafile="…"`. */
function optionOf(s: Statement, name: string): { value: string; options: string } | null {
  const m = new RegExp(String.raw`(?:^|[\s(])${name}\s*=\s*`, 'i').exec(s.bare)
  if (!m) return null
  const from = m.index + m[0].length
  const text = /^(?:"([^"]*)"|'([^']*)')/.exec(s.text.slice(from))
  if (text) return { value: text[1] ?? text[2] ?? '', options: '' }
  const set = new RegExp(DATA_SET_RE.source, 'uy').exec(s.bare.slice(from))
  return set ? { value: set[1]!, options: s.text.slice(from + set[1]!.length, from + set[0].length).trim() } : null
}

/** What stands in `where=(…)`. */
function whereOf(options: string): string {
  const at = options.search(/\bwhere\s*=\s*\(/i)
  if (at < 0) return ''
  const open = options.indexOf('(', at)
  let depth = 0
  for (let i = open; i < options.length; i++) {
    if (options[i] === '(') depth++
    else if (options[i] === ')' && --depth === 0) return oneLine(options.slice(open + 1, i))
  }
  return ''
}

/** Statements that say how something looks, not what it is. */
const LOOKS_RE = /^(?:format|informat|label|title\d*|footnote\d*|options|ods|length|attrib|goptions|dm|page|skip)\b/i
/** How SAS asks for the first record of a computation: `x = …`, `total + amount`. */
const ASSIGNMENT_RE = /^([\p{L}_&][\p{L}\p{N}_&.]*(?:\s*[[{(][^=]*[\])}])?)\s*=\s*([^]+)$/u
const SUM_RE = /^([\p{L}_][\p{L}\p{N}_]*)\s*\+\s*([^]+)$/u

export function readSas(program: string, file: string): RulesText {
  const text = withoutSasPasswords(program)
  const writer = new RulesWriter()
  const statements = statementsOf(text)
  const name = nameLine(file.replace(/^.*\//, ''))
  writeHead(writer, statements, name)
  for (let i = 0; i < statements.length; i++) {
    const s = statements[i]!
    const macro = /^%macro\s+(\w+)\s*(\([^]*\))?/i.exec(s.bare)
    const step = /^data\b(?!\s*=)/i.test(s.bare) ? 'data' : /^proc\s+(\w+)/i.exec(s.bare)?.[1]?.toLowerCase()
    if (macro) {
      let end = i + 1
      for (let depth = 1; end < statements.length && depth > 0; end++) depth += /^%macro\b/i.test(statements[end]!.bare) ? 1 : /^%mend\b/i.test(statements[end]!.bare) ? -1 : 0
      const last = statements[end - 1] ?? s
      writer.entry('macro', `## Macro %${macro[1]}`, { name: macro[1]!, id: null, from: s.from, to: last.to })
      if (macro[2] && macro[2].length > 2) writer.add(`Parameters: ${oneLine(s.text.slice(s.bare.indexOf('(') + 1, s.bare.lastIndexOf(')')))}`, s.from, s.to)
      const own = statements.slice(i + 1, end - 1).filter(x => /^%(?!mend|let|macro)/i.test(x.bare))
      for (const x of own) {
        if (/^%(?:if|do\s+%while|do\s+%until)\b/i.test(x.bare)) writer.rule(`- ${oneLine(x.text)}`, x.from, x.to)
        else writer.add(`- ${oneLine(x.text)}`, x.from, x.to)
      }
      continue
    }
    if (step === undefined) continue
    let end = i + 1
    while (end < statements.length && !/^(?:run|quit|data(?!\s*=)|proc|%mend|%macro)\b/i.test(statements[end]!.bare)) end++
    const closed = /^(?:run|quit)\b/i.test(statements[end]?.bare ?? '')
    const body = statements.slice(i + 1, end)
    const to = (closed ? statements[end]! : (body.at(-1) ?? s)).to
    if (step === 'data') writeDataStep(writer, s, body, to)
    else writeProc(writer, step, s, body, to)
    i = closed ? end : end - 1
  }
  if (writer.entries.length === 1 && writer.lines.length === 1) writer.add('It has no data step and no procedure.', 1)
  return writer.result('SAS')
}

/** What holds for the whole program: its libraries, files and macro variables, and what it calls. */
function writeHead(writer: RulesWriter, statements: readonly Statement[], name: string): void {
  writer.entry('program', `## Program of SAS "${name}"`, { name, id: null, from: 1, to: 1 })
  const rows: Array<{ text: string; s: Statement; rule?: boolean }> = []
  for (const s of statements) {
    const library = /^libname\s+(\w+)\s*([^]*)$/i.exec(s.bare)
    const file = /^filename\s+(\w+)\s*/i.exec(s.bare)
    if (library && !/^(?:_all_|clear)$/i.test(library[1]!) && !/^clear\b/i.test(library[2]!)) rows.push({ text: `- Library ${library[1]}: ${oneLine(s.text.slice(s.text.indexOf(library[1]!) + library[1]!.length)) || 'by its name'}`, s })
    else if (file) rows.push({ text: `- File ${file[1]}: ${oneLine(s.text.slice(file[0].length))}`, s })
    else if (/^%let\b/i.test(s.bare)) rows.push({ text: `- Macro variable ${oneLine(s.text.slice(4))}`, s, rule: /[*/+]|%sysfunc|%eval|%sysevalf/i.test(s.bare) })
    else if (/^%include\b/i.test(s.bare)) rows.push({ text: `- runs the program ${oneLine(s.text.slice(8))}`, s })
  }
  if (rows.length === 0) return
  writer.add('Libraries, files and macro variables:', rows[0]!.s.from)
  for (const { text, s, rule } of rows) {
    if (rule) writer.rule(text, s.from, s.to)
    else writer.add(text, s.from, s.to)
  }
}

/** One data set in a list of sources or targets. */
function addDataSet(writer: RulesWriter, set: DataSet, use: 'source' | 'target', how: string, s: Statement): void {
  writer.table(set.name, use, s.from)
  const where = whereOf(set.options)
  writer.add(`- ${set.name}${how}${set.options && !where ? ` ${oneLine(set.options)}` : ''}`, s.from, s.to)
  if (where) writer.rule(`  only rows where ${where}`, s.from, s.to)
}

function writeDataStep(writer: RulesWriter, s: Statement, body: readonly Statement[], to: number): void {
  const targets = dataSetsOf(s, 4)
  const name = targets[0]?.name ?? '_null_'
  writer.entry('step', `## Data step ${targets.map(t => t.name).join(', ') || '_null_ (it writes no data set)'}`, { name, id: null, from: s.from, to })
  const reads = body.filter(x => /^(?:set|merge|update|modify|infile)\b/i.test(x.bare))
  writer.add(reads.length > 0 ? 'Sources:' : 'Sources: none', (reads[0] ?? s).from)
  for (const x of reads) {
    const word = /^\w+/.exec(x.bare)![0].toLowerCase()
    if (word === 'infile') writer.add(`- the file ${oneLine(x.text.slice(6))}`, x.from, x.to)
    else for (const set of dataSetsOf(x, word.length)) addDataSet(writer, set, 'source', word === 'set' ? '' : word === 'merge' ? ' (joined)' : ` (${word})`, x)
  }
  const steps = body.filter(x => !reads.includes(x) && !LOOKS_RE.test(x.bare))
  if (steps.length > 0) writer.add('Steps:', steps[0]!.from)
  const joined = reads.some(x => /^(?:merge|update|modify)\b/i.test(x.bare))
  let depth = 0
  for (const x of steps) {
    if (/^end$/i.test(x.bare.trim())) {
      depth = Math.max(0, depth - 1)
      continue
    }
    writeStatement(writer, x, name, '  '.repeat(Math.min(depth, 8)), joined)
    if (/(?:^|\b(?:then|else)\s+|:\s*)do\b/i.test(x.bare) || /^select\b/i.test(x.bare)) depth++
  }
  writer.add(targets.length > 0 ? 'Targets:' : 'Targets: none', s.from)
  for (const t of targets) addDataSet(writer, t, 'target', '', s)
}

function writeStatement(writer: RulesWriter, s: Statement, entry: string, indent: string, joined: boolean): void {
  const row = oneLine(s.text)
  const assigned = ASSIGNMENT_RE.exec(s.bare) && !/^(?:if|else|do|when|array|retain|by|input|put|call|rename|keep|drop)\b/i.test(s.bare)
  if (/^where\b/i.test(s.bare)) return writer.rule(`${indent}- only rows where ${oneLine(s.text.slice(5))}`, s.from, s.to)
  if (/^if\b/i.test(s.bare) && !/\bthen\b/i.test(s.bare)) return writer.rule(`${indent}- only rows where ${oneLine(s.text.slice(2))}`, s.from, s.to)
  if (/^by\b/i.test(s.bare)) return joined ? writer.rule(`${indent}- joined where ${oneLine(s.text.slice(2))} is the same`, s.from, s.to) : writer.add(`${indent}- in groups of ${oneLine(s.text.slice(2))}`, s.from, s.to)
  if (assigned || SUM_RE.test(s.bare)) {
    const name = /^[\p{L}_&][\p{L}\p{N}_&.]*/u.exec(s.bare)![0]
    const value = assigned ? oneLine(s.text.slice(s.bare.indexOf('=') + 1)) : `${name} + ${oneLine(s.text.slice(s.bare.indexOf('+') + 1))}, from row to row`
    writer.points.push({ name, entry, line: s.from, text: value })
    return writer.rule(`${indent}- ${assigned ? row : `${name} = ${value}`}`, s.from, s.to)
  }
  if (/^(?:if|else|when|otherwise|select|do)\b/i.test(s.bare)) return /^do$/i.test(s.bare.trim()) ? undefined : writer.rule(`${indent}- ${row}`, s.from, s.to)
  writer.add(`${indent}- ${row}`, s.from, s.to)
}

function writeProc(writer: RulesWriter, name: string, s: Statement, body: readonly Statement[], to: number): void {
  const heading = (of: string) => writer.entry('step', `## Procedure ${name}${of}`, { name: `proc ${name}`, id: null, from: s.from, to })
  if (name === 'sql' || name === 'fedsql') {
    heading('')
    for (const x of body) {
      const connect = /^(?:connect|disconnect)\b/i.test(x.bare)
      if (connect || !/^(?:create|insert|select|update|delete|execute|drop|alter|with|reset|describe)\b/i.test(x.bare)) writer.add(`- ${oneLine(x.text)}`, x.from, x.to)
      else addQuery(writer, '- ', x.bare.match(/^\w+/)![0].toLowerCase() === 'select' ? 'asks' : 'runs', x.text, x.from, x.to)
    }
    return
  }
  const all = [s, ...body]
  const files = ['datafile', 'infile', 'file'].flatMap(o => optionOf(s, o)?.value ?? [])
  const inputs = ['data', 'compare', 'transaction'].flatMap(o => optionOf(s, o) ?? [])
  const outputs = ['out', 'base', 'outtable'].flatMap(o => all.flatMap(x => { const found = optionOf(x, o); return found && !(x !== s && o === 'base') ? [{ ...found, s: x }] : [] }))
  const outFile = optionOf(s, 'outfile')?.value
  heading(inputs[0] ? ` of ${inputs[0].value}` : '')
  writer.add(inputs.length + files.length > 0 ? 'Sources:' : 'Sources: the last data set', s.from)
  for (const f of files) writer.add(`- the file ${oneLine(f)}`, s.from, s.to)
  for (const i of inputs) addDataSet(writer, { name: i.value, options: i.options }, 'source', '', s)
  const options = s.bare.match(/\b(?:nodupkey|nodup|noduprec|nway|missing)\b/gi) ?? []
  const steps = body.filter(x => !LOOKS_RE.test(x.bare))
  if (options.length + steps.length > 0) writer.add('Steps:', s.from)
  for (const o of options) {
    if (/^nodup/i.test(o)) writer.rule(`- of rows with the same key only one stays (${o.toLowerCase()})`, s.from, s.to)
    else writer.add(`- ${o.toLowerCase()}`, s.from, s.to)
  }
  for (const x of steps) {
    if (/^where\b/i.test(x.bare)) writer.rule(`- only rows where ${oneLine(x.text.slice(5))}`, x.from, x.to)
    else if (/^(?:class|by|tables?|output|compute|id|var|weight|value|model)\b/i.test(x.bare) || ASSIGNMENT_RE.test(x.bare)) writer.rule(`- ${oneLine(x.text)}`, x.from, x.to)
    else writer.add(`- ${oneLine(x.text)}`, x.from, x.to)
  }
  writer.add(outputs.length > 0 || outFile ? 'Targets:' : name === 'sort' && inputs[0] ? 'Targets:' : 'Targets: what it prints', s.from)
  if (outFile) writer.add(`- the file ${oneLine(outFile)}`, s.from, s.to)
  if (outputs.length === 0 && name === 'sort' && inputs[0]) addDataSet(writer, { name: inputs[0].value, options: '' }, 'target', ' (sorted in its place)', s)
  for (const o of outputs) addDataSet(writer, { name: o.value, options: o.options }, 'target', '', o.s)
}
