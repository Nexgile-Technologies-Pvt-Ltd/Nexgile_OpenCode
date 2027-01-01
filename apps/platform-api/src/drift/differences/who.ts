/**
 * DFT-5: who is asked about a difference (docs/specs/drift-checks.md, "Who is asked"), the first that fits:
 *
 * 1. who was chosen for one of its pages (**Looks after this**: looked-after.ts);
 * 2. who agreed to it last (the approvals of a spec; one that was taken back does not count);
 * 3. who wrote the passage;
 * 4. whom the drift settings of the project name.
 *
 * Only somebody who may answer fits (`decidersOf`). The requirement is asked before the design at each step. When nobody fits, the
 * project's Owners and Admins are asked. A person whom somebody chose stays, as long as they may answer.
 */
import type { OrgTx } from '@nexgile/db'
import type { DifferenceAskedTooWhy, DifferenceAskedWhy } from '@nexgile/platform-client'
import { projectAdmins } from '../../automations/store.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { runsProject } from '../../specs/authz.ts'
import { keptOf } from '../../specs/source-changes/rows.ts'
import { readDriftSettings, responsibleOf } from '../settings.ts'
import { decidersOf } from './rights.ts'
import { placesOf, readRows, type DifferenceRow } from './store.ts'

export interface Keeper {
  userId: string
  at: Date
  /** Who named them. */
  by: string | null
}

/** The person who was named for each of these pages: at most one. */
export async function keepersOf(tx: OrgTx, documentIds: readonly string[]): Promise<Map<string, Keeper[]>> {
  if (documentIds.length === 0) return new Map()
  return Map.groupBy(
    await tx.named('drift.differences.keepers')<Keeper & { documentId: string }>`
      select d.id::text as "documentId", h.owner_user_id::text as "userId", h.updated_at as at, h.changed_by::text as by
      from spec_documents d join handover_things h on ${keptOf(tx)} and h.owner_user_id is not null
      where d.org_id = ${tx.orgId} and d.id = any(${uuidArray(documentIds)}::uuid[])`,
    (r) => r.documentId,
  )
}

/**
 * Who agreed to each of these pages, the last one first. An approval counts also after the text was changed or the phase opened again: they
 * know the page. One that its person took back does not.
 */
export async function approversOf(tx: OrgTx, documentIds: readonly string[]): Promise<Map<string, Array<{ userId: string; at: Date }>>> {
  if (documentIds.length === 0) return new Map()
  return Map.groupBy(
    await tx.named('drift.differences.approvers')<{ documentId: string; userId: string; at: Date }>`
      select d.id::text as "documentId", a.user_id::text as "userId", max(a.created_at) as at
      from spec_documents d join spec_phase_approvals a on a.org_id = d.org_id and a.spec_id = d.spec_id and a.phase = d.kind
      where d.org_id = ${tx.orgId} and d.id = any(${uuidArray(documentIds)}::uuid[]) and a.user_id is not null and a.withdraw_reason is distinct from 'withdrawn'
      group by d.id, a.user_id order by max(a.created_at) desc, a.user_id`,
    (r) => r.documentId,
  )
}

/** Somebody who fits, for which reason: the page, and since when they look after it, or when they agreed to it or wrote it. */
export interface Fit {
  userId: string
  why: DifferenceAskedWhy
  documentId: string | null
  at: Date | null
}

export interface Fits {
  /** Everybody who may answer, by id. */
  deciders: Awaited<ReturnType<typeof decidersOf>>
  /** The project's Owners and Admins of them, by name. */
  admins: string[]
  /** For each difference the people who fit, in their order, each once. */
  of: Map<string, Fit[]>
}

/** The people who fit for these differences of a project. */
export async function whoFits(tx: OrgTx, projectId: string, ids: readonly string[]): Promise<Fits> {
  const deciders = await decidersOf(tx, projectId)
  const places = await placesOf(tx, ids)
  const documents = [...new Set([...places.values()].flat().flatMap((p) => p.documentId ?? []))]
  const keepers = await keepersOf(tx, documents)
  const approvers = await approversOf(tx, documents)
  const settings = await readDriftSettings(tx, projectId)
  const named = settings && responsibleOf(settings)

  const of = new Map<string, Fit[]>()
  for (const id of ids) {
    const texts = (places.get(id) ?? []).filter((p) => p.documentId !== null).sort((a, b) => Number(a.kind === 'design') - Number(b.kind === 'design'))
    const steps: Fit[] = [
      ...texts.flatMap((p) => (keepers.get(p.documentId!) ?? []).map((k): Fit => ({ userId: k.userId, why: 'looks_after', documentId: p.documentId, at: k.at }))),
      ...texts.flatMap((p) => (approvers.get(p.documentId!) ?? []).map((a): Fit => ({ userId: a.userId, why: 'agreed', documentId: p.documentId, at: a.at }))),
      ...texts.flatMap((p): Fit[] => (p.byUserId ? [{ userId: p.byUserId, why: 'wrote', documentId: p.documentId, at: p.since }] : [])),
      ...(named ? [{ userId: named, why: 'drift_settings' as const, documentId: null, at: null }] : []),
    ]
    const seen = new Set<string>()
    of.set(id, steps.filter((f) => deciders.has(f.userId) && !seen.has(f.userId) && Boolean(seen.add(f.userId))))
  }
  return { deciders, admins: await adminsWhoDecide(tx, projectId, deciders), of }
}

/** The project's own Owners and Admins; the organisation's, when it has none. By name. */
async function adminsWhoDecide(tx: OrgTx, projectId: string, deciders: Fits['deciders']): Promise<string[]> {
  const admins = [...deciders.values()].filter((p) => runsProject(p.role)).sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '', 'en') || (a.id < b.id ? -1 : 1))
  const named = new Set(await projectAdmins(tx, projectId))
  const own = admins.filter((p) => named.has(p.id))
  return (own.length > 0 ? own : admins).map((p) => p.id)
}

/** Writes who looks after a difference, for a reason of the rule; null: nobody fits. */
export async function setPerson(tx: OrgTx, differenceId: string, fit: Fit | null): Promise<void> {
  await tx.named('drift.differences.person')`
    update drift_differences set responsible_user_id = ${fit?.userId ?? null}, responsible_why = ${fit?.why ?? null}, responsible_document_id = ${fit?.documentId ?? null}, responsible_at = ${fit?.at ?? null},
      responsible_by = null, responsible_words = null
    where org_id = ${tx.orgId} and id = ${differenceId}`
}

/** Asks these people too; answers who was not asked yet. */
export async function askToo(tx: OrgTx, projectId: string, differenceId: string, people: ReadonlyArray<{ userId: string; why: DifferenceAskedTooWhy }>, at: Date): Promise<string[]> {
  const added: string[] = []
  for (const { userId, why } of people) {
    const rows = await tx.named('drift.differences.ask_too')`
      insert into drift_difference_asks (org_id, project_id, difference_id, user_id, why, asked_at) values (${tx.orgId}, ${projectId}, ${differenceId}, ${userId}, ${why}, ${at})
      on conflict do nothing returning user_id`
    if (rows.length > 0) added.push(userId)
  }
  return added
}

/**
 * The days of these differences begin now: nobody is asked too any more, and whoever is asked is told. `knows`: the person whose own doing
 * this is, who needs no message. One of a pull request that is not merged has no days yet.
 */
export async function beginDays(tx: OrgTx, ids: readonly string[], at: Date, knows: string | null = null): Promise<void> {
  const list = uuidArray(ids)
  await tx.named('drift.differences.begin_days')`
    update drift_differences set waits_since = case when before_merge then null else ${at}::timestamptz end,
      told_at = case when ${knows}::uuid is not null and (case when state = 'asked' then asked_user_id else responsible_user_id end) = ${knows}::uuid then ${at}::timestamptz end
    where org_id = ${tx.orgId} and id = any(${list}::uuid[])`
  await tx.named('drift.differences.asks_end')`delete from drift_difference_asks where org_id = ${tx.orgId} and difference_id = any(${list}::uuid[])`
}

/** Finds the person of each of these differences by the rule, unless somebody chose one, and lets its days begin. The caller holds their rows. */
export async function assign(tx: OrgTx, projectId: string, ids: readonly string[], at: Date, knows: string | null = null): Promise<void> {
  if (ids.length === 0) return
  const fits = await whoFits(tx, projectId, ids)
  const rows = await readRows(tx, ids)
  for (const id of ids) if (!isChosen(rows.get(id)!, fits)) await setPerson(tx, id, fits.of.get(id)![0] ?? null)
  await beginDays(tx, ids, at, knows)
  for (const id of ids) if (!rows.get(id)!.beforeMerge && !isChosen(rows.get(id)!, fits) && fits.of.get(id)!.length === 0) await askToo(tx, projectId, id, adminsToAsk(fits), at)
}

export const adminsToAsk = (fits: Pick<Fits, 'admins'>) => fits.admins.map((userId) => ({ userId, why: 'admin' as const }))

/** Whether somebody chose the person of a difference who may still answer. */
export const isChosen = (row: Pick<DifferenceRow, 'responsibleId' | 'responsibleWhy'>, fits: Pick<Fits, 'deciders'>): boolean => row.responsibleWhy === 'person' && row.responsibleId !== null && fits.deciders.has(row.responsibleId)
