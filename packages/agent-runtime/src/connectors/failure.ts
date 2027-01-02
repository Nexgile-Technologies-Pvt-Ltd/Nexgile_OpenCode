/**
 * Why a call over HTTP gave no usable answer, on its way to an outcome. Its message holds no
 * value of an input and no secret. What the other side wrote stands in it only as its words for a refusal: the gateway looks at them before
 * anybody reads them.
 */
import { isBusy, type ToolOutcome } from '../contracts/index.ts'
import { overProxy } from '../http/addresses.ts'
import { type Broken, hostRefused, noWay, whyBroken, whyProxyRefused } from '../http/broken.ts'
import { SecretUnreadable } from '../secrets/unreadable.ts'
import { isAway } from '../store/errors.ts'

/**
 * - `refused`: the system answered no, and nothing was changed
 * - `not_sent`: the call never reached the system
 * - `not_known`: the call left, and whether it did something is open
 * - `unusable`: the system answered, and only its answer cannot be used. A read gives nothing then, and a write may have happened.
 */
export type FailureKind = 'refused' | 'not_sent' | 'not_known' | 'unusable'

/** The code when a person has to connect their own account (again) before anything can leave for them. */
export const NO_PERSON_ACCESS = 'no_person_access'

/** The code when the system, or the service that gives access to it, does not take the sign-in of the connection. */
export const SIGN_IN_NEEDED = 'sign_in_needed'

/** The code when the record has another version than `ToolCall.expectVersion`. */
export const VERSION_CHANGED = 'version_changed'

/** The settings or the secret of the connection cannot be read now, and in a moment they can. The gateway does not take it for an answer. */
export const SETTINGS_AWAY = 'settings_away'

/**
 * Why the settings or the secret of a connection cannot be read: the database or the key service is away, or it is a mistake that somebody has to put right.
 * Where the secret should be stays out of the message, and stands in the trouble that the operators see. `what`: what was read, in words.
 */
export function whyNoSettings(error: unknown, connection: string, what = 'The settings or the secret'): { code: 'settings_away' | 'no_settings'; message: string; mayPass: boolean } {
  const mayPass = isAway(error) || (error instanceof SecretUnreadable && error.code === 'away')
  if (error instanceof SecretUnreadable && error.code === 'not_there') return { code: 'no_settings', message: `The connection "${connection}" has no secret yet: nobody has stored one, or its place is empty.`, mayPass }
  return { code: mayPass ? SETTINGS_AWAY : 'no_settings', message: `${what} of the connection "${connection}" cannot be read at the moment.`, mayPass }
}

export class CallFailure extends Error {
  constructor(
    readonly kind: FailureKind,
    readonly code: string,
    message: string,
    /** The same read can work in a moment: the network, a restart, too many calls. */
    readonly mayPass = false,
    /** How long the system asks to wait before that. */
    readonly waitMs: number | null = null,
    /** `restsOn` of the outcome, with the code `VERSION_CHANGED`. */
    readonly restsOn: readonly string[] | null = null,
  ) {
    // it may begin with the name of the system, which stands in the middle of other sentences
    super(message.charAt(0).toUpperCase() + message.slice(1))
    this.name = 'CallFailure'
  }
}

/**
 * Whether a write that was called may go once more, in the same call. Only the ledger repeats what may have happened. But a system that takes
 * no more calls for now has done nothing, and one that knows our key would tell the same write from a new one all the same. The second one may
 * not even have left.
 */
export const mayWriteAgain = ({ kind, code }: CallFailure, hasKey: boolean): boolean => hasKey && (isBusy(code) || kind === 'not_sent')

export function outcomeOf({ kind, code, message, waitMs, restsOn }: CallFailure, call: 'read' | 'write'): ToolOutcome {
  // only a function that has looked says so of a call that went out in time
  if (kind === 'not_known' && code === 'timeout' && waitMs !== null) return { kind, code, message, clearInMs: waitMs }
  if (kind !== 'unusable') return { kind, code, message, ...(kind === 'refused' && restsOn !== null && { restsOn }) }
  return { kind: call === 'read' ? 'refused' : 'not_known', code, message }
}

/** What a `fetch` that rejected says about the call. */
export const networkFailure = (error: unknown, system: string): CallFailure => failureOf(whyBroken(error, system))

/** The settings of the Runtime do not let it call this host, for a line that is not opened by its `fetch`. */
export const notNamed = (host: string, system: string): CallFailure => failureOf(hostRefused(system, host))

/** What the proxy of the Runtime says when it does not take its login. */
export const proxyRefused = (headers: unknown, system: string): CallFailure => failureOf(whyProxyRefused(headers, system))

const failureOf = ({ kind, code, message, mayPass }: Broken): CallFailure => new CallFailure(kind, code, message, mayPass)

/** Each service takes a small difference between two clocks. Above this, a signature may be too old or not valid yet. */
const CLOCKS_DIFFER_S = 45

/** For a sign-in that holds only for a moment, after a no: whether the time is the reason. Empty when it is not. `at`: when the call left. */
export function clockWords(headers: Headers, at: Date): string {
  const seconds = Math.round((at.getTime() - Date.parse(headers.get('date') ?? '')) / 1000)
  if (!(Math.abs(seconds) > CLOCKS_DIFFER_S)) return ''
  const minutes = Math.round(Math.abs(seconds) / 60)
  return ` The clock of the Runtime is about ${minutes <= 1 ? 'a minute' : minutes < 120 ? `${minutes} minutes` : `${Math.round(minutes / 60)} hours`} ${seconds > 0 ? 'ahead' : 'behind'}, and this sign-in holds only for a moment. Set the clock of the machine right.`
}

/**
 * The gateway in front of a Runtime that Nexgile runs answers a call without encryption in the place of the system, and says so in a header. Without this, a person would look for
 * a right of the account in the system, which never heard of the call. Null: the system itself answered.
 */
export function notLetOut({ status, headers, url }: Pick<Response, 'status' | 'headers' | 'url'>, system: string): CallFailure | null {
  if (status !== 403 || !headers.has('x-nexgile-egress-reason')) return null
  const at = URL.parse(url)
  // through a tunnel it can only be the system that writes this
  return at?.protocol === 'http:' && overProxy(at) ? failureOf(noWay('403', system)) : null
}
