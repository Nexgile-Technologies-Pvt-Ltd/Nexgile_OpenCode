/**
 * NXT-1: the places in other systems that an agent may name: the projects for new tickets, and the tickets, pages and messages that share
 * most words with the material (docs/specs/outside-actions.md). They come from our copies: nothing is asked over there for it.
 *
 * Only places where a person can write with an account of their own, and only what the person who asked may see.
 */
import type { OrgTx } from '@nexgile/db'
import { feedbackKey, trackerName, type OutsideActionKind } from '@nexgile/platform-client'
import { OUTSIDE_ACTIONS, type OutsideMessage, type OutsidePage, type OutsideProject, type OutsideTicket } from '@nexgile/spec-model/outside-actions'
import { visibleLine } from '@nexgile/spec-model/outside-text'
import { mayOnFeedback } from '../../feedback/authz.ts'
import { wordStems } from '../../feedback/verdict-candidates.ts'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { listConnections, type ConnectionRow } from '../../knowledge/connections/store.ts'
import { ticketAddress } from '../../trackers/client.ts'
import { typesOf } from '../../trackers/send/make.ts'
import { trackersOf, type TrackerRow } from '../../trackers/store.ts'
import { isPageKind, takesAccounts } from './accounts.ts'
import { plainText, readableText, type TargetThere } from './content.ts'
import { pagePieces } from './material.ts'

/** Tickets, pages and messages that are looked at, the ones that changed last. */
const [TICKETS, PAGES, MESSAGES] = [5_000, 400, 300]
/** Signs of a ticket or a page that count for how near it is. */
const LOOKED_CHARS = 1_500

export interface TicketPlace {
  shown: OutsideTicket
  tracker: TrackerRow
  target: TargetThere
  /** Its text without a form; null: it has one, so it is not written over. */
  plain: string | null
  status: { id: string; name: string }
}
export interface PagePlace {
  shown: OutsidePage
  connectionId: string
  target: TargetThere
}
export interface MessagePlace {
  shown: OutsideMessage
  target: TargetThere
}
export interface Places {
  projects: Array<{ shown: OutsideProject; tracker: TrackerRow }>
  tickets: TicketPlace[]
  pages: PagePlace[]
  messages: MessagePlace[]
}

/** The nearest first: a word counts by how few have it. What shares no telling word is left out. */
export function nearest<T>(items: readonly T[], textOf: (item: T) => string, words: ReadonlySet<string>, limit: number): T[] {
  const stems = items.map((item) => wordStems(textOf(item)))
  const having = new Map<string, number>()
  for (const of of stems) for (const s of of) if (words.has(s)) having.set(s, (having.get(s) ?? 0) + 1)
  const weight = (s: string) => Math.log(1 + items.length / having.get(s)!)
  return items
    .map((item, i) => ({ item, i, score: [...stems[i]!].reduce((n, s) => n + (words.has(s) ? weight(s) : 0), 0) / Math.sqrt(8 + stems[i]!.size) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.item)
}

/** The projects of trackers in which somebody can write from here. */
export async function openTrackers(tx: OrgTx, projectId: string, connections: readonly ConnectionRow[]): Promise<Array<TrackerRow & { connectionId: string }>> {
  const open = new Set(connections.filter((c) => takesAccounts(c) && c.state !== 'paused').map((c) => c.id))
  return (await trackersOf(tx, projectId)).filter((t): t is TrackerRow & { connectionId: string } => t.connectionId !== null && open.has(t.connectionId) && t.state === 'active')
}
/** What a ticket can become there; not what a tracker sets only by itself. */
const statusesOf = (t: TrackerRow) => (t.shape.statuses ?? []).filter((s) => !t.shape.notFromHere?.includes(s.id))
export const statusNamed = (t: TrackerRow, name: string) => statusesOf(t).find((s) => s.name.trim().toLowerCase() === name.trim().toLowerCase()) ?? null

interface TicketFound {
  trackerId: string
  externalId: string
  key: string
  title: string
  type: string
  status: string
  statusId: string
  start: string
}

async function ticketsNear(tx: OrgTx, trackers: ReadonlyMap<string, TrackerRow>, words: ReadonlySet<string>, said: string): Promise<TicketPlace[]> {
  if (trackers.size === 0) return []
  const all = await tx.named('specs.outside_actions.tickets')<TicketFound>`
    select tracker_id as "trackerId", external_id::text as "externalId", key, title, type, status, status_id as "statusId", left(body, ${LOOKED_CHARS}) as start from tracker_items
    where org_id = ${tx.orgId} and tracker_id = any(${`{${[...trackers.keys()].join(',')}}`}::uuid[]) and state = 'here' and left_out is null order by changed_on desc, external_id desc limit ${TICKETS}`
  const upper = said.toUpperCase()
  const isNamed = (t: TicketFound) => new RegExp(`(?<![\\p{L}\\p{N}-])${t.key.toUpperCase().replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(?![\\p{L}\\p{N}-])`, 'u').test(upper)
  const named = all.filter((t) => upper.includes(t.key.toUpperCase()) && isNamed(t))
  const near = nearest(all.filter((t) => !named.includes(t)), (t) => `${t.title}\n${t.title}\n${t.start}`, words, OUTSIDE_ACTIONS.tickets)
  const picked = [...named, ...near].slice(0, OUTSIDE_ACTIONS.tickets)
  const bodies = new Map(
    (await tx.named('specs.outside_actions.ticket_texts')<{ id: string; body: string }>`
      select tracker_id::text || ' ' || external_id::text as id, body from tracker_items where org_id = ${tx.orgId} and tracker_id::text || ' ' || external_id::text = any(string_to_array(${picked.map((t) => `${t.trackerId} ${t.externalId}`).join(',')}, ','))
        and tracker_id = any(${`{${[...trackers.keys()].join(',')}}`}::uuid[])`).map((r) => [r.id, r.body]),
  )
  return picked.map((t) => {
    const tracker = trackers.get(t.trackerId)!
    const body = bodies.get(`${t.trackerId} ${t.externalId}`) ?? ''
    const title = visibleLine(t.title)
    const plain = plainText(body)
    return {
      tracker,
      plain,
      status: { id: t.statusId, name: visibleLine(t.status) },
      target: { what: 'ticket', key: t.key, name: title.slice(0, 300), place: visibleLine(tracker.name), type: visibleLine(t.type), url: ticketAddress(tracker.address, t.key), trackerId: tracker.id, project: tracker.externalId, ticket: t.externalId },
      shown: { system: trackerName(tracker.kind), key: t.key, title, type: visibleLine(t.type), status: visibleLine(t.status), text: readableText(body), hasForms: plain === null, statuses: statusesOf(tracker).map((s) => s.name) },
    }
  })
}

async function pagesNear(tx: OrgTx, projectId: string, userId: string, connections: readonly ConnectionRow[], words: ReadonlySet<string>): Promise<PagePlace[]> {
  const open = new Map(connections.filter((c) => isPageKind(c.kind) && takesAccounts(c) && c.state !== 'paused').map((c) => [c.id, c]))
  if (open.size === 0) return []
  const all = await tx.readFilesAs({ userId }, () => tx.named('specs.outside_actions.pages')<{ id: string; name: string; page: string; url: string | null; connectionId: string; source: string; start: string }>`
    select f.id, f.name, f.external_id as page, f.source_url as url, s.connection_id as "connectionId", s.name as source, coalesce(c.start, '') as start
    from knowledge_files f join knowledge_sources s on s.org_id = f.org_id and s.id = f.source_id
    left join lateral (select left(string_agg(k.text, ' ' order by k.ordinal), ${LOOKED_CHARS}) as start from knowledge_chunks k where k.org_id = f.org_id and k.file_id = f.id and k.version = f.current_version and k.ordinal < 6) c on true
    where f.org_id = ${tx.orgId} and f.status = 'ready' and f.external_id ~ '^[0-9]{1,30}$' and s.connection_id = any(${`{${[...open.keys()].join(',')}}`}::uuid[])
    order by f.updated_at desc, f.id limit ${PAGES}`)
  const readable = await readableKnowledgeFiles(tx, userId, all.map((f) => f.id), { inProject: projectId })
  const near = nearest(all.filter((f) => readable.has(f.id)), (f) => `${f.name}\n${f.name}\n${f.start}`, words, OUTSIDE_ACTIONS.pages)
  const out: PagePlace[] = []
  for (const f of near) {
    const text = await pagePieces(tx, f.id, words, OUTSIDE_ACTIONS.pageChars)
    if (!text) continue
    const title = visibleLine(f.name.replace(/\.(?:md|html?)$/i, ''))
    out.push({ connectionId: f.connectionId, target: { what: 'page', key: null, name: title.slice(0, 300), place: visibleLine(f.source), type: null, url: f.url, page: f.page, fileId: f.id }, shown: { system: 'Confluence', title, place: visibleLine(f.source), text: readableText(text) } })
  }
  return out
}

/** Messages of members of the organisation that nobody answered from here. */
async function messagesNear(tx: OrgTx, projectId: string, userId: string, words: ReadonlySet<string>): Promise<MessagePlace[]> {
  if (!(await mayOnFeedback(tx, userId, projectId, 'feedback.triage'))) return []
  const all = await tx.named('specs.outside_actions.messages')<{ id: string; number: number; title: string; body: string; person: string }>`
    select i.id, i.number, i.title, i.body, left(u.display_name, 200) as person from feedback_items i
    join memberships m on m.org_id = i.org_id and m.user_id = (i.submitter ->> 'userId')::uuid join users u on u.id = m.user_id
    where i.org_id = ${tx.orgId} and i.project_id = ${projectId} and i.submitter ->> 'kind' = 'member' and i.submitter ->> 'userId' is not null and i.status not in ('duplicate', 'declined')
      and not exists (select 1 from outside_actions a where a.org_id = i.org_id and a.project_id = i.project_id and a.kind = 'feedback_answer' and a.target ->> 'itemId' = i.id::text and a.state in ('approved', 'doing', 'done'))
    order by i.number desc limit ${MESSAGES}`
  return nearest(all, (m) => `${m.title}\n${m.body}`, words, OUTSIDE_ACTIONS.messages).map((m) => ({
    target: { what: 'feedback', key: feedbackKey(m.number), name: visibleLine(m.title).slice(0, 300), place: visibleLine(m.person), type: null, url: null, itemId: m.id },
    shown: { key: feedbackKey(m.number), person: visibleLine(m.person), title: visibleLine(m.title), text: m.body },
  }))
}

export async function placesFor(tx: OrgTx, projectId: string, userId: string, kinds: readonly OutsideActionKind[], said: string): Promise<Places> {
  const words = wordStems(said)
  const connections = await listConnections(tx)
  const trackers = kinds.some((k) => k.startsWith('ticket_')) ? await openTrackers(tx, projectId, connections) : []
  return {
    projects: trackers.map((tracker) => ({ tracker, shown: { system: trackerName(tracker.kind), key: tracker.key, name: tracker.name, types: typesOf(tracker).map((t) => t.name) } })).filter((p) => p.shown.types.length > 0),
    tickets: kinds.includes('ticket_change') || kinds.includes('ticket_comment') ? await ticketsNear(tx, new Map(trackers.map((t) => [t.id, t])), words, said) : [],
    pages: kinds.includes('page_change') ? await pagesNear(tx, projectId, userId, connections, words) : [],
    messages: kinds.includes('feedback_answer') ? await messagesNear(tx, projectId, userId, words) : [],
  }
}
