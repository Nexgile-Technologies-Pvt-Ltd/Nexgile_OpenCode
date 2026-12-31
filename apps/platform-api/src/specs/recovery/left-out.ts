/**
 * WHL-6: what of Knowledge a run does not read, because the person who started it said so (docs/specs/recovery-runs.md, "The start").
 *
 * - A file is meant with every newer version of it and with what is attached to it, and a source with every file that is copied from it, also those
 *   that come while the run works.
 * - None of the run's agents gets them: not the ones that read the product, not those that write, not the one after the areas that lays the documents
 *   beside the pages, and not the second one that looks what a page lacks. It is the way of TRC-9: a chat has them in `left_out_files`, and a job too.
 *   What plans the run reads for nobody's chat, so it takes them away itself (`filesLeftOutOf`).
 * - WLK-2: so are the files that the agent of the tree saw to be about another product, until a person says that they are about this one.
 */
import type { OrgTx } from '@nexgile/db'
import type { RecoveryLeaveOut } from '@nexgile/platform-client'
import { uuidArray } from '../work-items/rules.ts'
import { leaveOut } from '../restricted/held.ts'
import type { LeftOutOfRun, RunRow } from './store.ts'

/** What of it is there for this person in this project. What is not cannot be read either, so nobody is told of it. */
export async function leftOutOfBody(tx: OrgTx, who: { userId: string; projectId: string }, body: RecoveryLeaveOut | undefined): Promise<LeftOutOfRun | null> {
  if (!body || body.files.length + body.sources.length === 0) return null
  const files = await tx.readFilesAs({ userId: who.userId }, () => tx.named('specs.recovery.left_out_files')<{ id: string }>`
    select id from knowledge_files where org_id = ${tx.orgId} and (project_id = ${who.projectId} or project_id is null) and id = any(${uuidArray(body.files)}::uuid[]) and status <> 'deleted' order by id`)
  const sources = await tx.named('specs.recovery.left_out_sources')<{ id: string }>`
    select id from knowledge_sources where org_id = ${tx.orgId} and (project_id = ${who.projectId} or project_id is null) and id = any(${uuidArray(body.sources)}::uuid[]) order by id`
  return files.length + sources.length === 0 ? null : { files: files.map((f) => f.id), sources: sources.map((s) => s.id) }
}

/** The files that it means now. */
export async function filesLeftOut(tx: OrgTx, run: { leftOut: LeftOutOfRun | null } | null): Promise<string[]> {
  if (!run?.leftOut) return []
  const { files, sources } = run.leftOut
  // only which ones they are: a file that the person may not read any more is still left out
  const rows = await tx.readFilesAs('platform', () => tx.named('specs.recovery.files_left_out')<{ id: string }>`
    with recursive meant as (
      select id, superseded_by from knowledge_files where org_id = ${tx.orgId} and (id = any(${uuidArray(files)}::uuid[]) or source_id = any(${uuidArray(sources)}::uuid[]))
      union select f.id, f.superseded_by from knowledge_files f join meant m on f.id = m.superseded_by or f.attached_to = m.id where f.org_id = ${tx.orgId}
    ) select id from meant order by id`)
  return rows.map((r) => r.id)
}

/** The same of a run by its id. */
export async function filesLeftOutOf(tx: OrgTx, runId: string): Promise<ReadonlySet<string>> {
  const [run] = await tx.named('specs.recovery.left_out')<{ leftOut: LeftOutOfRun | null }>`select left_out as "leftOut" from recovery_runs where org_id = ${tx.orgId} and id = ${runId}`
  return new Set(await filesLeftOut(tx, run ?? null))
}

/** The agent of this chat of the run does not get them. */
export async function leaveOutInChat(tx: OrgTx, run: { leftOut: LeftOutOfRun | null }, chatId: string, at: Date): Promise<void> {
  const files = await filesLeftOut(tx, run)
  if (files.length > 0) await leaveOut(tx, chatId, files, at)
}

/** WLK-2: from now on nobody of the run gets these files. The caller holds the run's row. */
export async function leaveOutOfRun(tx: OrgTx, run: Pick<RunRow, 'id' | 'leftOut'>, files: readonly string[], at: Date): Promise<LeftOutOfRun> {
  const out: LeftOutOfRun = { files: [...new Set([...(run.leftOut?.files ?? []), ...files])], sources: run.leftOut?.sources ?? [] }
  await writeLeftOut(tx, run.id, out, at)
  return out
}

/** They get this file again: a person says that it is about the product. What the person left out at the start by its source stays out. */
export async function readAgainInRun(tx: OrgTx, run: Pick<RunRow, 'id' | 'leftOut'>, file: string, at: Date): Promise<void> {
  const files = (run.leftOut?.files ?? []).filter((f) => f !== file)
  const sources = run.leftOut?.sources ?? []
  await writeLeftOut(tx, run.id, files.length + sources.length === 0 ? null : { files, sources }, at)
}

async function writeLeftOut(tx: OrgTx, runId: string, leftOut: LeftOutOfRun | null, at: Date): Promise<void> {
  await tx.named('specs.recovery.leave_out')`update recovery_runs set left_out = nullif((${{ v: leftOut }}::jsonb) -> 'v', 'null'::jsonb), updated_at = ${at} where org_id = ${tx.orgId} and id = ${runId}`
}
