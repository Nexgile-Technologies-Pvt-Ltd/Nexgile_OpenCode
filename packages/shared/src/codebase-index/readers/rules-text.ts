/**
 * A file of rules in words (CIX-8): what a reader of this folder makes of a process, a decision table or a file of
 * rules, of a load, a report, a program of SAS or a notebook (CIX-10), and of what was set up on the screens of a platform
 * (DBR-9, exports/), so that a search finds its words and an agent does not read its XML. Every line says which lines of the file it is from: that is where a hit opens, and what the
 * evidence of a rule names.
 *
 * Browser-safe and free of Node imports.
 */
import type { CodeSymbol } from '../symbols.ts'

/** The languages of such files, as the table of file types names them (file-types.ts). */
export const RULES_LANGUAGES = ['BPMN', 'DMN', 'Drools', 'Drools decision table', 'SSIS', 'SSRS', 'SAS', 'Jupyter', 'ServiceNow', 'Power Platform', 'SAP'] as const
export type RulesLanguage = (typeof RULES_LANGUAGES)[number]

export interface RulesLine {
  /** Markdown; '' between two entries. */
  text: string
  /** The lines of the file it is from, 1-based, both included. */
  from: number
  to: number
  /** It says a rule: a row of a table, a condition of a process, a rule of Drools, a filter or a computed column of a load. */
  rule?: true
}

/**
 * What a file is made of: processes, decisions and rules; of a load its package and each of its data flows, of a report
 * itself and its data sets, of SAS the program with its macros and steps, and the parts of a notebook.
 */
export const RULES_ENTRY_KINDS = ['process', 'decision', 'rule', 'load', 'report', 'dataset', 'program', 'macro', 'step', 'notebook'] as const

/**
 * Where an object of a platform comes from (DBR-9): the platform delivers it so (`standard`), the company changed what the
 * platform delivers (`configured`), or the company made it (`custom`).
 */
export const OBJECT_ORIGINS = ['standard', 'configured', 'custom'] as const
export type ObjectOrigin = (typeof OBJECT_ORIGINS)[number]

/** A part of a file with a name of its own. */
export interface RulesEntry {
  kind: (typeof RULES_ENTRY_KINDS)[number]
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
  /** Of an object in the export of a platform. */
  origin?: ObjectOrigin
}

/** A place of a file whose words say a condition, under the name that the file gives it. */
export interface RulesPoint {
  name: string
  entry: string
  line: number
  text: string
}

/** A table or a file that a part reads or writes. */
export interface RulesTable {
  name: string
  use: 'source' | 'target'
  entry: string
  line: number
}

export interface RulesText {
  language: RulesLanguage
  lines: RulesLine[]
  entries: RulesEntry[]
  points: RulesPoint[]
  tables: RulesTable[]
  /** What the code in the file defines. */
  names: CodeSymbol[]
  /** Of the export of a platform: the day it was made, or null when it does not say. */
  exportedOn?: string | null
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
  readonly tables: RulesTable[] = []
  readonly names: CodeSymbol[] = []
  private readonly stores = new Set<string>()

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

  /** Keeps a table that the entry reads or writes, once. */
  table(name: string, use: RulesTable['use'], line: number): void {
    const entry = this.entries[this.entries.length - 1]!.name
    const key = `${this.entries.length} ${use} ${name.toLowerCase()}`
    if (this.stores.has(key)) return
    this.stores.add(key)
    this.tables.push({ name, use, entry, line })
  }

  /** What was written of the entry so far is needed to understand each part of the rest. */
  headEnds(): void {
    this.entries[this.entries.length - 1]!.body = this.lines.length
  }

  result(language: RulesLanguage): RulesText {
    return { language, lines: this.lines, entries: this.entries, points: this.points, tables: this.tables, names: this.names }
  }
}
