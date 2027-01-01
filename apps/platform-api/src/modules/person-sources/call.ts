/**
 * CTL-7 (#2387): a call to a source with the sign-in of a person, made here so that the workspace never has it
 * (docs/security/person-source-sign-ins.md; the contract is `@nexgile/platform-client` internal/person-sources.ts).
 *
 * - **Each call** reads the rows again: the switch, the choice for the source, that the workspace has it, for whom the call is and
 *   whether they may still write there, and their sign-in. While a long answer comes, that is read every 15 seconds, and it ends when one
 *   of them does.
 * - **Only the source**: an MCP server at its address, an API below its own. A redirect is not followed here but goes back as it is, so
 *   that nothing is fetched for a workspace that its own network rules would keep it from. Only a slash at the end is no other place.
 * - **Nothing comes back** of what the person is known by there: not in a header, and not in a body that repeats what it was asked with.
 * - **A session** at an MCP server is of one sign-in: its name goes to the workspace with that of the sign-in, and one that began with
 *   another account is over, as MCP says it (404), and begins anew.
 * - **A refusal** (401) is renewed, twice at most. What the source refuses then ends the sign-in, and the person signs in again.
 *
 * It is no part of the client's contract as a route of the table, because its answer is the source's.
 */
import type { Context, Hono } from 'hono'
import { ROUTES, addressBelow } from '@nexgile/platform-client'
import {
  PERSON_SOURCE_ANSWER_HEADER,
  PERSON_SOURCE_ANSWER_SECONDS,
  PERSON_SOURCE_BODY_BYTES,
  PERSON_SOURCE_CALL_PATH,
  PERSON_SOURCE_CALL_TYPE,
  PERSON_SOURCE_LINE_BYTES,
  PERSON_SOURCE_NO_HEADER,
  PersonSourceCall,
  type PersonSourceNo,
} from '@nexgile/platform-client/internal'
import { isDbUnavailable } from '@nexgile/db'
import { OUTSIDE_THREAD_HEADER } from '@nexgile/shared/threads/outside'
import { TASK_START_HEADER } from '@nexgile/shared/threads/task-starts'
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/sdk/types.js'
import type { AppEnv } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError, toErrorResponse } from '../../http/errors.ts'
import { safeFetch, SafeFetchError, type SafeFetchOptions, type SafeResponse } from '../../http/safe-fetch.ts'
import { ConnectionProblem } from '../../knowledge/connections/kinds.ts'
import { withoutWords } from './hide.ts'
import type { PersonSources } from './service.ts'
import { type Access, accessOf, endThere, SignInNeeded } from './sign-ins.ts'
import { findSource, type SourceRow, sourcesHere } from './store.ts'
import { asPerson, hiddenWords, ownHeaders, type Secret } from './ways.ts'
import { whoseSignIn } from './who.ts'

export const PERSON_SOURCE_CALL_ROUTE_ID = 'person_sources.call'
export const CALLS_PER_RUNNER_MINUTE = 1_200
export const CALLS_PER_PERSON_MINUTE = 600
/** While an answer comes, whether its person still may is read this often; a test reads it sooner. */
export const watching = { everyMs: 15_000 }
/** For so long, and so much, one answer may come. */
const ANSWER_MS = 15 * 60_000
export const ANSWER_BYTES = 128 * 1024 * 1024
const ERROR_BYTES = 4 * 1024 * 1024
const SILENCE_SECONDS = 255
const TRY_MS = 15_000

/** Why no call was made, or what came of it. */
class No extends Error {
  constructor(readonly why: PersonSourceNo, message: string) {
    super(message)
  }
}
const CODES = { sign_in_needed: 'conflict', sign_in_ended: 'conflict', nobody: 'forbidden', changed: 'conflict', not_below: 'validation_failed', unreachable: 'unavailable', away: 'unavailable' } as const

const signInNeeded = (name: string, state: 'needed' | 'ended'): No =>
  new No(state === 'needed' ? 'sign_in_needed' : 'sign_in_ended', state === 'needed' ? `The person has not signed in to ${name} with their own account.` : `The sign-in of the person at ${name} has ended. They have to sign in again.`)

/** Headers that are about the way between two programs, or that would say who somebody is. */
const NOT_ON = new Set([
  'authorization', 'cookie', 'host', 'content-length', 'connection', 'keep-alive', 'proxy-authorization', 'proxy-authenticate', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'expect',
  'accept-encoding', 'forwarded', 'via', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip',
])
const FOR_OURSELVES: readonly string[] = [OUTSIDE_THREAD_HEADER, TASK_START_HEADER]
/** What goes on to the source. Our own MCP server hears from which thread (DOR-3) and which run of a task (AUT-2) it is called; nobody else hears a word of ours. */
export function headersOn(given: Readonly<Record<string, string>>, own: ReadonlySet<string>, toOurselves: boolean): Headers {
  const headers = new Headers()
  for (const [name, value] of Object.entries(given)) {
    const low = name.toLowerCase()
    const isForUs = low.startsWith('x-nexgile-')
    if (!NOT_ON.has(low) && !own.has(low) && (!isForUs || (toOurselves && FOR_OURSELVES.includes(low)))) headers.set(low, value)
  }
  return headers
}
const NOT_BACK = new Set([
  'set-cookie', 'www-authenticate', 'authorization', 'proxy-authenticate', 'connection', 'keep-alive', 'trailer', 'transfer-encoding', 'upgrade', 'content-encoding', 'content-length', 'alt-svc',
  'strict-transport-security', 'nel', 'report-to', 'server-timing',
])
const SESSION = 'mcp-session-id'

interface Place {
  orgId: string
  workspaceId: string
  person: string
  source: SourceRow
}

/** Whose call it is and where it goes, as the rows are now. */
async function placeOf(sources: PersonSources, orgId: string, workspaceId: string, call: Pick<PersonSourceCall, 'source' | 'for'>): Promise<Place> {
  if (!sources.enabled(orgId)) throw new No('changed', 'Signing in to sources with your own account is turned off for now.')
  return sources.deps.db.withOrg(
    orgId,
    async (tx) => {
      // only what the workspace has: another source of the organisation is not called from it
      const here = (await sourcesHere(tx, workspaceId)).find((s) => s.id === call.source)
      const source = here && (await findSource(tx, here.id))
      if (!source) throw new No('changed', 'Nobody signs in to this source with their own account here any more.')
      if ('work' in call.for && !source.unattended) throw new No('nobody', `Work that nobody waits for may not use the sign-in of a person at ${source.name}.`)
      const person = await whoseSignIn(tx, workspaceId, call.for, new Date(sources.deps.now()))
      if (!person) throw new No('nobody', `Nobody who works in this workspace now asked for this, so nobody's sign-in at ${source.name} is used.`)
      return { orgId, workspaceId, person, source }
    },
    { name: 'person_sources.call' },
  )
}

const accessFor = (sources: PersonSources, { orgId, person, source }: Place, signal: AbortSignal, refused: string | null = null): Promise<Access> =>
  accessOf(sources, { orgId, userId: person }, source, signal, refused).catch((err: unknown) => {
    if (err instanceof SignInNeeded) throw signInNeeded(source.name, err.state)
    if (err instanceof ConnectionProblem) throw new No('unreachable', `The sign-in at ${source.name} could not be renewed now. Try again in a minute.`)
    throw err
  })

type Asked = { method: SafeFetchOptions['method']; address: string; headers: Headers; body?: Uint8Array; signal: AbortSignal; timeoutMs: number }

async function ask(sources: PersonSources, source: SourceRow, secret: Secret, what: Asked): Promise<SafeResponse> {
  const answer = await askAt(sources, source, secret, what)
  const slashed = source.kind === 'mcp' && (answer.status === 307 || answer.status === 308) ? withSlash(what.address, answer.headers.get('location')) : null
  if (!slashed) return answer
  await answer.stream?.cancel().catch(() => {})
  return askAt(sources, source, secret, { ...what, address: slashed })
}

/** Many MCP servers are at `/mcp/` and send whoever asks at `/mcp` there. That is the same address, and the only redirect that is followed here. */
function withSlash(address: string, location: string | null): string | null {
  const there = new URL(address)
  there.pathname += '/'
  return location && URL.canParse(location, address) && new URL(location, address).href === there.href ? there.href : null
}

async function askAt(sources: PersonSources, source: SourceRow, secret: Secret, what: Asked): Promise<SafeResponse> {
  const headers = new Headers(what.headers)
  const address = asPerson(source.way, secret, what.address, headers)
  try {
    return await safeFetch(address, {
      out: 'sources',
      ...sources.deps.rules.rules(new URL(address)),
      method: what.method ?? 'GET',
      headers: Object.fromEntries(headers),
      ...(what.body && what.method !== 'GET' && what.method !== 'HEAD' ? { body: what.body } : {}),
      timeoutMs: what.timeoutMs,
      maxBytes: ERROR_BYTES,
      stream: true,
      answerRedirect: true,
      signal: what.signal,
    })
  } catch (err) {
    if (!(err instanceof SafeFetchError)) throw err
    throw new No('unreachable', err.reason === 'timeout' ? `${source.name} did not answer in time. Whether it did what it was asked is not known.` : err.reason === 'address_blocked' ? `The address of ${source.name} is in a network that may not be called.` : `${source.name} could not be reached.`)
  }
}

/** Whether the source takes a key, before it is kept or after it refused a call. A source that has nothing to ask for that is believed. */
export async function takesKey(sources: PersonSources, source: SourceRow, secret: Secret): Promise<boolean> {
  const { way, kind, address } = source
  if (way.by !== 'key') return true
  const target = kind === 'mcp' ? address : way.test ? addressBelow('api', address, way.test) : null
  if (!target) return true
  const isMcp = kind === 'mcp'
  const headers = new Headers({ accept: isMcp ? 'application/json, text/event-stream' : 'application/json', ...(isMcp ? { 'content-type': 'application/json' } : {}) })
  const hello = JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'nexgile', version: '1.0.0' } } })
  try {
    const res = await ask(sources, source, secret, { method: isMcp ? 'POST' : 'GET', address: target, headers, ...(isMcp ? { body: new TextEncoder().encode(hello) } : {}), signal: AbortSignal.timeout(TRY_MS), timeoutMs: TRY_MS })
    await res.stream?.cancel().catch(() => {})
    if (res.status >= 500) throw new ConnectionProblem('unreachable', 'The source does not answer.')
    return res.status !== 401 && res.status !== 403
  } catch (err) {
    if (err instanceof No) throw new ConnectionProblem('unreachable', err.message)
    throw err
  }
}

/** The first line is the call, the rest is what goes to the source. */
async function readCall(req: Request): Promise<{ call: PersonSourceCall; body: Uint8Array }> {
  const wrong = (message: string) => new ApiError('validation_failed', message)
  if (req.headers.get('content-type') !== PERSON_SOURCE_CALL_TYPE) throw new ApiError('unsupported_media_type')
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of (req.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength
    if (size > PERSON_SOURCE_BODY_BYTES + PERSON_SOURCE_LINE_BYTES) throw new ApiError('payload_too_large', `A call may send ${PERSON_SOURCE_BODY_BYTES / 1024 / 1024} MB at most.`)
    chunks.push(chunk)
  }
  const all = Buffer.concat(chunks)
  const end = all.subarray(0, PERSON_SOURCE_LINE_BYTES).indexOf(0x0a)
  if (end < 0) throw wrong('The first line of the body says what is called.')
  let line: unknown
  try {
    line = JSON.parse(all.toString('utf8', 0, end))
  } catch {
    throw wrong('The first line of the body is not JSON.')
  }
  const call = PersonSourceCall.safeParse(line)
  if (!call.success) throw new ApiError('validation_failed', undefined, { details: call.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) })
  if (all.byteLength - end - 1 > PERSON_SOURCE_BODY_BYTES) throw new ApiError('payload_too_large', `A call may send ${PERSON_SOURCE_BODY_BYTES / 1024 / 1024} MB at most.`)
  return { call: call.data, body: new Uint8Array(all.subarray(end + 1)) }
}

/** Looks from time to time whether the person may still have this answer, and ends `controller` when not. */
function watch(sources: PersonSources, place: Place, call: PersonSourceCall, signIn: string, controller: AbortController): () => void {
  let isAsking = false
  const timer = setInterval(() => {
    if (isAsking) return
    isAsking = true
    placeOf(sources, place.orgId, place.workspaceId, call)
      .then(async (now) => {
        const row = await sources.deps.db.withOrg(place.orgId, (tx) => tx.named('person_sources.still')`select 1 from person_source_sign_ins where org_id = ${place.orgId} and id = ${signIn} and ended_at is null`, { name: 'person_sources.still' })
        if (now.person !== place.person || row.length === 0) controller.abort(signInNeeded(place.source.name, 'needed'))
      })
      // the database is away: the next look tells
      .catch((err: unknown) => { if (err instanceof No) controller.abort(err) })
      .finally(() => { isAsking = false })
  }, watching.everyMs)
  timer.unref()
  return () => clearInterval(timer)
}

/** `<sign-in>~<the source's own name of the session>`: null for one that began with another sign-in. */
function sessionAt(given: string, signIn: string): string | null {
  const [of, ...rest] = given.split('~')
  return of === signIn && rest.length > 0 ? rest.join('~') : null
}
const sessionOver = () => Response.json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Session not found' } }, { status: 404, headers: { [PERSON_SOURCE_ANSWER_HEADER]: '1', 'Cache-Control': 'no-store' } })

async function answered(deps: AppDeps, c: Context<AppEnv>, told: { outcome: string; ids: Record<string, string | number> }): Promise<Response> {
  const sources = deps.personSources
  const { raw } = c.req
  if (raw.headers.has('origin')) throw new ApiError('forbidden', 'This address is for programs, not for pages.')
  const principal = await deps.runnerControl.authenticator.authenticate({ request: raw, route: ROUTES['runner.personSourceStates'], requestId: c.get('requestId'), clientIp: c.get('clientIp'), log: c.get('log') })
  if (principal.kind !== 'runner' || principal.credential !== 'session') throw new ApiError('unauthenticated')
  c.set('principal', principal)
  const { orgId, homeWorkspaceId: workspaceId, runnerInstanceId } = principal
  const tooMany = async (key: string, limit: number): Promise<void> => {
    const hit = await deps.rateLimitStore.hit(`person_sources:${key}`, limit, 60)
    if (hit.allowed) return
    deps.metrics.rateLimitRefusals.inc({ route: PERSON_SOURCE_CALL_ROUTE_ID })
    throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(Math.max(1, Math.ceil((hit.resetAt - deps.now()) / 1000))) } })
  }
  await tooMany(`runner:${runnerInstanceId}`, CALLS_PER_RUNNER_MINUTE)
  const { call, body } = await readCall(raw)

  const place = await placeOf(sources, orgId, workspaceId, call)
  const { source, person } = place
  told.ids = { org_id: orgId, workspace_id: workspaceId, source_id: source.id, user_id: person }
  await tooMany(`person:${orgId}:${person}`, CALLS_PER_PERSON_MINUTE)

  const isMcp = source.kind === 'mcp'
  const address = addressBelow(source.kind, source.address, call.path)
  if (!address || (isMcp && call.method !== 'POST' && call.method !== 'DELETE')) throw new No('not_below', `This is no address of ${source.name}.`)
  const own = new Set(ownHeaders(source.way))
  const headers = headersOn(call.headers, own, new URL(address).origin === deps.config.publicOrigin)
  headers.set('accept-encoding', 'identity')
  if (!headers.has('user-agent')) headers.set('user-agent', 'Nexgile')

  const controller = new AbortController()
  const signal = AbortSignal.any([raw.signal, controller.signal, AbortSignal.timeout(ANSWER_MS)])
  let access = await accessFor(sources, place, signal)
  const session = isMcp ? headers.get(SESSION) : null
  const call1 = async (): Promise<SafeResponse | null> => {
    if (session !== null) {
      const theirs = sessionAt(session, access.signIn)
      if (theirs === null) return null
      headers.set(SESSION, theirs)
    }
    return ask(sources, source, access.secret, { method: call.method, address, headers, body, signal, timeoutMs: PERSON_SOURCE_ANSWER_SECONDS * 1000 })
  }
  let res = await call1()
  // it can be taken back before its time, and what another call renewed a moment ago can be too
  for (let round = 0; res?.status === 401 && access.secret.by === 'tokens' && round < 2; round++) {
    access = await accessFor(sources, place, signal, access.secret.access)
    res = await call1()
  }
  if (res?.status === 401) {
    const { secret } = access
    // an API can say so about one thing; an MCP server means the sign-in
    const isOver = secret.by === 'tokens' ? isMcp : !(source.way.by === 'key' && source.way.test) || !(await takesKey(sources, source, secret).catch(() => true))
    if (isOver) {
      await endThere(sources, orgId, source, access.signIn)
      throw signInNeeded(source.name, 'ended')
    }
  }
  if (!res) {
    told.outcome = 'session_over'
    return sessionOver()
  }
  told.outcome = 'answered'
  told.ids.status = res.status

  const words = hiddenWords(access.secret)
  const back = new Headers({ [PERSON_SOURCE_ANSWER_HEADER]: '1', 'Cache-Control': 'no-store' })
  for (const [name, value] of res.headers) {
    if (NOT_BACK.has(name) || name.startsWith('x-nexgile-') || name === 'cache-control') continue
    if (name === SESSION) back.set(name, `${access.signIn}~${value}`)
    else back.set(name, words.reduce((v, word) => v.replaceAll(word, '[hidden]'), value))
  }
  const hasBody = res.status !== 204 && res.status !== 205 && res.status !== 304 && call.method !== 'HEAD'
  if (!hasBody) {
    await res.stream?.cancel().catch(() => {})
    return new Response(null, { status: res.status, headers: back })
  }
  const stop = res.stream ? watch(sources, place, call, access.signIn, controller) : () => {}
  signal.addEventListener('abort', stop, { once: true })
  const stream = withoutWords(res.stream ?? new Blob([res.body as Uint8Array<ArrayBuffer>]).stream(), words, { max: ANSWER_BYTES, onEnd: stop, onTooLong: () => controller.abort() })
  return new Response(stream, { status: res.status, headers: back })
}

export function addPersonSourceCalls(app: Hono<AppEnv>, deps: AppDeps): void {
  app.post(PERSON_SOURCE_CALL_PATH, async (c) => {
    c.set('routeId', PERSON_SOURCE_CALL_ROUTE_ID)
    c.env?.allowSilence?.(SILENCE_SECONDS)
    const began = performance.now()
    const told: { outcome: string; ids: Record<string, string | number> } = { outcome: 'refused', ids: {} }
    try {
      return await answered(deps, c, told)
    } catch (err) {
      // nothing was sent to the source yet, or it was a renewal that is written down again: the runner may ask once more
      const no = err instanceof No ? err : isDbUnavailable(err) ? new No('away', 'The platform cannot look now. Try again in a minute.') : null
      if (!no) throw err
      told.outcome = no.why
      return toErrorResponse(new ApiError(CODES[no.why], no.message, { details: { reason: no.why }, headers: { [PERSON_SOURCE_NO_HEADER]: no.why, 'Cache-Control': 'no-store', ...(no.why === 'away' ? { 'Retry-After': '1' } : {}) } }), c.get('requestId'))
    } finally {
      deps.metrics.personSourceCalls.inc({ outcome: told.outcome })
      if (told.ids.source_id) c.get('log').info("A call with a person's own sign-in", { event: 'person_sources.call', outcome: told.outcome, ...told.ids, duration_ms: Math.round(performance.now() - began) })
    }
  })
}
