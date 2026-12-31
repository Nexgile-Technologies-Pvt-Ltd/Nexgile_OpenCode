/**
 * CTL-7, the runner's half of the calls to a source with a person's own sign-in (`@nexgile/platform-client` internal/person-sources.ts,
 * docs/adr/0049-calls-with-a-persons-sign-in.md). The platform makes them: here one goes out with the name of the person whom it is for,
 * and what comes back is the source's own answer.
 *
 * **Nothing is done twice.** What did not reach the platform, and what the platform says that it did not send on, is asked again for a
 * good while, so that a new copy of the platform or a database that starts again is only a pause. When an answer gets lost on its way,
 * only a question is asked again. Anything else may have been done, and the agent hears just that.
 */
import {
  PERSON_SOURCE_ANSWER_HEADER,
  PERSON_SOURCE_CALL_PATH,
  PERSON_SOURCE_CALL_TYPE,
  PERSON_SOURCE_LINE_BYTES,
  PERSON_SOURCE_NO_HEADER,
  PERSON_SOURCE_NOS,
  PERSON_SOURCES_ROUTE,
  RunnerPersonSources,
  RunnerPersonSourceStates,
  type PersonSourceFor,
  type PersonSourceNo,
  type ReportedSource,
} from '@nexgile/platform-client/internal'
import { OwnSignInRefusal, ownSignInWords, type OwnSignInCall, type OwnSignInRule, type SourceForOne } from '@nexgile/shared/sources/own-sign-ins'
import { PlatformApiError, type PlatformApi } from '../platform-api.ts'

/**
 * For so long a call that was not made waits for the platform. A tool of an MCP server is given up after a minute, and what the agent heard
 * is over must not be done afterwards.
 */
export const PATIENCE_MS = 45_000
const FIRST_WAIT_MS = 500
const LONGEST_WAIT_MS = 5_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** What an MCP server is only asked. A tool is not among them: what it does, only the server knows. */
const ONLY_ASKS = new Set(['initialize', 'ping', 'tools/list', 'resources/list', 'resources/templates/list', 'resources/read', 'prompts/list', 'prompts/get', 'completion/complete'])

export interface PersonSourcesConnection {
  /** `off`: the organisation has it switched off. Null: the platform did not answer. */
  report(sources: readonly ReportedSource[]): Promise<RunnerPersonSources | 'off' | null>
  states(who: SourceForOne, ids: readonly string[]): Promise<RunnerPersonSourceStates | 'off' | null>
  /** Throws an `OwnSignInRefusal`; the one of a missing sign-in without its person. */
  call(who: SourceForOne, rule: OwnSignInRule, call: OwnSignInCall): Promise<Response>
}

export interface PersonSourcesConnectionOptions {
  /** With a short timeout: a turn waits for it. */
  api: PlatformApi
  token: () => string
  fetch?: (url: string, init: RequestInit) => Promise<Response>
  patienceMs?: number
  now?: () => number
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
}

const forOf = (who: SourceForOne): PersonSourceFor => (who.kind === 'person' ? { person: who.id } : { work: who.name })

/** Somebody without an id of the platform (a session of the desktop, moved here) has no sign-in on it. */
const isKnown = (who: SourceForOne): boolean => (who.kind === 'person' ? UUID.test(who.id) : who.name.length > 0 && who.name.length <= 200)

/** The program was not reached at all, so it cannot have done anything. */
function isNotSent(error: unknown): boolean {
  const { code } = (error ?? {}) as { code?: unknown }
  return code === 'ConnectionRefused' || code === 'ECONNREFUSED' || code === 'FailedToOpenSocket' || code === 'ENOTFOUND' || code === 'EAI_AGAIN'
}

function onlyAsks({ method, body, path }: OwnSignInCall): boolean {
  if (method === 'GET' || method === 'HEAD') return true
  if (method !== 'POST' || path !== '' || !body) return false
  try {
    const said = JSON.parse(body) as { method?: unknown }
    return typeof said.method === 'string' && (ONLY_ASKS.has(said.method) || said.method.startsWith('notifications/'))
  } catch {
    return false
  }
}

async function wordsOf(answer: Response): Promise<string | undefined> {
  const said = (await answer.json().catch(() => null)) as { error?: { message?: unknown } } | null
  return typeof said?.error?.message === 'string' ? said.error.message : undefined
}

export function createPersonSourcesConnection(o: PersonSourcesConnectionOptions): PersonSourcesConnection {
  const { api, token, now = Date.now, patienceMs = PATIENCE_MS } = o
  const send = o.fetch ?? ((url, init) => fetch(url, init))
  const sleep = o.sleep ?? ((ms, signal) => new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
  }))
  const answered = <T>(asked: Promise<T>): Promise<T | 'off' | null> =>
    asked.catch((error: unknown) => (error instanceof PlatformApiError && error.status === 404 ? 'off' as const : null))

  return {
    report: (sources) => answered(api.call({ method: 'POST', route: PERSON_SOURCES_ROUTE, token: token(), body: { sources }, schema: RunnerPersonSources })),

    states: (who, ids) => {
      if (!isKnown(who)) return Promise.resolve({ person: null, states: [] })
      return answered(api.call({ method: 'POST', route: `${PERSON_SOURCES_ROUTE}/states`, token: token(), body: { for: forOf(who), ids }, schema: RunnerPersonSourceStates }))
    },

    async call(who, rule, call) {
      if (!isKnown(who)) throw new OwnSignInRefusal('nobody', ownSignInWords.nobody(rule))
      const line = Buffer.from(`${JSON.stringify({ source: rule.id, for: forOf(who), method: call.method, path: call.path, headers: call.headers })}\n`)
      if (line.byteLength > PERSON_SOURCE_LINE_BYTES) throw new OwnSignInRefusal('not_below', `The address or the headers of this call to ${rule.name} are too long.`)
      const body = call.body === undefined ? line : Buffer.concat([line, Buffer.from(call.body)])
      const mayRepeat = onlyAsks(call)
      const away = () => new OwnSignInRefusal('away', ownSignInWords.away(rule))
      const lost = () => new OwnSignInRefusal('unreachable', `The answer of ${rule.name} got lost on its way. Whether it did what it was asked is not known: look there before you ask for it again.`)
      const until = now() + Math.min(patienceMs, call.patienceMs ?? patienceMs)
      let wait = FIRST_WAIT_MS
      /** Waits a moment, or gives up with `error`. */
      const again = async (error: () => Error, atLeast = 0): Promise<void> => {
        const ms = Math.max(wait, atLeast)
        if (now() + ms > until) throw error()
        await sleep(ms, call.signal)
        call.signal?.throwIfAborted()
        wait = Math.min(wait * 2, LONGEST_WAIT_MS)
      }

      for (;;) {
        call.signal?.throwIfAborted()
        let answer: Response
        try {
          answer = await send(`${api.baseUrl}${PERSON_SOURCE_CALL_PATH}`, {
            method: 'POST',
            headers: { authorization: `Bearer ${token()}`, 'content-type': PERSON_SOURCE_CALL_TYPE },
            body,
            redirect: 'manual',
            // one that was kept open may be closed at the other end in this moment, and then nobody knows what arrived
            ...(mayRepeat ? {} : { keepalive: false }),
            ...(call.signal ? { signal: call.signal } : {}),
          })
        } catch (error) {
          call.signal?.throwIfAborted()
          if (!mayRepeat && !isNotSent(error)) throw lost()
          await again(away)
          continue
        }
        if (answer.headers.has(PERSON_SOURCE_ANSWER_HEADER)) return withoutMarks(answer)
        const no = answer.headers.get(PERSON_SOURCE_NO_HEADER)
        const words = await wordsOf(answer)
        if (no && no !== 'away') throw new OwnSignInRefusal(isNo(no) ? no : 'unreachable', words ?? `${rule.name} was not asked.`)
        if (no === 'away') {
          await again(away)
          continue
        }
        // Not the platform's answer to a call: the token is a new one in a moment, there were too many, or something in between spoke
        if (answer.status === 401) await again(away)
        else if (answer.status === 429) await again(() => new OwnSignInRefusal('away', `This workspace asked ${rule.name} too often in the last minute. Try again in a minute.`), Number(answer.headers.get('retry-after')) * 1000 || 0)
        else if (answer.status >= 500) {
          if (!mayRepeat) throw lost()
          await again(away)
        } else throw new OwnSignInRefusal('unreachable', words ?? `${rule.name} was not asked.`)
      }
    },
  }
}

const isNo = (no: string): no is PersonSourceNo => (PERSON_SOURCE_NOS as readonly string[]).includes(no)

function withoutMarks(answer: Response): Response {
  const headers = new Headers(answer.headers)
  headers.delete(PERSON_SOURCE_ANSWER_HEADER)
  const isEmpty = answer.status === 204 || answer.status === 205 || answer.status === 304
  return new Response(isEmpty ? null : answer.body, { status: answer.status, statusText: answer.statusText, headers })
}
