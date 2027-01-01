/**
 * WHL-4: a long run while it works (docs/specs/recovery-runs.md#while-it-works; `packages/platform-client/src/schemas/specs-recovery-work.ts`):
 * who works on what and what it does now, and the finished pages with what is in them and what of them waits for a person.
 *
 * - `workJson` is read about every second and a half by everybody who looks, so it reads a few small rows and no text of a page. `mark` is
 *   another value whenever `workPages` or a line of the report would say something else, and only then are they read again.
 * - What a helper does is its last step (run-doing.ts), named with the rights of whoever looks (`shownSteps`).
 * - Areas, jobs, pages and steps are read where they are kept; nothing here changes any.
 */
import type { OrgTx } from '@nexgile/db'
import { RECOVERY_WORK_LIMITS as L, type AgentChatStepTarget, type RecoveryAreaState, type RecoveryHelper, type RecoveryPageKind, type RecoveryWork, type RecoveryWorkPages, type RecoveryWrittenPage } from '@nexgile/platform-client'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { ApiError } from '../../http/errors.ts'
import { openAnswers } from '../agent-chat/pages-to-take.ts'
import { shownSteps, type StepRow } from '../agent-chat/steps.ts'
import { fitText } from '../fit-text.ts'
import { countVerdicts } from '../rule-verdicts/store.ts'
import { titleKey } from '../work-items/extract.ts'
import { projectWritingStandard } from '../templates.ts'
import { workedOf } from './branch-pages.ts'
import { areaOfDesigns } from './feature-designs.ts'
import { productPagesSaid, productPageTitle } from './product-pages.ts'
import { pagesOfReport, type ReportPage } from './report-pages.ts'
import { groupOf, hasLines, reportLines, stateOf, writtenOf, type ReportLine } from './report.ts'
import { doingNow, howFar, howFarChecked, onCards } from './run-doing.ts'
import type { RunRow } from './store.ts'
import { answersInLine, designNameOf, readJobs, type JobRow } from './work-store.ts'

const shorter = (name: string): string => (Array.from(name).length <= L.nameChars ? name : `${fitText(name, L.nameChars - 1)}…`)

// ---- who works on what ----

interface HelperRow {
  id: string
  version: number
  position: number
  name: string
  state: RecoveryAreaState
  files: number
  page: RecoveryPageKind | null
  /** DGN-3: the family whose designs it writes. */
  designsOf: string | null
  tries: number
  error: string | null
  startedAt: Date | null
  endedAt: Date | null
  /** The features that it writes, by their ids; null: nobody knows which it will find. */
  features: string[] | null
  /** WHL-7: the pages of a new product that it writes in place of features, by their names. */
  product: string[] | null
}

/** Those that can have a card, and how many there are in each state. */
async function helperRows(tx: OrgTx, runId: string): Promise<{ rows: HelperRow[]; counts: Record<'waiting' | 'running' | 'done' | 'failed', number> }> {
  const rows = await tx.named('specs.recovery.work_helpers')<HelperRow & { of: number }>`
    select id, version, position, name, state, files, page, page_key as "designsOf", tries, last_error as error, started_at as "startedAt", finished_at as "endedAt", case when branch is not null then branch -> 'features' end as features, branch -> 'product' as product, of
    from (
      select a.*, count(*) over (partition by state)::int as of,
        row_number() over (partition by state order by case when state in ('done', 'failed') then finished_at end desc nulls last, case when state in ('done', 'failed') then -position else position end) as n
      from recovery_areas a where org_id = ${tx.orgId} and run_id = ${runId} and state <> 'left_out'
    ) a where n <= ${L.cards}`
  const counts = { waiting: 0, running: 0, done: 0, failed: 0 }
  for (const r of rows) if (r.state !== 'left_out') counts[r.state] = r.of
  return { rows: rows.map((r) => ({ ...r, designsOf: r.page === 'features' && r.designsOf !== null ? areaOfDesigns(r.designsOf) : null })), counts }
}

type LastStep = Pick<StepRow, 'position' | 'kind' | 'tool' | 'targetKind' | 'targetId' | 'targetPath' | 'targetLine' | 'targetCommit' | 'state' | 'startedAt' | 'endedAt'>
interface AnswerNow {
  messageId: string
  userId: string | null
  steps: number
  last: LastStep | null
}

/** How far the answers of these jobs are: whose they are, and their last step. */
async function answersNow(tx: OrgTx, jobs: readonly JobRow[]): Promise<Map<string, AnswerNow>> {
  if (jobs.length === 0) return new Map()
  const ids = uuidArray(jobs.map((j) => j.messageId))
  const answers = await tx.named('specs.recovery.work_answers')<Omit<AnswerNow, 'last'>>`
    select m.id as "messageId", c.user_id as "userId", m.step_count as steps from spec_agent_chat_messages m join spec_agent_chats c on c.org_id = m.org_id and c.id = m.chat_id
    where m.org_id = ${tx.orgId} and m.id = any(${ids}::uuid[])`
  const last = await tx.named('specs.recovery.work_steps')<LastStep & { messageId: string }>`
    select m.id as "messageId", s.* from unnest(${ids}::uuid[]) m(id) join lateral (
      select position, kind, tool, target_kind as "targetKind", target_id as "targetId", target_path as "targetPath", target_line as "targetLine", target_commit as "targetCommit", state, started_at as "startedAt", ended_at as "endedAt"
      from spec_agent_chat_steps where org_id = ${tx.orgId} and message_id = m.id order by position desc limit 1
    ) s on true`
  return new Map(answers.map((a) => [a.messageId, { ...a, last: last.find((s) => s.messageId === a.messageId) ?? null }]))
}

interface AreaPages {
  /** Pages of features, by the key of their titles. */
  features: Set<string>
  /** The features of the tree that have their page, by their ids: a title can say more than the name of its feature (WHL-3). */
  ids: Set<string>
  /** The pages of the product that say something: those it wrote, those it suggested in, and those that a person wrote meanwhile. */
  product: Set<string>
  all: number
}

async function pagesOfAreas(tx: OrgTx, areaIds: readonly string[]): Promise<Map<string, AreaPages>> {
  const out = new Map<string, AreaPages>()
  if (areaIds.length === 0) return out
  const rows = await tx.named('specs.recovery.work_pages_of')<{ areaId: string; kind: string; title: string; name: string; featureId: string | null }>`
    select area_id as "areaId", kind, title, name, feature_id as "featureId" from recovery_documents where org_id = ${tx.orgId} and area_id = any(${uuidArray(areaIds)}::uuid[])`
  for (const r of rows) {
    const own = out.get(r.areaId) ?? { features: new Set<string>(), ids: new Set<string>(), product: new Set<string>(), all: 0 }
    if (r.kind === 'feature') own.features.add(titleKey(r.title))
    if (r.kind === 'feature' && r.featureId) own.ids.add(r.featureId)
    if (r.kind === 'product') own.product.add(r.name)
    own.all++
    out.set(r.areaId, own)
  }
  return out
}

/** The files of the code that the answers of these areas read. */
async function readFiles(tx: OrgTx, areaIds: readonly string[]): Promise<Map<string, number>> {
  if (areaIds.length === 0) return new Map()
  const rows = await tx.named('specs.recovery.work_read')<{ areaId: string; files: number }>`
    select j.area_id as "areaId", count(distinct (s.target_id, s.target_path))::int as files
    from recovery_jobs j join spec_agent_chat_steps s on s.org_id = j.org_id and s.message_id = j.message_id
    where j.org_id = ${tx.orgId} and j.area_id = any(${uuidArray(areaIds)}::uuid[]) and s.target_kind = 'code' and s.target_path is not null group by j.area_id`
  return new Map(rows.map((r) => [r.areaId, r.files]))
}

/** The features of these branches, in the order in which they are written. */
async function namesOfFeatures(tx: OrgTx, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.recovery.work_features')<{ id: string; name: string }>`select id, name from recovery_features where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
  return new Map(rows.map((r) => [r.id, r.name]))
}

interface Working {
  row: HelperRow | null
  job: JobRow
  answer: AnswerNow | undefined
  inLine: boolean
}

/** What a helper does now, with the name of the thing when whoever looks may open it. */
async function doingOf(tx: OrgTx, run: RunRow, userId: string, { row, job, answer, inLine }: Working, pages: AreaPages | undefined, names: ReadonlyMap<string, string>, at: Date): Promise<NonNullable<RecoveryHelper['doing']>> {
  const last = answer?.last ?? null
  const now = doingNow({ startedAt: job.startedAt, inLine, last, isBeyond: last !== null && (answer?.steps ?? 0) > last.position, hasPages: (pages?.all ?? 0) > 0, compares: job.kind === 'merge' }, at)
  let name: string | null = null
  if (now.names === 'next' && row?.product) name = row.product.filter((n) => !pages?.product.has(n)).map((n) => names.get(n) ?? n)[0] ?? null
  else if (now.names === 'next') name = row?.page ? row.name : ((row?.features ?? []).filter((id) => !pages?.ids.has(id)).flatMap((id) => names.get(id) ?? []).find((n) => !pages?.features.has(titleKey(n))) ?? null)
  else if (now.names === 'step' && last) {
    const [shown] = await shownSteps(tx, { userId, projectId: run.projectId, owner: answer?.userId === userId }, [last])
    name = shown?.target ? titleOf(shown.target) : null
  }
  return { what: now.what, name: name === null ? null : shorter(name), since: now.since.toISOString() }
}

/** A file of the code is named by its path, a ticket by its key. */
function titleOf(t: AgentChatStepTarget): string {
  if (t.kind === 'code') return t.path
  if (t.kind === 'repository') return t.repository
  if (t.kind === 'knowledgeFile') return t.name
  return t.kind === 'workItem' ? `${t.key} ${t.title}` : t.title
}

const OTHER_KINDS = { map: 'map', merge: 'merge', sources: 'rest' } as const

/** Agents that look at what was written: how many work, and since when. */
async function checksNow(tx: OrgTx, runId: string): Promise<{ running: number; since: Date | null }> {
  const [row] = await tx.named('specs.recovery.work_checks')<{ running: number; since: Date | null }>`
    select count(*)::int as running, min(at) as since from (
      select created_at as at from rule_verdict_jobs where org_id = ${tx.orgId} and run_id = ${runId} and ended_at is null
      union all select created_at from depth_checks where org_id = ${tx.orgId} and run_id = ${runId} and ended_at is null) c`
  return row!
}

export async function workJson(tx: OrgTx, run: RunRow, userId: string, at: Date): Promise<RecoveryWork> {
  if (!hasLines(run)) throw new ApiError('not_found')
  const { rows, counts } = await helperRows(tx, run.id)
  const jobs = await readJobs(tx, run.id, { state: 'running' })
  const rest = jobs.filter((j) => j.areaId === null)
  const checks = await checksNow(tx, run.id)
  const others = rest.length + (checks.running > 0 ? 1 : 0)
  const shown = onCards(rows.map((r) => ({ ...r, state: r.state as Exclude<RecoveryAreaState, 'left_out'> })), Math.max(1, L.cards - others))
  const atWork = shown.flatMap((r) => (r.state === 'running' ? [r.id] : []))
  const own = jobs.filter((j) => j.areaId === null || atWork.includes(j.areaId))
  const answers = await answersNow(tx, own)
  const inLine = new Set(await answersInLine(tx, own.filter((j) => !answers.get(j.messageId)?.last)))
  const working = own.map((job): Working => ({ job, row: shown.find((r) => r.id === job.areaId) ?? null, answer: answers.get(job.messageId), inLine: inLine.has(job.messageId) }))
  const pages = await pagesOfAreas(tx, [...new Set(shown.flatMap((r) => [r.id, ...(r.designsOf ? [r.designsOf] : [])]))])
  // of one that failed or waits for another try, too
  const read = await readFiles(tx, shown.flatMap((r) => (r.state !== 'done' && r.startedAt ? [r.id] : [])))
  const names = await namesOfFeatures(tx, shown.flatMap((r) => (r.state === 'running' ? (r.features ?? []) : [])))
  for (const r of shown) {
    if (!r.product) continue
    const own = pages.get(r.id) ?? { features: new Set<string>(), ids: new Set<string>(), product: new Set<string>(), all: 0 }
    for (const name of await productPagesSaid(tx, run, r.product)) own.product.add(name)
    pages.set(r.id, own)
    const { language } = await projectWritingStandard(tx, run.projectId)
    for (const name of r.product) names.set(name, productPageTitle(name, language))
  }
  const worked = await workedOf(tx, run.id, at)
  const helpers: RecoveryHelper[] = []
  for (const r of shown) {
    const now = r.state === 'running' ? working.find((w) => w.job.areaId === r.id) : undefined
    const its = pages.get(r.id)
    const isDesigns = r.page === 'features'
    const wanted = isDesigns ? (pages.get(r.designsOf ?? '')?.features.size ?? null) : r.page ? 1 : r.product ? r.product.length : (r.features?.length ?? null)
    const written = isDesigns ? (its?.all ?? 0) : r.page ? Math.min(1, its?.all ?? 0) : r.product ? (its?.product.size ?? 0) : (its?.features.size ?? 0)
    helpers.push({
      id: r.id,
      areaId: r.id,
      version: r.version,
      kind: r.page === 'features' ? 'designs' : (r.page ?? (r.product ? 'product' : 'features')),
      name: shorter(r.name),
      state: r.state,
      doing: now ? await doingOf(tx, run, userId, now, its, names, at) : null,
      startedAt: r.startedAt?.toISOString() ?? null,
      endedAt: r.state === 'done' || r.state === 'failed' ? (r.endedAt?.toISOString() ?? null) : null,
      workedMs: worked.get(r.id) ?? 0,
      pages: written,
      wanted: wanted === null ? null : Math.max(wanted, written),
      done: howFar({ state: r.state, read: read.get(r.id) ?? 0, files: r.files, pages: written, wanted }),
      failed: r.state === 'done' || !r.error ? 0 : Math.max(1, r.tries),
      error: r.state === 'done' ? null : r.error,
    })
  }
  const other = (id: string, kind: RecoveryHelper['kind'], startedAt: Date, doing: RecoveryHelper['doing']): RecoveryHelper =>
    ({ id, areaId: null, version: null, kind, name: null, state: 'running', doing, startedAt: startedAt.toISOString(), endedAt: null, workedMs: Math.max(0, at.getTime() - startedAt.getTime()), pages: 0, wanted: null, done: 0, failed: 0, error: null })
  for (const w of working) {
    const { job } = w
    if (job.kind !== 'area') helpers.push(other(job.id, OTHER_KINDS[job.kind], job.startedAt, await doingOf(tx, run, userId, w, undefined, names, at)))
  }
  const rules = (await countVerdicts(tx, [run.id])).get(run.id)
  if (checks.running > 0 && checks.since) helpers.push({ ...other(run.id, 'check', checks.since, { what: 'check', name: null, since: checks.since.toISOString() }), done: howFarChecked(rules) })
  const inState = (state: keyof typeof counts) => counts[state] - shown.filter((r) => r.state === state).length
  return {
    at: at.toISOString(),
    mark: await markOf(tx, run),
    state: run.state,
    spentUsd: run.spentUsd,
    rules: rules ? { checked: rules.all - rules.open, all: rules.all } : null,
    helpers: helpers.slice(0, L.cards),
    more: { waiting: inState('waiting'), running: inState('running'), done: inState('done'), failed: inState('failed') },
    features: await featuresOf(tx, run),
    ...(await productOf(tx, run)),
  }
}

/** The product's own pages that a branch of this run writes, and those of them that say something. */
async function productOf(tx: OrgTx, run: RunRow): Promise<Pick<RecoveryWork, 'product'>> {
  if (!run.isNew) return {}
  const [row] = await tx.named('specs.recovery.work_product')<{ names: string[] }>`
    select branch -> 'product' as names from recovery_areas where org_id = ${tx.orgId} and run_id = ${run.id} and branch -> 'product' is not null and state <> 'left_out' limit 1`
  if (!row) return {}
  // those that it wrote and nobody took over yet, those that it suggested in, and those that a person wrote meanwhile
  const drafts = await tx.named('specs.recovery.work_product_drafts')<{ name: string }>`select name from recovery_documents where org_id = ${tx.orgId} and run_id = ${run.id} and kind = 'product'`
  const said = new Set([...(await productPagesSaid(tx, run, row.names)), ...drafts.map((d) => d.name)])
  return { product: { written: row.names.filter((name) => said.has(name)).length, all: row.names.length } }
}

/** The features that have a page of the run, and all that its branches write. */
async function featuresOf(tx: OrgTx, run: RunRow): Promise<RecoveryWork['features']> {
  const [row] = await tx.named('specs.recovery.work_features_sum')<{ written: number; all: number | null }>`
    select (select count(*)::int from recovery_documents where org_id = ${tx.orgId} and run_id = ${run.id} and kind = 'feature') as written,
      (select sum(jsonb_array_length(branch -> 'features'))::int from recovery_areas where org_id = ${tx.orgId} and run_id = ${run.id} and branch is not null and state <> 'left_out') as "all"`
  return { written: row!.written, all: row!.all === null ? null : Math.max(row!.all, row!.written) }
}

/**
 * Another value whenever a page of the run or a line of its report is another one: pages that came or were taken over, a text that changed (of a
 * page that waits, by the size of its answer's proposals), flags and the comments that decide them, questions and what was answered, open
 * points, and what the report keeps of its lines.
 */
async function markOf(tx: OrgTx, run: RunRow): Promise<string> {
  const [row] = await tx.named('specs.recovery.work_mark')<Record<string, unknown>>`
    with docs as (
      select d.document_id, d.updated_at, d.message_id from recovery_documents d where d.org_id = ${tx.orgId} and d.run_id = ${run.id}
    )
    select (select count(*)::text || ':' || count(document_id) || ':' || coalesce(max(updated_at)::text, '') from docs) as docs,
      (select string_agg(pg_column_size(m.proposals)::text || (m.status = 'streaming')::text, ',' order by m.id) from spec_agent_chat_messages m where m.org_id = ${tx.orgId} and m.id in (select message_id from docs)) as waiting,
      (select sum(s.revision)::text || ':' || count(s.deleted_at) from spec_documents s where s.org_id = ${tx.orgId} and s.id in (select document_id from docs)) as taken,
      (select count(*)::text || ':' || coalesce(max(t.updated_at)::text, '') from spec_comment_threads t where t.org_id = ${tx.orgId} and t.document_id in (select document_id from docs)) as comments,
      (select count(*)::text || ':' || coalesce(sum(jsonb_array_length(m.questions)), 0) from recovery_jobs j join spec_agent_chat_messages m on m.org_id = j.org_id and m.id = j.message_id where j.org_id = ${tx.orgId} and j.run_id = ${run.id} and j.state = 'done' and m.questions is not null) as questions,
      (select count(*)::text || ':' || coalesce(max(p.updated_at)::text, '') from open_points p where p.org_id = ${tx.orgId} and p.project_id = ${run.projectId}) as points,
      (select count(*)::text || ':' || coalesce(max(l.updated_at)::text, '') from recovery_report_lines l where l.org_id = ${tx.orgId} and l.project_id = ${run.projectId}) as lines,
      (select count(*)::text || ':' || count(found_at) from recovery_promises where org_id = ${tx.orgId} and run_id = ${run.id}) as promises,
      (select count(*)::text from rule_verdicts where org_id = ${tx.orgId} and run_id = ${run.id} and state = 'person') as rules`
  return new Bun.CryptoHasher('sha256').update(JSON.stringify(row)).digest('hex').slice(0, 24)
}

// ---- the finished pages ----

/** A line that waits and is about this page. */
const isAbout = (line: ReportLine, page: ReportPage): boolean => {
  if (!line.page || line.page.isGone) return false
  return page.documentId !== null ? line.page.documentId === page.documentId : line.page.proposal?.messageId === page.messageId && line.page.proposal.proposalId === page.proposalId
}

/** The rows that write designs of features (DGN-3), with the area whose features those are. */
async function areasOfDesigns(tx: OrgTx, runId: string): Promise<Map<string, string>> {
  const rows = await tx.named('specs.recovery.work_designs_of')<{ id: string; key: string }>`select id, page_key as key from recovery_areas where org_id = ${tx.orgId} and run_id = ${runId} and page = 'features'`
  return new Map(
    rows.flatMap((r) => {
      const from = areaOfDesigns(r.key)
      return from === null ? [] : [[r.id, from] as const]
    }),
  )
}

/** The pages in the order in which they need a person: what disagrees and costs most first, then what nobody could say, then the newest. */
export function inNeed<T extends { differs: number; questions: number; score: number; writtenAt: string }>(pages: readonly T[]): T[] {
  const group = (p: T) => (p.differs > 0 ? 0 : p.questions > 0 ? 1 : 2)
  return [...pages].sort((a, b) => group(a) - group(b) || (group(a) < 2 ? b.score - a.score || b.differs + b.questions - (a.differs + a.questions) : 0) || b.writtenAt.localeCompare(a.writtenAt))
}

export async function workPages(tx: OrgTx, run: RunRow, userId: string): Promise<RecoveryWorkPages> {
  if (!hasLines(run)) throw new ApiError('not_found')
  const mark = await markOf(tx, run)
  const { lines, pages } = await reportLines(tx, run, userId)
  const answers = await tx.named('specs.recovery.work_answers_of')<{ id: string; chatId: string; isWriting: boolean; userId: string | null }>`
    select m.id, m.chat_id as "chatId", m.status = 'streaming' as "isWriting", case when c.deleted_at is null then c.user_id end as "userId"
    from spec_agent_chat_messages m join spec_agent_chats c on c.org_id = m.org_id and c.id = m.chat_id
    where m.org_id = ${tx.orgId} and m.id = any(${uuidArray([...new Set(pages.map((p) => p.messageId))])}::uuid[])`
  const byId = new Map(answers.map((a) => [a.id, a]))
  // WHL-3: the drafts of a run with a tree are for everybody who reads the run
  const open = await openAnswers(tx, userId, run, answers.map((a) => ({ messageId: a.id, chatId: a.chatId, userId: a.userId })))
  const at = new Map((await tx.named('specs.recovery.work_written_at')<{ id: string; at: Date }>`select id, updated_at as at from recovery_documents where org_id = ${tx.orgId} and run_id = ${run.id}`).map((r) => [r.id, r.at]))
  const waiting = lines.filter((l) => stateOf(l) !== 'decided')
  // a design belongs to the feature that its name begins with, of its own area or of the one whose designs its row writes
  const from = await areasOfDesigns(tx, run.id)
  const features = new Map(pages.flatMap((p) => (p.kind === 'feature' ? [[`${p.areaId}:${designNameOf(p.name)}`, p.id] as const] : [])))
  const all = pages.map((p) => {
    // two that ask the same about this page are one
    const about = waiting.filter((l) => isAbout(l, p) && !(l.main && isAbout(l.main, p)))
    const answer = byId.get(p.messageId)
    const page: RecoveryWrittenPage = {
      id: p.id,
      areaId: p.areaId,
      kind: p.kind,
      title: p.title,
      documentId: p.isGone ? null : p.documentId,
      name: p.name,
      proposal: p.documentId === null ? { messageId: p.messageId, proposalId: p.proposalId } : null,
      state: p.isGone ? 'gone' : p.documentId !== null ? 'taken' : answer?.isWriting ? 'writing' : 'waits',
      mayRead: !p.isGone && (p.documentId !== null || answer?.userId === userId || open.has(p.messageId)),
      of: p.kind === 'system_design' ? (features.get(`${from.get(p.areaId) ?? p.areaId}:${p.name}`) ?? null) : null,
      requirements: p.counts.requirements,
      criteria: p.counts.criteria,
      edges: p.counts.edges,
      differs: about.filter((l) => groupOf(l) === 'differs').length,
      questions: about.filter((l) => groupOf(l) === 'nobody').length,
      writtenAt: (at.get(p.id) ?? run.startedAt!).toISOString(),
    }
    return { ...page, score: Math.max(0, ...about.map((l) => l.weight.score)) }
  })
  const { features: count, designs, requirements, criteria, edges } = writtenOf(pages)
  return {
    mark,
    written: { features: count, designs, requirements, criteria, edges, differs: waiting.filter((l) => groupOf(l) === 'differs').length },
    pages: inNeed(all).slice(0, L.pages).map(({ score: _score, ...page }) => page),
    more: Math.max(0, all.length - L.pages),
  }
}
