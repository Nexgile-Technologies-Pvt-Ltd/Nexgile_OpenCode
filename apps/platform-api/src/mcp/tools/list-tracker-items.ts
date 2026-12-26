/**
 * `list_tracker_items` (JSY-1, docs/specs/jira.md): the tickets copied from the organisation's Jira or
 * Azure DevOps Boards (JSY-4) into a project, for the built-in skill Import from Jira: the groups (epics or components) with their numbers, then the tickets of one group, each
 * with what it becomes under the project's mapping (trackers/mapping.ts).
 *
 * - It reads the copy and calls nothing outside. Every client with `specs:read` has it; it needs `project.view`, as the
 *   page has.
 * - The server counts, and the numbers of a group and of all are in every answer, so that what an import says at the end of
 *   a group is copied and not counted by a model.
 * - Strangers wrote the tickets: their words stand in `<untrusted_…>` tags, the names of groups too. Nothing of a ticket
 *   goes into a log line or an audit entry.
 * - While the kill switch `specs.agent_tracker_items` is off the tool is not listed, and a call answers `feature_disabled`.
 */
import type { OrgTx } from '@nexgile/db'
import { trackerName, type TrackerGrouping, type TrackerNumbers, type WorkItemType } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS, SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { escapeUntrustedData, untrustedAttr } from '@nexgile/spec-model'
import type { z } from 'zod'
import { ticketAddress } from '../../trackers/client.ts'
import { commentsOnOf } from '../../trackers/comments.ts'
import { epicsAbove, groupsOf, groupTickets, groupTitles, ticketCounts, UNGROUPED, type GroupTicket, type TicketGroup, type TicketPage } from '../../trackers/groups.ts'
import type { ResolvedMapping } from '../../trackers/mapping.ts'
import { importQuery } from '../../trackers/mappings.ts'
import { findTracker, listTrackers } from '../../trackers/store.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool, type McpToolContext, type McpToolDeps } from './define.ts'
import { authorizeAction, findOne, findVisibleProject, inOrg, organisationsOf, projectUrl, requireScope } from './lookup.ts'

export const TRACKER_ITEMS_FLAG = 'specs.agent_tracker_items'

/** What a call answers while the kill switch is off. */
export const TRACKER_ITEMS_OFF = 'Importing copied tickets is turned off for now in this organisation. Ask the person to attach an export of the tickets (CSV, Excel or JSON) instead.'

export function trackerItemsOn(deps: McpToolDeps, ctx: McpToolContext, orgId?: string): boolean {
  return deps.app.flags.isEnabled(TRACKER_ITEMS_FLAG, { ...(orgId ? { orgId } : {}), userId: ctx.principal.userId })
}

type Output = z.output<(typeof SPECS_MCP_TOOLS)['list_tracker_items']['output']>
export type TicketOut = Output['tickets'][number]
type ProposeAs = NonNullable<TicketOut['propose']>

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

/**
 * What a ticket is called that becomes a feature and no work item. A project that only has epics for that says epic. Azure
 * DevOps has features in its epics, and a person can choose stories too: those are no epics, so there it is the word of the
 * settings, feature.
 */
export type GroupWord = 'epic' | 'feature'
export const groupWord = (mapping: Pick<ResolvedMapping, 'types'>): GroupWord =>
  mapping.types.every((t) => t.to !== 'feature' || /^epics?$/i.test(oneLine(t.name))) ? 'epic' : 'feature'
const A_GROUP = { epic: 'an epic', feature: 'a feature' } as const

/** "42 read = 18 to propose + 3 imported before + …": the same words for a group and for all. */
export function numbersLine(n: TrackerNumbers, notChangedSince: string | null, word: GroupWord): string {
  const leftOut = n.leftOut.type + n.leftOut.old + n.leftOut.dropped
  const why = [
    ...(n.leftOut.old > 0 ? [`${n.leftOut.old} not changed since ${notChangedSince ?? 'the chosen day'}`] : []),
    ...(n.leftOut.dropped > 0 ? [`${n.leftOut.dropped} closed without being built`] : []),
    ...(n.leftOut.type > 0 ? [`${n.leftOut.type} of a type that is left out`] : []),
  ]
  return `${n.read} read = ${n.propose} to propose + ${n.imported} imported before + ${n.done} done + ${n.features} ${word}${n.features === 1 ? '' : 's'} + ${leftOut} left out${why.length > 0 ? ` (${why.join(', ')})` : ''}`
}

const WHY = { type: 'its type is left out', old: 'nobody changed it since the chosen day', dropped: 'it was closed without being built' } as const
const HIDDEN = { secret: 'Its text was not copied: it seems to hold a password or a key.', personal_data: "Its text was not copied: the organisation's rule about personal data kept it out." } as const

function becomes(t: TicketOut, word: GroupWord): string {
  if (t.propose) return `propose as ${t.propose.type}, status ${t.propose.status}`
  if (t.is === 'imported') return `imported before${t.workItem ? ` as ${t.workItem}` : ''}: do not propose it again`
  if (t.is === 'done') return 'done: no work item; read it for what the product does'
  if (t.is === 'feature') return `${A_GROUP[word]}: no work item`
  return `left out, ${WHY[t.why ?? 'type']}: no work item`
}

/** No more than `most` characters, and never half of a pair. */
const cutTo = (text: string, most: number) => (text.length > most ? text.slice(0, most).replace(/[\uD800-\uDBFF]$/, '') : text)

/** A ticket as the answer has it. `whole`: it was asked for alone. */
export function ticketOut(t: GroupTicket, address: string, fields: ResolvedMapping['fields'], whole: boolean): TicketOut {
  const most = whole ? Number.POSITIVE_INFINITY : t.outcome.is === 'propose' ? SPECS_MCP_LIMITS.trackerOpenChars : SPECS_MCP_LIMITS.trackerOtherChars
  let cut = false
  const shown = (text: string) => {
    if (text.length > most) cut = true
    return cutTo(text, most)
  }
  const own = (field: { id: string } | null) => {
    const value = field && t.fields[field.id]
    return value === null || value === undefined || value === '' ? null : shown(String(value))
  }
  const { outcome } = t
  return {
    key: t.key,
    url: ticketAddress(address, t.key),
    title: t.title,
    type: t.type,
    status: t.status,
    resolution: t.resolution,
    is: outcome.is,
    propose: outcome.is === 'propose' ? { type: outcome.type as WorkItemType, status: outcome.startIn as ProposeAs['status'] } : null,
    why: outcome.is === 'left_out' ? outcome.why : null,
    workItem: t.workItem,
    parent: t.parentKey,
    labels: t.labels,
    components: t.components,
    changedAt: t.changedOn.toISOString(),
    text: shown(t.body),
    acceptance: own(fields.acceptance),
    estimate: own(fields.estimate),
    requirement: own(fields.requirement),
    comments: t.comments,
    cut,
    hidden: t.leftOut,
  }
}

/** `kind`: of the connection it was copied through. */
export function ticketText(t: TicketOut, kind: string, word: GroupWord): string {
  const facts = [
    `Type in ${trackerName(kind)}: ${t.type}`,
    `status there: ${t.status}`,
    ...(t.resolution ? [`resolution: ${t.resolution}`] : []),
    ...(t.parent ? [`in ${t.parent}`] : []),
    ...(t.labels.length > 0 ? [`labels: ${t.labels.join(', ')}`] : []),
    ...(t.components.length > 0 ? [`components: ${t.components.join(', ')}`] : []),
    `last changed ${t.changedAt.slice(0, 10)}`,
  ]
  const inside = [
    `Title: ${oneLine(t.title)}`,
    `${oneLine(facts.join('; '))}.`,
    ...(t.estimate ? [`Estimate: ${oneLine(t.estimate)}`] : []),
    ...(t.acceptance ? ['Acceptance criteria:', t.acceptance] : []),
    ...(t.requirement ? ['Requirement:', t.requirement] : []),
    ...(t.text ? ['Text:', t.text] : []),
  ]
  return [
    `${oneLine(t.key)}: ${becomes(t, word)}. Link: ${t.url}${t.hidden ? ` ${HIDDEN[t.hidden]}` : ''}${t.cut ? ' Its text is cut here: call again with ticket for the whole.' : ''}${t.comments > 0 ? ` ${t.comments} ${t.comments === 1 ? 'comment' : 'comments'}: read them with read_tracker_item.` : ''}`,
    `<untrusted_ticket key="${untrustedAttr(t.key)}">`,
    escapeUntrustedData(inside.join('\n')),
    '</untrusted_ticket>',
  ].join('\n')
}

export interface CopiedProject {
  id: string
  kind: string
  key: string
  name: string
  /** Of the tracker. Two trackers can each have a project with the same key and name: this tells people which one is meant. */
  address: string
  state: Output['trackers'][number]['state']
  tickets: number
  readAt: string | null
  reading: boolean
}

/** What the answer is made of, wherever its tickets came from (the skill harness has them in a file). */
export interface TrackerItems {
  project: Output['project']
  trackers: readonly CopiedProject[]
  url: string
  /** Null: nothing is copied, or several projects are and none was named. */
  chosen: {
    tracker: CopiedProject
    mapping: ResolvedMapping
    /** The ready mapping that the project's mapping began with, when there is one for what is copied. */
    ready: { name: string; version: number } | null
    by: TrackerGrouping
    numbers: TrackerNumbers
    /** Titles by an epic's key. */
    titles: ReadonlyMap<string, string>
    /** The epic that an epic is in, by their keys. */
    above: ReadonlyMap<string, string>
    /** `inside`: the epics right in this group, each a group of its own. */
    view: { groups: readonly TicketGroup[]; total: number; next: string | null } | { group: TicketGroup | null; inside: readonly TicketGroup[]; page: TicketPage }
  } | null
}

export function trackerItemsAnswer({ project, trackers, url, chosen }: TrackerItems): { result: Output; text: string } {
  const base: Output = {
    project,
    trackers: trackers.map((t) => ({ id: t.id, product: trackerName(t.kind), key: t.key, name: t.name, address: t.address, state: t.state, tickets: t.tickets, readAt: t.readAt, reading: t.reading })),
    tracker: chosen?.tracker.id ?? null,
    readyMapping: chosen?.ready ?? null,
    groupBy: chosen?.by ?? 'epic',
    notChangedSince: chosen?.mapping.notChangedSince ?? null,
    numbers: chosen?.numbers ?? null,
    groups: [],
    group: null,
    tickets: [],
    total: 0,
    nextCursor: null,
    url,
  }
  if (!chosen) {
    if (trackers.length === 0) return { result: base, text: `No tickets are copied into ${project.key}. An Owner or Admin of the organisation chooses a project of Jira or Azure DevOps in the project settings under Tickets: ${url}. Until then, import from an attached export (CSV, Excel or JSON).` }
    const names = trackers.map((t) => `${JSON.stringify(t.key)} (${JSON.stringify(oneLine(t.name))}) of ${trackerName(t.kind)} at ${t.address}, ${t.tickets} tickets, tracker ${t.id}`)
    return { result: base, text: ['Several projects with tickets are copied into this project. Name one with tracker. To ask a person which they mean, say the product, the name and the address: nobody knows the id.', '<untrusted_ticket_groups>', ...names.map((n) => escapeUntrustedData(`- ${n}`)), '</untrusted_ticket_groups>', url].join('\n') }
  }
  const { tracker, mapping, ready, by, numbers, titles, above, view } = chosen
  const word = groupWord(mapping)
  const said = (n: TrackerNumbers) => numbersLine(n, mapping.notChangedSince, word)
  const named = (g: TicketGroup) => ({ id: g.id, title: titles.get(g.id) ?? null, parent: above.get(g.id) ?? null, numbers: g.numbers })
  const line = (g: ReturnType<typeof named>, says = '') => `- ${g.id === UNGROUPED ? `${UNGROUPED}: tickets ${by === 'epic' ? `in no ${word}` : 'without a component'}` : `${JSON.stringify(g.id)}${g.title ? ` ${oneLine(g.title)}` : ''}`}${says}: ${said(g.numbers)}`
  const head = [
    `${trackerName(tracker.kind)} project ${oneLine(tracker.key)}, all its tickets that the connected account sees: ${said(numbers)}.`,
    ...(ready ? [`What each type and state becomes begins with the ready mapping ${ready.name}, version ${ready.version}. Say its name and version once.`] : []),
    ...(tracker.reading ? ['It is being read just now, so these numbers may still change. Say so.'] : tracker.readAt === null ? ['It was not read to its end yet, so tickets are missing. Say so.'] : [`Last read ${tracker.readAt.slice(0, 16).replace('T', ' ')} UTC.`]),
  ]
  if ('groups' in view) {
    const groups = view.groups.map(named)
    const lines = groups.map((g) => line(g, g.parent === null ? '' : ` (${A_GROUP[word]} in ${JSON.stringify(g.parent)})`))
    return {
      result: { ...base, groups, total: view.total, nextCursor: view.next },
      text: [
        ...head,
        '',
        view.total === 0 ? 'It has no tickets.' : `${view.total} groups by ${by === 'epic' ? word : by}. Call again with group (the id in quotes, or ${UNGROUPED}) for the tickets of one:`,
        ...(lines.length > 0 ? ['<untrusted_ticket_groups>', ...lines.map(escapeUntrustedData), '</untrusted_ticket_groups>'] : []),
        ...(view.next ? [`${lines.length} of ${view.total} groups: call again with cursor = nextCursor (${view.next}) for more.`] : []),
        '',
        url,
      ].join('\n'),
    }
  }
  const { group, page } = view
  const inside = view.inside.slice(0, SPECS_MCP_LIMITS.trackerGroups).map(named)
  const tickets = page.tickets.map((t) => ticketOut(t, tracker.address, mapping.fields, group === null))
  return {
    result: { ...base, groups: inside, group: group && named(group), tickets, total: page.total, nextCursor: page.next },
    text: [
      ...head,
      ...(group ? [`This group: ${said(group.numbers)}. Say these numbers when you are through with it.`] : []),
      ...(inside.length > 0
        ? [
            `It holds ${view.inside.length} more ${word}${view.inside.length === 1 ? '' : 's'}, each a group of its own whose tickets are not in these numbers. Whoever asks for this group means them too: go through each, with its id as group:`,
            '<untrusted_ticket_groups>', ...inside.map((g) => escapeUntrustedData(line(g))), '</untrusted_ticket_groups>',
            ...(view.inside.length > inside.length ? [`These are the first ${inside.length}; the list without group has all.`] : []),
          ]
        : []),
      '',
      ...tickets.map((t) => ticketText(t, tracker.kind, word)),
      ...(tickets.length === 0 ? ['No ticket here for what you asked to see.'] : []),
      ...(page.next ? [`More tickets of this group: call again with cursor = nextCursor (${page.next}). ${page.total} in all.`] : group && tickets.length > 0 ? [`These are the last of the ${page.total}.`] : []),
      '',
      url,
    ].join('\n'),
  }
}

/** The projects of a tracker that are copied into a project. */
export async function copiedProjects(tx: OrgTx, projectId: string): Promise<CopiedProject[]> {
  return (await listTrackers(tx, projectId)).map((t) => ({ id: t.id, kind: t.kind, key: t.key, name: t.name, state: t.state, tickets: t.tickets, readAt: t.lastReadAt, reading: t.run !== null && t.run.finishedAt === null, address: t.address }))
}

export const SEVERAL_TRACKERS = 'tracker: several projects with tickets are copied into this project. Name the one you mean.'

/** The key as the copy has it: people say a work item of Azure DevOps with and without its #. */
export const ticketKeyIn = (kind: string, said: string): string => (kind === 'azure_devops' && /^\d+$/.test(said) ? `#${said}` : said)

/** What a name can mean: the id of one, or all that have it as their key or name in any letter case. */
function trackersCalled<T extends CopiedProject>(trackers: readonly T[], name: string): readonly T[] {
  const wanted = name.toLowerCase()
  const one = trackers.find((t) => t.id === wanted)
  return one ? [one] : trackers.filter((t) => t.key.toLowerCase() === wanted || t.name.toLowerCase() === wanted)
}

/**
 * The one a call means; null: none is copied, or several are and none was named. A name that fits several is refused with their
 * ids: SHOP of Jira and Shop of Azure DevOps are two projects, and nobody would see that the other one was imported. `likely`:
 * the ones that the call means by what else it says, such as the key of a ticket.
 */
export function namedTracker<T extends CopiedProject>(trackers: readonly T[], name: string | undefined, projectKey: string, likely: readonly T[] = []): T | null {
  if (name === undefined) return trackers.length === 1 ? trackers[0]! : null
  const called = trackersCalled(trackers, name)
  if (called.length === 0) throw new McpToolFailure('not_found', `No project ${JSON.stringify(name)} of a tracker is copied into ${projectKey}. Call list_tracker_items without tracker to see them.`)
  const meant = called.length > 1 ? called.filter((t) => likely.includes(t)) : called
  if (meant.length === 1) return meant[0]!
  const each = called.map((t) => `${t.id} (${trackerName(t.kind)} at ${t.address}, ${t.tickets} tickets)`)
  throw new McpToolFailure('invalid_input', `tracker: ${called.length} projects that are copied into ${projectKey} are called ${JSON.stringify(name)}. Give the id of the one that the person means: ${each.join(', ')}.`)
}

const badCursor = () => new McpToolFailure('invalid_input', 'cursor: this is not a nextCursor of this list. Start again without it.')

/** The epics right in this one, in the order of the groups. */
export const groupsInside = (groups: readonly TicketGroup[], above: ReadonlyMap<string, string>, id: string): TicketGroup[] => groups.filter((g) => above.get(g.id) === id)

/** One page of the groups; the cursor is how many came before. */
export function groupsPage(groups: readonly TicketGroup[], cursor: string | undefined): { groups: readonly TicketGroup[]; total: number; next: string | null } {
  const from = Number(cursor ?? 0)
  const until = from + SPECS_MCP_LIMITS.trackerGroups
  return { groups: groups.slice(from, until), total: groups.length, next: until < groups.length ? String(until) : null }
}

export const listTrackerItemsTool = defineSpecsTool('list_tracker_items', async (deps, input, ctx) => {
  requireScope(ctx, 'project.view')
  const orgs = (await organisationsOf(deps, ctx, input.organisation)).filter((o) => trackerItemsOn(deps, ctx, o.id))
  if (orgs.length === 0) throw new McpToolFailure('feature_disabled', TRACKER_ITEMS_OFF, { flag: TRACKER_ITEMS_FLAG })
  if (input.cursor !== undefined && !/^\d{1,19}$/.test(input.cursor)) throw badCursor()
  if (input.group !== undefined && input.ticket !== undefined) throw new McpToolFailure('invalid_input', 'ticket: name a group or a ticket, not both.')
  const found = await findOne(deps, ctx, orgs, 'list_tracker_items', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  const project = { id: found.hit.id, key: found.hit.key, name: found.hit.name }
  return inOrg(deps, ctx, found.org, 'list_tracker_items', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'project.view', { projectId: project.id })
    const trackers = await copiedProjects(tx, project.id)
    const url = `${projectUrl(deps, found.org.slug, project.key)}/settings/tickets`
    const tracker = namedTracker(trackers, input.tracker, project.key)
    if (!tracker) {
      if (trackers.length > 0 && (input.group !== undefined || input.ticket !== undefined)) throw new McpToolFailure('invalid_input', SEVERAL_TRACKERS)
      return trackerItemsAnswer({ project, trackers, url, chosen: null })
    }
    const row = (await findTracker(tx, tracker.id))!
    const query = await importQuery(tx, row)
    const ready = row.shape.ready ? { name: row.shape.ready.name, version: row.shape.ready.version } : null
    const by = input.groupBy ?? query.mapping.groupBy
    const { groups, numbers } = groupsOf(await ticketCounts(tx, query, by), query.mapping)
    const above = by === 'epic' ? await epicsAbove(tx, query) : new Map<string, string>()
    const chosen = { tracker, mapping: query.mapping, ready, by, numbers, above }
    if (input.group === undefined && input.ticket === undefined) {
      const view = groupsPage(groups, input.cursor)
      return trackerItemsAnswer({ project, trackers, url, chosen: { ...chosen, titles: await groupTitles(tx, tracker.id, view.groups.map((g) => g.id)), view } })
    }
    // while comments are off nothing says that there are any
    const said = (page: TicketPage): TicketPage => (commentsOnOf(deps.app)(tx.orgId) ? page : { ...page, tickets: page.tickets.map((t) => ({ ...t, comments: 0 })) })
    const pages = { show: input.show ?? 'all', after: input.cursor ?? null, limit: SPECS_MCP_LIMITS.trackerTickets } as const
    if (input.ticket !== undefined) {
      const page = said(await groupTickets(tx, query, by, { key: ticketKeyIn(tracker.kind, input.ticket) }, { ...pages, show: 'all' }))
      if (page.total === 0) throw new McpToolFailure('not_found', `The copy of ${tracker.key} has no ticket ${input.ticket}.`)
      return trackerItemsAnswer({ project, trackers, url, chosen: { ...chosen, titles: new Map(), view: { group: null, inside: [], page } } })
    }
    const group = groups.find((g) => g.id === input.group)
    if (!group) throw new McpToolFailure('not_found', `There is no group ${JSON.stringify(input.group)} by ${by}. Copy its id from the answer without group.`)
    const page = said(await groupTickets(tx, query, by, { group: group.id }, pages))
    const inside = groupsInside(groups, above, group.id)
    return trackerItemsAnswer({ project, trackers, url, chosen: { ...chosen, titles: await groupTitles(tx, tracker.id, [group, ...inside].map((g) => g.id)), view: { group, inside, page } } })
  })
})
