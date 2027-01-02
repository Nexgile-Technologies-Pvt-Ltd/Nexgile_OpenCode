/**
 * SRC-15: the labels of an organisation, their rules, and the label a person gives a file.
 *
 * - **Rules are the organisation's Owners' and Admins' to decide** (`knowledge.connect`, asked by the routes), with the rule for
 *   labels nobody decided on, which labels of Confluence count, and the order of all labels.
 * - **A label on a file** is given by whoever manages it (`knowledge.manage`). To replace it by a less strict one, or to take
 *   it away, needs an Owner or Admin: nobody hands a file to a model by the same right that let them close it.
 * - **A stricter rule** holds at once: the policies in the database ask for it with each query. "Do not copy" also takes away what
 *   is here (contents.ts), so the person is told of how many files first (`takes_contents`).
 * - **A less strict rule** brings back what was not copied: the sources that left something out list everything again, soon.
 *
 * Audit rows have ids, rules and counts, never the name of a label or a file.
 */
import type { OrgTx } from '@nexgile/db'
import {
  KNOWLEDGE_LABEL_NEXGILE_MODEL,
  KNOWLEDGE_LABEL_OTHER,
  KNOWLEDGE_LABELS_ADDED_MAX,
  KNOWLEDGE_LABELS_MAX,
  stricterLabelRule,
  type KnowledgeFile,
  type KnowledgeFileLabelBody,
  type KnowledgeLabel,
  type KnowledgeLabelCreateBody,
  type KnowledgeLabelDefaultRule,
  type KnowledgeLabelList,
  type KnowledgeLabelRule,
  type KnowledgeLabelSettingsBody,
  type KnowledgeLabelUpdateBody,
} from '@nexgile/platform-client'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import { HOSTED_CONNECTION_NAME } from '../../modules/ai-settings/hosted-model.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import { tellKnowledgeChanged } from '../../specs/activity.ts'
import { changeAuditActor, fileJson, lockKnowledge, requireFile, type KnowledgeActor, type KnowledgeContext } from '../files.ts'
import { enqueueLabelContents } from '../queue.ts'
import { syncSoon } from '../sync.ts'
import { countContents } from './contents.ts'
import { mustNotBeHere } from './found.ts'
import { asksByName } from './names.ts'
import { isKept, statusOf } from '../tree/deletions.ts'
import { refuseOverwriting } from '../../http/meanwhile.ts'
import { LABEL_REASON, RULE_OF } from './read.ts'
import { nameOrder } from '../../text-search/name-order.ts'

interface LabelRow {
  id: string
  name: string
  origin: KnowledgeLabel['origin']
  rule: KnowledgeLabelRule | null
  connections: string[]
  asks: boolean
  added: boolean
  decidedByName: string | null
  decidedAt: Date | null
}

/** The organisation's order; one that nobody gave a place stands before the others, as the strictest. */
const ORDER = (tx: OrgTx) => tx.fragment`l.position nulls first, lower(l.name), l.id`

/** `connections`: only those that still are, so that a label can be left with none, which keeps its files from every model. */
async function labelRows(tx: OrgTx, labelId: string | null, lock = false): Promise<LabelRow[]> {
  return tx.named('knowledge.labels.list')<LabelRow>`
    select l.id, l.name, l.origin, l.rule, l.asks, l.added, l.decided_at as "decidedAt", (select u.display_name from users u where u.id = l.decided_by) as "decidedByName",
      array(select n from unnest(l.connections) n where n = ${KNOWLEDGE_LABEL_NEXGILE_MODEL} or exists (select 1 from org_ai_connections c where c.org_id = l.org_id and c.id::text = n)) as connections
    from knowledge_labels l where l.org_id = ${tx.orgId} and (${labelId}::uuid is null or l.id = ${labelId}::uuid)
    order by ${ORDER(tx)} limit ${KNOWLEDGE_LABELS_MAX} ${lock ? tx.fragment`for update of l` : tx.fragment``}`
}

const labelJson = (r: LabelRow, files: number | null): KnowledgeLabel => ({
  id: r.id,
  name: r.name,
  origin: r.origin,
  rule: r.rule,
  connections: files === null ? [] : r.connections,
  asks: r.asks,
  decided: r.decidedAt ? { personName: r.decidedByName?.slice(0, 200) ?? null, at: r.decidedAt.toISOString() } : null,
  files,
  added: r.added,
})

/** How many files have each label themselves; what is attached to one counts with it and is not in the number. */
async function filesOf(tx: OrgTx): Promise<Map<string, number>> {
  return tx.readFilesAs('platform', async () => {
    const rows = await tx.named('knowledge.labels.files')<{ id: string; n: number }>`
      select u.id, count(distinct f.id)::int as n from knowledge_files f, lateral unnest(f.source_label_ids || f.inner_label_ids || f.label_id) u(id)
      where f.org_id = ${tx.orgId} and f.status <> 'deleted' and (f.label_id is not null or f.source_label_ids <> '{}' or f.inner_label_ids <> '{}') and u.id is not null group by u.id`
    return new Map(rows.map((r) => [r.id, Number(r.n)]))
  })
}

/** A label that only the bytes of files name is a GUID to us; what their source calls the label of the same files says which one it is. */
async function seenAs(tx: OrgTx): Promise<Map<string, string>> {
  return tx.readFilesAs('platform', async () => {
    const rows = await tx.named('knowledge.labels.seen_as')<{ id: string; name: string }>`
      select g.id, mode() within group (order by n.name) as name
      from knowledge_labels g join knowledge_files f on f.org_id = g.org_id and f.status <> 'deleted' and f.inner_label_ids <> '{}' and g.id = any(f.inner_label_ids)
        join knowledge_labels n on n.org_id = g.org_id and n.id = any(f.source_label_ids) and n.origin = 'microsoft' and n.id <> g.id
      where g.org_id = ${tx.orgId} and g.external_id is not null and lower(g.name) = lower(g.external_id) group by g.id`
    return new Map(rows.map((r) => [r.id, r.name]))
  })
}

interface Settings {
  defaultRule: KnowledgeLabelDefaultRule
  everyConfluenceLabel: boolean
}
async function settingsOf(tx: OrgTx): Promise<Settings> {
  const [row] = await tx.named('knowledge.labels.settings')<Settings>`
    select default_rule as "defaultRule", every_confluence_label as "everyConfluenceLabel" from knowledge_label_settings where org_id = ${tx.orgId}`
  return row ?? { defaultRule: 'search_only', everyConfluenceLabel: false }
}

/** `decides`: an Owner or Admin of the organisation; everybody else sees the labels and their rules. `hosted`: Nexgile offers its own model. */
export async function listLabels(tx: OrgTx, who: { decides: boolean; hosted: boolean }): Promise<KnowledgeLabelList> {
  const [rows, settings] = [await labelRows(tx, null), await settingsOf(tx)]
  const files = who.decides ? await filesOf(tx) : null
  const names = who.decides ? await seenAs(tx) : new Map<string, string>()
  const connections = who.decides
    ? await tx.named('knowledge.labels.connections')<{ id: string; name: string }>`select id, left(name, 200) as name from org_ai_connections where org_id = ${tx.orgId} order by ${nameOrder(tx, tx.fragment`name`)}, id`
    : []
  return {
    labels: rows.map((r) => ({ ...labelJson(r, files && (files.get(r.id) ?? 0)), ...(names.has(r.id) ? { seenAs: names.get(r.id)! } : {}) })),
    ...settings,
    connections: [...(who.decides && who.hosted ? [{ id: KNOWLEDGE_LABEL_NEXGILE_MODEL, name: HOSTED_CONNECTION_NAME }] : []), ...connections],
    mayDecide: who.decides,
  }
}

const invalid = (path: string, message: string) => new ApiError('validation_failed', message, { details: { issues: [{ path, message }] } })
const conflict = (reason: string, message: string, more: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...more } })

async function requireLabel(tx: OrgTx, labelId: string): Promise<LabelRow> {
  const [row] = await labelRows(tx, labelId, true)
  if (!row) throw new ApiError('not_found')
  return row
}

async function requireConnections(tx: OrgTx, connections: readonly string[]): Promise<string[]> {
  const ids = [...new Set(connections)]
  const rows = await tx.named('knowledge.labels.connections_known')<{ id: string }>`
    select id::text as id from org_ai_connections where org_id = ${tx.orgId} and id::text = any(${textArray(ids)}::text[])`
  const known = new Set([KNOWLEDGE_LABEL_NEXGILE_MODEL, ...rows.map((r) => r.id)])
  if (ids.some((id) => !known.has(id))) throw invalid('body.connections', 'The organisation has no such AI connection.')
  return ids
}

async function requireFreeName(tx: OrgTx, origin: KnowledgeLabel['origin'], name: string, except: string | null): Promise<void> {
  if (name === KNOWLEDGE_LABEL_OTHER) throw invalid('body.name', 'A label needs a name.')
  const taken = await tx.named('knowledge.labels.name_taken')`
    select 1 from knowledge_labels where org_id = ${tx.orgId} and origin = ${origin} and lower(name) = lower(${name}) and external_id is null and id is distinct from ${except}::uuid`
  if (taken.length > 0) throw new ApiError('name_taken', 'There is a label with this name.')
}

function record<A extends `specs.knowledge.label_${'added' | 'asks_set' | 'changed' | 'deleted' | 'settings_set'}`>(tx: OrgTx, ctx: Pick<KnowledgeContext, 'audit'>, actor: KnowledgeActor, action: A, target: { type: string; id: string }, details: AuditDetailsOf<A>) {
  return ctx.audit.record(
    { action, orgId: tx.orgId, actor: changeAuditActor(actor), target, outcome: 'success', details, requestId: actor.meta?.requestId ?? null, ip: actor.meta?.ip ?? null, userAgent: actor.meta?.userAgent ?? null },
    tx,
  )
}

/**
 * The files whose text and bytes go because nothing of the files with these labels is kept from now on. 409 until the person
 * was told their number.
 */
async function takes(tx: OrgTx, labelIds: readonly string[], told: number | undefined): Promise<number> {
  const files = await countContents(tx, labelIds)
  if (files > 0 && told !== files) throw conflict('takes_contents', 'The text and the stored files of files with this label are removed for good.', { files })
  await enqueueLabelContents(tx)
  return files
}

/** The sources that left files out for a label, or had their contents taken, list everything again, soon. */
async function bringBack(tx: OrgTx, now: Date): Promise<void> {
  const rows = await tx.named('knowledge.labels.bring_back')<{ id: string }>`
    select s.id from knowledge_sources s
    where s.org_id = ${tx.orgId} and s.connection_id is not null
      and (exists (select 1 from knowledge_sync_items i where i.org_id = s.org_id and i.source_id = s.id and i.error_code = 'label_no_copy')
        or exists (select 1 from knowledge_files f where f.org_id = s.org_id and f.source_id = s.id and f.status = 'refused' and f.refused_reason = ${LABEL_REASON}))
    order by s.id`
  for (const { id } of rows) await syncSoon(tx, id, now, { all: true })
}

/** What counts as a label of a Confluence page changed: its sources look at their pages again, soon. */
async function confluenceSoon(tx: OrgTx, now: Date): Promise<void> {
  const rows = await tx.named('knowledge.labels.confluence_sources')<{ id: string }>`
    select id from knowledge_sources where org_id = ${tx.orgId} and kind in ('confluence_cloud', 'confluence_datacenter') and state = 'active' order by id`
  for (const { id } of rows) await syncSoon(tx, id, now)
}

export async function createLabel(tx: OrgTx, ctx: Pick<KnowledgeContext, 'audit' | 'onLimit'>, actor: KnowledgeActor, body: KnowledgeLabelCreateBody, now: Date): Promise<KnowledgeLabel> {
  await lockKnowledge(tx)
  await requireFreeName(tx, body.origin, body.name, null)
  const [{ n }] = (await tx.named('knowledge.labels.added_count')<{ n: number }>`select count(*)::int as n from knowledge_labels where org_id = ${tx.orgId} and added`) as [{ n: number }]
  if (n >= KNOWLEDGE_LABELS_ADDED_MAX) {
    ctx.onLimit?.('knowledge_labels')
    throw new ApiError('limit_reached', `The limit knowledge_labels (${KNOWLEDGE_LABELS_ADDED_MAX}) is reached.`, { details: { limit: 'knowledge_labels', max: KNOWLEDGE_LABELS_ADDED_MAX } })
  }
  const connections = await requireConnections(tx, body.connections ?? [])
  const id = Bun.randomUUIDv7()
  await tx.named('knowledge.labels.create')`
    insert into knowledge_labels (id, org_id, name, origin, rule, connections, asks, added, created_by, decided_by, decided_at)
    values (${id}, ${tx.orgId}, ${body.name}, ${body.origin}, ${body.rule}, ${textArray(connections)}::text[], ${body.asks ?? asksByName(body.name)}, true, ${actor.userId}, ${actor.userId}, ${now})`
  if (body.origin === 'confluence') await confluenceSoon(tx, now)
  await record(tx, ctx, actor, 'specs.knowledge.label_added', { type: 'knowledge_label', id }, { origin: body.origin, rule: body.rule, connections: connections.length })
  return labelJson(await requireLabel(tx, id), 0)
}

export async function updateLabel(tx: OrgTx, ctx: Pick<KnowledgeContext, 'audit'>, actor: KnowledgeActor, labelId: string, body: KnowledgeLabelUpdateBody, now: Date): Promise<KnowledgeLabel> {
  await lockKnowledge(tx)
  const before = await requireLabel(tx, labelId)
  if (before.origin === 'own' ? body.rule === null : body.name !== undefined) {
    throw before.origin === 'own' ? invalid('body.rule', 'A label of the organisation has a rule.') : invalid('body.name', 'The source names this label.')
  }
  const { defaultRule } = await settingsOf(tx)
  refuseOverwriting<{ name: string | undefined; rule: KnowledgeLabelRule | null | undefined; connections: readonly string[] | undefined }>(before, { name: body.name, rule: body.rule, connections: body.rule === undefined ? undefined : (body.connections ?? []) }, body.was)
  if (body.name !== undefined && body.name !== before.name) {
    await requireFreeName(tx, 'own', body.name, labelId)
    await tx.named('knowledge.labels.rename')`update knowledge_labels set name = ${body.name} where org_id = ${tx.orgId} and id = ${labelId}`
  }
  if (body.position !== undefined) await moveLabel(tx, labelId, body.position)
  if (body.asks !== undefined && body.asks !== before.asks) {
    await tx.named('knowledge.labels.asks')`update knowledge_labels set asks = ${body.asks} where org_id = ${tx.orgId} and id = ${labelId}`
    await record(tx, ctx, actor, 'specs.knowledge.label_asks_set', { type: 'knowledge_label', id: labelId }, { origin: before.origin, asks: body.asks })
  }
  if (body.rule !== undefined) {
    const connections = await requireConnections(tx, body.connections ?? [])
    const isSame = body.rule === before.rule && connections.length === before.connections.length && connections.every((id) => before.connections.includes(id))
    if (!isSame) {
      await tx.named('knowledge.labels.decide')`
        update knowledge_labels set rule = ${body.rule}::text, connections = ${textArray(connections)}::text[], decided_by = ${body.rule === null ? null : actor.userId}::uuid, decided_at = ${body.rule === null ? null : now}::timestamptz
        where org_id = ${tx.orgId} and id = ${labelId}`
      const [was, is] = [before.rule ?? defaultRule, body.rule ?? defaultRule]
      const files = is === 'no_copy' && was !== 'no_copy' ? await takes(tx, [labelId], body.takesContentsOf) : 0
      if (was === 'no_copy' && is !== 'no_copy') await bringBack(tx, now)
      await record(tx, ctx, actor, 'specs.knowledge.label_changed', { type: 'knowledge_label', id: labelId }, { origin: before.origin, rule: body.rule, before: before.rule, connections: connections.length, contents_removed: files })
    }
  }
  return labelJson(await requireLabel(tx, labelId), (await filesOf(tx)).get(labelId) ?? 0)
}

/** Gives every label the place it has now, with this one at `position`. */
async function moveLabel(tx: OrgTx, labelId: string, position: number): Promise<void> {
  const ids = (await labelRows(tx, null)).map((r) => r.id).filter((id) => id !== labelId)
  ids.splice(position, 0, labelId)
  await tx.named('knowledge.labels.order')`
    update knowledge_labels l set position = o.place - 1 from unnest(${textArray(ids)}::uuid[]) with ordinality as o(id, place)
    where l.org_id = ${tx.orgId} and l.id = o.id and l.position is distinct from o.place - 1`
}

/** Only one that a person added, and that no file has. */
export async function deleteLabel(tx: OrgTx, ctx: Pick<KnowledgeContext, 'audit'>, actor: KnowledgeActor, labelId: string): Promise<void> {
  await lockKnowledge(tx)
  const label = await requireLabel(tx, labelId)
  if (!label.added) throw conflict('label_of_source', 'A label that a source sent stays; give it another rule.')
  const files = (await filesOf(tx)).get(labelId) ?? 0
  if (files > 0) throw conflict('label_in_use', 'Files have this label.', { files })
  // KNW-3: also from what somebody keeps for themselves, which is not counted above: that it is there is not said
  await tx.openPrivateAreas(() => tx.readFilesAs('platform', () => tx.named('knowledge.labels.forget')`update knowledge_files set label_id = null, label_set_by = null, label_set_at = null where org_id = ${tx.orgId} and label_id = ${labelId}`))
  await tx.named('knowledge.labels.delete')`delete from knowledge_labels where org_id = ${tx.orgId} and id = ${labelId}`
  await record(tx, ctx, actor, 'specs.knowledge.label_deleted', { type: 'knowledge_label', id: labelId }, { origin: label.origin, rule: label.rule })
}

export async function setLabelSettings(tx: OrgTx, ctx: Pick<KnowledgeContext, 'audit'>, actor: KnowledgeActor, body: KnowledgeLabelSettingsBody, now: Date): Promise<void> {
  await lockKnowledge(tx)
  const before = await settingsOf(tx)
  const next: Settings = { defaultRule: body.defaultRule ?? before.defaultRule, everyConfluenceLabel: body.everyConfluenceLabel ?? before.everyConfluenceLabel }
  if (next.defaultRule === before.defaultRule && next.everyConfluenceLabel === before.everyConfluenceLabel) return
  await tx.named('knowledge.labels.set_settings')`
    insert into knowledge_label_settings (org_id, default_rule, every_confluence_label, updated_by, updated_at) values (${tx.orgId}, ${next.defaultRule}, ${next.everyConfluenceLabel}, ${actor.userId}, ${now})
    on conflict (org_id) do update set default_rule = excluded.default_rule, every_confluence_label = excluded.every_confluence_label, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
  let files = 0
  if (next.defaultRule === 'no_copy' && before.defaultRule !== 'no_copy') files = await takes(tx, (await labelRows(tx, null)).filter((l) => l.rule === null).map((l) => l.id), body.takesContentsOf)
  if (before.defaultRule === 'no_copy' && next.defaultRule !== 'no_copy') await bringBack(tx, now)
  if (next.everyConfluenceLabel !== before.everyConfluenceLabel) await confluenceSoon(tx, now)
  await record(tx, ctx, actor, 'specs.knowledge.label_settings_set', { type: 'organization', id: tx.orgId }, { default_rule: next.defaultRule, before: before.defaultRule, every_confluence_label: next.everyConfluenceLabel, contents_removed: files })
}

/** `decides`: they are an Owner or Admin of the organisation. */
export async function setFileLabel(tx: OrgTx, ctx: Pick<KnowledgeContext, 'audit'>, actor: KnowledgeActor, fileId: string, { labelId, takesContentsOf }: KnowledgeFileLabelBody, decides: boolean, now: Date): Promise<KnowledgeFile> {
  await lockKnowledge(tx)
  const file = await requireFile(tx, fileId, { lock: true })
  const [held] = await tx.named('knowledge.labels.held')<{ id: string | null; rule: KnowledgeLabelRule | null; sourceId: string | null }>`
    select f.label_id as id, (select ${RULE_OF(tx)} from knowledge_labels l where l.org_id = f.org_id and l.id = f.label_id) as rule, f.source_id as "sourceId" from knowledge_files f where f.org_id = ${tx.orgId} and f.id = ${fileId}`
  if (held!.id === labelId) return fileJson(file)
  const [label] = labelId === null ? [null] : await tx.named('knowledge.labels.given')<{ rule: KnowledgeLabelRule; name: string }>`select ${RULE_OF(tx)} as rule, l.name from knowledge_labels l where l.org_id = ${tx.orgId} and l.id = ${labelId}`
  if (label === undefined || label?.name === KNOWLEDGE_LABEL_OTHER) throw invalid('body.labelId', 'The organisation has no such label.')
  // two labels for some AI connections name other ones each, so neither is the stricter
  const isAsStrict = held!.rule === null || (label !== null && (stricterLabelRule(label.rule, held!.rule) || (label.rule === held!.rule && label.rule !== 'connections')))
  if (!isAsStrict && !decides) throw new ApiError('forbidden', 'Only an Owner or Admin of the organisation gives a file a less strict label.', { details: { reason: 'label_needs_admin' } })
  const wasNotHere = await mustNotBeHere(tx, fileId)
  await tx.named('knowledge.labels.set_on_file')`
    update knowledge_files set label_id = ${labelId}::uuid, label_set_by = ${labelId === null ? null : actor.userId}::uuid, label_set_at = ${labelId === null ? null : now}::timestamptz where org_id = ${tx.orgId} and id = ${fileId}`
  const isNotHere = await mustNotBeHere(tx, fileId)
  if (isNotHere && !wasNotHere) await takesOfFile(tx, fileId, takesContentsOf)
  if (wasNotHere && !isNotHere) await bringBack(tx, now)
  await ctx.audit.record(
    {
      action: 'specs.knowledge.label_set',
      orgId: tx.orgId,
      actor: changeAuditActor(actor),
      target: { type: 'knowledge_file', id: fileId },
      outcome: 'success',
      details: { project_id: file.projectId, label_id: labelId, before: held!.id, rule: label?.rule ?? null },
      requestId: actor.meta?.requestId ?? null,
      ip: actor.meta?.ip ?? null,
      userAgent: actor.meta?.userAgent ?? null,
    },
    tx,
  )
  await tellKnowledgeChanged(tx, file.projectId)
  return fileJson(await requireFile(tx, fileId))
}

/** As `takes`, for one file and what is attached to it. */
async function takesOfFile(tx: OrgTx, fileId: string, told: number | undefined): Promise<void> {
  const files = await tx.readFilesAs('platform', async () => {
    const [row] = await tx.named('knowledge.labels.count_file')<{ n: number }>`
      with recursive going as (
        select f.id, f.status, f.refused_reason, 0 as depth from knowledge_files f where f.org_id = ${tx.orgId} and f.id = ${fileId}
        union all
        select f.id, ${statusOf(tx)}, f.refused_reason, g.depth + 1 from going g join knowledge_files f on f.org_id = ${tx.orgId} and f.attached_to = g.id and ${isKept(tx)} where g.depth < 10
      )
      select count(*)::int as n from going where not (status = 'refused' and refused_reason = ${LABEL_REASON})`
    return Number(row!.n)
  })
  if (files > 0 && told !== files) throw conflict('takes_contents', 'The text and the stored copy of this file are removed for good.', { files })
  await enqueueLabelContents(tx)
}
