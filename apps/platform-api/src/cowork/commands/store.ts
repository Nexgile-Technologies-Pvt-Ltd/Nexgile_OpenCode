/** The rows of the commands that people write in comments, and what is set for a repository (DOR-9, migration 0739). */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import type { PullRequestHost } from '@nexgile/platform-client'
import type { ReviewRepositoryRow } from '../../review/store.ts'
import type { CommandKind } from './read.ts'

/** Where a comment stands at GitHub, which numbers each kind for itself: below the pull request, beside its code, or as the text of a review. Every other host has `talk` alone. */
export const COMMENT_PLACES = ['talk', 'line', 'review'] as const
export type CommentPlace = (typeof COMMENT_PLACES)[number]

/** A repository with all that the hosts' parts ask of one, and what is set for its commands. */
export interface CommandRepository extends Pick<ReviewRepositoryRow, 'missingFor' | 'missingRight' | 'isPrivate'> {
  id: string
  installationId: string
  provider: PullRequestHost
  fullName: string
  cloneUrl: string
  defaultBranch: string | null
  htmlUrl: string
  baseUrl: string
  isRelayed: boolean
  /** Whether pull requests of it are reviewed by themselves. */
  isReviewed: boolean
  /** Whether a command in a comment counts. */
  isOn: boolean
  /** US dollars for one command; null: what any thread from outside gets. */
  budgetUsd: number | null
  /** The person for whom a command of somebody works whom the organisation does not know. */
  actsFor: string | null
}

export const COMMAND_PROVIDERS = ['github', 'gitlab', 'azure_devops', 'bitbucket'] as const

/** Null: it was taken away, or is on a host without pull requests. */
export async function commandRepository(tx: OrgTx, id: string, gitHubUrl: string): Promise<CommandRepository | null> {
  const rows = await tx.named('comment_commands.repository')<CommandRepository>`
    select r.id, r.installation_id as "installationId", r.provider, r.full_name as "fullName", r.clone_url as "cloneUrl", r.default_branch as "defaultBranch", coalesce(r.html_url, '') as "htmlUrl", r.private as "isPrivate",
      rtrim(case when r.provider = 'github' then ${gitHubUrl}::text else c.base_url end, '/') as "baseUrl", c.relay_source is not null as "isRelayed",
      coalesce(v.is_on, false) as "isReviewed", v.missing_right as "missingRight", v.missing_for as "missingFor",
      coalesce(s.is_on, true) as "isOn", s.budget_usd::float8 as "budgetUsd", s.acts_for as "actsFor"
    from repositories r
    join git_installations i on i.org_id = r.org_id and i.id = r.installation_id and i.removed_at is null
    left join git_token_credentials c on c.org_id = r.org_id and c.installation_id = r.installation_id and r.provider <> 'github'
    left join review_repositories v on v.org_id = r.org_id and v.repository_id = r.id
    left join comment_command_repositories s on s.org_id = r.org_id and s.repository_id = r.id
    where r.org_id = ${tx.orgId} and r.id = ${id} and r.removed_at is null and r.provider in ('github', 'gitlab', 'azure_devops', 'bitbucket') and (r.provider = 'github' or c.base_url is not null)`
  return rows[0] ? { ...rows[0] } : null
}

export interface CommandRow {
  id: string
  repositoryId: string
  prNumber: number
  place: CommentPlace
  commentId: number
  /** The first comment of the conversation, when it is not the first one itself. */
  conversation: number | null
  command: CommandKind
  threadId: string | null
  answerId: number | null
  /** A digest of what our answer says now. */
  shown: string | null
}

const COLUMNS = (tx: OrgTx) => tx.fragment`
  id, repository_id as "repositoryId", pr_number as "prNumber", place, comment_id::float8 as "commentId", conversation::float8 as conversation, command, thread_id as "threadId", answer_id::float8 as "answerId", shown`

export async function readCommand(tx: OrgTx, id: string): Promise<CommandRow | null> {
  const rows = await tx.named('comment_commands.get')<CommandRow>`select ${COLUMNS(tx)} from comment_commands where org_id = ${tx.orgId} and id = ${id}`
  return rows[0] ?? null
}

/** The row of a comment; the first who comes makes it. */
export async function commandOf(tx: OrgTx, c: Pick<CommandRow, 'repositoryId' | 'prNumber' | 'place' | 'commentId' | 'conversation' | 'command'>, at: Date): Promise<CommandRow> {
  await tx.named('comment_commands.insert')`
    insert into comment_commands (id, org_id, repository_id, pr_number, place, comment_id, conversation, command, created_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${c.repositoryId}, ${c.prNumber}, ${c.place}, ${c.commentId}, ${c.conversation}, ${c.command}, ${at})
    on conflict (org_id, repository_id, pr_number, place, comment_id) do nothing`
  const rows = await tx.named('comment_commands.of_comment')<CommandRow>`
    select ${COLUMNS(tx)} from comment_commands where org_id = ${tx.orgId} and repository_id = ${c.repositoryId} and pr_number = ${c.prNumber} and place = ${c.place} and comment_id = ${c.commentId}`
  if (!rows[0]) throw new Error('comment_commands: the insert returned no row')
  return rows[0]
}

export async function noteThread(tx: OrgTx, id: string, threadId: string): Promise<void> {
  await tx.named('comment_commands.note_thread')`update comment_commands set thread_id = ${threadId} where org_id = ${tx.orgId} and id = ${id}`
}
export async function noteAnswer(tx: OrgTx, id: string, answer: { answerId: number | null; shown: string }): Promise<void> {
  await tx.named('comment_commands.note_answer')`update comment_commands set answer_id = coalesce(${answer.answerId}, answer_id), shown = ${answer.shown} where org_id = ${tx.orgId} and id = ${id}`
}

export async function commandsOfThread(tx: OrgTx, threadId: string): Promise<string[]> {
  return (await tx.named('comment_commands.of_thread')<{ id: string }>`select id from comment_commands where org_id = ${tx.orgId} and thread_id = ${threadId}`).map((r) => r.id)
}

/** The threads that commands on a pull request started and that have no end yet, the oldest first; `conversation`: only those of this one. */
export async function threadsAtWork(tx: OrgTx, at: { repositoryId: string; prNumber: number; conversation: { place: CommentPlace; first: number } | null }): Promise<string[]> {
  const rows = await tx.named('comment_commands.at_work')<{ id: string }>`
    select t.id from comment_commands c join cowork_threads t on t.org_id = c.org_id and t.id = c.thread_id
    where c.org_id = ${tx.orgId} and c.repository_id = ${at.repositoryId} and c.pr_number = ${at.prNumber} and t.state not in ('finished', 'failed', 'stopped')
      and (${at.conversation?.first ?? null}::bigint is null or (c.place = ${at.conversation?.place ?? null} and coalesce(c.conversation, c.comment_id) = ${at.conversation?.first ?? null}))
    order by c.created_at, c.id limit 100`
  return rows.map((r) => r.id)
}

/** Whether a comment beside a line is one of the automatic review's findings, where `/nexgile fix` is the review's own (review/fix-command.ts). */
export async function isFinding(tx: OrgTx, repositoryId: string, prNumber: number, commentId: number): Promise<boolean> {
  const rows = await tx.named('comment_commands.finding')<{ id: string }>`
    select id from pull_request_review_findings where org_id = ${tx.orgId} and repository_id = ${repositoryId} and pr_number = ${prNumber} and comment_id = ${commentId} limit 1`
  return rows.length > 0
}

// ── jobs ────────────────────────────────────────────────────────────────────

export const COMMAND_JOB = 'cowork.comment_command'
export const SHOW_JOB = 'cowork.comment_command_show'
export const OVER_JOB = 'cowork.comment_command_over'
export const COMMAND_MAX_ATTEMPTS = 8
export const SHOW_MAX_ATTEMPTS = 8
export const OVER_MAX_ATTEMPTS = 6

export interface CommandPayload {
  repositoryId: string
  prNumber: number
  place: CommentPlace
  commentId: number
  /** What it said when its host told of it (`saidThen`). */
  said?: string | undefined
}

/** A comment is read once, however often its host tells of it. */
export async function enqueueCommand(env: { db: Db }, orgId: string, payload: CommandPayload): Promise<void> {
  await createJobQueue(env.db).enqueue({ kind: COMMAND_JOB, orgId, payload: { ...payload }, dedupeKey: `comment-command:${payload.repositoryId}:${payload.prNumber}:${payload.place}:${payload.commentId}`, maxAttempts: COMMAND_MAX_ATTEMPTS })
}

/** A host told that the pull request is closed or merged, by this message. */
export interface OverPayload {
  repositoryId: string
  prNumber: number
  deliveryId: string
}

export async function enqueueOver(env: { db: Db }, orgId: string, payload: OverPayload): Promise<void> {
  await createJobQueue(env.db).enqueue({ kind: OVER_JOB, orgId, payload: { ...payload }, dedupeKey: `comment-command-over:${payload.repositoryId}:${payload.prNumber}:${payload.deliveryId}`.slice(0, 300), maxAttempts: OVER_MAX_ATTEMPTS })
}

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('the answer to a command is enqueued in the transaction of the change only')
    },
  }),
)
export async function enqueueShow(tx: OrgTx, commandId: string, tag: string): Promise<void> {
  await IN_TX.enqueue({ kind: SHOW_JOB, payload: { commandId }, dedupeKey: `comment-command-show:${commandId}:${tag}`, maxAttempts: SHOW_MAX_ATTEMPTS }, tx)
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isId = (v: unknown): v is string => typeof v === 'string' && UUID.test(v)
const isNumber = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 1

export function payloadOf(p: Record<string, unknown>): CommandPayload | null {
  const { repositoryId, prNumber, place, commentId, said } = p
  return isId(repositoryId) && isNumber(prNumber) && isNumber(commentId) && (COMMENT_PLACES as readonly unknown[]).includes(place) ? { repositoryId, prNumber, place: place as CommentPlace, commentId, ...(typeof said === 'string' ? { said } : {}) } : null
}
