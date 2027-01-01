/** The runs that wait until the scanned pages of a file are read (STP-7). */
import { one, sqlOf, type AreaTx } from './internal.ts'

export interface PageWait {
  id: string
  fileId: string
  runId: string
  /** All that the step gets, also those that are read already. */
  pages: number[]
  askedAt: Date
}

/** The number under which this step waits: the same one until it was told. */
export async function putPageWait(tx: AreaTx, { id, fileId, runId, pages, askedAt }: PageWait, stepKey: string): Promise<string> {
  const row = one(await sqlOf(tx)<{ id: string }>`
    insert into page_waits (area_id, id, file_id, run_id, step_key, pages, asked_at)
    values (${tx.area}, ${id}, ${fileId}, ${runId}, ${stepKey}, array(select jsonb_array_elements_text(${JSON.stringify(pages)}::text::jsonb)::int), ${askedAt})
    on conflict (area_id, run_id, step_key) where told_at is null do update set file_id = excluded.file_id, pages = excluded.pages returning id`)
  return row!.id
}

/**
 * Of the runs that go on, the longest first; also those whose signal was on its way before `tellAgain` and never came. Whoever's run has ended goes here.
 * `without`: these runs.
 */
export async function listPageWaits(tx: AreaTx, { tellAgain, limit, without = [] }: { tellAgain: Date; limit: number; without?: readonly string[] }): Promise<PageWait[]> {
  const sql = sqlOf(tx)
  await sql`delete from page_waits w using runs r where w.area_id = ${tx.area} and r.area_id = w.area_id and r.id = w.run_id and r.ended_at is not null`
  const rows = await sql<PageWait>`
    select id, file_id as "fileId", run_id as "runId", pages, asked_at as "askedAt" from page_waits
    where area_id = ${tx.area} and (told_at is null or told_at < ${tellAgain})
      and run_id not in (select jsonb_array_elements_text(${JSON.stringify(without)}::text::jsonb))
    order by asked_at, id limit ${limit}`
  return rows.map((row) => ({ ...row, pages: [...row.pages] }))
}

/** From now on each of them is told. Those that nobody else tells at this moment. */
export async function takePageWaits(tx: AreaTx, ids: readonly string[], { at, tellAgain }: { at: Date; tellAgain: Date }): Promise<Array<Pick<PageWait, 'id' | 'runId'>>> {
  const rows = await sqlOf(tx)<Pick<PageWait, 'id' | 'runId'>>`
    update page_waits w set told_at = ${at} from (
      select id from page_waits where area_id = ${tx.area} and id in (select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)) and (told_at is null or told_at < ${tellAgain})
      for update skip locked
    ) next
    where w.area_id = ${tx.area} and w.id = next.id returning w.id, w.run_id as "runId"`
  return [...rows]
}

/** These runs have heard it. */
export async function endPageWaits(tx: AreaTx, ids: readonly string[]): Promise<void> {
  await sqlOf(tx)`delete from page_waits where area_id = ${tx.area} and id in (select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))`
}

/** With the data of the case. */
export async function forgetPageWaits(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  await sqlOf(tx)`delete from page_waits where area_id = ${tx.area} and run_id in (select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))`
}
