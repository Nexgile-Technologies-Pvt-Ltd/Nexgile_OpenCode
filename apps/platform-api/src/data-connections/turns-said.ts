/** ACR-9 (#2464): what whoever asked reads when the turn of a question did not come. */
import type { DataReason } from '@nexgile/platform-client'
import type { ConnectionRow } from './store.ts'
import type { NoTurn } from './turns.ts'

/** On top of the limit of time of a question: the source may take a moment to end it. */
const LATE_MS = 5_000
/** So long a source goes on with a question at most when nobody is there any more. */
export const longestOf = ({ limits }: Pick<ConnectionRow, 'limits'>): number => limits.seconds * 1_000 + LATE_MS

export const CHANGED = 'The connection or your right to ask it was changed while the question ran, so its rows are not given.'
const clockOf = (at: number): string => `${new Date(at).toISOString().slice(11, 16)} UTC`

export interface NotAsked {
  state: 'refused' | 'over_limit' | 'failed' | 'stopped'
  reason: DataReason
  message: string
}
export function whyNoTurn({ why, until, since }: NoTurn): NotAsked {
  const then = until === null ? '' : clockOf(until)
  switch (why) {
    case 'away':
      return { state: 'failed', reason: 'not_reachable', message: `This source has given no answer since ${clockOf(since ?? 0)}, so it was not asked again. One question tries it every half a minute. Ask once more in a minute.` }
    case 'hour':
      return { state: 'over_limit', reason: 'hour', message: `All questions to this source together have used up what it may work in an hour. It was not asked. There is room again at about ${then}. Whoever looks after the connection can raise the limit under Settings, Databases.` }
    case 'people_only':
      return { state: 'over_limit', reason: 'people_only', message: `At this hour only people may ask this source, and this is the question of a program. It was not asked. Programs can ask it from ${then} on.` }
    case 'late':
      return { state: 'refused', reason: 'too_many_at_once', message: 'Many are asking this source at the moment, and the turn of this question did not come. It was not asked. Ask once more in a few minutes.' }
    case 'gone':
      return { state: 'stopped', reason: 'stopped', message: CHANGED }
  }
}
