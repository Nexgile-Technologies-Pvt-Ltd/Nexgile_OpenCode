/** The switches that stop runs (RTM-10), and the part of the program that carries them out. */
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { Conversations } from '@nexgile/agent-runtime/conversations'
import type { PostgresEngine } from '@nexgile/agent-runtime/engine'
import type { StoredRunRecord } from '@nexgile/agent-runtime/record'
import type { Repeats } from '@nexgile/agent-runtime/repeats'
import { HeldCases, PausePlans, StopKeeper, StopSwitches } from '@nexgile/agent-runtime/stops'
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
  repeats: Pick<Repeats, 'takeOver'>
  talks: Pick<Conversations, 'answerAnew'>
  clock: Clock
  log: Log
}

export function createSwitches({ store, record, engine, workflows, workbenches, repeats, talks, clock, log }: StopsBase): { part: Part; switches: StopSwitches; pausePlans: PausePlans; heldCases: HeldCases } {
  const cancel: Workflows['cancel'] = (run) => workflows.cancel(run)
  const heldCases = new HeldCases({ store, record, clock, engine, repeats, talks, cancel, log, onChange: () => keeper.wake() })
  const keeper: StopKeeper = new StopKeeper({ store, record, engine, clock, log, cancel, held: heldCases, rest: (area) => workbenches.rest(area) })
  const stopped = new AbortController()
  let loop = Promise.resolve()
  return {
    heldCases,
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
