/**
 * The way to the threads in the cloud: with a token of the environment straight to the API for threads (docs/cloud/api-threads.md), as on a build
 * server, and otherwise through the engine of this computer, which has the person's sign-in. What is asked and answered is the same on both.
 */
import type { PlatformClient } from '@nexgile/platform-client'
import type { PlatformApiError } from '@nexgile/platform-client/errors'
import type { RouteInput, RouteOutput } from '@nexgile/platform-client'
import type { COWORK_THREAD_ROUTES } from '@nexgile/platform-client/schemas/cowork-threads-api'
import { parseCloudAddress } from '@nexgile/shared/cloud/config'
import type { CloudThreadRoute, CloudThreadsAnswer, CloudThreadsCall, CloudThreadsRefusal } from '@nexgile/shared/cloud/threads'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { UsageError } from '../args'
import { EngineGoneError } from '../engine/connection'
import { FailedError } from '../exit-codes'
import type { Here } from '../here'
import { clean } from '../screen/text'

type RouteOf<K extends CloudThreadRoute> = (typeof COWORK_THREAD_ROUTES)[K]
export type Input<K extends CloudThreadRoute> = RouteInput<RouteOf<K>>
export type Out<K extends CloudThreadRoute> = RouteOutput<RouteOf<K>>

export interface CloudClient {
  /** A person is signed in. A token is none, and may not say yes in the name of one. */
  isPerson: boolean
  /** `key`: the same one twice does the thing once, so that it can be asked again after a cut line. */
  call<K extends CloudThreadRoute>(route: K, input: Input<K>, key?: string): Promise<Out<K>>
}

/** Nothing answered. What was asked for may have happened. */
export class CloudAwayError extends FailedError {
  constructor(readonly host: string, readonly retryAfterSeconds?: number) {
    super(`${host} does not answer.`)
    this.name = 'CloudAwayError'
  }
}

/** The platform said no. */
export class CloudRefusedError extends FailedError {
  constructor(message: string, readonly refusal: Pick<CloudThreadsRefusal, 'status' | 'code' | 'details'>) {
    super(message)
    this.name = 'CloudRefusedError'
  }
}

/** This computer has no sign-in that may do this. */
export class NotSignedInError extends FailedError {}

const THREADS = {
  again: (host: string) => `The sign-in of this computer at ${host} is older than these commands, so it does not allow threads. nexgile login cloud asks you once more.`,
  notOffered: (host: string) => `${host} does not let the terminal start threads, or not yet. Whoever looks after it can switch it on.`,
}

export const hostOf = (address: string): string => URL.parse(address)?.host ?? clean(address)

/** The fields that a 4xx names, as `patch: must be …`. */
function fieldsOf(details: unknown): string[] {
  if (!Array.isArray(details)) return []
  return details.flatMap((one: unknown) => {
    if (typeof one !== 'object' || one === null) return []
    const { path, message } = one as { path?: unknown; message?: unknown }
    return typeof path === 'string' && typeof message === 'string' ? [clean(`${path.replace(/^(body|query|params)\./, '')}: ${message}`)] : []
  }).slice(0, 5)
}

/** The rights that a 403 says a token lacks, such as `threads:write`. */
function scopesOf(details: unknown): string[] {
  const scopes = typeof details === 'object' && details !== null ? (details as { requiredScopes?: unknown }).requiredScopes : undefined
  const names = Array.isArray(scopes) ? scopes.filter((one) => typeof one === 'string').slice(0, 5).map(clean) : []
  return names.length > 0 ? [`It needs ${names.join(' and ')}.`] : []
}

export function refused(host: string, route: string, { status, code, message, details, requestId, retryAfterSeconds }: CloudThreadsRefusal): Error {
  if (status === 429 || status >= 500) return new CloudAwayError(host, retryAfterSeconds)
  // The client itself compares what goes out with the API: there is no status then, and its words speak of a schema
  const said = status === 0 && code === 'validation_failed' ? 'This cannot be sent' : clean(message).replace(`${route}: `, '').trim()
  const sentence = said === '' ? `${host} refused this (${status}).` : /[.!?]$/.test(said) ? said : `${said}.`
  return new CloudRefusedError([`${sentence[0]!.toUpperCase()}${sentence.slice(1)}`, ...fieldsOf(details), ...scopesOf(details), ...(requestId && status === 403 ? [`(${clean(requestId)})`] : [])].join(' '), { status, code, details })
}

/** Turns an answer of the engine into the value or an error with words for a person. `words`: of a sign-in that lacks this, and of a cloud that does not have it. */
export function valueOf(route: string, answer: CloudThreadsAnswer, words: { again(host: string): string; notOffered(host: string): string } = THREADS): unknown {
  const host = answer.address ? hostOf(answer.address) : ''
  switch (answer.state) {
    case 'ok': return answer.value
    case 'refused': throw refused(host, route, answer.refusal)
    case 'unreachable': throw new CloudAwayError(host)
    case 'signed_out': throw new NotSignedInError(host ? `Nobody is signed in at ${host} on this computer any more. nexgile login cloud signs in again.` : 'Nobody is signed in to Nexgile Cloud on this computer. nexgile login cloud <address> signs in.')
    case 'sign_in_again': throw new NotSignedInError(words.again(host))
    case 'not_offered': throw new NotSignedInError(words.notOffered(host))
  }
}

/** Through the engine: no token comes here. */
function throughEngine(here: Here): CloudClient {
  let ready: Promise<void> | null = null
  const open = async () => {
    await here.engine.open()
    await here.engine.useWorkspace(await here.workspaceId())
  }
  return {
    isPerson: true,
    async call<K extends CloudThreadRoute>(route: K, input: Input<K>, key?: string): Promise<Out<K>> {
      ready ??= open()
      await ready
      let answer: CloudThreadsAnswer
      try {
        answer = await here.engine.invoke(RPC_CHANNELS.terminalProgram.CLOUD_THREADS, { route, ...input, ...(key === undefined ? {} : { key }) } satisfies CloudThreadsCall) as CloudThreadsAnswer
      } catch (error) {
        // The desktop app takes the engine's place, or it was ended: the next call finds another one
        if (error instanceof EngineGoneError) throw new CloudAwayError('The engine of this computer')
        throw error
      }
      return valueOf(route, answer) as Out<K>
    },
  }
}

/** Longer than the 50 seconds that a call may wait for a change, and enough for a patch over a slow line. */
const TIMEOUT_MS = 80_000

/** The token of the environment with the address that it is for. Null: there is none, and the sign-in of this computer counts. */
export function tokenOf({ NEXGILE_TOKEN: token, NEXGILE_API: api }: Record<string, string>): { token: string; address: string } | null {
  if (!token) return null
  if (!api) throw new UsageError('NEXGILE_TOKEN is set, but not NEXGILE_API, the address of the app, such as https://app.example.com.')
  const parsed = parseCloudAddress(api.replace(/\/api\/v1\/?$/, ''))
  if (!parsed.ok) throw new UsageError(`NEXGILE_API is no address of Nexgile Cloud. ${parsed.message}`)
  // It goes into a header: a line end that came along from a file would be an error that shows the token
  if (!/^[\x21-\x7e]+$/.test(token)) throw new UsageError('NEXGILE_TOKEN holds something that no token has, such as a space or a line end.')
  return { token, address: parsed.address }
}

/** What a call with a token threw, in words for a person. */
export function refusedToken(address: string, route: string, error: PlatformApiError): Error {
  if (error.code === 'network' || error.code === 'timeout') return new CloudAwayError(hostOf(address))
  if (error.status === 401) return new CloudRefusedError(`${hostOf(address)} does not know the token in NEXGILE_TOKEN, or it is over.`, error)
  return refused(hostOf(address), route, error)
}

function withToken({ token, address }: { token: string; address: string }, fetchFn?: typeof fetch): CloudClient {
  let client: Promise<PlatformClient> | null = null
  const make = async () => (await import('@nexgile/platform-client')).createPlatformClient({ baseUrl: address, auth: { type: 'token', token }, clientName: 'terminal-cloud', timeoutMs: TIMEOUT_MS, ...(fetchFn ? { fetch: fetchFn } : {}) })
  return {
    isPerson: false,
    async call<K extends CloudThreadRoute>(route: K, input: Input<K>, key?: string): Promise<Out<K>> {
      const { PlatformApiError } = await import('@nexgile/platform-client/errors')
      try {
        const asked = (await (client ??= make())).call(route as 'threads.start', input as never, key === undefined ? {} : { idempotencyKey: key })
        return await (asked as Promise<unknown>) as Out<K>
      } catch (error) {
        if (!(error instanceof PlatformApiError)) throw error
        throw refusedToken(address, route, error)
      }
    },
  }
}

export function openCloud(here: Here, env: Record<string, string>, fetchFn?: typeof fetch): CloudClient {
  const token = tokenOf(env)
  return token ? withToken(token, fetchFn) : throughEngine(here)
}

const pause = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms) })

/** Asks again when nothing answered: only for what looks, or what has a key. */
export async function surely<T>(ask: () => Promise<T>, waits: readonly number[] = [500, 2_000, 5_000], isOver: () => boolean = () => false): Promise<T> {
  for (let tries = 0; ; tries++) {
    try {
      return await ask()
    } catch (error) {
      const wait = waits[tries]
      if (!(error instanceof CloudAwayError) || wait === undefined || isOver()) throw error
      await pause(Math.min(Math.max(wait, (error.retryAfterSeconds ?? 0) * 1_000), 30_000))
    }
  }
}
