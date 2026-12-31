/**
 * RPO-7.1: a long recovery run and the plan of its areas (docs/specs/recovery-runs.md).
 *
 * - A project has one run that has not ended: `planning`, `planned`, `running` or `paused` (the unique index
 *   `recovery_runs_active_key`; a second one is refused with 409 `recovery_active`).
 * - Every change holds the run's row, so two people, and a person and the work itself, change one after the other. An
 *   area has a version: who changes one that somebody else changed since is refused (409 `version_conflict`).
 * - The plan can be changed until an area starts: the ones that wait, that failed and that are left out. An area that
 *   works or is done stays as it is, whatever the state of the run.
 * - Its files stay whole: an area is divided only between its places, and two become one only as a whole, so that every
 *   file stays in exactly one area.
 * - What a run may cost is set by an admin of the project; nothing starts without it.
 * - Who starts a run, or has it go on, is who the agent works as from then on (work.ts): each of these, and a stop, has
 *   the work looked at at once.
 * - DGN-2: a page of the system's design is a row beside the areas, made by the work itself (page-rows.ts): a person can leave it out, or have it written
 *   again, and nothing else. The counts of areas and files leave the pages out.
 * - Audit entries and activity hold ids, codes and counts, never a path, a name or a reason. The word for the models is one of three.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import {
  RECOVERY_ENDED,
  RECOVERY_LIMITS,
  type CreateRecoveryRunBody,
  type MergeRecoveryAreasBody,
  type ModelWord,
  type RecoveryAction,
  type RecoveryArea,
  type RecoveryAreaPage,
  type RecoveryAreaState,
  type RecoveryChange,
  type RecoveryDocuments,
  type RecoveryEstimate,
  type RecoveryPath,
  type RecoveryRefusal,
  type RecoveryRun,
  type RecoveryRunMap,
  type RecoveryRunSummary,
  type RecoveryShownMerge,
  type RecoveryTimeLeft,
  type RecoveryWorkModel,
  type RuleVerdictCounts,
  type SetRecoveryModelBody,
  type SplitRecoveryAreaBody,
  type UpdateRecoveryAreaBody,
} from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import { projectRepositories } from '../design-docs/coverage.ts'
import { fullDepthOf } from '../full-depth.ts'
import { peopleOf } from '../parity/reads.ts'
import { runRoom } from '../project-room.ts'
import { limitReached, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { collectExisting } from '../rule-verdicts/collect.ts'
import { countVerdicts, openRulesOf, openVerdicts, verdictCosts } from '../rule-verdicts/store.ts'
import { RULE_VERDICTS_FLAG } from '../rule-verdicts/work.ts'
import { branchesJson, dropLostLinks, dropUnfinished } from './branch-pages.ts'
import { leastBudget } from './branch-work.ts'
import { isBranchSpent, type BranchesAtOnce } from './course.ts'
import { estimateOf, RULES_MEASURED_FROM, timeLeftOf, withChecks, withPages } from './estimate.ts'
import { leftOutOfBody } from './left-out.ts'
import { ENDED_TOLD_MS, tellEnded, tellPaused, type RecoveryNoticeEnv } from './notices.ts'
import { designIdsOf, isOfSystem } from './page-docs.ts'
import { areaName } from './plan.ts'
import { writeRunReport } from './report-store.ts'
import { checkMinutes, costsOfWords, costsWithoutWords, pageCosts, ruleRange, treeRunEstimate, type WordCosts } from './run-estimate.ts'
import { modelsOfAreas, runModelJson } from './run-models.ts'
import { moveSources } from './source-store.ts'
import { areaWords, wordsTogether } from './source-words.ts'
import { countNewPages, hasOpenFeatures } from './tree-store.ts'
import { readReadingHeads, waitsUntil, type ReadingRow } from './reading-store.ts'
import { answersInLine, countCreated, enqueueWork, featureNames, moveDocuments, readAnswerChats, readAreaChats, readAreaWork, readDocuments, readJobs, readMerges, restsUntil, sumDocuments, withoutMachine, type DocumentRow } from './work-store.ts'
import { countAreas, countDesignsToCome, deleteArea, insertAreas, insertRun, isReading, readActiveRun, readArea, readAreas, readCosts, readOrder, readPageCosts, readRepositories, readRun, readRunMapHead, sumAreas, writeArea, writeOrder, writeRun, type AreaRow, type RunMapHead, type RunRow } from './store.ts'

export const RECOVERY_FLAG = 'specs.recovery_runs'
export const RECOVERY_PLAN_JOB = 'specs.recovery.plan'
export const RECOVERY_COMPARE_JOB = 'specs.recovery.compare'
/** WHL-5: the lines of the report of a run that ended get their order (report-weigh.ts). */
export const RECOVERY_REPORT_JOB = 'specs.recovery.report'
/** A first list of a large repository's files takes some minutes, and the plan waits for it (jobs.ts). */
export const RECOVERY_PLAN_ATTEMPTS = 60
export const RECOVERY_COMPARE_ATTEMPTS = 20
export const RECOVERY_REPORT_ATTEMPTS = 20

const refused = (reason: RecoveryRefusal, message: string, details: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...details } })
const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

const iso = (at: Date | null) => at?.toISOString() ?? null

// ---- answers ----

/** What the person who reads may do on the project. */
export interface RecoveryViewer {
  enabled: boolean
  /** `specs.full_depth` is on for the person: a new run begins with one tree of the product (WHL-1); else its areas are cut by folder. */
  treeOn: boolean
  /** OLD-3: rules are checked against the code. */
  mayCheck: boolean
  mayPlan: boolean
  maySetBudget: boolean
  /** DGN-1, `specs.full_depth`: a run draws the map of the system. */
  hasMap?: boolean
  /** TIM-3, `specs.full_depth` and `specs.model_words`: a run has a word for its models. */
  hasWords?: boolean
}

const ACTIONS: Record<RecoveryAction, readonly RunRow['state'][]> = {
  plan: ['planned', 'running', 'paused'],
  start: ['planned'],
  pause: ['reading', 'running'],
  continue: ['paused'],
  stop: ['planning', 'reading', 'planned', 'running', 'paused'],
  budget: ['planning', 'reading', 'planned', 'running', 'paused'],
  model: ['planning', 'planned', 'paused'],
}

const personJson = (p: { id: string; name: string | null } | null) => (p ? { id: p.id, name: p.name } : null)

type Counts = Awaited<ReturnType<typeof countAreas>>

/** The pages of the design that have no row yet: those of the map (DGN-2), and the designs of the features (`designs`: countDesignsToCome). */
const pagesToCome = (run: RunRow, designs: number): number => (run.endedAt ? 0 : (run.hasPages ? 0 : run.pagesToWrite) + designs)

/** DGN-2: the pages of the design by state; those that have no row yet wait. Undefined: it writes none. */
function pagesOfRun(run: RunRow, counts: Counts, designs: number): RecoveryRunSummary['pages'] {
  const of = (state: RecoveryAreaState) => counts.find((c) => c.runId === run.id && c.state === state)?.pages ?? 0
  const pages = { waiting: of('waiting') + pagesToCome(run, designs), running: of('running'), done: of('done'), failed: of('failed'), left_out: of('left_out') }
  return Object.values(pages).some((n) => n > 0) ? pages : undefined
}

function summaryOf(run: RunRow, counts: Counts, names: Awaited<ReturnType<typeof peopleOf>>, rules: RuleVerdictCounts | undefined, designs: number | null): RecoveryRunSummary {
  const of = (state: RecoveryAreaState) => counts.find((c) => c.runId === run.id && c.state === state) ?? { areas: 0, files: 0 }
  const pages = designs === null ? undefined : pagesOfRun(run, counts, designs)
  return {
    id: run.id,
    ...(run.kind === 'write' ? {} : { kind: run.kind }),
    ...(run.way === 'areas' ? {} : { way: run.way }),
    ...(run.isNew ? { isNew: true as const } : {}),
    ...(rules ? { rules } : {}),
    state: run.state,
    pause: run.pause,
    error: run.error,
    areas: { waiting: of('waiting').areas, running: of('running').areas, done: of('done').areas, failed: of('failed').areas, left_out: of('left_out').areas },
    ...(pages ? { pages } : {}),
    files: of('waiting').files + of('running').files + of('done').files + of('failed').files,
    filesDone: of('done').files,
    budgetUsd: run.budgetUsd,
    spentUsd: run.spentUsd,
    ...(run.treeVersion > 0 ? { treeVersion: run.treeVersion } : {}),
    createdBy: personJson(names(run.createdBy)),
    startedBy: personJson(names(run.startedBy)),
    createdAt: run.createdAt.toISOString(),
    startedAt: iso(run.startedAt),
    endedAt: iso(run.endedAt),
  }
}

export async function runList(tx: OrgTx, runs: readonly RunRow[]): Promise<RecoveryRunSummary[]> {
  const names = await peopleOf(tx, runs.flatMap((r) => [r.createdBy, r.startedBy]))
  const counts = await countAreas(tx, runs.map((r) => r.id))
  const rules = await countVerdicts(tx, runs.map((r) => r.id))
  const designs = fullDepthOf(tx.orgId) ? await designsToCome(tx, runs) : null
  return runs.map((r) => summaryOf(r, counts, names, rules.get(r.id), designs && (designs.get(r.id) ?? 0)))
}

/** DGN-3: of the runs that write pages and are not over (countDesignsToCome). */
const designsToCome = (tx: OrgTx, runs: readonly RunRow[]) => countDesignsToCome(tx, runs.flatMap((r) => (r.endedAt === null && r.kind === 'write' ? [r.id] : [])))

/** What the organisation's long runs may cost in a day (`limitUsd`), what of it is left today, and what one area may (work.ts). */
export interface DayLimit {
  limitUsd: number
  leftUsd: number
  areaUsd: number
}

const rangeOf = ({ lowUsd, highUsd }: RecoveryEstimate) => ({ lowUsd, highUsd })

/**
 * The time that the areas left will take. An area starts only with its whole limit left of the day, so a day holds a little less than its limit; a
 * branch of a tree takes what is left (`atOnce`: how many of them write at the same time).
 */
async function timeLeft(tx: OrgTx, run: RunRow, estimate: RecoveryEstimate, left: number, at: Date, day: DayLimit, o: { atOnce: number | undefined; checksMs: number }): Promise<RecoveryTimeLeft | null> {
  const { atOnce, checksMs } = o
  // areas are done and cost nothing: the model has no known price, so no limit of the day holds the run back
  const free = run.spentUsd === 0
  const money = { lowUsd: free ? 0 : Math.max(0, estimate.lowUsd - run.spentUsd), highUsd: free ? 0 : Math.max(0, estimate.highUsd - run.spentUsd) }
  const usual = Math.min(day.areaUsd, (money.lowUsd + money.highUsd) / 2 / Math.max(1, left))
  const usable = (usd: number) => (atOnce === undefined ? usd - day.areaUsd + usual : usd)
  const isDeep = fullDepthOf(tx.orgId)
  const areas = (await readAreaWork(tx, run.id, at)).filter((a) => isDeep || !a.isPage)
  return timeLeftOf({
    now: at.getTime(),
    areas,
    pagesToCome: isDeep ? pagesToCome(run, (await designsToCome(tx, [run])).get(run.id) ?? 0) : 0,
    ...(atOnce === undefined ? {} : { atOnce }),
    checksMs,
    money: { ...money, limitUsd: day.limitUsd, todayUsd: Math.max(0, usable(day.leftUsd)), dayUsd: Math.max(usual, usable(day.limitUsd)) },
  })
}

/** `day`: asked only for a run that works or is paused; `places`: how many may write, and how many answers check rules, at the same time, only of one with a tree. */
export async function runJson(tx: OrgTx, run: RunRow, viewer: RecoveryViewer, at: Date, day: () => Promise<DayLimit>, places?: { branches(): Promise<BranchesAtOnce>; checks(): Promise<number> }): Promise<RecoveryRun> {
  const [summary] = await runList(tx, [run])
  const { areas, pages, files, filesDone } = summary!
  const counts = await countAreas(tx, [run.id])
  const failedFiles = counts.find((c) => c.state === 'failed')?.files ?? 0
  const going = run.state === 'planned' || run.state === 'running' || run.state === 'paused'
  const left = areas.waiting + areas.running
  const pagesLeft = pages ? pages.waiting + pages.running : 0
  const checks = { open: summary!.rules?.open ?? 0, ended: await verdictCosts(tx, run.id), only: run.kind === 'check' }
  const estimateOfAreas = async () => estimateOf({ spentUsd: run.spentUsd, ended: await readCosts(tx, run.id), left: { areas: left, files: files - filesDone - failedFiles } })
  /** DGN-3: designs of features without a row. Of an area without a branch, what it costs is thought with them until one has ended. */
  const designs = pagesLeft > 0 ? ((await designsToCome(tx, [run])).get(run.id) ?? 0) : 0
  const pagesMore = (estimate: RecoveryEstimate) => pagesLeft - (estimate.basis === 'assumed' ? designs : 0)
  let rulesToCome = 0
  /** TIM-3: what the run costs with the models of each word. */
  const estimateByWord = async (costs: WordCosts): Promise<(word: ModelWord) => RecoveryEstimate> => {
    const design = pagesLeft > 0 ? await readPageCosts(tx, run.id) : []
    const written = run.treeVersion > 0 ? await treeRunEstimate(tx, run, checks.open, at, costs) : null
    rulesToCome = written?.rulesToCome ?? 0
    const ofAreas = written ? null : await estimateOfAreas()
    return (word) => {
      const estimate = written ? written.of(word) : withChecks(ofAreas!, run.spentUsd, { ...checks, each: ruleRange(costs, checks.ended.words, word) })
      const more = written ? pagesLeft : pagesMore(estimate)
      return more > 0 ? withPages(estimate, { left: more, ...pageCosts(costs, design, word) }) : estimate
    }
  }
  const estimateBefore = async (): Promise<RecoveryEstimate> => {
    if (run.treeVersion > 0) return (await estimateByWord(costsWithoutWords(run)))('strong')
    const estimate = withChecks(await estimateOfAreas(), run.spentUsd, checks)
    const more = pagesMore(estimate)
    return more > 0 ? withPages(estimate, { left: more, ended: (await readPageCosts(tx, run.id)).map((p) => p.usd) }) : estimate
  }
  const hasWord = viewer.hasWords === true && run.modelWord !== null
  const byWord = going && hasWord ? await estimateByWord(await costsOfWords(tx, run)) : null
  const estimate = !going ? null : byWord ? byWord(run.modelWord!) : await estimateBefore()
  const { uncreated, ...proposed } = await sumDocuments(tx, run.id, RECOVERY_ENDED.includes(run.state), run.state === 'running')
  const { questions, mark } = await sumAreas(tx, run.id)
  const waitsForTree = await waitsForApproval(tx, run)
  // before the tree is approved there is no area yet: a person hears how much of it fits while they can still leave something out
  const inTree = going && run.treeVersion > 0 ? await countNewPages(tx, run.id) : 0
  const atOnce = going && run.treeVersion > 0 ? await places?.branches() : undefined
  // rules wait only where somebody checks them; their time counts as they took until now
  const rules = going && run.treeVersion > 0 && viewer.mayCheck ? checks.open + rulesToCome : 0
  const checksMs = rules > 0 ? checkMinutes(rules, (await places?.checks()) ?? 1, checks.ended.rules >= RULES_MEASURED_FROM ? checks.ended.ms / 1000 / checks.ended.rules : undefined) * 60_000 : 0
  const map = viewer.hasMap && run.mapState !== null ? await readRunMapHead(tx, run.id) : null
  const nobodyWorks = run.state === 'running' && areas.running + (pages?.running ?? 0) === 0
  const jobs = nobodyWorks ? await readJobs(tx, run.id) : []
  const least = await leastToGoOn(tx, run, day)
  const readings = isReading(run) ? await readReadingHeads(tx, run.id) : null
  // the reading before there is a tree waits after a try that failed too
  const waits = readings && run.state === 'reading' && !readings.some((r) => r.state === 'running') ? waitsUntil(readings, run.failures) : null
  const stillWaits = waits !== null && waits.until > at.getTime()
  const rests = nobodyWorks && !jobs.some((j) => j.state === 'running') ? restsUntil(run.failures, jobs) : waits && !waits.noMachine ? waits.until : 0
  return {
    ...summary!,
    filesPerArea: run.filesPerArea,
    withCovered: run.withCovered,
    withTests: run.withTests,
    withUnused: run.withUnused,
    ...(run.withSources && fullDepthOf(tx.orgId) ? { withSources: true as const, ...(run.state === 'running' && (await readJobs(tx, run.id, { state: 'running', kind: 'sources' })).length > 0 ? { readsRest: true as const } : {}) } : {}),
    repositories: await readRepositories(tx, run.id),
    merges: run.state === 'done' ? await shownMerges(tx, run.id) : [],
    estimate,
    timeLeft: estimate && run.state !== 'planned' && (left + pagesLeft > 0 || checksMs > 0) ? await timeLeft(tx, run, estimate, left + pagesLeft, at, await day(), { atOnce: atOnce?.now, checksMs }) : null,
    noMachine: (nobodyWorks && withoutMachine(jobs) !== null) || (stillWaits && waits.noMachine),
    ...(rests > at.getTime() ? { restsUntil: new Date(rests).toISOString() } : {}),
    ...(least !== null ? { leastBudgetUsd: least } : {}),
    ...proposed,
    questions,
    ...(map ? { map: mapJson(map) } : {}),
    ...(viewer.hasWords ? { model: { ...(await runModelJson(tx, run, run.endedAt === null, at)), ...(byWord && ACTIONS.model.includes(run.state) ? { estimates: { recommended: rangeOf(byWord('recommended')), strong: rangeOf(byWord('strong')), quick: rangeOf(byWord('quick')) } } : {}) } } : {}),
    ...(readings ? { reading: readingJson(readings) } : {}),
    ...(atOnce ? { atOnce } : {}),
    areasMark: `${mark}.${proposed.created}${run.treeVersion > 0 ? `.${proposed.documents}` : ''}`,
    room: checks.only ? null : await runRoom(tx, run.projectId, { areas: (going ? left : 0) + inTree, uncreated }, at.getTime()),
    allowed: !viewer.enabled ? [] : (Object.keys(ACTIONS) as RecoveryAction[]).filter((a) => ACTIONS[a].includes(run.state) && !(a === 'continue' && waitsForTree) && (a !== 'model' || viewer.hasWords) && (a === 'budget' ? viewer.maySetBudget : viewer.mayPlan)),
    enabled: viewer.enabled,
  }
}

/** WHL-2: what was approved of the tree is written, and a person has not said yet what becomes of the rest: it goes on with an approval (tree-service.ts). */
const waitsForApproval = async (tx: OrgTx, run: RunRow): Promise<boolean> => run.state === 'paused' && run.pause === 'part' && (await hasOpenFeatures(tx, run.id))

function mapJson({ state, found, drawn, notRead, hidden, broken, gone }: RunMapHead): RecoveryRunMap {
  return {
    state: state === 'answered' ? 'drawing' : state,
    parts: drawn?.parts ?? found,
    concluded: drawn?.concluded ?? 0,
    suggested: drawn?.suggested ?? 0,
    document: drawn?.document ?? null,
    isDocumentNew: drawn?.isNew ?? false,
    drawnAt: drawn?.at ?? null,
    notRead,
    hidden,
    broken,
    left: drawn?.left ?? 0,
    gone: gone ?? [],
  }
}

/** How far the reading is: a part that nobody could read is over as well. */
export function readingJson(readings: ReadonlyArray<Pick<ReadingRow, 'kind' | 'state'>>): NonNullable<RecoveryRun['reading']> {
  const ended = (rows: typeof readings): number => rows.filter((r) => r.state === 'done' || r.state === 'failed').length
  const parts = readings.filter((r) => r.kind === 'code' || r.kind === 'documents')
  const compared = readings.filter((r) => r.kind === 'compare')
  const read = ended(parts)
  return { step: parts.length > 0 && read === parts.length ? 'tree' : 'parts', parts: parts.length, read, ...(compared.length > 0 ? { compared: { done: ended(compared), of: compared.length } } : {}) }
}

async function shownMerges(tx: OrgTx, runId: string): Promise<RecoveryShownMerge[]> {
  const merges = await readMerges(tx, runId)
  if (merges.length === 0) return []
  const created = new Set((await readDocuments(tx, runId)).filter((d) => d.kind === 'feature' && d.documentId !== null).map((d) => d.name))
  return merges.map(({ keep, drop, reason }) => ({ keep: { ...keep, created: created.has(keep.name) }, drop: { ...drop, created: created.has(drop.name) }, reason }))
}

export async function areasJson(tx: OrgTx, run: Pick<RunRow, 'id' | 'projectId' | 'isNew'>, areas: readonly AreaRow[], at: Date): Promise<RecoveryArea[]> {
  const chats = await readAreaChats(tx, run.id)
  const names = await peopleOf(tx, [...chats.values()].map((c) => c.userId))
  const created = await countCreated(tx, run.id)
  const documents = await designIdsOf(tx, run.id, areas.flatMap((a) => (a.page && isOfSystem(a.page) ? [a.page.name] : [])))
  const models = fullDepthOf(tx.orgId) ? await modelsOfAreas(tx, run.id) : new Map<string, RecoveryWorkModel[]>()
  const branches = await branchesJson(tx, run, areas, at)
  return areas.map(({ repositoryId, repositoryName, startedAt, finishedAt, words: _words, branch: _branch, maxCostUsd: _own, page, suggested, ...rest }) => ({
    ...rest,
    ...(page ? { page: { kind: page.kind, name: page.name, documentId: (isOfSystem(page) && documents.get(page.name)) || null, suggested } } : {}),
    repository: { id: repositoryId, fullName: repositoryName },
    created: created.get(rest.id) ?? 0,
    chatId: chats.get(rest.id)?.chatId ?? null,
    chatOf: personJson(names(chats.get(rest.id)?.userId)),
    startedAt: iso(startedAt),
    finishedAt: iso(finishedAt),
    ...(models.has(rest.id) ? { models: models.get(rest.id)! } : {}),
    ...(branches.has(rest.id) ? { branch: branches.get(rest.id)! } : {}),
  }))
}

export async function areaPage(tx: OrgTx, run: Pick<RunRow, 'id' | 'projectId' | 'isNew'>, query: { state?: RecoveryAreaState; repositoryId?: string; after?: number; limit?: number }, at: Date): Promise<RecoveryAreaPage> {
  const limit = query.limit ?? RECOVERY_LIMITS.areasPage
  const rows = await readAreas(tx, run.id, { ...query, limit: limit + 1, codeOnly: !fullDepthOf(tx.orgId) })
  const items = rows.slice(0, limit)
  return { items: await areasJson(tx, run, items, at), next: rows.length > limit ? items.at(-1)!.position : null }
}

/** A feature after the one it goes under, wherever both are in the list; otherwise in the order they were proposed. */
export function parentsFirst<T extends Pick<DocumentRow, 'kind' | 'name' | 'parent'>>(documents: readonly T[]): T[] {
  const features = new Map(documents.filter((d) => d.kind === 'feature').map((d) => [d.name, d]))
  const out = new Set<T>()
  const add = (doc: T, above: ReadonlySet<T>) => {
    if (out.has(doc) || above.has(doc)) return
    const parent = doc.kind === 'feature' && doc.parent !== null ? features.get(doc.parent) : undefined
    if (parent) add(parent, new Set([...above, doc]))
    out.add(doc)
  }
  for (const doc of documents) add(doc, new Set())
  return [...out]
}

/** What an area proposed, in the order in which it is created. A parent that is nowhere is not said: the feature goes to the top. */
export async function areaDocuments(tx: OrgTx, runId: string, areaId: string): Promise<RecoveryDocuments> {
  const own = (await readDocuments(tx, runId)).filter((d) => d.areaId === areaId)
  const chats = await readAnswerChats(tx, [...new Set(own.map((d) => d.messageId))])
  const names = await peopleOf(tx, [...chats.values()].map((c) => c.userId))
  const keep = new Map((await readMerges(tx, runId)).map((m) => [m.drop.name, m.keep.title]))
  const there = await featureNames(tx, runId, [...new Set(own.flatMap((d) => d.parent ?? []))])
  const open = await openRulesOf(tx, runId, areaId)
  return {
    items: parentsFirst(own)
      .slice(0, RECOVERY_LIMITS.areaDocuments)
      .map(({ kind, name, title, parent, messageId, proposalId, documentId }) => ({
        kind,
        name,
        title,
        parent: parent !== null && there.has(parent) ? parent : null,
        created: documentId !== null,
        sameAs: kind === 'feature' ? (keep.get(name) ?? null) : null,
        rulesOpen: open.get(`${messageId}:${proposalId}`) ?? 0,
        chatId: chats.get(messageId)?.chatId ?? null,
        chatOf: personJson(names(chats.get(messageId)?.userId)),
        messageId,
        proposalId,
      })),
  }
}

// ---- the run ----

/** Writes what happened to a run: who did it, or the service itself without an `actor`. */
export async function said(tx: OrgTx, ctx: SpecsEventContext, actor: SpecsChangeActor | null, run: Pick<RunRow, 'id' | 'projectId'>, change: RecoveryChange, counts: { areas?: number; files?: number; features?: number; budget_usd?: number; word?: ModelWord; may_be_weaker?: boolean } = {}): Promise<void> {
  await recordSpecsEvent(tx, ctx, {
    projectId: run.projectId,
    verb: 'specs.recovery_run.changed',
    objectType: 'recovery_run',
    objectId: run.id,
    ...(actor ? { ...eventActor(actor), meta: actor.meta } : { source: 'system' as const }),
    data: { project_id: run.projectId, change, ...counts },
  })
}

/** `ready` refuses while the project's agent has no AI connection: a run that makes a tree reads at once. */
export async function createRun(db: Db, tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, viewer: RecoveryViewer, projectId: string, body: CreateRecoveryRunBody, ready?: () => Promise<unknown>): Promise<RunRow> {
  if (body.budgetUsd !== undefined && !viewer.maySetBudget) throw new ApiError('forbidden', 'Only an owner or admin of the project says what a run may cost.')
  const checks = body.kind === 'check'
  if (checks && !viewer.mayCheck) throw new ApiError('feature_disabled', undefined, { details: { flag: RULE_VERDICTS_FLAG } })
  const connected = await projectRepositories(tx, projectId)
  const chosen = body.repositoryIds ? [...new Set(body.repositoryIds.map((id) => id.toLowerCase()))] : null
  if (chosen?.some((id) => !connected.some((r) => r.id === id))) throw invalid('body.repositoryIds', 'names a repository that is not connected to this project')
  const makesTree = !checks && viewer.treeOn
  // WHL-7: without one the tree is made of what people wrote for the product, and the plan says when that is nothing
  if (connected.length === 0 && !makesTree) throw refused('recovery_no_repository', 'Connect a repository to the project first.')
  if (makesTree) await ready?.()
  const at = new Date(ctx.now())
  const id = Bun.randomUUIDv7()
  const added = await insertRun(tx, {
    id,
    projectId,
    // there is nothing to plan: its rules are known at once
    ...(checks ? { kind: 'check', state: 'planned' } : makesTree ? { way: 'tree', isNew: connected.length === 0 } : {}),
    filesPerArea: body.filesPerArea ?? RECOVERY_LIMITS.filesPerArea,
    withCovered: body.withCovered ?? false,
    withSources: !checks && fullDepthOf(tx.orgId),
    withTests: body.withTests ?? false,
    withUnused: body.withUnused ?? false,
    repositoryIds: chosen,
    leftOut: makesTree ? await leftOutOfBody(tx, { userId: actor.userId, projectId }, body.leaveOut) : null,
    budgetUsd: body.budgetUsd ?? null,
    ...(viewer.hasWords ? { modelWord: body.model ?? 'recommended', mayBeWeaker: body.mayBeWeaker ?? false } : {}),
    createdBy: actor.userId,
    createdAt: at,
  })
  if (!added) {
    const active = await readActiveRun(tx, projectId)
    throw refused('recovery_active', 'The project has a run that has not ended.', active ? { runId: active.id, state: active.state } : {})
  }
  if (!checks) await createJobQueue(db).enqueue({ kind: RECOVERY_PLAN_JOB, payload: { runId: id }, dedupeKey: `specs-recovery-plan:${id}`, runAt: at, maxAttempts: RECOVERY_PLAN_ATTEMPTS }, tx)
  // nothing is stored of a run without work
  else if ((await collectExisting(tx, { id, projectId }, at)) === 0) throw refused('recovery_no_rules', 'Every rule that has lines of code is checked already.')
  const run = (await readRun(tx, id))!
  await said(tx, ctx, actor, run, 'created', { ...(body.budgetUsd === undefined ? {} : { budget_usd: body.budgetUsd }), ...(run.modelWord ? { word: run.modelWord } : {}) })
  return run
}

/** The run, locked for a change. */
async function openRun(tx: OrgTx, projectId: string, runId: string): Promise<RunRow> {
  const run = await readRun(tx, runId, { projectId, lock: true })
  if (!run) throw new ApiError('not_found')
  return run
}

const inState = (run: RunRow, action: RecoveryAction) => {
  if (!ACTIONS[action].includes(run.state)) throw refused('recovery_state', 'The run is not in a state for this.', { state: run.state })
}

/** Refuses a budget of which more is spent already. */
export function budgetIsEnough(run: Pick<RunRow, 'spentUsd'>, budgetUsd: number): void {
  if (budgetUsd < run.spentUsd) throw refused('recovery_budget_below_spent', 'The run has spent more than that already.', { spentUsd: run.spentUsd })
}

/** `areaMaxUsd`: what one of its areas may cost at most. A person never says one, so what they set takes away what was there. */
export async function setBudget(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, runId: string, budgetUsd: number, areaMaxUsd: number | null = null): Promise<RunRow> {
  const run = await openRun(tx, projectId, runId)
  inState(run, 'budget')
  budgetIsEnough(run, budgetUsd)
  if (budgetUsd === run.budgetUsd && areaMaxUsd === run.areaMaxUsd) return run
  const next: RunRow = { ...run, budgetUsd, areaMaxUsd }
  await writeRun(tx, next, new Date(ctx.now()))
  await said(tx, ctx, actor, run, 'budget', { budget_usd: budgetUsd })
  return next
}

/** TIM-3: how hard the work is from now on. What is written stays; what works now ends with the model that it has. */
export async function setModel(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, viewer: RecoveryViewer, projectId: string, runId: string, body: SetRecoveryModelBody): Promise<RunRow> {
  const run = await openRun(tx, projectId, runId)
  if (!viewer.hasWords) throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.model_words' } })
  inState(run, 'model')
  const next: RunRow = { ...run, modelWord: body.word ?? run.modelWord, mayBeWeaker: body.mayBeWeaker ?? run.mayBeWeaker }
  // the same press again, after its answer was lost
  if (next.modelWord === run.modelWord && next.mayBeWeaker === run.mayBeWeaker) return run
  if (body.was.word !== run.modelWord || body.was.mayBeWeaker !== run.mayBeWeaker) throw refused('recovery_model_changed', 'Somebody else changed how the run works. Look at it again.', { word: run.modelWord, mayBeWeaker: run.mayBeWeaker })
  await writeRun(tx, next, new Date(ctx.now()))
  await said(tx, ctx, actor, run, 'model', { ...(next.modelWord ? { word: next.modelWord } : {}), may_be_weaker: next.mayBeWeaker })
  return next
}

/** The least budget with which a run that paused for money goes on; null: it did not, or it goes on with whatever is left. The rule is `leastBudget`. */
async function leastToGoOn(tx: OrgTx, run: RunRow, day: () => Promise<DayLimit>): Promise<number | null> {
  if (run.state !== 'paused' || run.pause !== 'budget' || run.budgetUsd === null || run.treeVersion === 0 || isReading(run)) return null
  return leastBudget(tx, run, (await day()).areaUsd)
}

/** Refuses to let a run work that has no budget left. */
export function hasBudget(run: RunRow): void {
  if (run.budgetUsd === null) throw refused('recovery_no_budget', 'An owner or admin of the project says first what the run may cost.')
  if (run.spentUsd >= run.budgetUsd) throw refused('recovery_budget_spent', 'The run has spent its budget.')
}

/** How many areas wait for a run; refuses to start one that has nothing to do. A run whose code is all described already may still have the pages of the design to write (DGN-2). `isLast`: the rest of a tree needs no page, so the run only comes to its end (WHL-7). */
export async function areasToWorkOn(tx: OrgTx, run: RunRow, { isLast = false }: { isLast?: boolean } = {}): Promise<number> {
  const counts = await countAreas(tx, [run.id])
  const waiting = counts.filter((c) => c.state === 'waiting' || c.state === 'running').reduce((n, c) => n + c.areas, 0)
  const { open } = await openVerdicts(tx, run.id)
  const pages = fullDepthOf(tx.orgId) ? pagesOfRun(run, counts, (await designsToCome(tx, [run])).get(run.id) ?? 0) : undefined
  const hasPages = (pages?.waiting ?? 0) > 0 && !(run.treeVersion > 0 && (await hasOpenFeatures(tx, run.id)))
  if (waiting === 0 && open === 0 && !hasPages && !isLast) throw refused('recovery_no_areas', run.kind === 'check' ? 'No rule waits to be checked.' : 'No area waits to be worked on.')
  return waiting
}

/** `ready` refuses while the project's agent has no AI connection. */
export async function startRun(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, ready: () => Promise<unknown>, projectId: string, runId: string): Promise<RunRow> {
  const run = await openRun(tx, projectId, runId)
  inState(run, 'start')
  hasBudget(run)
  const areas = await areasToWorkOn(tx, run)
  await ready()
  const at = new Date(ctx.now())
  const next: RunRow = { ...run, state: 'running', startedBy: actor.userId, startedAt: at }
  await writeRun(tx, next, at)
  await enqueueWork(tx, run.id, 'started', at)
  await said(tx, ctx, actor, run, 'started', { areas, budget_usd: run.budgetUsd! })
  return next
}

export async function pauseRun(tx: OrgTx, ctx: SpecsContext & RecoveryNoticeEnv, actor: SpecsChangeActor, projectId: string, runId: string): Promise<RunRow> {
  const run = await openRun(tx, projectId, runId)
  inState(run, 'pause')
  const at = new Date(ctx.now())
  const next: RunRow = { ...run, state: 'paused', pause: 'person' }
  await writeRun(tx, next, at)
  // an area that waits in line for a workspace has not begun: it does not begin in the pause
  if ((await answersInLine(tx, await readJobs(tx, run.id, { state: 'running' }))).length > 0) await enqueueWork(tx, run.id, `paused:${at.getTime()}`, at)
  await said(tx, ctx, actor, run, 'paused')
  return tellPaused(tx, ctx, next, 'person', at, actor.userId)
}

/** `isModelThere`: of a run that paused because a model is not offered any more. `day`: asked only for one that paused for money. */
export async function continueRun(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, o: { ready: () => Promise<unknown>; isModelThere: (run: RunRow) => Promise<boolean>; day: (run: RunRow) => Promise<DayLimit> }, projectId: string, runId: string): Promise<RunRow> {
  const run = await openRun(tx, projectId, runId)
  inState(run, 'continue')
  const gone = run.pause === 'model_away' ? run.away.find((a) => a.why === 'not_offered') : undefined
  if (gone && !(await o.isModelThere(run))) throw refused('recovery_model_away', 'Your organisation does not offer the model any more. Choose another word, or allow a weaker model.', { model: gone.model })
  if (await waitsForApproval(tx, run)) throw refused('recovery_no_areas', 'Approve the rest of the tree, or leave it out: then the run goes on.')
  const reads = isReading(run)
  // it would pause again at once, and tell everybody once more
  const least = await leastToGoOn(tx, run, () => o.day(run))
  if (least !== null && run.budgetUsd! < least) throw refused('recovery_budget_spent', 'What is left of the budget is too little for the next part.', { leastBudgetUsd: least })
  // with nothing left to do, its next look ends it. A reading goes on without a budget as far as it may cost by itself
  if (!reads || run.budgetUsd !== null || run.pause === 'budget') hasBudget(run)
  await o.ready()
  const at = new Date(ctx.now())
  // what did not answer is asked at once
  const next: RunRow = { ...run, state: reads ? 'reading' : 'running', pause: null, startedBy: actor.userId, failures: 0, away: [] }
  await writeRun(tx, next, at)
  await enqueueWork(tx, run.id, `continued:${at.getTime()}`, at)
  await said(tx, ctx, actor, run, 'continued')
  return next
}

/** Ends a run that a person stopped, or whose last area ended, and has its areas compared with the code of now. */
export async function endRun(db: Db, tx: OrgTx, ctx: SpecsEventContext & RecoveryNoticeEnv, actor: SpecsChangeActor | null, run: RunRow, state: 'done' | 'stopped', at: Date): Promise<RunRow> {
  const next: RunRow = { ...run, state, pause: null, endedAt: at }
  await writeRun(tx, next, at)
  if (run.treeVersion > 0) {
    // nobody goes on with a page that is not finished, and a link leads to a page that is there
    await dropUnfinished(tx, run.id)
    await dropLostLinks(tx, run)
  }
  const counts = await countAreas(tx, [run.id])
  const done = counts.find((c) => c.state === 'done')
  if (done?.areas) await createJobQueue(db).enqueue({ kind: RECOVERY_COMPARE_JOB, payload: { runId: run.id }, dedupeKey: `specs-recovery-compare:${run.id}`, runAt: at, maxAttempts: RECOVERY_COMPARE_ATTEMPTS }, tx)
  const isOrdered = run.kind === 'write' && fullDepthOf(tx.orgId)
  // the message has the number of lines of the report, which is known once the agent said which of them ask the same
  const isToldLater = isOrdered && run.startedAt !== null
  if (isOrdered) {
    // what stopped it is known now only: the run that ended is not paused any more
    await writeRunReport(tx, run.id, { early: state === 'stopped' ? (run.pause ?? 'person') : null, order: null, tell: isToldLater ? { by: actor?.userId ?? null } : null })
    if (isToldLater) {
      const job = { kind: RECOVERY_REPORT_JOB, maxAttempts: RECOVERY_REPORT_ATTEMPTS }
      await createJobQueue(db).enqueue({ ...job, payload: { runId: run.id }, dedupeKey: `specs-recovery-report:${run.id}`, runAt: at }, tx)
      await createJobQueue(db).enqueue({ ...job, payload: { runId: run.id, tell: true }, dedupeKey: `specs-recovery-report:${run.id}:tell`, runAt: new Date(at.getTime() + ENDED_TOLD_MS) }, tx)
    }
  }
  await said(tx, ctx, actor, run, state, { areas: done?.areas ?? 0 })
  if (!isToldLater) await tellEnded(tx, ctx, next, state, { done: done?.areas ?? 0, failed: counts.find((c) => c.state === 'failed')?.areas ?? 0 }, actor?.userId ?? null)
  return next
}

export async function stopRun(db: Db, tx: OrgTx, ctx: SpecsContext & RecoveryNoticeEnv, actor: SpecsChangeActor, projectId: string, runId: string): Promise<RunRow> {
  const run = await openRun(tx, projectId, runId)
  inState(run, 'stop')
  const at = new Date(ctx.now())
  // what works on it now is stopped at once
  await enqueueWork(tx, run.id, 'stopped', at)
  return endRun(db, tx, ctx, actor, run, 'stopped', at)
}

// ---- its areas ----

const STARTED: readonly RecoveryAreaState[] = ['running', 'done']

/** An area of a run that can be changed, at the version the person has. */
async function openArea(tx: OrgTx, run: RunRow, areaId: string, version: number, started: readonly RecoveryAreaState[] = STARTED): Promise<AreaRow> {
  const area = await readArea(tx, run.id, areaId)
  if (!area) throw new ApiError('not_found', 'The run has no such area.')
  if (started.includes(area.state)) throw refused('recovery_area_started', 'The area has started, so its plan stays as it is.', { state: area.state })
  if (area.version !== version) throw new ApiError('version_conflict', undefined, { details: { version: area.version } })
  return area
}

/** DGN-2: a page has the name and the code of its part, and is about nothing else. */
const isOfCode = (area: AreaRow) => {
  if (area.page) throw refused('recovery_page', 'A page of the system\u2019s design is left out or written again. Its name and its place are those of its part.')
}

/** The order with `id` after another area, or (null) before the first that has not started. */
function moved(order: ReadonlyArray<Pick<AreaRow, 'id' | 'state'>>, id: string, after: string | null): string[] {
  const rest = order.filter((a) => a.id !== id)
  let at: number
  if (after === null) {
    const next = rest.findIndex((a) => !STARTED.includes(a.state))
    at = next < 0 ? rest.length : next
  } else {
    at = rest.findIndex((a) => a.id === after.toLowerCase()) + 1
    if (at === 0) throw invalid('body.after', 'is not another area of this run')
  }
  const ids = rest.map((a) => a.id)
  return [...ids.slice(0, at), id, ...ids.slice(at)]
}

export async function updateArea(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, runId: string, areaId: string, body: UpdateRecoveryAreaBody): Promise<AreaRow> {
  const run = await openRun(tx, projectId, runId)
  inState(run, 'plan')
  // WHL-3: a branch that is being written can be stopped by itself, and get a limit
  const isAtWork = (body.stopped || body.maxCostUsd !== undefined) && body.name === undefined && body.leftOut === undefined && body.after === undefined
  const area = await openArea(tx, run, areaId, body.version, isAtWork ? ['done'] : STARTED)
  if (body.name !== undefined || body.after !== undefined) isOfCode(area)
  const at = new Date(ctx.now())
  if (isAtWork || body.maxCostUsd !== undefined) isBranch(area)
  if (body.stopped) return stopBranch(tx, ctx, actor, run, area, at)
  const next: AreaRow = { ...area, name: body.name ?? area.name, ...(body.maxCostUsd === undefined ? {} : { maxCostUsd: body.maxCostUsd }) }
  let change: RecoveryChange = body.name !== undefined ? 'area_changed' : body.after === undefined && body.maxCostUsd !== undefined ? 'area_limit' : 'area_moved'
  if (body.leftOut === true) {
    Object.assign(next, { state: 'left_out', reason: body.reason ?? null })
    change = 'area_left_out'
  } else if (body.leftOut === false && area.state !== 'waiting') {
    // also one that failed: its tries are counted again, what they cost stays
    Object.assign(next, { state: 'waiting', reason: null, tries: 0, lastError: null, finishedAt: null })
    change = 'area_taken_back'
  }
  // it would end at once, and nobody would know why
  if (next.maxCostUsd !== null && isBranchSpent(next) && (body.maxCostUsd !== undefined || change === 'area_taken_back')) {
    throw refused('recovery_branch_budget', 'This branch has spent as much as that already.', { spentUsd: area.costUsd })
  }
  if (body.after === undefined && Bun.deepEquals(next, area)) return area
  if (body.after !== undefined) await writeOrder(tx, run.id, moved(await readOrder(tx, run.id), area.id, body.after))
  await writeArea(tx, next, at)
  if (change === 'area_taken_back' && run.state === 'running') {
    // whoever has it tried again says that it can work now: nobody waits for the end of a rest, or for the look of the next minute
    if (run.failures > 0) await writeRun(tx, { ...run, failures: 0 }, at)
    await enqueueWork(tx, run.id, `again:${area.id}:${area.version}`, at)
  }
  await said(tx, ctx, actor, run, change, { areas: 1, files: area.files })
  return (await readArea(tx, run.id, area.id))!
}

/** Refuses what only a branch of a tree has. */
function isBranch(area: AreaRow): void {
  if (area.branch === null) throw invalid('body', 'says something that only a branch of a tree has')
}

/** WHL-3: ends one branch whose agent works: its answer is stopped at once, what it wrote stays, and the other branches go on. */
async function stopBranch(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, run: RunRow, area: AreaRow, at: Date): Promise<AreaRow> {
  if (area.state !== 'running') throw refused('recovery_state', 'Nobody works on this branch now.', { state: area.state })
  await writeArea(tx, { ...area, state: 'failed', lastError: 'canceled', finishedAt: at }, at)
  await enqueueWork(tx, run.id, `stopped:${area.id}:${area.version}`, at)
  await said(tx, ctx, actor, run, 'area_stopped', { areas: 1, files: area.files })
  return (await readArea(tx, run.id, area.id))!
}

/** The branches of a tree follow the tree: a place alone says nothing about which feature it is of. */
function isNoBranch(run: RunRow): void {
  if (run.way === 'tree') throw refused('recovery_tree', 'The work of this run is cut along its tree, so its branches are not divided or put together.')
}

const filesOf = (paths: AreaRow['paths']) => paths.reduce((n, p) => n + p.files, 0)
/** The name for the places an area has now: a person's own stays. */
const renamed = (area: AreaRow, paths: AreaRow['paths']) => (area.name === areaName(area.paths, area.repositoryName) ? areaName(paths, area.repositoryName) : area.name)

/** SOU-1: what a part of an area is about: the names of its places first, then what the whole area was about. */
const wordsOfPart = (run: RunRow, area: AreaRow, paths: readonly RecoveryPath[]) => (run.withSources ? wordsTogether(areaWords({ name: areaName(paths, area.repositoryName), paths }), area.words) : [])

export async function splitArea(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, runId: string, areaId: string, body: SplitRecoveryAreaBody): Promise<AreaRow> {
  const run = await openRun(tx, projectId, runId)
  inState(run, 'plan')
  isNoBranch(run)
  const area = await openArea(tx, run, areaId, body.version)
  isOfCode(area)
  const taken = area.paths.filter((p) => body.paths.includes(p.path))
  if (taken.length !== body.paths.length) throw invalid('body.paths', 'names a place that the area does not have')
  const kept = area.paths.filter((p) => !body.paths.includes(p.path))
  if (kept.length === 0) throw invalid('body.paths', 'leaves the area without a place')
  const order = await readOrder(tx, run.id)
  if (order.length >= RECOVERY_LIMITS.areas) throw limitReached(ctx, 'recovery_areas', RECOVERY_LIMITS.areas)
  const at = new Date(ctx.now())
  const id = Bun.randomUUIDv7()
  const { repositoryId, repositoryName, state, reason, commitSha } = area
  // a failed area is divided to be tried again in smaller parts; what the tries cost stays with the first
  const again = state === 'failed' ? { state: 'waiting' as const, tries: 0, lastError: null, finishedAt: null } : {}
  await writeArea(tx, { ...area, ...again, name: renamed(area, kept), paths: kept, files: filesOf(kept), words: wordsOfPart(run, area, kept) }, at)
  await insertAreas(tx, run, [{ id, position: order.length + 1, repositoryId, repositoryName, name: areaName(taken, repositoryName), paths: taken, files: filesOf(taken), state: again.state ?? state, reason, commitSha, words: wordsOfPart(run, area, taken) }], at)
  await writeOrder(tx, run.id, moved([...order, { id, state }], id, area.id))
  await said(tx, ctx, actor, run, 'area_split', { areas: 2, files: area.files })
  return (await readArea(tx, run.id, id))!
}

export async function mergeAreas(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, runId: string, areaId: string, body: MergeRecoveryAreasBody): Promise<AreaRow> {
  const run = await openRun(tx, projectId, runId)
  inState(run, 'plan')
  isNoBranch(run)
  if (body.areaId.toLowerCase() === areaId.toLowerCase()) throw invalid('body.areaId', 'is the same area')
  const area = await openArea(tx, run, areaId, body.version)
  const other = await openArea(tx, run, body.areaId, body.areaVersion)
  isOfCode(area)
  isOfCode(other)
  if (area.repositoryName !== other.repositoryName || area.repositoryId !== other.repositoryId) throw refused('recovery_other_repository', 'The two areas are in different repositories.')
  const files = area.files + other.files
  if (files > RECOVERY_LIMITS.filesPerAreaMax) throw refused('recovery_area_too_large', `An area has at most ${RECOVERY_LIMITS.filesPerAreaMax} files.`, { files, max: RECOVERY_LIMITS.filesPerAreaMax })
  const paths = [...area.paths, ...other.paths]
  const at = new Date(ctx.now())
  const again = area.state === 'failed' ? { state: 'waiting' as const, tries: 0, lastError: null, finishedAt: null } : {}
  await writeArea(tx, { ...area, ...again, name: renamed(area, paths), paths, files, costUsd: area.costUsd + other.costUsd, documents: area.documents + other.documents, questions: area.questions + other.questions, words: wordsTogether(area.words, other.words) }, at)
  await moveDocuments(tx, other.id, area.id)
  await moveSources(tx, other.id, area.id)
  await deleteArea(tx, other.id)
  await writeOrder(tx, run.id, (await readOrder(tx, run.id)).map((a) => a.id))
  await said(tx, ctx, actor, run, 'areas_merged', { areas: 1, files })
  return (await readArea(tx, run.id, area.id))!
}
