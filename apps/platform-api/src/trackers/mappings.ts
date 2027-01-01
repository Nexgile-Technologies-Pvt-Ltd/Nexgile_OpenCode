/**
 * JSY-1.2 (#1088): the mapping of a copied project: as a person kept it, or Nexgile's first proposal (mapping.ts), and
 * the sets of the organisation that another project can start from (`tracker_mappings`).
 *
 * - Whoever sees the Specs project sees its mapping; who manages the project keeps one (routes.ts checks it).
 * - **A set is a copy.** Keeping a mapping also as a set gives it a name; using one fills another project's page, where a
 *   person looks at it and keeps it. Its types and statuses are found by name in a project that has other ids.
 * - A set of the same name is replaced by who made it, or by an Owner or Admin of the organisation; so is removing.
 *
 * A mapping holds names from the tracker. None of them is in an audit entry or a log line.
 */
import type { OrgTx } from '@nexgile/db'
import { TRACKER_LIMITS, TrackerMapping, type TrackerMappingBody, type TrackerMappingSet, type TrackerMappingView } from '@nexgile/platform-client'
import type { AuditSink } from '../audit/sink.ts'
import { ApiError } from '../http/errors.ts'
import type { ConnectionCaller } from '../knowledge/connections/service.ts'
import { groupsOf, linkedTickets, ticketCounts, type GroupQuery } from './groups.ts'
import { keptOf, resolveMapping, type Found, type ResolvedMapping } from './mapping.ts'
import { copiedFieldsOf, findTracker, isUuid, lockTracker, type TrackerRow } from './store.ts'
import { applySoon } from './sync/queue.ts'
import { sendSoon } from './send/queue.ts'
import { lookAgain, syncOf } from './sync/store.ts'

/** One of `typeId`, `statusId` and `resolution` is set: the row counts the tickets that have it. */
interface UsedName {
  typeId: string | null
  type: string
  statusId: string | null
  status: string
  category: ResolvedMapping['statuses'][number]['category']
  resolution: string | null
  tickets: number
}

/** What the project has: the names its tracker lists, then those that only its tickets have, the most used first; and the tickets of each. */
async function foundOf(tx: OrgTx, tracker: TrackerRow): Promise<{ found: Found; tickets: { types: Map<string, number>; statuses: Map<string, number>; resolutions: Map<string, number> } }> {
  const used = await tx.named('trackers.used_names')<UsedName>`
    select type_id as "typeId", max(type) as type, status_id as "statusId", max(status) as status, max(category) as category, facts->>'resolution' as resolution, count(*)::int as tickets
    from tracker_items where org_id = ${tx.orgId} and tracker_id = ${tracker.id} and state = 'here'
    group by grouping sets ((type_id), (status_id), (facts->>'resolution'))`
  const mostUsed = (a: { name: string; tickets: number }, b: { name: string; tickets: number }) => b.tickets - a.tickets || (a.name < b.name ? -1 : 1)
  // a ticket that was copied without the id of its type or status (Azure DevOps, before #1809) gets it when it is read again
  const types = used.flatMap((u) => (u.typeId ? [{ id: u.typeId, name: u.type, tickets: u.tickets }] : [])).sort(mostUsed)
  const statuses = used.flatMap((u) => (u.statusId ? [{ id: u.statusId, name: u.status, category: u.category, tickets: u.tickets }] : [])).sort(mostUsed)
  const resolutions = used.flatMap((u) => (u.resolution !== null ? [{ name: u.resolution, tickets: u.tickets }] : [])).sort(mostUsed)
  const [listedTypes, listedStatuses] = [tracker.shape.types ?? [], tracker.shape.statuses ?? []]
  return {
    found: {
      types: [...listedTypes, ...types.filter((t) => !listedTypes.some((l) => l.id === t.id)).map(({ id, name }) => ({ id, name, level: 'item' as const }))],
      statuses: [...listedStatuses, ...statuses.filter((s) => !listedStatuses.some((l) => l.id === s.id)).map(({ id, name, category }) => ({ id, name, category }))],
      resolutions: resolutions.map((r) => r.name),
      copied: copiedFieldsOf(tracker),
      dropped: tracker.shape.dropped,
      ready: tracker.shape.ready,
    },
    tickets: { types: new Map(types.map((t) => [t.id, t.tickets])), statuses: new Map(statuses.map((s) => [s.id, s.tickets])), resolutions: new Map(resolutions.map((r) => [r.name, r.tickets])) },
  }
}

interface KeptRow {
  mapping: TrackerMapping
  savedAt: Date
}

async function keptMapping(tx: OrgTx, trackerId: string): Promise<KeptRow | null> {
  const [row] = await tx.named('trackers.mapping')<{ mapping: unknown; savedAt: Date }>`
    select mapping, saved_at as "savedAt" from tracker_mappings where org_id = ${tx.orgId} and tracker_id = ${trackerId}`
  return row ? { mapping: TrackerMapping.parse(row.mapping), savedAt: row.savedAt } : null
}

/** When a person kept the mapping last, in milliseconds; null: nobody did. */
export async function mappingSavedAt(tx: OrgTx, trackerId: string): Promise<number | null> {
  const [row] = await tx.named('trackers.mapping_saved')<{ savedAt: Date }>`select saved_at as "savedAt" from tracker_mappings where org_id = ${tx.orgId} and tracker_id = ${trackerId}`
  return row?.savedAt.getTime() ?? null
}

/** What the tickets of the project become: as a person kept it, or Nexgile's proposal. */
export async function mappingOf(tx: OrgTx, tracker: TrackerRow): Promise<{ mapping: ResolvedMapping; savedAt: Date | null }> {
  const [{ found }, kept] = [await foundOf(tx, tracker), await keptMapping(tx, tracker.id)]
  return { mapping: resolveMapping(found, kept?.mapping ?? null), savedAt: kept?.savedAt ?? null }
}

/** How an import sees the project: its mapping, and the tickets that work items link. */
export async function importQuery(tx: OrgTx, tracker: TrackerRow): Promise<GroupQuery & { savedAt: Date | null }> {
  return { trackerId: tracker.id, ...(await mappingOf(tx, tracker)), linked: await linkedTickets(tx, tracker.projectId, tracker.address) }
}

interface SetRow {
  id: string
  name: string
  mapping: unknown
  savedBy: string | null
  savedAt: Date
}

const setRows = (tx: OrgTx): Promise<SetRow[]> => tx.named('trackers.mapping_sets')<SetRow>`
  select id, name, mapping, saved_by as "savedBy", saved_at as "savedAt" from tracker_mappings where org_id = ${tx.orgId} and name is not null order by lower(name), id`

/** Who looks: `admin` holds `knowledge.connect`. */
export interface MappingViewer {
  userId: string
  canManage: boolean
  admin: boolean
}

const mayChange = (set: Pick<SetRow, 'savedBy'>, by: Pick<MappingViewer, 'userId' | 'admin'>) => by.admin || set.savedBy === by.userId

/** The mapping as the page shows it; `set`: filled from this set, with the numbers of the one that is kept. */
export async function mappingView(tx: OrgTx, trackerId: string, viewer: MappingViewer, setId?: string): Promise<TrackerMappingView> {
  const tracker = await findTracker(tx, trackerId)
  if (!tracker) throw new ApiError('not_found')
  const [{ found, tickets }, kept] = [await foundOf(tx, tracker), await keptMapping(tx, tracker.id)]
  // only who can use a set is told the sets of the organisation
  const sets = viewer.canManage ? await setRows(tx) : []
  const chosen = setId === undefined ? null : sets.find((s) => s.id === setId)
  if (chosen === undefined) throw new ApiError('not_found')
  const now = resolveMapping(found, kept?.mapping ?? null)
  const shown = chosen ? resolveMapping(found, TrackerMapping.parse(chosen.mapping), { ofSet: true }) : now
  const query = { trackerId, mapping: now, linked: await linkedTickets(tx, tracker.projectId, tracker.address) }
  const { numbers } = groupsOf(await ticketCounts(tx, query, now.groupBy), now)
  return {
    tracker: { id: tracker.id, projectId: tracker.projectId, kind: tracker.kind, key: tracker.key, name: tracker.name, address: tracker.address, state: tracker.state as TrackerMappingView['tracker']['state'], tickets: numbers.read },
    ready: found.ready ? { name: found.ready.name, version: found.ready.version } : null,
    savedAt: kept?.savedAt.toISOString() ?? null,
    types: shown.types.map((t) => ({ ...t, tickets: tickets.types.get(t.id) ?? 0 })),
    statuses: shown.statuses.map((s) => ({ ...s, tickets: tickets.statuses.get(s.id) ?? 0 })),
    resolutions: shown.resolutions.map((r) => ({ ...r, tickets: tickets.resolutions.get(r.name) ?? 0 })),
    fields: shown.fields,
    notChangedSince: shown.notChangedSince,
    groupBy: shown.groupBy,
    copiedFields: [...found.copied],
    numbers,
    sets: sets.map((s): TrackerMappingSet => ({ id: s.id, name: s.name, savedAt: s.savedAt.toISOString(), canChange: mayChange(s, viewer) })),
    canManage: viewer.canManage,
  }
}

interface MappingDeps {
  auditSink: AuditSink
  now(): number
  onLimit(limit: string): void
}

async function record(tx: OrgTx, deps: MappingDeps, caller: ConnectionCaller, action: 'specs.tracker.mapped' | 'specs.tracker.mapping_set_saved' | 'specs.tracker.mapping_set_removed', target: { type: 'tracker_project' | 'tracker_mapping_set'; id: string }, details: Record<string, unknown>): Promise<void> {
  await deps.auditSink.record(
    { action, orgId: caller.orgId, actor: { type: 'user', id: caller.userId }, target, outcome: 'success', details: details as never, requestId: caller.meta?.requestId ?? null, ip: caller.meta?.ip ?? null, userAgent: caller.meta?.userAgent ?? null },
    tx,
  )
}

/** The first field of the mapping that is not a copied own field, for the refusal. */
const strangeField = (mapping: TrackerMapping, tracker: TrackerRow): string | null => {
  const copied = new Set(copiedFieldsOf(tracker).map((f) => f.id))
  return (['acceptance', 'estimate', 'requirement'] as const).find((name) => mapping.fields[name] !== null && !copied.has(mapping.fields[name].id)) ?? null
}

/**
 * Keeps the mapping of a project, and with `saveAs` also as a set. What the body does not name keeps Nexgile's proposal. With
 * `savedAt` only when nobody kept another one since the page was read.
 */
export async function saveMapping(tx: OrgTx, deps: MappingDeps, caller: ConnectionCaller, trackerId: string, body: TrackerMappingBody, by: Pick<MappingViewer, 'admin'>): Promise<void> {
  const tracker = await lockTracker(tx, trackerId)
  if (!tracker) throw new ApiError('not_found')
  if (body.savedAt !== undefined && ((await keptMapping(tx, trackerId))?.savedAt.getTime() ?? null) !== (body.savedAt === null ? null : Date.parse(body.savedAt)))
    throw new ApiError('version_conflict', 'Somebody else saved this meanwhile; nothing was changed.')
  const strange = strangeField(body.mapping, tracker)
  if (strange) throw new ApiError('validation_failed', undefined, { details: [{ path: `mapping.fields.${strange}`, message: 'is not an own field that is copied' }] })
  const now = new Date(deps.now())
  const mapping = JSON.stringify(body.mapping)
  await tx.named('trackers.keep_mapping')`
    insert into tracker_mappings (id, org_id, tracker_id, mapping, saved_by, saved_at) values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${trackerId}, ${mapping}::text::jsonb, ${caller.userId}, ${now})
    on conflict (org_id, tracker_id) where tracker_id is not null do update set mapping = excluded.mapping, saved_by = excluded.saved_by, saved_at = excluded.saved_at`
  const { found } = await foundOf(tx, tracker)
  const proposed = keptOf(resolveMapping(found, null))
  const differs = (kept: TrackerMapping, of: 'types' | 'statuses') => kept[of].filter((k) => proposed[of].find((p) => p.id === k.id)?.to !== k.to).length
  await record(tx, deps, caller, 'specs.tracker.mapped', { type: 'tracker_project', id: trackerId }, {
    project_id: tracker.projectId,
    types: body.mapping.types.length,
    statuses: body.mapping.statuses.length,
    changed: differs(body.mapping, 'types') + differs(body.mapping, 'statuses'),
    by_age: body.mapping.notChangedSince !== null,
    group_by: body.mapping.groupBy,
  })
  // JSY-2.1 and JSY-2.2: what a status means now counts for the pairs of work items and tickets, whoever sets it
  await lookAgain(tx, trackerId, 'all', (await syncOf(tx, trackerId)).owners.status === 'nexgile' ? ['status'] : [])
  await applySoon(tx, trackerId)
  await sendSoon(tx, trackerId)
  if (body.saveAs !== undefined) await saveSet(tx, deps, caller, body.saveAs, mapping, now, by)
}

async function saveSet(tx: OrgTx, deps: MappingDeps, caller: ConnectionCaller, name: string, mapping: string, now: Date, by: Pick<MappingViewer, 'admin'>): Promise<void> {
  // one at a time in an organisation, so that the limit holds and two of one name are not made at once
  await tx.named('trackers.mapping_sets_lock')`select pg_advisory_xact_lock(hashtextextended(${`tracker_mapping_sets:${tx.orgId}`}, 0))`
  const [same] = await tx.named('trackers.mapping_set_named')<{ id: string; savedBy: string | null }>`
    select id, saved_by as "savedBy" from tracker_mappings where org_id = ${tx.orgId} and lower(name) = lower(${name})`
  if (same && !mayChange(same, { userId: caller.userId, admin: by.admin })) throw new ApiError('conflict', 'Another person made a set with this name.', { details: { reason: 'name_taken' } })
  if (!same) {
    const [{ n }] = (await tx.named('trackers.mapping_sets_count')<{ n: number }>`select count(*)::int as n from tracker_mappings where org_id = ${tx.orgId} and name is not null`) as [{ n: number }]
    if (n >= TRACKER_LIMITS.mappingSets) {
      deps.onLimit('tracker_mapping_sets_per_org')
      throw new ApiError('limit_reached', `The limit tracker_mapping_sets_per_org (${TRACKER_LIMITS.mappingSets}) is reached.`, { details: { limit: 'tracker_mapping_sets_per_org', max: TRACKER_LIMITS.mappingSets } })
    }
  }
  const id = same?.id ?? Bun.randomUUIDv7()
  if (same) await tx.named('trackers.mapping_set_replace')`update tracker_mappings set name = ${name}, mapping = ${mapping}::text::jsonb, saved_at = ${now} where org_id = ${tx.orgId} and id = ${id}`
  else await tx.named('trackers.mapping_set_add')`insert into tracker_mappings (id, org_id, name, mapping, saved_by, saved_at) values (${id}, ${tx.orgId}, ${name}, ${mapping}::text::jsonb, ${caller.userId}, ${now})`
  await record(tx, deps, caller, 'specs.tracker.mapping_set_saved', { type: 'tracker_mapping_set', id }, { again: same !== undefined })
}

/** 404 for a set of somebody else too, unless the person is an Owner or Admin of the organisation. */
export async function removeMappingSet(tx: OrgTx, deps: MappingDeps, caller: ConnectionCaller, setId: string, by: Pick<MappingViewer, 'admin'>): Promise<void> {
  const rows = isUuid(setId)
    ? await tx.named('trackers.mapping_set_remove')`
        delete from tracker_mappings where org_id = ${tx.orgId} and id = ${setId} and name is not null and (${by.admin} or saved_by = ${caller.userId}) returning id`
    : []
  if (rows.length === 0) throw new ApiError('not_found')
  await record(tx, deps, caller, 'specs.tracker.mapping_set_removed', { type: 'tracker_mapping_set', id: setId }, {})
}
