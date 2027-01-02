/**
 * The way to a system that speaks HTTP, for one kind of connection: its settings, the sign-in, the line in front of the system, and requests
 * that go to no other host. Every end of a call is one of four. The connectors for services (GTW-5), for
 * ServiceNow (KDL-3) and for SharePoint (KDL-2) go this way.
 */
import type { z } from 'zod'
import { DAY_USED_UP, IN_USE, isBusy, TOO_MANY_CALLS, type JsonObject, type ToolCall, type ToolOutcome } from '../../contracts/index.ts'
import { NoRoom } from '../../engine/large.ts'
import type { Fetch } from '../../http/index.ts'
import { cleaned, readable } from '../access.ts'
import { Deadline, paused, within } from '../deadline.ts'
import type { OldSecret } from '../../secrets/index.ts'
import { CallFailure, clockWords, mayWriteAgain, networkFailure, outcomeOf, SIGN_IN_NEEDED } from '../failure.ts'
import { problemIn, withNumber } from '../settings.ts'
import type { Uses } from '../test-over-http.ts'
import { failureIn, type Means } from './answer.ts'
import { type DayBook, type DayCall, type SaysDay, usedOfDay } from './day.ts'
import { FileBody } from './file-body.ts'
import { Gate, MOST_WAIT_MS, type Place, type Spaced } from './gate.ts'
import { pacesHere, SharedPaces, type PaceBook, type SharedPace } from './paces.ts'
import type { HttpRequest } from './request.ts'
import { DEFAULT_AT_ONCE, type HttpSettings } from './settings.ts'
import { digestOf } from './tokens.ts'
import { certificateFailure, KnownLines, showing, trustFailure, trusting } from './sign-ins/certificate.ts'
import { type Access, isByConsent, type SignIn, SignIns, type SignInSettings } from './sign-ins/index.ts'

export interface HttpConnection {
  settings: JsonObject
  /** What the connection signs in with; null when it needs nothing. Where somebody has agreed, the access token: of the person or of the area. */
  secret: string | null
  /** Where somebody has agreed and the line needs a certificate too: the secret of the connection itself, which holds it. */
  own?: string | null
  /** The one before `secret`, or before `own`, which an administrator lets go on for a while. It is tried when the system refuses the new one. */
  old?: OldSecret | null
  /** Where somebody has agreed: another token, after the system did not accept this one. */
  renew?(): Promise<string>
  /** Where somebody has agreed: the token of the same account for another interface of the vendor, by what it is asked for with. */
  tokenFor?(scope: string, refused: string | null): Promise<string>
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
  /** How many calls go out at once and within a second, by the connection. Two ways with the same ones stay below its limits together. */
  gates?: Map<string, Gate>
  /** Where it stands when a system was asked last that counts the calls of this whole Runtime together. Without it: in this program. */
  paces?: PaceBook
  /** Counts the calls of a day. Without it: nobody does, and no limit for a day holds. */
  days?: DayBook
  /** Waits before a request goes once more. Without it: for as long as it is told. The tests that every system has to pass try thousands of failures, and wait less. */
  pause?: typeof paused
}

/** What the settings of every kind of connection over HTTP say. */
export type WaySettings = Pick<HttpSettings, 'at_once' | 'per_second' | 'per_day' | 'number_header'> &
  SignInSettings & {
    /** Where the system says with each answer how many calls of the day everybody has used. */
    says_day?: SaysDay
    /** So many of a hundred of them stay for the other programs of the company. */
    kept_for_others?: number
  }

/** `secrets`: what must not stand in a message that quotes the answer. */
export type Take<T> = (response: Response, at: Date, secrets: readonly string[]) => Promise<T>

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
  /** What a request to this address carries of the sign-in, for the one other program that asks this system itself: the service of the boxes, for Git. */
  carries(url: string): Promise<Record<string, string>>
  /** Stands for the sign-in, so that something can be kept for its account: another secret or another person has another one. Nobody can read the secret out of it. */
  signedInAs: string
  /** The same system with other settings, such as a sign-in in the name of one person. The secret stays the one of the connection. */
  as(settings: S): OpenSystem<S>
  /** One request. `take` gets a good answer; any other one is a `CallFailure`. */
  send<T>(request: HttpRequest, take: Take<T>, options?: SendOptions): Promise<T>
  /** The same, and once more when a failure may pass: a read always, a write only when nothing came of it (`mayWriteAgain`). */
  ask<T>(request: HttpRequest, take: Take<T>, options?: SendOptions): Promise<T>
}

export interface SendOptions {
  /**
   * True: a look before or after a write. By itself it says nothing about whether the write happened. False: a request of a read that is not sent
   * twice, because it begins something over there. Not there: as the call is.
   */
  isRead?: boolean
  /** It holds the key against repeats, so the system tells the same write from a new one. */
  hasKey?: boolean
  /** An address that is not the system's own gets no secret. */
  withoutSignIn?: boolean
  /** What a bad status means here, for a system whose answers say more than it. */
  means?: Means
  /** The part of the system that it goes to, when each of them counts its calls for itself: "too many calls" of one does not hold up the others. */
  part?: string
  /** It counts a day of its own too: when that is used up, the calls to the others go on. */
  hasOwnDay?: boolean
  /** It has a limit of its own for less than a day too: when the system asks for a pause there, the calls to the others go on. */
  hasOwnLimit?: boolean
  /** The system takes only one such request in some time. */
  spaced?: Spaced | null
  /** The system counts it together with those of all areas and all copies of the program. */
  together?: SharedPace | null
  /** Ends this request before the call is over. */
  signal?: AbortSignal
  /** `take` gets an answer that leads to another address, too. Without this, a read follows it inside the same system. */
  takesRedirects?: true
  /** `take` gets an answer with one of these statuses too: its protocol says there why it did not do it. */
  takesStatus?: readonly number[]
  /** For a write: doing it twice is as doing it once, so it goes again when a failure may pass. */
  mayRepeat?: boolean
  /** For a write: nobody sees anything of it, such as a draft. When its answer is lost, nothing is open. */
  prepares?: boolean
}

/** The first try and two more. */
const TRIES = 3
const WAIT_MS = 150
const MOST_REDIRECTS = 5
/** All ways of this program that have no other place for it. */
const HERE = pacesHere()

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
  /** One for all requests of the call. */
  place: Place
  /** The part of the system, for whoever signs in there: many systems count the calls of each account. */
  part: string
  hasOwnDay: boolean
  hasOwnLimit: boolean
  spaced: Spaced | null
  together: SharedPace | null
  takesRedirects: boolean
  takesStatus: readonly number[]
  means: Means | undefined
  /** Who asks, for what is counted of a day. Null: it goes to another place than the system. */
  day: DayCall | null
}

type Asked = Pick<ToolCall, 'areaId' | 'connection' | 'forPerson' | 'timeoutMs' | 'heldMs' | 'from' | 'isNeeded'> & Partial<Pick<ToolCall, 'attemptId'>> & {
  /** For a test: only this one of two secrets is tried. */
  uses?: Uses
}

export class HttpWay<S extends WaySettings> {
  private readonly gates: Map<string, Gate>
  private readonly signIns: SignIns
  private readonly lines: KnownLines
  private readonly paces: SharedPaces
  private readonly pause: typeof paused
  private readonly fetch: Fetch
  private readonly now: () => Date

  constructor(
    private readonly schema: z.ZodType<S>,
    private readonly options: HttpWayOptions,
    /** What tells one sign-in from another. Without this, all of the settings. Settings that carry a long text of ours leave it out here, because each call reads this. */
    private readonly signedInBy: (settings: S) => unknown = (settings) => settings,
  ) {
    this.fetch = options.fetch ?? globalThis.fetch
    this.now = options.now ?? (() => new Date())
    this.gates = options.gates ?? new Map()
    this.signIns = new SignIns(this.fetch, this.now)
    this.lines = new KnownLines(this.now)
    this.paces = new SharedPaces(options.paces ?? HERE)
    this.pause = options.pause ?? paused
  }

  /** One call of the gateway, from its settings to its outcome. `work` may send several requests; the last one that writes decides whether something is open. */
  async run(way: 'read' | 'write', call: Asked, work: (system: OpenSystem<S>) => Promise<ToolOutcome>, outer?: AbortSignal): Promise<ToolOutcome> {
    const deadline = new Deadline(call.timeoutMs, outer, call.heldMs)
    const { signal } = deadline
    const name = `the system "${call.connection}"`
    const secrets: string[] = []
    /** Whether the system was called at all. After that a write is over, whatever came of it. */
    let isCalled = false
    /** Whether something is on its way whose end nobody has seen. */
    let hasLeft = false
    const gate = this.gateOf(call.areaId, call.connection, name)
    // a look is often several calls of the connection, and so is an action with its look: what is begun gets done
    const place = gate.placeOf(call.from && `${call.from.runId} ${call.from.requestKey}`)
    /** Whether a write has asked the system something that changes nothing. */
    let wasAsked = false
    const tell = (what: 'sent' | 'refused') => {
      hasLeft = what === 'sent'
      isCalled = true
    }

    const tellAsked = (isRead: boolean) => () => {
      wasAsked = true
      isCalled ||= !isRead
    }

    const outcome = async (): Promise<ToolOutcome> => {
      try {
        signal.throwIfAborted()
        const connection = await deadline.within(this.settingsOf(call))
        const { secret, own: ownSecret = null } = connection
        const hide = (one: string) => void secrets.push(one)
        for (const one of [secret, ownSecret]) if (one !== null) hide(one)
        const { pause } = this
        const openWith = (settings: S): OpenSystem<S> => {
          // one for the whole call: what one request has learned about a token holds for the others
          let own: SignIn | null = null
          const signedInAs = digestOf(this.signedInBy(settings), secret, ownSecret)
          const signInOnce = (): SignIn => (own ??= this.signIns.of({ ...connection, settings }, call, name, hide))
          const send: OpenSystem<S>['send'] = (request, take, { isRead = way === 'read', withoutSignIn = false, signal: sooner, takesRedirects = false, takesStatus = [], prepares = false, means, part = '', hasOwnDay = false, hasOwnLimit = false, spaced = null, together = null } = {}) => {
            const signIn: SignIn = withoutSignIn ? async () => null : signInOnce()
            // a person looks whether the connection works, or the rest of something that has left already is missing
            const isNeeded = call.isNeeded === true || call.uses !== undefined || (way === 'write' && isCalled)
            const day: DayCall | null = withoutSignIn ? null : { areaId: call.areaId, connection: call.connection, runId: call.from?.runId ?? null, isNeeded }
            const under: Under = { way: isRead ? 'read' : 'write', signal: sooner ? AbortSignal.any([signal, sooner]) : signal, system: name, secrets, takesRedirects, takesStatus, means, part: `${signedInAs} ${part}`, hasOwnDay, hasOwnLimit, spaced, together, mayWait: () => deadline.mayWaitMs, place, day, tell: way === 'write' && (isRead || prepares) ? tellAsked(isRead) : tell }
            // an address outside of the system, such as the store in which a file lies, hears nothing of ours
            const told = withoutSignIn || settings.number_header === undefined ? request : { ...request, headers: withNumber(request.headers, settings.number_header, call) }
            return this.sent(told, signIn, gate, settings, under, take)
          }
          return {
            settings,
            name,
            signal,
            hide,
            scope: async () => (await within(signInOnce()(), signal))?.scope ?? null,
            carries: async (url) => {
              const access = await within(signInOnce()(), signal)
              if (access) secrets.push(...access.secrets)
              return Object.fromEntries((access?.signed({ method: 'GET', url, headers: new Headers(), body: null }, this.now(), hide) ?? { headers: new Headers() }).headers)
            },
            signedInAs,
            as: openWith,
            send,
            async ask(request, take, options) {
              for (let attempt = 1; ; attempt++) {
                try {
                  return await send(request, take, options)
                } catch (error) {
                  const isRead = options?.isRead ?? way === 'read'
                  const mayTryAgain = error instanceof CallFailure && error.mayPass && attempt < TRIES && (isRead || options?.mayRepeat === true || !isCalled || mayWriteAgain(error, options?.hasKey === true))
                  if (!mayTryAgain) throw error
                  const wait = Math.max(WAIT_MS * attempt ** 2, error.waitMs ?? 0)
                  // when a write would come back too late, what is known of it now says more: nothing happened
                  if (wait > MOST_WAIT_MS || (!isRead && wait > deadline.mayWaitMs)) throw error
                  await pause(wait, options?.signal ? AbortSignal.any([signal, options.signal]) : signal)
                }
              }
            },
          }
        }
        return await work(openWith(connection.settings))
      } catch (error) {
        if (error instanceof CallFailure) return outcomeOf(error, way)
        const over = deadline.outcomeOf(error, `The system "${call.connection}"`, { hasLeft, wasAsked, call: way })
        if (over) return over
        throw error
      } finally {
        deadline.done()
        gate.over(place)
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

  /** The settings of a connection and the secret that goes on beside its new one, without a call. Rejects with a `CallFailure`. */
  async lookedUp(call: Omit<Asked, 'timeoutMs' | 'uses'>): Promise<{ settings: S; old: OldSecret | null }> {
    const { settings, old = null } = await this.settingsOf(call)
    return { settings, old }
  }

  private async settingsOf({ areaId, connection: name, forPerson, uses }: Omit<Asked, 'timeoutMs'>): Promise<Omit<HttpConnection, 'settings'> & { settings: S }> {
    const connection = await readable(name, this.options.connectionOf(areaId, name, forPerson))
    if (!connection) throw new CallFailure('not_sent', 'no_connection', `The area has no connection "${name}".`)
    const problem = problemIn(this.schema, connection.settings)
    if (problem !== null) throw new CallFailure('not_sent', 'bad_connection', `The settings of the connection "${name}" are not right. ${problem}`)
    const settings = this.schema.parse(connection.settings)
    if (uses === undefined) return { ...connection, settings }
    const { old } = connection
    // where somebody has agreed, the two are those of the connection itself, for the line
    return { ...connection, settings, old: null, ...(uses === 'old' && old && (isByConsent(settings) ? { own: old.value } : { secret: old.value })) }
  }

  /** One request with its sign-in, behind the gate of the system. `take` gets a good answer. */
  private async sent<T>(request: HttpRequest, signIn: SignIn, gate: Gate, settings: S, { way, signal, system, secrets, tell, mayWait, place, part, hasOwnDay, hasOwnLimit, spaced, together, takesRedirects, takesStatus, means, day }: Under, take: Take<T>): Promise<T> {
    /** The secret that goes first was refused, and the other one of two is on its way. */
    let isOther = false
    /** With what this request goes once more after a no to its sign-in. */
    const afterNo = (access: Access | null): SignIn | null => {
      if (access?.renewed) return access.renewed
      if (!access?.other || isOther) return null
      isOther = true
      return access.other
    }
    for (let next: SignIn = signIn; ; ) {
      const access: Access | null = await within(next(), signal)
      if (access) secrets.push(...access.secrets)
      const certificate = access?.certificate
      const line = trusting(this.fetch, settings)
      const fetch = certificate ? showing(line, certificate) : line
      const leave = await gate.enter({ atOnce: settings.at_once ?? DEFAULT_AT_ONCE, perSecond: settings.per_second ?? null }, signal, mayWait(), place, part, spaced)
      let isOver: (() => Promise<void>) | null = null
      try {
        if (together) isOver = await this.paces.enter(together, system, { signal, mayWaitMs: mayWait() })
        // made before anything is told: a request that cannot be signed has not left
        if (request.body instanceof FileBody && (access?.readsBody || request.body.size === null)) await request.body.measure(signal)
        const ready = access?.signed(request, this.now(), (one) => void secrets.push(one)) ?? request
        if (ready.body instanceof FileBody && ready.body.size === null) await ready.body.measure(signal)
        if (day) await this.options.days?.begin(day, { perDay: settings.per_day ?? null, keptForOthers: settings.says_day ? (settings.kept_for_others ?? null) : null })
        if (certificate && way === 'write') await this.lines.check(settings.url, certificate, fetch, signal, system)
        const at = this.now()
        tell('sent')
        const response = await follow(fetch, ready, { way, signal, system, takesRedirects }, (url) => access?.signed({ ...request, url }, this.now(), (one) => void secrets.push(one)) ?? { ...request, url })
        const use = day && settings.says_day ? usedOfDay(settings.says_day, response.headers) : null
        if (day && use) this.options.days?.said(day, use)
        const failure = (takesRedirects && isMoved(response)) || takesStatus.includes(response.status) ? null : withClock(await failureIn(response, system, at, secrets, means), access, response, at)
        const taken = failure ?? (await taking(take(response, at, secrets)))
        place.isRefused = false
        if (!(taken instanceof CallFailure)) return taken.value
        if (taken.kind === 'refused') tell('refused')
        if (taken.code === TOO_MANY_CALLS) gate.refused(place, taken.waitMs, part, hasOwnLimit)
        // one record that somebody has open says nothing about the others
        else if (taken.waitMs !== null && taken.code !== IN_USE) gate.pause(taken.waitMs, isBusy(taken.code) ? taken.code : undefined, hasOwnDay && taken.code === DAY_USED_UP ? part : undefined)
        const after = taken.kind === 'refused' && taken.code === SIGN_IN_NEEDED ? afterNo(access) : null
        if (!after) throw taken
        next = after
      } catch (error) {
        if (error instanceof NoRoom) throw error
        if (!(error instanceof CallFailure)) {
          signal.throwIfAborted()
          if (certificate) this.lines.forget(settings.url, certificate)
        }
        const failure = error instanceof CallFailure ? error : trustFailure((certificate ? certificateFailure : networkFailure)(error, system), settings)
        // a certificate that is not taken breaks the line. A write has not left then, because something without any meaning went before it
        const isOfLine = certificate !== undefined && (failure.code === SIGN_IN_NEEDED ? failure.kind === 'not_sent' : failure.code === 'connection_lost' && way === 'read')
        const after = isOfLine && !isOther ? (access?.other ?? null) : null
        if (!after) throw failure
        isOther = true
        next = after
      } finally {
        leave()
        await isOver?.()
      }
    }
  }
}

/** An answer can say no with a good status too. */
const taking = <T>(work: Promise<T>): Promise<{ value: T } | CallFailure> => work.then((value) => ({ value }), (error: unknown) => { if (error instanceof CallFailure) return error; throw error })
/** A no to a sign-in that holds only for a moment says when the clocks differ. */
function withClock(failure: CallFailure | null, access: Access | null, { headers, status }: Response, at: Date): CallFailure | null {
  if (!failure || !access?.isOfMoment || (status !== 400 && status !== 401 && status !== 403 && status !== 500)) return failure
  const words = clockWords(headers, at)
  return words === '' ? failure : new CallFailure(failure.kind, failure.code, failure.message + words, failure.mayPass, failure.waitMs)
}
const isMoved = ({ status }: Response): boolean => [301, 302, 303, 307, 308].includes(status)

/** One request, and for a read also the next address of the same system. Nothing goes to another host, and so no secret does. `signedFor`: the same one, signed for that address. */
async function follow(fetch: Fetch, first: HttpRequest, { way, signal, system, takesRedirects }: Pick<Under, 'way' | 'signal' | 'system' | 'takesRedirects'>, signedFor: (url: string) => HttpRequest): Promise<Response> {
  for (let request = first, redirects = 0; ; redirects++) {
    const { method, url: at, body } = request
    // a server of other days takes nothing without its length
    const headers = body instanceof FileBody ? new Headers([...request.headers, ['content-length', String(body.size)]]) : request.headers
    // on a line that stood open, a write can be lost without anybody knowing whether it arrived
    const leaving = body instanceof FileBody ? await body.leaving(signal) : null
    const response = await fetch(at, { method, headers, body: (leaving ? leaving.bytes : body) as RequestInit['body'], signal, redirect: 'manual', keepalive: way === 'read' }).catch((error: unknown) => {
      leaving?.end()
      throw error
    })
    if (!isMoved(response) || takesRedirects || way === 'write' || method === 'POST') return response
    await response.body?.cancel()
    const place = response.headers.get('location')
    const next = place === null ? null : URL.parse(place, at)
    if (next?.origin !== new URL(first.url).origin) throw new CallFailure('refused', 'redirected', `${system} sends the call to another address, which the settings of the connection do not name. It was not called.`)
    if (redirects === MOST_REDIRECTS) throw new CallFailure('refused', 'redirected', `${system} sends the call in a circle.`)
    request = signedFor(next!.href)
  }
}
