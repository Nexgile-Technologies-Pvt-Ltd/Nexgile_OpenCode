/**
 * The code of SAP and of Salesforce (CIX-7): ABAP with its CDS sources, Apex, and Visual Basic 6, whose classes end as
 * Apex's do. `.cls` is the ending of other languages too (LaTeX, ObjectScript, OpenEdge), so a file of it is read by what
 * is in it (`languageOfClass`), and so are the pages of Salesforce (`isPlatformFile`).
 *
 * ABAP, Apex and Visual Basic do not tell upper from lower case, and neither do these patterns.
 *
 * Browser-safe and free of Node imports.
 */
import { visualBasicSymbols } from './dotnet-symbols.ts'
import { platformOf } from './metadata-symbols.ts'
import type { CodeSymbol, SymbolKind } from './symbols.ts'

const LINE_CHARS = 2_000
/** Enough of a file to know its language: a licence can stand above the first statement. */
const HEAD_LINES = 400

// ── which language ──────────────────────────────────────────────────────────

/** The first lines of a file of Apex without comments and texts. */
function apexHead(lines: readonly string[]): string {
  return lines.slice(0, HEAD_LINES).join('\n').replace(/^\uFEFF/, '').replace(/\/\*[^]*?(?:\*\/|$)|\/\/[^\n]*|'(?:[^'\\\n]|\\.)*'/g, ' ')
}

const ANNOTATIONS = String.raw`(?:@\w+(?:\s*\([^)]*\))?\s*){0,10}`
const APEX_CLASS_RE = new RegExp(
  String.raw`^\s*${ANNOTATIONS}(?:(?:public|private|protected|global|virtual|abstract|static|testmethod|(?:with|without|inherited)\s+sharing)\s+){0,8}`
  // ObjectScript writes `Class Demo.Order Extends %Persistent`, OpenEdge `CLASS Order INHERITS Base:`
  + String.raw`(?:class|interface|enum)\s+[a-z_]\w*\s*(?:extends\s+[\w.<>,\s]+?\s*)?(?:implements\s+[\w.<>,\s]+?\s*)?\{`,
  'i',
)
const APEX_TRIGGER_RE = new RegExp(String.raw`^\s*${ANNOTATIONS}trigger\s+\w+\s+on\s+\w+\s*\(`, 'i')
// not \s at the beginning of a line: from each of many empty lines it would read all the others
const VB6_HEAD_RE = /^[^\S\n]*(?:VERSION\s+\d+\.\d+(?:\s+CLASS)?\s*$|Attribute\s+VB_\w+\s*=)/im
/** A class that was exported without its head. */
const VB6_BODY_RE = /^[^\S\n]*(?:Option\s+(?:Explicit|Base|Compare)\b|(?:(?:Public|Private|Friend|Static)\s+){0,2}(?:Sub|Function|Property\s+(?:Get|Let|Set))\s+\w+\s*\(|(?:Public|Private|Dim)\s+(?:WithEvents\s+)?\w+\s+As\s+(?:New\s+)?\w+)/im

/** The language of a `.cls` file; undefined when it is neither of the two. */
export function languageOfClass(lines: readonly string[]): 'Apex' | 'Visual Basic 6' | undefined {
  const head = lines.slice(0, HEAD_LINES).join('\n')
  if (VB6_HEAD_RE.test(head)) return 'Visual Basic 6'
  if (APEX_CLASS_RE.test(apexHead(lines)) && !/\bAs\s+%\w/.test(head)) return 'Apex'
  // no language with braces or a backslash in front of its words
  return VB6_BODY_RE.test(head) && !/^[^\S\n]*(?:[\\%{}]|class\s)/im.test(head) ? 'Visual Basic 6' : undefined
}

const VISUALFORCE_RE = /<apex:/i
const AURA_RE = /<aura:(?:component|application|event|interface)[\s>/]/i
const PLATFORM_FILES: Record<string, (lines: readonly string[]) => boolean> = {
  'Apex or Visual Basic 6': lines => languageOfClass(lines) !== undefined,
  'Apex': lines => APEX_TRIGGER_RE.test(apexHead(lines)) || !/^\s*[<{[]/.test(lines.find(line => line.trim() !== '') ?? ''),
  'Visualforce': lines => VISUALFORCE_RE.test(lines.slice(0, HEAD_LINES).join('\n')),
  'Aura': lines => AURA_RE.test(lines.slice(0, HEAD_LINES).join('\n')),
  'Salesforce metadata': lines => platformOf(lines) !== undefined,
  // `Orders.tab` is a table of Oracle's tools, and in the older format of Salesforce a tab
  'SQL': lines => platformOf(lines) === undefined,
}

/**
 * Whether a file whose ending other programs use too is what the table of file types says: `language` is its language
 * there. True for every language that needs no such look.
 */
export const isPlatformFile = (language: string, lines: readonly string[]): boolean => PLATFORM_FILES[language]?.(lines) ?? true

// ── Apex ────────────────────────────────────────────────────────────────────

const APEX_MODIFIERS = String.raw`(?:(?:public|private|protected|global|virtual|abstract|static|final|transient|override|testmethod|webservice|(?:with|without|inherited)\s+sharing)\s+)`
const apex = (rest: string) => new RegExp(String.raw`^\s*(?:@\w+(?:\([^)]*\))?\s*){0,4}${rest}`, 'i')
const APEX_RULES: ReadonlyArray<{ re: RegExp; kind: SymbolKind }> = [
  { re: apex(String.raw`${APEX_MODIFIERS}{0,8}class\s+([a-z_]\w*)`), kind: 'class' },
  { re: apex(String.raw`${APEX_MODIFIERS}{0,8}interface\s+([a-z_]\w*)`), kind: 'interface' },
  { re: apex(String.raw`${APEX_MODIFIERS}{0,8}enum\s+([a-z_]\w*)`), kind: 'enum' },
  // a limit that the code has as a constant
  { re: apex(String.raw`(?=${APEX_MODIFIERS}{0,8}final\s)(?=${APEX_MODIFIERS}{0,8}static\s)${APEX_MODIFIERS}{1,8}[\w.<>,]+(?:\[\])?\s+([a-z_]\w*)\s*(?:=|;|$)`), kind: 'variable' },
  { re: apex(String.raw`${APEX_MODIFIERS}{1,8}(?:[\w.]+(?:<[\w.<>,\s]+>)?(?:\[\])?\s+)([a-z_]\w*)\s*\([^;]*$`), kind: 'method' },
]

function apexSymbols(lines: readonly string[]): CodeSymbol[] {
  const out: CodeSymbol[] = []
  lines.forEach((line, i) => {
    if (line.length > LINE_CHARS || !/^\s*[@a-z]/i.test(line)) return
    const trigger = /^\s*trigger\s+(\w+)\s+on\s+(\w+)/i.exec(line)
    if (trigger) {
      out.push({ name: trigger[1]!, kind: 'trigger', line: i + 1, of: trigger[2]! })
      return
    }
    for (const rule of APEX_RULES) {
      const name = rule.re.exec(line)?.[1]
      if (!name) continue
      out.push({ name, kind: rule.kind, line: i + 1 })
      return
    }
  })
  return out
}

// ── ABAP ────────────────────────────────────────────────────────────────────

/** A name of ABAP; `/ACME/` in front is the namespace of who made it, `zif_order~approve` a method of an interface. */
const ABAP_NAME = String.raw`((?:\/\w{1,20}\/)?[\w%$#&]+(?:[~-]\w+)?)`
const abap = (words: string, end = '') => new RegExp(String.raw`^\s*(?:${words})\s+${ABAP_NAME}${end}`, 'i')
const ABAP_CLASS_RE = abap('class', String.raw`\s+(?:definition|implementation)\b(?!\s+(?:load|deferred|local\s+friends))`)
const ABAP_INTERFACE_RE = abap('interface', String.raw`\b(?!\s+(?:load|deferred))`)
const ABAP_DECLARED_RE = abap('(?:class-)?methods:?')
const ABAP_RULES: ReadonlyArray<{ re: RegExp; kind: SymbolKind }> = [
  { re: abap('form'), kind: 'function' },
  { re: abap('function', String.raw`\s*\.`), kind: 'function' },
  { re: abap('module', String.raw`\s+(?:input|output)\b`), kind: 'function' },
  { re: abap('report|program|function-pool'), kind: 'module' },
  { re: abap('define', String.raw`\s*\.`), kind: 'function' },
  // what a program checks when somebody fills in its first screen, and where it starts
  { re: /^\s*(at\s+selection-screen(?:\s+[^.]{1,80})?|at\s+user-command|at\s+line-selection|start-of-selection|end-of-selection|initialization|load-of-program)\s*\./i, kind: 'function' },
]

function abapSymbols(lines: readonly string[]): CodeSymbol[] {
  const out: CodeSymbol[] = []
  /** The class or interface that the lines below are in. */
  let of: string | undefined
  let declares = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    // a comment has a star in its first column
    if (line.length > LINE_CHARS || line[0] === '*') continue
    const word = /^\s*([a-z-]+)/i.exec(line)?.[1]?.toLowerCase()
    if (word === undefined) continue
    if (word === 'class' || word === 'interface') {
      const name = (word === 'class' ? ABAP_CLASS_RE : ABAP_INTERFACE_RE).exec(line)?.[1]
      if (!name) continue
      out.push({ name, kind: word, line: i + 1 })
      of = name
      declares = word === 'interface'
    } else if (word === 'endclass' || word === 'endinterface') {
      of = undefined
      declares = false
    } else if (word === 'method' || (declares && (word === 'methods' || word === 'class-methods'))) {
      const name = (word === 'method' ? /^\s*method\s+((?:\/\w{1,20}\/)?[\w/]+(?:~\w+)?)/i : ABAP_DECLARED_RE).exec(line)?.[1]
      if (name) out.push({ name, kind: 'method', line: i + 1, ...(of ? { of } : {}) })
    } else {
      for (const rule of ABAP_RULES) {
        const name = rule.re.exec(line)?.[1]
        if (!name) continue
        out.push({ name: name.replace(/\s+/g, ' '), kind: rule.kind, line: i + 1 })
        break
      }
    }
  }
  return out
}

/** The sources of ABAP's data models: views, who may read them, and what is checked when their data is changed. */
const CDS_RULES: ReadonlyArray<{ re: RegExp; kind: SymbolKind }> = [
  { re: /^\s*(?:@\S+\s+)?(?:define\s+|extend\s+)?(?:root\s+)?(?:(?:transient|projection|abstract|custom)\s+)*(?:view(?:\s+entity)?|entity|table\s+function|structure|role|service|accesspolicy)\s+((?:\/\w{1,20}\/)?\w+)/i, kind: 'type' },
  { re: /^\s*(?:define|extend)\s+behavior\s+for\s+((?:\/\w{1,20}\/)?\w+)/i, kind: 'type' },
  { re: /^\s*(?:(?:static|internal|factory|final)\s+)*(?:validation|determination|action|function)\s*(?:\([^)]*\)\s*)?(\w+)/i, kind: 'function' },
]

function cdsSymbols(lines: readonly string[]): CodeSymbol[] {
  const out: CodeSymbol[] = []
  lines.forEach((line, i) => {
    if (line.length > LINE_CHARS || /^\s*(?:\/\/|\/\*|\*|--)/.test(line)) return
    for (const rule of CDS_RULES) {
      const name = rule.re.exec(line)?.[1]
      if (!name) continue
      out.push({ name, kind: rule.kind, line: i + 1 })
      return
    }
  })
  return out
}

// ── Visual Basic 6 ──────────────────────────────────────────────────────────

const VB6_PROPERTY_RE = /^(\s*(?:(?:public|private|friend|static)\s+){0,2})(property\s+)(?:get|let|set)\s+(\w{1,120})/i

/** Its routines are written as in Visual Basic .NET; the class or form is named in the head, with the controls of a form. */
function visualBasic6Symbols(lines: readonly string[]): CodeSymbol[] {
  const head: CodeSymbol[] = []
  lines.forEach((line, i) => {
    const name = /^\s*Attribute\s+VB_Name\s*=\s*"(\w{1,120})"/i.exec(line)?.[1]
    if (name) head.push({ name, kind: 'class', line: i + 1 })
    const control = /^\s+Begin\s+[\w.]{1,80}\s+(\w{1,120})\s*$/i.exec(line)?.[1]
    if (control) head.push({ name: control, kind: 'control', line: i + 1 })
  })
  // `Property Get Amount` and `Property Let Amount` are two routines of one property
  const properties = new Set<string>()
  const code = lines.map(line => {
    const property = VB6_PROPERTY_RE.exec(line)
    if (!property) return line
    const name = property[3]!.toLowerCase()
    if (properties.has(name)) return ''
    properties.add(name)
    return `${property[1]!}${property[2]!}${property[3]!}`
  })
  return [...head, ...visualBasicSymbols(code)].sort((a, b) => a.line - b.line)
}

/** The readers of this file, by the name of the language in the table of file types. */
export const PLATFORM_READERS: Record<string, (lines: readonly string[]) => CodeSymbol[]> = {
  'ABAP': abapSymbols,
  'ABAP CDS': cdsSymbols,
  'Apex': apexSymbols,
  'Visual Basic 6': visualBasic6Symbols,
  'Apex or Visual Basic 6': lines => (languageOfClass(lines) === 'Apex' ? apexSymbols(lines) : visualBasic6Symbols(lines)),
}
