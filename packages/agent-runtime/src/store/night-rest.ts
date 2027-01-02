/** What the rule for the night (`../night-rest`) asks the database: who has just written, and which runs wait for the morning. */
import { FOR_MORNING } from '../contracts/index.ts'
import { all, type AreaTx, sqlOf } from './internal.ts'
import { runFamily } from './run-family.ts'
import { getRun, getStep } from './runs.ts'
import { startOfRun } from './starts.ts'
import type { Kept } from './values.ts'

/** What has come in since then for this run and those that belong together with it: with what they began, and the events for which they have waited. */
export async function listHeardSince(tx: AreaTx, runId: string, since: Date): Promise<Kept[]> {
  const first = all(await sqlOf(tx)<{ id: string }>`with recursive ${runFamily(tx, runId)} select id from first order by id`)
  const steps = all(await sqlOf(tx)<{ runId: string; key: string; attempt: number }>`
    with recursive ${runFamily(tx, runId)}
    select w."runId", w.key, w.attempt from family f cross join lateral (
      select s.run_id as "runId", s.key, s.attempt, s.ended_at from run_steps s
      where s.area_id = ${tx.area} and s.run_id = f.id and s.kind = 'wait' and s.state = 'done' and s.ended_at >= ${since} order by s.ended_at desc limit 20) w
    order by w.ended_at desc limit 20`)
  const heard: Kept[] = []
  for (const { id } of first) {
    const [run, start] = [await getRun(tx, id), await startOfRun(tx, id)]
    if (run && (start?.happenedAt ?? run.createdAt) >= since) heard.push(run.input)
  }
  for (const { runId: of, ...name } of steps) {
    const step = await getStep(tx, of, name)
    if (step?.output) heard.push(step.output)
  }
  return heard
}

/** A run that waits until something may go out. */
export interface WaitForMorning { runId: string; requestKey: string; until: Date }
interface RawWait { run_id: string; name: string; until: Date | null }

/** In this area, or of one run. */
export async function listWaitsForMorning(tx: AreaTx, runId: string | null = null): Promise<WaitForMorning[]> {
  const rows = all(await sqlOf(tx)<RawWait>`
    select w.run_id, w.signal_name as name, w.until from agent_engine.waits w join runs r on r.id = w.run_id
    where r.area_id = ${tx.area} and r.ended_at is null and (${runId}::text is null or r.id = ${runId}) and w.outcome is null and starts_with(w.signal_name, ${FOR_MORNING}) order by w.until, w.run_id, w.signal_name`)
  return rows.flatMap(({ run_id: of, name, until }) => (until === null ? [] : [{ runId: of, requestKey: name.slice(FOR_MORNING.length), until }]))
}
