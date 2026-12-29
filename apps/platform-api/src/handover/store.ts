/** `handover_things`: what somebody left, what nobody has for now, who was asked, and who looks after a spec. */
import type { OrgTx } from '@nexgile/db'
import type { HandoverKind } from '@nexgile/platform-client'
import { hasAccount } from '../modules/identity/has-account.ts'
import { uuidArray } from '../specs/work-items/rules.ts'
import { textArray, type Fragment, type LeftRow, type Thing } from './kind.ts'

export type EntryState = 'left' | 'nobody' | 'asked' | 'kept'

export interface Entry extends LeftRow {
  id: string
  projectId: string | null
  kind: HandoverKind
  state: EntryState
  fromName: string | null
  askedId: string | null
  changedBy: string | null
}

const COLUMNS = (tx: OrgTx): Fragment => tx.fragment`h.id::text as id, h.project_id::text as "projectId", h.kind, h.object_id as "objectId", h.state, h.from_user_id::text as "fromId",
  h.from_name as "fromName", h.asked_user_id::text as "askedId", h.changed_by::text as "changedBy", h.detail, h.created_at as "createdAt"`

/**
 * What nobody looks after: left, put aside for whoever takes it, or waiting for the yes of the person who was asked,
 * while the one who had it is no member any more.
 */
const waiting = (tx: OrgTx): Fragment => tx.fragment`(h.state in ('left', 'nobody') or (h.state = 'asked' and not exists (
  select 1 from memberships m where m.org_id = h.org_id and m.user_id = h.from_user_id and ${hasAccount(tx, tx.fragment`m.user_id`)})))`

/** The rows of what nobody looks after, oldest first. `from` absent: of everybody; null: of the accounts that are gone. */
export async function waitingEntries(tx: OrgTx, q: { from?: string | null; projectId: string | null; kinds?: readonly HandoverKind[]; limit: number; forUpdate?: boolean }): Promise<Entry[]> {
  return tx.named('handover.entries')<Entry>`
    select ${COLUMNS(tx)} from handover_things h
    where h.org_id = ${tx.orgId} and ${waiting(tx)}
      ${q.from === undefined ? tx.fragment`` : q.from === null ? tx.fragment`and h.from_user_id is null` : tx.fragment`and h.from_user_id = ${q.from}::uuid`}
      ${q.projectId ? tx.fragment`and h.project_id = ${q.projectId}` : tx.fragment``}
      ${q.kinds ? tx.fragment`and h.kind = any(${textArray(q.kinds)}::text[])` : tx.fragment``}
    order by h.created_at, h.id limit ${q.limit} ${q.forUpdate ? tx.fragment`for update` : tx.fragment``}`
}

/** An account comes back within its days: what it left as it was deleted is theirs again, since nothing was taken from them. */
export async function dropLeftBy(tx: OrgTx, userId: string, since: Date): Promise<number> {
  const rows = await tx.named('handover.entries_back')<{ id: string }>`
    delete from handover_things where org_id = ${tx.orgId} and state = 'left' and from_user_id = ${userId}::uuid and created_at >= ${since} returning id`
  return rows.length
}

/** What a person was asked to look after and did not answer. */
export async function askedEntries(tx: OrgTx, askedId: string, id?: string): Promise<Entry[]> {
  return tx.named('handover.asked')<Entry>`
    select ${COLUMNS(tx)} from handover_things h
    where h.org_id = ${tx.orgId} and h.state = 'asked' and h.asked_user_id = ${askedId}::uuid ${id ? tx.fragment`and h.id = ${id}` : tx.fragment``}
    order by h.updated_at desc, h.id limit 200 ${id ? tx.fragment`for update` : tx.fragment``}`
}

export interface NewEntry {
  kind: HandoverKind
  things: readonly Thing[]
  state: EntryState
  from: string | null
  fromName: string | null
  asked?: string | null
  owner?: string | null
  changedBy: string | null
  at: Date
}

/** One row a thing, whatever was said of it before. */
export async function putEntries(tx: OrgTx, e: NewEntry): Promise<void> {
  if (e.things.length === 0) return
  await tx.named('handover.entries_put')`
    insert into handover_things as h (id, org_id, project_id, kind, object_id, state, from_user_id, from_name, asked_user_id, owner_user_id, changed_by, detail, created_at, updated_at)
    select n.id, ${tx.orgId}, nullif(n.project_id, '')::uuid, ${e.kind}, n.object_id, ${e.state}, ${e.from}::uuid, ${e.fromName}, ${e.asked ?? null}::uuid, ${e.owner ?? null}::uuid, ${e.changedBy}::uuid,
      nullif(n.detail, '')::jsonb, ${e.at}, ${e.at}
    from unnest(${uuidArray(e.things.map(() => Bun.randomUUIDv7()))}::uuid[], ${textArray(e.things.map((t) => t.projectId ?? ''))}::text[], ${textArray(e.things.map((t) => t.id))}::text[],
      ${textArray(e.things.map((t) => (t.detail ? JSON.stringify(t.detail) : '')))}::text[]) as n (id, project_id, object_id, detail)
    on conflict (org_id, kind, object_id) do update set state = excluded.state, from_user_id = excluded.from_user_id, from_name = excluded.from_name, asked_user_id = excluded.asked_user_id,
      owner_user_id = excluded.owner_user_id, changed_by = excluded.changed_by, detail = coalesce(excluded.detail, h.detail), created_at = excluded.created_at, updated_at = excluded.updated_at`
}

/** `keepArchived`: not those of an archived project, whose things are open again when it is taken out of the archive. */
export async function dropEntries(tx: OrgTx, kind: HandoverKind, ids: readonly string[], o: { keepArchived?: true } = {}): Promise<void> {
  if (ids.length === 0) return
  await tx.named('handover.entries_drop')`
    delete from handover_things h where h.org_id = ${tx.orgId} and h.kind = ${kind} and h.object_id = any(${textArray(ids)}::text[])
      ${o.keepArchived ? tx.fragment`and not exists (select 1 from spec_projects p where p.org_id = h.org_id and p.id = h.project_id and p.archived_at is not null)` : tx.fragment``}`
}

/** Somebody who was asked says no, or is no member any more: it goes back to who had it, or to nobody. */
export async function withdrawAsked(tx: OrgTx, askedId: string, at: Date, id?: string): Promise<void> {
  await tx.named('handover.asked_withdraw')`
    update handover_things h set asked_user_id = null, updated_at = ${at},
      state = case when m.user_id is null then 'left' else 'kept' end, owner_user_id = m.user_id
    from handover_things o left join memberships m on m.org_id = o.org_id and m.user_id = o.from_user_id
    where o.id = h.id and h.org_id = ${tx.orgId} and h.state = 'asked' and h.asked_user_id = ${askedId}::uuid ${id ? tx.fragment`and h.id = ${id}` : tx.fragment``}`
}
