/**
 * DOR-7 (#2312): what a tracker's webhook says, as far as an agent may have to hear of it. `noteNews` runs in the transaction that takes
 * the message in (`trackers/sync/webhook.ts`), after its signature was checked: it asks no tracker anything, and keeps ids only. The job
 * `ticket_agents.hear` (decide.ts) looks at the ticket itself.
 *
 * Kept is: the ticket was given to an account of ours or taken from one; a comment that names one, or any comment while an agent works on
 * the ticket or worked on it lately; another status, title or text while it works. Everything else of a busy tracker costs one look at an
 * index. What our own accounts did is left out here already, once it is known which they are.
 */
import type { OrgTx } from '@nexgile/db'
import type { TrackerConnectionKind } from '@nexgile/platform-client'
import type { ReadTicket } from '../../trackers/client.ts'
import { digestOf } from '../../trackers/items.ts'
import { productOf } from '../../trackers/products.ts'
import type { TicketNews } from '../../trackers/talk.ts'
import { enqueueHearTicket, HEAR_AFTER_MS } from './queue.ts'
import { agentProject, goneAtWork, insertNews, isNamed, isOwn, placeOf, runOfTicket, tokensSince, type AgentProject, type AgentRun } from './store.ts'

/** News are looked at for so long while the tracker does not answer. */
export const TOO_LATE_MS = 86_400_000
/** Somebody may answer the agent's comment so long after its end. */
export const HEARD_AFTER_END_MS = 14 * 86_400_000

/** What the agent knows a ticket's title and text by. */
export const textDigest = (t: Pick<ReadTicket, 'title' | 'body'>): string => digestOf([t.title, t.body])

/** Pure. `known`: whose accounts the tokens are is known, so that others can be told from them. */
export function matters(news: TicketNews, settings: Pick<AgentProject, 'assigned' | 'mentioned' | 'accounts'> | null, known: boolean, run: Pick<AgentRun, 'state' | 'roundAt'> | null, now: Date): boolean {
  const accounts = settings?.accounts ?? []
  const works = run?.state === 'working'
  const byUs = known && isOwn(accounts, news.by?.id)
  switch (news.kind) {
    case 'assignee':
      // the two in step: somebody says in Nexgile who the work item is for, and our own account takes the ticket away from the agent
      if (byUs) return works && isOwn(accounts, news.from) && !isOwn(accounts, news.to)
      return works || (settings?.assigned === true && (!known || isOwn(accounts, news.to)))
    case 'comment':
      if (byUs) return false
      if (run && (works || now.getTime() - run.roundAt.getTime() < HEARD_AFTER_END_MS)) return true
      return settings?.mentioned === true && (known ? news.names.some((name) => isNamed(accounts, name)) : news.names.length > 0)
    default:
      return works && !byUs
  }
}

/** A run of the tracker's copy found tickets gone, which no message told: the agents that work on them hear it. */
export async function noteGone(tx: OrgTx, trackerId: string, now: Date): Promise<void> {
  for (const { address, ticketId } of await goneAtWork(tx, trackerId)) await enqueueHearTicket(tx, { address, ticketId, textToo: true }, new Date(now.getTime() + HEAR_AFTER_MS))
}

/** Keeps what matters of a message about `ticket`, and has it looked at soon. `on`: the switch of the organisation. */
export async function noteNews(tx: OrgTx, on: boolean, tracker: { id: string; address: string; externalId: string; kind: string }, ticket: string, body: unknown, now: Date): Promise<number> {
  const kind = tracker.kind as TrackerConnectionKind
  const talk = productOf(kind).talk
  const all = talk?.news(body, ticket) ?? []
  if (all.length === 0) return 0
  const address = placeOf({ ...tracker, kind })
  const row = await agentProject(tx, tracker.id)
  const settings = row && !on ? { ...row, assigned: false, mentioned: false } : row
  const since = settings ? await tokensSince(tx, tracker.id) : null
  const known = settings !== null && settings.accountsAt !== null && (since === null || since <= settings.accountsAt)
  let kept = 0
  const runs = new Map<string, AgentRun | null>()
  for (const news of all) {
    if (!runs.has(news.ticket)) runs.set(news.ticket, await runOfTicket(tx, address, news.ticket))
    if (!matters(news, settings, known, runs.get(news.ticket)!, now)) continue
    if (await insertNews(tx, { trackerId: tracker.id, address }, news, now)) kept++
  }
  if (kept > 0) for (const ticketId of new Set(all.map((n) => n.ticket))) await enqueueHearTicket(tx, { address, ticketId }, new Date(now.getTime() + HEAR_AFTER_MS))
  return kept
}
