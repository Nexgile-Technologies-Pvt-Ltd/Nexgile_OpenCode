/**
 * What the code of Pascal, Delphi and Lazarus defines, and what stands in the forms of Delphi (`.dfm`).
 *
 * - The keywords open and close one another (`begin … end`), so a file is read whole and not line by line: a routine is
 *   where it is written out, not where a class or the first half of a unit announces it. A method is `of` its class, and
 *   a function is of the routine that it stands in, if there is one.
 * - A comment and a text can hold any word, also over lines. `withoutNotes` answers the lines without them.
 * - A form is a list of the parts of a window with their settings. Those of a query are SQL, which is code of the
 *   business as much as any routine: each such query is a data set of the form.
 *
 * Pure and browser-safe.
 */
import type { CodeSymbol } from './symbols.ts'

export const PASCAL = 'Pascal and Delphi'
export const DELPHI_FORM = 'Delphi form'

/** The lines as long as they were, with blanks for comments, texts and the directives of the compiler (`{$IFDEF …}`). */
export function withoutNotes(lines: readonly string[]): string[] {
  let open: '}' | '*)' | null = null
  return lines.map((line) => {
    let out = ''
    let at = 0
    const blank = (to: number) => {
      out += ' '.repeat(to - at)
      at = to
    }
    while (at < line.length) {
      if (open) {
        const end = line.indexOf(open, at)
        const length: number = open.length
        blank(end < 0 ? line.length : end + length)
        if (end >= 0) open = null
        continue
      }
      const char = line[at]!
      if (char === '{') open = '}'
      else if (line.startsWith('(*', at)) open = '*)'
      else if (line.startsWith('//', at)) blank(line.length)
      else if (char === "'") {
        const end = line.indexOf("'", at + 1)
        blank(end < 0 ? line.length : end + 1)
      } else {
        out += char
        at++
      }
      if (open) blank(Math.min(at + open.length, line.length))
    }
    return out
  })
}

const NAME = String.raw`&?[A-Za-z_\u00c0-\uffff][\w\u00c0-\uffff]*`
const UNIT_RE = new RegExp(String.raw`^\s*(unit|program|library|package)\s+(${NAME}(?:\.${NAME})*)`, 'i')
const ROUTINE_RE = new RegExp(String.raw`^\s*(?:class\s+)?(?:procedure|function|constructor|destructor|operator)\s+((?:${NAME}(?:<[^>()]*>)?\.)*)(${NAME})`, 'i')
const DEFINED_RE = new RegExp(String.raw`^\s*(?:(?:const|type|resourcestring)\s+)?(${NAME})\s*(?:<[^=()]*>\s*)?(?::[^=]*)?=\s*(.*)$`, 'i')
/** Each of them ends with an `end` of its own; inside a record `case` does not. */
const OPENS: ReadonlySet<string> = new Set(['begin', 'case', 'try', 'asm', 'record'])
const SECTIONS: ReadonlySet<string> = new Set(['const', 'type', 'var', 'threadvar', 'resourcestring', 'label', 'uses', 'exports', 'requires', 'contains'])
const WORD_RE = new RegExp(String.raw`[()]|(?<![\w@&.$#\u00c0-\uffff])${NAME}`, 'g')
/** The body of a class begins here, unless it has none (`= class;`, `= class of TForm;`, `= class(Exception);`). */
const CLASS_RE = /[=:]\s*(?:packed\s+)?(?:class|object|interface|dispinterface|objcclass|objcprotocol|objccategory)\b(?!\s*(?:\([^)]*\)\s*)?;)(?!\s+of\b)/i
/** Written somewhere else: below, or in a library. */
const NO_BODY_RE = /(?:^|;)\s*(?:forward|external)\b/i
/** Turbo Pascal writes the bytes of a routine instead of its body. */
const BYTES_RE = /^\s*inline\s*\(/i

type Open = 'block' | 'type' | { routine: CodeSymbol; name: string; begun: boolean }
const isRoutine = (o: Open | undefined): o is Exclude<Open, string> => typeof o === 'object'

/** What a `Name = …` of a section of types is. */
function typeKind(is: string): CodeSymbol['kind'] {
  const word = /^(?:packed\s+)?(\w+|\()/i.exec(is)?.[1]?.toLowerCase()
  return word === 'class' && /^class\s+of\b/i.test(is) ? 'type' : word === 'class' || word === 'object' ? 'class' : word === 'interface' || word === 'dispinterface' ? 'interface' : word === '(' ? 'enum' : 'type'
}

export function pascalSymbols(lines: readonly string[]): CodeSymbol[] {
  const symbols: CodeSymbol[] = []
  const open: Open[] = []
  let unit: string | undefined
  let isProgram = true
  // the first half of a unit only announces its routines
  let announces = false
  let section = ''
  let parens = 0
  const code = withoutNotes(lines)
  for (const [i, line] of code.entries()) {
    if (line.trim() === '') continue
    const add = (s: Omit<CodeSymbol, 'line'>): CodeSymbol => {
      const symbol = { ...s, name: s.name.replace(/^&/, '').slice(0, 120), line: i + 1 }
      symbols.push(symbol)
      return symbol
    }
    if (/^\s*implementation\s*$/i.test(line)) {
      announces = false
      section = ''
      parens = 0
      open.length = 0
      continue
    }
    if (parens === 0 && open.length === 0) {
      const head = unit === undefined ? UNIT_RE.exec(line) : null
      if (head) {
        unit = head[2]!
        isProgram = head[1]!.toLowerCase() !== 'unit'
        add({ name: unit, kind: 'module' })
        continue
      }
      if (/^\s*interface\s*$/i.test(line)) {
        announces = true
        section = ''
        continue
      }
      // what a unit does when the program starts and ends
      const own = /^\s*(initialization|finalization)\b/i.exec(line)
      if (own) {
        add({ name: own[1]!.toLowerCase(), kind: 'function' })
        section = ''
      }
      const word = /^\s*(\w+)/.exec(line)?.[1]?.toLowerCase() ?? ''
      if (SECTIONS.has(word)) section = word
      const defined = section === 'const' || section === 'type' || section === 'resourcestring' ? DEFINED_RE.exec(line) : null
      // `TLease = class;` only says that there will be one
      if (defined && !SECTIONS.has(defined[1]!.toLowerCase()) && !/^(?:class|interface|dispinterface)\s*;/i.test(defined[2]!)) {
        add({ name: defined[1]!, kind: section === 'type' ? typeKind(defined[2]!) : 'variable' })
      }
    }
    const heading = announces ? null : ROUTINE_RE.exec(line)
    const before = open.at(-1)
    // a class of this half announces its methods too, and says which of its own answers an interface (`= Name`)
    if (heading && (parens === 0 || heading[1]) && !(before === 'type' && (!heading[1] || line.includes('=')))) {
      parens = 0
      const owner = heading[1]!.replace(/<[^>]*>/g, '').replace(/\.$/, '')
      // no routine with a name stands inside a block, and no method inside a routine: what is open here was closed behind
      // a directive of the compiler (`{$IFDEF …}`), which this reader does not follow
      if (owner || (before !== undefined && !(isRoutine(before) && before.name.toLowerCase() !== heading[2]!.toLowerCase()))) open.length = 0
      const outer = open.at(-1)
      const of = isRoutine(outer) ? outer.name : owner || undefined
      const routine = add({ name: heading[2]!, kind: owner ? 'method' : 'function', ...(of ? { of } : {}) })
      open.push({ routine, name: of ? `${of}.${routine.name}` : routine.name, begun: false })
      section = ''
    }
    const classAt = open.length === 0 || open.at(-1) === 'type' ? (CLASS_RE.exec(line)?.index ?? -1) : -1
    let opened = false
    for (const found of line.matchAll(WORD_RE)) {
      const word = found[0].toLowerCase()
      if (word === '(') parens++
      else if (word === ')') parens = Math.max(0, parens - 1)
      const now = open.at(-1)
      if (!opened && classAt >= 0 && found.index > classAt && /^(?:class|object|interface|dispinterface|objc(?:class|protocol|category))$/.test(word)) {
        open.push('type')
        opened = true
      } else if (OPENS.has(word) && !(now === 'type' && word !== 'record')) {
        if (word === 'record') open.push('type')
        else {
          if (isRoutine(now) && (word === 'begin' || word === 'asm')) now.begun = true
          // the program itself
          else if (now === undefined && word === 'begin' && isProgram && unit !== undefined) add({ name: unit, kind: 'program' })
          open.push('block')
        }
      } else if (word === 'end') {
        open.pop()
        // the body of a routine is its last part
        const routine = open.at(-1)
        if (isRoutine(routine) && routine.begun) open.pop()
      }
    }
    const last = open.at(-1)
    if (!isRoutine(last) || last.begun) continue
    const isElsewhere = parens === 0 && NO_BODY_RE.test(line)
    if (isElsewhere) symbols.splice(symbols.indexOf(last.routine), 1)
    if (isElsewhere || BYTES_RE.test(line)) open.pop()
  }
  return symbols
}

// ---- forms ----

const PART_RE = /^(\s*)(?:object|inherited|inline)\s+(?:([\p{L}_][\p{L}\p{N}_]*)\s*:\s*)?([\p{L}_][\p{L}\p{N}_.]*)/iu
const EVENT_RE = /^\s*(?:On|Before|After)[A-Z]\w*\s*=\s*([\p{L}_][\p{L}\p{N}_]*)\s*$/u
/** The settings in which the parts of the known database libraries keep their SQL. */
const QUERY_RE = /^\s*(?:SQL|SelectSQL|InsertSQL|ModifySQL|UpdateSQL|DeleteSQL|RefreshSQL|LockSQL|CommandText|QueryText)(?:\.(?:Strings|Text))?\s*=\s*(.*)$/i

/** The parts of a form with a name, the routine that each event calls, and the queries. */
export function formSymbols(lines: readonly string[]): CodeSymbol[] {
  const symbols: CodeSymbol[] = []
  const inside: Array<{ name: string; type: string; indent: number; line: number; asks: boolean }> = []
  for (const [i, line] of lines.entries()) {
    if (line.length > 400) continue
    const part = PART_RE.exec(line)
    if (part) {
      const indent = part[1]!.length
      while (inside.length > 0 && indent <= inside.at(-1)!.indent) inside.pop()
      const name = part[2] ?? part[3]!
      symbols.push({ name, kind: 'control', line: i + 1, text: part[3]!, ...(inside.length > 0 ? { of: inside[0]!.name } : {}) })
      inside.push({ name, type: part[3]!, indent, line: i + 1, asks: false })
      continue
    }
    const holder = inside.at(-1)
    if (!holder) continue
    const event = EVENT_RE.exec(line)
    if (event) symbols.push({ name: event[1]!, kind: 'handler', line: i + 1, of: holder.name })
    const query = QUERY_RE.exec(line)
    // `SQL.Strings = (` alone, or the text behind it: an empty one asks nothing
    if (query && !holder.asks && !/^(?:''|\(\s*(?:''\s*)?\))$/.test(query[1]!.trim())) {
      holder.asks = true
      symbols.push({ name: holder.name, kind: 'dataset', line: holder.line, text: holder.type, ...(inside.length > 1 ? { of: inside[0]!.name } : {}) })
    }
  }
  return symbols.sort((a, b) => a.line - b.line)
}

/** The last line of the part of a form that begins at `line`: where one stands as far left as it does. */
export function partEnd(lines: readonly string[], line: number): number {
  const indent = lines[line - 1]!.search(/\S/)
  for (let i = line; i < lines.length; i++) if (/^\s*end\s*$/i.test(lines[i]!) && lines[i]!.search(/\S/) <= indent) return i + 1
  return lines.length
}
