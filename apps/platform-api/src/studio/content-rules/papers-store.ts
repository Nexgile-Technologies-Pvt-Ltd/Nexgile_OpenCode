/**
 * The state of each control and the files for an assessor in the database (GRD-3; migration 0760_rule_papers.sql says what the rows mean). The rules of the
 * steps are in papers.ts. Every function runs in the caller's organisation transaction.
 */
import type { OrgTx } from '@nexgile/db'
import type { RuleControlState, RuleEvidenceGrade } from '@nexgile/platform-client'
import { textList } from '../lists.ts'

export interface StateRow {
  point: string
  state: RuleControlState
  evidence: RuleEvidenceGrade | null
  sealed: Uint8Array | null
  edition: string
  revision: number
  changedBy: string | null
  changedByName: string | null
  changedAt: Date
}
const stateColumns = (tx: OrgTx) => tx.fragment`
  s.point, s.state, s.evidence, s.reason_encrypted as sealed, s.edition, s.revision, s.changed_by as "changedBy", u.display_name as "changedByName", s.changed_at as "changedAt"
  from studio_control_states s left join users u on u.id = s.changed_by`

export const listStates = (tx: OrgTx, law: string, limit: number): Promise<StateRow[]> =>
  tx.named('studio.rule_papers.states')<StateRow>`select ${stateColumns(tx)} where s.org_id = ${tx.orgId} and s.law = ${law} order by s.point limit ${limit}`

/** For the export of the organisation: the states of all standards, some at a time. `after`: where the last page ended. */
export const statesAfter = (tx: OrgTx, after: { law: string; point: string } | null, limit: number): Promise<Array<StateRow & { law: string }>> =>
  tx.named('studio.rule_papers.export')<StateRow & { law: string }>`
    select s.law, ${stateColumns(tx)} where s.org_id = ${tx.orgId} and (${after?.law ?? null}::text is null or (s.law, s.point) > (${after?.law ?? null}::text, ${after?.point ?? null}::text)) order by s.law, s.point limit ${limit}`

export async function findState(tx: OrgTx, law: string, point: string): Promise<StateRow | null> {
  const [row] = await tx.named('studio.rule_papers.state')<StateRow>`select ${stateColumns(tx)} where s.org_id = ${tx.orgId} and s.law = ${law} and s.point = ${point} for update of s`
  return row ?? null
}

export interface GivenState {
  law: string
  point: string
  state: RuleControlState
  evidence: RuleEvidenceGrade | null
  sealed: Uint8Array | null
  edition: string
  by: string
  at: Date
}
/** `seen`: the change that the person saw, or null for none. False: somebody was faster, and nothing was written. */
export async function writeState(tx: OrgTx, { law, point, state, evidence, sealed, edition, by, at }: GivenState, seen: number | null): Promise<boolean> {
  const rows = seen === null
    ? await tx.named('studio.rule_papers.first_state')`
        insert into studio_control_states (org_id, law, point, state, evidence, reason_encrypted, edition, revision, changed_by, changed_at)
        values (${tx.orgId}, ${law}, ${point}, ${state}, ${evidence}, ${sealed}, ${edition}, 1, ${by}, ${at}) on conflict (org_id, law, point) do nothing returning 1`
    : await tx.named('studio.rule_papers.next_state')`
        update studio_control_states set state = ${state}, evidence = ${evidence}, reason_encrypted = ${sealed}, edition = ${edition}, revision = revision + 1, changed_by = ${by}, changed_at = ${at}
        where org_id = ${tx.orgId} and law = ${law} and point = ${point} and revision = ${seen} returning 1`
  return rows.length > 0
}

export interface PaperRow {
  id: string
  name: string
  bytes: number
  digest: string
  points: string[]
  revision: number
  addedBy: string | null
  addedByName: string | null
  addedAt: Date
}
const paperColumns = (tx: OrgTx) => tx.fragment`
  p.id, o.file_name as name, o.size_bytes::int as bytes, encode(o.sha256, 'hex') as digest, p.points, p.revision, p.added_by as "addedBy", u.display_name as "addedByName", p.added_at as "addedAt"
  from studio_paper_files p join objects o on o.org_id = p.org_id and o.id = p.id and o.state = 'ready' left join users u on u.id = p.added_by`

/** The newest first. */
export const listPapers = (tx: OrgTx, law: string, limit: number): Promise<PaperRow[]> =>
  tx.named('studio.rule_papers.files')<PaperRow>`select ${paperColumns(tx)} where p.org_id = ${tx.orgId} and p.law = ${law} order by p.id desc limit ${limit}`

export async function findPaper(tx: OrgTx, law: string, id: string): Promise<PaperRow | null> {
  const [row] = await tx.named('studio.rule_papers.file')<PaperRow>`select ${paperColumns(tx)} where p.org_id = ${tx.orgId} and p.law = ${law} and p.id = ${id}`
  return row ?? null
}

/** How many files of a set there are, and their bytes together. Files of an organisation are written down one after the other, because each takes from its storage. */
export async function papersUsed(tx: OrgTx, law: string): Promise<{ files: number; bytes: number }> {
  const [row] = await tx.named('studio.rule_papers.used')<{ files: number; bytes: string }>`
    select count(*)::int as files, coalesce(sum(o.size_bytes), 0)::text as bytes from studio_paper_files p join objects o on o.org_id = p.org_id and o.id = p.id and o.state = 'ready' where p.org_id = ${tx.orgId} and p.law = ${law}`
  return { files: row!.files, bytes: Number(row!.bytes) }
}

export async function insertPaper(tx: OrgTx, { id, law, points, by, at }: { id: string; law: string; points: readonly string[]; by: string; at: Date }): Promise<void> {
  await tx.named('studio.rule_papers.insert')`
    insert into studio_paper_files (org_id, id, law, points, revision, added_by, added_at) values (${tx.orgId}, ${id}, ${law}, ${textList(tx, points)}, 1, ${by}, ${at})`
}

/** False: somebody else changed the points since, and nothing was written. */
export async function writePoints(tx: OrgTx, { id, law, points }: { id: string; law: string; points: readonly string[] }, seen: number): Promise<boolean> {
  const rows = await tx.named('studio.rule_papers.points')`
    update studio_paper_files set points = ${textList(tx, points)}, revision = revision + 1 where org_id = ${tx.orgId} and law = ${law} and id = ${id} and revision = ${seen} returning 1`
  return rows.length > 0
}

/** The row goes at once, so that nobody sees the file any more, and its bytes go with the object. */
export async function deletePaper(tx: OrgTx, law: string, id: string): Promise<boolean> {
  return (await tx.named('studio.rule_papers.delete')`delete from studio_paper_files where org_id = ${tx.orgId} and law = ${law} and id = ${id} returning 1`).length > 0
}
