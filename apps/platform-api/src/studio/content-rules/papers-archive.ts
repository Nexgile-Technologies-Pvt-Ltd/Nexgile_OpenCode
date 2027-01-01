/**
 * Everything for an assessor as one archive (GRD-3, docs/agents/papers-for-an-assessor.md#the-archive): a document to read, the lists as tables, what the
 * product itself shows, the files as they came, and the SHA-256 of each. It opens with what every computer has. The numbers are read in one short
 * transaction. The files go out one after the other while they are read, so that a gigabyte of them never stands in memory.
 */
import { createHash } from 'node:crypto'
import { type LawSetId, wordsOfPoint, wordsOfRule } from '@nexgile/agent-spec/content-rules'
import type { Db } from '@nexgile/db'
import { RULE_PAPERS_SETS, type RulePapersSet, type StudioControlState, type StudioRulePaper, type StudioRulePapers, type StudioRulesReport } from '@nexgile/platform-client'
import { csvFile, type CsvSeparator, csvTimeHead, csvTimes } from '@nexgile/shared/audit/csv'
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate'
import type { ObjectsService } from '../../modules/storage/objects-service.ts'
import { pdfOf } from '../../specs/doc-files/one-pdf.ts'
import { type Translate, translator } from '../../specs/doc-files/words.ts'
import type { ReleaseEnv } from '../releases/env.ts'
import { namesOf } from '../releases/store.ts'
import type { RulesActor } from './env.ts'
import { papersOf, type PointSaid, rulesNow, type SetSaid } from './papers.ts'
import { papersPdf } from './papers-pdf.ts'
import { namedIn } from './rule-sets.ts'
import { record } from './service.ts'
import { rulesReport } from './sets-report.ts'
import { reportPdf } from './sets-report-pdf.ts'
import { organizationAndPeople } from './store.ts'

const encoder = new TextEncoder()
const WORDS = 'studio.contentRules.papers'

/** What the lists and the document say, read at one moment. */
export interface Papers {
  set: RulePapersSet
  /** The set of the assessment, and the standard whose controls the assessor goes through. */
  points: SetSaid
  controls: SetSaid
  papers: StudioRulePapers
  states: ReadonlyMap<string, StudioControlState>
  /** By point, such as `irap:Papers.1`. */
  filesOf: ReadonlyMap<string, StudioRulePaper[]>
  /** The name of each file in the archive. */
  entryOf: ReadonlyMap<string, string>
  organization: string
  madeAt: string
  madeBy: string | null
  /** The version of the content rules that holds. Null: none is signed yet. */
  version: number | null
  nameOf(id: string | null | undefined): string | null
}

/** Letters of every language stay. What a file system does not take goes, and so does what could lead out of the folder. */
export function safeName(name: string): string {
  const plain = name.normalize('NFC').replace(/[\p{Cc}\p{Cf}<>:"/\\|?*]+/gu, '_').replace(/\s+/g, ' ').trim()
  const dot = plain.lastIndexOf('.')
  const [base, end] = dot > 0 && plain.length - dot <= 12 ? [plain.slice(0, dot), plain.slice(dot)] : [plain, '']
  return `${[...base].slice(0, 100).join('').replace(/[. ]+$/, '') || '_'}${end.replace(/[. ]+$/, '')}`
}
/** In the order in which they came, so a file keeps its number as long as no older one is deleted. */
export const entriesOf = (files: readonly StudioRulePaper[]): Map<string, string> => new Map(files.toReversed().map(({ id, name }, at) => [id, `files/${String(at + 1).padStart(4, '0')} ${safeName(name)}`]))

export async function readPapers(env: ReleaseEnv, tx: Parameters<typeof papersOf>[1], actor: RulesActor, set: RulePapersSet): Promise<Papers> {
  const papers = await papersOf(env, tx, actor, set)
  const now = await rulesNow(env, tx, actor)
  const names = await namesOf(tx, [...new Set([...namedIn([now.rules]), actor.userId])])
  const { organization } = await organizationAndPeople(tx, [])
  const nameOf = (id: string | null | undefined): string | null => (typeof id === 'string' ? (names.get(id) ?? null) : null)
  return {
    set, papers, points: now.said(set), controls: now.said(RULE_PAPERS_SETS[set]), states: new Map(papers.states.map((one) => [one.point, one])),
    filesOf: new Map([...Map.groupBy(papers.files.flatMap((file) => file.points.map((point) => ({ point, file }))), ({ point }) => point)].map(([point, all]) => [point, all.map(({ file }) => file)])),
    entryOf: entriesOf(papers.files), organization, madeAt: new Date(env.now()).toISOString(), madeBy: nameOf(actor.userId), version: now.row?.number ?? null, nameOf,
  }
}

// ── the lists ────────────────────────────────────────────────────────────────

export const stateWord = (t: Translate, { state }: PointSaid): string => t(state === null ? `${WORDS}.point.none` : `${WORDS}.point.${state}`)
export const rulesWords = (t: Translate, id: LawSetId, { law }: SetSaid, { point }: PointSaid): string =>
  point.rules.map((rule) => t(wordsOfRule(id, law.rules.find((one) => one.id === rule)!, 'title'))).join('; ')
export const filesOfPoint = ({ filesOf, entryOf }: Papers, id: LawSetId, point: string): string[] => (filesOf.get(`${id}:${point}`) ?? []).map((file) => entryOf.get(file.id)!)

/** What stands between the cells, and by whose clock the times are. Without the two, the tables are for a program. */
interface ForWhom {
  separator?: CsvSeparator
  timeZone?: string
}
const head = (t: Translate, column: string, timeZone?: string): string => csvTimeHead(t(`${WORDS}.csv.${column}`), ['answeredAt', 'at', 'addedAt'].includes(column) ? timeZone : undefined)

export function pointsCsv(papers: Papers, t: Translate, { separator, timeZone }: ForWhom = {}): string {
  const { points, set, nameOf } = papers
  const time = csvTimes(timeZone)
  return csvFile([
    ['point', 'words', 'state', 'rules', 'answer', 'answeredBy', 'answeredAt', 'files'].map((column) => head(t, column, timeZone)),
    ...points.points.map((said) => [
      said.point.id, t(wordsOfPoint(set, said.point.id)), stateWord(t, said), rulesWords(t, set, points, said), said.answer?.words ?? '', nameOf(said.answer?.by) ?? '', said.answer?.on ?? time(said.answer?.at),
      filesOfPoint(papers, set, said.point.id).join('; '),
    ]),
  ], separator)
}

/** Every control, also those that nobody has looked at, and those that an older edition had and somebody wrote about. */
export function controlsCsv(papers: Papers, t: Translate, { separator, timeZone }: ForWhom = {}): string {
  const { controls, states } = papers
  const time = csvTimes(timeZone)
  const id = controls.law.id
  const known = new Set(controls.points.map(({ point }) => point.id))
  const said = (point: string): string[] => {
    const one = states.get(point)
    return [
      t(`${WORDS}.state.${one?.state ?? 'not_assessed'}`), one?.evidence ? t(`${WORDS}.evidence.${one.evidence}`) : '', one?.reason ?? '', one?.edition ?? '', one?.changedBy?.name ?? '', time(one?.changedAt),
      filesOfPoint(papers, id, point).join('; '),
    ]
  }
  return csvFile([
    ['control', 'words', 'product', 'rules', 'state', 'evidence', 'reason', 'edition', 'by', 'at', 'files'].map((column) => head(t, column, timeZone)),
    ...controls.points.map((one) => [one.point.id, t(wordsOfPoint(id, one.point.id)), stateWord(t, one), rulesWords(t, id, controls, one), ...said(one.point.id)]),
    ...[...states.keys()].filter((point) => !known.has(point)).map((point) => [point, t(`${WORDS}.goneControl`), '', '', ...said(point)]),
  ], separator)
}

export function filesCsv({ papers: { files }, entryOf }: Papers, t: Translate, { separator, timeZone }: ForWhom = {}): string {
  const time = csvTimes(timeZone)
  return csvFile([
    ['file', 'name', 'bytes', 'sha256', 'addedBy', 'addedAt', 'points'].map((column) => head(t, column, timeZone)),
    ...files.toReversed().map(({ id, name, bytes, digest, addedBy, addedAt, points }) => [entryOf.get(id), name, String(bytes), digest, addedBy?.name ?? '', time(addedAt), points.map((one) => one.slice(one.indexOf(':') + 1)).join('; ')]),
  ], separator)
}

function readme({ organization, madeAt, madeBy, version, papers: { files } }: Papers, reports: readonly StudioRulesReport[], t: Translate, timeZone?: string): string {
  const w = (key: string, values: Record<string, unknown> = {}) => t(`${WORDS}.readme.${key}`, values)
  return [
    w('title', { name: organization }), w('made', { time: timeZone === undefined ? madeAt : `${csvTimes(timeZone)(madeAt)} (${timeZone})`, name: madeBy ?? '' }), '', w('none'), '', w('overview'), w('points'), w('controls'), w('fileList'), w('files', { count: files.length, number: files.length }),
    ...reports.map(({ set }) => w('report', { file: `product/${set.id}.pdf`, set: set.title })), ...(reports.length === 0 ? [w('noReport')] : []), version === null ? w('noVersion') : w('version', { number: version }), '',
    w('check'), '', '    sha256sum -c SHA256SUMS', '', w('checkWindows'), '', '    Get-ChildItem -Recurse -File | Get-FileHash -Algorithm SHA256 | Format-List Hash, Path', '',
  ].join('\r\n')
}

// ── the archive ──────────────────────────────────────────────────────────────

type Part = { name: string } & ({ bytes: Uint8Array } | { read(): Promise<ReadableStream<Uint8Array>>; digest: string })

/** One part after the other, and the list of digests last. A stored file whose bytes are not those that came ends it: an archive that is whole is right. */
export async function* zipped(parts: readonly Part[], at: number): AsyncGenerator<Uint8Array> {
  let out: Uint8Array[] = []
  let failed: Error | null = null
  const zip = new Zip((err, chunk) => { if (err) failed = err; else out.push(chunk) })
  const sums: string[] = []
  const flush = function* () {
    if (failed) throw failed
    const ready = out
    out = []
    yield* ready
  }
  const add = (entry: ZipDeflate | ZipPassThrough) => { entry.mtime = at; zip.add(entry) }
  for (const part of parts) {
    const entry = 'bytes' in part && !part.name.endsWith('.pdf') ? new ZipDeflate(part.name, { level: 6 }) : new ZipPassThrough(part.name)
    add(entry)
    const hash = createHash('sha256')
    if ('bytes' in part) {
      hash.update(part.bytes)
      entry.push(part.bytes, true)
      yield* flush()
    } else {
      for await (const chunk of await part.read()) {
        hash.update(chunk)
        entry.push(chunk)
        yield* flush()
      }
      entry.push(new Uint8Array(), true)
    }
    const digest = hash.digest('hex')
    if ('digest' in part && part.digest !== digest) throw new Error(`the stored bytes of ${part.name} are not those that came`)
    sums.push(`${digest}  ${part.name}\n`)
  }
  const last = new ZipDeflate('SHA256SUMS', { level: 6 })
  add(last)
  last.push(encoder.encode(sums.join('')), true)
  zip.end()
  yield* flush()
}

/** The next part is read when somebody takes it, and nothing more when they went away. */
function streamOf(parts: AsyncGenerator<Uint8Array>): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    async pull(to) {
      const { done, value } = await parts.next()
      if (done) to.close()
      else to.enqueue(value)
    },
    cancel: async () => void (await parts.return(undefined)),
  })
}

export interface PapersArchive {
  name: string
  body: ReadableStream<Uint8Array>
}
export async function papersArchive(env: ReleaseEnv & { db: Db; objects: ObjectsService }, orgId: string, actor: RulesActor, set: RulePapersSet, { timeZone, separator }: ForWhom): Promise<PapersArchive> {
  const t = translator()
  const { papers, reports } = await env.db.withOrg(orgId, async (tx) => {
    const papers = await readPapers(env, tx, actor, set)
    const reports: StudioRulesReport[] = []
    // the report of a set is about what holds in a signed version
    for (const { law, isOn } of [papers.points, papers.controls]) if (isOn) reports.push(await rulesReport(env, tx, actor, { set: law.id, number: null }, t))
    await record(env, tx, actor, 'studio.rules.papers_saved', { set, file: null, files: papers.papers.files.length, states: papers.papers.states.length })
    return { papers, reports }
  }, { userId: actor.userId, name: 'studio.rule_papers.archive' })

  const parts: Part[] = [
    { name: 'README.txt', bytes: encoder.encode(readme(papers, reports, t, timeZone)) },
    { name: 'overview.pdf', bytes: await pdfOf(papersPdf(papers, t, timeZone ?? 'UTC')) },
    { name: 'points.csv', bytes: encoder.encode(pointsCsv(papers, t, { separator, timeZone })) },
    { name: 'controls.csv', bytes: encoder.encode(controlsCsv(papers, t, { separator, timeZone })) },
    { name: 'files.csv', bytes: encoder.encode(filesCsv(papers, t, { separator, timeZone })) },
  ]
  for (const report of reports) {
    parts.push({ name: `product/${report.set.id}.pdf`, bytes: await pdfOf(reportPdf(report, t, timeZone ?? 'UTC')) }, { name: `product/${report.set.id}.json`, bytes: encoder.encode(`${JSON.stringify(report, null, 2)}\n`) })
  }
  for (const { id, digest } of papers.papers.files.toReversed()) parts.push({ name: papers.entryOf.get(id)!, digest, read: () => env.objects.read(orgId, id) })
  return { name: `${set}-papers-${papers.madeAt.slice(0, 10)}.zip`, body: streamOf(zipped(parts, Date.parse(papers.madeAt))) }
}

