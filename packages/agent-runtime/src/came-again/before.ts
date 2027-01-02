/** What became of a letter when it came the last time, for the agent that has it before it once more (docs/agents/the-same-letter.md#later-than-that). */
import type { Time } from '../contracts/index.ts'
import type { KeptAct } from '../agent-step/older-messages.ts'
import { stateOfAct } from '../conversations/acts.ts'
import { getRun, listDeedsOfWork, type RunState, type Store } from '../store/index.ts'

export type SameLetter = {
  /** When it was written. */
  at: Time
  state: 'open' | Extract<RunState, 'done' | 'failed' | 'canceled' | 'overdue'>
  /** Null: its run is not over. */
  endedAt: Time | null
  /** What was done for it in other systems or was asked for, the oldest first: by the name of the action. What was done with it, the agent reads over there. */
  did: Array<Pick<KeptAct, 'action' | 'state'>>
}
/** More of them say no more. */
const MOST_DEEDS = 20

export class LettersBefore {
  constructor(private readonly options: { store: Store }) {}

  /** Null: nobody knows it any more. It only reads. */
  async of(areaId: string, { runId, at }: { runId: string; at: Time }): Promise<SameLetter | null> {
    const { run, deeds } = await this.options.store.inArea(areaId, async (tx) => ({ run: await getRun(tx, runId), deeds: await listDeedsOfWork(tx, runId) }), 'starts.letter_before')
    if (!run) return null
    const { state, endedAt } = run
    return {
      at, state: state === 'done' || state === 'failed' || state === 'canceled' || state === 'overdue' ? state : 'open', endedAt: endedAt?.toISOString() ?? null,
      did: deeds.slice(-MOST_DEEDS).map(({ action, state: became }) => ({ action, state: stateOfAct(became) })),
    }
  }
}
