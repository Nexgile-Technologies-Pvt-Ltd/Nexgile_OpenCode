/**
 * The report for a time as a table and as evidence (GRD-1): every rule in every area, every point, every day of every area, and who approved which version.
 * The archive holds a list of the SHA-256 of each file, so that an auditor can see later that nothing was changed.
 */
import { AREA_FACT_IDS, hasExceptions, PROOF_IDS, wantedOf, wordsOfBound, wordsOfRule } from '@nexgile/agent-spec/content-rules'
import { RULES_VERSION } from '@nexgile/agent-spec/studio-link'
import type { StudioRulesPeriod } from '@nexgile/platform-client'
import { CSV_BEGIN, csvFile, csvLines, type CsvSeparator, csvTimeHead, csvTimes } from '@nexgile/shared/audit/csv'
import { type Zippable, zip } from 'fflate'
import type { Translate } from '../../specs/doc-files/words.ts'
import type { AreaOfPeriod, Period } from './period.ts'
import { changeOf, evidenceOf, factOf, lawsOf, proofLine, valueWords, whyInPeriod, wordsWith } from './period-json.ts'
import type { ProofDayRow } from './sets-store.ts'

const SETS = 'studio.contentRules.sets'
const encoder = new TextEncoder()

/** A line for each rule in each area. A rule that a person answers has one line. */
export function rulesCsv(period: Period, t: Translate, { separator, timeZone }: { separator?: CsvSeparator; timeZone?: string } = {}): string {
  const time = csvTimes(timeZone)
  const w = (key: string) => t(`${SETS}.${key}`)
  const byKey = new Map(period.areas.map((area) => [area.key, area]))
  const head = ['set', 'rule', 'point', 'words', 'state', 'why', 'wanted', 'runtime', 'area', 'right', 'wrong', 'missing', 'wrongDays', 'value', 'changed', 'proof', 'answer', 'answeredBy', 'answeredAt', 'answerWords', 'evidence'].map((column) => csvTimeHead(w(`period.csv.${column}`), column === 'changed' || column === 'answeredAt' ? timeZone : undefined))
  const rows = period.sets.flatMap(({ id, inUse, rules }) => rules.flatMap((one) => {
    const { rule, verdict, areas } = one
    const [wanted, answer, fact] = [wantedOf(rule, inUse.answers), inUse.answers?.[rule.id], factOf(rule)]
    const proofWords = (sums: typeof one.proof) => sums.map(({ kind, count, exceptions }) => proofLine(t, kind, count, exceptions)).join('; ')
    const before = [w(`of.${id}.title`), rule.id, rule.place, t(wordsOfRule(id, rule, 'title')), w(`period.verdict.${verdict}`), whyInPeriod(t, one, byKey), wanted && wordsWith(t, wordsOfBound(wanted.fact, wanted.bound))]
    const said = answer ? [w(`says.${answer.says}`), period.nameOf(answer.by), answer.on ?? time(answer.at), answer.words] : [null, null, null, null]
    if (rule.held.by === 'person' || rule.held.by === 'groups' || areas.length === 0) return [[...before, null, null, null, null, null, null, null, null, proofWords(one.proof), ...said, null]]
    return areas.map(({ area, right, wrong, missing, wrongDays, value, proof }) => {
      const of = byKey.get(area)!
      const changed = changeOf(rule, of, period)
      return [...before, of.runtime.name, of.area, String(right), String(wrong), String(missing), wrongDays.join('; '), value && fact ? valueWords(t, fact, value) : null, changed && [time(changed.at), changed.by].filter(Boolean).join(', '), proofWords(proof), ...said, evidenceOf(of, period, rule.proof[0])]
    })
  }))
  return csvFile([head, ...rows], separator)
}

export const pointsCsv = (report: StudioRulesPeriod, t: Translate, separator?: CsvSeparator): string => {
  const w = (key: string) => t(`${SETS}.${key}`)
  return csvFile([
    ['set', 'point', 'words', 'whose', 'state', 'rule', 'answerWords'].map((column) => w(`period.csv.${column}`)),
    ...report.sets.flatMap(({ title, points }) => points.map((point) => [title, point.id, point.title, w(`period.list.${point.list}`), point.verdict && w(`period.verdict.${point.verdict}`), point.rules.join('; '), point.answer?.words])),
  ], separator)
}

/** What people asked about their own data, and what came of it. Null: no law of this report gives them that right. */
export function requestsCsv({ requests, runtimeNames }: Period, t: Translate, separator?: CsvSeparator): string | null {
  if (!requests) return null
  const w = (key: string) => t(`${SETS}.${key}`)
  return csvFile([
    ['runtime', 'area', 'number', 'what', 'law', 'came', 'due', 'answered', 'answer', 'done', 'inTime'].map((column) => w(`period.csv.${['answered', 'answer'].includes(column) ? `request.${column}` : column}`)),
    ...requests.rows.map((one) => [
      runtimeNames.get(one.runtimeId), one.area, String(one.number), w(`request.what.${one.what}`), lawsOf(t, one.laws), one.came, one.due, one.answered, one.answer && w(`request.answer.${one.answer}`), one.done, w(`period.request.${one.isLate ? 'late' : one.answered ? 'inTime' : 'open'}`),
    ]),
  ], separator)
}

const versionsCsv = (report: StudioRulesPeriod, separator?: CsvSeparator): string => csvFile([
  ['number', 'sha256', 'signed_at', 'sets', 'written_by', 'reason', 'approved_by', 'approved_at', 'approved_words'],
  ...report.versions.map((one) => [String(one.number), one.digest, one.signed_at, one.sets.join('; '), one.written_by.map((name) => name ?? '').join('; '), one.reason, one.approved_by, one.approved_at, one.approved_words]),
], separator)

/** What each Runtime told of each day, as it told it. Its columns have the words of the program, for whoever counts once more. */
export class DaysCsv {
  private static readonly facts = [RULES_VERSION, ...AREA_FACT_IDS]
  private readonly parts: Uint8Array[]
  private readonly separator: CsvSeparator | undefined

  constructor(separator?: CsvSeparator) {
    this.separator = separator
    const head = ['runtime', 'area', 'day', 'whole', ...PROOF_IDS.flatMap((kind) => (hasExceptions(kind) ? [kind, `${kind}_exceptions`] : [kind])), ...DaysCsv.facts.flatMap((fact) => [`${fact}_least`, `${fact}_most`])]
    this.parts = [encoder.encode(CSV_BEGIN + csvLines([head], separator))]
  }

  add(rows: readonly ProofDayRow[], areas: ReadonlyMap<string, AreaOfPeriod>): void {
    // null inside of a number says "without end", and an empty cell that nobody told it
    const number = (value: number | null | undefined) => (value === undefined ? null : value === null ? 'without end' : String(value))
    const lines = rows.flatMap(({ runtimeId, area, day, whole, counts, facts }) => {
      const of = areas.get(`${runtimeId} ${area}`)
      if (!of) return []
      return [[
        of.runtime.name, area, day, whole ? 'yes' : 'no', ...PROOF_IDS.flatMap((kind) => [counts?.[kind]?.[0], ...(hasExceptions(kind) ? [counts?.[kind]?.[1]] : [])].map((count) => (count === undefined || count === null ? null : String(count)))),
        ...DaysCsv.facts.flatMap((fact) => [number(facts?.[fact]?.[0]), number(facts?.[fact]?.[1])]),
      ]]
    })
    this.parts.push(encoder.encode(csvLines(lines, this.separator)))
  }

  bytes(): Uint8Array {
    return new Uint8Array(Bun.concatArrayBuffers(this.parts as Uint8Array<ArrayBuffer>[]))
  }
}

export interface EvidenceOf {
  period: Period
  report: StudioRulesPeriod
  days: DaysCsv
  pdf: Uint8Array
  /** The signed files of the versions, for whoever may read every word of them. Null: this reader may not. */
  signed: ReadonlyArray<{ name: string; bytes: Uint8Array }> | null
  separator: CsvSeparator | undefined
  timeZone: string | undefined
}
/** Names in the archive. They stand in the document for auditors, so they do not change. */
export function evidenceFiles({ period, report, days, pdf, signed, separator, timeZone }: EvidenceOf, t: Translate): Array<{ name: string; bytes: Uint8Array }> {
  const w = (key: string) => t(`${SETS}.period.readme.${key}`)
  const requests = requestsCsv(period, t, separator)
  const readme = [w('title'), '', w('pdf'), w('json'), w('rules'), w('points'), w('days'), ...(requests === null ? [] : [w('requests')]), w('versions'), signed ? w('signed') : w('notSigned'), '', w('check'), '', '    sha256sum -c SHA256SUMS', '', w('names'), ''].join('\n')
  const files = [
    { name: 'README.txt', bytes: encoder.encode(readme) }, { name: 'report.pdf', bytes: pdf }, { name: 'report.json', bytes: encoder.encode(`${JSON.stringify(report, null, 2)}\n`) },
    { name: 'rules.csv', bytes: encoder.encode(rulesCsv(period, t, { separator, timeZone })) }, { name: 'points.csv', bytes: encoder.encode(pointsCsv(report, t, separator)) }, { name: 'days.csv', bytes: days.bytes() },
    ...(requests === null ? [] : [{ name: 'requests.csv', bytes: encoder.encode(requests) }]),
    { name: 'versions.csv', bytes: encoder.encode(versionsCsv(report, separator)) }, ...(signed ?? []).map(({ name, bytes }) => ({ name: `signed/${name}`, bytes })),
  ]
  const sums = files.map(({ name, bytes }) => `${new Bun.CryptoHasher('sha256').update(bytes).digest('hex')}  ${name}\n`).join('')
  return [...files, { name: 'SHA256SUMS', bytes: encoder.encode(sums) }]
}

/** `at`: the moment of the report, so that the same report twice is the same archive. */
export function zipOf(files: ReadonlyArray<{ name: string; bytes: Uint8Array }>, at: number): Promise<Uint8Array> {
  const parts: Zippable = Object.fromEntries(files.map(({ name, bytes }) => [name, [bytes, { mtime: at, level: name.endsWith('.pdf') ? 0 : 6 }]]))
  return new Promise((done, failed) => zip(parts, (err, made) => (err ? failed(err) : done(made))))
}
