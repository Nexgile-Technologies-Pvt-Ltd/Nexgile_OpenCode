/** The operators hear that a server of the company does not answer as it should: until it does, nothing goes on, everything waits for a person, or everything goes on unchecked (SAF-7). */
import type { Clock } from '../contracts/index.ts'
import { addTrouble, deleteTrouble, type Store } from '../store/index.ts'
import type { AwayRule } from './area-checks.ts'
import { isCloudKind } from './clouds/servers.ts'
import type { CheckServer, NoAnswer } from './servers.ts'

export const AWAY_TROUBLE = 'check.away'
/** They hear of the same server once in this time. */
const TELL_AGAIN_MS = 10 * 60_000

const WHY: Readonly<Record<string, string>> = {
  timeout: 'It did not answer in time.',
  certificate: 'Its certificate is not trusted here.',
  handshake: 'No encrypted connection came about.',
  proxy: 'The proxy did not let the request through.',
  host_refused: 'Its host is not among those that the settings of this installation let the Runtime call ("network.only").',
  connection: 'Nothing answers at its address.',
  too_large: 'What it had to look at has more than 4 MB, and so much is not sent.',
  answer_too_large: 'Its answer has more than 1 MB.',
  wrong_answer: 'Its answer is not as it is described.',
  http_401: 'It refused the request with 401: the secret here is not the one that it knows.',
  http_403: 'It refused the request with 403.',
}
/** Of the service of a cloud, where the same status has another reason. */
const WHY_CLOUD: Readonly<Record<string, string>> = {
  too_large: 'What it had to look at has more than a million characters, and so much is not sent.',
  not_allowed: 'Nothing was sent to it.',
  partial: 'It did not look at everything, and says so.',
  half: 'It answered for a part of the text and failed with the rest, twice.',
  no_access: 'The Runtime has no access to it.',
  http_400: 'It refused the request with 400: look at its version, its lists and its names in the settings.',
  http_401: 'It refused the request with 401: it does not know the key or the identity of the Runtime.',
  http_403: 'It refused the request with 403: the identity of the Runtime has no right to use it.',
  http_404: 'It answered with 404: there is nothing with this name at its address.',
  http_429: 'It answered with 429: it gets more requests than it was ordered for.',
}
/** `kind`: of the server. For the operators, and for whoever tries it. */
export function whyAway(kind: CheckServer['kind'], { code, problem }: Pick<NoAnswer, 'code' | 'problem'>): string {
  const status = /^http_(\d+)$/.exec(code)?.[1]
  const why = (isCloudKind(kind) ? WHY_CLOUD[code] : undefined) ?? WHY[code] ?? (status ? `It answered with the status ${status}, and not with 200.` : 'The request did not reach it.')
  return problem ? `${why} ${problem}` : why
}

const THEN: Readonly<Record<AwayRule, string>> = {
  stop: 'Until it answers, nothing goes on that it has to look at.',
  ask: 'Until it answers, a person decides about everything that it has to look at.',
  go_on: 'Until it answers, everything goes on without it, and the record says so.',
}
/** The same text gets the same answer the next time too. */
const NEVER_BETTER = new Set(['too_large', 'partial'])
const THEN_NOT_AT_ALL: Readonly<Record<AwayRule, string>> = {
  stop: 'So it does not go on.',
  ask: 'So a person decides about it.',
  go_on: 'So it goes on without the check, and the record says so.',
}

export interface TellParts {
  store: Pick<Store, 'inArea'>
  clock: Pick<Clock, 'now'>
  log: { warn(event: string, details: Record<string, string | number | null>): void }
}

export interface TellsOfAway {
  onAway(areaId: string, server: CheckServer, why: NoAnswer): void
  /** It has answered: what was said of it is over. */
  onAnswer(areaId: string, server: Pick<CheckServer, 'id'>): void
}

export function tellsOfAway({ store, clock, log }: TellParts, awayOf: (areaId: string, id: string) => AwayRule): TellsOfAway {
  const told = new Map<string, number>()
  /** Servers of which this program knows that they answer. At the first answer after a start, the program before it may have said that one is away. */
  const well = new Set<string>()
  const onAway: TellsOfAway['onAway'] = (areaId, { id, name, kind }, { code, problem }) => {
    log.warn('company_check_away', { area: areaId, check: id, why: code, problem })
    const at = clock.now()
    // a text that it will never look at has an entry of its own: that it answers the next one is nothing against it
    const about = { check: id, ...(NEVER_BETTER.has(code) && { why: code }) }
    const key = [areaId, ...Object.values(about)].join('/')
    if (!NEVER_BETTER.has(code)) well.delete(key)
    if (at.getTime() - (told.get(key) ?? -Infinity) < TELL_AGAIN_MS) return
    told.set(key, at.getTime())
    const message = `The check "${name}" cannot be asked. ${whyAway(kind, { code, problem })} ${(NEVER_BETTER.has(code) ? THEN_NOT_AT_ALL : THEN)[awayOf(areaId, id)]}`
    void store.inArea(areaId, (tx) => addTrouble(tx, { code: AWAY_TROUBLE, about, message, at }), 'checks.away').catch((err: unknown) => {
      told.delete(key)
      log.warn('operators_not_told', { code: AWAY_TROUBLE, check: id, why: err instanceof Error ? err.name : 'unknown error' })
    })
  }
  return {
    onAway,
    onAnswer(areaId, { id }) {
      const key = `${areaId}/${id}`
      if (well.has(key)) return
      well.add(key)
      told.delete(key)
      void store.inArea(areaId, (tx) => deleteTrouble(tx, { code: AWAY_TROUBLE, about: { check: id } }), 'checks.back').catch(() => well.delete(key))
    },
  }
}
