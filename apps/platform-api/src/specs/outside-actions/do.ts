/**
 * NXT-1: what a person said yes to is done in the other system, once, with that person's own account (docs/specs/outside-actions.md).
 *
 * 1. Under the entry's lock: the switch, the kind, the person's place in the project, their account, the age of the yes, and that the content
 *    is the one they said yes to. Then the target is read, with their account. Another one there than in the entry: nothing is written, the
 *    entry shows what stands there now, and waits for a new yes.
 * 2. All of it is checked once more, and the entry is noted as being done. Only the job that wrote this note calls the other system, once.
 * 3. What it answers is noted. When nobody hears an answer (none in time, an error of its own, this program was stopped), it is not called
 *    again: a second job reads whether it is there, after a minute and a half and then twice more. What is not found then is for a person.
 *
 * A yes counts for 15 minutes. The job that takes back is the same, with the account of the person who pressed it.
 * Nothing of the content, and no word of the other system, is in a log line or an audit entry.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { feedbackKey, OUTSIDE_ACTION_LIMITS, trackerName, type OutsideActionReason, type TrackerConnectionKind } from '@nexgile/platform-client'
import type { AuditAction } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import { mayOnFeedback } from '../../feedback/authz.ts'
import { addReply, readItem } from '../../feedback/store.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { mayOnKnowledgeFile } from '../../knowledge/authz.ts'
import { findConnection } from '../../knowledge/connections/store.ts'
import { connectionProblem } from '../../trackers/read.ts'
import { findTracker, type TrackerRow } from '../../trackers/store.ts'
import { enqueueHear } from '../../trackers/sync/queue.ts'
import { wantRead } from '../../trackers/sync/store.ts'
import { PublishProblem } from '../publishing/problem.ts'
import type { SpecsChangeActor } from '../store.ts'
import { isOver, isPageKind, isTrackerKind, openAs, takesAccounts } from './accounts.ts'
import { digestOf } from './content.ts'
import type { OutsideActionsEnv } from './env.ts'
import { told } from './events.ts'
import { accountOf, endAccount, findList, kindRows, lockAction, nowOf, writeAction, type AccountRow, type ActionRow } from './store.ts'
import { pageHand, ticketHand, type Hand, type Written } from './there.ts'

export const OUTSIDE_DO_JOB = 'specs.outside_actions.do'
export const OUTSIDE_LOOK_JOB = 'specs.outside_actions.look'
/** All the calls of one entry together. */
const CALLS_MS = 60_000
/** From then on nobody waits for the answer any more. */
const LOST_MS = 90_000
/** When it is looked again, from the attempt on. */
const LOOK_AFTER_MS = [LOST_MS, 3 * 60_000, 10 * 60_000]
/** So long it is tried to look, when the other system does not answer that either. */
const LOOKS_FOR_MS = 24 * 3_600_000
const ATTEMPTS = 12
/** How long an entry waits whose page others changed again and again. */
const EDITED_AGAIN_MS = 4_000

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('what is written into another system is queued in the transaction of the yes only')
    },
  }),
)
export async function queueDo(tx: OrgTx, actionId: string, at?: Date): Promise<void> {
  await IN_TX.enqueue({ kind: OUTSIDE_DO_JOB, payload: { actionId }, maxAttempts: ATTEMPTS, ...(at ? { runAt: at } : {}) }, tx)
}
async function queueLook(tx: OrgTx, actionId: string, at: Date): Promise<void> {
  await IN_TX.enqueue({ kind: OUTSIDE_LOOK_JOB, payload: { actionId }, maxAttempts: ATTEMPTS, runAt: at }, tx)
}

/** Who may have an entry written now, and with what. */
interface Ready {
  account: AccountRow | null
  tracker: TrackerRow | null
}
const actorOf = (userId: string) => ({ userId, source: 'person' }) satisfies SpecsChangeActor
const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v)

/** What an entry needs of our own side, asked again right before each step. */
async function readyFor(env: OutsideActionsEnv, tx: OrgTx, a: ActionRow, userId: string | null): Promise<Ready | OutsideActionReason> {
  if (!userId) return 'person_gone'
  const [member] = await tx.named('specs.outside_actions.member')`select 1 from memberships m join users u on u.id = m.user_id where m.org_id = ${tx.orgId} and m.user_id = ${userId}`
  if (!member) return 'person_gone'
  if (!env.isOn({ orgId: tx.orgId, userId })) return 'turned_off'
  if (!(await kindRows(tx)).some((k) => k.kind === a.kind)) return 'not_allowed'
  try {
    await env.check(tx, actorOf(userId), 'workItem.write', { projectId: a.projectId })
  } catch (err) {
    if (err instanceof ApiError) return 'no_right_here'
    throw err
  }
  const list = await findList(tx, a.projectId, a.listId)
  if (!list || (list.fileId && !(await mayOnKnowledgeFile(tx, userId, list.fileId, 'knowledge.read')))) return 'no_right_here'
  if (a.kind === 'feedback_answer') return (await mayOnFeedback(tx, userId, a.projectId, 'feedback.triage')) ? { account: null, tracker: null } : 'no_right_here'
  const connection = a.connectionId ? await findConnection(tx, a.connectionId) : null
  if (!connection || !takesAccounts(connection)) return 'connection_gone'
  if (connection.state === 'paused' || !env.connections.enabled(tx.orgId)) return 'connection_paused'
  const tracker = a.target.trackerId ? await findTracker(tx, a.target.trackerId) : null
  if (isTrackerKind(connection.kind) && (!tracker || tracker.projectId !== a.projectId || tracker.connectionId !== connection.id)) return 'connection_gone'
  if (tracker?.state === 'connection_paused') return 'connection_paused'
  const account = await accountOf(tx, connection.id, userId)
  if (!account) return 'no_account'
  return isOver(account, env.now()) ? 'account_ended' : { account, tracker }
}

async function handOf(env: OutsideActionsEnv, orgId: string, a: ActionRow, ready: Ready, signal: AbortSignal): Promise<Hand> {
  const session = await openAs(env.connections, orgId, ready.account!, signal)
  return isPageKind(session.kind) ? pageHand(session, a) : ticketHand(session, ready.tracker!, a, env.now)
}

/** What a failed call says: `lost` when the other system may have done it all the same. */
function meaningOf(err: unknown): { reason: OutsideActionReason; lost: boolean; ends?: true } {
  if (err instanceof PublishProblem) {
    if (err.code === 'place_closed') return { reason: 'no_right_there', lost: false }
    return { reason: err.code === 'unreachable' ? 'not_reached' : 'refused_there', lost: err.code === 'unreachable' }
  }
  switch (connectionProblem(err)?.code) {
    case 'credential_refused':
    case 'credential_expired':
      return { reason: 'account_ended', lost: false, ends: true }
    case 'rights_missing':
    case 'policy_blocked':
      return { reason: 'no_right_there', lost: false }
    case 'too_many_requests':
    case 'address_unknown':
    case 'address_private':
    case 'address_invalid':
      return { reason: 'not_reached', lost: false }
    default:
      // it did not answer, or it answered what nobody understands
      return { reason: 'not_reached', lost: true }
  }
}

async function record(tx: OrgTx, env: OutsideActionsEnv, a: ActionRow, userId: string | null, action: Extract<AuditAction, `specs.outside_actions.${string}`>, more: Record<string, unknown> = {}): Promise<void> {
  await env.auditSink.record(
    { action, orgId: tx.orgId, actor: { type: userId ? 'user' : 'system', id: userId }, target: { type: 'outside_action', id: a.id }, outcome: action === 'specs.outside_actions.not_done' ? 'failure' : 'success', details: { project_id: a.projectId, kind: a.kind, connection_id: a.connectionId, ...more } as never, requestId: null, ip: null, userAgent: null },
    tx,
  )
}

/** It waits for a yes again, to what it says now. */
export const waitsAgain = (a: ActionRow, reason: OutsideActionReason | null): ActionRow => ({ ...a, state: 'waiting', reason, words: null, version: a.version + 1, approvedBy: null, approvedByName: null, approvedAt: null, approvedVersion: null, approvedDigest: null, accountName: null, attemptAt: null, looks: 0, lookAt: null, before: null, result: null, doneAt: null })

type InTx = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => Promise<T>
interface Work {
  env: OutsideActionsEnv
  orgId: string
  id: string
  inTx: InTx
  signal: AbortSignal
}

/** Notes why it was not done. */
async function notDone(w: Work, tx: OrgTx, a: ActionRow, reason: OutsideActionReason, words: string | null = null, ends: AccountRow | null = null): Promise<void> {
  const now = nowOf(w.env.now())
  if (ends) await endAccount(tx, ends.id, now)
  const isBack = a.state === 'going_back'
  const next: ActionRow = reason === 'too_late' && !isBack ? waitsAgain(a, reason) : { ...a, state: isBack ? 'done' : 'failed', reason, words, lookAt: null }
  await writeAction(tx, next, now)
  await record(tx, w.env, a, isBack ? a.backBy : a.approvedBy, 'specs.outside_actions.not_done', { reason, back: isBack })
  await told(tx, w.env.events, null, { id: a.listId, projectId: a.projectId }, 'not_done', { kind: a.kind, reason })
}

const isYes = (a: ActionRow) => a.approvedVersion === a.version && a.approvedDigest === digestOf(a)
/** A press counts for some minutes, to do it as to take it back. */
export const isTooLate = (at: Date | null, now: number) => !at || now - at.getTime() > OUTSIDE_ACTION_LIMITS.yesMinutes * 60_000
/** Taking back was begun by a job already: `attemptAt` is the one of the writing until then. */
export const isBackBegun = (a: ActionRow) => a.attemptAt!.getTime() >= a.backAt!.getTime()

/** The entry while this job may go on with it; what stands in the way is noted, and ends it. */
async function held(w: Work, tx: OrgTx): Promise<{ a: ActionRow; ready: Ready; isBack: boolean } | null> {
  const a = await lockAction(tx, w.id)
  const isBack = a?.state === 'going_back'
  if (!a || (a.state !== 'approved' && !(isBack && !isBackBegun(a)))) return null
  const { env } = w
  if (isBack ? isTooLate(a.backAt, env.now()) : isTooLate(a.approvedAt, env.now()) || !isYes(a)) {
    await notDone(w, tx, a, 'too_late')
    return null
  }
  const ready = await readyFor(env, tx, a, isBack ? a.backBy : a.approvedBy)
  if (typeof ready === 'string') {
    await notDone(w, tx, a, ready)
    return null
  }
  return { a, ready, isBack }
}

export async function doAction(w: Work): Promise<void> {
  const { env, orgId } = w
  const first = await w.inTx('do_check', async (tx) => {
    const found = await held(w, tx)
    if (found?.a.kind !== 'feedback_answer') return found
    await answerFeedback(w, tx, found.a)
    return null
  })
  if (!first) return
  const { a, isBack } = first
  const { account } = first.ready

  // nothing is written until the note below, so every problem means that nothing was done
  let hand: Hand
  let before = a.before ?? {}
  try {
    hand = await handOf(env, orgId, a, first.ready, w.signal)
    if (!isBack) {
      const now = await hand.now()
      if (now.is !== 'ready') {
        await w.inTx('do_other', async (tx) => {
          const there = await held(w, tx)
          if (!there) return
          if (now.is === 'no') return notDone(w, tx, there.a, now.reason, now.words ?? null)
          await writeAction(tx, { ...waitsAgain(there.a, 'changed_there'), base: { ...there.a.base, ...now.base } }, nowOf(env.now()))
          await told(tx, env.events, null, { id: a.listId, projectId: a.projectId }, 'not_done', { kind: a.kind, reason: 'changed_there' })
        })
        return
      }
      before = now.before
    }
  } catch (err) {
    if (w.signal.aborted && !connectionProblem(err)) throw err
    const { reason, ends } = meaningOf(err)
    env.logger.info('An action in another system was not begun', { event: 'specs.outside_actions.not_begun', org_id: orgId, action_id: a.id, kind: a.kind, reason })
    await w.inTx('do_unread', async (tx) => {
      const there = await held(w, tx)
      if (there) await notDone(w, tx, there.a, reason, null, ends ? account : null)
    })
    return
  }

  const at = await w.inTx('do_begin', async (tx) => {
    const there = await held(w, tx)
    // somebody gave another token meanwhile: the next one begins with it
    if (!there || there.ready.account!.id !== account!.id) return null
    // the clock of the machine that took the press may be ahead of this one: taking back is never seen as not begun, and done twice
    const now = nowOf(Math.max(env.now(), isBack ? there.a.backAt!.getTime() : 0))
    const look = new Date(now.getTime() + LOST_MS)
    await writeAction(tx, { ...there.a, ...(isBack ? {} : { state: 'doing' as const, before }), attemptAt: now, accountName: isBack ? there.a.accountName : account!.accountName, looks: 0, lookAt: look }, now)
    await queueLook(tx, a.id, look)
    return now
  })
  if (!at) return
  let written: Written | null = null
  let lost: ReturnType<typeof meaningOf> | null = null
  try {
    written = await (isBack ? hand.back!(before) : hand.write(before))
  } catch (err) {
    lost = meaningOf(err)
    if (!connectionProblem(err) && !(err instanceof PublishProblem)) env.logger.warn('An action in another system ended in an error', { event: 'specs.outside_actions.error', org_id: orgId, action_id: a.id, kind: a.kind, error: err instanceof Error ? err.name : 'error' })
  }
  await w.inTx('do_end', async (tx) => {
    const there = await lockAction(tx, a.id)
    // `unsure`: the job that looks was faster than the answer
    if (!there || there.attemptAt?.getTime() !== at.getTime() || !['doing', 'unsure', 'going_back'].includes(there.state)) return
    if (written?.is === 'done') return isDone(w, tx, there, written.result)
    // others write into the same page all the time, or entries of this list do: nothing was written, so the same yes tries again
    if (written?.reason === 'changed_there' && there.state !== 'going_back') {
      const now = nowOf(env.now())
      await writeAction(tx, { ...there, state: 'approved', reason: null, attemptAt: null, lookAt: null, before: null }, now)
      return queueDo(tx, a.id, new Date(now.getTime() + EDITED_AGAIN_MS * (1 + Math.random())))
    }
    if (written) return notDone(w, tx, there, written.reason, written.words ?? null)
    if (!lost!.lost) return notDone(w, tx, there, lost!.reason, null, lost!.ends ? account : null)
    if (there.state === 'doing') await writeAction(tx, { ...there, state: 'unsure', reason: 'looking_there' }, nowOf(env.now()))
  })
}

async function isDone(w: Work, tx: OrgTx, a: ActionRow, result: ActionRow['result']): Promise<void> {
  const now = nowOf(w.env.now())
  const isBack = a.state === 'going_back'
  await writeAction(tx, isBack ? { ...a, state: 'back', reason: null, words: null, lookAt: null } : { ...a, state: 'done', reason: null, words: null, lookAt: null, doneAt: now, result }, now)
  await record(tx, w.env, a, isBack ? a.backBy : a.approvedBy, isBack ? 'specs.outside_actions.taken_back' : 'specs.outside_actions.done')
  await told(tx, w.env.events, actorOf((isBack ? a.backBy : a.approvedBy)!), { id: a.listId, projectId: a.projectId }, isBack ? 'back' : 'done', { kind: a.kind })
  // the copy of the ticket shows it soon, too
  if (a.target.trackerId && a.target.ticket && (await wantRead(tx, a.target.trackerId, a.target.ticket, now))) await enqueueHear(tx, a.target.trackerId)
}

/** An answer to a message of Feedback stays in Nexgile: it stands with the message, and who wrote that is told. It is one transaction, so it happens once. */
async function answerFeedback(w: Work, tx: OrgTx, a: ActionRow): Promise<void> {
  const { env } = w
  const item = a.target.itemId ? await readItem(tx, a.target.itemId) : null
  const to = item?.submitter.kind === 'member' ? item.submitter.userId : null
  if (!item || !to || item.projectId !== a.projectId) return notDone(w, tx, a, 'gone_there')
  if (!(await mayOnFeedback(tx, to, a.projectId, 'feedback.read'))) return notDone(w, tx, a, 'no_right_there')
  const now = nowOf(env.now())
  await writeAction(tx, { ...a, attemptAt: now }, now)
  await addReply(tx, item, { id: a.id, text: a.content.text ?? '', by: a.approvedBy, at: now })
  const [project] = await tx.named('specs.outside_actions.project')<{ key: string }>`select key from spec_projects where org_id = ${tx.orgId} and id = ${a.projectId}`
  await env.notifier.notify(tx, {
    type: 'specs.feedback.answered',
    orgId: tx.orgId,
    recipients: [to],
    payload: { projectId: a.projectId, projectKey: project!.key, itemKey: feedbackKey(item.number), itemId: item.id },
    actorId: a.approvedBy,
    dedupeKey: `outside_action:${a.id}`,
  })
  await isDone(w, tx, { ...a, attemptAt: now }, { key: feedbackKey(item.number), url: null, isAsSeen: true })
}

/** Nobody heard what the other system said: reads whether it is there. */
export async function lookForAction(w: Work): Promise<void> {
  const { env, orgId } = w
  const now = () => env.now()
  const found = await w.inTx('look_check', async (tx) => {
    const a = await lockAction(tx, w.id)
    const isBack = a?.state === 'going_back'
    if (!a?.lookAt || !(a.state === 'doing' || (a.state === 'unsure' && a.reason === 'looking_there') || (isBack && isBackBegun(a)))) return null
    if (a.lookAt.getTime() > now() + 1_000) return null
    if (a.state === 'doing') await writeAction(tx, { ...a, state: 'unsure', reason: 'looking_there' }, nowOf(now()))
    const connection = a.connectionId ? await findConnection(tx, a.connectionId) : null
    const tracker = a.target.trackerId ? await findTracker(tx, a.target.trackerId) : null
    const by = isBack ? a.backBy : a.approvedBy
    const account = connection && by ? await accountOf(tx, connection.id, by) : null
    // it only reads there, so neither the switch nor the person's rights here say no
    const reason: OutsideActionReason | null = !connection || (isTrackerKind(connection.kind) && !tracker?.connectionId) ? 'connection_gone' : !account ? 'no_account' : isOver(account, now()) ? 'account_ended' : null
    if (reason) await gaveUp(tx, a, reason)
    return reason ? null : { a, isBack, ready: { account, tracker } }
  })
  if (!found) return
  const { a, isBack } = found
  let result: ActionRow['result'] | undefined
  let failure: ReturnType<typeof meaningOf> | null = null
  try {
    const hand = await handOf(env, orgId, a, found.ready, w.signal)
    result = isBack ? ((await hand.isBack!(a.before ?? {})) ? a.result : null) : await hand.find(a.before ?? {}, a.attemptAt!)
  } catch (err) {
    failure = meaningOf(err)
  }
  await w.inTx('look_end', async (tx) => {
    const there = await lockAction(tx, a.id)
    if (!there || there.attemptAt?.getTime() !== a.attemptAt!.getTime() || !(there.state === 'unsure' || there.state === 'going_back')) return
    if (result) return isDone(w, tx, there, result)
    const age = now() - a.attemptAt!.getTime()
    const next = failure ? now() + Math.min(3_600_000, Math.max(60_000, age / 2)) : (LOOK_AFTER_MS[there.looks + 1] ?? 0) + a.attemptAt!.getTime()
    if (failure && !failure.lost && failure.reason !== 'not_reached') return gaveUp(tx, there, failure.reason, failure.ends ? found.ready.account : null)
    if (failure ? age > LOOKS_FOR_MS : there.looks + 1 >= LOOK_AFTER_MS.length) return gaveUp(tx, there, failure ? 'not_reached' : 'not_found_there')
    const at = nowOf(Math.max(next, now() + 1_000))
    await writeAction(tx, { ...there, looks: there.looks + (failure ? 0 : 1), lookAt: at }, nowOf(now()))
    await queueLook(tx, a.id, at)
  })

  /** Whether it was done is for a person to say now. */
  async function gaveUp(tx: OrgTx, a: ActionRow, reason: OutsideActionReason, ends: AccountRow | null = null): Promise<void> {
    if (ends) await endAccount(tx, ends.id, nowOf(now()))
    const isBack = a.state === 'going_back'
    await writeAction(tx, { ...a, state: isBack ? 'done' : 'unsure', reason, lookAt: null, looks: a.looks + 1 }, nowOf(now()))
    await record(tx, env, a, isBack ? a.backBy : a.approvedBy, 'specs.outside_actions.not_done', { reason, back: isBack })
    await told(tx, env.events, null, { id: a.listId, projectId: a.projectId }, 'not_done', { kind: a.kind, reason })
  }
}

/** What people call the system of an entry. */
export const systemName = (kind: string): string => (isPageKind(kind as never) ? 'Confluence' : trackerName(kind as TrackerConnectionKind))

export function registerDoing(registry: JobRegistry, envOf: () => OutsideActionsEnv): void {
  const samplePayload = { actionId: '00000000-0000-4000-8000-000000000001' }
  for (const [kind, work] of [[OUTSIDE_DO_JOB, doAction], [OUTSIDE_LOOK_JOB, lookForAction]] as const) {
    if (registry.has(kind)) continue
    registry.register(kind, {
      samplePayload,
      maxAttempts: ATTEMPTS,
      async handler(payload, ctx) {
        const { orgId } = ctx
        if (!orgId || !isUuid(payload.actionId)) return
        const inTx: InTx = (name, fn) => ctx.db.withOrg(orgId, fn, { name: `specs.outside_actions.${name}` })
        await work({ env: envOf(), orgId, id: payload.actionId, inTx, signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(CALLS_MS)]) })
      },
    })
  }
}
