/**
 * JSY-1.2 (#1088): what `list_tracker_items` answers in the skill harness, about the Jira project of a fixture
 * (fixture-tracker.ts).
 *
 * What a ticket becomes, the numbers and the words of the answer are the platform's own (`mapping.ts`, `groupsOf`,
 * `trackerItemsAnswer`). Only what the database does there is done here: which group a ticket is in, which tickets a work
 * item links, and the pages. `trackers/__tests__/import.integration.ts` tests those against the real tables.
 *
 * JSY-3 (#1092): `read_tracker_item` too, with the platform's own rules about which comments are read (`asideOf`) and its answer
 * (`trackerItemAnswer`), and the words of a ticket or a comment that a source names.
 */
import { SPECS_MCP_LIMITS, type SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import type { QuotePassage } from '@nexgile/spec-model'
import type { TrackerMapping } from '@nexgile/platform-client'
import type { z } from 'zod'
import { McpToolFailure } from '../../src/mcp/errors.ts'
import { groupsInside, groupsPage, groupWord, trackerItemsAnswer, type CopiedProject } from '../../src/mcp/tools/list-tracker-items.ts'
import { trackerItemAnswer } from '../../src/mcp/tools/read-tracker-item.ts'
import { asideOf, commentRuleOf } from '../../src/trackers/comments.ts'
import { passagesOf, ticketPassages } from '../../src/trackers/quotes.ts'
import { groupsOf, ticketKeyOf, type GroupTicket } from '../../src/trackers/groups.ts'
import { outcomeOf, resolveMapping, typeOf } from '../../src/trackers/mapping.ts'
import type { SkillFixture } from './fixtures.ts'
import type { FixtureFile, FixtureTicket, FixtureTracker } from './fixture-tracker.ts'

/** The work item of each ticket that has one, by the ticket's key: the first that links it and is not canceled. */
export function linkedWorkItems(tracker: FixtureTracker, items: ReadonlyArray<{ key: string; status: string; link?: { url: string } }>): Map<string, string> {
  const linked = new Map<string, string>()
  for (const item of items) {
    const key = item.link && item.status !== 'canceled' ? ticketKeyOf(tracker.address, item.link.url) : null
    if (key && !linked.has(key)) linked.set(key, item.key)
  }
  return linked
}

export function copiedTicketsAnswer(
  fixture: SkillFixture,
  kept: TrackerMapping | null,
  items: ReadonlyArray<{ key: string; status: string; link?: { url: string } }>,
  input: z.output<(typeof SPECS_MCP_TOOLS)['list_tracker_items']['input']>,
): ReturnType<typeof trackerItemsAnswer>['result'] {
  const project = { id: fixture.projectId, key: fixture.key, name: fixture.name }
  const url = `https://app.test/${fixture.key}/settings/tickets`
  const { tracker } = fixture
  if (input.tracker !== undefined && input.tracker !== tracker?.id && input.tracker.toLowerCase() !== tracker?.key.toLowerCase()) throw new McpToolFailure('not_found', `No project ${JSON.stringify(input.tracker)} of a tracker is copied into ${fixture.key}.`)
  if (!tracker) return trackerItemsAnswer({ project, trackers: [], url, chosen: null }).result

  const resolutions = [...new Set(tracker.tickets.flatMap((t) => (t.resolution ? [t.resolution] : [])))]
  const mapping = resolveMapping({ types: tracker.types, statuses: tracker.statuses, resolutions, copied: tracker.fields }, kept)
  const by = input.groupBy ?? mapping.groupBy
  const [byKey, types, statuses, linked] = [new Map(tracker.tickets.map((t) => [t.key, t])), new Map(tracker.types.map((t) => [t.id, t])), new Map(tracker.statuses.map((s) => [s.id, s])), linkedWorkItems(tracker, items)]
  const becomes = typeOf(mapping)
  const epicOf = (t: FixtureTicket): string | null => {
    if (becomes({ typeId: t.type, type: types.get(t.type)!.name }) === 'feature') return t.key
    return t.parent === null ? null : epicOf(byKey.get(t.parent)!)
  }
  const componentOf = (t: FixtureTicket): string | null => t.components[0] ?? (t.parent === null ? null : (byKey.get(t.parent)!.components[0] ?? null))
  const outcome = outcomeOf(mapping)
  const tickets = tracker.tickets.map((t) => {
    const status = statuses.get(t.status)!
    const facts = { typeId: t.type, type: types.get(t.type)!.name, statusId: t.status, status: status.name, category: status.category, resolution: t.resolution, old: mapping.notChangedSince !== null && t.changed < mapping.notChangedSince, imported: linked.has(t.key) }
    return { ticket: t, facts, group: by === 'epic' ? epicOf(t) : componentOf(t), outcome: outcome(facts) }
  })
  const { groups, numbers } = groupsOf(tickets.map((t) => ({ ...t.facts, group: t.group, tickets: 1 })), mapping)

  const copied: CopiedProject = { id: tracker.id, kind: 'jira_cloud', key: tracker.key, name: tracker.name, state: 'active', tickets: tracker.tickets.length, readAt: tracker.readAt, reading: false, address: tracker.address }
  const titles = new Map(tracker.tickets.map((t) => [t.key, t.title]))
  const isEpic = (key: string | null) => key !== null && byKey.has(key) && epicOf(byKey.get(key)!) === key
  const above = new Map(by === 'epic' ? tracker.tickets.flatMap((t) => (isEpic(t.key) && isEpic(t.parent) ? [[t.key, t.parent!] as const] : [])) : [])
  const answer = (view: NonNullable<Parameters<typeof trackerItemsAnswer>[0]['chosen']>['view']) => trackerItemsAnswer({ project, trackers: [copied], url, chosen: { tracker: copied, mapping, ready: null, by, numbers, titles, above, view } }).result
  if (input.group === undefined && input.ticket === undefined) return answer(groupsPage(groups, input.cursor))

  const group = groups.find((g) => g.id === input.group) ?? null
  if (input.group !== undefined && !group) throw new McpToolFailure('not_found', `There is no group ${JSON.stringify(input.group)} by ${by}. Copy its id from the answer without group.`)
  const shown = tickets.filter((t) => (group ? (t.group ?? '(none)') === group.id && ((input.show ?? 'all') === 'all' || t.outcome.is === (input.show === 'open' ? 'propose' : 'done')) : t.ticket.key === input.ticket!.toUpperCase()))
  if (!group && shown.length === 0) throw new McpToolFailure('not_found', `The copy of ${tracker.key} has no ticket ${input.ticket}.`)
  const rest = shown.filter((t) => t.ticket.id > Number(input.cursor ?? 0))
  const page = rest.slice(0, SPECS_MCP_LIMITS.trackerTickets)
  return answer({
    group,
    inside: group ? groupsInside(groups, above, group.id) : [],
    page: {
      tickets: page.map(({ ticket: t, facts, outcome }): GroupTicket => ({ comments: t.comments?.length ?? 0, key: t.key, title: t.title, type: facts.type, status: facts.status, resolution: t.resolution, parentKey: t.parent, body: t.text, leftOut: t.leftOut ?? null, labels: t.labels, components: t.components, fields: t.fields ?? {}, changedOn: new Date(`${t.changed}T12:00:00Z`), outcome, workItem: linked.get(t.key) ?? null })),
      total: shown.length,
      next: rest.length > page.length ? String(page.at(-1)!.ticket.id) : null,
    },
  })
}

const ticketOf = (fixture: SkillFixture, key: string) => fixture.tracker?.tickets.find((t) => t.key === key.trim().toUpperCase())

/** The comments and files of a ticket that are in the copy, and the numbers of the comments that are not. */
function keptOf(ticket: FixtureTicket) {
  const read = (ticket.comments ?? []).map((c, i) => ({ externalId: String(c.id), number: i + 1, author: c.by, app: c.app ?? false, limited: c.limited ?? false, body: c.text, files: [], createdAt: new Date(c.at), changedAt: new Date(c.at) }))
  const files = (ticket.files ?? []).map((f) => ({ externalId: String(f.id), name: f.name, type: f.type, size: f.size, by: f.by, createdAt: new Date(f.at) }))
  return asideOf({ comments: { total: read.length, read }, files }, commentRuleOf({}), (text) => ({ text }))!
}

/** `brought`: the knowledge file each attached file became, by the file's id. */
export function copiedTicketAnswer(
  fixture: SkillFixture,
  kept: TrackerMapping | null,
  items: Parameters<typeof copiedTicketsAnswer>[2],
  input: z.output<(typeof SPECS_MCP_TOOLS)['read_tracker_item']['input']>,
  brought: ReadonlyMap<string, string>,
): ReturnType<typeof trackerItemAnswer>['result'] {
  const { tracker } = fixture
  if (!tracker) throw new McpToolFailure('not_found', `No tickets are copied into ${fixture.key}.`)
  // the ticket as the list has it, whole
  const listed = copiedTicketsAnswer(fixture, kept, items, { project: input.project, ...(input.tracker === undefined ? {} : { tracker: input.tracker }), ticket: input.ticket })
  const [said, ticket] = [listed.tickets[0]!, ticketOf(fixture, input.ticket)!]
  const aside = keptOf(ticket)
  const before = Number(input.cursor ?? Number.POSITIVE_INFINITY)
  const resolutions = [...new Set(tracker.tickets.flatMap((t) => (t.resolution ? [t.resolution] : [])))]
  const mapping = resolveMapping({ types: tracker.types, statuses: tracker.statuses, resolutions, copied: tracker.fields }, kept)
  return trackerItemAnswer({
    project: listed.project,
    tracker: { id: tracker.id, kind: 'jira_cloud', key: tracker.key, name: tracker.name, state: 'active', tickets: tracker.tickets.length, readAt: tracker.readAt, reading: false, address: tracker.address },
    fields: mapping.fields,
    word: groupWord(mapping),
    ticket: {
      key: said.key, title: said.title, type: said.type, status: said.status, resolution: said.resolution, parentKey: said.parent, body: ticket.text, leftOut: said.hidden, labels: said.labels, components: said.components, fields: ticket.fields ?? {}, comments: aside.comments_total, changedOn: new Date(said.changedAt),
      outcome: said.propose ? { is: 'propose', type: said.propose.type, startIn: said.propose.status } : said.is === 'left_out' ? { is: 'left_out', why: said.why! } : { is: said.is as 'done' },
      workItem: said.workItem,
    },
    reading: 'open',
    complete: true,
    aside: { total: aside.comments_total, leftOut: aside.comments_out, files: aside.files.map((f) => ({ ...f, knowledge: brought.has(f.id) ? { fileId: brought.get(f.id)!, status: 'ready' as const } : null })) },
    comments: aside.comments
      .filter((c) => c.number < before)
      .toReversed()
      .slice(0, SPECS_MCP_LIMITS.trackerComments + 1)
      .map((c) => ({ number: c.number, externalId: c.external_id, author: c.author, body: c.body, limited: c.limited, createdOn: new Date(c.created_on), changedOn: new Date(c.changed_on) })),
    first: input.cursor === undefined,
    url: listed.url,
  }).result
}

/** What a ticket says itself, or its comment of this number; undefined when that is not in the copy. */
export function copiedWords(fixture: SkillFixture, key: string, comment: number | undefined): { name: string; day: string | null; passages: QuotePassage[] } | undefined {
  const ticket = ticketOf(fixture, key)
  if (!ticket) return undefined
  if (comment === undefined) return { name: ticket.key, day: null, passages: ticketPassages({ title: ticket.title, body: ticket.text, fields: ticket.fields ?? {} }) }
  const said = keptOf(ticket).comments.find((c) => c.number === comment)
  return said && { name: `${ticket.key} #${comment}`, day: said.created_on.slice(0, 10), passages: passagesOf(said.body) }
}

/** An attached file that the copy names, or undefined. */
export function copiedFile(fixture: SkillFixture, key: string, id: string): FixtureFile | undefined {
  const ticket = ticketOf(fixture, key)
  return ticket && keptOf(ticket).files.some((f) => f.id === id) ? ticket.files!.find((f) => String(f.id) === id) : undefined
}
