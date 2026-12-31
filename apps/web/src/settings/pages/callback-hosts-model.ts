/**
 * The hosts that hear of the changes of threads (DOR-2, `docs/cloud/api-threads.md`) on the page of API tokens, apart from React so that it
 * can be tested alone: what a change is called, what its address answered, and the words for a refusal.
 *
 * The states and the names of fields are shown as the API writes them (`working → needs_you`): whoever reads this list compares it with
 * what the receiver got.
 */
import { COWORK_THREAD_API_LIMITS, type CallbackHost, type CallbackProblem, type CoworkThreadCall } from '@nexgile/platform-client'
import { invalidFields, reasonOf } from '../../shell/errors'
import { settingsProblem, type SettingsProblem } from '../settings-errors'

export type HostCall = CallbackHost['calls'][number]
type Try = CoworkThreadCall['tries'][number]
interface Words {
  key: string
  values?: Record<string, string | number>
}

const NO_ANSWER: Readonly<Record<CallbackProblem, string>> = {
  timeout: 'web.settings.apiTokens.hosts.noAnswer.timeout',
  not_reached: 'web.settings.apiTokens.hosts.noAnswer.notReached',
  address_refused: 'web.settings.apiTokens.hosts.noAnswer.addressRefused',
  redirect: 'web.settings.apiTokens.hosts.noAnswer.redirect',
}
/** While the page is open: what was sent since. */
export const CALLS_REFRESH_MS = 15_000

/** `working → needs_you`; without a new state, what else changed: `working: pullRequest, report`. */
export const changeOf = ({ from, to, changed }: Pick<HostCall, 'from' | 'to' | 'changed'>): string => (from === to ? `${to}: ${changed.join(', ')}` : `${from} → ${to}`)

/** What came back at one try: the status, or why there was none. */
const answered = ({ status, problem }: Try): string | Words => (status !== null ? String(status) : { key: NO_ANSWER[problem ?? 'not_reached'] })

/** Between two times, in words that fit into a cell: `10 s`, `5 min`, `3 h`. */
function gap(from: string, to: string): Words {
  const seconds = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 1000))
  if (seconds < 60) return { key: 'web.settings.apiTokens.hosts.gap.seconds', values: { count: seconds } }
  if (seconds < 3600) return { key: 'web.settings.apiTokens.hosts.gap.minutes', values: { count: Math.round(seconds / 60) } }
  return { key: 'web.settings.apiTokens.hosts.gap.hours', values: { count: Math.round(seconds / 3600) } }
}

/**
 * What the address answered, with every value in words: `200`; `500, again after 10 s: 200`; `500, 4 tries in 6 min: 200`; `500, next try at 14:05`;
 * `500, given up after 31 tries`. `say`: the texts; `at`: a time of the day.
 */
export function answerOf(call: Pick<HostCall, 'state' | 'tries' | 'nextTryAt'>, say: (key: string, values?: Record<string, string | number>) => string, at: (iso: string) => string): string {
  const text = (words: string | Words) => (typeof words === 'string' ? words : say(words.key, words.values))
  const [first, last] = [call.tries[0], call.tries.at(-1)]
  if (!first || !last) return say(call.state === 'waiting' ? 'web.settings.apiTokens.hosts.notYet' : 'web.settings.apiTokens.hosts.notSent')
  const answer = text(answered(last))
  if (call.state === 'taken') {
    if (call.tries.length === 1) return answer
    const values = { first: text(answered(first)), gap: text(gap(first.at, last.at)), last: answer }
    return call.tries.length === 2 ? say('web.settings.apiTokens.hosts.again', values) : say('web.settings.apiTokens.hosts.tries', { ...values, count: call.tries.length })
  }
  if (call.state === 'waiting') return call.nextTryAt ? say('web.settings.apiTokens.hosts.nextTry', { answer, time: at(call.nextTryAt) }) : answer
  return say('web.settings.apiTokens.hosts.givenUp', { answer, count: call.tries.length })
}

/** The words for a host that was not allowed: `host` is what was typed. `field`: they stand under it. */
export function hostProblem(error: unknown, host: string): SettingsProblem & { field?: boolean } {
  const reason = reasonOf(error)
  if (reason === 'host_there') return { key: 'web.settings.apiTokens.hosts.problem.there', values: { host }, field: true }
  if (reason === 'too_many_hosts') return { key: 'web.settings.apiTokens.hosts.problem.tooMany', values: { max: COWORK_THREAD_API_LIMITS.callbackHosts }, field: true }
  if (invalidFields(error).includes('host')) return { key: 'web.settings.apiTokens.hosts.problem.host', field: true }
  return settingsProblem(error)
}
