/**
 * JSY-2.2 (#1091): the job `trackers.send` `{ trackerId, failures }` tells the tickets of a project what changed here.
 *
 * - **What is due** is found by comparing, never from a list of events: a pair whose item or whose ticket is another than
 *   when the two were compared last. So nothing is lost while Jira is away for a week, and nothing is sent twice.
 * - **One job a project at a time** (`takeTurn`), which goes from ticket to ticket: two changes of one ticket cannot pass
 *   each other, and ten in a row are one.
 * - **Against the ticket as it is now**: tickets that seem to need something are read from Jira first, 50 at a time, so
 *   somebody's change of a minute ago is seen, and put right with a comment that says what it was.
 * - **Stop** and the kill switches count before the next call that changes something (`keepTurn`). So does a change of the settings: the turn ends, and
 *   what it sent by the old ones is compared again by the new ones.
 * - **A refusal** (the workflow, a missing field, a right) is kept on the pair with Jira's words, and the job goes on with
 *   the next ticket. It is tried again when one of the two sides or the settings change, once a day, or when a person asks.
 * - **Jira asks to wait, or is away**: nothing is sent before the time it named, or for 2 seconds, 4 seconds and so on up to
 *   5 minutes, as the reading does; the changes stay due. What only a person can mend, such as a token that has ended,
 *   ends the job with its reason on the page; it is tried again a quarter of an hour later, or once the token is replaced.
 * - **A fault of ours** with one ticket (`broken`) keeps no other back: it stays due, and each later job tries it again.
 * - **A value on its way** is noted before it is sent (`noteOnItsWay`): when this process ends in between, the next look
 *   takes the ticket's value for what it is and blames nobody in Jira for it.
 *
 * Logs hold ids, counts and codes, never a key, a name or Jira's words.
 */
import { sqlState, type OrgTx } from '@nexgile/db'
import type { PersonalDataPolicy, TrackerConnectionKind, TrackerOwners } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import type { JobContext } from '../../jobs/registry.ts'
import { ConnectionProblem } from '../../knowledge/connections/kinds.ts'
import { openConnection, openConnectionWith, type ConnectionDeps } from '../../knowledge/connections/service.ts'
import type { ConnectionSession } from '../../knowledge/connections/session.ts'
import { personalDataOn, personalDataPolicy } from '../../knowledge/personal-data/policy.ts'
import type { Counter } from '../../observability/metrics.ts'
import { findOpenProject, readOnlyRow } from '../../specs/authz.ts'
import { keyOf } from '../../specs/work-items/records.ts'
import { recordPutRight, recordTicketChange, type WorkItemsContext } from '../../specs/work-items/service.ts'
import type { TrackerClient } from '../client.ts'
import { TrackerError } from '../errors.ts'
import { commentRuleOf } from '../comments.ts'
import { rowOf, storeTickets } from '../items.ts'
import { clientOf as productClient, productOf, READ_NOW } from '../products.ts'
import { connectionProblem, PASSES, waitUntil } from '../read.ts'
import { copiedFieldsOf, findTracker, heldUntil, holdTracker, isUuid, type TrackerRow } from '../store.ts'
import { applySoon, enqueueHear } from '../sync/queue.ts'
import { sendsOf, type Known } from '../sync/rules.ts'
import { syncOf, wantRead } from '../sync/store.ts'
import type { TicketWriter } from '../writer.ts'
import { compare, meantBy, ticketNow, type Compared, type Meant } from './compare.ts'
import { deliver, type Delivered } from './deliver.ts'
import { enqueueSend, TRACKER_SEND_JOB } from './queue.ts'
import { knownAfter } from './rules.ts'
import { endTurn, isChangedTurn, keepTurn, moreToSend, noteOnItsWay, pairsToSend, settleSent, takeTurn, writerCredential, type PairToSend } from './store.ts'

export const TRACKER_SENDING_FLAG = 'specs.tracker_sending'
const SEND_TURN_MS = 20_000
/** After a problem that only a person can mend. A new token, or Start, asks again at once. */
const CLOSED_WAIT_MS = 15 * 60_000
/** Pairs that are compared with the copy in one step. */
const COMPARED = 200
/** Projects that one pass of the schedule looks at. */
const DUE_BATCH = 200

/** `sent`: the ticket has the item's values now; `refused`: Jira did not take all of them; `failed`: this service could not. */
export type SendResult = 'sent' | 'refused' | 'failed'
export type SendOutcome = 'done' | 'went_on' | 'waiting' | 'stopped' | 'off'

export interface SendDeps {
  connections: ConnectionDeps
  /** All kill switches of the sending, for the organisation. */
  enabled(orgId: string): boolean
  auditSink: AuditSink
  publicUrl: string
  onActivityJob?: (subscriber: string) => void
  /** `tracker_sends_total{result}` */
  sends?: Counter
}
export interface SendOptions {
  turnMs?: number
  random?: () => number
  client?: (kind: TrackerConnectionKind, session: ConnectionSession) => TrackerClient
}

type SendContext = Pick<JobContext, 'orgId' | 'db' | 'log' | 'signal' | 'now' | 'attempt' | 'maxAttempts'>

const contextOf = (deps: Pick<SendDeps, 'auditSink' | 'onActivityJob'>, ctx: Pick<SendContext, 'log' | 'now'>): WorkItemsContext => ({ audit: deps.auditSink, now: () => ctx.now().getTime(), ...(deps.onActivityJob ? { onActivityJob: deps.onActivityJob } : {}), logger: ctx.log })

export async function itemAddress(tx: OrgTx, publicUrl: string, projectId: string): Promise<(key: string) => string> {
  const [row] = await tx.named('trackers.sending.address')<{ slug: string; key: string }>`
    select o.slug, p.key from spec_projects p join organizations o on o.id = p.org_id where p.org_id = ${tx.orgId} and p.id = ${projectId}`
  const base = publicUrl.replace(/\/+$/, '')
  return (key) => (row ? `${base}/o/${encodeURIComponent(row.slug)}/specs/${encodeURIComponent(row.key)}/items/${encodeURIComponent(key)}` : base)
}

/** The calls that change tickets, signed with the token that may write. */
export async function openWriter(deps: ConnectionDeps, orgId: string, tracker: Pick<TrackerRow, 'kind' | 'connectionId' | 'externalId' | 'key'>, signal?: AbortSignal): Promise<TicketWriter> {
  const connectionId = tracker.connectionId!
  const given = await deps.db.withOrg(orgId, (tx) => writerCredential(tx, deps.decryptForOrg, connectionId), { name: 'trackers.writer' })
  if (!given) throw new ConnectionProblem('credential_refused', 'There is no token that may write.')
  return productOf(tracker.kind).writer(await openConnectionWith(deps, orgId, connectionId, given, signal), tracker)
}

export const ticketQuery = (tracker: TrackerRow) => ({ project: tracker.externalId, fields: copiedFieldsOf(tracker).map((f) => f.id), epicField: tracker.shape.epicField ?? null, sprintField: tracker.shape.sprintField ?? null, comments: false })

/** Reads tickets again and stores them; what else changed in them is applied to their items by the job that does it. Their comments stay as they are until the next run. */
export async function readAgain(db: SendContext['db'], orgId: string, tracker: TrackerRow, client: Pick<TrackerClient, 'some'>, ids: readonly string[], policy: PersonalDataPolicy | null, now: () => Date): Promise<Set<string>> {
  const tickets = await client.some(ids, ticketQuery(tracker))
  await db.withOrg(
    orgId,
    async (tx) => {
      await holdTracker(tx, tracker.id)
      const { added, changed } = await storeTickets(tx, tracker.id, tickets.map((t) => rowOf(t, policy, commentRuleOf(tracker.config))), now())
      if (added + changed > 0) await applySoon(tx, tracker.id)
    },
    { name: 'trackers.read_again' },
  )
  return new Set(tickets.map((t) => t.externalId))
}

interface Sent extends Compared {
  delivered: Delivered
}

/** Stores what became of the tickets that were changed, once they were read again. `again`: they stay due, as the settings changed since. */
export async function settle(tx: OrgTx, deps: Pick<SendDeps, 'auditSink' | 'onActivityJob'>, ctx: Pick<SendContext, 'log' | 'now'>, trackerId: string, sent: readonly Sent[], owners: TrackerOwners, meant: Meant, again = false): Promise<void> {
  const after = new Map((await pairsToSend(tx, trackerId, { only: sent.map((s) => s.pair.id) })).map((p) => [p.id, p]))
  for (const { pair, item, plan, delivered } of sent) {
    const now = after.get(pair.id)
    if (!now) continue
    const known = knownAfter(plan, pair.known, delivered.took, ticketNow(now, meant))
    await keep(tx, deps, ctx, { pair: { ...pair, digest: now.digest }, item }, owners, { known, forget: Object.keys(plan.sent), problems: [...plan.problems, ...delivered.problems], again })
  }
}

/** What is known of a pair now. Of a ticket that was just made, what Jira sets from now on is none of the sender's business any more. */
async function keep(tx: OrgTx, deps: Pick<SendDeps, 'auditSink' | 'onActivityJob'>, ctx: Pick<SendContext, 'log' | 'now'>, { pair, item }: Pick<Compared, 'pair' | 'item'>, owners: TrackerOwners, to: { known: Known; forget?: string[]; problems: Compared['pair']['problems']; again?: boolean }): Promise<void> {
  const sends = new Set<string>(sendsOf(owners))
  const problems = to.problems.filter((p) => sends.has(p.field))
  const known = Object.fromEntries(Object.entries(to.known).filter(([field]) => sends.has(field)))
  await settleSent(tx, pair.id, { version: pair.version, digest: to.again ? null : pair.digest, known, ...(to.forget ? { forget: to.forget } : {}), problems, ...(pair.starts ? { started: problems.length < to.problems.length ? 'some' : 'all' } : {}) })
  if (problems.length < to.problems.length) await applySoon(tx, pair.trackerId)
  if (!Bun.deepEquals(problems, pair.problems)) await recordTicketChange(tx, contextOf(deps, ctx), item, { there: true, problems: problems.map((p) => p.field) })
}

export function createSendHandler(deps: SendDeps, options: SendOptions = {}) {
  const random = options.random ?? Math.random
  const clientOf = options.client ?? productClient

  return async function send(payload: Record<string, unknown>, ctx: SendContext): Promise<SendOutcome> {
    const { trackerId, failures } = payload
    if (!ctx.orgId || !isUuid(trackerId) || typeof failures !== 'number' || !Number.isInteger(failures) || failures < 0) throw new TypeError(`${TRACKER_SEND_JOB}: payload needs trackerId and failures`)
    const orgId = ctx.orgId
    if (!deps.enabled(orgId)) return 'off'
    const inTx = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => ctx.db.withOrg(orgId, work, { name: `trackers.${name}` })
    const until = performance.now() + (options.turnMs ?? SEND_TURN_MS)
    const holder = Bun.randomUUIDv7()

    const ready = await inTx('send_take', async (tx) => {
      const tracker = await findTracker(tx, trackerId)
      if (!tracker || tracker.state !== 'active' || !tracker.connectionId || !(await findOpenProject(tx, tracker.projectId))) return null
      const sync = await syncOf(tx, trackerId)
      // Jira told a run through the same connection to wait: the schedule comes again
      if (await heldUntil(tx, tracker, ctx.now(), null)) return null
      if (!(await moreToSend(tx, trackerId, [])) || !(await takeTurn(tx, trackerId, holder, ctx.now()))) return null
      return { tracker, owners: sync.owners, meant: await meantBy(tx, tracker, sync), policy: personalDataOn(orgId) ? await personalDataPolicy(tx) : null, address: await itemAddress(tx, deps.publicUrl, tracker.projectId) }
    })
    if (!ready) return 'off'
    const { tracker, owners, meant, policy, address } = ready

    const results: Record<SendResult, number> = { sent: 0, refused: 0, failed: 0 }
    let sentAt: Date | null = null
    /** Pairs of this turn that stay due: Jira does not show their ticket, or this service failed. */
    const passed = new Set<string>()
    const may = async () => !ctx.signal.aborted && deps.enabled(orgId) && inTx('send_keep', (tx) => keepTurn(tx, trackerId, holder, ctx.now()))

    /** Ends the turn, with a job after it when there is more to send. */
    const end = async (of: { until?: Date; problem?: ConnectionProblem; failures?: number; outcome: SendOutcome }): Promise<SendOutcome> => {
      const again = await inTx('send_end', async (tx) => {
        const turn = await endTurn(tx, trackerId, holder, { sentAt, until: of.until ?? null, problem: of.problem?.code ?? null })
        const more = (turn === 'changed' || (turn === 'ended' && of.outcome !== 'stopped')) && (await moreToSend(tx, trackerId, turn === 'changed' ? [] : [...passed]))
        if (more) await enqueueSend(tx, trackerId, of.failures ?? 0, of.until)
        return more
      })
      for (const result of ['sent', 'refused', 'failed'] as const) if (results[result] > 0) deps.sends?.inc({ result }, results[result])
      const outcome = of.outcome === 'done' && again ? 'went_on' : of.outcome
      if (Object.values(results).some((n) => n > 0) || outcome === 'waiting' || of.problem) ctx.log.info('Changes sent to a tracker', { event: 'trackers.sent', org_id: orgId, tracker_id: trackerId, ...results, outcome, reason: of.problem?.code })
      return outcome
    }

    try {
      const writer = await openWriter(deps.connections, orgId, tracker, ctx.signal)
      const reader = clientOf(tracker.kind, await openConnection(deps.connections, orgId, tracker.connectionId!, ctx.signal))
      const over = () => ctx.signal.aborted || performance.now() >= until
      while (!over()) {
        const wanting = await compared()
        if (wanting === null) break
        if (wanting.length === 0) continue
        const there = await readAgain(ctx.db, orgId, tracker, reader, wanting.map((c) => c.pair.externalId), policy, ctx.now)
        await missed(wanting.filter((c) => !there.has(c.pair.externalId)))
        const sent: Sent[] = []
        let stopped = false
        for (const { pair } of wanting) {
          if (!there.has(pair.externalId) || over()) continue
          const delivered = await one(writer, pair.id).catch((error: unknown) => {
            if (ctx.signal.aborted || connectionProblem(error) || sqlState(error)) throw error
            broken(pair, error)
            return null
          })
          if (delivered === 'stopped') {
            stopped = true
            break
          }
          if (delivered) sent.push(delivered)
        }
        await readBack(reader, sent)
        if (stopped) return await end({ outcome: 'stopped' })
      }
      return await end({ outcome: 'done' })
    } catch (err) {
      const problem = connectionProblem(err)
      if (problem && PASSES.has(problem.code)) {
        const at = waitUntil(problem, failures, ctx.now(), random)
        return end({ outcome: 'waiting', until: at, problem, failures: Math.min(failures + 1, 1_000) })
      }
      if (problem) return end({ outcome: 'stopped', problem, until: new Date(ctx.now().getTime() + CLOSED_WAIT_MS) })
      results.failed++
      ctx.log.warn('Changes could not be sent to a tracker', { event: 'trackers.send_error', tracker_id: trackerId, attempt: ctx.attempt, error: err instanceof Error ? err.name : 'error', sql_state: sqlState(err) ?? undefined })
      await end({ outcome: 'stopped' })
      if (ctx.attempt < ctx.maxAttempts) throw new TrackerError('internal')
      return 'stopped'
    }

    /** The next pairs whose ticket seems to need something; those that need nothing are settled. Null: none is due any more. */
    async function compared(): Promise<Compared[] | null> {
      return inTx('send_compare', async (tx) => {
        await holdTracker(tx, tracker.id)
        if (await isChangedTurn(tx, tracker.id, holder)) return null
        const pairs = await pairsToSend(tx, tracker.id, { limit: COMPARED, except: [...passed] })
        if (pairs.length === 0) return null
        const wanting: Compared[] = []
        for (const one of await compare(tx, pairs, owners, meant, ctx.now(), broken)) {
          if (one.plan.steps.length > 0) wanting.push(one)
          else await nothingToSend(tx, one)
        }
        return wanting.slice(0, READ_NOW)
      })
    }
    /** A fault of ours with one ticket: it stays due for a later job, and the others go on. */
    function broken(pair: Pick<PairToSend, 'id'>, error: unknown): void {
      passed.add(pair.id)
      results.failed++
      ctx.log.warn('A ticket could not be told what changed', { event: 'trackers.send_error', org_id: orgId, tracker_id: trackerId, pair_id: pair.id, error: error instanceof Error ? error.name : 'error' })
    }
    async function nothingToSend(tx: OrgTx, compared: Compared): Promise<void> {
      await keep(tx, deps, ctx, compared, owners, compared.plan)
    }

    /** One ticket, as both sides are now. Null: it needs nothing any more, or Jira does not show it. */
    async function one(to: TicketWriter, pairId: string): Promise<Sent | 'stopped' | null> {
      const found = await inTx('send_one', async (tx) => {
        if (await isChangedTurn(tx, tracker.id, holder)) return 'stopped' as const
        const [now] = await compare(tx, await pairsToSend(tx, tracker.id, { only: [pairId] }), owners, meant, ctx.now(), broken)
        if (!now) {
          passed.add(pairId)
          return null
        }
        if (now.plan.steps.length === 0) {
          await nothingToSend(tx, now)
          return null
        }
        await noteOnItsWay(tx, pairId, now.plan.sent)
        return now
      })
      if (!found || found === 'stopped') return found
      const { pair, item, plan } = found
      const delivered = await deliver(to, { id: pair.externalId, closed: pair.ticket.category === 'done', statusId: pair.ticket.statusId }, plan, { key: keyOf(item), url: address(keyOf(item)) }, meant.there, may)
      if (delivered.end === 'gone') await missed([found])
      if (delivered.took.size > 0) sentAt = ctx.now()
      // at once, so that it is said also when Jira cannot be reached for the next question
      const back = plan.steps.filter((s) => s.putsBack && delivered.took.has(s.field))
      if (back.length > 0) await inTx('send_put_right', (tx) => recordPutRight(tx, contextOf(deps, ctx), item, back, pair.key))
      if (delivered.end !== 'done') return delivered.end === 'stopped' ? 'stopped' : null
      results[delivered.problems.length > 0 ? 'refused' : 'sent']++
      return { ...found, delivered }
    }

    async function readBack(reader: TrackerClient, sent: readonly Sent[]): Promise<void> {
      if (sent.length === 0) return
      await readAgain(ctx.db, orgId, tracker, reader, sent.map((s) => s.pair.externalId), policy, ctx.now)
      await inTx('send_settle', async (tx) => {
        await holdTracker(tx, tracker.id)
        const isChanged = await isChangedTurn(tx, tracker.id, holder)
        await settle(tx, deps, ctx, tracker.id, sent, isChanged ? (await syncOf(tx, tracker.id)).owners : owners, meant, isChanged)
      })
    }

    /** Jira does not show these tickets: the job that reads named tickets finds out whether they are gone. */
    async function missed(gone: readonly Compared[]): Promise<void> {
      if (gone.length === 0) return
      for (const { pair } of gone) passed.add(pair.id)
      await inTx('send_missed', async (tx) => {
        let start = false
        for (const { pair } of gone) start = (await wantRead(tx, tracker.id, pair.externalId, ctx.now())) || start
        if (start) await enqueueHear(tx, tracker.id)
      })
    }
  }
}

/**
 * `trackers.send_due`: starts the sending of each project that has something to send and no job for it. Where more projects send than one pass looks at, it
 * takes them in any order: most of them have nothing to send and stay, so those that come first in a fixed order would keep the others from it for ever.
 */
export async function startDueSends(deps: Pick<SendDeps, 'enabled'>, ctx: Pick<JobContext, 'db' | 'now' | 'log'>, most = DUE_BATCH): Promise<number> {
  const due = await ctx.db.system(
    'trackers.send_due',
    (tx) => tx.named('trackers.send_due')<{ orgId: string; id: string }>`
      select s.org_id as "orgId", s.tracker_id as id from tracker_sync s join tracker_projects p on p.org_id = s.org_id and p.id = s.tracker_id
        join organizations o on o.id = s.org_id join spec_projects j on j.org_id = p.org_id and j.id = p.project_id
      where s.state = 'on' and s.sending = 'on' and (s.send_at is null or s.send_at <= ${ctx.now()}) and p.state = 'active' and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null and j.archived_at is null and not ${readOnlyRow(tx, tx.fragment`j`)}
      order by random() limit ${most}`,
    { name: 'trackers.send_due' },
  )
  let started = 0
  for (const { orgId, id } of due) {
    if (!deps.enabled(orgId)) continue
    const more = await ctx.db.withOrg(
      orgId,
      async (tx) => {
        const there = await moreToSend(tx, id, [])
        if (there) await enqueueSend(tx, id)
        return there
      },
      { name: 'trackers.send_start' },
    )
    if (more) started++
  }
  return started
}
