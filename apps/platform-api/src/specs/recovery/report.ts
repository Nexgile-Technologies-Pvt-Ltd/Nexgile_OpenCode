/**
 * WHL-5: the report at the end of a long run (docs/specs/recovery-runs.md#the-report): what is written, what people wrote and the code do not
 * agree about, what nobody could say, what was left out and not checked, and what it took. Every number is counted when somebody reads it, from
 * the pages, the lines (report-lines.ts), the rules and the areas of the run, so whatever is decided anywhere stands in it at once.
 */
import { wholeProject, type Db, type OrgTx } from '@nexgile/db'
import {
  RECOVERY_REPORT_LIMITS,
  type RecoveryReport,
  type RecoveryReportEarly,
  type RecoveryReportLeftOut,
  type RecoveryReportLine,
  type RecoveryReportMissing,
  type RecoveryReportRefusal,
  type RecoveryReportSide,
} from '@nexgile/platform-client'
import { isWrittenAlready } from '@nexgile/spec-model/product-tree'
import { guessedWeight, type LineToWeigh, type LineWeight } from '@nexgile/spec-model/run-report-order'
import { isOnlyPlaces } from '@nexgile/spec-model/run-report-words'
import { codeOwnerKey } from '@nexgile/shared/codebase-index/code-owners'
import { ApiError } from '../../http/errors.ts'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { findLiveProject } from '../authz.ts'
import { projectOwners } from '../code-owners/service.ts'
import type { OpenPointRow } from '../open-points/store.ts'
import { flaggedByChecks, unlookedOfRun } from '../depth/check-left.ts'
import { fullDepthOf } from '../full-depth.ts'
import { peopleOf } from '../parity/reads.ts'
import { countVerdicts } from '../rule-verdicts/store.ts'
import { writtenPages } from './branch-pages.ts'
import { familyName } from './branches.ts'
import { keptFeatures } from './cut.ts'
import { ordersFor, type OrdersReader } from './orders.ts'
import { UNCHANGED } from './pages-before.ts'
import { isWaiting, linesOfRun, pointsOf, type LinesFor, type RunLine } from './report-lines.ts'
import { pagesOfReport, type ReportPage } from './report-pages.ts'
import { changesOf, pagesOfLine } from './report-change-view.ts'
import { minutesOf, peopleOfFiles, readReportLines, readRunReport, runBefore, type ReportLineRow, type RunReportRow } from './report-store.ts'
import { standing, stateOf, together } from './report-same.ts'
import { whatModelsDid } from './run-models.ts'
import { namedBefore } from './source-store.ts'
import { sourcesOfRun } from './source-view.ts'
import { readAreas, readRepositories, readRun, type AreaRow, type RunRow } from './store.ts'
import { hasOpenFeatures, readBeside, readFeatures } from './tree-store.ts'

const L = RECOVERY_REPORT_LIMITS
/** What tests for all criteria cost beside what writing them did: each is one short answer about a text that is there. */
const TESTS_SHARE = 0.4

export const reportRefused = (reason: RecoveryReportRefusal, message: string, details: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...details } })

/** Whether what the run found can be read and decided: from the first page on. */
export const hasLines = (run: Pick<RunRow, 'kind' | 'startedAt'>): boolean => run.kind === 'write' && run.startedAt !== null

/** Whether there is a report of this run: it wrote documents, and is over or waits. */
export const hasReport = (run: RunRow): boolean => run.kind === 'write' && run.startedAt !== null && run.state !== 'running'

/** A line with all that was said of it. */
export interface ReportLine extends RunLine {
  row: ReportLineRow | undefined
  weight: LineWeight
  /** What was decided of it, and where. */
  decided: (Omit<NonNullable<RecoveryReportLine['decision']>, 'by'> & { by: string | null }) | null
  asked: { id: string; at: Date } | null
  isNew: boolean
  /** The line of the list that asks the same (report-same.ts); null: it stands there itself. */
  main: ReportLine | null
  /** The other lines that ask the same as this one of the list. */
  others: ReportLine[]
  /** What is decided or asked of it was so of another line that asks the same. */
  isDerived: boolean
}

const isDifference = (line: Pick<RunLine, 'kind'>) => line.kind !== 'missing' && line.kind !== 'unclear'
export const groupOf = (line: Pick<RunLine, 'kind'>): RecoveryReportLine['group'] => (isDifference(line) ? 'differs' : 'nobody')
export { stateOf } from './report-same.ts'

const WHO: Readonly<Record<RecoveryReportSide['who'], string>> = { file: 'Document', ticket: 'Ticket', code: 'Code', page: 'Page', agent: 'The agent' }
/** What somebody says of a line, in one sentence: for the agent that weighs it, and for the note of an open point. */
export const sideText = (s: RecoveryReportSide): string => `${[s.name ? `${WHO[s.who]} ${s.name}` : isOnlyPlaces(s) ? 'Where to look' : WHO[s.who], s.headings.at(-1)].filter((x) => x).join(', ')}: ${s.says ?? 'says nothing about it'}`
export const toWeigh = (line: RunLine): LineToWeigh => ({ kind: line.kind, title: line.title, sides: [...line.sides.map(sideText), ...(line.now ? [`Written for now: ${line.now}`] : [])], about: line.page?.title ?? line.about })

/** The decision about a line: at its open point, in the report, where it was found, or in the report of an earlier run. */
function decisionOf(run: RunRow, line: RunLine, row: ReportLineRow | undefined, before: RunLine | undefined): ReportLine['decided'] {
  // a flag is decided at its sentence and nowhere else, whatever became of the same one in an earlier run
  if (line.does === 'flag') return line.settled
  const { point } = line
  const isHere = row?.choice != null
  const where = row?.decidedIn === run.id ? 'here' : 'before'
  if (point && !isWaiting(point.state)) {
    const by = { by: point.decidedBy, at: point.decidedAt ? new Date(point.decidedAt).toISOString() : null }
    if (point.state === 'dismissed') return { choice: 'nothing', text: null, why: point.reason, ...by, where: isHere ? where : 'point' }
    return { choice: isHere && row.choice !== 'nothing' ? row.choice : null, text: point.decision, why: point.reason, ...by, where: isHere ? where : 'point' }
  }
  // the open point that it became was opened again somewhere else: nobody decided it any more
  if (isHere && row.pointId === null) return { choice: row.choice, text: row.decision, why: row.why, by: row.decidedBy, at: row.decidedAt?.toISOString() ?? null, where }
  if (line.settled) return line.settled
  return before?.settled ? { ...before.settled, where: 'before' } : null
}

function askedOf({ asked, point }: RunLine, row: ReportLineRow | undefined): ReportLine['asked'] {
  if (asked) return asked
  if (!point?.ownerId || !isWaiting(point.state)) return null
  if (row?.pointId === point.id) return row.askedAt ? { id: point.ownerId, at: row.askedAt } : null
  // somebody else gave the question to a person
  return point.ownerId !== point.createdBy ? { id: point.ownerId, at: new Date(point.updatedAt) } : null
}

/** Two runs copy the same words of a document, one a little more of them than the other; `namedBefore` finds those of the runs before the last one. */
const wordsOf = (text: string) => ` ${text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `
function sameBefore(line: RunLine, before: readonly RunLine[]): RunLine | undefined {
  const exact = before.find((b) => b.same === line.same)
  const [side] = line.sides
  if (exact || line.kind !== 'only_on_paper' || !side?.says) return exact
  const words = wordsOf(side.says)
  return before.find((b) => {
    const [other] = b.sides
    if (b.kind !== line.kind || !other?.says || (side.file ? other.file?.id !== side.file.id : other.name !== side.name)) return false
    const there = wordsOf(other.says)
    return there.includes(words) || words.includes(there)
  })
}

export interface ReportLines {
  /** Those that wait first, the most costly first, then those that somebody was asked, then those that are decided, the last one first. Each with those behind it that ask the same (`standing` leaves these out). */
  lines: ReportLine[]
  closed: number
  before: RunRow | null
  pages: ReportPage[]
  areas: AreaRow[]
}

const RANK = { open: 0, asked: 1, decided: 2 } as const

/** The lines of a run's report as this person may see them; `only`: those about these pages, for somebody with a part of the project (report-part.ts). */
export async function reportLines(tx: OrgTx, run: RunRow, userId: string, { only }: Pick<LinesFor, 'only'> = {}): Promise<ReportLines> {
  const whole = <T>(read: () => Promise<T>) => (only ? wholeProject(tx, read) : read())
  const { pages, areas, rows, before, pagesBefore } = await whole(async () => {
    const beforeId = await runBefore(tx, run)
    const before = beforeId ? await readRun(tx, beforeId, { projectId: run.projectId }) : null
    return { pages: await pagesOfReport(tx, run), areas: await readAreas(tx, run.id), rows: await readReportLines(tx, run.projectId), before, pagesBefore: before ? await pagesOfReport(tx, before) : [] }
  })
  const { lines: found, closed, raisedEarlier } = await linesOfRun(tx, run, userId, pages, { areas, only })
  // what this run raised on the pages of that one was not known to it
  const old = before ? (await linesOfRun(tx, before, userId, pagesBefore, { only, without: raisedEarlier })).lines : []
  const paper = before ? await whole(() => namedBefore(tx, run, found.flatMap((l) => (l.id.startsWith('promise:') ? [l.id.slice('promise:'.length)] : [])))) : new Map<string, string[]>()
  const all = found.map((line) => {
    const last = before ? sameBefore(line, old) : undefined
    const names = paper.get(line.id.slice('promise:'.length)) ?? []
    const known = names.flatMap((same) => rows.get(same) ?? [])
    return { line, last, isNew: before !== null && !last && names.length === 0, row: rows.get(line.same) ?? (last ? rows.get(last.same) : undefined) ?? known.find((r) => r.choice !== null) ?? known[0] }
  })
  // the open point that another line became is that line: a page that was taken over with a decision rests on it, and nobody has to say it again
  const became = new Set(all.flatMap(({ line, row }) => (row?.pointId && row.pointId !== line.point?.id ? [row.pointId] : [])))
  const seen = all.filter(({ line }) => !(line.id.startsWith('point:') && line.point && became.has(line.point.id)))
  const points = new Map((await whole(() => pointsOf(tx, run.projectId, seen.flatMap((s) => s.row?.pointId ?? [])))).map((p) => [p.id, p]))
  const each = seen.map(({ line, last, isNew, row }) => {
    const own = { ...line, same: row?.same ?? line.same, point: (row?.pointId ? points.get(row.pointId) : undefined) ?? line.point }
    const guess = guessedWeight(toWeigh(line))
    const decided = decisionOf(run, own, row, last)
    return {
      ...own,
      row,
      weight: { score: row?.score ?? guess.score, costs: row?.weighedBy ? row.costs : guess.costs, reason: row?.reason ?? null },
      decided,
      asked: decided ? null : askedOf(own, row),
      isNew,
    }
  })
  const at = (l: ReportLine) => (l.decided ? (l.decided.at ?? '') : '')
  const list = standing(together(each)).sort((a, b) => RANK[stateOf(a)] - RANK[stateOf(b)] || (a.decided && b.decided ? at(b).localeCompare(at(a)) : 0) || b.weight.score - a.weight.score)
  return { lines: list.flatMap((l) => [l, ...l.others]), closed, before, pages, areas }
}

/** What a person saw of a line: another one once somebody decided it, asked about it, or changed its open point. */
export const seenOf = (line: ReportLine): string =>
  new Bun.CryptoHasher('sha256').update(JSON.stringify([line.title, stateOf(line), line.decided?.at, line.decided?.text, line.asked?.id, line.asked?.at, line.point ? new Date(line.point.updatedAt).getTime() : null])).digest('hex').slice(0, 24)

type Names = Awaited<ReturnType<typeof peopleOf>>
export const namesOf = (lines: readonly ReportLine[]) => lines.flatMap((l) => [l.decided?.by, l.asked?.id])

export function lineJson(line: ReportLine, names: Names, more: { mayKnow?: string; pages?: RecoveryReportLine['pages']; change?: RecoveryReportLine['change'] } = {}): RecoveryReportLine {
  const { decided, asked, row, weight, page } = line
  return {
    id: line.id,
    seen: seenOf(line),
    version: row?.version ?? 0,
    group: groupOf(line),
    kind: line.kind,
    title: line.title,
    sides: line.sides,
    now: line.now,
    page,
    about: line.about,
    options: line.options,
    costs: weight.costs,
    reason: weight.reason,
    weighedBy: row?.weighedBy ?? null,
    isMoved: row?.isMoved ?? false,
    isNew: line.isNew,
    sameAs: line.main?.id ?? null,
    state: stateOf(line),
    asked: asked ? { person: names(asked.id) ?? { id: asked.id, name: null }, at: asked.at.toISOString() } : null,
    decision: decided ? { ...decided, by: names(decided.by) } : null,
    point: line.point?.number ?? null,
    does: line.does,
    threadId: line.threadId ?? null,
    mayKnow: more.mayKnow ? names(more.mayKnow) : null,
    pages: more.pages ?? [],
    change: more.change ?? null,
  }
}

/** One of them, for whoever is told that it is another one by now. */
export const oneLineJson = async (tx: OrgTx, line: ReportLine): Promise<RecoveryReportLine> => lineJson(line, await peopleOf(tx, namesOf([line])))

/** Who may know the answer to a line: whoever keeps or brought the file that it is from, or whoever owns the code it was found in. */
async function whoKnows(db: Db, tx: OrgTx, run: RunRow, lines: readonly ReportLine[], areas: readonly AreaRow[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const open = lines.filter((l) => (l.does === 'decide' || l.does === 'waiting') && !l.decided)
  if (open.length === 0) return out
  const byFile = await peopleOfFiles(tx, open.flatMap((l) => (l.id.startsWith('promise:') ? l.files : [])))
  const wanted = new Set(open.flatMap((l) => l.areaId ?? []))
  const owned = areas.filter((a) => wanted.has(a.id) && a.paths.some((p) => p.owners?.length))
  const project = await findLiveProject(tx, run.projectId)
  const matches = owned.length > 0 && project ? (await projectOwners(db, tx, project)).matches : null
  const byArea = new Map(
    owned.flatMap((a) => {
      const files = new Map<string, number>()
      for (const o of a.paths.flatMap((p) => p.owners ?? [])) files.set(codeOwnerKey(o.name), (files.get(codeOwnerKey(o.name)) ?? 0) + o.files)
      const first = [...files].sort((x, y) => y[1] - x[1]).flatMap(([name]) => matches?.get(name)?.people ?? [])[0]
      return first ? [[a.id, first.id] as const] : []
    }),
  )
  for (const l of open) {
    const person = l.files.flatMap((f) => byFile.get(f) ?? [])[0] ?? (l.areaId ? byArea.get(l.areaId) : undefined)
    if (person) out.set(l.id, person)
  }
  return out
}

/** Why a run ended before everything was written; null: it did all that it was to do. */
async function earlyOf(tx: OrgTx, run: RunRow, row: RunReportRow | null, areas: readonly AreaRow[]): Promise<RecoveryReportEarly | null> {
  if (run.state === 'running') return null
  if (run.state === 'paused') return run.pause
  if (run.state === 'stopped') return row?.early ?? 'person'
  if (run.state === 'failed') return 'failures'
  if (run.treeVersion > 0 && (await hasOpenFeatures(tx, run.id))) return 'part'
  return areas.some((a) => a.state === 'failed') ? 'areas_failed' : null
}

const names = (all: readonly string[]) => all.slice(0, L.named)

/**
 * What parts are called that did not get through. A family of features that has pages already is called by those that have none: when the code of one
 * feature goes while the run writes, nobody should read that the others are missing (WLK).
 */
async function namesOfLeft(tx: OrgTx, run: RunRow, parts: readonly AreaRow[]): Promise<string[]> {
  const ids = parts.flatMap((a) => (a.branch && a.branch.features.length > 1 ? a.branch.features : []))
  if (ids.length === 0) return parts.map((a) => a.name)
  const written = new Set((await writtenPages(tx, run.id, { features: ids })).flatMap((p) => (p.kind === 'feature' ? [p.featureId] : [])))
  const byId = new Map(keptFeatures(await readFeatures(tx, run.id)).map((f) => [f.id, f]))
  return parts.map((a) => {
    const own = (a.branch?.features ?? []).flatMap((id) => byId.get(id) ?? [])
    const left = own.filter((f) => f.documentId === null && !written.has(f.id))
    return left.length > 0 && left.length < own.length ? familyName(left) : a.name
  })
}

async function missingOf(tx: OrgTx, run: RunRow, userId: string, { areas, pages }: Pick<ReportLines, 'areas' | 'pages'>): Promise<RecoveryReport['missing']> {
  const out: RecoveryReport['missing'] = []
  const add = (what: RecoveryReportMissing, all: readonly string[], count = all.length) => count > 0 && out.push({ what, count, names: names(all) })
  const inState = (...states: AreaRow['state'][]) => namesOfLeft(tx, run, areas.filter((a) => states.includes(a.state)))
  add('areas_waiting', await inState('waiting', 'running'))
  add('areas_failed', await inState('failed'))
  add('repositories', (await readRepositories(tx, run.id)).filter((r) => r.error !== null || r.truncated).map((r) => r.fullName))
  if (run.withSources) {
    const { files } = await sourcesOfRun(tx, run, userId)
    // one that does not hold any more was left aside on purpose
    add('files', files.filter((f) => f.state === 'not_read' && f.why !== null && !['withdrawn', 'replaced', 'ended', 'not_yet'].includes(f.why)).map((f) => f.name))
  }
  const rules = (await countVerdicts(tx, [run.id])).get(run.id)
  add('rules', [], rules ? rules.open + rules.skipped : 0)
  add('cases', await unlookedOfRun(tx, run.id))
  add('flags', await flaggedByChecks(tx, run.projectId, run.id))
  add('sections', pages.filter((p) => p.counts.unwritten > 0).map((p) => p.title))
  return out
}

/** The folders that say something: files at the top of a repository stand in "/", which is no name (WLK-2). */
export const foldersToName = (folders: readonly string[]): string[] => folders.filter((folder) => folder !== '/')

async function leftOutOf(tx: OrgTx, run: RunRow, areas: readonly AreaRow[]): Promise<RecoveryReportLeftOut[]> {
  const out: RecoveryReportLeftOut[] = []
  // the same reason is said once
  const add = (why: RecoveryReportLeftOut['why'], said: string | null, files: number, paths: readonly string[]): void => {
    const text = said || null
    const there = out.find((o) => o.why === why && o.text === text)
    if (there) Object.assign(there, { files: there.files + files, names: names([...there.names, ...paths]) })
    else out.push({ why, text, files, names: names(paths) })
  }
  for (const r of await readRepositories(tx, run.id)) for (const l of r.leftOut) add(l.reason, null, l.files, foldersToName(l.folders))
  if (run.treeVersion > 0) {
    for (const l of (await readBeside(tx, run.id)).leftOut) add(l.why, l.text, l.files, l.places.map((p) => p.path))
    for (const f of await readFeatures(tx, run.id)) if (f.state === 'left_out' && f.leftWith === null) out.push({ why: !isWrittenAlready(f) ? 'person' : f.reason === null ? 'known' : 'covered', text: f.reason, files: f.files, names: [f.name] })
  }
  // the areas of a run with a tree are cut from its features; a page of the design is in no tree
  for (const a of areas) if (a.state === 'left_out' && (run.treeVersion === 0 || a.page)) out.push(a.lastError === UNCHANGED ? { why: 'covered', text: a.name, files: 0, names: [a.name] } : { why: 'person', text: a.reason, files: a.files, names: [a.name] })
  return out.slice(0, 100)
}

/** WLK-2: what the run noticed and nobody has to decide: texts that speak to agents, and files about another product. */
async function oddOf(tx: OrgTx, run: RunRow, viewer: OrdersReader): Promise<Pick<RecoveryReport, 'odd'>> {
  const orders = await ordersFor(tx, run, viewer)
  const others = run.treeVersion === 0 ? [] : (await readBeside(tx, run.id)).read.filter((r) => r.otherProduct && r.id !== null)
  const open = others.length > 0 ? await readableKnowledgeFiles(tx, viewer.userId, others.map((r) => r.id!), { countingIn: run.projectId, whenUnchecked: 'leave_out' }) : null
  const products = others.flatMap((r) => (open?.has(r.id!) ? [{ fileId: r.id!, file: open.get(r.id!)!.name, ...r.otherProduct! }] : []))
  return orders.length + products.length > 0 ? { odd: { orders, products } } : {}
}

export interface ReportViewer extends OrdersReader {
  mayEdit: boolean
  /** Open points are switched on: without them nobody can be asked. */
  mayAsk: boolean
}

/** How many of each group wait, were asked and are decided. */
export function countLines(lines: readonly ReportLine[]): RecoveryReport['counts'] {
  const count = (group: RecoveryReportLine['group']) => {
    const own = standing(lines).filter((l) => groupOf(l) === group).map(stateOf)
    const of = (state: RecoveryReportLine['state']) => own.filter((s) => s === state).length
    return { open: of('open'), asked: of('asked'), decided: of('decided') }
  }
  return { differs: count('differs'), nobody: count('nobody') }
}

/** What is in the pages; one that was deleted since is in no number but its own. */
export function writtenOf(pages: readonly ReportPage[]): Omit<RecoveryReport['written'], 'parts'> {
  const there = pages.filter((p) => !p.isGone)
  const sum = (of: keyof ReportPage['counts']) => there.reduce((n, p) => n + p.counts[of], 0)
  return {
    features: there.filter((p) => p.kind === 'feature').length,
    designs: there.filter((p) => p.kind === 'system_design').length,
    products: there.filter((p) => p.kind === 'product').length,
    requirements: sum('requirements'),
    criteria: sum('criteria'),
    edges: sum('edges'),
    taken: there.filter((p) => p.documentId !== null).length,
    waiting: there.filter((p) => p.documentId === null).length,
    gone: pages.length - there.length,
  }
}

export async function productOf(tx: OrgTx, run: Pick<RunRow, 'projectId'>): Promise<string> {
  const [project] = await tx.named('specs.recovery.report_project')<{ name: string }>`select name from spec_projects where org_id = ${tx.orgId} and id = ${run.projectId}`
  return project?.name ?? ''
}

export async function reportJson(db: Db, tx: OrgTx, run: RunRow, viewer: ReportViewer, at: Date): Promise<RecoveryReport> {
  if (!hasLines(run)) throw reportRefused('report_not_ready', 'There is a report once the run has written something.', { state: run.state })
  const all = await reportLines(tx, run, viewer.userId)
  const { lines, closed, before, pages, areas } = all
  const row = await readRunReport(tx, run.id)
  const early = await earlyOf(tx, run, row, areas)
  const map = await tx.named('specs.recovery.report_parts')<{ parts: number | null }>`select case when map ->> 'state' = 'drawn' then coalesce((map -> 'drawn' ->> 'parts')::int, jsonb_array_length(map -> 'parts')) end as parts from recovery_runs where org_id = ${tx.orgId} and id = ${run.id}`
  const written = writtenOf(pages)
  const shown = lines.slice(0, L.lines)
  const knows = await whoKnows(db, tx, run, shown, areas)
  const people = await peopleOf(tx, [...namesOf(shown), ...knows.values()])
  const changes = await changesOf(tx, shown)
  const { criteria } = written
  const spent = run.spentUsd
  const models = fullDepthOf(tx.orgId) ? await whatModelsDid(tx, run.id) : []
  return {
    runId: run.id,
    projectId: run.projectId,
    product: await productOf(tx, run),
    isPart: false,
    ...(run.isNew && { newProduct: true as const }),
    state: run.state as RecoveryReport['state'],
    early,
    endedAt: run.endedAt?.toISOString() ?? null,
    minutes: await minutesOf(tx, run.id, run.endedAt ?? at),
    costUsd: spent > 0 ? spent + (row?.order?.costUsd ?? 0) : null,
    written: { ...written, parts: map[0]?.parts ?? null },
    ...(models.length > 0 ? { models } : {}),
    checked: (await countVerdicts(tx, [run.id])).get(run.id) ?? null,
    // of a run that works everything may still come
    missing: run.state === 'running' ? [] : await missingOf(tx, run, viewer.userId, all),
    leftOut: await leftOutOf(tx, run, areas),
    ...(await oddOf(tx, run, viewer)),
    counts: countLines(lines),
    lines: shown.map((l) => lineJson(l, people, { mayKnow: knows.get(l.id), pages: pagesOfLine(l, pages), change: changes.get(l.id) })),
    more: standing(lines.slice(shown.length)).length,
    closed,
    before: before ? { runId: before.id, endedAt: (before.endedAt ?? before.createdAt).toISOString(), fresh: standing(lines).filter((l) => l.isNew).length } : null,
    order: { state: row?.order?.state ?? (lines.length > 0 && lines.every((l) => l.row?.weighedBy) ? 'weighed' : 'guessed'), error: row?.order?.error ?? null },
    testsUsd: criteria > 0 && spent > 0 ? Math.round(spent * TESTS_SHARE * 100) / 100 : null,
    allowed: !viewer.mayEdit ? [] : viewer.mayAsk ? ['decide', 'ask', 'order'] : ['decide', 'order'],
  }
}

/** What the message at the end of a run says of its report. */
export interface ReportSummary {
  pages: number
  requirements: number
  criteria: number
  minutes: number | null
  costUsd: number | null
  /** Lines that nobody decided yet. */
  differs: number
  nobody: number
  newProduct?: true
}

export async function reportSummary(tx: OrgTx, run: RunRow, userId: string, at: Date): Promise<ReportSummary> {
  const { lines, pages } = await reportLines(tx, run, userId)
  const there = pages.filter((p) => !p.isGone)
  const waiting = standing(lines).filter((l) => stateOf(l) !== 'decided')
  return {
    pages: there.length,
    requirements: there.reduce((n, p) => n + p.counts.requirements, 0),
    criteria: there.reduce((n, p) => n + p.counts.criteria, 0),
    minutes: await minutesOf(tx, run.id, run.endedAt ?? at),
    costUsd: run.spentUsd > 0 ? Math.round(run.spentUsd * 100) / 100 : null,
    differs: waiting.filter((l) => groupOf(l) === 'differs').length,
    nobody: waiting.filter((l) => groupOf(l) === 'nobody').length,
    ...(run.isNew && { newProduct: true as const }),
  }
}
