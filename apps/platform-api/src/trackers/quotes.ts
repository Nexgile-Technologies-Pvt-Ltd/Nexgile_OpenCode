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

/** What a ticket copied into the project says, or its comment of this number; null when it is not in the copy. */
export async function ticketWords(tx: OrgTx, projectId: string, ticket: string, comment: number | null): Promise<TicketWords | null> {
  if (!ticketSourcesOn(tx.orgId)) return null
  const [item] = await tx.named('trackers.quoted')<TicketText>`
    select i.id, p.kind, p.address, i.key, i.title, i.body, i.fields from tracker_projects p join tracker_items i on i.org_id = p.org_id and i.tracker_id = p.id and i.key = ${ticket.trim().toUpperCase()}
    where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.state <> 'removing' order by i.state = 'here' desc, p.state <> 'disconnected' desc, i.id limit 1`
  if (!item) return null
  if (comment === null) return { id: item.id, url: ticketAddress(item.address, item.key), label: ticketLabel(item.key, null), day: null, find: quoteIndex(ticketPassages(item)).find }
  const [said] = await tx.named('trackers.quoted_comment')<{ id: string; externalId: string; body: string; at: Date }>`
    select id, external_id::text as "externalId", body, created_on as at from tracker_comments where org_id = ${tx.orgId} and item_id = ${item.id} and number = ${comment}`
  if (!said) return null
  return { id: said.id, url: commentAddress(item.kind, item.address, item.key, said.externalId), label: ticketLabel(item.key, comment), day: said.at.toISOString().slice(0, 10), find: quoteIndex(passagesOf(said.body)).find }
}

/** Of each named row, who said it and what became of it. Nothing while the kill switch is off. */
export async function ticketSourcesOf(tx: OrgTx, projectId: string, rows: ReadonlyArray<{ id: string; refId: string | null; label: string | null; quote: string | null }>): Promise<Map<string, RequirementSourceTicket>> {
  const out = new Map<string, RequirementSourceTicket>()
  if (rows.length === 0) return out
  const on = ticketSourcesOn(tx.orgId)
  const ids = `{${[...new Set(rows.flatMap((r) => (r.refId ? [r.refId] : [])))].join(',')}}`
  const comments = !on ? [] : await tx.named('trackers.sources_comments')<{ id: string; author: string | null; at: Date; body: string; here: boolean }>`
    select c.id, c.author, c.created_on as at, c.body, i.state = 'here' as here from tracker_comments c join tracker_items i on i.org_id = c.org_id and i.id = c.item_id
    join tracker_projects p on p.org_id = c.org_id and p.id = c.tracker_id where c.org_id = ${tx.orgId} and c.id = any(${ids}::uuid[]) and p.project_id = ${projectId} and p.state <> 'removing'`
  const tickets = !on ? [] : await tx.named('trackers.sources_tickets')<{ id: string; title: string; body: string; fields: Record<string, string | number>; here: boolean }>`
    select i.id, i.title, i.body, i.fields, i.state = 'here' as here from tracker_items i join tracker_projects p on p.org_id = i.org_id and p.id = i.tracker_id
    where i.org_id = ${tx.orgId} and i.id = any(${ids}::uuid[]) and p.project_id = ${projectId} and p.state <> 'removing'`
  const byId = new Map<string, { author: string | null; at: Date | null; passages: QuotePassage[]; here: boolean }>([
    ...comments.map((c) => [c.id, { author: c.author, at: c.at, passages: passagesOf(c.body), here: c.here }] as const),
    ...tickets.map((t) => [t.id, { author: null, at: null, passages: ticketPassages(t), here: t.here }] as const),
  ])
  for (const r of rows) {
    const { key, comment } = ticketOfLabel(r.label)
    const now = r.refId ? byId.get(r.refId) : undefined
    const says = now?.here && r.quote ? typeof quoteIndex(now.passages).find(r.quote) !== 'string' : false
    out.set(r.id, { key, comment, author: now?.author ?? null, at: now?.at?.toISOString() ?? null, state: !on || r.refId === null ? null : !now?.here ? 'gone' : says ? 'here' : 'changed' })
  }
  return out
}
