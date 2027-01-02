/**
 * For whatever reads a part of a page. When nobody was reached, it is read again without a press as soon as somebody answers. A laptop that wakes up in the morning has its page some
 * seconds before its network, and a page that stays as it is then says "Can't reach the server" above the numbers of yesterday until somebody presses Retry. A service that answered
 * "no", or with a fault of its own, is not asked again by this, nor is a reading that took too long: it may be the slow one.
 */
import { useAnsweredAgain } from '../specs/hooks/use-comes-back'
import { isUnanswered } from './errors'

const NOBODY_ANSWERED = { unanswered: true }

/** `again` only reads, and leaves the words that stand there until its answer is there. `error`: of the last time, null when there is none. */
export function useAsksAgain(error: unknown, again: () => void): void {
  useAnsweredAgain(error !== null && isUnanswered(error) ? NOBODY_ANSWERED : null, again)
}
