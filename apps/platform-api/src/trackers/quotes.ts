/**
 * JSY-3 (#1092): the words of a copied ticket, or of a comment of it, as the source of a requirement or a side of an open point
 * (kind `ticket`, specs/requirement-sources.ts).
 *
 * The words are looked for in the copy, so nobody names a comment that is not in it: one that is limited in Jira, or that
 * was not read. A source keeps the words and the address of the day it was named; what became of the ticket or the comment
 * since is read each time (`here`, `changed`, `gone`).
 */
import type { OrgTx } from '@nexgile/db'
import type { RequirementSourceTicket } from '@nexgile/platform-client'
import { quoteIndex, type QuotePassage } from '@nexgile/spec-model'
import { sectionsOf } from '../knowledge/chunker.ts'
import { commentAddress, ticketAddress } from './client.ts'
import { isNumbered, ticketKeyIn, type KeyedTracker } from './keys.ts'

let switchedOn: (orgId: string) => boolean = () => true
/** Hands in the kill switch `specs.tracker_comments` (`createDeps`). */
export function useTicketSourcesSwitch(enabled: (orgId: string) => boolean): void {
  switchedOn = enabled
}
export const ticketSourcesOn = (orgId: string): boolean => switchedOn(orgId)

/** `SHOP-14 #3`: the ticket, and which of its comments; how a source keeps them once the copy is gone. */
export const ticketLabel = (key: string, comment: number | null): string => (comment === null ? key : `${key} #${comment}`)
export function ticketOfLabel(label: string | null): { key: string; comment: number | null } {
  const m = /^(.+) #(\d{1,9})$/.exec(label ?? '')
  return m ? { key: m[1]!, comment: Number(m[2]) } : { key: label ?? '', comment: null }
}

/** The text of a comment, cut where a quote may be looked for. */
export const passagesOf = (markdown: string): QuotePassage[] => sectionsOf(markdown).map((s) => ({ headingPath: s.path, text: s.lines.join('\n') }))

export interface TicketWords {
  /** The row of the comment, or of the ticket. */
  id: string
  url: string
  label: string
  /** The day the comment was written; a ticket's text has none. */
  day: string | null
  find: ReturnType<typeof quoteIndex>['find']
}

interface TicketText {
  id: string
  kind: string
  address: string
  key: string
  title: string
  body: string
  fields: Record<string, string | number>
}
/** What a ticket says itself: its title, its text and its copied own fields. */
export const ticketPassages = (t: Pick<TicketText, 'title' | 'body' | 'fields'>): QuotePassage[] => [{ headingPath: [], text: t.title }, ...passagesOf(t.body), ...Object.values(t.fields).flatMap((v) => (typeof v === 'string' ? passagesOf(v) : []))]

/** Which comment: its number in the copy, or the one Jira gave it. */
export interface NamedComment {
  comment?: number
  commentId?: string
}

async function quotedTicket(tx: OrgTx, projectId: string, said: string): Promise<TicketText | null> {
  const trackers = await tx.named('trackers.quoted_from')<KeyedTracker & { id: string }>`select id, kind, key from tracker_projects where org_id = ${tx.orgId} and project_id = ${projectId} and state <> 'removing'`
  if (trackers.length === 0) return null
  const [item] = await tx.named('trackers.quoted')<TicketText>`
    select i.id, p.kind, p.address, i.key, i.title, i.body, i.fields from jsonb_to_recordset(${JSON.stringify(trackers.map((t) => ({ id: t.id, key: ticketKeyIn(t, said) })))}::text::jsonb) as g (id uuid, key text)
    join tracker_projects p on p.org_id = ${tx.orgId} and p.id = g.id join tracker_items i on i.org_id = p.org_id and i.tracker_id = p.id and i.key = g.key
    order by i.state = 'here' desc, p.state <> 'disconnected' desc, i.id limit 1`
  return item ?? null
}

/** What a ticket copied into the project says, or its comment that is named; null when it is not in the copy. */
export async function ticketWords(tx: OrgTx, projectId: string, ticket: string, { comment, commentId }: NamedComment): Promise<TicketWords | null> {
  if (!ticketSourcesOn(tx.orgId)) return null
  const item = await quotedTicket(tx, projectId, ticket)
  if (!item) {
    // `web-2#14` reads as the comment 14 of WEB-2 in Jira, and is the issue 14 of the repository web-2 as well
    return comment === undefined || commentId !== undefined || isNumbered(ticket) ? null : ticketWords(tx, projectId, `${ticket.trim()}#${comment}`, {})
  }
  if (comment === undefined && commentId === undefined) return { id: item.id, url: ticketAddress(item.address, item.key), label: ticketLabel(item.key, null), day: null, find: quoteIndex(ticketPassages(item)).find }
  const [said] = await tx.named('trackers.quoted_comment')<{ id: string; externalId: string; number: number; body: string; at: Date }>`
    select id, external_id::text as "externalId", number, body, created_on as at from tracker_comments
    where org_id = ${tx.orgId} and item_id = ${item.id} and (${comment ?? null}::int is null or number = ${comment ?? null}) and (${commentId ?? null}::bigint is null or external_id = ${commentId ?? null}::bigint) limit 1`
  if (!said) return null
  return { id: said.id, url: commentAddress(item.kind, item.address, item.key, said.externalId), label: ticketLabel(item.key, said.number), day: said.at.toISOString().slice(0, 10), find: quoteIndex(passagesOf(said.body)).find }
}

/** The number the tracker gave the comment whose address this is (`commentAddress`); null for the address of a ticket. */
const commentIdOf = (url: string | null): string | null => /(?:[?&]focusedCommentId=|#(?:issuecomment-|note_)?)(\d{1,18})(?:&|$)/.exec(url ?? '')?.[1] ?? null

interface TicketNow {
  author: string | null
  at: Date | null
  title: string
  body: string
  fields: Record<string, string | number>
  here: boolean
}
type NamedRow = { id: string; refId: string | null; url: string | null; label: string | null; quote: string | null }

/**
 * Of each named row, who said it and what became of it. Nothing while the kill switch is off.
 *
 * It is looked for by its row, and then by its address: a comment that was not read for a while, or a ticket of a project
 * that was removed and added again, has another row, and is the same.
 */
export async function ticketSourcesOf(tx: OrgTx, projectId: string, rows: readonly NamedRow[]): Promise<Map<string, RequirementSourceTicket>> {
  const on = ticketSourcesOn(tx.orgId)
  const now = on && rows.length > 0 ? await ticketsNow(tx, projectId, rows) : new Map<string, TicketNow>()
  return new Map(rows.map((r) => {
    const { key, comment } = ticketOfLabel(r.label)
    const t = now.get(r.id)
    const says = t?.here && r.quote ? typeof quoteIndex(comment === null ? ticketPassages(t) : passagesOf(t.body)).find(r.quote) !== 'string' : false
    return [r.id, { key, comment, author: t?.author ?? null, at: t?.at?.toISOString() ?? null, state: !on ? null : !t?.here ? 'gone' : says ? 'here' : 'changed' }]
  }))
}

async function ticketsNow(tx: OrgTx, projectId: string, rows: readonly NamedRow[]): Promise<Map<string, TicketNow>> {
  const named = rows.map((r) => ({ id: r.id, ref: r.refId, key: ticketOfLabel(r.label).key, comment: commentIdOf(r.url), said: ticketOfLabel(r.label).comment !== null }))
  const found = new Map<string, TicketNow>()
  const put = (list: ReadonlyArray<TicketNow & { id: string }>) => {
    for (const { id, ...t } of list) if (!found.has(id)) found.set(id, t)
  }
  const comments = named.filter((n) => n.said)
  const tickets = named.filter((n) => !n.said)
  if (comments.length > 0) {
    put(await tx.named('trackers.sources_comments')<TicketNow & { id: string }>`
      select g.id, c.author, c.created_on as at, '' as title, c.body, '{}'::jsonb as fields, i.state = 'here' as here from jsonb_to_recordset((${{ rows: comments }}::jsonb) -> 'rows') as g (id uuid, ref uuid)
      join tracker_comments c on c.org_id = ${tx.orgId} and c.id = g.ref join tracker_items i on i.org_id = c.org_id and i.id = c.item_id
      join tracker_projects p on p.org_id = c.org_id and p.id = c.tracker_id where p.project_id = ${projectId} and p.state <> 'removing'`)
    const missed = comments.filter((n) => n.comment !== null && !found.has(n.id))
    if (missed.length > 0)
      put(await tx.named('trackers.sources_comments_by_address')<TicketNow & { id: string }>`
        select g.id, c.author, c.created_on as at, '' as title, c.body, '{}'::jsonb as fields, i.state = 'here' as here from jsonb_to_recordset((${{ rows: missed }}::jsonb) -> 'rows') as g (id uuid, key text, comment bigint)
        join tracker_projects p on p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.state <> 'removing' join tracker_items i on i.org_id = p.org_id and i.tracker_id = p.id and i.key = g.key
        join tracker_comments c on c.org_id = i.org_id and c.item_id = i.id and c.external_id = g.comment order by i.state = 'here' desc`)
  }
  if (tickets.length > 0) {
    put(await tx.named('trackers.sources_tickets')<TicketNow & { id: string }>`
      select g.id, null as author, null as at, i.title, i.body, i.fields, i.state = 'here' as here from jsonb_to_recordset((${{ rows: tickets }}::jsonb) -> 'rows') as g (id uuid, ref uuid)
      join tracker_items i on i.org_id = ${tx.orgId} and i.id = g.ref join tracker_projects p on p.org_id = i.org_id and p.id = i.tracker_id where p.project_id = ${projectId} and p.state <> 'removing'`)
    const missed = tickets.filter((n) => !found.has(n.id))
    if (missed.length > 0)
      put(await tx.named('trackers.sources_tickets_by_address')<TicketNow & { id: string }>`
        select g.id, null as author, null as at, i.title, i.body, i.fields, i.state = 'here' as here from jsonb_to_recordset((${{ rows: missed }}::jsonb) -> 'rows') as g (id uuid, key text)
        join tracker_projects p on p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.state <> 'removing' join tracker_items i on i.org_id = p.org_id and i.tracker_id = p.id and i.key = g.key order by i.state = 'here' desc`)
  }
  return found
}
