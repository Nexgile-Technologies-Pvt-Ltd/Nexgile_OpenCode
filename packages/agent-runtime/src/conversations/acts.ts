/** What became of the actions in a summary (CHT-5). It is read from the ledger and the inbox, and no model says it. */
import type { ChatSummary, KeptAct } from '../agent-step/index.ts'
import type { AttemptState } from '../contracts/index.ts'
import { type AreaTx, statesOfActs, type TurnApproval } from '../store/index.ts'

const ENDED: ReadonlySet<KeptAct['state']> = new Set(['done', 'failed', 'refused', 'over', 'withdrawn'])

export const stateOfAct = (state: AttemptState | TurnApproval['state']): KeptAct['state'] => {
  switch (state) {
    case 'given':
    case 'used':
      return 'approved'
    // it was on its way when somebody ended the run
    case 'claimed':
    case 'sent':
      return 'unknown'
    default:
      return state
  }
}

/** Those of which nobody knew yet how they end when the summary was made. */
export const openIn = ({ acts }: ChatSummary): string[] => acts.flatMap(({ id, state }) => (ENDED.has(state) ? [] : [id]))

export const statesNow = async (tx: AreaTx, ids: readonly string[]): Promise<Array<{ id: string; state: KeptAct['state'] }>> =>
  (await statesOfActs(tx, ids)).map(({ id, state }) => ({ id, state: stateOfAct(state) }))

export function withStates(summary: ChatSummary, states: ReadonlyArray<{ id: string; state: KeptAct['state'] }>): ChatSummary {
  const now = new Map(states.map(({ id, state }) => [id, state]))
  return { ...summary, acts: summary.acts.map((act) => ({ ...act, state: now.get(act.id) ?? act.state })) }
}
