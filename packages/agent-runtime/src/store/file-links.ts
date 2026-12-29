/** Links that open one file of a case for a short time (FIL-5, docs/agents/files.md#links-to-a-file). A row knows its address only by the digest. */
import { one, sqlOf, type AreaTx } from './internal.ts'

export interface NewFileLink {
  /** SHA-256 of what stands in the address. */
  digest: string
  runId: string
  fileId: string
  requestKey: string
  /** Its name in the package, and the connection of the area behind it. */
  connection: string
  account: string
  at: Date
  endsAt: Date
}

/** The same call makes the same link again: then its time begins anew. Those that are over for a day go. */
export async function putFileLink(tx: AreaTx, { digest, runId, fileId, requestKey, connection, account, at, endsAt }: NewFileLink): Promise<void> {
  await sqlOf(tx)`delete from file_links where area_id = ${tx.area} and ends_at < ${new Date(at.getTime() - 86_400_000)}`
  await sqlOf(tx)`
    insert into file_links (area_id, digest, run_id, file_id, request_key, connection, account, made_at, ends_at)
    values (${tx.area}, ${digest}, ${runId}, ${fileId}, ${requestKey}, ${connection}, ${account}, ${at}, ${endsAt})
    on conflict (area_id, digest) do update set ends_at = excluded.ends_at, opened = 0`
}

export interface OpenedFileLink {
  fileId: string
  requestKey: string
  connection: string
  account: string
  endsAt: Date
  /** How often it was opened, with this time. */
  opened: number
  /** The run that has given it. */
  run: { id: string; caseId: string; releaseDigest: string; workflow: string }
}

/** Counts one more opening, but for a look. Null: there is no such link, its time is over, it was opened `most` times, or its run was canceled. */
export async function openFileLink(tx: AreaTx, digest: string, { at, most, isLook }: { at: Date; most: number; isLook: boolean }): Promise<OpenedFileLink | null> {
  const row = one(
    await sqlOf(tx)<{ fileId: string; requestKey: string; connection: string; account: string; endsAt: Date; opened: number; runId: string; caseId: string; releaseDigest: string; workflow: string }>`
      update file_links f set opened = f.opened + ${isLook ? 0 : 1} from runs r join releases l on l.area_id = r.area_id and l.id = r.release_id
      where f.area_id = ${tx.area} and f.digest = ${digest} and f.ends_at > ${at} and f.opened < ${most} and r.area_id = f.area_id and r.id = f.run_id and r.state <> 'canceled'
      returning f.file_id as "fileId", f.request_key as "requestKey", f.connection, f.account, f.ends_at as "endsAt", f.opened, r.id as "runId", r.case_id as "caseId", l.digest as "releaseDigest", r.workflow`,
  )
  if (!row) return null
  const { runId, caseId, releaseDigest, workflow, ...link } = row
  return { ...link, run: { id: runId, caseId, releaseDigest, workflow } }
}

/** With the files of a run go its links. */
export async function forgetFileLinks(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  await sqlOf(tx)`delete from file_links where area_id = ${tx.area} and run_id in (select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))`
}
