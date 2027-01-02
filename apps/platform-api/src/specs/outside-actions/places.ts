/**
 * NXT-1: the places in other systems that an agent may name: the projects for new tickets, and the tickets, pages and messages that share
 * most words with the material (docs/specs/outside-actions.md). They come from our copies: nothing is asked over there for it.
 *
 * Only places where a person can write with an account of their own, and only what the person who asked may see.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { feedbackKey, trackerName, type OutsideActionKind } from '@nexgile/platform-client'
import { OUTSIDE_ACTIONS, type OutsideMessage, type OutsidePage, type OutsideProject, type OutsideTicket } from '@nexgile/spec-model/outside-actions'
import { visibleLine } from '@nexgile/spec-model/outside-text'
import { OF_A_WORD } from '@nexgile/spec-model/word-edges'
import { mayOnFeedback } from '../../feedback/authz.ts'
import { wordStems } from '../../feedback/verdict-candidates.ts'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { listConnections, type ConnectionRow } from '../../knowledge/connections/store.ts'
import { textArray } from '../../text-search/like-words.ts'
import { ticketAddress } from '../../trackers/client.ts'
import { ticketKeysIn } from '../../trackers/groups.ts'
import { typesOf } from '../../trackers/send/make.ts'
import { trackersOf, type TrackerRow } from '../../trackers/store.ts'
import { uuidArray } from '../work-items/rules.ts'
import { isPageKind, takesAccounts } from './accounts.ts'
import { plainText, readableText, type TargetThere } from './content.ts'
import { pagePieces } from './material.ts'

/** Tickets, pages and messages whose text is looked at, the ones that changed last. */
const [TICKETS, PAGES, MESSAGES] = [5_000, 400, 300]
/** Of the others those whose names share most with the material: their text is looked at too. */
const [OLDER_TICKETS, OLDER_PAGES, OLDER_MESSAGES] = [500, 100, 100]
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

/**
 * What stands between two words, by its numbers and not as `[:punct:]`: which signs that is depends on the language that the database was
 * set up with, and for some it has the vowel signs of Hindi in it, so that «छुट्टी» is two halves of a word and no name with it is found.
 */
const BETWEEN_WORDS = '[\\u0001-\\u002F\\u003A-\\u0040\\u005B-\\u0060\\u007B-\\u00A9\\u00AB-\\u00B1\\u00B4\\u00B6-\\u00B8\\u00BB\\u00BF\\u00D7\\u00F7\\u060C\\u061B\\u061F\\u06D4\\u0964\\u0965\\u2000-\\u206F\\u20A0-\\u20CF\\u2190-\\u245F\\u2500-\\u2775\\u2794-\\u2BFF\\u3000-\\u3004\\u3008-\\u3020\\u30FB\\uFF01-\\uFF0F\\uFF1A-\\uFF20\\uFF3B-\\uFF40\\uFF5B-\\uFF65\\U0001F000-\\U0001FAFF]+'

/**
 * Of a list that is too long for its texts to be read, the rows whose names share most with the material, as `nearest` weighs it: a word that few names have
 * says more than one that many have. `names`: its `id` and `name`. Words are compared by how they begin, and those of a script without spaces by their pairs.
 */
async function namesNear(tx: OrgTx, queryName: string, names: SqlFragment, words: ReadonlySet<string>, limit: number): Promise<string[]> {
  const [pairs, stems] = [[...words].filter((w) => [...w].length === 2), [...words].filter((w) => [...w].length > 2)]
  const rows = await tx.named(queryName)<{ id: string }>`
    select id from (
      select id, ln(1 + (count(*) over ())::float8 / count(*) over (partition by stem)) as weight from (
        select n.id, s.stem from (${names}) n cross join lateral (
          select distinct left(w, 5) as stem from unnest(regexp_split_to_array(lower(n.name), ${BETWEEN_WORDS})) w where left(w, 5) = any(${textArray(stems)}::text[])
          union all select p from unnest(${textArray(pairs)}::text[]) p where position(p in lower(n.name)) > 0) s) shared) weighed
    group by id order by sum(weight) desc, id desc limit ${limit}`
  return rows.map((r) => r.id)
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
  changedOn: string
}

async function ticketsNear(tx: OrgTx, trackers: ReadonlyMap<string, TrackerRow>, words: ReadonlySet<string>, said: string): Promise<TicketPlace[]> {
  if (trackers.size === 0) return []
  const these = tx.fragment`select tracker_id as "trackerId", external_id::text as "externalId", key, title, type, status, status_id as "statusId", left(body, ${LOOKED_CHARS}) as start, changed_on::text as "changedOn"
    from tracker_items where org_id = ${tx.orgId} and tracker_id = any(${`{${[...trackers.keys()].join(',')}}`}::uuid[]) and state = 'here' and left_out is null`
  const newest = await tx.named('specs.outside_actions.tickets')<TicketFound>`${these} order by changed_on desc, external_id desc limit ${TICKETS}`
  const last = newest.length < TICKETS ? undefined : newest.at(-1)
  const before = last && tx.fragment`(changed_on, external_id) < (${last.changedOn}::timestamptz, ${last.externalId}::bigint)`
  const like = before ? await namesNear(tx, 'specs.outside_actions.older_ticket_names', tx.fragment`
    select id, title as name from tracker_items where org_id = ${tx.orgId} and tracker_id = any(${`{${[...trackers.keys()].join(',')}}`}::uuid[]) and state = 'here' and left_out is null and ${before}`, words, OLDER_TICKETS) : []
  // one that is named by its key is there however long ago it changed
  const older = before ? await tx.named('specs.outside_actions.older_tickets')<TicketFound>`
    ${these} and ${before} and (id = any(${uuidArray(like)}::uuid[]) or upper(key) = any(${textArray(ticketKeysIn(said).slice(0, 500))}::text[])) order by changed_on desc, external_id desc` : []
  const all = [...newest, ...older]
  const upper = said.toUpperCase()
  const isNamed = (t: TicketFound) => new RegExp(`(?<!${OF_A_WORD}|-)${t.key.toUpperCase().replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(?!${OF_A_WORD}|-)`, 'u').test(upper)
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
  const these = tx.fragment`from knowledge_files f join knowledge_sources s on s.org_id = f.org_id and s.id = f.source_id
    where f.org_id = ${tx.orgId} and f.status = 'ready' and f.external_id ~ '^[0-9]{1,30}$' and s.connection_id = any(${`{${[...open.keys()].join(',')}}`}::uuid[])`
  const all = await tx.readFilesAs({ userId }, () => tx.named('specs.outside_actions.page_ids')<{ id: string }>`select f.id ${these} order by f.updated_at desc, f.id`)
  // first whether the person may open them: what others alone may open takes no place from the pages that are theirs
  const readable = await readableKnowledgeFiles(tx, userId, all.map((f) => f.id), { inProject: projectId })
  const theirs = all.filter((f) => readable.has(f.id)).map((f) => f.id)
  const before = theirs.slice(PAGES)
  const like = before.length === 0 ? [] : await tx.readFilesAs({ userId }, () => namesNear(tx, 'specs.outside_actions.older_page_names', tx.fragment`
    select id, name from knowledge_files where org_id = ${tx.orgId} and id = any(${uuidArray(before)}::uuid[])`, words, OLDER_PAGES))
  const texts = await tx.readFilesAs({ userId }, () => tx.named('specs.outside_actions.pages')<{ id: string; name: string; page: string; url: string | null; connectionId: string; source: string; start: string }>`
    select f.id, f.name, f.external_id as page, f.source_url as url, s.connection_id as "connectionId", s.name as source,
      coalesce((select left(string_agg(k.text, ' ' order by k.ordinal), ${LOOKED_CHARS}) from knowledge_chunks k where k.org_id = f.org_id and k.file_id = f.id and k.version = f.current_version and k.ordinal < 6), '') as start
    ${these} and f.id = any(${uuidArray([...theirs.slice(0, PAGES), ...like])}::uuid[]) order by f.updated_at desc, f.id`)
  const near = nearest(texts, (f) => `${f.name}\n${f.name}\n${f.start}`, words, OUTSIDE_ACTIONS.pages)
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
  const open = tx.fragment`from feedback_items i
    join memberships m on m.org_id = i.org_id and m.user_id = (i.submitter ->> 'userId')::uuid join users u on u.id = m.user_id
    where i.org_id = ${tx.orgId} and i.project_id = ${projectId} and i.submitter ->> 'kind' = 'member' and i.submitter ->> 'userId' is not null and i.status not in ('duplicate', 'declined')
      and not exists (select 1 from outside_actions a where a.org_id = i.org_id and a.project_id = i.project_id and a.kind = 'feedback_answer' and a.target ->> 'itemId' = i.id::text and a.state in ('approved', 'doing', 'done'))`
  const these = tx.fragment`select i.id, i.number, i.title, i.body, left(u.display_name, 200) as person ${open}`
  type Message = { id: string; number: number; title: string; body: string; person: string }
  const newest = await tx.named('specs.outside_actions.messages')<Message>`${these} order by i.number desc limit ${MESSAGES}`
  const last = newest.length < MESSAGES ? undefined : newest.at(-1)
  // of a message the title and how it begins
  const like = last ? await namesNear(tx, 'specs.outside_actions.older_message_names', tx.fragment`
    select i.id, i.title || ' ' || left(i.body, 200) as name ${open} and i.number < ${last.number}`, words, OLDER_MESSAGES) : []
  const older = last ? await tx.named('specs.outside_actions.older_messages')<Message>`${these} and i.id = any(${uuidArray(like)}::uuid[]) order by i.number desc` : []
  const all = [...newest, ...older]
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
