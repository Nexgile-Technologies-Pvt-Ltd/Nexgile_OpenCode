/** DPH-5: the rows of a check of depth (migration `depth_checks`): the check, how far it is with each requirement, and the line that its answer shows. */
import type { OrgTx } from '@nexgile/db'
import type { DepthCheck, DepthCheckBegan, DepthCheckReason, DepthCheckState, ModelWord } from '@nexgile/platform-client'
import { countsOfCourses, endedEarly, type AskedQuestion, type RequirementCourse } from '@nexgile/spec-model/depth-course'
import type { DepthSourceKind } from '@nexgile/spec-model/depth-shown'
import type { SourceNote } from '@nexgile/spec-model/depth-sources'
import type { WorkModel } from '../recovery/step-models.ts'
import { notifyAnswer } from '../agent-chat/store.ts'
import { DEPTH_ANSWER_KEY, DEPTH_START_JOB } from './check-queue.ts'
import type { KeptRequirement, StoredCourse } from './check-course.ts'

/** A page of a check: a card of its answer, or a document. */
export interface CheckedPage {
  /** The id of the card's proposal, or of the document. */
  key: string
  documentId: string | null
  title: string
  /** The requirements that are looked at (`lookKey`); null: all of them. */
  look: string[] | null
}

/** What an agent of the check read; the notes and the courses name it by `source:<name>`. */
export interface CheckedSource {
  name: string
  kind: DepthSourceKind
  fileId: string | null
}

/** What a check did, beside what its courses say. */
export interface CheckCounts {
  requirements: number
  pages: number
  added: number
  changed: number
  questions: number
  told: number
  missing: number
  notLooked: number
}

export interface DepthCheckRow {
  id: string
  projectId: string
  messageId: string | null
  documentId: string | null
  began: DepthCheckBegan
  requestedBy: string | null
  state: DepthCheckState
  reason: DepthCheckReason | null
  pages: CheckedPage[]
  agentJobId: string | null
  /** The long run whose answer it looks at. */
  runId: string | null
  /** TIM-3: the model that the word of that run gives to this step; null: the project's quick one. */
  model: WorkModel | null
  maxCostUsd: number
  costUsd: number
  counts: CheckCounts
  sourcesSha: string | null
  sources: CheckedSource[]
  createdAt: Date
  startedAt: Date | null
  endedAt: Date | null
}

export interface CheckedRequirementRow {
  id: string
  checkId: string
  pageKey: string
  documentId: string | null
  anchor: string
  title: string
  textSha: string
  course: StoredCourse
  isDone: boolean
  placedAt: Date | null
  recordedAt: Date | null
}

export const NO_COUNTS: CheckCounts = { requirements: 0, pages: 0, added: 0, changed: 0, questions: 0, told: 0, missing: 0, notLooked: 0 }
export const isOver = (state: DepthCheckState): boolean => state !== 'waiting' && state !== 'working'

const CHECK = (tx: OrgTx) => tx.fragment`
  c.id, c.project_id as "projectId", c.message_id as "messageId", c.document_id as "documentId", c.began, c.requested_by as "requestedBy", c.state, c.reason, c.pages,
  c.agent_job_id as "agentJobId", c.run_id as "runId", c.model, c.max_cost_usd::float8 as "maxCostUsd", c.cost_usd::float8 as "costUsd", c.counts, c.sources_sha as "sourcesSha", c.sources,
  c.created_at as "createdAt", c.started_at as "startedAt", c.ended_at as "endedAt"`
const rowOf = (row: DepthCheckRow): DepthCheckRow => ({ ...row, counts: { ...NO_COUNTS, ...row.counts } })
const json = (value: unknown) => JSON.stringify(value)

type By = { id: string } | { jobId: string } | { messageId: string } | { documentId: string }

/**
 * The newest check with this id, of this job, or of this answer or document by itself. `lock`: its answer is held first, as whoever changes a card
 * holds it before the check, so that nobody waits for the other.
 */
export async function readCheck(tx: OrgTx, by: By, opts: { lock?: boolean } = {}): Promise<DepthCheckRow | null> {
  if (opts.lock) {
    const now = await readCheck(tx, by)
    if (!now) return null
    if (now.messageId !== null) await tx.named('specs.depth_check.hold_answer')`select 1 from spec_agent_chat_messages where org_id = ${tx.orgId} and id = ${now.messageId} for no key update`
    by = { id: now.id }
  }
  const which = 'id' in by ? tx.fragment`c.id = ${by.id}` : 'jobId' in by ? tx.fragment`c.agent_job_id = ${by.jobId}` : 'messageId' in by ? tx.fragment`c.message_id = ${by.messageId}` : tx.fragment`c.document_id = ${by.documentId}`
  const [row] = await tx.named('specs.depth_check.read')<DepthCheckRow>`
    select ${CHECK(tx)} from depth_checks c where c.org_id = ${tx.orgId} and ${which} order by c.created_at desc, c.id desc limit 1 ${opts.lock ? tx.fragment`for no key update` : tx.fragment``}`
  return row ? rowOf(row) : null
}

/** The newest check that looked at this document, whether by itself or as a page of an answer. */
export async function newestCheckOf(tx: OrgTx, documentId: string): Promise<DepthCheckRow | null> {
  const [row] = await tx.named('specs.depth_check.newest')<DepthCheckRow>`
    select ${CHECK(tx)} from depth_checks c
    where c.org_id = ${tx.orgId} and (c.document_id = ${documentId} or c.id in (select r.check_id from depth_check_requirements r where r.org_id = ${tx.orgId} and r.document_id = ${documentId}))
    order by c.created_at desc, c.id desc limit 1`
  return row ? rowOf(row) : null
}

/** A check that waits; null when one of the same answer or document is at work. */
export async function insertCheck(tx: OrgTx, check: Pick<DepthCheckRow, 'id' | 'projectId' | 'messageId' | 'documentId' | 'began' | 'requestedBy' | 'pages' | 'agentJobId' | 'runId' | 'model' | 'maxCostUsd' | 'counts'>, at: Date): Promise<boolean> {
  const rows = await tx.named('specs.depth_check.insert')`
    insert into depth_checks (id, org_id, project_id, message_id, document_id, began, requested_by, pages, agent_job_id, run_id, model, max_cost_usd, counts, created_at)
    values (${check.id}, ${tx.orgId}, ${check.projectId}, ${check.messageId}, ${check.documentId}, ${check.began}, ${check.requestedBy}, ${json(check.pages)}::text::jsonb, ${check.agentJobId}, ${check.runId}, ${check.model && json(check.model)}::text::jsonb, ${check.maxCostUsd}, ${json(check.counts)}::text::jsonb, ${at})
    on conflict do nothing returning id`
  return rows.length > 0
}

export type CheckChange = Partial<Pick<DepthCheckRow, 'state' | 'reason' | 'pages' | 'agentJobId' | 'maxCostUsd' | 'costUsd' | 'counts' | 'sourcesSha' | 'sources' | 'startedAt' | 'endedAt'>>

/** Changes a check whose row the caller holds, and tells the page that shows it. */
export async function changeCheck(tx: OrgTx, check: DepthCheckRow, change: CheckChange): Promise<DepthCheckRow> {
  const next = { ...check, ...change }
  await tx.named('specs.depth_check.change')`
    update depth_checks set state = ${next.state}, reason = ${next.reason}, pages = ${json(next.pages)}::text::jsonb, agent_job_id = ${next.agentJobId}, max_cost_usd = ${next.maxCostUsd}, cost_usd = ${next.costUsd},
      counts = ${json(next.counts)}::text::jsonb, sources_sha = ${next.sourcesSha}, sources = ${json(next.sources)}::text::jsonb, started_at = ${next.startedAt}, ended_at = ${next.endedAt}
    where org_id = ${tx.orgId} and id = ${check.id}`
  await showCheck(tx, next)
  return next
}

/** Puts the line of a check on its answer. */
export async function showCheck(tx: OrgTx, check: DepthCheckRow): Promise<void> {
  if (check.messageId === null) return
  const [row] = await tx.named('specs.depth_check.show')<{ chatId: string; seq: number }>`
    update spec_agent_chat_messages set depth_check = ${json(checkJson(check))}::text::jsonb, seq = seq + 1 where org_id = ${tx.orgId} and id = ${check.messageId}
    returning chat_id as "chatId", seq`
  if (row) await notifyAnswer(tx, row.chatId, check.messageId, row.seq)
}

export const checkJson = (c: DepthCheckRow): DepthCheck => ({
  id: c.id, state: c.state, reason: c.reason, ...c.counts,
  costUsd: isOver(c.state) || c.costUsd > 0 ? Math.round(c.costUsd * 10_000) / 10_000 : null,
  startedAt: (c.startedAt ?? c.createdAt).toISOString(), endedAt: c.endedAt?.toISOString() ?? null,
})

// ── a long run ──────────────────────────────────────────────────────────────

/** A check may always cost this, when the money is there. */
export const CHECK_LEAST_USD = 0.3
/** A check that did not begin by then holds no money any more. */
const BEGINS_WITHIN_MS = 120_000

export interface ChecksOfRun {
  /** At work now. */
  running: number
  /** Asked for by an answer that just ended, and not begun yet; and those that were put off. */
  coming: number
  /** That found no room, because what works in the run held the money (check-start.ts). They begin when some of it ended, however long that takes. */
  putOff: number
  /** What both may cost. */
  reservedUsd: number
}

/**
 * The checks of a run's answers. The end of an answer has the run go on and its pages checked at the same moment: without the ones that come, a run
 * that is first gives all of its money to the next branches. `but`: not the one of this answer, which begins now.
 */
export async function checksOfRun(tx: OrgTx, runId: string, at: Date, but: string | null = null): Promise<ChecksOfRun> {
  const [row] = await tx.named('specs.depth_check.of_run')<ChecksOfRun>`
    with later as (
      select q.last_error is not null as is_put_off from recovery_jobs r join jobs q on q.dedupe_key = ${DEPTH_ANSWER_KEY} || r.message_id::text
      where r.org_id = ${tx.orgId} and r.run_id = ${runId} and r.message_id is distinct from ${but}::uuid and r.finished_at is not null
        and q.org_id = r.org_id and q.kind = ${DEPTH_START_JOB} and q.status in ('queued', 'running', 'failed') and (q.last_error is not null or r.finished_at > ${new Date(at.getTime() - BEGINS_WITHIN_MS)})
        and not exists (select 1 from depth_checks d where d.org_id = r.org_id and d.message_id = r.message_id))
    select count(*)::int as running, coalesce(sum(max_cost_usd), 0)::float8 as "reservedUsd", (select count(*)::int from later) as coming, (select count(*)::int from later where is_put_off) as "putOff"
    from depth_checks where org_id = ${tx.orgId} and run_id = ${runId} and ended_at is null`
  return { ...row!, reservedUsd: row!.reservedUsd + row!.coming * CHECK_LEAST_USD }
}

/** What checks of a run cost that ended since it was asked last: it is told once. The caller holds the run. */
export async function takeCostOfRun(tx: OrgTx, runId: string): Promise<number> {
  const rows = await tx.named('specs.depth_check.cost_of_run')<{ costUsd: number }>`
    update depth_checks set is_counted = true where org_id = ${tx.orgId} and run_id = ${runId} and ended_at is not null and not is_counted returning cost_usd::float8 as "costUsd"`
  return rows.reduce((n, r) => n + r.costUsd, 0)
}

/** What the checks of a run that went to their end cost, and how many requirements they looked at, by the word of their models. */
export const lookedAt = (tx: OrgTx, runId: string): Promise<Array<{ word: ModelWord | null; count: number; costUsd: number }>> =>
  tx.named('specs.depth_check.looked_at')<{ word: ModelWord | null; count: number; costUsd: number }>`
    select model ->> 'word' as word, coalesce(sum((counts ->> 'requirements')::int), 0)::int as count, coalesce(sum(cost_usd), 0)::float8 as "costUsd" from depth_checks
    where org_id = ${tx.orgId} and run_id = ${runId} and state = 'done' group by 1`

// ── what one reading of the sources found ───────────────────────────────────

/** Notes from which an answer was left out hold for the checks of their own run: each of those would read everything again, and take all of it for its own pages. */
const NOTES_FOR = (tx: OrgTx, runId: string | null) => tx.fragment`notes -> 'list' is not null and (notes -> 'hasHole' is null or run_id = ${runId}::uuid)`

export async function notesOf(tx: OrgTx, check: Pick<DepthCheckRow, 'projectId' | 'runId'>, sourcesSha: string): Promise<SourceNote[] | null> {
  const [row] = await tx.named('specs.depth_check.notes')<{ notes: { list: SourceNote[] } }>`
    select notes from depth_checks where org_id = ${tx.orgId} and project_id = ${check.projectId} and sources_sha = ${sourcesSha} and ${NOTES_FOR(tx, check.runId)}
    order by (notes -> 'hasHole') is null desc, created_at desc limit 1`
  return row?.notes.list ?? null
}

/** Whoever began to read this long ago and has said nothing since does not read any more: its program is gone. */
export const READING_MS = 90_000

/**
 * The notes of these sources, or whose turn it is to make them. A meeting is taken over page by page, and each page is looked at by itself: of the
 * checks that begin at the same moment one reads the sources, and the others wait for what it finds.
 */
export async function turnToRead(tx: OrgTx, check: Pick<DepthCheckRow, 'id' | 'projectId' | 'runId'>, sourcesSha: string, at: Date): Promise<{ notes: SourceNote[] } | 'read' | 'wait'> {
  await tx.named('specs.depth_check.reading_lock')`select pg_advisory_xact_lock(hashtextextended(${`depth_notes:${tx.orgId}:${check.projectId}:${sourcesSha}`}, 0))`
  const notes = await notesOf(tx, check, sourcesSha)
  if (notes) return { notes }
  const others = await tx.named('specs.depth_check.others_read')`
    select 1 from depth_checks where org_id = ${tx.orgId} and project_id = ${check.projectId} and sources_sha = ${sourcesSha} and id <> ${check.id} and state = 'working'
      and (notes ->> 'readingSince')::timestamptz > ${new Date(at.getTime() - READING_MS)} limit 1`
  if (others.length > 0) return 'wait'
  await tx.named('specs.depth_check.reads')`update depth_checks set notes = ${json({ readingSince: at.toISOString() })}::text::jsonb where org_id = ${tx.orgId} and id = ${check.id}`
  return 'read'
}

/** Nothing is kept that is not worth it, and somebody else may read: when nobody answered, and outside of a run also when an answer was left out. */
export async function writeNotes(tx: OrgTx, check: Pick<DepthCheckRow, 'id' | 'runId'>, notes: readonly SourceNote[] | null, isWhole: boolean): Promise<void> {
  const kept = notes && (isWhole ? { list: notes } : check.runId && { list: notes, hasHole: true })
  await tx.named('specs.depth_check.write_notes')`update depth_checks set notes = ${kept ? json(kept) : null}::text::jsonb where org_id = ${tx.orgId} and id = ${check.id}`
}

/** What the notes of a row hold beside the list: for each run whose checks used them, the feature of each note, or since when a check says it. */
interface NotesOfRuns {
  list: SourceNote[]
  hasHole?: true
  shared?: Record<string, { of: Array<string | null> } | { since: string }>
}

/**
 * WHL-7: which feature of the run settles each of these notes, or whose turn it is to say it. The checks of a run begin at about the same moment: one of
 * them says it for all (`of` null), and the others wait. It stands beside the notes that it is about, because their numbers mean nothing elsewhere.
 */
export async function turnToShare(tx: OrgTx, check: Pick<DepthCheckRow, 'projectId' | 'runId'>, sourcesSha: string, at: Date): Promise<{ notes: SourceNote[]; of: Array<string | null> | null } | 'nowhere' | 'wait'> {
  const runId = check.runId!
  await tx.named('specs.depth_check.sharing_lock')`select pg_advisory_xact_lock(hashtextextended(${`depth_shared:${tx.orgId}:${runId}:${sourcesSha}`}, 0))`
  const rows = await tx.named('specs.depth_check.shared')<{ id: string; notes: NotesOfRuns }>`
    select id, notes from depth_checks where org_id = ${tx.orgId} and project_id = ${check.projectId} and sources_sha = ${sourcesSha} and ${NOTES_FOR(tx, runId)}
    order by (notes -> 'shared' -> ${runId}::text) is null, created_at desc limit 1`
  const row = rows[0]
  // nobody answered when they were read: each check has notes of its own
  if (!row) return 'nowhere'
  const said = row.notes.shared?.[runId]
  if (said && 'of' in said) return { notes: row.notes.list, of: said.of }
  if (said && Date.parse(said.since) > at.getTime() - READING_MS) return 'wait'
  await writeShared(tx, row.id, runId, { since: at.toISOString() })
  return { notes: row.notes.list, of: null }
}

const writeShared = (tx: OrgTx, id: string, runId: string, said: NonNullable<NotesOfRuns['shared']>[string] | null) =>
  tx.named('specs.depth_check.write_shared')`
    update depth_checks set notes = notes || jsonb_build_object('shared', coalesce(notes -> 'shared', '{}'::jsonb) - ${runId}::text || ${json(said ? { [runId]: said } : {})}::text::jsonb)
    where org_id = ${tx.orgId} and id = ${id}`

/** Null: nobody said it, and the next check may. */
export async function keepShared(tx: OrgTx, check: Pick<DepthCheckRow, 'projectId' | 'runId'>, sourcesSha: string, of: ReadonlyArray<string | null> | null): Promise<void> {
  const [row] = await tx.named('specs.depth_check.sharing')<{ id: string }>`
    select id from depth_checks where org_id = ${tx.orgId} and project_id = ${check.projectId} and sources_sha = ${sourcesSha} and notes -> 'shared' -> ${check.runId!}::text is not null limit 1 for no key update`
  if (row) await writeShared(tx, row.id, check.runId!, of && { of: [...of] })
}

// ── the requirements ────────────────────────────────────────────────────────

const REQUIREMENT = (tx: OrgTx) => tx.fragment`
  r.id, r.check_id as "checkId", r.page_key as "pageKey", r.document_id as "documentId", r.anchor, r.title, r.text_sha as "textSha", r.course, r.is_done as "isDone", r.placed_at as "placedAt", r.recorded_at as "recordedAt"`

export async function requirementsOf(tx: OrgTx, checkId: string): Promise<CheckedRequirementRow[]> {
  return tx.named('specs.depth_check.requirements')<CheckedRequirementRow>`
    select ${REQUIREMENT(tx)} from depth_check_requirements r where r.org_id = ${tx.orgId} and r.check_id = ${checkId} order by r.page_key, r.position`
}

/**
 * What was said last of requirements with these words, on any document of the project and on the cards of this person: a chat is personal. With
 * `sourcesSha`, only beside these sources.
 */
export async function knownOf(tx: OrgTx, { projectId, userId, sourcesSha }: { projectId: string; userId: string; sourcesSha: string | null }, textShas: readonly string[]): Promise<Map<string, CheckedRequirementRow>> {
  if (textShas.length === 0) return new Map()
  const rows = await tx.named('specs.depth_check.known')<CheckedRequirementRow>`
    select distinct on (r.text_sha) ${REQUIREMENT(tx)} from depth_check_requirements r
      join depth_checks c on c.org_id = r.org_id and c.id = r.check_id and (${sourcesSha}::text is null or c.sources_sha = ${sourcesSha}) and (r.document_id is not null or c.requested_by = ${userId})
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.is_done and r.text_sha in (select jsonb_array_elements_text((${{ v: [...textShas] }}::jsonb) -> 'v'))
    order by r.text_sha, r.updated_at desc`
  return new Map(rows.map((r) => [r.textSha, r]))
}

/** The requirements of one page in place of what was kept of it. */
export async function keepRequirements(tx: OrgTx, check: DepthCheckRow, page: CheckedPage, some: readonly KeptRequirement[], at: Date): Promise<void> {
  await tx.named('specs.depth_check.forget')`delete from depth_check_requirements where org_id = ${tx.orgId} and check_id = ${check.id} and page_key = ${page.key}`
  if (some.length === 0) return
  const rows = some.map((r, position) => ({ id: Bun.randomUUIDv7(), position, anchor: r.anchor, title: [...r.title].slice(0, 1_000).join(''), textSha: r.textSha, course: r.course, isDone: r.isDone }))
  await tx.named('specs.depth_check.keep')`
    insert into depth_check_requirements (id, org_id, project_id, check_id, message_id, document_id, page_key, position, anchor, title, text_sha, course, is_done, created_at, updated_at)
    select c.id, ${tx.orgId}, ${check.projectId}, ${check.id}, ${check.messageId}, ${page.documentId}, ${page.key}, c.position, c.anchor, c.title, c."textSha", c.course, c."isDone", ${at}, ${at}
    from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v') as c(id uuid, position integer, anchor text, title text, "textSha" text, course jsonb, "isDone" boolean)`
}

/** A check that ends in the middle: each requirement that was not through says what nobody looked at. */
export async function endRequirements(tx: OrgTx, checkId: string, at: Date): Promise<void> {
  const open = (await requirementsOf(tx, checkId)).filter((r) => !r.isDone)
  if (open.length === 0) return
  await tx.named('specs.depth_check.end_requirements')`
    update depth_check_requirements r set course = c.course, is_done = true, updated_at = ${at}
    from jsonb_to_recordset((${{ v: open.map((r) => ({ id: r.id, course: endedEarly(r.course) })) }}::jsonb) -> 'v') as c(id uuid, course jsonb) where r.org_id = ${tx.orgId} and r.id = c.id`
}

/** Every question of these courses once, with what it is about. */
export interface QuestionOf {
  question: AskedQuestion
  /** The requirement that it was asked for first. */
  row: number
  cases: Array<{ row: number; caseId: string }>
  findings: Array<{ row: number; index: number }>
}

/** Where a reader says that the answer to a question stands, when it gives no other reason: with a question that the two did not agree on. */
export function sourceOfQuestion(q: Pick<QuestionOf, 'cases'>, courses: ReadonlyArray<{ course: RequirementCourse }>): { where: string; words: string } | null {
  for (const { row, caseId } of q.cases) {
    const { source } = courses[row]!.course.cases[caseId]!
    if (source) return source
  }
  return null
}

export function questionsOf(courses: ReadonlyArray<{ course: RequirementCourse }>): QuestionOf[] {
  const out = new Map<string, QuestionOf>()
  // two that were asked in different answers may have the same key: the words decide
  const at = (question: AskedQuestion, row: number) => {
    const key = `${question.key}\n${question.question}`
    const there = out.get(key) ?? { question, row, cases: [], findings: [] }
    out.set(key, there)
    return there
  }
  courses.forEach(({ course }, row) => {
    for (const [caseId, c] of Object.entries(course.cases)) if (c.is === 'question' && c.question) at(c.question, row).cases.push({ row, caseId })
    course.findings.forEach((f, index) => {
      if (f.is === 'question' && f.question) at(f.question, row).findings.push({ row, index })
    })
  })
  return [...out.values()]
}

export function countsOf(rows: ReadonlyArray<Pick<CheckedRequirementRow, 'course' | 'pageKey'>>, pages: number, added: number): CheckCounts {
  const n = countsOfCourses(rows.map((r) => r.course))
  const questions = [...Map.groupBy(rows, (r) => r.pageKey).values()].reduce((sum, some) => sum + questionsOf(some).length, 0)
  const told = rows.reduce((sum, r) => sum + r.course.findings.filter((f) => f.is === 'told').length, 0)
  return { requirements: rows.length, pages, added, changed: n.changed, questions, told, missing: n.missing, notLooked: n.notLooked }
}

// ── the document that a card became ─────────────────────────────────────────

/** A person took a card over: what the check says of it belongs to the document now. True when its questions can go there: the check is over. */
export async function moveToDocument(tx: OrgTx, at: { messageId: string; proposalId: string; documentId: string }): Promise<boolean> {
  const rows = await tx.named('specs.depth_check.taken_over')`
    update depth_check_requirements set document_id = ${at.documentId} where org_id = ${tx.orgId} and message_id = ${at.messageId} and page_key = ${at.proposalId} returning id`
  const check = await readCheck(tx, { messageId: at.messageId }, { lock: true })
  // at work: it goes on in the document
  if (check?.pages.some((p) => p.key === at.proposalId)) await changeCheck(tx, check, { pages: check.pages.map((p) => (p.key === at.proposalId ? { ...p, documentId: at.documentId } : p)) })
  return rows.length > 0 && (check === null || isOver(check.state))
}

/** What was said of these words. Its comments stand in the document in which they were made, and in no other one. */
export function courseFor(row: Pick<CheckedRequirementRow, 'course' | 'documentId'>, documentId: string | null): RequirementCourse {
  if (row.documentId !== null && row.documentId === documentId) return row.course
  return {
    ...row.course,
    cases: Object.fromEntries(Object.entries(row.course.cases).map(([id, { question, ...c }]) => [id, { ...c, question: question && withoutThread(question) }])),
    findings: row.course.findings.map((f) => withoutThread({ ...f, question: f.question && withoutThread(f.question) })),
  }
}

function withoutThread<T extends { threadId?: string }>(one: T): T {
  const { threadId: _threadId, ...rest } = one
  return rest as T
}

/** BIG-3: the page was taken back and its card waits again: what the check says of it belongs to the card, as if nobody had taken it over. */
export async function pageLeftDocument(tx: OrgTx, documentId: string): Promise<void> {
  const rows = await tx.named('specs.depth_check.left_document')<{ id: string; checkId: string; course: CheckedRequirementRow['course'] }>`
    update depth_check_requirements set document_id = null, placed_at = null, recorded_at = null where org_id = ${tx.orgId} and document_id = ${documentId} and message_id is not null returning id, check_id as "checkId", course`
  // its comments went with the page: taken over once more, it gets them anew
  await writeCourses(tx, rows.map((r) => ({ id: r.id, course: courseFor({ course: r.course, documentId }, null) })))
  for (const checkId of new Set(rows.map((r) => r.checkId))) {
    const check = await readCheck(tx, { id: checkId }, { lock: true })
    if (check) await changeCheck(tx, check, { pages: check.pages.map((p) => (p.documentId === documentId ? { ...p, documentId: null } : p)) })
  }
}

/** What was said of a document's requirements and is not in the document yet, the newest of each. */
export async function toPlace(tx: OrgTx, documentId: string): Promise<CheckedRequirementRow[]> {
  return tx.named('specs.depth_check.to_place')<CheckedRequirementRow>`
    select ${REQUIREMENT(tx)} from depth_check_requirements r join depth_checks c on c.org_id = r.org_id and c.id = r.check_id
    where r.org_id = ${tx.orgId} and r.document_id = ${documentId} and r.is_done and c.ended_at is not null and (r.placed_at is null or r.recorded_at is null)
      and not exists (select 1 from depth_check_requirements n where n.org_id = r.org_id and n.document_id = r.document_id and n.title = r.title and n.is_done and n.updated_at > r.updated_at)
    order by c.created_at, r.page_key, r.position`
}

/** Keeps where the questions and findings of a requirement stand now. */
export async function writeCourses(tx: OrgTx, rows: ReadonlyArray<{ id: string; course: StoredCourse }>): Promise<void> {
  if (rows.length === 0) return
  await tx.named('specs.depth_check.write_courses')`
    update depth_check_requirements r set course = c.course from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v') as c(id uuid, course jsonb) where r.org_id = ${tx.orgId} and r.id = c.id`
}

export async function setPlaced(tx: OrgTx, ids: readonly string[], what: 'placed' | 'recorded', at: Date): Promise<void> {
  if (ids.length === 0) return
  await tx.named('specs.depth_check.placed')`
    update depth_check_requirements set placed_at = case when ${what} = 'placed' then ${at}::timestamptz else placed_at end, recorded_at = case when ${what} = 'recorded' then ${at}::timestamptz else recorded_at end
    where org_id = ${tx.orgId} and id = any(${`{${ids.join(',')}}`}::uuid[])`
}
