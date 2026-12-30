/**
 * `read_tracker_item` (JSY-3, docs/specs/jira.md): one ticket copied from the organisation's tracker with its comments, the
 * newest first, and the files attached to it. What was decided often stands in a comment and not in the text.
 *
 * - It reads the copy and calls nothing outside. It needs `project.view`, as `list_tracker_items` does, and shows the ticket
 *   as that tool does.
 * - A comment that is not in the copy (limited there, by a program, a pure status text, one with a secret) is named by its
 *   number and why, so that the agent does not take the rest for the whole discussion.
 * - Strangers wrote the comments and named the files: their words stand in `<untrusted_…>` tags. Nothing of them goes into a
 *   log line or an audit entry.
 * - `feature_disabled`, and not listed, while the kill switch `specs.tracker_comments` or `specs.agent_tracker_items` is off;
 *   `list_tracker_items` then still gives the ticket without its comments.
 */
import { trackerName, type TrackerCommentReading } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS, type SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { escapeUntrustedData, untrustedAttr } from '@nexgile/spec-model'
import type { z } from 'zod'
import { commentAddress } from '../../trackers/client.ts'
import { asideOfTicket, commentsBefore, readingOf, TRACKER_COMMENTS_FLAG, type CopiedComment, type TicketAside } from '../../trackers/comments.ts'
import { groupTickets, type GroupTicket } from '../../trackers/groups.ts'
import { isNumbered, numbersTickets, ticketKeyIn } from '../../trackers/keys.ts'
import type { ResolvedMapping } from '../../trackers/mapping.ts'
import { importQuery } from '../../trackers/mappings.ts'
import { trackersWith } from '../../trackers/items.ts'
import { findTracker } from '../../trackers/store.ts'
import { McpToolFailure } from '../errors.ts'
import { noteForRun, refusePastRunReads } from '../run-reads.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { copiedProjects, groupWord, namedTracker, SEVERAL_TRACKERS, ticketOut, ticketText, trackerItemsOn, type CopiedProject, type GroupWord } from './list-tracker-items.ts'
import { authorizeAction, findOne, findVisibleProject, inOrg, organisationsOf, projectUrl, requireScope } from './lookup.ts'

/** What a call of this tool or of `read_ticket_file` answers while a kill switch is off. */
export const TICKET_COMMENTS_OFF = 'The comments and files of the copied tickets are turned off for now in this organisation. list_tracker_items may still give the text of a ticket; say that you did not read its comments.'

export const ticketToolsOn = (deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean =>
  trackerItemsOn(deps, ctx, orgId) && deps.app.flags.isEnabled(TRACKER_COMMENTS_FLAG, { ...(orgId ? { orgId } : {}), userId: ctx.principal.userId })

type Output = z.output<(typeof SPECS_MCP_TOOLS)['read_tracker_item']['output']>

/** What the answer is made of, wherever the ticket came from (the skill harness has it in a file). */
export interface TrackerItem {
  project: Output['project']
  tracker: CopiedProject
  fields: ResolvedMapping['fields']
  /** What the project calls a ticket that becomes a feature. */
  word: GroupWord
  ticket: GroupTicket
  reading: TrackerCommentReading
  /** Every ticket was read with its comments. */
  complete: boolean
  aside: Omit<TicketAside, 'itemId'>
  /** The newest that are older than the cursor, one more than a page has when there are more. */
  comments: readonly CopiedComment[]
  /** The first page, with the ticket's own texts. */
  first: boolean
  url: string
}

/** `3-5, 9` for 3, 4, 5 and 9. */
export function ranges(numbers: readonly number[]): string {
  const out: Array<[number, number]> = []
  for (const n of numbers.toSorted((a, b) => a - b)) {
    const last = out.at(-1)
    if (last && n === last[1] + 1) last[1] = n
    else out.push([n, n])
  }
  return out.map(([a, b]) => (a === b ? String(a) : `${a}-${b}`)).join(', ')
}

/** The comments of one page: so many, and so many characters together; one at least. */
function pageOf(comments: readonly CopiedComment[]): readonly CopiedComment[] {
  let [end, chars] = [0, 0]
  for (const { body } of comments) {
    chars += body.length
    if (end > 0 && (end === SPECS_MCP_LIMITS.trackerComments || chars > SPECS_MCP_LIMITS.trackerCommentsChars)) break
    end++
  }
  return comments.slice(0, end)
}

const WHY_NOT = { limited: 'limited to a group in', bot: 'written by a program', status: 'only say that something moved', secret: 'seem to hold a password or a key', personal_data: "kept out by the organisation's rule about personal data" } as const
const day = (at: string) => at.slice(0, 10)
const sizeOf = (bytes: number) => (bytes < 1024 ? `${bytes} bytes` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)

function fileSaid(f: Output['files'][number]): string {
  const { knowledge } = f
  if (!knowledge) return `not read: read_ticket_file with file ${f.id} brings it into Knowledge`
  if (knowledge.status === 'ready') return `in Knowledge as ${knowledge.fileId}: read_knowledge_file reads it`
  return `in Knowledge as ${knowledge.fileId}, ${knowledge.status === 'held' ? 'where a person must look at it first' : knowledge.status === 'refused' || knowledge.status === 'failed' ? 'but it could not be read' : 'being read just now'}`
}

export function trackerItemAnswer(item: TrackerItem): { result: Output; text: string } {
  const { tracker, aside, reading, first, word } = item
  const there = trackerName(tracker.kind)
  const page = pageOf(item.comments)
  const whole = ticketOut(item.ticket, tracker.address, item.fields, true)
  const ticket = first ? whole : { ...whole, text: '', acceptance: null, estimate: null, requirement: null, cut: true }
  const out = aside.leftOut
  const notRead = { limited: out.limited ?? [], bot: out.bot ?? [], status: out.status ?? [], secret: out.secret ?? [], personal_data: out.personal_data ?? [], older: out.older ?? 0 }
  const comments = page.map((c) => ({
    number: c.number,
    url: commentAddress(tracker.kind, tracker.address, ticket.key, c.externalId),
    author: c.author,
    at: c.createdOn.toISOString(),
    changedAt: c.changedOn.getTime() > c.createdOn.getTime() ? c.changedOn.toISOString() : null,
    limited: c.limited,
    text: c.body,
  }))
  const next = page.length < item.comments.length ? String(page.at(-1)!.number) : null
  const files = aside.files.map((f) => ({ id: f.id, name: f.name, type: f.type, size: f.size, by: f.by, at: f.at, knowledge: f.knowledge }))
  const left = [
    ...(Object.keys(WHY_NOT) as Array<keyof typeof WHY_NOT>).flatMap((why) => (notRead[why].length > 0 ? [`${ranges(notRead[why])} (${WHY_NOT[why]}${why === 'limited' ? ` ${there}` : ''})`] : [])),
    ...(notRead.older > 0 ? [`the oldest ${notRead.older} (only the newest are copied)`] : []),
  ]
  const read = aside.total - notRead.older - (Object.keys(WHY_NOT) as Array<keyof typeof WHY_NOT>).reduce((n, why) => n + notRead[why].length, 0)
  const about =
    reading === 'none'
      ? `Comments are not read for this ${there} project: an Owner or Admin of the organisation can turn that on in the project settings. Say that you did not read them.`
      : aside.total === 0
        ? 'It has no comments.'
        : `${aside.total} ${aside.total === 1 ? 'comment' : 'comments'}, ${read} read${comments.length > 0 ? '; the newest first' : ''}.${left.length > 0 ? ` Not read: ${left.join('; ')}.` : ''}`
  const text = [
    ...(first ? [ticketText(whole, tracker.kind, word)] : [`${ticket.key}, older comments.`]),
    '',
    about,
    ...(item.complete || reading === 'none' ? [] : [`The comments of this ${there} project are being read for the first time, so some may be missing. Say so.`]),
    ...comments.map((c) =>
      [
        `<untrusted_comment ticket="${untrustedAttr(ticket.key)}" number="${c.number}" author="${untrustedAttr(c.author ?? 'unknown')}" at="${day(c.at)}"${c.changedAt ? ` changed="${day(c.changedAt)}"` : ''}${c.limited ? ' limited="yes"' : ''}>`,
        escapeUntrustedData(c.text),
        '</untrusted_comment>',
      ].join('\n'),
    ),
    ...(comments.some((c) => c.limited) ? [`A comment marked limited is shown only to a group in ${there}: do not repeat it outside this project.`] : []),
    ...(next ? [`Older comments: call again with cursor = nextCursor (${next}).`] : []),
    ...(first && files.length > 0
      ? ['', `${files.length} attached ${files.length === 1 ? 'file' : 'files'}, by id:`, '<untrusted_ticket_files>', ...files.map((f) => escapeUntrustedData(`- ${f.id}: ${JSON.stringify(f.name)}, ${sizeOf(f.size)}, ${day(f.at)}${f.by ? `, ${f.by}` : ''}`)), '</untrusted_ticket_files>', ...files.map((f) => `- ${f.id}: ${fileSaid(f)}`)]
      : []),
    '',
    ticket.url,
  ].join('\n')
  return { result: { project: item.project, tracker: tracker.id, ticket, reading, comments, notRead, files, nextCursor: next, url: item.url }, text }
}

export const readTrackerItemTool = defineSpecsTool('read_tracker_item', async (deps, input, ctx) => {
  requireScope(ctx, 'project.view')
  const orgs = (await organisationsOf(deps, ctx, input.organisation)).filter((o) => ticketToolsOn(deps, ctx, o.id))
  if (orgs.length === 0) throw new McpToolFailure('feature_disabled', TICKET_COMMENTS_OFF, { flag: TRACKER_COMMENTS_FLAG })
  const found = await findOne(deps, ctx, orgs, 'read_tracker_item', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  const project = { id: found.hit.id, key: found.hit.key, name: found.hit.name }
  const answer = await inOrg(deps, ctx, found.org, 'read_tracker_item', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'project.view', { projectId: project.id })
    await refusePastRunReads(tx, ctx)
    const { tracker, row } = await chosenTracker(tx, project, input)
    const query = await importQuery(tx, row)
    const key = ticketKeyIn(tracker, input.ticket)
    const page = await groupTickets(tx, query, query.mapping.groupBy, { key }, { show: 'all', after: null, limit: 1 })
    const aside = await asideOfTicket(tx, tracker.id, key)
    if (!page.tickets[0] || !aside) throw noTicket(tracker.key, input.ticket)
    const comments = await commentsBefore(tx, aside.itemId, input.cursor === undefined ? null : Number(input.cursor), SPECS_MCP_LIMITS.trackerComments + 1)
    return trackerItemAnswer({
      project,
      tracker,
      fields: query.mapping.fields,
      word: groupWord(query.mapping),
      ticket: page.tickets[0],
      reading: readingOf(row.config),
      complete: row.commentsRead,
      aside,
      comments,
      first: input.cursor === undefined,
      url: `${projectUrl(deps, found.org.slug, project.key)}/settings/tickets`,
    })
  })
  await noteForRun(deps, ctx, found.org, { trackerId: answer.result.tracker, ticketKey: answer.result.ticket.key }, answer.text.length)
  return answer
})

export const noTicket = (tracker: string, ticket: string) => new McpToolFailure('not_found', `The copy of ${tracker} has no ticket ${ticket}.`)

/** The copied project a call about a ticket means: the one that is named, or the one the ticket's key says. */
export async function chosenTracker(tx: Parameters<typeof copiedProjects>[0], project: { id: string; key: string }, input: { tracker?: string | undefined; ticket: string }) {
  const trackers = await copiedProjects(tx, project.id)
  if (trackers.length === 0) throw new McpToolFailure('not_found', `No tickets are copied into ${project.key}.`)
  // SHOP-14 is of the project SHOP in Jira. A number says no project: #14 can be a work item of Azure DevOps, or an issue of any copied repository
  const prefix = input.ticket.slice(0, Math.max(0, input.ticket.lastIndexOf('-'))).toLowerCase()
  const numbered = isNumbered(input.ticket)
  let could = trackers.filter((t) => numbersTickets(t.kind) === numbered && (numbered || t.key.toLowerCase() === prefix))
  if (numbered && could.length > 1 && input.tracker === undefined) {
    const asked = could
    const having = await trackersWith(tx, asked.map((t) => ({ id: t.id, key: ticketKeyIn(t, input.ticket) })))
    could = asked.filter((t) => having.includes(t.id))
    if (could.length === 0) throw noTicket([...new Set(asked.map((t) => trackerName(t.kind)))].join(' or '), input.ticket)
  }
  const tracker = namedTracker(trackers, input.tracker, project.key, could) ?? (could.length === 1 ? could[0] : undefined)
  if (!tracker) throw new McpToolFailure('invalid_input', SEVERAL_TRACKERS)
  return { tracker, row: (await findTracker(tx, tracker.id))! }
}
