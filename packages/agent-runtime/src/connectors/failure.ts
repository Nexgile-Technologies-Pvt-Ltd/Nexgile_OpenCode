/**
 * Why a call over HTTP gave no usable answer, on its way to an outcome. Its message holds no
 * value of an input and no secret. What the other side wrote stands in it only as its words for a refusal: the gateway looks at them before
 * anybody reads them.
 */
import { isBusy, type ToolOutcome } from '../contracts/index.ts'
import { overProxy } from '../http/addresses.ts'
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

export function outcomeOf({ kind, code, message, waitMs }: CallFailure, call: 'read' | 'write'): ToolOutcome {
  // only a function that has looked says so of a call that went out in time
  if (kind === 'not_known' && code === 'timeout' && waitMs !== null) return { kind, code, message, clearInMs: waitMs }
  if (kind !== 'unusable') return { kind, code, message }
  return { kind: call === 'read' ? 'refused' : 'not_known', code, message }
}

/** No connection came about: no address for the name, nobody who listens, no way through the network, or this program may open no more files. */
const NOT_REACHED = /^(EMFILE|ENFILE|ENOBUFS|ECONNREFUSED|ConnectionRefused|ENOTFOUND|EAI_\w+|EHOSTUNREACH|ENETUNREACH|EADDRNOTAVAIL|FailedToOpenSocket)$/
/** The certificate is looked at before anything of the call is sent. */
const NOT_TRUSTED = /CERT|SELF_SIGNED|UNABLE_TO_(GET|VERIFY)|HOSTNAME_MISMATCH/

/** What a `fetch` that rejected says about the call. Whatever is not proven to have stayed here may have arrived. */
export function networkFailure(error: unknown, system: string): CallFailure {
  const code = codeOf(error)
  if (NOT_REACHED.test(code)) return new CallFailure('not_sent', 'not_reachable', `${system} cannot be reached (${code}).`, true)
  if (NOT_TRUSTED.test(code)) return new CallFailure('not_sent', 'not_trusted', `The certificate of ${system} is not trusted (${code}). For a company's own certificate authority, add its certificate to the settings of the network.`)
  // the way through a proxy is opened before anything of the call is sent
  if (code === 'ERR_PROXY_TUNNEL') return noTunnel(error, system)
  return new CallFailure('not_known', 'connection_lost', `The connection to ${system} broke before the answer was there.`, true)
}

/** Each service takes a small difference between two clocks. Above this, a signature may be too old or not valid yet. */
const CLOCKS_DIFFER_S = 45

/** For a sign-in that holds only for a moment, after a no: whether the time is the reason. Empty when it is not. `at`: when the call left. */
export function clockWords(headers: Headers, at: Date): string {
  const seconds = Math.round((at.getTime() - Date.parse(headers.get('date') ?? '')) / 1000)
  if (!(Math.abs(seconds) > CLOCKS_DIFFER_S)) return ''
  const minutes = Math.round(Math.abs(seconds) / 60)
  return ` The clock of the Runtime is about ${minutes <= 1 ? 'a minute' : minutes < 120 ? `${minutes} minutes` : `${Math.round(minutes / 60)} hours`} ${seconds > 0 ? 'ahead' : 'behind'}, and this sign-in holds only for a moment. Set the clock of the machine right.`
}

function noTunnel(error: unknown, system: string): CallFailure {
  const status = /tunnel: (\d{3})\b/.exec(error instanceof Error ? error.message : '')?.[1]
  if (status === '407') return proxyRefused((error as { headers?: unknown }).headers, system)
  return noWay(status, system)
}

/** Whoever adds an address does it while the call waits, so it is worth another attempt. */
const noWay = (status: string | undefined, system: string): CallFailure =>
  new CallFailure('not_sent', 'not_reachable', `The proxy opens no way to ${system}${status === undefined ? '' : ` (HTTP ${status})`}.${status === '403' ? ' Its address has to stand on the list of what this Runtime may reach.' : ''}`, true)

/**
 * The gateway in front of a Runtime that Nexgile runs answers a call without encryption in the place of the system, and says so in a header. Without this, a person would look for
 * a right of the account in the system, which never heard of the call. Null: the system itself answered.
 */
export function notLetOut({ status, headers, url }: Pick<Response, 'status' | 'headers' | 'url'>, system: string): CallFailure | null {
  if (status !== 403 || !headers.has('x-nexgile-egress-reason')) return null
  const at = URL.parse(url)
  // through a tunnel it can only be the system that writes this
  return at?.protocol === 'http:' && overProxy(at) ? noWay('403', system) : null
}

/** Many proxies of companies take only the sign-in of a Windows machine, which no other login makes good. */
export function proxyRefused(headers: unknown, system: string): CallFailure {
  const ways = (headers instanceof Headers && headers.get('proxy-authenticate')) || 'Basic'
  const others = ['Negotiate', 'Kerberos', 'NTLM', 'Digest'].filter((way) => new RegExp(`\\b${way}\\b`, 'i').test(ways))
  const why = others.length === 0 || /\bbasic\b/i.test(ways)
    ? 'does not accept the login of the Runtime.'
    : `takes only a login with ${others.join(' or ')}. The Runtime has a name with a password (Basic). Ask for that way, or for a rule that lets this machine through without a login.`
  return new CallFailure('not_sent', 'proxy_refused', `The proxy on the way to ${system} ${why}`)
}

function codeOf(error: unknown): string {
  for (let at = error; typeof at === 'object' && at !== null; at = (at as { cause?: unknown }).cause) {
    const { code } = at as { code?: unknown }
    if (typeof code === 'string' && /^\w{1,60}$/.test(code)) return code
  }
  return ''
}
