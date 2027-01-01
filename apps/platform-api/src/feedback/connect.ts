/**
 * The page Connect (BTN-3): the work item that an agent adds the button with, and the test messages. The senders and
 * their settings are in senders.ts, a message itself in send.ts, forwarded emails in mail/.
 *
 * The work item (`workItemOfSender`) says all that an agent needs, in the words of packages/feedback-button (`agentTask`), which are also
 * what **Copy the prompt** copies. It is an item like any other: a person starts its run, the run opens a pull request, and
 * people merge it. A sender has one that is open. Asked for again, the open one is the answer; when the key or the look changed
 * since, the two lines in its text are replaced by the ones of now, and so is the line with the allowed addresses. Everything else in it stays
 * as people left it.
 *
 * A test message is kept for a day beside the feedback (`feedback_tests`), never in it: it has no number, no theme, no part in a
 * count, an export or what an agent reads. Its files are not taken, and who sent it is not kept.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { linesOf, newestOf, type LineSettings } from '@nexgile/feedback-button/lines'
import { ADDRESSES_LINE, addressesLine, agentTask } from '@nexgile/feedback-button/prompt'
import released from '@nexgile/feedback-button/versions.json'
import { FEEDBACK_SENDER_LIMITS, SENT_FEEDBACK_LIMITS, type FeedbackKind, type FeedbackMetadata, type FeedbackTest, type SPECS_FEEDBACK_SENDER_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { JobRegistry } from '../jobs/registry.ts'
import { specsCheckOf } from '../specs/authz.ts'
import { actorOf, traceProject } from '../specs/http.ts'
import { workItemsContext } from '../specs/work-items/routes.ts'
import { readItem } from '../specs/work-items/records.ts'
import { createWorkItem, updateWorkItem, type WorkItemActor, type WorkItemsContext } from '../specs/work-items/service.ts'
import { feedbackProjectResource, feedbackSenderResource } from './authz.ts'
import { FEEDBACK_READS, TRIAGE_WRITES } from './limits.ts'
import { FEEDBACK_OWN_AUDIT } from './public-form.ts'
import { auditSender, lockSender, lookOf, senderJson, workItemOf, type SenderRow } from './senders.ts'
import type { FeedbackActor, FeedbackEnv } from './service.ts'
import type { SentError } from './store.ts'

const RELEASE = newestOf(released)

// ---- the work item ----

/** Our two lines as they stand in a text, of whatever version, key and look. */
const OUR_LINES = /<script src="[^"\n]*\/button\/feedback-[^"\n]*"[^>\n]*><\/script>\n<nexgile-feedback [^\n]*><\/nexgile-feedback>/g

/**
 * The sender with its work item, both held. Two who press at once are one after the other: the second finds the item of the first. The item is held before
 * the sender, as by somebody who deletes it: that clears it here, and the two would wait for each other.
 */
async function lockWithItem(tx: OrgTx, senderId: string): Promise<SenderRow> {
  await tx.named('feedback.sender_item_turn')`select pg_advisory_xact_lock(hashtextextended(${`feedback_sender_item:${senderId}`}, 0))`
  await tx.named('feedback.sender_item_lock')`
    select id from work_items where org_id = ${tx.orgId} and id = (select work_item_id from feedback_senders where org_id = ${tx.orgId} and id = ${senderId}) for no key update`
  return lockSender(tx, senderId)
}

export async function workItemOfSender(
  tx: OrgTx,
  env: FeedbackEnv & { workItems: WorkItemsContext; origin: string },
  actor: WorkItemActor & FeedbackActor,
  sender: SenderRow,
): Promise<{ sender: SenderRow; made: boolean }> {
  const lines = { origin: env.origin, release: RELEASE, form: sender.publicKey, settings: lookOf(sender) satisfies LineSettings }
  const there = workItemOf(sender)
  if (there?.open) {
    const item = await readItem(tx, there.id, { forUpdate: true })
    const purpose = item?.purpose.replace(OUR_LINES, () => linesOf(lines)).replace(ADDRESSES_LINE, () => addressesLine(sender.addresses))
    if (purpose !== undefined && purpose !== item!.purpose) await updateWorkItem(tx, env.workItems, actor, there.id, { description: { purpose } }, { ignoreVersion: true })
    return { sender, made: false }
  }
  const [project] = await tx.named('feedback.sender_project')<{ name: string }>`select name from spec_projects where org_id = ${tx.orgId} and id = ${sender.projectId}`
  if (!project) throw new ApiError('not_found')
  const { title, purpose, acceptance } = agentTask({ ...lines, project: project.name, name: sender.name, addresses: sender.addresses })
  const made = await createWorkItem(tx, env.workItems, actor, sender.projectId, { title, type: 'feature', description: { purpose, acceptance } })
  await tx.named('feedback.sender_work_item')`
    update feedback_senders set work_item_id = ${made.id}, updated_at = ${new Date(env.now())} where org_id = ${tx.orgId} and id = ${sender.id}`
  await auditSender(tx, env, actor, 'feedback.sender_changed', sender, { fields: ['work_item'], enabled: sender.enabled })
  return { sender: await lockSender(tx, sender.id), made: true }
}

// ---- test messages ----

export interface NewTest {
  messageId: string | null
  words: string
  kind: FeedbackKind | null
  metadata: FeedbackMetadata
  errors: SentError[] | null
  /** Null for a test that was sent on the page Connect itself. */
  from: string | null
}

/** Tests of one sender that are kept at a time, so that nobody can fill the table with a key that stands in a page. */
export const TESTS_KEPT = 50
const TEST_MS = FEEDBACK_SENDER_LIMITS.testHours * 3_600_000

/** Keeps a test, once: the same message again after a lost answer is that one. */
export async function keepTest(tx: OrgTx, sender: Pick<SenderRow, 'id' | 'projectId'>, test: NewTest, now: Date): Promise<void> {
  await tx.named('feedback.test_insert')`
    insert into feedback_tests (id, org_id, project_id, sender_id, message_id, words, kind, metadata, errors, sent_from, created_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${sender.projectId}, ${sender.id}, ${test.messageId}, ${test.words}, ${test.kind}, ${test.metadata as never}::jsonb,
      ${test.errors as never}::jsonb, ${test.from}, ${now})
    on conflict (org_id, sender_id, message_id) where message_id is not null do nothing`
  await tx.named('feedback.tests_beyond')`
    delete from feedback_tests where org_id = ${tx.orgId} and sender_id = ${sender.id} and id not in (
      select id from feedback_tests where org_id = ${tx.orgId} and sender_id = ${sender.id} order by created_at desc, id desc limit ${TESTS_KEPT})`
}

interface TestRow {
  id: string
  senderId: string
  words: string
  kind: FeedbackKind | null
  metadata: FeedbackMetadata
  errors: SentError[] | null
  from: string | null
  createdAt: Date
}

/** The project's newest tests that are not a day old. */
export async function testsOfProject(tx: OrgTx, projectId: string, now: number): Promise<FeedbackTest[]> {
  const rows = await tx.named('feedback.tests')<TestRow>`
    select id, sender_id as "senderId", words, kind, metadata, errors, sent_from as "from", created_at as "createdAt" from feedback_tests
    where org_id = ${tx.orgId} and project_id = ${projectId} and created_at > ${new Date(now - TEST_MS)}
    order by created_at desc, id desc limit ${FEEDBACK_SENDER_LIMITS.testsListed}`
  return rows.map(({ createdAt, errors, ...row }) => ({
    ...row,
    errors: (errors ?? []).slice(0, SENT_FEEDBACK_LIMITS.errors),
    createdAt: new Date(createdAt).toISOString(),
    goesAt: new Date(new Date(createdAt).getTime() + TEST_MS).toISOString(),
  }))
}

export const FEEDBACK_TESTS_JOB = 'feedback.tests_sweep'

/** Deletes the tests of all organisations that are a day old. Answers how many. */
export async function sweepTests(db: Db, now: number): Promise<number> {
  const rows = await db.system(
    'retention.sweep',
    (tx) => tx.named('feedback.tests_sweep')<{ n: number }>`with gone as (delete from feedback_tests where created_at <= ${new Date(now - TEST_MS)} returning 1) select count(*)::int as n from gone`,
    { name: 'feedback.tests_sweep' },
  )
  return rows[0]?.n ?? 0
}

/** main.ts, the worker role: every hour. A test that is a day old is shown to nobody before that already. */
export function registerFeedbackTestsJob(registry: JobRegistry): void {
  if (registry.has(FEEDBACK_TESTS_JOB)) return
  registry.register(FEEDBACK_TESTS_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 3600 },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const deleted = await sweepTests(ctx.db, ctx.now().getTime())
      ctx.log.info('Test messages of feedback buttons deleted', { event: 'feedback.tests_swept', deleted })
    },
  })
}

// ---- the routes ----

type R = Pick<typeof SPECS_FEEDBACK_SENDER_ROUTES, 'specs.feedbackSenders.workItem' | 'specs.feedbackSenders.tests'>

export function feedbackConnectHandlers(deps: AppDeps, envOf: (ctx: RequestContext) => FeedbackEnv, personOf: (ctx: RequestContext) => FeedbackActor): Handlers<R> {
  const check = specsCheckOf(deps)
  return {
    'specs.feedbackSenders.workItem': {
      authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackSenderResource },
      rateLimit: TRIAGE_WRITES,
      audit: { none: FEEDBACK_OWN_AUDIT },
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        const row = await lockWithItem(tx, params.senderId)
        traceProject(ctx, row.projectId)
        const actor = { ...actorOf(ctx), ...personOf(ctx) }
        await check(tx, actor, 'workItem.write', { projectId: row.projectId })
        const { sender, made } = await workItemOfSender(tx, { ...envOf(ctx), workItems: workItemsContext(deps, ctx), origin: deps.config.publicUrl }, actor, row)
        return { sender: senderJson(sender, true, deps.now()), workItem: workItemOf(sender)!, made }
      },
    },
    'specs.feedbackSenders.tests': {
      authz: { action: 'feedback.read', orgFrom: 'params.orgId', resource: feedbackProjectResource },
      rateLimit: FEEDBACK_READS,
      audit: null,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        return { tests: await testsOfProject(orgScope(ctx).tx, params.projectId, deps.now()) }
      },
    },
  }
}
