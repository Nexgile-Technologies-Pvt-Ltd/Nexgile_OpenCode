/** The numbers of each day (STU-12): counted from the events of the record, once each, and told when Studio is there. */
import { addAgentCounts, addStudioCounts, listMovedWork, noteUseDays, type AgentCall, type AgentRunEnd, type RunEventRow, type StudioCount } from '../store/index.ts'
import type { Receiver } from '../telemetry/index.ts'
import { byRun } from '../telemetry/past.ts'
import { CALL_PACKAGE } from '../schedules/call.ts'

/** The fields without personal data. What came out of a run is not among them, so they are never so many that they lie elsewhere. */
const saidOf = ({ details }: RunEventRow) => (details && 'inline' in details ? details.inline : {}) as { result?: StudioCount['ended']; costUsd?: string | null }

/** Counts what the runs did. Nothing goes out here. */
export function dayCounter(): Receiver {
  return {
    name: 'studio',
    async send(_area, events, had) {
      const counts: Array<StudioCount & { run: string }> = []
      const calls: AgentCall[] = []
      const ends: AgentRunEnd[] = []
      for (const { run, events: ofRun } of byRun(events)) {
        // what people try out is no work, and a schedule that calls a web address by itself is none of an agent (STP-6). Studio knows no such package
        if (run.isTest || run.package === CALL_PACKAGE) continue
        // a run that a run started is a part of it: its models cost something, and it is no other piece of work
        const isWork = run.parentRunId === null
        for (const event of ofRun) {
          const said = saidOf(event)
          const count: StudioCount & { run: string } = { run: run.runId, at: event.at, package: run.package, started: 0, ended: null, costUsd: '0' }
          if (event.type === 'model.called') {
            counts.push({ ...count, costUsd: said.costUsd ?? '0' })
            if (event.actor.kind === 'agent') calls.push({ at: event.at, package: run.package, agent: event.actor.id, costUsd: said.costUsd ?? '0' })
          } else if (event.type === 'run.started' && isWork) counts.push({ ...count, started: 1 })
          else if (event.type === 'run.finished') {
            if (isWork) counts.push({ ...count, ended: said.result ?? null })
            // the workflow that a run starts has agents of its own, and they worked in it and not in the other one
            ends.push({ at: event.at, package: run.package, run: run.runId, number: event.number, failed: said.result === 'failed' })
          }
        }
      }
      await had(events, async (tx) => {
        // the agents first, then the packages: as whoever pays for a question to an agent takes them
        await addAgentCounts(tx, { calls, ends })
        // work that went on as another run, such as after a repair, began once and ends once
        const moved = new Map((await listMovedWork(tx, [...new Set(counts.filter(({ started, ended }) => started === 1 || ended === 'canceled').map(({ run }) => run))])).map((one) => [one.runId, one]))
        await addStudioCounts(tx, counts.map(({ run, ...count }) => ({ ...count, started: moved.get(run)?.isNext ? 0 : count.started, ended: count.ended === 'canceled' && moved.get(run)?.goesOn ? null : count.ended })))
        // the reports of the use have what people try out too, because it costs money
        const runs = byRun(events).filter(({ run }) => run.package !== CALL_PACKAGE)
        await noteUseDays(tx, { runs: runs.map(({ run }) => run.runId), times: runs.flatMap(({ events: ofRun }) => ofRun.map(({ at }) => at)) })
      })
    },
  }
}
