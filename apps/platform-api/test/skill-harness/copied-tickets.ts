/**
 * JSY-1.2 (#1088): what `list_tracker_items` answers in the skill harness, about the Jira project of a fixture
 * (fixture-tracker.ts).
 *
 * What a ticket becomes, the numbers and the words of the answer are the platform's own (`mapping.ts`, `groupsOf`,
 * `trackerItemsAnswer`). Only what the database does there is done here: which group a ticket is in, which tickets a work
 * item links, and the pages. `trackers/__tests__/import.integration.ts` tests those against the real tables.
 */
import { SPECS_MCP_LIMITS, type SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import type { TrackerMapping } from '@nexgile/platform-client'
import type { z } from 'zod'
import { McpToolFailure } from '../../src/mcp/errors.ts'
import { groupsPage, trackerItemsAnswer, type CopiedProject } from '../../src/mcp/tools/list-tracker-items.ts'
import { groupsOf, ticketKeyOf, type GroupTicket } from '../../src/trackers/groups.ts'
import { outcomeOf, resolveMapping, typeOf } from '../../src/trackers/mapping.ts'
import type { SkillFixture } from './fixtures.ts'
import type { FixtureTicket, FixtureTracker } from './fixture-tracker.ts'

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
  if (input.tracker !== undefined && input.tracker !== tracker?.id && input.tracker.toLowerCase() !== tracker?.key.toLowerCase()) throw new McpToolFailure('not_found', `No Jira project ${JSON.stringify(input.tracker)} is copied into ${fixture.key}.`)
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

  const copied: CopiedProject & { address: string } = { id: tracker.id, key: tracker.key, name: tracker.name, state: 'active', tickets: tracker.tickets.length, readAt: tracker.readAt, reading: false, address: tracker.address }
  const titles = new Map(tracker.tickets.map((t) => [t.key, t.title]))
  const answer = (view: NonNullable<Parameters<typeof trackerItemsAnswer>[0]['chosen']>['view']) => trackerItemsAnswer({ project, trackers: [copied], url, chosen: { tracker: copied, mapping, by, numbers, titles, view } }).result
  if (input.group === undefined && input.ticket === undefined) return answer(groupsPage(groups, input.cursor))

  const group = groups.find((g) => g.id === input.group) ?? null
  if (input.group !== undefined && !group) throw new McpToolFailure('not_found', `There is no group ${JSON.stringify(input.group)} by ${by}. Copy its id from the answer without group.`)
  const shown = tickets.filter((t) => (group ? (t.group ?? '(none)') === group.id && ((input.show ?? 'all') === 'all' || t.outcome.is === (input.show === 'open' ? 'propose' : 'done')) : t.ticket.key === input.ticket!.toUpperCase()))
  if (!group && shown.length === 0) throw new McpToolFailure('not_found', `The copy of ${tracker.key} has no ticket ${input.ticket}.`)
  const rest = shown.filter((t) => t.ticket.id > Number(input.cursor ?? 0))
  const page = rest.slice(0, SPECS_MCP_LIMITS.trackerTickets)
  return answer({
    group,
    page: {
      tickets: page.map(({ ticket: t, facts, outcome }): GroupTicket => ({ key: t.key, title: t.title, type: facts.type, status: facts.status, resolution: t.resolution, parentKey: t.parent, body: t.text, leftOut: t.leftOut ?? null, labels: t.labels, components: t.components, fields: t.fields ?? {}, changedOn: new Date(`${t.changed}T12:00:00Z`), outcome, workItem: linked.get(t.key) ?? null })),
      total: shown.length,
      next: rest.length > page.length ? String(page.at(-1)!.ticket.id) : null,
    },
  })
}
