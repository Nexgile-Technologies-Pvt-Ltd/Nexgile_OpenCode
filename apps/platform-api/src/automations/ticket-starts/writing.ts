/**
 * DOR-7 (#2312): the job `ticket_agents.write` brings what stands in a ticket in line with how its agent stands: `{ runId }`, or one answer
 * to somebody who may not give it work: `{ commentId }`.
 *
 * - **By comparing.** `wantedComments` (words.ts) says how the comments should read now; what differs from what was written last is written.
 *   So ten changes in a row are one, nothing is lost while the tracker is away, and the report is written then, once.
 * - **At most four comments in a round**, and one of them changes. Where each change is mailed to whoever watches the ticket (`quietChanges`),
 *   it changes when the run stands another way, and otherwise every five minutes at most; elsewhere every ten seconds.
 * - **Never twice.** That a comment is on its way is kept before it is sent. When nobody knows whether it arrived (the program was killed, the
 *   line broke), it is looked for among the comments of our own account before it is written again.
 * - **A comment that a person deleted stays deleted**, and one that may not be changed any more is left as it is; the report comes anyway.
 *
 * `watchTicketRuns` is told of every change of a thread, in its transaction: it keeps the run's state, the questions, and queues this job.
 * What the mapping of the project sends anyway (the status, the link of the pull request) is changed on the work item, and the sending
 * (trackers/send) takes it to the ticket.
 */
import { sqlState, type OrgTx } from '@nexgile/db'
import type { WorkItemStatus } from '@nexgile/platform-client'
import { onThreadChange } from '../../cowork/threads/service.ts'
import { hasEnded, linkOf, readThreadRow, type ThreadRow, waitingMessages } from '../../cowork/threads/store.ts'
import { ApiError } from '../../http/errors.ts'
import type { JobContext } from '../../jobs/registry.ts'
import { ConnectionProblem } from '../../knowledge/connections/kinds.ts'
import { openConnection, openConnectionWith } from '../../knowledge/connections/service.ts'
import type { Logger } from '../../observability/logger.ts'
import { findOpenProject } from '../../specs/authz.ts'
import { readItem } from '../../specs/work-items/records.ts'
import { addLink, updateWorkItem, type WorkItemActor, type WorkItemsContext } from '../../specs/work-items/service.ts'
import { TrackerError } from '../../trackers/errors.ts'
import { digestOf } from '../../trackers/items.ts'
import { productOf } from '../../trackers/products.ts'
import { connectionProblem, PASSES, waitUntil } from '../../trackers/read.ts'
import { writerCredential } from '../../trackers/send/store.ts'
import { findTracker, type TrackerRow } from '../../trackers/store.ts'
import type { OwnComment, TalkAccount, TicketTalk, TrackerTalk } from '../../trackers/talk.ts'
import type { Refused } from '../../trackers/writer.ts'
import type { HearOptions, TicketAgentDeps } from './decide.ts'
import { enqueueHearTicket, enqueueWrite, TICKET_WRITE_JOB } from './queue.ts'
import {
  agentProject, commentsOfRound, endWriting, insertNews, itemOfTicket, noteProblem, otherAtWork, ownAmong, isOwn, questionAnswered, readComment, readRun, saveComment, saveRun, takeWriting, wantComment, writingOf,
  type AgentComment, type AgentRun,
} from './store.ts'
import { canAnswer, PULL_REQUEST_FOLLOWS_MS, refusalComment, waitsForPullRequest, wantedComments, type Refusal, type WantedComment } from './words.ts'

const HOLD_MS = 90_000
const BUSY_MS = 3_000
/** The comment that changes: at most so often, while the run stands the same way. */
export const CHANGES_EVERY_MS = 10_000
/** The same where whoever watches the ticket gets a mail for each change. */
export const LOUD_CHANGES_EVERY_MS = 5 * 60_000
/** A tracker that does not answer, or refuses, is asked again for so long. */
const TRIES_FOR_MS = 2 * 86_400_000
const CLOSED_WAIT_MS = 15 * 60_000
/** Where the tracker shows the work of an agent (`steps`), somebody can stop it there, and only a look tells that. */
export const LOOKS_EVERY_MS = 60_000
/** Clocks differ: a comment of ours that is looked for can seem older than the moment it was sent. */
const CLOCKS_MS = 2 * 60_000

type WriteContext = Pick<JobContext, 'orgId' | 'db' | 'log' | 'signal' | 'now' | 'attempt' | 'maxAttempts'>
export type WriteOutcome = 'nothing' | 'busy' | 'written' | 'waiting' | 'given_up'

export interface TicketWriteDeps extends TicketAgentDeps {
  /** `ticket_agent_comments_total{kind,result}` */
  wrote?: { inc(labels: { kind: string; result: string }): void }
}

/** Who does not show steps gets the comment alone. */
const shownBy = (talk: TrackerTalk, { step, ...comment }: OwnComment): OwnComment => (talk.steps && step ? { ...comment, step } : comment)

const ATWORK: ReadonlySet<ThreadRow['state']> = new Set(['queued', 'starting', 'working'])
const earlier = (a: Date | null, b: Date): Date => (a !== null && a < b ? a : b)

const isRefused = (r: { id: string } | Refused | null): r is Refused => r !== null && !('id' in r)

export function createTicketWriteHandler(deps: TicketWriteDeps, options: HearOptions = {}) {
  const random = options.random ?? Math.random

  return async function write(payload: Record<string, unknown>, ctx: WriteContext): Promise<WriteOutcome> {
    const { runId, commentId } = payload
    if (!ctx.orgId || (typeof runId !== 'string' && typeof commentId !== 'string')) throw new TypeError(`${TICKET_WRITE_JOB}: payload needs runId or commentId`)
    const orgId = ctx.orgId
    const inTx = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => ctx.db.withOrg(orgId, work, { name: `ticket_agents.${name}` })
    return typeof runId === 'string' ? ofRun(runId) : answer(commentId as string)

    async function open(tracker: TrackerRow): Promise<TicketTalk> {
      const connectionId = tracker.connectionId!
      const given = await inTx('writer', (tx) => writerCredential(tx, deps.connections.decryptForOrg, connectionId))
      if (!given) throw new ConnectionProblem('credential_refused', 'There is no token that may write.')
      return productOf(tracker.kind).talk!.open(await openConnection(deps.connections, orgId, connectionId, ctx.signal), await openConnectionWith(deps.connections, orgId, connectionId, given, ctx.signal), tracker.externalId)
    }

    /** Writes one comment, or changes it. Answers what is wrong when the tracker refuses it. */
    async function bring(talk: TicketTalk, knowsKeys: boolean, accounts: readonly TalkAccount[], row: AgentComment, w: Pick<WantedComment, 'comment' | 'said' | 'tells'>): Promise<{ row: AgentComment; refused: Refused | null }> {
      const digest = digestOf(w.comment)
      const keep = (patch: Parameters<typeof saveComment>[2]) => inTx('comment', (tx) => saveComment(tx, row, patch))
      const count = (result: string) => deps.wrote?.inc({ kind: row.kind, result })
      if (row.externalId === null) {
        const there = row.triedAt === null || knowsKeys ? null : await lookFor(talk, accounts, row, w.comment)
        if (there !== null) {
          // it arrived, and what it says may be older than what is wanted now: the next look compares
          row = await keep({ externalId: there, state: 'there', writtenAt: row.triedAt })
        } else {
          row = await keep({ triedAt: ctx.now() })
          const made = await talk.write(row.ticketId, w.comment, row.id)
          if (isRefused(made)) {
            count('refused')
            return { row: await keep({ triedAt: null, state: 'refused' }), refused: made }
          }
          count('written')
          return { row: await keep({ externalId: made.id, state: 'there', digest, said: w.said, writtenAt: ctx.now() }), refused: null }
        }
      }
      if (row.digest === digest) return { row, refused: null }
      const refused = await talk.change(row.ticketId, row.externalId!, w.comment, w.tells)
      if (!refused) {
        count('changed')
        return { row: await keep({ digest, said: w.said, writtenAt: ctx.now() }), refused: null }
      }
      count(refused.gone ? 'gone' : 'refused')
      // somebody deleted it, or it may not be changed: it stays as it is
      return { row: await keep({ state: refused.gone ? 'gone' : 'refused', digest }), refused: refused.gone ? null : refused }
    }

    async function lookFor(talk: TicketTalk, accounts: readonly TalkAccount[], row: AgentComment, comment: OwnComment): Promise<string | null> {
      const since = row.triedAt!.getTime() - CLOCKS_MS
      const mine = ((await talk.comments(row.ticketId)) ?? []).filter((c) => isOwn(accounts, c.author?.id) && c.createdAt.getTime() >= since && c.body.replace(/[*_\\]/g, '').trimStart().startsWith(comment.title))
      const known = await inTx('own', (tx) => ownAmong(tx, row.address, mine.map((c) => c.externalId)))
      return mine.find((c) => !known.has(c.externalId))?.externalId ?? null
    }

    async function ofRun(id: string): Promise<WriteOutcome> {
      const taken = await inTx('take_writing', (tx) => takeWriting(tx, id, ctx.now(), new Date(ctx.now().getTime() + HOLD_MS)))
      if (taken !== 'taken') {
        // who writes now may have looked before this change came
        if (taken === 'held') await inTx('write_later', (tx) => enqueueWrite(tx, { runId: id }, new Date(ctx.now().getTime() + BUSY_MS)))
        return taken === 'gone' ? 'nothing' : 'busy'
      }
      let tracker: TrackerRow | null = null
      let failures = 0
      let first = ctx.now()
      const end = (tries: number, at?: Date, waits = false) => inTx('end_writing', async (tx) => {
        await endWriting(tx, id, tries, waits && at ? at : null)
        if (at) await enqueueWrite(tx, { runId: id }, at)
      })
      try {
        const scene = await inTx('write_scene', async (tx) => {
          const run = await readRun(tx, { id })
          const thread = run && (await readThreadRow(tx, run.threadId))
          const of = run && (await findTracker(tx, run.trackerId))
          if (!run || !thread || !of?.connectionId || !productOf(of.kind).talk) return null
          return { run, thread, tracker: of, comments: await commentsOfRound(tx, run), writing: await writingOf(tx), accounts: (await agentProject(tx, of.id))?.accounts ?? [] }
        })
        if (!scene) {
          await end(0)
          return 'nothing'
        }
        tracker = scene.tracker
        failures = scene.run.writeFailures
        first = scene.thread.updatedAt
        const now = ctx.now()
        const its = productOf(tracker.kind).talk!
        const wanted = wantedComments({ run: scene.run, thread: scene.thread, comments: scene.comments, writing: scene.writing, link: pageOf(scene.thread, deps.publicUrl), now }).map((w) => ({ ...w, comment: shownBy(its, w.comment) }))
        const quiet = its.quietChanges
        // the pull request of a finished run is told a moment later
        let next: Date | null = waitsForPullRequest(scene.thread, now) ? new Date(scene.thread.endedAt!.getTime() + PULL_REQUEST_FOLLOWS_MS) : null
        const due: Array<{ row: AgentComment; w: WantedComment }> = []
        for (const w of wanted) {
          const row = scene.comments.find((c) => c.kind === w.kind && c.n === w.n) ?? (await inTx('want', (tx) => wantComment(tx, scene.run, w.kind, w.n, null, now)))
          if (!row || row.state === 'gone' || (row.state === 'refused' && row.externalId !== null) || (row.externalId !== null && row.digest === digestOf(w.comment))) continue
          const from = row.externalId !== null && row.said === w.said && row.writtenAt ? new Date(row.writtenAt.getTime() + (quiet ? CHANGES_EVERY_MS : LOUD_CHANGES_EVERY_MS)) : null
          if (from && from > now) next = next === null || from < next ? from : next
          else due.push({ row, w })
        }
        let refused: Refused | null = null
        if (due.length > 0) {
          const talk = await open(tracker)
          for (const { row, w } of due) {
            const came = await bring(talk, its.knowsKeys === true, scene.accounts, row, w)
            refused = came.refused ?? refused
            if (came.row.state === 'there' && came.row.digest !== digestOf(w.comment)) next = now
          }
          await inTx('wrote', (tx) => noteProblem(tx, tracker!.id, refused && !refused.gone ? 'comment_refused' : null, now))
          if (refused) ctx.log.info('A tracker did not take a comment of an agent', { event: 'ticket_agents.comment_refused', org_id: orgId, run_id: id, gone: refused.gone })
        }
        const place = its.steps && scene.run.state === 'working' && ATWORK.has(scene.thread.state) ? scene.comments.find((c) => c.kind === 'status' && c.state === 'there')?.externalId : undefined
        if (its.steps && scene.run.state === 'working' && ATWORK.has(scene.thread.state)) next = earlier(next, new Date(now.getTime() + LOOKS_EVERY_MS))
        if (place) await lookForStop(await open(tracker), scene.run, place, now)
        await end(0, next ?? undefined)
        return due.length > 0 ? 'written' : 'nothing'
      } catch (err) {
        const again = (at: Date) => end(Math.min(failures + 1, 1_000), at, true).then(() => 'waiting' as const)
        return failed(err, tracker, failures, first, again, async () => { await end(failures) })
      }
    }

    /** Whether somebody stopped it where the tracker shows its work: the job that hears of the ticket ends it. */
    async function lookForStop(talk: TicketTalk, run: AgentRun, place: string, now: Date): Promise<void> {
      const stop = await talk.stopped?.(place, now)
      if (!stop) return
      await inTx('stop_seen', async (tx) => {
        if (await insertNews(tx, { trackerId: run.trackerId, address: run.address }, { kind: 'stop', ticket: run.ticketId, by: stop.by, at: now, change: stop.change }, now)) await enqueueHearTicket(tx, { address: run.address, ticketId: run.ticketId }, now)
      })
    }

    /** The answer to somebody who may not give the agent work. */
    async function answer(id: string): Promise<WriteOutcome> {
      const scene = await inTx('answer_scene', async (tx) => {
        const row = await readComment(tx, id)
        const tracker = row && (await findTracker(tx, row.trackerId))
        return row && tracker?.connectionId && productOf(tracker.kind).talk ? { row, tracker, accounts: (await agentProject(tx, tracker.id))?.accounts ?? [] } : null
      })
      const { why, account } = scene?.row.words ?? {}
      if (!scene || !account || !why || scene.row.state === 'gone') return 'nothing'
      const its = productOf(scene.tracker.kind).talk!
      const comment = shownBy(its, refusalComment(account, why as Refusal))
      if (scene.row.externalId !== null && scene.row.digest === digestOf(comment)) return 'nothing'
      const later = (at: Date) => inTx('answer_later', (tx) => enqueueWrite(tx, { commentId: id }, at)).then(() => 'waiting' as const)
      try {
        const { refused } = await bring(await open(scene.tracker), its.knowsKeys === true, scene.accounts, scene.row, { comment, said: why, tells: true })
        await inTx('answered', (tx) => noteProblem(tx, scene.tracker.id, refused && !refused.gone ? 'comment_refused' : null, ctx.now()))
        return 'written'
      } catch (err) {
        const tries = Math.min(20, Math.max(0, Math.round(Math.log2(Math.max(1, (ctx.now().getTime() - scene.row.createdAt.getTime()) / 2_000)))))
        return failed(err, scene.tracker, tries, scene.row.createdAt, later, async () => {})
      }
    }

    /** Later, while there is hope; `since`: how old what is to be written is. */
    async function failed(err: unknown, tracker: TrackerRow | null, tries: number, since: Date, again: (at: Date) => Promise<WriteOutcome>, letGo: () => Promise<void>): Promise<WriteOutcome> {
      const problem = err instanceof TrackerError ? err : connectionProblem(err)
      if (!problem) {
        ctx.log.warn('The comment of an agent could not be written', { event: 'ticket_agents.write_error', attempt: ctx.attempt, error: err instanceof Error ? err.name : 'error', sql_state: sqlState(err) ?? undefined })
        await letGo().catch(() => {})
        if (ctx.attempt < ctx.maxAttempts) throw err
        return 'given_up'
      }
      if (ctx.now().getTime() - since.getTime() > TRIES_FOR_MS) {
        ctx.log.warn('The comment of an agent was given up', { event: 'ticket_agents.write_given_up', org_id: orgId, tracker_id: tracker?.id, reason: problem.code })
        await letGo()
        return 'given_up'
      }
      if (problem instanceof ConnectionProblem && PASSES.has(problem.code)) return again(waitUntil(problem, tries, ctx.now(), random))
      if (tracker) await inTx('problem', (tx) => noteProblem(tx, tracker.id, problem.code, ctx.now()))
      return again(new Date(ctx.now().getTime() + CLOSED_WAIT_MS))
    }
  }
}

/** The page of the thread; of its workspace until there is one. */
export function pageOf(thread: Pick<ThreadRow, 'orgSlug' | 'workspaceId' | 'runnerProjectSlug' | 'runnerThreadId' | 'state'>, publicUrl: string): string {
  return linkOf(thread, publicUrl) ?? `${publicUrl.replace(/\/+$/, '')}/o/${encodeURIComponent(thread.orgSlug)}/agents/w/${encodeURIComponent(thread.workspaceId)}`
}

// ── what a thread tells ──────────────────────────────────────────────────────

export interface TicketWatchDeps {
  now: () => number
  logger: Logger
  /** To change the work items of the tickets; absent: they stay as they are. */
  workItems?: WorkItemsContext
}

/** Once in each process that changes threads. */
export function watchTicketRuns(deps: TicketWatchDeps): () => void {
  return onThreadChange('ticket_agents', async (tx, { before, after }) => {
    if (after.door !== 'ticket' || !before) return
    const at = new Date(deps.now())
    let run = await readRun(tx, { threadId: after.id }, { lock: true })
    if (!run) return
    const over = hasEnded(after)
    if (over && run.state === 'working') run = await saveRun(tx, run, { state: 'ended' }, at)
    // somebody went on with it in the app: the ticket's comments go on too
    else if (!over && run.state === 'ended' && !(await otherAtWork(tx, run))) run = await saveRun(tx, run, { state: 'working', endedAs: null, endedBy: null }, at)

    const asks = canAnswer(after)
    // an answer out of the ticket is a message that the thread does not have yet; one in the app goes to its runner directly
    const where = async () => ((await waitingMessages(tx, after.id)).some((m) => m.door === 'ticket') ? 'ticket' as const : 'app' as const)
    if (asks && (!canAnswer(before) || before.question?.text !== after.question?.text)) {
      const asked = (await commentsOfRound(tx, run)).filter((c) => c.kind === 'question').length
      if (canAnswer(before)) await questionAnswered(tx, run, await where())
      await wantComment(tx, run, 'question', asked + 1, { question: after.question! }, at)
    } else if (!asks && canAnswer(before)) {
      const answered = await where()
      await questionAnswered(tx, run, answered)
      // the text that changed while it waited: the answer in the ticket takes it along, one in the app does not
      if (run.textWaits && !over && answered === 'app') await enqueueHearTicket(tx, { address: run.address, ticketId: run.ticketId, textToo: true }, new Date(at.getTime() + 2_000))
    }
    await followWithItem(tx, deps, run, before, after)
    await enqueueWrite(tx, { runId: run.id }, new Date(at.getTime() + 500))
  })
}

const isOfOpenProject = async (tx: OrgTx, itemId: string): Promise<boolean> => {
  const item = await readItem(tx, itemId)
  return item !== null && (await findOpenProject(tx, item.projectId)) !== null
}

/** The status and the pull request of the ticket's work item, which its mapping sends: in progress while the agent works, in review with a pull request. A status that a person set stays. */
async function followWithItem(tx: OrgTx, deps: TicketWatchDeps, run: AgentRun, before: ThreadRow, after: ThreadRow): Promise<void> {
  const { askedBy } = run
  if (!deps.workItems || !askedBy) return
  // a new ticket can have an agent before it has its work item
  const isNew = run.itemId === null
  const itemId = run.itemId ?? (await itemOfTicket(tx, run.trackerId, run.ticketId))?.id
  // RPL-9: its project can only be read, and the agent ends in a moment (with-project.ts)
  if (!itemId || !(await isOfOpenProject(tx, itemId))) return
  if (isNew) run = await saveRun(tx, run, { itemId }, new Date(deps.now()))
  const actor: WorkItemActor = { userId: askedBy, source: 'agent', sourceRef: `cowork-thread:${after.id}` }
  const quietly = async (what: string, work: () => Promise<unknown>) => {
    try {
      await work()
    } catch (err) {
      if (!(err instanceof ApiError)) throw err
      deps.logger.info('An agent in a ticket could not change its work item', { event: 'ticket_agents.item_not_changed', run_id: run.id, item_id: run.itemId, change: what, code: err.code })
    }
  }
  const pr = after.pullRequest
  if (pr && (isNew || pr.url !== before.pullRequest?.url)) await quietly('link', () => addLink(tx, deps.workItems!, actor, itemId, { kind: 'pull_request', url: pr.url }, 'thread'))
  const waits = after.state === 'finished' && (pr?.state === 'open' || pr?.state === 'draft') && (isNew || before.state !== 'finished' || !before.pullRequest)
  const status: WorkItemStatus | null = waits ? 'in_review' : after.state === 'working' && (isNew || before.state !== 'working') ? 'in_progress' : null
  if (!status || !run.followsStatus) return
  const item = await readItem(tx, itemId)
  if (!item || item.status === status || item.status === 'done' || item.status === 'canceled') return
  const [byPerson] = await tx.named('ticket_agents.person_status')<{ id: string }>`
    select id from work_item_events where org_id = ${tx.orgId} and item_id = ${item.id} and field = 'status' and source = 'person' and at > ${run.roundAt} limit 1`
  if (byPerson) {
    await saveRun(tx, run, { followsStatus: false }, new Date(deps.now()))
    return
  }
  // the ticket stays whose it is, or nobody's: without a name the item would become the asker's, and with it the ticket
  await quietly('status', () => updateWorkItem(tx, deps.workItems!, actor, item.id, { status, assigneeId: item.assigneeId }, { ignoreVersion: true }))
}
