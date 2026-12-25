/**
 * Why a call over HTTP gave no usable answer, on its way to an outcome. Its message holds no
 * value of an input and no secret. What the other side wrote stands in it only as its words for a refusal: the gateway looks at them before
 * anybody reads them.
 */
import type { ToolOutcome } from '../contracts/index.ts'

/**
 * - `refused`: the system answered no, and nothing was changed
 * - `not_sent`: the call never reached the system
 * - `not_known`: the call left, and whether it did something is open
 * - `unusable`: the system answered, and only its answer cannot be used. A read gives nothing then, and a write may have happened.
 */
export type FailureKind = 'refused' | 'not_sent' | 'not_known' | 'unusable'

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

export function outcomeOf({ kind, code, message }: CallFailure, call: 'read' | 'write'): ToolOutcome {
  if (kind !== 'unusable') return { kind, code, message }
  return { kind: call === 'read' ? 'refused' : 'not_known', code, message }
}

/** No connection came about: no address for the name, nobody who listens, no way through the network. */
const NOT_REACHED = /^(ECONNREFUSED|ConnectionRefused|ENOTFOUND|EAI_\w+|EHOSTUNREACH|ENETUNREACH|EADDRNOTAVAIL|FailedToOpenSocket)$/
/** The certificate is looked at before anything of the call is sent. */
const NOT_TRUSTED = /CERT|SELF_SIGNED|UNABLE_TO_(GET|VERIFY)|HOSTNAME_MISMATCH/

/** What a `fetch` that rejected says about the call. Whatever is not proven to have stayed here may have arrived. */
export function networkFailure(error: unknown, system: string): CallFailure {
  const code = codeOf(error)
  if (NOT_REACHED.test(code)) return new CallFailure('not_sent', 'not_reachable', `${system} cannot be reached (${code}).`, true)
  if (NOT_TRUSTED.test(code)) return new CallFailure('not_sent', 'not_trusted', `The certificate of ${system} is not trusted (${code}). For a company's own certificate authority, add its certificate to the settings of the network.`)
  return new CallFailure('not_known', 'connection_lost', `The connection to ${system} broke before the answer was there.`, true)
}

function codeOf(error: unknown): string {
  for (let at = error; typeof at === 'object' && at !== null; at = (at as { cause?: unknown }).cause) {
    const { code } = at as { code?: unknown }
    if (typeof code === 'string' && /^\w{1,60}$/.test(code)) return code
  }
  return ''
}
