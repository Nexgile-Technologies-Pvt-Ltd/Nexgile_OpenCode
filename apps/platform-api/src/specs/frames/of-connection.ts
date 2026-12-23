/**
 * DSI-5 (#1099): what a connection's pause, resume and removal do to the files in Figma that are read through it, in the
 * transaction of that change (knowledge/connections/service.ts). A paused connection is not asked (read.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { askSoon } from './store.ts'

async function lockOf(tx: OrgTx, connectionId: string): Promise<string[]> {
  const rows = await tx.named('specs.figma.of_connection')<{ id: string }>`select id from figma_files where org_id = ${tx.orgId} and connection_id = ${connectionId} order by id for update`
  return rows.map((r) => r.id)
}

/** The files that projects read through the connection. */
export async function countFilesOf(tx: OrgTx, connectionId: string): Promise<number> {
  const [row] = await tx.named('specs.figma.count_of_connection')<{ n: number }>`select count(*)::int as n from figma_files where org_id = ${tx.orgId} and connection_id = ${connectionId}`
  return row?.n ?? 0
}

/** The connection goes on: each file whose frames sources name is asked for at once. */
export async function filesDueOf(tx: OrgTx, connectionId: string, now: Date): Promise<number> {
  const ids = await lockOf(tx, connectionId)
  await askSoon(tx, ids, now)
  return ids.length
}

/**
 * The connection goes. `keep`: what was read of each frame stays, with its pictures, and nothing is asked any more.
 * `delete`: it goes too; a source keeps its place and the frame's address. The pictures go with the next sweep.
 */
export async function letFilesGo(tx: OrgTx, connectionId: string, copies: 'keep' | 'delete', now: Date): Promise<{ files: number; frames: number }> {
  const ids = await lockOf(tx, connectionId)
  if (ids.length === 0) return { files: 0, frames: 0 }
  const [count] = await tx.named('specs.figma.frames_of_connection')<{ n: number }>`
    select count(*)::int as n from figma_frames f join figma_files m on m.id = f.file_id and m.org_id = f.org_id where m.org_id = ${tx.orgId} and m.connection_id = ${connectionId}`
  if (copies === 'delete') await tx.named('specs.figma.files_delete')`delete from figma_files where org_id = ${tx.orgId} and connection_id = ${connectionId}`
  else {
    await tx.named('specs.figma.files_let_go')`
      update figma_files set connection_id = null, due_at = null, wait_until = null, lease_until = null, failures = 0, problem = null, hook_id = null, hook_secret = null, hook_external_id = null, updated_at = ${now}
      where org_id = ${tx.orgId} and connection_id = ${connectionId}`
  }
  return { files: ids.length, frames: count?.n ?? 0 }
}
