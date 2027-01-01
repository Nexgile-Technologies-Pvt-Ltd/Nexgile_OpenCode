/**
 * NXT-2: a question that several models answer, as it is kept, and the line of it that its chat shows.
 *
 * What was said is written down as soon as it is said (`Course`), so another program goes on with what is there and pays for nothing twice.
 * Whoever writes holds the chat, then the answer, then this row, as whatever ends an answer does.
 */
import type { OrgTx } from '@nexgile/db'
import type { AgentChatModelChoice, SeveralAnswerKey, SeveralAnswersLine, SeveralAnswersReason, SeveralAnswersState, SeveralAnswersStep } from '@nexgile/platform-client'
import type { Judgement, OneAnswer, SeveralResult } from '@nexgile/spec-model/several-answers'
import { lockMessageAndChat, notifyAnswer, type AgentChatMessageRow } from '../agent-chat/store.ts'

export interface AskedModel extends AgentChatModelChoice {
  key: SeveralAnswerKey
  connectionName: string
}

/** Something that all of them read, and the link that stands for it in a text (`[doc:…]`). */
export interface KeptSource {
  key: string
  name: string
  marker: string | null
  /** The question or one of the sources has the key as a word of its own (S3 for a store of files): only in square brackets it is this source. */
  isWord?: true
}

/** What one model said, and what it cost. `said` null: nothing usable, and why. */
export interface Said<T> {
  said: T | null
  reason: SeveralAnswersReason | null
  costUsd: number
}

export interface Course {
  answers: Partial<Record<SeveralAnswerKey, Said<OneAnswer>>>
  judgements: Partial<Record<SeveralAnswerKey, Said<Judgement>>>
  /** Null until somebody was asked for it. */
  result: Said<SeveralResult> | null
}

export interface SeveralRow {
  id: string
  projectId: string
  messageId: string
  questionId: string
  chatId: string
  requestedBy: string | null
  state: SeveralAnswersState
  reason: SeveralAnswersReason | null
  models: AskedModel[]
  agentJobId: string | null
  countedUsd: number | null
  namedUsd: number | null
  maxCostUsd: number
  /** While it works, what was paid for work that began anew; once it is over, all of it. */
  costUsd: number
  sourcesSha: string | null
  sources: { list: KeptSource[]; leftOut: number }
  course: Course
  createdAt: Date
  startedAt: Date | null
  endedAt: Date | null
}

export const NOTHING_SAID: Course = { answers: {}, judgements: {}, result: null }
export const isOver = (state: SeveralAnswersState): boolean => state !== 'waiting' && state !== 'working'

const json = (value: unknown) => JSON.stringify(value)
const usd = (n: number): number => Math.round(n * 10_000) / 10_000

type RawRow = Omit<SeveralRow, 'sources' | 'course'> & { sources: Partial<SeveralRow['sources']>; course: Partial<Course> }

const COLUMNS = (tx: OrgTx) => tx.fragment`
  a.id, a.project_id as "projectId", a.message_id as "messageId", a.question_id as "questionId", m.chat_id as "chatId", a.requested_by as "requestedBy", a.state, a.reason, a.models, a.agent_job_id as "agentJobId",
  a.counted_usd::float8 as "countedUsd", a.named_usd::float8 as "namedUsd", a.max_cost_usd::float8 as "maxCostUsd", a.cost_usd::float8 as "costUsd", a.sources_sha as "sourcesSha", a.sources, a.course,
  a.created_at as "createdAt", a.started_at as "startedAt", a.ended_at as "endedAt"`

type By = { id: string } | { jobId: string } | { messageId: string }

/** `lock`: this row alone; for a change take `heldRow`. */
export async function readSeveral(tx: OrgTx, by: By, { lock = false }: { lock?: boolean } = {}): Promise<SeveralRow | null> {
  const which = 'id' in by ? tx.fragment`a.id = ${by.id}` : 'jobId' in by ? tx.fragment`a.agent_job_id = ${by.jobId}` : tx.fragment`a.message_id = ${by.messageId}`
  const [row] = await tx.named('specs.several_answers.read')<RawRow>`
    select ${COLUMNS(tx)} from several_answers a join spec_agent_chat_messages m on m.org_id = a.org_id and m.id = a.message_id
    where a.org_id = ${tx.orgId} and ${which} ${lock ? tx.fragment`for update of a` : tx.fragment``}`
  return row ? { ...row, sources: { list: row.sources.list ?? [], leftOut: row.sources.leftOut ?? 0 }, course: { ...NOTHING_SAID, ...row.course } } : null
}

/** The row with its chat and its answer held, in the order in which everybody holds them. */
export async function heldRow(tx: OrgTx, by: By): Promise<{ row: SeveralRow; message: AgentChatMessageRow } | null> {
  const seen = await readSeveral(tx, by)
  const message = seen && (await lockMessageAndChat(tx, seen.messageId))
  const row = message && (await readSeveral(tx, { id: seen.id }, { lock: true }))
  return row ? { row, message } : null
}

export async function insertSeveral(tx: OrgTx, row: Pick<SeveralRow, 'id' | 'projectId' | 'messageId' | 'questionId' | 'requestedBy' | 'models' | 'agentJobId' | 'countedUsd' | 'namedUsd' | 'maxCostUsd'>, at: Date): Promise<void> {
  await tx.named('specs.several_answers.insert')`
    insert into several_answers (id, org_id, project_id, message_id, question_id, requested_by, models, agent_job_id, counted_usd, named_usd, max_cost_usd, created_at)
    values (${row.id}, ${tx.orgId}, ${row.projectId}, ${row.messageId}, ${row.questionId}, ${row.requestedBy}, ${json(row.models)}::text::jsonb, ${row.agentJobId}, ${row.countedUsd}, ${row.namedUsd}, ${row.maxCostUsd}, ${at})`
  await show(tx, (await readSeveral(tx, { id: row.id }))!)
}

export type SeveralChange = Partial<Pick<SeveralRow, 'state' | 'reason' | 'costUsd' | 'sourcesSha' | 'sources' | 'course' | 'startedAt' | 'endedAt'>>

/** Changes a row that the caller holds, and tells the page that shows it. */
export async function changeSeveral(tx: OrgTx, row: SeveralRow, change: SeveralChange): Promise<SeveralRow> {
  const next = { ...row, ...change }
  await tx.named('specs.several_answers.change')`
    update several_answers set state = ${next.state}, reason = ${next.reason}, cost_usd = ${next.costUsd}, sources_sha = ${next.sourcesSha}, sources = ${json(next.sources)}::text::jsonb,
      course = ${json(next.course)}::text::jsonb, started_at = ${next.startedAt}, ended_at = ${next.endedAt}
    where org_id = ${tx.orgId} and id = ${row.id}`
  await show(tx, next)
  return next
}

async function show(tx: OrgTx, row: SeveralRow): Promise<void> {
  const [now] = await tx.named('specs.several_answers.show')<{ seq: number }>`
    update spec_agent_chat_messages set several_answers = ${json(lineOf(row))}::text::jsonb, seq = seq + 1 where org_id = ${tx.orgId} and id = ${row.messageId} returning seq`
  if (now) await notifyAnswer(tx, row.chatId, row.messageId, now.seq)
}

/** What the job cost until now: its models are paid for whatever became of their answers. */
export async function costOfJob(tx: OrgTx, row: Pick<SeveralRow, 'agentJobId'>): Promise<number> {
  const [job] = row.agentJobId === null ? [] : await tx.named('specs.several_answers.job_cost')<{ costUsd: number | null }>`select cost_usd::float8 as "costUsd" from agent_jobs where org_id = ${tx.orgId} and id = ${row.agentJobId}`
  return job?.costUsd ?? 0
}

/** What was paid until now, as far as it is known here: what the last step cost comes with its end. */
export const paidIn = ({ answers, judgements, result }: Course): number =>
  [...Object.values(answers), ...Object.values(judgements), ...(result ? [result] : [])].reduce((sum, s) => sum + s.costUsd, 0)

/** The models that answered, in their order. */
export const answeredOf = ({ models, course }: Pick<SeveralRow, 'models' | 'course'>): SeveralAnswerKey[] => models.flatMap((m) => (course.answers[m.key]?.said ? [m.key] : []))

export function stepOf(row: Pick<SeveralRow, 'models' | 'course'>): SeveralAnswersStep {
  if (row.models.some((m) => !row.course.answers[m.key])) return 'answering'
  return answeredOf(row).some((key) => !row.course.judgements[key]) ? 'judging' : 'joining'
}

export const lineOf = (row: SeveralRow): SeveralAnswersLine => {
  const cost = isOver(row.state) ? row.costUsd : row.costUsd + paidIn(row.course)
  return {
    id: row.id, state: row.state, reason: row.reason, step: stepOf(row), models: row.models.length, answered: answeredOf(row).length,
    failed: row.models.filter((m) => row.course.answers[m.key]?.said === null).length, judged: Object.values(row.course.judgements).filter((j) => j.said !== null).length,
    namedUsd: row.namedUsd, costUsd: isOver(row.state) || cost > 0 ? usd(cost) : null,
    startedAt: (row.startedAt ?? row.createdAt).toISOString(), endedAt: row.endedAt?.toISOString() ?? null,
  }
}
