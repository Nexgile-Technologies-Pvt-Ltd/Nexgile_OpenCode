/** How the answer to a message stands, as the person reads it. */
import type { ConversationRow, TurnRow } from '../store/index.ts'
import type { AnswerState } from './types.ts'

export function stateOf(turn: Pick<TurnRow, 'answered' | 'stoppedAt' | 'state' | 'isInLine' | 'waitsForPerson'>): AnswerState {
  if (turn.answered !== null) return 'answered'
  if (turn.stoppedAt !== null) return 'stopped'
  return stateOfRun(turn)
}

export function stateOfRun({ state, isInLine, waitsForPerson }: Pick<TurnRow, 'state' | 'isInLine' | 'waitsForPerson'>): Exclude<AnswerState, 'answered'> {
  if (isInLine) return 'in_line'
  if (waitsForPerson) return 'waits'
  switch (state) {
    case 'paused':
      return 'held'
    case 'canceled':
      return 'stopped'
    case 'failed':
    case 'overdue':
    // it ended without an answer
    case 'done':
      return 'failed'
    default:
      return 'works'
  }
}

/** Only the last message, when its answer has failed, and when nobody has to look first whether something happened. */
export const mayTryAgain = (turn: TurnRow, { turns, state }: Pick<ConversationRow, 'turns' | 'state'>): boolean => stateOf(turn) === 'failed' && turn.number === turns && state === 'open' && turn.errorCode !== 'action_unknown'
