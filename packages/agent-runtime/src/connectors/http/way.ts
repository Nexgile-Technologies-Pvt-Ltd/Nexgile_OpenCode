/**
 * The way to a system that speaks HTTP, for one kind of connection: its settings, the sign-in, the line in front of the system, and requests
 * that go to no other host. Every end of a call is one of four. The connectors for services (GTW-5), for
 * ServiceNow (KDL-3) and for SharePoint (KDL-2) go this way.
 */
import type { z } from 'zod'
import type { JsonObject, ToolCall, ToolOutcome } from '../../contracts/index.ts'
import { NoRoom } from '../../engine/large.ts'
import type { Fetch } from '../../http/index.ts'
import { checkWay, cleaned, readable, usableSecret } from '../access.ts'
import { Deadline, paused, within } from '../deadline.ts'
import { CallFailure, mayWriteAgain, networkFailure, outcomeOf } from '../failure.ts'
import { type ConsentSignIn, problemIn } from '../settings.ts'
import type { Client } from '../token-service.ts'
import { failureIn } from './answer.ts'
import { Gate, MOST_WAIT_MS } from './gate.ts'
import type { HttpRequest } from './request.ts'
import { DEFAULT_AT_ONCE, type HttpSettings } from './settings.ts'
import { Tokens } from './tokens.ts'

export interface HttpConnection {
  settings: JsonObject
  /** What the connection signs in with; null when it needs nothing. Where somebody has agreed, the access token: of the person or of the area. */
  secret: string | null
  /** Where somebody has agreed: another token, after the system did not accept this one. */
  renew?(): Promise<string>
  /** What the secret may do, when it is a token and its service has said so. */
  scope?: string | null
}

export interface HttpWayOptions {
  /**
   * The settings and the secret of a connection of an area, or null when there is none. With a person, the secret is this person's own. It is
   * asked at each call, so a changed secret or address works at once.
   */
  connectionOf(areaId: string, connection: string, forPerson: string | null): Promise<HttpConnection | null>
  /** `Network.fetch` of the program: with its proxy and the company's certificates. */
  fetch?: Fetch
  now?: () => Date
}

/** What the settings of every kind of connection over HTTP say. `area`: an administrator has agreed once for the whole area. */
type WaySettings = Pick<HttpSettings, 'url' | 'at_once' | 'per_second'> & { sign_in: HttpSettings['sign_in'] | { area: ConsentSignIn } }

/** `secrets`: what must not stand in a message that quotes the answer. */
type Take<T> = (response: Response, at: Date, secrets: readonly string[]) => Promise<T>

/** The system during one call. */
export interface OpenSystem<S> {
  settings: S
  /** `the system "ledgerly"`, for the middle of a sentence. */
  name: string
  /** Aborted when the call is over: for work that is not a request. */
  signal: AbortSignal
  /** Nobody gets to read this in the outcome. */
  hide(secret: string): void
  /** What the access may do, in the words of the service that gave it. Null: nobody has said so. */
  scope(): Promise<string | null>
  /** One request. `take` gets a good answer; any other one is a `CallFailure`. */
  send<T>(request: HttpRequest, take: Take<T>, options?: SendOptions): Promise<T>
  /** The same, and once more when a failure may pass: a read always, a write only when nothing came of it (`mayWriteAgain`). */
  ask<T>(request: HttpRequest, take: Take<T>, options?: SendOptions): Promise<T>
}

export interface SendOptions {
  /** A look before or after a write. By itself it says nothing about whether the write happened. */
  isRead?: true
  /** It holds the key against repeats, so the system tells the same write from a new one. */
  hasKey?: boolean
  /** An address that is not the system's own gets no secret. */
  withoutSignIn?: boolean
  /** Ends this request before the call is over. */
  signal?: AbortSignal
  /** `take` gets an answer that leads to another address, too. Without this, a read follows it inside the same system. */
  takesRedirects?: true
}

/** The first try and two more. */
const TRIES = 3
const WAIT_MS = 150
const MOST_REDIRECTS = 5

/** The header that a call signs in with. */
interface Access {
  name: string
  value: string
  /** What of it is told to nobody. */
  secret: string
  /** Whether another one can be asked for when it is not accepted. */
  isRenewable: boolean
  scope?: string | null
}
/** `refused`: the secret that the system did not accept. Null: nothing is needed. */
type SignIn = (refused: string | null) => Promise<Access | null>

/** What one call tells while it runs. */
interface Under {
  way: 'read' | 'write'
  signal: AbortSignal
  system: string
  /** Those that were sent, so that no answer repeats them. */
  secrets: string[]
  /** `sent`: it is on its way. `refused`: the status says how it ended, so nothing is on its way any more. */
  tell(what: 'sent' | 'refused'): void
  /** How long it may stand in the line of the system from now on. */
  mayWait(): number
  takesRedirects: boolean
}

type Asked = Pick<ToolCall, 'areaId' | 'connection' | 'forPerson' | 'timeoutMs'>

export class HttpWay<S extends WaySettings> {
  private readonly gates = new Map<string, Gate>()
  private readonly tokens: Tokens
  private readonly fetch: Fetch
  private readonly now: () => Date

  constructor(
    private readonly schema: z.ZodType<S>,
    private readonly options: HttpWayOptions,
  ) {
    this.fetch = options.fetch ?? globalThis.fetch
    this.now = options.now ?? (() => new Date())
    this.tokens = new Tokens(this.fetch, this.now)
  }

  /** One call of the gateway, from its settings to its outcome. `work` may send several requests; the last one that writes decides whether something is open. */
  async run(way: 'read' | 'write', call: Asked, work: (system: OpenSystem<S>) => Promise<ToolOutcome>, outer?: AbortSignal): Promise<ToolOutcome> {
    const deadline = new Deadline(call.timeoutMs, outer)
    const { signal } = deadline
    const name = `the system "${call.connection}"`
    const secrets: string[] = []
    /** Whether the system was called at all. After that a write is over, whatever came of it. */
    let isCalled = false
    /** Whether something is on its way whose end nobody has seen. */
    let hasLeft = false
    const tell = (what: 'sent' | 'refused') => {
      hasLeft = what === 'sent'
      isCalled = true
    }

    const outcome = async (): Promise<ToolOutcome> => {
      try {
        signal.throwIfAborted()
        const connection = await deadline.within(this.settingsOf(call))
        const { settings, secret } = connection
        if (secret !== null) secrets.push(secret)
        const gate = this.gateOf(call.areaId, call.connection, name)
        // one for the whole call: what one request has learned about a token holds for the others
        let own: SignIn | null = null
        const signInOnce = (): SignIn => (own ??= this.signInOf(connection, call, name))
        const send: OpenSystem<S>['send'] = (request, take, { isRead = way === 'read', withoutSignIn = false, signal: sooner, takesRedirects = false } = {}) => {
          const signIn: SignIn = withoutSignIn ? async () => null : signInOnce()
          const under: Under = { way: isRead ? 'read' : 'write', signal: sooner ? AbortSignal.any([signal, sooner]) : signal, system: name, secrets, takesRedirects, mayWait: () => deadline.mayWaitMs, tell: isRead && way === 'write' ? () => {} : tell }
          return this.sent(request, signIn, gate, settings, under, take)
        }
        return await work({
          settings,
          name,
          signal,
          hide: (secret) => void secrets.push(secret),
          scope: async () => (await within(signInOnce()(null), signal))?.scope ?? null,
          send,
          async ask(request, take, options) {
            for (let attempt = 1; ; attempt++) {
              try {
                return await send(request, take, options)
              } catch (error) {
                const isRead = way === 'read' || options?.isRead === true
                const mayTryAgain = error instanceof CallFailure && error.mayPass && attempt < TRIES && (isRead || !isCalled || mayWriteAgain(error, options?.hasKey === true))
                if (!mayTryAgain) throw error
                const wait = Math.max(WAIT_MS * attempt ** 2, error.waitMs ?? 0)
                // when a write would come back too late, what is known of it now says more: nothing happened
                if (wait > MOST_WAIT_MS || (!isRead && wait > deadline.mayWaitMs)) throw error
                await paused(wait, options?.signal ? AbortSignal.any([signal, options.signal]) : signal)
              }
            }
          },
        })
      } catch (error) {
        if (error instanceof CallFailure) return outcomeOf(error, way)
        const over = deadline.outcomeOf(error, `The system "${call.connection}"`, { hasLeft, call: way })
        if (over) return over
        throw error
      } finally {
        deadline.done()
      }
    }
    return cleaned(await outcome(), secrets)
  }

  private gateOf(areaId: string, connection: string, system: string): Gate {
    const key = JSON.stringify([areaId, connection])
    let gate = this.gates.get(key)
    if (!gate) this.gates.set(key, (gate = new Gate(system)))
    return gate
  }

  private async settingsOf({ areaId, connection: name, forPerson }: Asked): Promise<Omit<HttpConnection, 'settings'> & { settings: S }> {
    const connection = await readable(name, this.options.connectionOf(areaId, name, forPerson))
    if (!connection) throw new CallFailure('not_sent', 'no_connection', `The area has no connection "${name}".`)
    const problem = problemIn(this.schema, connection.settings)
    if (problem !== null) throw new CallFailure('not_sent', 'bad_connection', `The settings of the connection "${name}" are not right. ${problem}`)
    return { ...connection, settings: this.schema.parse(connection.settings) }
  }

  private signInOf({ settings: { sign_in }, secret, renew, scope }: Omit<HttpConnection, 'settings'> & { settings: S }, { connection, forPerson }: Asked, system: string): SignIn {
    const fixed = (name: string, secret: string, before = ''): SignIn => async () => ({ name, value: before + secret, secret, isRenewable: false })
    checkWay(typeof sign_in === 'object' && 'person' in sign_in, forPerson, system)
    if (sign_in === 'none') return async () => null
    const usable = usableSecret(secret, system)
    if (sign_in === 'bearer') return fixed('authorization', usable, 'Bearer ')
    if ('header' in sign_in) return fixed(sign_in.header, usable)
    if ('basic' in sign_in) return fixed('authorization', Buffer.from(`${sign_in.basic.user}:${usable}`, 'utf8').toString('base64'), 'Basic ')
    if ('person' in sign_in || 'area' in sign_in) {
      let token = usable
      let renewing: Promise<void> | null = null
      return async (refused) => {
        // requests that run at the same time meet the end of the token together
        if (refused === token) await (renewing ??= readable(connection, renew!()).then((other) => { token = other }))
        return { name: 'authorization', value: `Bearer ${token}`, secret: token, isRenewable: renew !== undefined, scope }
      }
    }
    const client: Client = { settings: sign_in.oauth, secret: usable, system }
    return async (refused) => {
      const { access: token, scope } = await this.tokens.of(client, refused)
      return { name: 'authorization', value: `Bearer ${token}`, secret: token, isRenewable: true, scope }
    }
  }

  /** One request with its sign-in, behind the gate of the system. `take` gets a good answer. */
  private async sent<T>(request: HttpRequest, signIn: SignIn, gate: Gate, settings: S, { way, signal, system, secrets, tell, mayWait, takesRedirects }: Under, take: Take<T>): Promise<T> {
    let refused: string | null = null
    for (;;) {
      const access: Access | null = await within(signIn(refused), signal)
      const headers = new Headers(request.headers)
      if (access) {
        headers.set(access.name, access.value)
        secrets.push(access.secret)
      }
      const leave = await gate.enter({ atOnce: settings.at_once ?? DEFAULT_AT_ONCE, perSecond: settings.per_second ?? null }, signal, mayWait())
      try {
        const at = this.now()
        tell('sent')
        const response = await follow(this.fetch, { ...request, headers }, { way, signal, system, takesRedirects })
        const failure = takesRedirects && isMoved(response) ? null : await failureIn(response, system, at, secrets)
        const taken = failure ?? (await taking(take(response, at, secrets)))
        if (!(taken instanceof CallFailure)) return taken.value
        if (taken.kind === 'refused') tell('refused')
        if (taken.waitMs !== null) gate.pause(taken.waitMs)
        if (!isNotSignedIn(taken) || !access?.isRenewable || refused !== null) throw taken
        refused = access.secret
      } catch (error) {
        if (error instanceof CallFailure || error instanceof NoRoom) throw error
        signal.throwIfAborted()
        throw networkFailure(error, system)
      } finally {
        leave()
      }
    }
  }
}

/** An answer can say no with a good status too. */
const taking = <T>(work: Promise<T>): Promise<{ value: T } | CallFailure> => work.then((value) => ({ value }), (error: unknown) => { if (error instanceof CallFailure) return error; throw error })
const isNotSignedIn = ({ kind, code }: CallFailure): boolean => kind === 'refused' && code === 'sign_in_needed'
const isMoved = ({ status }: Response): boolean => [301, 302, 303, 307, 308].includes(status)

/** One request, and for a read also the next address of the same system. Nothing goes to another host, and so no secret does. */
async function follow(fetch: Fetch, { method, url, headers, body }: HttpRequest, { way, signal, system, takesRedirects }: Pick<Under, 'way' | 'signal' | 'system' | 'takesRedirects'>): Promise<Response> {
  for (let at = url, redirects = 0; ; redirects++) {
    // on a line that stood open, a write can be lost without anybody knowing whether it arrived
    const response = await fetch(at, { method, headers, body, signal, redirect: 'manual', keepalive: way === 'read' })
    if (!isMoved(response) || takesRedirects || way === 'write' || method === 'POST') return response
    await response.body?.cancel()
    const place = response.headers.get('location')
    const next = place === null ? null : URL.parse(place, at)
    if (next?.origin !== new URL(url).origin) throw new CallFailure('refused', 'redirected', `${system} sends the call to another address, which the settings of the connection do not name. It was not called.`)
    if (redirects === MOST_REDIRECTS) throw new CallFailure('refused', 'redirected', `${system} sends the call in a circle.`)
    at = next!.href
  }
}
