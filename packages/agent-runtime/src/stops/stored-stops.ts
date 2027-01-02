/** Asks the database for the stops that hold, before each action, each call of a model and each step. */
import type { Clock, RunEvent, Stop, StopPlace, StopQuestion, Stops } from '../contracts/index.ts'
import type { StoredRunRecord } from '../record/index.ts'
import {
  type AreaTx, deleteStoppedRuns, FINAL_RUN_STATES, getStop, getStoppedRun, holdRun, listOpenStops, listRunsAround, putStoppedRun, type RunState, settleRunState, type StopRow, type Store,
} from '../store/index.ts'
import { coveringStop } from './covering.ts'

export const toStop = ({ id, covers, target, form, allowsReserve, reason, setBy, setAt, until, plannedId }: StopRow): Stop => ({
  stopId: id, covers, id: target === '' ? null : target, form, allowsReserve, reason, by: setBy, at: setAt.toISOString(), until: until?.toISOString() ?? null, plan: plannedId,
})

export interface StoredStopsOptions {
  store: Pick<Store, 'inArea'>
  record: Pick<StoredRunRecord, 'appendIn'>
  clock: Pick<Clock, 'now'>
}

/** The stop that holds for this now, inside a transaction of the area. */
export async function stopIn(tx: AreaTx, question: StopQuestion): Promise<Stop | null> {
  return amongStops(tx, (await listOpenStops(tx)).map(toStop), question)
}

/** Those of these runs of the area for which a stop holds now. Without one it is a single question, however many runs there are. */
export async function stoppedRunsIn(tx: AreaTx, runIds: Iterable<string>): Promise<Set<string>> {
  const [stops, stopped] = [(await listOpenStops(tx)).map(toStop), new Set<string>()]
  if (stops.length > 0) for (const runId of new Set(runIds)) if (await amongStops(tx, stops, { areaId: tx.area, runId })) stopped.add(runId)
  return stopped
}

async function amongStops(tx: AreaTx, stops: readonly Stop[], question: StopQuestion): Promise<Stop | null> {
  const { runId } = question
  // Nearly always there is no stop, and one question is enough
  const asksAround = runId !== undefined && stops.some(({ covers }) => covers === 'run' || covers === 'workflow' || covers === 'release' || covers === 'agent')
  return coveringStop(stops, question, asksAround ? await listRunsAround(tx, runId) : [])
}

export class StoredStops implements Stops {
  constructor(private readonly options: StoredStopsOptions) {}

  /** Read each time, and never kept: one read of a small index is quicker than anything it stands before, and a stop holds at once. */
  async covering(question: StopQuestion, place?: StopPlace): Promise<Stop | null> {
    return await this.options.store.inArea(
      question.areaId,
      async (tx) => {
        const stop = await stopIn(tx, question)
        if (place && (stop || place.again)) await this.write(tx, place, stop)
        return stop
      },
      'stops.covering',
    )
  }

  /** Every stop that holds in this area now, those of the whole Runtime too, the oldest first. */
  async open(areaId: string): Promise<Stop[]> {
    return (await this.options.store.inArea(areaId, listOpenStops, 'stops.open')).map(toStop)
  }

  /** The run waits at `stop` from now on, or it goes on. Whoever asks twice, for example after a stop of the program, writes it once. */
  private async write(tx: AreaTx, { scope, step }: StopPlace, stop: Stop | null): Promise<void> {
    const { runId } = scope
    const run = await holdRun(tx, runId)
    // Somebody canceled it in this moment: its record is closed
    if (!run || (FINAL_RUN_STATES as readonly RunState[]).includes(run.state)) return
    const tell = (eventKey: string, event: RunEvent) => this.options.record.appendIn(tx, { scope, eventKey, actor: { kind: 'system' }, event })
    const before = await getStoppedRun(tx, runId, step)
    if (before !== null && before !== stop?.stopId) {
      const over = await getStop(tx, before)
      if (over?.endedBy != null) await tell(`run.continued:${before}`, { type: 'run.continued', v: 1, stopId: before, person: over.endedBy, reason: over.endReason! })
      // an agent has waited for the end of a pause that has none any more
      else if (over && !stop) await tell(`run.continued:${before}`, { type: 'run.continued', v: 1, stopId: before, person: 'system', reason: 'It goes on without what is paused.' })
    }
    if (stop) {
      await putStoppedRun(tx, { runId, step, stopId: stop.stopId, at: this.options.clock.now() })
      await tell(`run.stopped:${stop.stopId}`, stoppedEvent(stop))
    } else await deleteStoppedRuns(tx, runId, step)
    await settleRunState(tx, runId)
  }
}

export function stoppedEvent({ stopId, form, by, reason, until, plan }: Stop): RunEvent {
  const event = { type: 'run.stopped' as const, stopId, person: by, reason }
  // a Runtime of before reads all others: only a pause with an end has the newer version
  return form === 'pause' && until != null ? { ...event, v: 2, form, until, planned: plan != null } : { ...event, v: 1, form }
}
