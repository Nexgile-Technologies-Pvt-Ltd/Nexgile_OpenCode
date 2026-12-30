/** How a connection stands, in one word for the list: what the last test found, and what somebody has to do about it soon. */
import type { TextKey } from '../i18n/index.ts'
import { stateOf as stateOfReady } from '../systems/state.ts'
import type { PillTone } from '../ui/Pill.tsx'
import type { Listed } from './kinds.ts'

const DAY = 86_400_000
/** From then on somebody should do something. The Runtime tells the operators at about the same time. */
export const SOON_DAYS = 14

export interface Standing {
  /** `info`: somebody has to do something, and nothing is broken. */
  tone: PillTone
  words: TextKey
  count?: number
}

/** Which question has the wrong answer says more than the code of the failure: where to look. */
const WRONG = { reached: 'connect.state.away', certificate: 'connect.state.certificate', sign_in: 'connect.state.refused', can_read: 'connect.state.cannotRead', no_write: 'connect.state.mayWrite' } as const satisfies Record<string, TextKey>

/** When the first of its secrets ends. Of a certificate, the Runtime has read its last day. */
export function endOf({ secret, functionSecrets, eventSecret }: Pick<Listed, 'secret' | 'functionSecrets' | 'eventSecret'>): number | null {
  const ends = [secret, eventSecret, ...functionSecrets].flatMap((one) => (one?.kept?.endsAt ? [Date.parse(one.kept.endsAt)] : []))
  return ends.length === 0 ? null : Math.min(...ends)
}

const lacksSecret = ({ secret, functionSecrets }: Pick<Listed, 'secret' | 'functionSecrets'>): boolean => [secret, ...functionSecrets].some((one) => (one?.source === 'named' && one.named?.isGiven === false) || (one?.source === 'stored' && one.kept === null))

/** Whole days until then: 0 is today, and less than that is over. */
export const daysUntil = (end: number, now: number): number => Math.floor((end - now) / DAY)

export function standingOf(one: Listed, now: number): Standing {
  const { pausedAt, ready, lastTest = null, isOfPeople } = one
  if (pausedAt !== null) return { tone: 'none', words: 'connect.state.paused' }
  const account = ready ? stateOfReady({ pausedAt, ready }) : null
  // without a consent there is nothing that could have ended: the system does not take the key
  if (account === 'over' && ready!.account === null) return { tone: 'bad', words: 'connect.state.refused' }
  if (account === 'over' || account === 'taken_back') return { tone: 'bad', words: account === 'over' ? 'connect.state.over' : 'connect.state.takenBack' }
  if (account === 'waits' && ready!.way === 'area') return { tone: 'info', words: 'connect.state.noAccount' }
  if (lacksSecret(one)) return { tone: 'info', words: 'connect.state.noSecret' }
  const end = endOf(one)
  const days = end === null ? null : daysUntil(end, now)
  if (end !== null && end <= now) return { tone: 'bad', words: 'connect.state.ended' }
  if (lastTest !== null && !lastTest.ok) return { tone: 'bad', words: lastTest.question ? WRONG[lastTest.question] : 'connect.state.wrong' }
  if (days !== null && days < SOON_DAYS) return days === 0 ? { tone: 'info', words: 'connect.state.endsToday' } : { tone: 'info', words: 'connect.state.ends', count: days }
  if (account === 'lacks') return { tone: 'bad', words: 'connect.state.lacks' }
  if (lastTest !== null) return { tone: 'good', words: 'connect.state.answers' }
  if (account === 'ready') return { tone: 'good', words: 'connect.state.answers' }
  if (account === 'problem') return { tone: 'bad', words: 'connect.state.wrong' }
  return isOfPeople ? { tone: 'none', words: 'connect.state.people' } : { tone: 'none', words: 'connect.state.untested' }
}
