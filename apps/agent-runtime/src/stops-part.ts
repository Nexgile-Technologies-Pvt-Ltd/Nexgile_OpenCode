/** The switches that stop runs (RTM-10), and the part of the program that carries them out. */
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { PostgresEngine } from '@nexgile/agent-runtime/engine'
import type { StoredRunRecord } from '@nexgile/agent-runtime/record'
import { PausePlans, StopKeeper, StopSwitches } from '@nexgile/agent-runtime/stops'
import type { Store } from '@nexgile/agent-runtime/store'
import type { StoredWorkbenches } from '@nexgile/agent-runtime/workbenches'
import type { Workflows } from './interpreter-part.ts'
import type { Log } from './log.ts'
import type { Part } from './parts.ts'

export interface StopsBase {
  store: Store
  record: StoredRunRecord
  engine: PostgresEngine
  workflows: Pick<Workflows, 'cancel'>
  workbenches: Pick<StoredWorkbenches, 'rest'>
  clock: Clock
  log: Log
}

export function createSwitches({ store, record, engine, workflows, workbenches, clock, log }: StopsBase): { part: Part; switches: StopSwitches; pausePlans: PausePlans } {
  const keeper = new StopKeeper({ store, record, engine, clock, log, cancel: (run) => workflows.cancel(run), rest: (area) => workbenches.rest(area) })
  const stopped = new AbortController()
  let loop = Promise.resolve()
  return {
    switches: new StopSwitches({ store, clock, onChange: () => keeper.wake() }),
    pausePlans: new PausePlans({ store, clock, onChange: () => keeper.wake() }),
    part: {
      name: 'stops',
      start: async () => {
        loop = keeper.run(stopped.signal)
      },
      stop: async () => {
        stopped.abort()
        await loop
      },
    },
  }
}
