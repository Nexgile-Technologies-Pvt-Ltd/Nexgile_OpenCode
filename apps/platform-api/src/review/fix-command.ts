/**
 * `/nexgile fix` in the conversation under a finding of the automatic review (PRQ-1): the finding goes to an agent (fix.ts), for the person of the
 * organisation who wrote it. What stands after the words, or below them, goes along as theirs.
 *
 * - `review.fix_command`: one comment. The delivery only says that there is one (webhooks.ts); its text, its writer and what they may do are asked of
 *   the host. Who may not write to the repository gets no answer: on a public one that is everybody. Who may gets one answer in the conversation, the
 *   work or one line that says why not. Their account on the host must be linked in Nexgile, because the thread has the rights of a person.
 * - `review.fix_show`: that answer says how the thread stands now. It reads the row when it runs, so one that comes late or twice changes nothing.
 *
 * Payloads are ids; logs never hold a text or a login.
 */
import { createJobQueue, type Db } from '@nexgile/db'
import { roleAllows } from '@nexgile/platform-client'
import { ApiError } from '../http/errors.ts'
import type { JobContext, JobRegistry } from '../jobs/registry.ts'
import { RetryJobAt } from '../jobs/registry.ts'
import { GIT_ACCOUNTS_PATH } from '../modules/git/github/identity-link.ts'
import { personOfGitHubAccount } from '../modules/git/github/person-of-account.ts'
import type { ReviewEnv } from './env.ts'
import { FIX_NOTE_MAX, fixesOf, fixJson, startFix } from './fix.ts'
import { fixMark, HostTrouble } from './host.ts'
import { hostOf } from './hosts.ts'
import { enqueueFixShow, FIX_SHOW_JOB, readFinding, reviewRepository, SHOW_MAX_ATTEMPTS, type FindingRow } from './store.ts'
import { fixAnswer, fixRefusal } from './texts.ts'

export const FIX_COMMAND_JOB = 'review.fix_command'
const COMMAND_MAX_ATTEMPTS = 6
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const COMMAND = /^\/nexgile[^\S\n]+fix(?![\w-])[^\S\n]*(.*)$/i

export interface FixCommandPayload {
  repositoryId: string
  prNumber: number
  /** The comment that holds the command. */
  commentId: number
}

/** What stands beside the command on a comment's first line that has words, and below it; null: it is none. */
export function fixCommandOf(body: unknown): { note: string } | null {
  if (typeof body !== 'string') return null
  const [first, ...rest] = body.replace(/^(?:[^\S\n]*\r?\n)+/, '').split(/\r?\n/)
  const found = COMMAND.exec((first ?? '').trim())
  return found && { note: [found[1]!, ...rest].join('\n').trim().slice(0, FIX_NOTE_MAX) }
}

export async function enqueueFixCommand(env: { db: Db }, orgId: string, payload: FixCommandPayload): Promise<void> {
  // the number of a comment is its own on the whole host: a delivery sent again adds nothing
  await createJobQueue(env.db).enqueue({ kind: FIX_COMMAND_JOB, orgId, payload: { ...payload }, dedupeKey: `review-fix:${payload.repositoryId}:${payload.commentId}`, maxAttempts: COMMAND_MAX_ATTEMPTS })
}

export function parseFixCommand(p: Record<string, unknown>): FixCommandPayload | null {
  const { repositoryId, prNumber, commentId } = p
  const isNumber = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 1
  return typeof repositoryId === 'string' && UUID.test(repositoryId) && isNumber(prNumber) && isNumber(commentId) ? { repositoryId, prNumber, commentId } : null
}

export type FixCommandOutcome = 'disabled' | 'not_connected' | 'no_command' | 'no_finding' | 'not_writer' | 'access_lost' | 'not_linked' | 'refused' | 'answered'

export async function handleFixCommand(env: ReviewEnv, ctx: Pick<JobContext, 'attempt' | 'jobId'>, orgId: string, input: FixCommandPayload): Promise<FixCommandOutcome> {
  let outcome: FixCommandOutcome
  try {
    outcome = await decide(env, ctx, orgId, input)
  } catch (err) {
    if (!(err instanceof HostTrouble)) throw err
    if (err.kind === 'wait') throw new RetryJobAt(new Date(err.until ?? env.now() + 60_000), 'the code host asks for patience')
    if (err.kind !== 'lost') throw err
    outcome = 'access_lost'
  }
  env.logger.info('A comment asked for the repair of a finding', { event: 'review.fix_command', org_id: orgId, repository_id: input.repositoryId, pr_number: input.prNumber, outcome, attempt: ctx.attempt })
  return outcome
}

async function decide(env: ReviewEnv, ctx: Pick<JobContext, 'jobId'>, orgId: string, { repositoryId, prNumber, commentId }: FixCommandPayload): Promise<FixCommandOutcome> {
  if (!env.enabled(orgId)) return 'disabled'
  const repository = await env.db.withOrg(orgId, (tx) => reviewRepository(tx, repositoryId), { name: 'review.repository' })
  const host = repository && !repository.isRemoved ? hostOf(env, orgId, repository) : null
  if (!repository || !host) return 'not_connected'
  const comment = await host.readComment(commentId)
  const command = fixCommandOf(comment?.body)
  if (!comment?.writer || !command || comment.conversation === null) return 'no_command'
  const conversation = comment.conversation
  const finding = await env.db.withOrg(orgId, (tx) => tx.named('review.finding_of_comment')<{ id: string }>`
    select id from pull_request_review_findings where org_id = ${tx.orgId} and repository_id = ${repositoryId} and pr_number = ${prNumber} and comment_id = ${conversation}`, { name: 'review.finding_of_comment' })
  if (!finding[0]) return 'no_finding'
  const findingId = finding[0].id
  if (!(await host.mayWrite(comment.writer.login))) return 'not_writer'
  await host.markSeen(commentId)
  const refuse = async (sentence: string): Promise<void> => void (await host.answer(prNumber, conversation, null, fixMark(commentId), fixRefusal(commentId, sentence)))

  const person = await personOfGitHubAccount(env.db, orgId, comment.writer.accountId, env.github.webUrl)
  if (!person) {
    await refuse(`Nexgile does not know who you are there: link your GitHub account at ${env.publicUrl.replace(/\/+$/, '')}${GIT_ACCOUNTS_PATH}, and write it again`)
    return 'not_linked'
  }
  // the same right as the button needs (reviews.findings.fix)
  if (!roleAllows(person.role, 'workspace.create')) {
    await refuse('You may only read in this organisation of Nexgile: ask somebody who may work there')
    return 'refused'
  }
  let started: FindingRow
  try {
    started = await startFix(env, orgId, repository, findingId, { userId: person.userId, note: command.note, request: { requestId: ctx.jobId } })
  } catch (err) {
    if (!(err instanceof ApiError) || err.status >= 500) throw err
    await refuse(err.message)
    return 'refused'
  }
  const thread = await env.db.withOrg(orgId, async (tx) => (started.fixThreadId ? ((await fixesOf(tx, [started.fixThreadId])).get(started.fixThreadId) ?? null) : null), { name: 'review.fix_thread_now' })
  if (!thread) return 'refused'
  const answerId = await host.answer(prNumber, conversation, null, fixMark(commentId), fixAnswer(commentId, { ...fixJson(thread, env.publicUrl), error: thread.error }))
  if (answerId !== null) {
    await env.db.withOrg(
      orgId,
      async (tx) => {
        // the answer to the first who asked follows the thread; it may have gone on while this one was written
        const rows = await tx.named('review.fix_reply')<{ id: string }>`
          update pull_request_review_findings set fix_reply_id = ${answerId}, fix_asked_in = ${commentId} where org_id = ${tx.orgId} and id = ${findingId} and fix_thread_id = ${thread.id} and fix_reply_id is null returning id`
        if (rows.length > 0) await enqueueFixShow(tx, findingId, `${thread.id}:first`)
      },
      { name: 'review.fix_reply' },
    )
  }
  return 'answered'
}

/** The answer under the finding, as the thread stands now. */
export async function showFix(env: ReviewEnv, orgId: string, findingId: string): Promise<void> {
  await env.db.withOrg(
    orgId,
    async (tx) => {
      await tx.named('review.fix_show_lock')`select pg_advisory_xact_lock(hashtextextended(${`review.fix_show:${findingId}`}, 0))`
      const finding = await readFinding(tx, findingId)
      if (!finding?.fixThreadId || finding.fixReplyId === null || finding.commentId === null || finding.fixAskedIn === null) return
      const [repository, threads] = [await reviewRepository(tx, finding.repositoryId), await fixesOf(tx, [finding.fixThreadId])]
      const thread = threads.get(finding.fixThreadId)
      const host = repository && !repository.isRemoved ? hostOf(env, orgId, repository) : null
      if (!thread || !host) return
      await host.answer(finding.prNumber, finding.commentId, finding.fixReplyId, fixMark(finding.fixAskedIn), fixAnswer(finding.fixAskedIn, { ...fixJson(thread, env.publicUrl), error: thread.error }))
    },
    { name: 'review.fix_show', silentMs: 5 * 60_000 },
  )
}

export function registerFixJobs(registry: JobRegistry, envOf: () => ReviewEnv | null): void {
  registry.register(FIX_COMMAND_JOB, {
    maxAttempts: COMMAND_MAX_ATTEMPTS,
    samplePayload: { repositoryId: '01a2273d-97a2-7000-9e62-0000000000d3', prNumber: 7, commentId: 501 },
    async handler(payload, ctx) {
      const env = envOf()
      const input = parseFixCommand(payload)
      if (env && ctx.orgId && input) await handleFixCommand(env, ctx, ctx.orgId, input)
    },
  })
  registry.register(FIX_SHOW_JOB, {
    maxAttempts: SHOW_MAX_ATTEMPTS,
    samplePayload: { findingId: '01a2273d-97a2-7000-9e62-0000000000d4' },
    async handler(payload, ctx) {
      const env = envOf()
      if (!env || !ctx.orgId || typeof payload.findingId !== 'string' || !UUID.test(payload.findingId)) return
      try {
        await showFix(env, ctx.orgId, payload.findingId)
      } catch (err) {
        if (!(err instanceof HostTrouble)) throw err
        if (err.kind === 'lost') return
        if (err.kind === 'wait' && ctx.attempt < ctx.maxAttempts) throw new RetryJobAt(new Date(err.until ?? env.now() + 60_000), 'the code host asks for patience')
        throw err
      }
    },
  })
}
