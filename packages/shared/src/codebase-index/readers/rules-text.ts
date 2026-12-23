/**
 * A file of rules in words (CIX-8): what a reader of this folder makes of a process, a decision table or a file of
 * rules, so that a search finds its words and an agent does not read its XML. Every line says which lines of the file
 * it is from: that is where a hit opens, and what the evidence of a rule names.
 *
 * Browser-safe and free of Node imports.
 */

/** The languages of such files, as the table of file types names them (file-types.ts). */
export const RULES_LANGUAGES = ['BPMN', 'DMN', 'Drools', 'Drools decision table'] as const
export type RulesLanguage = (typeof RULES_LANGUAGES)[number]

export interface RulesLine {
  /** Markdown; '' between two entries. */
  text: string
  /** The lines of the file it is from, 1-based, both included. */
  from: number
  to: number
  /** It says a rule: a row of a table, a condition of a process, a rule of Drools. */
  rule?: true
}

/** A process, a decision or a rule of a file, with a name of its own. */
export interface RulesEntry {
  kind: 'process' | 'decision' | 'rule'
  name: string
  /** Its id in the file, which other files and code name it by; null when it has none. */
  id: string | null
  /** Its lines in the file. */
  from: number
  to: number
  /** The first of its lines here, from 0, and the first one after what each part of it needs: its name, and the head of its table. */
  at: number
  body: number
  /** Its lines that say a rule. */
  rules: number
}

/** A place of a file whose words say a condition, under the name that the file gives it. */
export interface RulesPoint {
  name: string
  entry: string
  line: number
  text: string
}

export interface RulesText {
  language: RulesLanguage
  lines: RulesLine[]
  entries: RulesEntry[]
  points: RulesPoint[]
}

/** Why a file of these languages has no readable form. */
export type RulesProblem = 'damaged' | 'too_deep' | 'document_type'

export type RulesRead = { rules: RulesText } | { problem: RulesProblem }

/** Longest name shown, and longest single value or expression of a line. */
const NAME_CHARS = 200
const VALUE_CHARS = 600

/** `text` in one line, cut at `max` characters. */
export function oneLine(text: string, max = VALUE_CHARS): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max).trimEnd()}…` : line
}

export const nameLine = (text: string): string => oneLine(text, NAME_CHARS)

/** An expression without the signs around it: `${amount > 1000}`, `#{amount > 1000}`, `= amount > 1000`. */
export function plainExpression(text: string): string {
  const line = oneLine(text)
  return (/^[$#]\{([^{}]*)\}$/.exec(line)?.[1] ?? line.replace(/^=\s*/, '')).trim()
}

/** `text` as a cell of a Markdown table. */
export const cellText = (text: string): string => oneLine(text).replace(/\\?\|/g, '\\|')

/** Puts the lines and entries of a file together. */
export class RulesWriter {
  readonly lines: RulesLine[] = []
  readonly entries: RulesEntry[] = []
  readonly points: RulesPoint[] = []

  /** Starts an entry with the line of its name. */
  entry(kind: RulesEntry['kind'], heading: string, of: { name: string; id: string | null; from: number; to: number }): void {
    if (this.lines.length > 0) this.lines.push({ text: '', from: of.from, to: of.from })
    this.entries.push({ kind, ...of, at: this.lines.length, body: this.lines.length + 1, rules: 0 })
    this.add(heading, of.from)
  }

  add(text: string, from: number, to: number = from): void {
    this.lines.push({ text, from, to })
  }

  rule(text: string, from: number, to: number = from): void {
    this.lines.push({ text, from, to, rule: true })
    this.entries[this.entries.length - 1]!.rules++
  }

  /** What was written of the entry so far is needed to understand each part of the rest. */
  headEnds(): void {
    this.entries[this.entries.length - 1]!.body = this.lines.length
  }

  result(language: RulesLanguage): RulesText {
    return { language, lines: this.lines, entries: this.entries, points: this.points }
  }
}
