/**
 * JSY-1.2 (#1088): the tickets of a copied project in groups, with the numbers of each: what an import goes through.
 *
 * - **A group** is an epic with everything in it, sub-tasks of its tickets too, or a component with its tickets (a ticket
 *   with several counts for its first one; a sub-task without one for its parent's). What is in none is the last group.
 * - **The numbers** of the groups add up to the tickets of the copy: each ticket is in one group, and in one number of it
 *   (`outcomeOf`). The database counts tickets that are alike, and the mapping then says what they are, so 40,000 tickets are
 *   counted without being carried here.
 * - **An epic in an epic** (a Feature of Azure DevOps in its Epic) is a group of its own, and its tickets are not in the
 *   numbers of the one above. `epicsAbove` says which one that is, so that a group without tickets does not look empty.
 * - **Imported** is a ticket that a work item of the project links and that is not canceled: by the ticket's address, with
 *   the key it has now or one it had before it was moved.
 */
import type { OrgTx } from '@nexgile/db'
import { workItemKey, type TrackerGrouping, type TrackerNumbers } from '@nexgile/platform-client'
import { WRITTEN_ON } from '@nexgile/spec-model/word-edges'
import { isLinear, ticketAddress, ticketsBelow } from './client.ts'
import type { LeftOut } from './items.ts'
import { count, noNumbers, outcomeOf, typeOf, type MappedTicket, type Outcome, type ResolvedMapping } from './mapping.ts'

/** The group of the tickets that are in no epic, or have no component. No key and no usual name looks like it. */
export const UNGROUPED = '(none)'

/** The built-in skill that makes features and work items of tickets (`spec_documents.skill_source`). */
const IMPORT_SKILL = 'builtin/import-from-jira'

/** Tickets that are alike, as the database counts them. */
export interface TicketCount extends MappedTicket {
  /** Null: in none. */
  group: string | null
  tickets: number
}
export interface TicketGroup {
  /** The epic's key, the component's name, or `UNGROUPED`. */
  id: string
  numbers: TrackerNumbers
}

/** Every group with its numbers, and the numbers of all: the groups in the order of their keys or names, the rest last. */
export function groupsOf(rows: readonly TicketCount[], mapping: ResolvedMapping): { groups: TicketGroup[]; numbers: TrackerNumbers } {
  const outcome = outcomeOf(mapping)
  const all = noNumbers()
  const byId = new Map<string, TrackerNumbers>()
  for (const row of rows) {
    const id = row.group ?? UNGROUPED
    const numbers = byId.get(id) ?? noNumbers()
    byId.set(id, numbers)
    const is = outcome(row)
    count(numbers, is, row.tickets)
    count(all, is, row.tickets)
  }
  return { groups: [...byId].map(([id, numbers]) => ({ id, numbers })).sort((a, b) => compareGroups(a.id, b.id)), numbers: all }
}

const KEY = /^(.*[-#&])(\d{1,15})$/
/** `SHOP-9` before `SHOP-10`, names by their characters, and the tickets that are in none last. The same on every machine. */
function compareGroups(a: string, b: string): number {
  if (a === UNGROUPED || b === UNGROUPED) return a === b ? 0 : a === UNGROUPED ? 1 : -1
  const [x, y] = [KEY.exec(a), KEY.exec(b)]
  if (x && y && x[1] === y[1]) return Number(x[2]) - Number(y[2])
  return a < b ? -1 : a > b ? 1 : 0
}

/** The project's tickets that work items link, each with the first such item: the key as `ticketKeyOf` has it, and the name as the link writes it. */
export async function ticketLinks(tx: OrgTx, projectId: string, address: string): Promise<Array<{ key: string; name: string; item: string }>> {
  const start = ticketsBelow(address)
  const rows = await tx.named('trackers.linked')<{ url: string; number: number; projectKey: string }>`
    select l.ref->>'url' as url, w.number, p.key as "projectKey"
    from work_item_links l
    join work_items w on w.id = l.item_id and w.org_id = l.org_id
    join spec_projects p on p.id = w.project_id and p.org_id = w.org_id
    where l.org_id = ${tx.orgId} and l.project_id = ${projectId} and l.kind = 'external' and l.unlinked_at is null and starts_with(lower(l.ref->>'url'), ${start}) and w.status <> 'canceled'
    order by w.number`
  const out = new Map<string, { key: string; name: string; item: string }>()
  for (const row of rows) {
    const name = ticketNameOf(address, row.url)
    const key = name?.toUpperCase()
    if (name && key && !out.has(key)) out.set(key, { key, name, item: workItemKey(row.projectKey, row.number) })
  }
  return [...out.values()]
}

/** The same as the key of the item by the key of the ticket. */
export const linkedTickets = async (tx: OrgTx, projectId: string, address: string): Promise<Map<string, string>> =>
  new Map((await ticketLinks(tx, projectId, address)).map(({ key, item }) => [key, item]))

/** A work item's page in Azure DevOps, with the project's name in it or without. */
const WORK_ITEM = /^(?:[^/]+\/)?_workitems\/edit\/(\d{1,15})$/i
/** An issue in GitHub (`shop/issues/12`), one in GitLab (`contoso/shop/-/issues/12`), which calls it a work item too, and an epic there. */
const ISSUE = /^([^/]+)\/issues\/(\d{1,15})$/i
const PLACED_ISSUE = /^([^/]+(?:\/[^/]+)+)\/-\/(?:issues|work_items)\/(\d{1,15})$/i
const GROUP_EPIC = /^groups\/([^/]+(?:\/[^/]+)*)\/-\/(?:epics|work_items)\/(\d{1,15})$/i

/** An issue in Linear, with its title behind it or without: `issue/ENG-12/a-payment-fails`. */
const LINEAR_ISSUE = /^issue\/([\p{L}\p{N}]{1,40}-\d{1,15})(?:\/[^/]*)?$/iu

/** The ticket a web address leads to, of the tracker at `address`, to compare with: in capitals. Null for any other page. */
export const ticketKeyOf = (address: string, url: string): string | null => ticketNameOf(address, url)?.toUpperCase() ?? null

/** The same to show: the name of a repository or a project stands in it as the address writes it, `contoso/shop#12`. */
export function ticketNameOf(address: string, url: string): string | null {
  if (!url.toLowerCase().startsWith(ticketsBelow(address))) return null
  const page = url.slice(ticketsBelow(address).length).split(/[?#]/, 1)[0]!.replace(/\/$/, '')
  if (isLinear(address)) return LINEAR_ISSUE.exec(decodedPage(page))?.[1]?.toUpperCase() ?? null
  const item = WORK_ITEM.exec(page)
  if (item) return `#${item[1]}`
  const epic = GROUP_EPIC.exec(page)
  const issue = epic ?? PLACED_ISSUE.exec(page) ?? ISSUE.exec(page)
  if (issue) return placedName(issue[1]!, epic ? '&' : '#', issue[2]!)
  // the path of a Jira is read as it is written
  if (!url.startsWith(`${address}/browse/`)) return null
  const path = page.slice('browse/'.length)
  if (!path || path.includes('/')) return null
  try {
    return decodeURIComponent(path).toUpperCase()
  } catch {
    return null
  }
}

const decodedPage = (page: string): string => {
  try {
    return decodeURIComponent(page)
  } catch {
    return page
  }
}

function placedName(path: string, mark: string, number: string): string | null {
  try {
    return `${decodeURIComponent(path)}${mark}${number}`
  } catch {
    return null
  }
}

export interface GroupQuery {
  trackerId: string
  /** What `linkedTickets` found. */
  linked: ReadonlyMap<string, string>
  mapping: ResolvedMapping
}

/** The ids of the types whose tickets hold others. */
const featureTypes = (m: ResolvedMapping) => {
  const type = typeOf(m)
  return m.types.filter((t) => type({ typeId: t.id, type: t.name }) === 'feature').map((t) => t.id)
}

/** Every ticket of the copy with its group (`grp`) and what decides about it; the parts of a query that reads `g`. */
function grouped(tx: OrgTx, { trackerId, linked, mapping }: GroupQuery, by: TrackerGrouping) {
  const [keys, features] = [JSON.stringify([...linked.keys()]), JSON.stringify(featureTypes(mapping))]
  return tx.fragment`
    linked as materialized (select value as key from jsonb_array_elements_text(${keys}::text::jsonb)),
    features as materialized (select value as id from jsonb_array_elements_text(${features}::text::jsonb)),
    t as materialized (
      select i.id, i.external_id, i.key, i.parent_key, i.type_id, i.type, i.status_id, i.status, i.category, i.facts->>'resolution' as resolution, i.facts->'components'->>0 as component,
        f.id is not null as feature, coalesce(i.changed_on < ${mapping.notChangedSince}::date::timestamp at time zone 'UTC', false) as old,
        -- the ticket of a spec or of a requirement (levels/) is here already too, and is no work item
        case when l.key is not null then l.key when exists (select 1 from plan_tickets p where p.org_id = i.org_id and p.tracker_id = i.tracker_id and p.external_id = i.external_id) then ''
          when i.history @> '[{"what":"key"}]'::jsonb then (
          select min(before.key) from jsonb_array_elements(i.history) h join linked before on before.key = upper(h->>'from') where h->>'what' = 'key') end as linked_as
      from tracker_items i left join linked l on l.key = upper(i.key) left join features f on f.id = i.type_id
      where i.org_id = ${tx.orgId} and i.tracker_id = ${trackerId} and i.state = 'here'
    ),
    -- up to two steps: a sub-task, its ticket, the epic. An epic of another project there is known by its key only
    g as (
      select t.*, t.linked_as is not null as imported, case when ${by === 'component'} then coalesce(t.component, p.component)
        when t.feature then t.key when p.feature then p.key when p.key is null then t.parent_key when up.feature then up.key when up.key is null then p.parent_key end as grp
      from t left join t p on p.key = t.parent_key left join t up on up.key = p.parent_key
    )`
}

/** The tickets of the copy, counted by what decides about them and by their group. */
export async function ticketCounts(tx: OrgTx, query: GroupQuery, by: TrackerGrouping): Promise<TicketCount[]> {
  return tx.named('trackers.grouped')<TicketCount>`
    with ${grouped(tx, query, by)}
    select grp as "group", type_id as "typeId", type, status_id as "statusId", status, category, resolution, old, imported, count(*)::int as tickets
    from g group by grp, type_id, type, status_id, status, category, resolution, old, imported`
}

/** The epic that each epic of the copy is in, by their keys, when it is in the copy too. */
export async function epicsAbove(tx: OrgTx, { trackerId, mapping }: Pick<GroupQuery, 'trackerId' | 'mapping'>): Promise<Map<string, string>> {
  const rows = await tx.named('trackers.epics_above')<{ key: string; parent: string }>`
    with features as materialized (select value as id from jsonb_array_elements_text(${JSON.stringify(featureTypes(mapping))}::text::jsonb))
    select i.key, p.key as parent from tracker_items i join tracker_items p on p.org_id = i.org_id and p.tracker_id = i.tracker_id and p.key = i.parent_key and p.state = 'here'
    where i.org_id = ${tx.orgId} and i.tracker_id = ${trackerId} and i.state = 'here' and i.type_id in (select id from features) and p.type_id in (select id from features) and p.key <> i.key`
  return new Map(rows.map((r) => [r.key, r.parent]))
}

/** The titles of the epics that are tickets of the copy. */
export async function groupTitles(tx: OrgTx, trackerId: string, ids: readonly string[]): Promise<Map<string, string>> {
  const rows = await tx.named('trackers.group_titles')<{ key: string; title: string }>`
    select key, title from tracker_items where org_id = ${tx.orgId} and tracker_id = ${trackerId} and state = 'here'
      and key = any(array(select value from jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)))`
  return new Map(rows.map((r) => [r.key, r.title]))
}

/** A ticket as an import reads it. */
export interface GroupTicket {
  key: string
  title: string
  type: string
  status: string
  resolution: string | null
  parentKey: string | null
  body: string
  /** Why its text is not here. */
  leftOut: LeftOut | null
  labels: string[]
  components: string[]
  /** The copied own fields, by their id. */
  fields: Record<string, string | number>
  /** JSY-3: how many comments it has, as the account sees them. */
  comments: number
  changedOn: Date
  outcome: Outcome
  /** The work item that links it. */
  workItem: string | null
}
export interface TicketPage {
  tickets: GroupTicket[]
  /** How many tickets there are for this `show`. */
  total: number
  next: string | null
}
/** `open`: the ones to propose. */
export type Show = 'all' | 'open' | 'done'

const shows = (show: Show, outcome: Outcome): boolean => show === 'all' || (show === 'open' ? outcome.is === 'propose' : outcome.is === 'done')

/** One page of a group (or the one ticket with this key), in the order in which the tickets were made; `after` is the `next` of the page before. */
export async function groupTickets(tx: OrgTx, query: GroupQuery, by: TrackerGrouping, of: { group: string } | { key: string }, opts: { show: Show; after: string | null; limit: number }): Promise<TicketPage> {
  const key = 'key' in of ? of.key : null
  const group = 'group' in of && of.group !== UNGROUPED ? of.group : null
  const light = await tx.named('trackers.group_tickets')<MappedTicket & { id: string; workItemOf: string | null }>`
    with ${grouped(tx, query, by)}
    select external_id::text as id, type_id as "typeId", type, status_id as "statusId", status, category, resolution, old, imported, linked_as as "workItemOf"
    from g where case when ${key}::text is null then grp is not distinct from ${group}::text else upper(key) = upper(${key}::text) end order by external_id`
  const outcome = outcomeOf(query.mapping)
  const all = light.map((t) => ({ ...t, outcome: outcome(t) })).filter((t) => shows(opts.show, t.outcome))
  const { after } = opts
  const rest = after === null ? all : all.filter((t) => BigInt(t.id) > BigInt(after))
  const page = rest.slice(0, opts.limit)
  const texts = new Map((await ticketTexts(tx, query.trackerId, page.map((t) => t.id))).map(({ id, ...t }) => [id, t]))
  return {
    tickets: page.flatMap((t) => {
      const text = texts.get(t.id)
      return text ? [{ ...text, resolution: t.resolution, outcome: t.outcome, workItem: t.workItemOf === null ? null : (query.linked.get(t.workItemOf) ?? null) }] : []
    }),
    total: all.length,
    next: rest.length > page.length ? page.at(-1)!.id : null,
  }
}

async function ticketTexts(tx: OrgTx, trackerId: string, ids: readonly string[]): Promise<Array<Omit<GroupTicket, 'outcome' | 'workItem' | 'resolution'> & { id: string }>> {
  if (ids.length === 0) return []
  return tx.named('trackers.ticket_texts')`
    select external_id::text as id, key, title, type, status, parent_key as "parentKey", body, left_out as "leftOut",
      coalesce(facts->'labels', '[]'::jsonb) as labels, coalesce(facts->'components', '[]'::jsonb) as components, fields, comments_total as comments, changed_on as "changedOn"
    from tracker_items where org_id = ${tx.orgId} and tracker_id = ${trackerId} and external_id = any(${`{${ids.join(',')}}`}::bigint[])`
}

export interface LinkedTicket {
  /** The same for each address of one ticket. */
  id: string
  /** The work item that links it. */
  workItem: string | null
}

/**
 * Which of these web addresses are tickets of a tracker that the project copies from, and the work item that each has: what
 * keeps a second import from making a ticket's work item again. A ticket that was moved is known by its former keys too.
 */
export async function ticketsAt(tx: OrgTx, projectId: string, urls: readonly string[]): Promise<Map<string, LinkedTicket>> {
  const out = new Map<string, LinkedTicket>()
  if (urls.length === 0) return out
  const addresses = await tx.named('trackers.addresses')<{ address: string }>`
    select distinct address from tracker_projects where org_id = ${tx.orgId} and project_id = ${projectId} and state <> 'removing'`
  for (const { address } of addresses) {
    const keys = new Map(urls.flatMap((url) => (ticketKeyOf(address, url) ? [[url, ticketKeyOf(address, url)!]] : [])))
    if (keys.size === 0) continue
    const linked = await linkedTickets(tx, projectId, address)
    const former = await tx.named('trackers.former_keys')<{ key: string; before: string }>`
      select upper(i.key) as key, upper(h->>'from') as before
      from tracker_projects t join tracker_items i on i.org_id = t.org_id and i.tracker_id = t.id and i.state = 'here', jsonb_array_elements(i.history) h
      where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.address = ${address} and i.history @> '[{"what":"key"}]'::jsonb and h->>'what' = 'key'
        and upper(i.key) = any(array(select value from jsonb_array_elements_text(${JSON.stringify([...keys.values()])}::text::jsonb)))`
    for (const [url, key] of keys) {
      const item = linked.get(key) ?? former.flatMap((f) => (f.key === key && linked.has(f.before) ? [linked.get(f.before)!] : []))[0]
      out.set(url, { id: ticketAddress(address, key), workItem: item ?? null })
    }
  }
  return out
}

/** What may be the key of a ticket in a text: `SHOP-12` of Jira and Linear, `#12` of Azure DevOps, `shop#12` of GitHub, `contoso/shop#12` and `contoso&5` of GitLab. */
const TICKET_KEY = /(?<![\p{L}\p{N}_/-])(?:[A-Za-z][A-Za-z0-9_]*-|(?:[\p{L}\p{N}_][\p{L}\p{N}_./-]{0,250})?[#&])\d{1,15}(?![\p{L}\p{N}_])/gu

const WRITTEN_ON_LETTERS = new RegExp(`[${WRITTEN_ON}]+`, 'gu')

/** What in a text may be the key of a ticket, in capitals, each once. In `修复SHOP-12的问题` nothing stands between the key and the words, so it is read without these too. */
export const ticketKeysIn = (text: string): string[] => [...new Set([text, text.replace(WRITTEN_ON_LETTERS, ' ')].flatMap((t) => t.match(TICKET_KEY) ?? []).map((key) => key.toUpperCase()))]

/**
 * The copied tickets that these texts name, by the place of the text: the first of each, with its address. For work items of an
 * import that say where they come from without the link that the next import finds them by. A project may have the same key as
 * one of Jira, so the caller must know that an import wrote the texts.
 */
export async function ticketsNamed(tx: OrgTx, projectId: string, texts: readonly string[]): Promise<Map<number, { key: string; url: string }>> {
  const named = texts.map(ticketKeysIn)
  const out = new Map<number, { key: string; url: string }>()
  if (named.every((keys) => keys.length === 0)) return out
  const rows = await tx.named('trackers.tickets_named')<{ key: string; address: string }>`
    select i.key, t.address from tracker_projects t join tracker_items i on i.org_id = t.org_id and i.tracker_id = t.id and i.state = 'here'
    where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.state <> 'removing'
      and upper(i.key) = any(array(select value from jsonb_array_elements_text(${JSON.stringify([...new Set(named.flat())].slice(0, 200))}::text::jsonb)))`
  const known = new Map(rows.map((r) => [r.key.toUpperCase(), { key: r.key, url: ticketAddress(r.address, r.key) }]))
  for (const [n, keys] of named.entries()) {
    const key = keys.find((k) => known.has(k))
    if (key) out.set(n, known.get(key)!)
  }
  return out
}

/** Whether a question or an answer of the chat used the skill that imports tickets. */
export async function chatImports(tx: OrgTx, projectId: string, chatId: string): Promise<boolean> {
  const rows = await tx.named('trackers.chat_imports')`
    select 1 from spec_agent_chat_messages m join spec_documents d on d.org_id = m.org_id and (d.id = any(m.skill_ids) or m.skill_reads ? d.id::text)
    where m.org_id = ${tx.orgId} and m.chat_id = ${chatId} and d.project_id = ${projectId} and d.kind = 'skill' and d.skill_source = ${IMPORT_SKILL}
    limit 1`
  return rows.length > 0
}

/** Holds the imports of a project until the transaction ends, so that two Creates of the same tickets apply one after the other. */
export async function lockImport(tx: OrgTx, projectId: string): Promise<void> {
  await tx.named('trackers.import_lock')`select pg_advisory_xact_lock(hashtextextended(${`tracker_import:${tx.orgId}:${projectId}`}, 0))`
}
