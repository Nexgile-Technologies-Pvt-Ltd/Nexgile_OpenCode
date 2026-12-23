/**
 * The files that hold a company's rules as such (CIX-8): processes in BPMN, decision tables in DMN, the rules of Drools
 * and its decision tables in Excel. `readRules` gives such a file in words (rules-text.ts); the index searches and
 * shows those instead of the XML, and the agent's `read_code_file_as_rules` answers them.
 *
 * A file that cannot be read as what it is (it is damaged, too deep, or declares a document type, which could name other
 * files) has no words: the index takes it as plain text and says so.
 *
 * Browser-safe and free of Node imports.
 */
import { fileExtension, type CodeSymbol } from '../symbols.ts'
import { checkedXml } from '../xml-elements.ts'
import { readBpmn } from './bpmn.ts'
import { readDmn } from './dmn.ts'
import { csvRows, hasRuleTable, readDecisionRows, readDrl } from './drools.ts'
import { oneLine, type RulesLanguage, type RulesRead, type RulesText } from './rules-text.ts'
import { workbookRows } from './workbook.ts'

export { workbookText } from './workbook.ts'

export { RULES_LANGUAGES, type RulesEntry, type RulesLanguage, type RulesLine, type RulesProblem, type RulesRead, type RulesText } from './rules-text.ts'

/** Where the first element of a file has to stand, after what a tool writes above it. */
const HEAD_CHARS = 16_000
const DEFINITIONS_RE = /<(?:[\w.-]+:)?definitions\s[^<>]*\bomg\.org\/spec\/(BPMN|DMN)\//

/** What the file at `relPath` is by its name and the start of its text; undefined for a file without such rules. */
export function rulesLanguageOf(relPath: string, text: string): RulesLanguage | undefined {
  switch (fileExtension(relPath)) {
    case 'bpmn':
    case 'bpmn2':
      return 'BPMN'
    case 'dmn':
      return 'DMN'
    case 'drl':
    case 'dslr':
      return 'Drools'
    case 'xlsx':
      return hasRuleTable(workbookRows(text)) ? 'Drools decision table' : undefined
    case 'csv':
      return hasRuleTable(csvRows(text)) ? 'Drools decision table' : undefined
    case 'xml':
      return DEFINITIONS_RE.exec(text.slice(0, HEAD_CHARS))?.[1] as RulesLanguage | undefined
    default:
      return undefined
  }
}

/**
 * The rules of the file at `relPath` in words, or why it has none; undefined for a file of another kind. `text` is that
 * of the file; for a workbook what `workbookText` makes of it.
 */
export function readRules(relPath: string, text: string): RulesRead | undefined {
  const language = rulesLanguageOf(relPath, text)
  if (language === undefined) return undefined
  if (language === 'Drools') return { rules: readDrl(text) }
  if (language === 'Drools decision table') return { rules: readDecisionRows(fileExtension(relPath) === 'csv' ? csvRows(text) : workbookRows(text)) }
  const xml = checkedXml(text)
  if ('problem' in xml) return xml
  if (xml.root.name !== 'definitions') return { problem: 'damaged' }
  return { rules: language === 'BPMN' ? readBpmn(xml.root) : readDmn(xml.root) }
}

// ── for the index ───────────────────────────────────────────────────────────

/** Lines of one passage, and where a longer entry is cut. */
const PIECE_LINES = 80

/** A passage of the readable form: the places of its lines, with those of the entry's head when it starts inside one. */
export interface RulesPiece {
  lines: number[]
  /** Its lines in the file. */
  from: number
  to: number
}

/** The passages of a file: an entry each, a long one in several of them, each with the head of its table. */
export function rulesPieces(rules: RulesText): RulesPiece[] {
  const out: RulesPiece[] = []
  rules.entries.forEach((entry, i) => {
    const end = rules.entries[i + 1]?.at ?? rules.lines.length
    const head = Array.from({ length: Math.min(entry.body, end) - entry.at }, (_, k) => entry.at + k)
    for (let at = entry.at; at < end; at += PIECE_LINES) {
      const own = Array.from({ length: Math.min(PIECE_LINES, end - at) }, (_, k) => at + k).filter(k => rules.lines[k]!.text !== '')
      if (own.length === 0) continue
      const whole = at === entry.at ? { from: entry.from, to: end - at > PIECE_LINES ? 0 : entry.to } : { from: Infinity, to: 0 }
      out.push({
        lines: at === entry.at ? own : [...head.filter(k => k < at), ...own],
        from: Math.min(whole.from, ...own.map(k => rules.lines[k]!.from)),
        to: Math.max(whole.to, ...own.map(k => rules.lines[k]!.to)),
      })
    }
  })
  return out
}

/** Longest text of a rule in a list of what a passage has. */
const RULE_CHARS = 500

/** What the rule of Drools at `at` asks for and does, in one text: `when … then …`. */
function saidOf(rules: RulesText, at: number): string {
  const out: string[] = []
  let inside = false
  for (let i = at + 1; i < rules.lines.length && rules.lines[i]!.text !== ''; i++) {
    const { text } = rules.lines[i]!
    const word = /^(When|Then):/.exec(text)?.[1]
    inside ||= word !== undefined
    if (inside) out.push(word ? word.toLowerCase() + text.slice(word.length + 1) : text)
  }
  return out.join(' ')
}

/** What a file defines: its processes, decisions and rules, and the decisions inside a process with their conditions. */
export function rulesSymbols(rules: RulesText): CodeSymbol[] {
  const named = rules.entries.map((entry): CodeSymbol => {
    if (entry.kind !== 'rule') return { name: entry.name, kind: entry.kind, line: entry.from }
    return { name: entry.name, kind: 'rule', line: entry.from, text: oneLine(saidOf(rules, entry.at), RULE_CHARS) }
  })
  const points = rules.points.map((p): CodeSymbol => ({ name: p.name, kind: 'rule', line: p.line, of: p.entry, text: oneLine(p.text, RULE_CHARS) }))
  return [...named, ...points].sort((a, b) => a.line - b.line)
}
