/**
 * The connector for systems with an HTTP service (GTW-5). A package names the method, the path and what stands behind "?" or is sent. The
 * settings of the area name the address, and no other host is ever called.
 *
 * Every end is one of four: done, refused, not sent, or not known. A read that may work in a moment is repeated; a write never is, because
 * only the ledger may decide that. (docs/agents/http.md)
 */
import { checkExpression, evaluateCondition, typeOfData } from '@nexgile/agent-spec/expr'
import { fitData, type DataSchema } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject, ToolCall, ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import type { Fetch } from '../../http/index.ts'
import { cleaned, readable, usableSecret } from '../access.ts'
import { Deadline } from '../deadline.ts'
import { CallFailure, networkFailure, outcomeOf } from '../failure.ts'
import { fitted, outputSchemaOf } from '../output.ts'
import { failureIn, valueIn, type Answer } from './answer.ts'
import { Gate, MOST_WAIT_MS } from './gate.ts'
import { operationOf, requestOf, type HttpRequest } from './request.ts'
import { DEFAULT_AT_ONCE, httpSettingsProblem, HttpSettingsSchema, type HttpSettings } from './settings.ts'
import { Tokens, type Client } from './tokens.ts'

export interface HttpConnection {
  /** `HttpSettingsSchema`. */
  settings: JsonObject
  /** What the connection signs in with; null when it needs nothing. For a person, this person's own access token. */
  secret: string | null
}

export interface HttpConnectorOptions {
  /**
   * The settings and the secret of a connection of an area, or null when there is none. With a person, the secret is this person's own. It is
   * asked at each call, so a changed secret or address works at once.
   */
  connectionOf(areaId: string, connection: string, forPerson: string | null): Promise<HttpConnection | null>
  /** `Network.fetch` of the program: with its proxy and the company's certificates. */
  fetch?: Fetch
  now?: () => Date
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
}
/** `refused`: the secret that the system did not accept. Null: nothing is needed. */
type SignIn = (refused: string | null) => Promise<Access | null>

export function createHttpConnector({ connectionOf, fetch = globalThis.fetch, now = () => new Date() }: HttpConnectorOptions): ToolConnector {
  const gates = new Map<string, Gate>()
  const tokens = new Tokens(fetch, now)

  function gateOf(areaId: string, connection: string, system: string): Gate {
    const key = JSON.stringify([areaId, connection])
    let gate = gates.get(key)
    if (!gate) gates.set(key, (gate = new Gate(system)))
    return gate
  }

  async function settingsOf({ areaId, connection: name, forPerson }: ToolCall): Promise<{ settings: HttpSettings; secret: string | null }> {
    const connection = await readable(name, connectionOf(areaId, name, forPerson))
    if (!connection) throw new CallFailure('not_sent', 'no_connection', `The area has no connection "${name}".`)
    const problem = httpSettingsProblem(connection.settings)
    if (problem !== null) throw new CallFailure('not_sent', 'bad_connection', `The settings of the connection "${name}" are not right. ${problem}`)
    return { settings: HttpSettingsSchema.parse(connection.settings), secret: connection.secret }
  }

  function signInOf({ sign_in }: HttpSettings, secret: string | null, forPerson: string | null, system: string): SignIn {
    const fixed = (name: string, secret: string, before = ''): SignIn => async () => ({ name, value: before + secret, secret, isRenewable: false })
    if (sign_in === 'none') return async () => null
    const usable = usableSecret(secret, system)
    if (sign_in === 'bearer') return fixed('authorization', usable, 'Bearer ')
    if ('header' in sign_in) return fixed(sign_in.header, usable)
    if ('basic' in sign_in) {
      // this name belongs to the account of the connection
      if (forPerson !== null) throw new CallFailure('not_sent', 'bad_connection', `The connection to ${system} signs in with a name and a password. That is one account for all, and not the access of a person.`)
      return fixed('authorization', Buffer.from(`${sign_in.basic.user}:${usable}`, 'utf8').toString('base64'), 'Basic ')
    }
    if (forPerson !== null) return fixed('authorization', usable, 'Bearer ')
    const client: Client = { settings: sign_in.oauth, secret: usable, system }
    return async (refused) => {
      const token = await tokens.of(client, refused)
      return { name: 'authorization', value: `Bearer ${token}`, secret: token, isRenewable: true }
    }
  }

  async function run(way: 'read' | 'write', call: ToolCall, outer?: AbortSignal): Promise<ToolOutcome> {
    const operation = operationOf(way, call.operation)
    const schema = outputSchemaOf(call.outputSchema)
    const isError = operation.is_error === undefined ? null : errorTest(operation.is_error, schema)
    const deadline = new Deadline(call.timeoutMs, outer)
    const { signal } = deadline
    const system = `the system "${call.connection}"`
    const secrets: string[] = []
    /** Whether the system was called at all. After that a write is over, whatever came of it. */
    let isCalled = false
    /** Whether something is on its way whose end nobody has seen. */
    let hasLeft = false

    async function sent(request: HttpRequest, signIn: SignIn, gate: Gate, settings: HttpSettings): Promise<ToolOutcome> {
      let refused: string | null = null
      for (;;) {
        const access: Access | null = await deadline.within(signIn(refused))
        const headers = new Headers(request.headers)
        if (access) {
          headers.set(access.name, access.value)
          secrets.push(access.secret)
        }
        const leave = await gate.enter({ atOnce: settings.at_once ?? DEFAULT_AT_ONCE, perSecond: settings.per_second ?? null }, signal)
        try {
          const at = now()
          isCalled = hasLeft = true
          const response = await follow(fetch, { ...request, headers }, { way, signal, system })
          const failure = await failureIn(response, system, at)
          if (failure === null) return done(way, call, schema, isError, await valueIn(response, system), response, at, system)
          // the status says how it ended, so nothing is on its way any more
          if (failure.kind === 'refused') hasLeft = false
          if (failure.waitMs !== null) gate.pause(failure.waitMs)
          if (response.status !== 401 || !access?.isRenewable || refused !== null) throw failure
          refused = access.secret
        } catch (error) {
          if (error instanceof CallFailure) throw error
          signal.throwIfAborted()
          throw networkFailure(error, system)
        } finally {
          leave()
        }
      }
    }

    const outcome = async (): Promise<ToolOutcome> => {
      try {
        signal.throwIfAborted()
        const { settings, secret } = await deadline.within(settingsOf(call))
        if (secret !== null) secrets.push(secret)
        const request = requestOf(way, operation, call, settings.url)
        const signIn = signInOf(settings, secret, call.forPerson, system)
        const gate = gateOf(call.areaId, call.connection, system)
        for (let attempt = 1; ; attempt++) {
          try {
            return await sent(request, signIn, gate, settings)
          } catch (error) {
            const mayTryAgain = error instanceof CallFailure && error.mayPass && attempt < TRIES && (way === 'read' || !isCalled)
            if (!mayTryAgain) throw error
            const wait = Math.max(WAIT_MS * attempt ** 2, error.waitMs ?? 0)
            if (wait > MOST_WAIT_MS) throw error
            await deadline.pause(wait)
          }
        }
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

  return {
    kind: 'http',
    read: (call, signal) => run('read', call, signal),
    write: (call, signal) => run('write', call, signal),
  }
}

/** One request, and for a read also the next address of the same system. Nothing goes to another host, and so no secret does. */
async function follow(fetch: Fetch, { method, url, headers, body }: HttpRequest, { way, signal, system }: { way: 'read' | 'write'; signal: AbortSignal; system: string }): Promise<Response> {
  for (let at = url, redirects = 0; ; redirects++) {
    // on a line that stood open, a write can be lost without anybody knowing whether it arrived
    const response = await fetch(at, { method, headers, body, signal, redirect: 'manual', keepalive: way === 'read' })
    const isMoved = [301, 302, 303, 307, 308].includes(response.status)
    if (!isMoved || way === 'write' || method === 'POST') return response
    await response.body?.cancel()
    const place = response.headers.get('location')
    const next = place === null ? null : URL.parse(place, at)
    if (next?.origin !== new URL(url).origin) throw new CallFailure('refused', 'redirected', `${system} sends the call to another address, which the settings of the connection do not name. It was not called.`)
    if (redirects === MOST_REDIRECTS) throw new CallFailure('refused', 'redirected', `${system} sends the call in a circle.`)
    at = next!.href
  }
}

/** What a good status means: that it was done, unless the answer itself says no. */
function done(way: 'read' | 'write', call: ToolCall, schema: DataSchema | null, isError: ErrorTest | null, { value, notes }: Answer, { status, headers }: Response, at: Date, system: string): ToolOutcome {
  if (value !== undefined && isError?.(value, system)) throw new CallFailure('refused', 'error_in_answer', `${system} answered with an error in place of a result.`)
  const said = { kind: 'done', at: at.toISOString(), version: headers.get('etag'), more: /;\s*rel="?next"?/i.test(headers.get('link') ?? '') } as const
  if (way === 'write' && (value === undefined || status === 202)) {
    const fits = schema === null || value === undefined ? null : fitData(schema, value)
    const later = status === 202 ? ['The system has taken the order and does the work later.'] : []
    return { ...said, output: fits?.ok ? fits.value : null, notes: [...later, ...notes] }
  }
  // nothing at all fits a schema that needs nothing
  return { ...said, output: fitted(schema, value ?? (schema?.type === 'object' ? {} : null), system), notes }
}

type ErrorTest = (value: Json, system: string) => boolean

/** The expression of the package that finds an error behind a good status. */
function errorTest(text: string, schema: DataSchema | null): ErrorTest {
  const { expression, errors } = checkExpression(text, schema ? { output: typeOfData(schema) } : {}, { result: 'boolean' })
  if (!expression) throw new TypeError(`"is_error" cannot be used: ${errors[0]!.message}`)
  return (value, system) => {
    // an answer that says no often leaves out what a good one has
    const asNamed = schema?.type === 'object' ? fitData({ ...schema, required: [] }, value) : null
    const result = evaluateCondition(expression, { output: asNamed?.ok ? asNamed.value : value })
    if (!result.ok) throw new CallFailure('unusable', 'bad_answer', `Whether the answer of ${system} is an error cannot be decided: ${result.problem.message}`)
    return result.value
  }
}
