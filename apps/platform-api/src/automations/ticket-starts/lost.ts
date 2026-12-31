/**
 * DOR-8 (#2313): what no webhook told. A webhook that a tracker lost, or one that stood still for a while, says nothing of a ticket that was
 * given to the agent or of a comment that names it, and nobody would come. So whatever reads tickets for the copy shows them to `noteRead`
 * (seen.ts): one that is ours and nobody works on, one that is ours no more, closed or with another text while an agent works on it, and one
 * with a comment that nobody told of. And whether a ticket with an agent at work is there still is asked after each run. The job `ticket_agents.look` `{ trackerId, given, ended, comments, texts, failures }` asks the tracker who
 * did what (`TicketTalk.changes`, `comments`), and keeps it as the news that the webhook would have told. From there everything goes its
 * usual way (decide.ts): who may, what is told, and what was done already.
 *
 * What was done before the ways were switched on, or longer ago than a day, stays as it is.
 */
import type { OrgTx } from '@nexgile/db'
import type { JobContext } from '../../jobs/registry.ts'
import { ConnectionProblem } from '../../knowledge/connections/kinds.ts'
import { openConnection } from '../../knowledge/connections/service.ts'
import { readingOf } from '../../trackers/comments.ts'
import { TrackerError } from '../../trackers/errors.ts'
import { clientOf, productOf } from '../../trackers/products.ts'
import { connectionProblem, PASSES, waitUntil } from '../../trackers/read.ts'
import { ticketQuery } from '../../trackers/send/send.ts'
import { findTracker, heldUntil } from '../../trackers/store.ts'
import type { TicketNews } from '../../trackers/talk.ts'
import { accountsNow, type HearOptions, type TicketAgentDeps } from './decide.ts'
import { matters, TOO_LATE_MS } from './news.ts'
import { enqueueHearTicket, enqueueLook, TICKET_LOOK_JOB, type LookPayload } from './queue.ts'
import { countsFrom, isRecent, LOOKS_MAX } from './seen.ts'
import { agentProject, insertNews, isOwn, noteProblem, placeOf, runOfTicket, ticketsAtWork, toldAlready } from './store.ts'

/** The time of a change in the tracker's list is not to the second the one in its webhook. */
const SAME_MS = 2 * 60_000
const FAILURES_MAX = 12

export type LookOutcome = 'nothing' | 'found' | 'waiting' | 'stopped'
type LookContext = Pick<JobContext, 'orgId' | 'db' | 'log' | 'signal' | 'now'>

export function createTicketLookHandler(deps: TicketAgentDeps, options: HearOptions = {}) {
  const random = options.random ?? Math.random

  return async function look(payload: Record<string, unknown>, ctx: LookContext): Promise<LookOutcome> {
    const { trackerId, given, ended, comments, texts, atWork = false, failures } = payload as unknown as LookPayload
    if (!ctx.orgId || typeof trackerId !== 'string' || [given, ended, comments, texts].some((list) => !Array.isArray(list)) || typeof failures !== 'number') throw new TypeError(`${TICKET_LOOK_JOB}: payload needs trackerId, given, ended, comments, texts and failures`)
    const orgId = ctx.orgId
    const inTx = <T>(name: string, work: (tx: OrgTx) => Promise<T>) => ctx.db.withOrg(orgId, work, { name: `ticket_agents.${name}` })
    /** What is left to look at. */
    const left = { given: new Set(given), ended: new Set(ended), comments: new Set(comments), texts: [...texts], atWork }
    const later = (at: Date, tries: number) => inTx('look_later', (tx) => enqueueLook(tx, { trackerId, given: [...left.given], ended: [...left.ended], comments: [...left.comments], texts: left.texts, atWork: left.atWork, failures: tries }, at)).then(() => 'waiting' as const)

    const scene = await inTx('look_scene', async (tx) => {
      const tracker = await findTracker(tx, trackerId)
      if (!tracker?.connectionId || tracker.state !== 'active' || !productOf(tracker.kind).talk) return null
      return { tracker, settings: await agentProject(tx, trackerId), held: await heldUntil(tx, tracker, ctx.now(), null) }
    })
    if (!scene) return 'nothing'
    const { tracker, held } = scene
    const on = deps.enabled(orgId)
    const talk = productOf(tracker.kind).talk!
    const address = placeOf(tracker)
    let found = 0

    // a text that no message told: the ticket is looked at again
    await inTx('look_texts', async (tx) => {
      for (const { id, digest } of left.texts) {
        const run = await runOfTicket(tx, address, id)
        if (run?.state !== 'working' || run.textDigest === digest) continue
        await enqueueHearTicket(tx, { address, ticketId: id, textToo: true }, ctx.now())
        found++
      }
    })
    left.texts = []
    if (!left.atWork && left.given.size + left.ended.size + left.comments.size === 0) return found > 0 ? 'found' : 'nothing'
    if (held) return later(held, failures)
    try {
      const session = await openConnection(deps.connections, orgId, tracker.connectionId!, ctx.signal)
      if (left.atWork) {
        const ids = await inTx('look_at_work', (tx) => ticketsAtWork(tx, trackerId, LOOKS_MAX))
        const seen = new Set(ids.length === 0 ? [] : (await clientOf(tracker.kind, session).some(ids, ticketQuery(tracker))).map((t) => t.externalId))
        const gone = ids.filter((id) => !seen.has(id))
        // the job that hears of a ticket asks for it again before it ends anything
        if (gone.length > 0) await inTx('look_gone', async (tx) => { for (const ticketId of gone) await enqueueHearTicket(tx, { address, ticketId, textToo: true }, ctx.now()) })
        found += gone.length
        left.atWork = false
      }
      if (left.given.size + left.ended.size + left.comments.size === 0) return found > 0 ? 'found' : 'nothing'
      const settings = scene.settings && (await accountsNow(deps, { ...ctx, orgId }, tracker, scene.settings))
      const there = talk.open(session, session, tracker.externalId)
      const reads = deps.comments(orgId) && readingOf(tracker.config) !== 'none'
      const from = countsFrom(settings, ctx.now())
      for (const ticketId of new Set([...left.given, ...left.ended, ...left.comments])) {
        const run = await inTx('look_run', (tx) => runOfTicket(tx, address, ticketId))
        const news: TicketNews[] = []
        const works = run?.state === 'working'
        // a webhook may have told it meanwhile
        if (works ? left.ended.has(ticketId) : left.given.has(ticketId)) {
          const all = (await there.changes(ticketId)) ?? []
          const ofOurs = all.findLast((n) => n.kind === 'assignee' && (isOwn(settings?.accounts ?? [], n.to) || isOwn(settings?.accounts ?? [], n.from)))
          // what is ours since before the ways were on starts nothing
          const since = works ? run.roundAt.getTime() : from
          news.push(...[ofOurs, works ? all.findLast((n) => n.kind === 'status') : undefined].flatMap((n) => (n && n.at.getTime() >= since ? [n] : [])))
        }
        if (reads && left.comments.has(ticketId)) {
          const since = isRecent(run ?? undefined, ctx.now()) ? Math.max(run!.roundAt.getTime(), ctx.now().getTime() - TOO_LATE_MS) : from
          for (const c of (await there.comments(ticketId)) ?? []) {
            if (c.createdAt.getTime() >= since && !c.program) news.push({ kind: 'comment', ticket: ticketId, by: c.writer ?? c.author, at: c.createdAt, change: c.externalId, comment: c.externalId, names: c.names })
          }
        }
        const kept = await inTx('look_keep', async (tx) => {
          const may = settings && !on ? { ...settings, assigned: false, mentioned: false } : settings
          let n = 0
          for (const one of news) {
            if (!matters(one, may, settings !== null, run, ctx.now()) || (await toldAlready(tx, address, one, SAME_MS))) continue
            if (await insertNews(tx, { trackerId, address }, one, ctx.now())) n++
          }
          if (n > 0) await enqueueHearTicket(tx, { address, ticketId }, ctx.now())
          return n
        })
        if (kept > 0) {
          found += kept
          for (let i = 0; i < kept; i++) deps.heard?.inc({ result: 'found' })
          ctx.log.info('A ticket held something for an agent that no webhook told', { event: 'ticket_agents.found', org_id: orgId, tracker_id: trackerId, news: kept })
        }
        for (const list of [left.given, left.ended, left.comments]) list.delete(ticketId)
      }
      return found > 0 ? 'found' : 'nothing'
    } catch (err) {
      const problem = err instanceof TrackerError ? err : connectionProblem(err)
      // the job is done again
      if (!problem) throw err
      if (problem instanceof ConnectionProblem && PASSES.has(problem.code) && failures < FAILURES_MAX) return later(waitUntil(problem, failures, ctx.now(), random), failures + 1)
      // only a person can mend this one, and the page of the settings says it
      await inTx('look_problem', (tx) => noteProblem(tx, trackerId, problem.code, ctx.now()))
      ctx.log.info('A tracker did not let the tickets of an agent be read', { event: 'ticket_agents.look_stopped', org_id: orgId, tracker_id: trackerId, reason: problem.code })
      return 'stopped'
    }
  }
}
