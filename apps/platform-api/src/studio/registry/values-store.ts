/** The notes of one's own about agents, in the database (BLD-3; migration 0710_studio_registry_values.sql says what the rows mean). Rules are in fields.ts and values.ts. */
import { forNobody, type OrgTx } from '@nexgile/db'
import { STUDIO_VALUES_LIMITS as V, type StudioFieldChanger, type StudioFieldKind } from '@nexgile/platform-client'
import { textList } from '../lists.ts'

// ── fields ───────────────────────────────────────────────────────────────────

export interface FieldRow {
  id: string
  name: string
  nameKey: string
  kind: StudioFieldKind
  choices: string[]
  several: boolean
  isRequired: boolean
  changedBy: StudioFieldChanger
  revision: number
}

/** The fields of the organisation, the one that was fixed first at the beginning. */
export const listFields = (tx: OrgTx): Promise<FieldRow[]> =>
  tx.named('studio.registry.fields')<FieldRow>`
    select id, name, name_key as "nameKey", kind, to_jsonb(choices) as choices, several, is_required as "isRequired", changed_by_whom as "changedBy", revision
    from studio_registry_fields where org_id = ${tx.orgId} order by created_at, id`

export async function insertField(tx: OrgTx, f: Omit<FieldRow, 'revision'>, by: string, at: Date): Promise<void> {
  await tx.named('studio.registry.field_insert')`
    insert into studio_registry_fields (id, org_id, name, name_key, kind, choices, several, is_required, changed_by_whom, created_by, created_at, changed_by, changed_at)
    values (${f.id}, ${tx.orgId}, ${f.name}, ${f.nameKey}, ${f.kind}, ${textList(tx, f.choices)}, ${f.several}, ${f.isRequired}, ${f.changedBy}, ${by}, ${at}, ${by}, ${at})`
}

export async function updateField(tx: OrgTx, f: FieldRow, by: string, at: Date): Promise<void> {
  await tx.named('studio.registry.field_update')`
    update studio_registry_fields set name = ${f.name}, name_key = ${f.nameKey}, kind = ${f.kind}, choices = ${textList(tx, f.choices)}, several = ${f.several}, is_required = ${f.isRequired},
      changed_by_whom = ${f.changedBy}, revision = ${f.revision}, changed_by = ${by}, changed_at = ${at}
    where org_id = ${tx.orgId} and id = ${f.id}`
}

export async function deleteField(tx: OrgTx, id: string): Promise<void> {
  await tx.named('studio.registry.field_delete')`delete from studio_registry_fields where org_id = ${tx.orgId} and id = ${id}`
}

/** Whether some agent has a note with this name, also in a project that is shut to whoever names a field. */
export async function hasNotes(tx: OrgTx, nameKey: string): Promise<boolean> {
  return (await forNobody(tx, () => tx.named('studio.registry.values_named')`select 1 from studio_registry_values where org_id = ${tx.orgId} and name_key = ${nameKey} limit 1`)).length > 0
}

/** The notes of a field get its new name, in every project. */
export async function renameNotes(tx: OrgTx, before: string, { name, nameKey }: Pick<FieldRow, 'name' | 'nameKey'>): Promise<void> {
  await forNobody(tx, () => tx.named('studio.registry.values_rename')`update studio_registry_values set name = ${name}, name_key = ${nameKey} where org_id = ${tx.orgId} and name_key = ${before}`)
}

// ── values ───────────────────────────────────────────────────────────────────

export interface ValueRow {
  id: string
  projectId: string | null
  agent: string | null
  outsideId: string | null
  name: string
  nameKey: string
  vals: string[]
  personId: string | null
  personName: string | null
  revision: number
  changedBy: string | null
  changedByName: string | null
  changedAt: Date
}
/** `<project> <agent>`, or the id of an agent of another platform. */
export const refKey = (of: { projectId: string; agent: string } | { outsideId: string }): string => ('outsideId' in of ? of.outsideId : `${of.projectId} ${of.agent}`)
export const refOfRow = (row: Pick<ValueRow, 'projectId' | 'agent' | 'outsideId'>): string => row.outsideId ?? `${row.projectId} ${row.agent}`

const columns = (tx: OrgTx) => tx.fragment`
  v.id, v.project_id as "projectId", v.agent, v.outside_id as "outsideId", v.name, v.name_key as "nameKey", to_jsonb(v.vals) as vals, v.person_id as "personId", p.display_name as "personName", v.revision,
  v.changed_by as "changedBy", c.display_name as "changedByName", v.changed_at as "changedAt"
  from studio_registry_values v left join users p on p.id = v.person_id left join users c on c.id = v.changed_by`

/** Every note of every agent that the reader may see, also those that somebody took away. */
export const listValues = (tx: OrgTx): Promise<ValueRow[]> => tx.named('studio.registry.values')<ValueRow>`select ${columns(tx)} where v.org_id = ${tx.orgId}`

/** The notes of these agents. */
export function valuesOf(tx: OrgTx, refs: ReadonlyArray<{ projectId: string; agent: string } | { outsideId: string }>): Promise<ValueRow[]> {
  const wanted = refs.map((ref) => ('outsideId' in ref ? { projectId: null, agent: null, outsideId: ref.outsideId } : { projectId: ref.projectId, agent: ref.agent, outsideId: null }))
  return tx.named('studio.registry.values_of')<ValueRow>`
    select ${columns(tx)} join jsonb_to_recordset((${{ wanted }}::jsonb)->'wanted') as w("projectId" uuid, agent text, "outsideId" uuid)
      on (v.project_id = w."projectId" and v.agent = w.agent) or v.outside_id = w."outsideId"
    where v.org_id = ${tx.orgId}`
}

export interface NewValue {
  /** That of the row that is there, or a new one. */
  id: string
  projectId: string | null
  agent: string | null
  outsideId: string | null
  name: string
  nameKey: string
  vals: readonly string[]
  personId: string | null
  revision: number
}

/** Writes these notes, each with a line in its history, of which the last ones stay. */
export async function writeValues(tx: OrgTx, rows: readonly NewValue[], by: string, at: Date, byFile: boolean): Promise<void> {
  if (rows.length === 0) return
  await tx.named('studio.registry.values_write')`
    insert into studio_registry_values (org_id, id, project_id, agent, outside_id, name, name_key, vals, person_id, revision, changed_by, changed_at)
    select ${tx.orgId}, w.id, w."projectId", w.agent, w."outsideId", w.name, w."nameKey", array(select jsonb_array_elements_text(w.vals)), w."personId", w.revision, ${by}, ${at}
    from jsonb_to_recordset((${{ rows }}::jsonb)->'rows') as w(id uuid, "projectId" uuid, agent text, "outsideId" uuid, name text, "nameKey" text, vals jsonb, "personId" uuid, revision int)
    on conflict (org_id, id) do update set name = excluded.name, vals = excluded.vals, person_id = excluded.person_id, revision = excluded.revision, changed_by = excluded.changed_by, changed_at = excluded.changed_at`
  await tx.named('studio.registry.values_remember')`
    insert into studio_registry_value_history (org_id, value_id, revision, project_id, name, vals, person_id, by_file, changed_by, changed_at)
    select ${tx.orgId}, w.id, w.revision, w."projectId", w.name, array(select jsonb_array_elements_text(w.vals)), w."personId", ${byFile}, ${by}, ${at}
    from jsonb_to_recordset((${{ rows }}::jsonb)->'rows') as w(id uuid, "projectId" uuid, name text, vals jsonb, "personId" uuid, revision int)`
  const long = rows.filter(({ revision }) => revision > V.history).map(({ id, revision }) => ({ id, least: revision - V.history }))
  if (long.length > 0) {
    await tx.named('studio.registry.values_forget')`
      delete from studio_registry_value_history h using jsonb_to_recordset((${{ long }}::jsonb)->'long') as w(id uuid, least int) where h.org_id = ${tx.orgId} and h.value_id = w.id and h.revision <= w.least`
  }
}

export interface PastRow {
  nameKey: string
  name: string
  vals: string[]
  personId: string | null
  personName: string | null
  byFile: boolean
  changedBy: string | null
  changedByName: string | null
  changedAt: Date
}
/** The last changes of the notes of one agent, the newest first. */
export function historyOf(tx: OrgTx, of: { projectId: string; agent: string } | { outsideId: string }, limit: number): Promise<PastRow[]> {
  const [projectId, agent, outsideId] = 'outsideId' in of ? [null, null, of.outsideId] : [of.projectId, of.agent, null]
  return tx.named('studio.registry.values_history')<PastRow>`
    select v.name_key as "nameKey", h.name, to_jsonb(h.vals) as vals, h.person_id as "personId", p.display_name as "personName", h.by_file as "byFile", h.changed_by as "changedBy", c.display_name as "changedByName", h.changed_at as "changedAt"
    from studio_registry_values v join studio_registry_value_history h on h.org_id = v.org_id and h.value_id = v.id left join users p on p.id = h.person_id left join users c on c.id = h.changed_by
    where v.org_id = ${tx.orgId} and ((v.project_id = ${projectId}::uuid and v.agent = ${agent}::text) or v.outside_id = ${outsideId}::uuid)
    order by h.changed_at desc, h.value_id desc, h.revision desc limit ${limit}`
}

export interface MemberRow {
  id: string
  name: string
  email: string
}
/** The members of the organisation, for the fields that name a person. */
export const listMembers = (tx: OrgTx): Promise<MemberRow[]> =>
  tx.named('studio.registry.members')<MemberRow>`
    select u.id::text as id, coalesce(nullif(trim(u.display_name), ''), u.primary_email::text) as name, u.primary_email::text as email from memberships m join users u on u.id = m.user_id where m.org_id = ${tx.orgId} and (m.ends_at is null or m.ends_at > now()) order by 2, u.id`
