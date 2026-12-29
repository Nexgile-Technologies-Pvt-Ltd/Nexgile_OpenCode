/** What people say while an agent works on its plan (FLW-7), and where the plan and its workers stand when they say it. */
import { one, sqlOf, type AreaTx } from './internal.ts'

/**
 * The numbers of the events after `after` in which a person has said something to the plan `step`, or has stopped one of its workers, the oldest first.
 * `last`: up to this event of the run everything was looked at.
 */
export async function listPlanTalk(tx: AreaTx, runId: string, { step, after }: { step: string; after: number }): Promise<{ numbers: number[]; last: number }> {
  const row = one(
    await sqlOf(tx)<{ last: number; numbers: number[] | null }>`
      select r.event_count as last, (select json_agg(e.number order by e.number) from run_events e where e.area_id = r.area_id and e.run_id = r.id and e.number > ${after}
        and ((e.type = 'plan.told' and e.details ->> 'step' = ${step}) or (e.type = 'job.stopped' and starts_with(e.details ->> 'step', ${`${step}/`})))) as numbers
      from runs r where r.area_id = ${tx.area} and r.id = ${runId}`,
  )
  return { numbers: row?.numbers ?? [], last: Math.max(after, row?.last ?? 0) }
}

/** Which of these names of events the run has. */
async function namesIn(tx: AreaTx, runId: string, names: readonly string[]): Promise<Set<string>> {
  const rows = await sqlOf(tx)<{ key: string }>`
    select key from run_events where area_id = ${tx.area} and run_id = ${runId} and key = any(array(select jsonb_array_elements_text(${JSON.stringify(names)}::text::jsonb)))`
  return new Set(rows.map(({ key }) => key))
}

/** `isMade`: there is a first version of it. `isEnded`: nobody works on it any more. */
export async function getPlanPlace(tx: AreaTx, runId: string, step: string): Promise<{ isMade: boolean; isEnded: boolean }> {
  const [made, ended] = [`plan.made:${step}:1`, `plan.ended:${step}`]
  const names = await namesIn(tx, runId, [made, ended])
  return { isMade: names.has(made), isEnded: names.has(ended) }
}

/** Of one worker of a plan. `step`: its own key. */
export async function getWorkerPlace(tx: AreaTx, runId: string, step: string): Promise<{ hasBegun: boolean; isOver: boolean; isStopped: boolean }> {
  const [asked, over, stopped] = [`job.asked:${step}`, `step.finished:${step}`, `job.stopped:${step}`]
  const names = await namesIn(tx, runId, [asked, over, stopped])
  return { hasBegun: names.has(asked), isOver: names.has(over), isStopped: names.has(stopped) }
}

const WORKER = /^(.*\/workers\/\d+)\//s
/** Whether a request comes from a worker that a person has stopped a moment ago. */
export async function isOfStoppedWorker(tx: AreaTx, runId: string, requestKey: string): Promise<boolean> {
  const worker = WORKER.exec(requestKey)?.[1]
  return worker !== undefined && (await getWorkerPlace(tx, runId, worker)).isStopped
}
