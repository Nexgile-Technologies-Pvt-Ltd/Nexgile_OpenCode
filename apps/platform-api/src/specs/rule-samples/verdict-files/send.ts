/**
 * EAS-6: the rules of a sample as a table that somebody without an account can fill in (docs/specs/rule-checks.md, "Verdicts in Excel").
 *
 * - One row for each rule, in the order of the draw: whoever stops in the middle has graded rules drawn by chance, and not the first area.
 * - It says nothing of what others answered. Lines of code are in it only when somebody asks for them.
 * - The key of a row (`keyOf`) stands in a hidden column. Every text is stored as text: nothing in the file is a formula.
 * - The words of a rule have no sign that holds a name in its place (`languages/in-place.ts`): the row is found by them when it comes back.
 */
import type { OrgTx } from '@nexgile/db'
import type { OldSpecsOfRule } from '@nexgile/platform-client'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { featureHeadingLanguage } from '@nexgile/spec-model/features'
import { FILE_VERDICTS, VERDICT_COLUMNS, VERDICT_FILE_WORDS, VERDICT_SURENESS, type VerdictColumn, type VerdictFileWords } from '@nexgile/spec-model/verdict-words'
import { held, ourLine } from '../../../languages/in-place.ts'
import { isReadByPerson } from '../../../modules/git/git-settings.ts'
import { ACCEPTED_LINKS } from '../../../testing/rule-rows.ts'
import { writeExcel, type Cell, type Column, type Sheet } from '../../old-system-files/excel.ts'
import { ofRules } from '../../old-specs/about.ts'
import { decidingLines, rulesWithCode, type EvidenceLines } from '../../rule-verdicts/evidence.ts'
import { uuidArray } from '../../work-items/rules.ts'
import type { SampleNow } from '../read.ts'
import { sampleRules, type SampleRuleRow } from '../store.ts'
import { countingGrade } from '../turn.ts'
import { wordsOfRule } from './place.ts'
import { keyOf } from './read-file.ts'

const EXAMPLE_CHARS = 600
const CODE_CHARS = 4_000

export interface SendOptions {
  /** `open`: only the rules that nobody graded yet. */
  rules: 'all' | 'open'
  withCode: boolean
  /** Undefined: that of the documents. */
  language: SpecLanguage | undefined
}

export interface FileToSend {
  rules: SampleRuleRow[]
  language: SpecLanguage
  /** By the drawn rule: a test case with its numbers, what the handbook says, the lines of the program. */
  examples: ReadonlyMap<string, string>
  handbook: ReadonlyMap<string, HandbookWords>
  /** Null: nobody asked for them. */
  code: ReadonlyMap<string, string> | null
}

export interface HandbookWords {
  text: string
  /** The knowledge files that say it. */
  files: readonly string[]
}

const cut = (text: string, max: number): string => (Array.from(text).length <= max ? text : `${Array.from(text).slice(0, max - 1).join('')}…`)

/** “Two working days” (handbook-2009.pdf, page 4). */
export function quoteFrom(quote: string, file: { name: string; page: number | null } | undefined, differs: boolean, words: Pick<VerdictFileWords, 'handbookDiffers' | 'page'>): string {
  const where = file ? ` (${held(file.name)}${file.page === null ? '' : `, ${words.page} ${file.page}`})` : ''
  return ourLine(`${differs ? `${words.handbookDiffers} ` : ''}“${held(quote)}”${where}`)
}
/** The title of a test case, and a line for each step: what is done → what is expected. */
export function exampleFrom(title: string, steps: ReadonlyArray<{ action: string; expected: string }>): string {
  const line = (text: string) => text.replace(/\s+/g, ' ').trim()
  return [line(title), ...steps.map((s) => ourLine(`${held(line(s.action))} → ${held(line(s.expected))}`))].join('\n')
}

/** What the handbook says of each rule with the words it has now, as far as the reader may open its files. With `words` also in which file and on which page. */
export async function handbookOf(tx: OrgTx, projectId: string, rules: readonly Pick<SampleRuleRow, 'id' | 'ruleId'>[], at: Date, words: Pick<VerdictFileWords, 'handbookDiffers' | 'page'> | null): Promise<Map<string, HandbookWords>> {
  const ids = rules.flatMap((r) => r.ruleId ?? [])
  const said = ids.length === 0 ? new Map<string, OldSpecsOfRule>() : await ofRules(tx, projectId, ids, at)
  return new Map(
    rules.flatMap((r): Array<[string, HandbookWords]> => {
      const of = r.ruleId === null ? undefined : said.get(r.ruleId)
      if (!of) return []
      const other = of.differences.map((d) => d.difference.handbook).find((h) => h?.quote)
      const side = other ?? of.same.find((s) => s.quote !== null)
      if (!side?.quote) return []
      const files = side.files.map((f) => f.id)
      if (!words) return [[r.id, { text: side.quote, files }]]
      return [[r.id, { text: quoteFrom(side.quote, side.files[0], other !== undefined, words), files }]]
    }),
  )
}

/** For each rule the test case that says it with numbers: one that a person accepted for it. */
async function examplesOf(tx: OrgTx, projectId: string, rules: readonly SampleRuleRow[]): Promise<Map<string, string>> {
  const ids = rules.flatMap((r) => r.ruleId ?? [])
  if (ids.length === 0) return new Map()
  const cases = Map.groupBy(
    await tx.named('specs.rule_samples.examples')<{ ruleId: string; title: string; steps: Array<{ action: string; expected: string }> }>`
      select l.rule_id as "ruleId", c.title, c.steps from ${ACCEPTED_LINKS(tx)}
      where l.org_id = ${tx.orgId} and l.project_id = ${projectId} and l.rule_id = any(${uuidArray(ids)}::uuid[]) and c.status <> 'deprecated' order by l.rule_id, c.number`,
    (c) => c.ruleId,
  )
  return new Map(
    rules.flatMap((r): Array<[string, string]> => {
      const texts = (r.ruleId === null ? [] : (cases.get(r.ruleId) ?? [])).map((c) => exampleFrom(c.title, c.steps))
      const example = texts.filter((t) => /\d/.test(t)).toSorted((a, b) => a.length - b.length)[0]
      return example ? [[r.id, cut(example, EXAMPLE_CHARS)]] : []
    }),
  )
}

/** The lines that decide each rule while it has the words that are asked about. Where a person has to have access to the repository, only where they stand. */
async function codeOf(tx: OrgTx, projectId: string, rules: readonly SampleRuleRow[]): Promise<Map<string, string>> {
  const isOpen = !(await isReadByPerson(tx))
  const now = new Map((await rulesWithCode(tx, projectId, [...new Set(rules.flatMap((r) => r.documentId ?? []))])).map((r) => [r.id, r]))
  const said = (l: EvidenceLines) => [`${l.path}, ${l.from}–${l.to}`, ...(isOpen && l.text !== null ? [l.text] : [])].join('\n')
  return new Map(
    rules.flatMap((r): Array<[string, string]> => {
      const today = r.ruleId === null ? undefined : now.get(r.ruleId)
      const lines = today?.textKey === r.textKey ? decidingLines(today.evidence) : []
      return lines.length === 0 ? [] : [[r.id, cut(lines.map(said).join('\n\n'), CODE_CHARS)]]
    }),
  )
}

export async function fileToSend(tx: OrgTx, { sample, places }: Pick<SampleNow, 'sample' | 'places'>, options: SendOptions, at: Date): Promise<FileToSend> {
  const chosen = places.filter((p) => p.place <= sample.size && (options.rules === 'all' || countingGrade(p) === null))
  const all = await sampleRules(tx, sample.id, chosen.map((p) => p.id))
  const rules = chosen.flatMap((p) => all.get(p.id) ?? [])
  const language = options.language ?? (await languageOf(tx, rules))
  return {
    rules,
    language,
    examples: await examplesOf(tx, sample.projectId, rules),
    handbook: await handbookOf(tx, sample.projectId, rules, at, VERDICT_FILE_WORDS[language]),
    code: options.withCode ? await codeOf(tx, sample.projectId, rules) : null,
  }
}

/** The language of the headings that most of the documents have. */
async function languageOf(tx: OrgTx, rules: readonly SampleRuleRow[]): Promise<SpecLanguage> {
  const ids = [...new Set(rules.flatMap((r) => r.documentId ?? []))].slice(0, 20)
  const texts = await tx.named('specs.rule_samples.languages')<{ markdown: string }>`select markdown from spec_documents where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[]) order by id`
  const counts = [...Map.groupBy(texts, (d) => featureHeadingLanguage(d.markdown, 'en'))].toSorted((a, b) => b[1].length - a[1].length)
  return counts[0]?.[0] ?? 'en'
}

const WIDTH: Readonly<Record<VerdictColumn, number>> = { number: 6, part: 22, rule: 13, words: 58, example: 40, handbook: 40, code: 56, verdict: 20, right: 46, sure: 14, remark: 34, name: 18, key: 40 }
/** For the expert to fill in. */
const FREE: ReadonlySet<VerdictColumn> = new Set(['verdict', 'right', 'sure', 'remark', 'name'])
const DAY: Readonly<Record<SpecLanguage, string>> = { en: 'en-GB', de: 'de-DE', fr: 'fr-FR' }

/** The file. Pure: the same rules give the same bytes. */
export function writeVerdictFile({ rules, language, examples, handbook, code }: FileToSend, about: { system: string; drawnAt: Date }): Uint8Array<ArrayBuffer> {
  const w = VERDICT_FILE_WORDS[language]
  const title = ourLine(w.title(held(about.system)))
  const verdicts = FILE_VERDICTS.filter((v) => v !== 'handbook' || handbook.size > 0)
  const isThere: Partial<Record<VerdictColumn, boolean>> = { rule: rules.some((r) => r.ref !== null), example: examples.size > 0, handbook: handbook.size > 0, code: code !== null }
  const columns = VERDICT_COLUMNS.filter((c) => isThere[c] ?? true)
  const cells = (r: SampleRuleRow): Record<VerdictColumn, Cell> => ({
    number: r.place,
    part: r.title,
    rule: r.ref,
    words: wordsOfRule(r.text),
    example: examples.get(r.id) ?? null,
    handbook: handbook.get(r.id)?.text ?? null,
    code: code?.get(r.id) ?? null,
    verdict: null,
    right: null,
    sure: null,
    remark: null,
    name: null,
    key: keyOf(r.id),
  })
  const list = (of: readonly string[]) => ({ of, title: w.listTitle, text: w.listText })
  const day = new Intl.DateTimeFormat(DAY[language], { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(about.drawnAt)
  const how: Sheet = {
    name: w.howSheet,
    columns: [
      { title: null, width: 12 },
      { title: null, width: 100 },
    ],
    rows: [
      [{ text: title, as: 'title' }],
      [{ text: w.about(rules.length, day), as: 'line' }],
      [],
      ...w.steps.map((step, i): Cell[] => [i + 1, step]),
      [],
      [w.yourName, { text: '', as: 'free' }],
    ],
  }
  const table: Sheet = {
    name: w.sheet,
    columns: columns.map(
      (c): Column => ({
        title: w.columns[c],
        width: WIDTH[c],
        ...(c === 'key' ? { isHidden: true } : {}),
        ...(FREE.has(c) ? { isFree: true } : {}),
        ...(c === 'verdict' ? { list: list(verdicts.map((v) => w.verdicts[v])) } : c === 'sure' ? { list: list(VERDICT_SURENESS.map((s) => w.sure[s])) } : {}),
      }),
    ),
    rows: rules.map((r) => columns.map((c) => cells(r)[c])),
  }
  return writeExcel({ title, at: about.drawnAt, sheets: [how, table], goesOn: w.goesOn })
}
