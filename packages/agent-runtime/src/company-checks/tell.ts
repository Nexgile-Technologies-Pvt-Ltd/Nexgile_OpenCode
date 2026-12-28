/** The operators hear that a server of the company does not answer as it should: until it does, nothing goes on, everything waits for a person, or everything goes on unchecked (SAF-7). */
import type { Clock } from '../contracts/index.ts'
import { addTrouble, type Store } from '../store/index.ts'
import type { AwayRule } from './area-checks.ts'
import type { CheckServer, NoAnswer } from './servers.ts'

export const AWAY_TROUBLE = 'check.away'
/** They hear of the same server once in this time. */
const TELL_AGAIN_MS = 10 * 60_000

const WHY: Readonly<Record<string, string>> = {
  timeout: 'It did not answer in time.',
  certificate: 'Its certificate is not trusted here.',
  handshake: 'No encrypted connection came about.',
  proxy: 'The proxy did not let the request through.',
  connection: 'Nothing answers at its address.',
  too_large: 'What it had to look at has more than 4 MB, and so much is not sent.',
  answer_too_large: 'Its answer has more than 1 MB.',
  wrong_answer: 'Its answer is not as it is described.',
  http_401: 'It refused the request with 401: the secret here is not the one that it knows.',
  http_403: 'It refused the request with 403.',
}
const THEN: Readonly<Record<AwayRule, string>> = {
  stop: 'Until it answers, nothing goes on that it has to look at.',
  ask: 'Until it answers, a person decides about everything that it has to look at.',
  go_on: 'Until it answers, everything goes on without it, and the record says so.',
}
const THEN_TOO_LARGE: Readonly<Record<AwayRule, string>> = {
  stop: 'So it does not go on.',
  ask: 'So a person decides about it.',
  go_on: 'So it goes on without the check, and the record says so.',
}

export interface TellParts {
  store: Pick<Store, 'inArea'>
  clock: Pick<Clock, 'now'>
  log: { warn(event: string, details: Record<string, string | number | null>): void }
}

export function tellsOfAway({ store, clock, log }: TellParts, awayOf: (areaId: string, id: string) => AwayRule): (areaId: string, server: CheckServer, why: NoAnswer) => void {
  const told = new Map<string, number>()
  return (areaId, { id, name }, { code, problem }) => {
    log.warn('company_check_away', { area: areaId, check: id, why: code, problem })
    const at = clock.now()
    const key = `${areaId}/${id}`
    if (at.getTime() - (told.get(key) ?? -Infinity) < TELL_AGAIN_MS) return
    told.set(key, at.getTime())
    const status = /^http_(\d+)$/.exec(code)?.[1]
    const why = WHY[code] ?? (status ? `It answered with the status ${status}, and not with 200.` : 'The request did not reach it.')
    const message = `The check "${name}" cannot be asked. ${why}${problem ? ` ${problem}` : ''} ${(code === 'too_large' ? THEN_TOO_LARGE : THEN)[awayOf(areaId, id)]}`
    void store.inArea(areaId, (tx) => addTrouble(tx, { code: AWAY_TROUBLE, about: { check: id }, message, at }), 'checks.away').catch((err: unknown) => {
      told.delete(key)
      log.warn('operators_not_told', { code: AWAY_TROUBLE, check: id, why: err instanceof Error ? err.name : 'unknown error' })
    })
  }
}
