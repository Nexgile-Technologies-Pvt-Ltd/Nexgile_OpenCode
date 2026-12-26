/**
 * The configuration of a platform as text (DBR-9): what people set up on the screens of ServiceNow, of Power Platform or
 * of SAP, from the export that an administrator made of it. Each object of the export says in words when it does something
 * (`When:`), what it does (`Then:`) and what people are told (`Message:`), with its id in the platform and whether the
 * platform delivered it.
 *
 * **These words are the text of such a file**: for the index, for an agent and for the evidence of a rule, as the rows of
 * its first sheet are the text of a workbook. An export is one line of thousands of signs for each object, and every one of
 * them names who created and who changed it. So the lines of a hit are lines of the words, and what an export says about
 * people is in none of them:
 *
 * - no field that says who (`sys_created_by`, `CreatedBy`, `AENAM`) is read into the words;
 * - where a rule names a person (an approver, whom a task goes to), the words say "a named person";
 * - an e-mail address in a text is `(e-mail address)`.
 *
 * `exportText` writes the words, `readExportWords` reads them again as the entries and rules of the file. Browser-safe and
 * free of Node imports.
 */
import { nameLine, oneLine, RulesWriter, type ObjectOrigin, type RulesEntry, type RulesProblem, type RulesRead, type RulesText } from '../rules-text.ts'
import { objectIdOf, objectLabel } from './place.ts'

export const EXPORT_LANGUAGES = ['ServiceNow', 'Power Platform', 'SAP'] as const
export type ExportLanguage = (typeof EXPORT_LANGUAGES)[number]
export const isExportLanguage = (language: string): language is ExportLanguage => (EXPORT_LANGUAGES as readonly string[]).includes(language)

/** An object of an export: a business rule, a workflow, a field that must be filled in. */
export interface ExportObject {
  /** What the platform calls it: `Business rule`. */
  what: string
  name: string
  /** The table or the item it belongs to, in words. */
  on?: string
  origin: ObjectOrigin
  /** Where it is kept in the platform, and its id there. */
  type: string
  id: string
  /** Why it does nothing now: `inactive`. */
  off?: string
  /** What people wrote about it. */
  note?: string
  when?: string
  then?: string
  message?: string
  /** What else belongs to it, each in a line of its own. */
  more?: string[]
  /** The steps of a workflow or a flow, in their order. */
  steps?: string[]
  /** A program that belongs to it. */
  code?: { what: string; text: string }[]
}

export interface ExportWords {
  platform: ExportLanguage
  /** What the export is: `update set "Purchasing 4.2"`. */
  what: string
  /** The day it was made, `2026-11-03`. */
  day: string | null
  /** What else is to be known of it: what is in it without a rule, what was not read. */
  notes: string[]
  objects: ExportObject[]
}

// ── writing ─────────────────────────────────────────────────────────────────

const ADDRESS_RE = /[\p{L}\p{N}._%+'-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu
/** `text` without the addresses of people. */
export const withoutAddresses = (text: string): string => (text.includes('@') ? text.replace(ADDRESS_RE, '(e-mail address)') : text)

/** A name between quotation marks: it has none itself, and stands in one line. */
export const quotedName = (name: string): string => `"${nameLine(withoutAddresses(name)).replace(/"/g, "'") || 'without a name'}"`

/** The longest condition or action: a rule with many of them stays one line. */
const SAID_CHARS = 2_000
const said = (text: string): string => oneLine(withoutAddresses(text), SAID_CHARS)

/** The first letter small, but for a word that is written in capitals. */
export const small = (text: string): string => (/^\p{Lu}(?!\p{Lu})/u.test(text) ? text[0]!.toLowerCase() + text.slice(1) : text)
export const capital = (text: string): string => (text ? text[0]!.toUpperCase() + text.slice(1) : text)

/** `condition` behind an "and": between brackets when it has an "or" of its own. */
export const alsoIf = (condition: string): string => {
  let depth = 0
  let hasOr = false
  for (let i = 0; i < condition.length && !hasOr; i++) {
    if (condition[i] === '(') depth++
    else if (condition[i] === ')') depth--
    else hasOr = depth <= 0 && condition.startsWith(' or ', i)
  }
  return condition && `, and ${hasOr ? `(${condition})` : condition}`
}

/** What begins the first line of the words; no XML, JSON or package begins so. */
const HEAD = (platform: ExportLanguage): string => `# ${platform} export: `
const DAMAGED = 'it is damaged, so nothing of it was read'
const TOO_DEEP = 'its elements stand too deep inside each other, so nothing of it was read'
const DOCUMENT_TYPE = 'it declares a document type, so nothing of it was read'
const PROBLEMS: Readonly<Record<RulesProblem, string>> = { damaged: DAMAGED, too_deep: TOO_DEEP, document_type: DOCUMENT_TYPE }

/** The text of an export that cannot be read: nothing of the file itself, because it names people. */
export const unreadExport = (platform: ExportLanguage, problem: RulesProblem): string => `${HEAD(platform)}${PROBLEMS[problem]}\n`

/** The words of an export, a text of its own. */
export function exportText(words: ExportWords): string {
  const lines = [`${HEAD(words.platform)}${said(words.what)}${words.day ? `, made on ${words.day}` : ''}`, ...words.notes.map(said)]
  for (const object of words.objects) {
    const on = object.on ? ` on ${said(object.on).replace(/"/g, "'")}` : ''
    lines.push('', `## ${object.what} ${quotedName(object.name)}${on} [${[object.origin, `${object.type} ${object.id}`.replace(/[[\],]/g, ''), ...(object.off ? [object.off] : [])].join(', ')}]`)
    if (object.note?.trim()) lines.push(`Note: ${said(object.note)}`)
    if (object.when) lines.push(`When: ${said(object.when)}`)
    if (object.then) lines.push(`Then: ${said(object.then)}`)
    if (object.message?.trim()) lines.push(`Message: "${said(object.message)}"`)
    lines.push(...(object.more ?? []).map(said))
    if (object.steps?.length) lines.push('Steps:', ...object.steps.map(step => `${/^ */.exec(step)![0]}${said(step)}`))
    for (const { what, text } of object.code ?? []) {
      const code = codeLines(text)
      if (code.length > 0) lines.push(`${what}:`, ...code)
    }
  }
  return `${lines.join('\n')}\n`
}

/** The lines of a program, moved right, so that none of them can be taken for a line of the words. */
function codeLines(text: string): string[] {
  const lines = withoutAddresses(text).split(/\r\n|\r|\n/).map(line => line.replace(/\t/g, '  ').trimEnd())
  while (lines.length > 0 && !lines[0]) lines.shift()
  while (lines.length > 0 && !lines[lines.length - 1]) lines.pop()
  // an empty line would end the entry for a reader of the words
  return lines.map(line => `    ${line}`)
}

// ── reading them again ──────────────────────────────────────────────────────

const FIRST_RE = /^# (ServiceNow|Power Platform|SAP) export: (.*)$/
const DAY_RE = /, made on (\d{4}-\d\d-\d\d)$/
const ENTRY_RE = /^## (.+?) "([^"]*)"(?: on .*)? \[(standard|configured|custom), (\S+ [^[\]]*?)(, (?:inactive|removed|no rule)[^[\]]*)?\]$/

/** Whose export the text at hand is the words of; undefined for every other text. */
export const exportLanguageOf = (text: string): ExportLanguage | undefined => FIRST_RE.exec(text.slice(0, text.indexOf('\n') + 1 || undefined).trimEnd())?.[1] as ExportLanguage | undefined

/** What the platforms call a course of steps, and what is a program that others call. */
const STEPS_RE = /\b(?:workflow|flow|process)$/i
const PROGRAM_RE = /\b(?:script include|function)$/i

/** The line above a program; that above the steps is none. */
const PROGRAM_HEAD_RE = /^(?!Steps:$)\p{Lu}[^:]*:$/u

/** The most lines that the evidence of a rule names (REQUIREMENT_SOURCE_LIMITS.codeLines). */
const EVIDENCE_LINES = 20
/** A line of steps that says a rule: the way that a condition leads to, a wait, a repetition. */
const STEP_RULE_RE = /^ *- If |^ *\d[\d.]*\. (?:Wait|Repeat until)\b/

/** The entries and rules of the words of an export; `text` is what `exportText` wrote. */
export function readExportWords(text: string): RulesRead {
  const language = exportLanguageOf(text)!
  const lines = text.replace(/\n$/, '').split('\n')
  const problem = (Object.keys(PROBLEMS) as RulesProblem[]).find(p => lines[0]!.endsWith(PROBLEMS[p]))
  if (problem) return { problem }
  const writer = new RulesWriter()
  let i = 0
  for (; i < lines.length && !ENTRY_RE.test(lines[i]!); i++) writer.add(lines[i]!, i + 1)
  while (writer.lines.at(-1)?.text === '') writer.lines.pop()
  while (i < lines.length) {
    let end = i + 1
    while (end < lines.length && !ENTRY_RE.test(lines[end]!)) end++
    const next = end
    while (end > i + 1 && lines[end - 1] === '') end--
    writeEntry(writer, lines, i, end)
    i = next
  }
  return { rules: { ...writer.result(language), exportedOn: DAY_RE.exec(lines[0]!)?.[1] ?? null } }
}

/** The entry of `lines` from `at` up to `end`, both from 0. */
function writeEntry(writer: RulesWriter, lines: readonly string[], at: number, end: number): void {
  const [, what = '', name = '', origin, id = '', off] = ENTRY_RE.exec(lines[at]!)!
  const own = lines.slice(at, end)
  const kind: RulesEntry['kind'] = STEPS_RE.test(what) ? 'process' : PROGRAM_RE.test(what) ? 'program' : 'rule'
  // where the program of a rule begins: the rule itself is what stands above it
  const program = own.findIndex((line, k) => k > 0 && line.startsWith('    ') && PROGRAM_HEAD_RE.test(own[k - 1]!))
  const said = program < 0 ? own.length : program - 1
  const isRule = !off && own.slice(0, said).some(line => line.startsWith('Then: '))
  writer.entry(kind, lines[at]!, { name, id, from: at + 1, to: end })
  const entry = writer.entries[writer.entries.length - 1]!
  entry.origin = origin as ObjectOrigin
  const head = writer.lines[writer.lines.length - 1]!
  if (isRule) {
    head.rule = true
    head.to = at + Math.min(said, EVIDENCE_LINES)
    entry.rules++
  }
  let steps = false
  own.slice(1).forEach((line, k) => {
    const place = at + 2 + k
    steps = k + 1 < said && (steps || line === 'Steps:')
    if (steps && !off && STEP_RULE_RE.test(line)) {
      writer.rule(line, place)
      writer.points.push({ name, entry: name, line: place, text: line.trim().replace(/^- /, '') })
    } else writer.add(line, place)
    if (line.startsWith('When: ') || line.startsWith('Note: ')) writer.headEnds()
  })
}

/** What the line `line` of an export belongs to, for the evidence of a rule (`objectLabel`); null above the first object. */
export function exportedObject(rules: RulesText, line: number): string | null {
  const entry = rules.entries.find(e => e.from <= line && line <= e.to)
  return entry ? objectLabel(ENTRY_RE.exec(rules.lines[entry.at]!.text)?.[1] ?? '', entry.name, entry.id ?? '?', rules.exportedOn) : null
}

/** Where the object that `label` (`exportedObject`) names stands in another export, by its id in the platform; null when that one does not have it. */
export function linesOfObject(rules: RulesText, label: string): { from: number; to: number } | null {
  const id = objectIdOf(label)
  const entry = id === null ? undefined : rules.entries.find(e => e.id === id)
  return entry ? { from: entry.from, to: entry.to } : null
}
