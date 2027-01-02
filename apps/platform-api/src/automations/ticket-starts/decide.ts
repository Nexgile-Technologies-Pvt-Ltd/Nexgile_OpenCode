/**
 * DOR-7 (#2312): the job `ticket_agents.hear` `{ address, ticketId, failures, textToo }` looks at a ticket of which a webhook said
 * something (news.ts), as it is now, and decides what an agent has to do with it:
 *
 * - **Start.** The ticket is an account's of ours, or a comment names one, and the one who did that may give an agent work: a member whose
 *   account is linked, with a role that the project's settings name, read now. The work is a thread of Cowork through the door `ticket`
 *   (cowork/threads/service.ts), with that member's rights and the limits of the organisation. Nothing else starts it.
 * - **Tell.** A comment that is for the agent (it names it, answers it, or comes while its question waits) goes to its thread, and so does
 *   a title or a text that changed. A question is answered by a comment only, never by a changed text.
 * - **Stop.** The ticket was taken away from our accounts, closed, or is gone, or somebody stopped the agent where the tracker shows its work.
 * - **Refuse.** Who may not is told once, with the same words whether nobody knows them or they lack the right.
 *
 * What a webhook says is only the hint: who holds the ticket, what a comment says and who wrote it last are read from the tracker again.
 * Our own accounts and comments start nothing, and neither does a program, so no agent answers itself or another one.
 *
 * One job at a time looks at a ticket (`takeNews`). Every step is one transaction with the note that it was done, and has a key of the
 * change that caused it, so a job that is killed anywhere is done again without doing anything twice. A tracker that is away is asked
 * again for a day. Logs hold ids and codes only.
 */
import { sqlState, type OrgTx } from '@nexgile/db'
import { maskSecretLines } from '@nexgile/shared/artifacts/secret-check'
import { redactSecretsInMarkdown } from '@nexgile/shared/utils/redaction-in-markdown'
import { whatIsMissing } from '../../cowork/threads/refused.ts'
import { mayWork, needsNewWorkspace, refusedAtDoor, sendMessage, startThread, stopAtDoor, type DoorCaller } from '../../cowork/threads/service.ts'
import { readThreadRow, type ThreadRow } from '../../cowork/threads/store.ts'
import { archivedRepositories, projectRepositories, usualRepository } from '../../handoff/workspaces.ts'
import { ApiError } from '../../http/errors.ts'
import type { JobContext } from '../../jobs/registry.ts'
import { ConnectionProblem } from '../../knowledge/connections/kinds.ts'
import { openConnection, openConnectionWith, type ConnectionDeps } from '../../knowledge/connections/service.ts'
import { isOwnBudget } from '../../modules/usage/budget-gate.ts'
import { personalDataOn, personalDataPolicy } from '../../knowledge/personal-data/policy.ts'
import { findOpenProject } from '../../specs/authz.ts'
import { ticketAddress, type ReadTicket } from '../../trackers/client.ts'
import { commentRuleOf, readingOf } from '../../trackers/comments.ts'
import { TrackerError } from '../../trackers/errors.ts'
import { cleaned } from '../../trackers/items.ts'
import { clientOf, productOf } from '../../trackers/products.ts'
import { connectionProblem, PASSES, waitUntil } from '../../trackers/read.ts'
import { ticketQuery } from '../../trackers/send/send.ts'
import { writerCredential } from '../../trackers/send/store.ts'
import { findTracker, heldUntil, type TrackerRow } from '../../trackers/store.ts'
import { personOf } from '../../trackers/sync/store.ts'
import type { SaidComment, TalkAccount } from '../../trackers/talk.ts'
import { mayStartIn } from '../label-starts/checks.ts'
import { readOrgPause } from '../store.ts'
import { textDigest, TOO_LATE_MS } from './news.ts'
import { enqueueHearTicket, enqueueWrite, TICKET_HEAR_JOB, type HearPayload } from './queue.ts'
import {
  agentProject, followersOf, insertRun, isNamed, isOwn, itemOfTicket,  letNewsGo, newsDone, noteProblem, ownAmong, readRun, runOfTicket, saveAccounts, saveRun, takeNews, tokensSince, wantComment, wantRefusal, writingOf,
  type AgentProject, type AgentRun, type NewsRow,
} from './store.ts'
import { againWords, canAnswer, changedWords, messageWords, taskWords, type Refusal } from './words.ts'

/** Somebody else looks at the ticket: its news are looked at again then. */
const BUSY_MS = 5_000
/** Accounts are asked for again after that, also when no token changed: an account can be renamed. */
export const ACCOUNTS_KEPT_MS = 86_400_000
/** A thread that ended goes on when the ticket asks for more, for so long; then a new one starts. */
const GOES_ON_MS = 30 * 86_400_000
/** Taken away and given back within that time, it is the same run, with the same comments. */
const GIVEN_BACK_MS = 10 * 60_000
/** Comments of the ticket that come along with the work. */
const COMMENTS_ALONG = 30
const COMMENT_CHARS = 4_000
const TEXT_CHARS = 60_000

export type HearResult =
  | 'started' | 'went_on' | 'told' | 'stopped' | 'refused' | 'works_already' | 'own' | 'program' | 'limited' | 'not_for_it' | 'nobody' | 'gone' | 'too_late' | 'same_text' | 'off'
export type HearOutcome = 'nothing' | 'busy' | 'waiting' | 'done' | 'stopped'

export interface TicketAgentDeps {
  connections: ConnectionDeps
  /** The switch `cloud.ticket_agents`, and those of what it stands on. */
  enabled(orgId: string): boolean
  /** The kill switch `specs.tracker_comments`: while off, no comment is read. */
  comments(orgId: string): boolean
  publicUrl: string
  /** `ticket_agent_news_total{result}` */
  heard?: { inc(labels: { result: string }): void }
}
export interface HearOptions {
  random?: () => number
}

type HearContext = Pick<JobContext, 'orgId' | 'db' | 'log' | 'signal' | 'now' | 'jobId' | 'attempt' | 'maxAttempts'>

interface Place {
  tracker: TrackerRow
  settings: AgentProject | null
}

/** Whose accounts the tokens of a connection are: the one that reads, and the one that writes. A `ConnectionProblem` when one is not there or is refused. */
export async function askAccounts(deps: ConnectionDeps, orgId: string, tracker: Pick<TrackerRow, 'kind' | 'connectionId'>, signal?: AbortSignal): Promise<TalkAccount[]> {
  const talk = productOf(tracker.kind).talk!
  const connectionId = tracker.connectionId!
  const given = await deps.db.withOrg(orgId, (tx) => writerCredential(tx, deps.decryptForOrg, connectionId), { name: 'ticket_agents.writer' })
  if (!given) throw new ConnectionProblem('credential_refused', 'There is no token that may write.')
  const reads = await talk.me(await openConnection(deps, orgId, connectionId, signal))
  const writes = await talk.me(await openConnectionWith(deps, orgId, connectionId, given, signal))
  return reads.id === writes.id ? [writes] : [writes, reads]
}

/** The settings with the accounts as they are: asked for again when a token was changed since, and once a day. */
export async function accountsNow<S extends AgentProject>(deps: Pick<TicketAgentDeps, 'connections'>, ctx: Pick<JobContext, 'db' | 'signal' | 'now'> & { orgId: string }, tracker: Pick<TrackerRow, 'id' | 'kind' | 'connectionId'>, settings: S): Promise<S> {
  const inTx = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => ctx.db.withOrg(ctx.orgId, work, { name: `ticket_agents.${name}` })
  const since = await inTx('tokens', (tx) => tokensSince(tx, tracker.id))
  const at = settings.accountsAt
  if (at && (!since || since <= at) && ctx.now().getTime() - at.getTime() < ACCOUNTS_KEPT_MS) return settings
  const accounts = await askAccounts(deps.connections, ctx.orgId, tracker, ctx.signal)
  await inTx('accounts', async (tx) => {
    await saveAccounts(tx, tracker.id, accounts, ctx.now())
    await noteProblem(tx, tracker.id, null, ctx.now())
  })
  return { ...settings, accounts, accountsAt: ctx.now() }
}

const REFUSED_BY: Readonly<Record<string, Refusal>> = { not_found: 'no_workspace', forbidden: 'no_workspace', quota_exceeded: 'limits', rate_limited: 'limits', limit_reached: 'limits', payment_required: 'limits', validation_failed: 'text' }
const reasonOf = (err: ApiError): string | null => {
  const reason = (err.details as { reason?: unknown } | null | undefined)?.reason
  return typeof reason === 'string' ? reason : null
}
/** The project was archived, or its system switched off, since the ticket was looked at: nothing begins, and nothing is said. */
class ProjectOver extends Error {}

/** Why work did not begin, as the ticket may say it; null: this is no answer but a fault, and is tried again. */
function refusalOf(err: unknown): Refusal | 'off' | null {
  if (!(err instanceof ApiError) || err.code === 'internal' || err.code === 'unavailable') return null
  if (needsNewWorkspace(err)) return 'no_workspace'
  if (err.code === 'feature_disabled' || err.code === 'org_suspended' || err.code === 'own_key_refused') return 'off'
  if (reasonOf(err) === 'repository_archived') return 'repository_archived'
  if (reasonOf(err) === 'too_many_waiting') return 'too_many_waiting'
  if (isOwnBudget(err)) return 'budget'
  return REFUSED_BY[err.code] ?? 'failed'
}

export function createTicketHearHandler(deps: TicketAgentDeps, options: HearOptions = {}) {
  const random = options.random ?? Math.random

  return async function hear(payload: Record<string, unknown>, ctx: HearContext): Promise<HearOutcome> {
    /** Of the ticket's id (`placeOf`), and not always that of the tracker. */
    const { address, ticketId, failures, textToo } = payload as unknown as HearPayload
    if (!ctx.orgId || typeof address !== 'string' || typeof ticketId !== 'string' || typeof failures !== 'number') throw new TypeError(`${TICKET_HEAR_JOB}: payload needs address, ticketId and failures`)
    const orgId = ctx.orgId
    const holder = ctx.jobId
    const inTx = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => ctx.db.withOrg(orgId, work, { name: `ticket_agents.${name}` })
    const later = (at: Date, tries: number) => inTx('later', async (tx) => {
      await letNewsGo(tx, holder)
      await enqueueHearTicket(tx, { address, ticketId, failures: tries, textToo }, at)
    })

    const taken = await inTx('take', (tx) => takeNews(tx, address, ticketId, holder, ctx.now()))
    if (taken === 'busy') {
      await later(new Date(ctx.now().getTime() + BUSY_MS), failures)
      return 'busy'
    }
    const old = taken.filter((n) => ctx.now().getTime() - n.toldAt.getTime() > TOO_LATE_MS)
    const news = taken.filter((n) => !old.includes(n))
    if (old.length > 0) await settle(old, 'too_late')
    if (news.length === 0 && !textToo) return 'nothing'

    let reading: Place | null = null
    try {
      return await look()
    } catch (err) {
      const problem = err instanceof TrackerError ? err : connectionProblem(err)
      if (!problem) {
        ctx.log.warn('What was said of a ticket could not be looked at', { event: 'ticket_agents.hear_error', attempt: ctx.attempt, error: err instanceof Error ? err.name : 'error', code: err instanceof ApiError ? err.code : undefined, sql_state: sqlState(err) ?? undefined })
        if (ctx.attempt < ctx.maxAttempts) {
          await inTx('let_go', (tx) => letNewsGo(tx, holder)).catch(() => {})
          throw err
        }
        await settle(news, 'gone')
        return 'stopped'
      }
      if (problem instanceof ConnectionProblem && PASSES.has(problem.code)) {
        await later(waitUntil(problem, failures, ctx.now(), random), Math.min(failures + 1, 1_000))
        return 'waiting'
      }
      // only a person can mend this one: the page of the settings says it, and the news wait for a day
      const place = reading as Place | null
      if (place) await inTx('problem', (tx) => noteProblem(tx, place.tracker.id, problem.code, ctx.now()))
      ctx.log.info('A tracker did not let the ticket of an agent be read', { event: 'ticket_agents.hear_stopped', org_id: orgId, tracker_id: place?.tracker.id, reason: problem.code })
      await later(new Date(ctx.now().getTime() + 15 * 60_000), failures)
      return 'waiting'
    }

    async function settle(rows: readonly NewsRow[], result: HearResult, tx?: OrgTx): Promise<void> {
      if (rows.length === 0) return
      const write = (in_: OrgTx) => newsDone(in_, holder, rows.map((r) => ({ id: r.id, result })), ctx.now())
      await (tx ? write(tx) : inTx('settled', write))
      for (const _ of rows) deps.heard?.inc({ result })
    }

    async function look(): Promise<HearOutcome> {
      const scene = await inTx('scene', async (tx) => {
        const run = await runOfTicket(tx, address, ticketId)
        const places: Place[] = []
        for (const id of await followersOf(tx, [...new Set([...news.map((n) => n.trackerId), ...(run ? [run.trackerId] : [])])])) {
          const tracker = await findTracker(tx, id)
          if (tracker?.connectionId && productOf(tracker.kind).talk) places.push({ tracker, settings: await agentProject(tx, id) })
        }
        return { run, places, policy: personalDataOn(orgId) ? await personalDataPolicy(tx) : null }
      })
      let { run } = scene
      const { places, policy } = scene
      const isOn = deps.enabled(orgId)
      const wants = (p: Place) => p.settings?.assigned === true || p.settings?.mentioned === true
      const main = (run?.state === 'working' ? places.find((p) => p.tracker.id === run!.trackerId) : undefined) ?? places.find(wants) ?? places[0]
      if (!main || (!isOn && run?.state !== 'working')) {
        await settle(news, main ? 'off' : 'gone')
        return 'done'
      }
      reading = main
      const { tracker } = main
      const held = await inTx('held', (tx) => heldUntil(tx, tracker, ctx.now(), null))
      if (held) {
        await later(held, failures)
        return 'waiting'
      }
      for (const p of places) if (p === main || wants(p)) await refresh(p)
      const accounts = places.flatMap((p) => p.settings?.accounts ?? [])

      const session = await openConnection(deps.connections, orgId, tracker.connectionId!, ctx.signal)
      const [ticket = null] = await clientOf(tracker.kind, session).some([ticketId], ticketQuery(tracker))
      const talk = productOf(tracker.kind).talk!
      /** Where the people and the pages of the tracker are. */
      const site = tracker.address
      const holdsIt = (of: readonly TalkAccount[]) => isOwn(of, ticket?.assigneeId) || isOwn(of, ticket?.agentId)
      const works = () => run?.state === 'working'
      /** Read once, and only when something needs them; `ours`: the ones that an agent wrote. */
      let comments: Promise<SaidComment[]> | null = null
      let ours = new Set<string>()

      // ── does it end? ──
      const of = (kind: NewsRow['kind']) => news.filter((n) => n.kind === kind)
      const assigned = of('assignee').at(-1)
      if (works()) {
        const why = !ticket ? 'gone' : of('status').length > 0 && ticket.category === 'done' ? 'closed' : of('stop').length > 0 ? 'told_to' : of('assignee').some((n) => isOwn(accounts, n.fromAccount)) && !holdsIt(accounts) ? 'taken_away' : null
        if (why) {
          const by = why === 'closed' ? of('status').at(-1) : why === 'told_to' ? of('stop').at(-1) : why === 'taken_away' ? of('assignee').findLast((n) => isOwn(accounts, n.fromAccount)) : undefined
          await stop(why, by)
          run = await inTx('run', (tx) => runOfTicket(tx, address, ticketId))
        }
      }
      if (!ticket) {
        await settle(news, 'gone')
        return 'done'
      }
      await settle([...of('status'), ...of('stop')], 'stopped')

      // ── the text ──
      if ((of('text').length > 0 || textToo) && works()) await tellText(ticket)
      await settle(of('text'), 'same_text')

      // ── the ticket was given to us ──
      if (assigned) {
        const isOurs = holdsIt(accounts) && isOwn(accounts, assigned.toAccount)
        const by = assigned.account ? { id: assigned.account, name: assigned.accountName } : null
        const place = places.find((p) => p.settings?.assigned && holdsIt(p.settings.accounts))
        if (!isOurs || !place || ticket.category === 'done') await settle(of('assignee'), run?.endedAs === 'taken_away' ? 'stopped' : 'not_for_it')
        else if (works()) await settle(of('assignee'), 'works_already')
        else if (!by || isOwn(accounts, by.id)) await settle(of('assignee'), by ? 'own' : 'nobody')
        else await begin(place, 'assigned', by, null, of('assignee'), ticket)
      }

      // ── comments ──
      for (const n of of('comment')) await comment(n, ticket)
      return 'done'

      // ── each of them ───────────────────────────────────────────────────────

      async function refresh(p: Place): Promise<void> {
        if (p.settings) p.settings = await accountsNow(deps, { ...ctx, orgId }, p.tracker, p.settings)
      }

      async function stop(why: NonNullable<AgentRun['endedAs']>, by: NewsRow | undefined): Promise<void> {
        await inTx('stop', async (tx) => {
          const now = await readRun(tx, { id: run!.id }, { lock: true })
          const thread = now && (await readThreadRow(tx, now.threadId, { lock: true }))
          if (!now || !thread) return
          const userId = by?.account ? await personOf(tx, site, by.account) : null
          await saveRun(tx, now, { state: 'ended', endedAs: why, endedBy: by?.account ?? null }, ctx.now())
          await stopAtDoor(tx, thread, userId ? { userId } : { webhook: `${tracker.kind}:${tracker.id}` }, why === 'told_to' ? 'Somebody stopped the agent in the ticket.' : `The ticket was ${why === 'closed' ? 'closed' : why === 'gone' ? 'moved or deleted' : 'taken away from the agent'}.`)
          await enqueueWrite(tx, { runId: now.id })
          if (by) await settle([by], 'stopped', tx)
        })
        ctx.log.info('An agent stopped with its ticket', { event: 'ticket_agents.stopped', org_id: orgId, run_id: run!.id, reason: why })
      }

      /** What the ticket says now, as the organisation lets it be kept. */
      function textOf(t: ReadTicket): { title: string; body: string } {
        const may = (text: string, max: number, instead: string) => {
          const came = cleaned(text, max, policy)
          return 'text' in came ? came.text : instead
        }
        return { title: may(t.title, 500, t.key), body: may(t.body, TEXT_CHARS, '(The text is not shown here, because it holds a secret or personal data.)') }
      }

      async function tellText(t: ReadTicket): Promise<void> {
        const digest = textDigest(t)
        const known = run!
        const rows = of('text')
        if (known.textDigest === digest && !known.textWaits) return
        const thread = await inTx('thread', (tx) => readThreadRow(tx, known.threadId))
        if (!thread) return
        const last = rows.at(-1)
        // a changed text is no answer to a question: it goes with the next message
        if (canAnswer(thread)) {
          await inTx('text_waits', async (tx) => {
            const now = await readRun(tx, { id: known.id }, { lock: true })
            if (now) run = await saveRun(tx, now, { textDigest: digest, textWaits: true }, ctx.now())
            await enqueueWrite(tx, { runId: known.id })
            await settle(rows, 'told', tx)
          })
          return
        }
        const mayAsk = last?.account ? await inTx('may_change', async (tx) => {
          const userId = await personOf(tx, site, last.account!)
          return userId !== null && (await allowed(tx, main!, t, userId))
        }) : false
        const caller = callerOf(thread, t)
        if (!caller) return
        try {
          await sendMessage(caller, thread.id, { key: `ticket-text:${digest}:${last?.changeId ?? 'waited'}`, text: changedWords({ ...textOf(t), mayAsk }) }, async (tx) => {
            const now = await readRun(tx, { id: known.id }, { lock: true })
            if (now) run = await saveRun(tx, now, { textDigest: digest, textWaits: false, textToldAt: ctx.now() }, ctx.now())
            await enqueueWrite(tx, { runId: known.id })
            await settle(rows, 'told', tx)
          })
        } catch (err) {
          if (refusalOf(err) === null) throw err
          ctx.log.info('An agent could not be told of a changed ticket', { event: 'ticket_agents.text_not_told', org_id: orgId, run_id: known.id, code: (err as ApiError).code })
        }
      }

      /** For the thread's own person. */
      function callerOf(thread: ThreadRow, t: ReadTicket): DoorCaller | null {
        return thread.actsFor ? { orgId, userId: thread.actsFor, door: 'ticket', fromName: t.key, fromUrl: ticketAddress(site, t.key) } : null
      }

      async function allowed(tx: OrgTx, p: Place, t: ReadTicket, userId: string): Promise<boolean> {
        if (!p.settings) return false
        const item = await itemOfTicket(tx, p.tracker.id, t.externalId)
        return mayStartIn(tx, p.settings.startedBy, { projectId: p.tracker.projectId, itemId: item?.id ?? null }, userId)
      }

      /** `who`: they may not, or nobody knows them, and no thread was asked for; what a thread refuses is in the record by then. */
      async function refuse(p: Place, to: TalkAccount, why: Refusal, rows: readonly NewsRow[], who?: { userId: string | null; asked: 'start' | 'message' }): Promise<void> {
        await inTx('refuse', async (tx) => {
          if (who) await refusedAtDoor(tx, { door: 'ticket', asked: who.asked, reason: who.userId ? await whatIsMissing(tx, who.userId, 'rights') : 'not_known', actor: who.userId ? { type: 'user', id: who.userId } : { type: 'webhook', id: `${p.tracker.kind}:${p.tracker.id}` }, ...(who.asked === 'message' && run ? { threadId: run.threadId } : {}) })
          const now = run && (await readRun(tx, { id: run.id }, { lock: true }))
          // while an agent works its own comment says it, so that the ticket does not fill up
          if (now?.state === 'working' && why === 'not_allowed' && !talk.steps && (await writingOf(tx)).status) {
            if (!now.asides.some((a) => 'account' in a && a.account.id === to.id) && now.asides.length < 20) {
              run = await saveRun(tx, now, { asides: [...now.asides, { account: to }] }, ctx.now())
              await enqueueWrite(tx, { runId: now.id })
            }
          } else {
            const id = await wantRefusal(tx, { trackerId: p.tracker.id, address, ticketId, account: to, why, eachTime: talk.steps === true }, ctx.now())
            if (id) await enqueueWrite(tx, { commentId: id })
          }
          await settle(rows, 'refused', tx)
        })
        ctx.log.info('A ticket started no work', { event: 'ticket_agents.refused', org_id: orgId, tracker_id: p.tracker.id, reason: why })
      }

      /** Where the work is done, or why nothing says so. */
      async function repositoryOf(tx: OrgTx, p: Place, t: ReadTicket): Promise<{ id: string } | Refusal> {
        const repositories = await projectRepositories(tx, p.tracker.projectId)
        const wanted = repositories.find((r) => r.id === p.settings?.repositoryId)
        if (wanted) return wanted
        if (repositories.length === 0) return (await archivedRepositories(tx, p.tracker.projectId)).length > 0 ? 'repository_archived' : 'no_repository'
        if (repositories.length === 1) return repositories[0]!
        const item = await itemOfTicket(tx, p.tracker.id, t.externalId)
        const usual = item && (await usualRepository(tx, item, repositories.map((r) => r.id)))
        return usual ? { id: usual } : 'which_repository'
      }

      /** Work begins: the last thread of the ticket goes on, or a new one starts. `words`: the comment. */
      async function begin(p: Place, how: AgentRun['how'], by: { id: string; name: string | null }, said: SaidComment | null, rows: readonly NewsRow[], t: ReadTicket): Promise<void> {
        const to: TalkAccount = { id: by.id, handle: null, name: by.name ?? by.id }
        let asker: string | null = null
        const may = await inTx('may_start', async (tx) => {
          const userId = (asker = await personOf(tx, site, by.id))
          if (!userId || !(await allowed(tx, p, t, userId))) return 'not_allowed' as const
          if (await readOrgPause(tx)) return 'paused' as const
          const repository = await repositoryOf(tx, p, t)
          if (typeof repository === 'string') return repository
          // one of a project that is over by now stays there: another project that follows the ticket begins its own
          const before = run && places.some((x) => x.tracker.id === run!.trackerId) ? await readThreadRow(tx, run.threadId) : null
          const goesOn = before && before.isFollowed && before.actsFor && before.runnerThreadId && !before.workspaceGone && before.repositoryId === repository.id && ctx.now().getTime() - before.updatedAt.getTime() < GOES_ON_MS && (await mayWork(tx, before.workspaceId, userId))
          return { userId, repositoryId: repository.id, before: goesOn ? before : null }
        })
        if (typeof may === 'string') return refuse(p, to, may, rows, may === 'not_allowed' ? { userId: asker, asked: 'start' } : undefined)
        const words = said ? wordsOf(said) : null
        const caller: DoorCaller = { orgId, userId: may.userId, door: 'ticket', fromName: t.key, fromUrl: ticketAddress(site, t.key) }
        const key = `ticket:${ticketId}:${how}:${rows.at(-1)!.changeId}`
        // what ends the work of a project that is over (with-project.ts) sees what was there before it
        const stillOpen = async (tx: OrgTx) => {
          if (!(await findOpenProject(tx, p.tracker.projectId))) throw new ProjectOver('the project is over')
        }
        try {
          if (may.before) {
            await sendMessage(caller, may.before.id, { key, text: messageWords({ words: words ?? againWords(t.key), byName: null, changed: sameText(t) ? null : textOf(t) }) }, async (tx) => {
              await stillOpen(tx)
              const now = (await readRun(tx, { id: run!.id }, { lock: true }))!
              const givenBack = run!.endedAs === 'taken_away' && how === 'assigned' && ctx.now().getTime() - may.before!.updatedAt.getTime() < GIVEN_BACK_MS
              run = await saveRun(tx, now, {
                state: 'working', endedAs: null, endedBy: null, textDigest: textDigest(t), textToldAt: null, textWaits: false, writeFailures: 0,
                ...(givenBack ? {} : { round: now.round + 1, roundAt: ctx.now(), asides: [], followsStatus: true }),
              }, ctx.now())
              await wantComment(tx, run, 'status', 1, null, ctx.now())
              await enqueueWrite(tx, { runId: run.id })
              await settle(rows, 'went_on', tx)
            })
          } else {
            const along = await contextOf(t)
            await startThread(
              caller,
              { key: `${key}:${address}`.slice(0, 300), title: `${t.key}: ${textOf(t).title}`, task: taskWords({ key: t.key, how, words }), context: along, repository: may.repositoryId, openPullRequest: true },
              async (tx, thread) => {
                await stillOpen(tx)
                const item = await itemOfTicket(tx, p.tracker.id, t.externalId)
                const row = { id: Bun.randomUUIDv7(), trackerId: p.tracker.id, address, ticketId, ticketKey: t.key, itemId: item?.id ?? null, threadId: thread.id, how, askedBy: may.userId, textDigest: textDigest(t) }
                await insertRun(tx, row, ctx.now())
                await wantComment(tx, { ...row, round: 1 }, 'status', 1, null, ctx.now())
                await enqueueWrite(tx, { runId: row.id })
                await settle(rows, 'started', tx)
              },
            )
          }
        } catch (err) {
          if (err instanceof ProjectOver) return settle(rows, 'off')
          const why = refusalOf(err)
          if (why === null) throw err
          ctx.log.info('A ticket started no work', { event: 'ticket_agents.not_started', org_id: orgId, tracker_id: p.tracker.id, code: (err as ApiError).code, reason: reasonOf(err as ApiError) })
          return why === 'off' ? settle(rows, 'off') : refuse(p, to, why, rows)
        }
        // the same key before: the step was done, and its job was killed after it
        await settle(rows, 'started')
        run = await inTx('run', (tx) => runOfTicket(tx, address, ticketId))
      }

      /** Whether the thread knows the text as it is. */
      function sameText(t: ReadTicket): boolean {
        return run !== null && run.textDigest === textDigest(t)
      }

      /** The words of a comment without the name of the agent. */
      function wordsOf(c: SaidComment): string {
        let text = c.body
        for (const a of accounts) for (const name of [`@${a.name}`, ...(a.handle ? [`[~${a.handle}]`, `@${a.handle}`] : []), `[~accountid:${a.id}]`]) text = text.replaceAll(name, '')
        const start = /^[\s,:]+/
        text = text.replace(start, '')
        // read as text, a mention is the bare name: it is taken away where a comment begins with it, and may stay inside a sentence
        for (const a of accounts) if (text.startsWith(a.name) && !/^[\p{L}\p{N}]/u.test(text.slice(a.name.length))) text = text.slice(a.name.length).replace(start, '')
        return maskSecretLines(redactSecretsInMarkdown(text.replace(/(?<![ \t])[ \t]+\n/g, '\n').trim())).text.slice(0, 20_000)
      }

      async function contextOf(t: ReadTicket): Promise<Array<{ title: string; text: string }>> {
        const { title, body } = textOf(t)
        const facts = [`Type: ${t.type}`, `Status: ${t.status}`, ...(t.priority ? [`Priority: ${t.priority}`] : []), ...(t.dueOn ? [`Due: ${t.dueOn}`] : []), ...(t.labels.length > 0 ? [`Labels: ${t.labels.join(', ')}`] : []), ...(t.parentKey ? [`Parent: ${t.parentKey}`] : [])]
        const before = (await said()).filter((c) => !isOurs(c)).slice(-COMMENTS_ALONG)
        const texts = before.flatMap((c) => {
          const came = cleaned(c.body, COMMENT_CHARS, policy)
          return 'text' in came && came.text.trim() ? [`${c.writer?.name ?? 'Somebody'}, ${c.createdAt.toISOString().slice(0, 16).replace('T', ' ')} UTC:\n${came.text}`] : []
        })
        return [
          { title: `The ticket ${t.key}`, text: `${title}\n\n${body.trim() || '(The ticket has no text.)'}` },
          { title: 'What its fields say', text: facts.join('\n') },
          ...(texts.length > 0 ? [{ title: `Its newest comments (${texts.length})`, text: texts.join('\n\n').slice(-40_000) }] : []),
        ]
      }

      /** The comments that may be read, as the project's settings say it (JSY-3): the same rule as for the copy. */
      function said(): Promise<SaidComment[]> {
        return (comments ??= (async () => {
          if (!deps.comments(orgId) || readingOf(tracker.config) === 'none') return []
          const all = (await talk.open(session, session, tracker.externalId).comments(ticketId)) ?? []
          ours = await inTx('own', (tx) => ownAmong(tx, address, all.map((c) => c.externalId)))
          const rule = commentRuleOf(tracker.config)
          return all.filter((c) => isOurs(c) || !(c.program || (c.limited && rule?.limited !== true) || rule?.bots.has((c.author?.name ?? '').trim().toLowerCase())))
        })())
      }
      function isOurs(c: SaidComment): boolean {
        return ours.has(c.externalId) || isOwn(accounts, c.author?.id) || isOwn(accounts, c.writer?.id)
      }

      async function comment(n: NewsRow, t: ReadTicket): Promise<void> {
        const c = (await said()).find((one) => one.externalId === n.changeId)
        if (!c) return settle([n], 'limited')
        if (isOurs(c)) return settle([n], 'own')
        const namesUs = c.names.some((name) => isNamed(accounts, name))
        const answersUs = (c.answers !== null && ours.has(c.answers)) || isOwn(accounts, c.inThreadOf)
        const thread = run ? await inTx('thread', (tx) => readThreadRow(tx, run!.threadId)) : null
        const answersQuestion = works() && thread !== null && canAnswer(thread) && c.names.length === 0
        if (!namesUs && !answersUs && !answersQuestion) return settle([n], 'not_for_it')
        const by = c.writer ?? c.author
        if (!by) return settle([n], 'nobody')
        if (!works() || !thread) {
          const place = places.find((p) => p.settings?.mentioned) ?? (run ? places.find(wants) : undefined)
          return place && isOn ? begin(place, 'mentioned', by, c, [n], t) : settle([n], 'not_for_it')
        }
        if (!isOn) return settle([n], 'off')

        const to: TalkAccount = { id: by.id, handle: null, name: by.name ?? by.id }
        let writer: string | null = null
        const who = await inTx('may_write', async (tx) => {
          const userId = (writer = await personOf(tx, site, by.id))
          if (!userId || !(await allowed(tx, main!, t, userId))) return null
          const [user] = await tx.named('ticket_agents.writer_name')<{ name: string | null }>`select display_name as name from users where id = ${userId}`
          return { userId, name: user?.name ?? by.name ?? 'Somebody', works: await mayWork(tx, thread.workspaceId, userId) }
        })
        // who may not and did not ask the agent anything is left alone: it was a talk between people
        if (!who) return namesUs || answersUs ? refuse(main!, to, 'not_allowed', [n], { userId: writer, asked: 'message' }) : settle([n], 'not_for_it')
        const own = callerOf(thread, t)
        const caller: DoorCaller | null = who.works ? { orgId, userId: who.userId, door: 'ticket', fromName: t.key, fromUrl: ticketAddress(site, t.key) } : own && { ...own, writer: who.userId }
        if (!caller) return refuse(main!, to, 'failed', [n])
        const changed = run!.textWaits || !sameText(t)
        try {
          await sendMessage(caller, thread.id, { key: `ticket:${ticketId}:comment:${c.externalId}`, text: messageWords({ words: wordsOf(c), byName: who.works ? null : who.name, changed: changed ? textOf(t) : null }) }, async (tx) => {
            const now = (await readRun(tx, { id: run!.id }, { lock: true }))!
            // where it was called once more it says that it heard it
            const calls = isOwn(accounts, c.calls?.account) && now.asides.length < 20 ? [{ calls: c.calls!.id }] : []
            if (changed || calls.length > 0) run = await saveRun(tx, now, { ...(changed ? { textDigest: textDigest(t), textWaits: false, textToldAt: ctx.now() } : {}), asides: [...now.asides, ...calls] }, ctx.now())
            await enqueueWrite(tx, { runId: now.id })
            await settle([n], 'told', tx)
          })
        } catch (err) {
          const why = refusalOf(err)
          if (why === null) throw err
          return why === 'off' ? settle([n], 'off') : refuse(main!, to, why, [n])
        }
        await settle([n], 'told')
      }
    }
  }
}
