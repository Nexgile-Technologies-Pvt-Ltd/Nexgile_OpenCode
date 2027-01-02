/**
 * Which files over there a run has met, and what the system said of their content then (docs/agents/file-places.md). An action that takes one away, or
 * writes over it, asks for it. Nothing of a content is in here, and no name: a file is known by a digest.
 */
import type { LastMet } from '../contracts/tools.ts'
import { type AreaTx, sqlOf } from './internal.ts'
import { runFamily } from './run-family.ts'

export interface MetRow extends Omit<LastMet, 'observationId'> {
  /** The digest of the connection and of what the file is called there. */
  file: string
}

/** One that has only stood in a list takes the place of none that the run has read or put there. */
export async function addFilesMet(tx: AreaTx, runId: string, files: readonly MetRow[], { observationId, at }: { observationId: string | null; at: Date }): Promise<void> {
  if (files.length === 0) return
  await sqlOf(tx)`
    insert into files_met (area_id, run_id, file, mark, size, digest, observation_id, met_at)
    select ${tx.area}, ${runId}, file, mark, size, digest, ${observationId}::text, ${at} from jsonb_to_recordset(${JSON.stringify(files)}::text::jsonb) f (file text, mark text, size bigint, digest text) order by file
    on conflict (area_id, run_id, file) do update
      set mark = excluded.mark, size = excluded.size, digest = excluded.digest, observation_id = excluded.observation_id, met_at = excluded.met_at
      where files_met.digest is null or excluded.digest is not null`
}

/** How this run has met this file last, or one that belongs together with it. One that was read or put there counts first. */
export async function getFileMet(tx: AreaTx, runId: string, file: string): Promise<LastMet | null> {
  const [row] = await sqlOf(tx)<{ mark: string; size: string | null; digest: string | null; observationId: string | null }>`
    with recursive ${runFamily(tx, runId)}
    select m.mark, m.size, m.digest, m.observation_id as "observationId" from files_met m join family f on m.run_id = f.id
    where m.area_id = ${tx.area} and m.file = ${file} order by m.digest is null, m.met_at desc, m.run_id desc limit 1`
  return row ? { ...row, size: row.size === null ? null : Number(row.size) } : null
}
