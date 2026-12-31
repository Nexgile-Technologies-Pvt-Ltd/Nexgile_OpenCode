/**
 * WHL-6: what of Knowledge a run does not read, because the person who started it said so (docs/specs/recovery-runs.md, "The start").
 *
 * - A file is meant with every newer version of it, and a source with every file that is copied from it, also those that come while the run works.
 * - None of the run's agents gets them: not the ones that read the product, not those that write, and not the second one that looks what a page lacks.
 *   It is the way of TRC-9: a chat has them in `left_out_files`, and a job too.
 */
import type { OrgTx } from '@nexgile/db'
import type { RecoveryLeaveOut } from '@nexgile/platform-client'
import { uuidArray } from '../work-items/rules.ts'
import { leaveOut } from '../restricted/held.ts'
import type { LeftOutOfRun } from './store.ts'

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
      union select f.id, f.superseded_by from knowledge_files f join meant m on f.id = m.superseded_by where f.org_id = ${tx.orgId}
    ) select id from meant order by id`)
  return rows.map((r) => r.id)
}

/** The agent of this chat of the run does not get them. */
export async function leaveOutInChat(tx: OrgTx, run: { leftOut: LeftOutOfRun | null }, chatId: string, at: Date): Promise<void> {
  const files = await filesLeftOut(tx, run)
  if (files.length > 0) await leaveOut(tx, chatId, files, at)
}
