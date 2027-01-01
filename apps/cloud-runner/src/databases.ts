/**
 * The runner's part of the databases of an organisation (WIS-4, docs/cloud/data-connections.md; the words are in `@nexgile/shared/databases`, the chat's side in
 * server-core `sessions/session-manager/databases.ts`): it asks platform-api with the runner's session token, for the person the turn works for.
 *
 * - **The tools** `database_*` are offered while somebody of this workspace may ask a database, as far as the last answer knew. That is asked at the start of a turn,
 *   once a minute for each person at most.
 * - **A question** takes as long as the database needs: the platform sends a line every few seconds, and the answer as the last one. When nothing comes for half
 *   a minute, or the line breaks, the question is over for both sides: the platform stops it, and the chat hears that there are no rows.
 * - **The platform is not there** when a question begins: it is tried again for a minute, with the same id, so that it is asked once whatever arrived.
 * - **Off:** the operator's switch `cloud.data_agent` (the heartbeat names it). A platform that does not know the routes has no databases.
 *
 * No name, statement or row goes into a log line.
 */
import { DATA_ASK_ROUTE, DATA_NOTE_ROUTE, DATA_ROUTE, DATA_SILENCE_MS, RunnerData, RunnerDataLine, RunnerDataProposed } from '@nexgile/platform-client/internal'
import type { DatabaseAsked, DatabaseQuestion, DatabasesHost, DatabasesLook, DatabasesSeen } from '@nexgile/server-core/sessions'
import { setDatabasesHost } from '@nexgile/shared/databases/offered'
import { isFeatureDisabled, onDisabledFeaturesChanged } from './disabled-features.ts'
import { logEvent } from './log.ts'
import { INTERNAL_RUNNER_PREFIX, PlatformApiError, type PlatformApi } from './platform-api.ts'

/** OPS-16's switch. */
export const DATABASES_FEATURE = 'cloud.data_agent'
/** So long it is known whether somebody may ask one. */
export const DATABASES_KNOWN_MS = 60_000
/** After an answer that did not come, no turn waits for another one this long. */
export const DATABASES_UNREACHABLE_MS = 30_000
/** Between the tries to begin a question while the platform is away. */
export const DATABASES_AGAIN_MS = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000]
/** What an answer may have: the platform gives less. */
const LONGEST_LINE = 64 * 1024 * 1024

const NOTHING: DatabasesSeen = { databases: [], tables: null, named: null, notes: null }

export interface DatabasesOptions {
  /** Its own one, with a short timeout (`createPlatformApi`): a turn waits for it. */
  api: PlatformApi
  /** The runner's session token now. */
  token: () => string
  now?: () => number
  fetch?: (url: string, init: RequestInit) => Promise<Response>
  silenceMs?: number
  againMs?: readonly number[]
}

export interface RunnerDatabases extends DatabasesHost {
  stop(): void
}

export function createDatabases({ api, token, now = Date.now, fetch: doFetch = (url, init) => fetch(url, init), silenceMs = DATA_SILENCE_MS, againMs = DATABASES_AGAIN_MS }: DatabasesOptions): RunnerDatabases {
  /** Whether each person may ask one, and when that was asked. */
  const known = new Map<string, { at: number; has: Promise<boolean | null> }>()
  const has = new Map<string, boolean>()
  let silentUntil = 0

  const isOff = () => isFeatureDisabled(DATABASES_FEATURE)
  const isOffered = () => !isOff() && [...has.values()].some(Boolean)
  const offer = () => setDatabasesHost(isOffered)
  const know = (person: string, isThere: boolean): void => {
    const before = isOffered()
    has.set(person, isThere)
    if (before !== isOffered()) offer()
  }
  offer()
  const stopListening = onDisabledFeaturesChanged(() => {
    known.clear()
    offer()
  })

  async function see(question: DatabasesLook): Promise<DatabasesSeen | 'off' | 'unreachable'> {
    if (isOff()) return 'off'
    try {
      return await api.call({ method: 'POST', route: DATA_ROUTE, token: token(), body: question, schema: RunnerData })
    } catch (error) {
      // createPlatformApi logged the attempt. A platform without the route, or one that says no to this question, is there.
      if (error instanceof PlatformApiError && error.status === 400 && question.what === 'notes') return see({ what: 'describe', personId: question.personId, connection: question.connection })
      if (error instanceof PlatformApiError && (error.status === 404 || error.status === 400)) return NOTHING
      return 'unreachable'
    }
  }

  /** One try. `again`: nobody was there, and nothing was asked as far as we know. */
  async function once(question: DatabaseQuestion, signal: AbortSignal): Promise<DatabaseAsked | 'again'> {
    const silence = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const heard = () => {
      clearTimeout(timer)
      timer = setTimeout(() => silence.abort(), silenceMs)
    }
    heard()
    let hasBegun = false
    let body: ReadableStream<Uint8Array> | null = null
    try {
      const response = await doFetch(`${api.baseUrl}${INTERNAL_RUNNER_PREFIX}${DATA_ASK_ROUTE}`, {
        method: 'POST', headers: { authorization: `Bearer ${token()}`, 'content-type': 'application/json' }, body: JSON.stringify(question), signal: AbortSignal.any([signal, silence.signal]),
      })
      body = response.body
      if (!response.ok || !body) {
        // a platform from before ACR-5 does not know these two, and has no rule about rows that they are for
        if (response.status === 400 && (question.chatId !== undefined || question.from !== undefined)) {
          const { chatId: _chat, from: _from, ...rest } = question
          await body?.cancel().catch(() => undefined)
          return await once(rest, signal)
        }
        return response.status >= 500 || response.status === 429 ? 'again' : response.status === 404 ? 'no_connection' : 'failed'
      }
      const decoder = new TextDecoder()
      // an answer is one long line, so what came is put together only where a line ends
      let parts: string[] = []
      let length = 0
      for await (const value of body) {
        hasBegun = true
        heard()
        const came = decoder.decode(value, { stream: true })
        length += came.length
        if (length > LONGEST_LINE) return 'failed'
        parts.push(came)
        if (!came.includes('\n')) continue
        const lines = parts.join('').split('\n')
        parts = [lines.pop()!]
        length = parts[0]!.length
        for (const text of lines) {
          const line = RunnerDataLine.parse(JSON.parse(text))
          if (line.line === 'answer') return { answer: line.answer }
          if (line.line === 'estimate') return { estimate: line.estimate }
          if (line.line === 'no') return line.why
        }
      }
      return hasBegun ? 'lost' : 'again'
    } catch (error) {
      if (signal.aborted) return 'stopped'
      // a last line that is no answer of ours: a platform that is newer than this runner
      if (error instanceof SyntaxError || (error instanceof Error && error.name === 'ZodError')) return 'failed'
      return hasBegun ? 'lost' : 'again'
    } finally {
      clearTimeout(timer)
      // leaving the loop ended it already, but for an answer that nobody read
      if (body && !body.locked) await body.cancel().catch(() => undefined)
    }
  }

  return {
    see,
    async look(personId) {
      if (isOff() || now() < silentUntil) return
      const before = known.get(personId)
      if (before && now() - before.at < DATABASES_KNOWN_MS) return void (await before.has)
      const answer = see({ what: 'list', personId }).then((seen) => (typeof seen === 'string' ? null : seen.databases.length > 0))
      known.set(personId, { at: now(), has: answer })
      const isThere = await answer
      if (isThere === null) {
        silentUntil = now() + DATABASES_UNREACHABLE_MS
        known.delete(personId)
      } else if (!isOff()) know(personId, isThere)
    },
    async propose(note) {
      if (isOff()) return 'off'
      try {
        return (await api.call({ method: 'POST', route: DATA_NOTE_ROUTE, token: token(), body: note, schema: RunnerDataProposed })).result
      } catch (error) {
        if (!(error instanceof PlatformApiError)) return 'unreachable'
        // 404: a platform from before WIS-5 keeps no notes
        return error.status === 404 ? 'off' : error.status === 400 ? 'refused' : 'unreachable'
      }
    },
    async ask(question, signal) {
      const begun = performance.now()
      const over = (asked: DatabaseAsked): DatabaseAsked => {
        logEvent('runner.database_asked', { end: typeof asked === 'string' ? asked : 'estimate' in asked ? 'estimate' : asked.answer.state, ms: Math.round(performance.now() - begun) })
        return asked
      }
      for (let attempt = 0; ; attempt++) {
        if (isOff()) return over('off')
        if (signal.aborted) return over('stopped')
        const asked = await once(question, signal)
        if (asked !== 'again') return over(asked)
        const wait = againMs[attempt]
        if (wait === undefined) return over('unreachable')
        await new Promise<void>((resolve) => {
          const go = () => { clearTimeout(timer); signal.removeEventListener('abort', go); resolve() }
          const timer = setTimeout(go, wait)
          signal.addEventListener('abort', go)
        })
      }
    },
    stop() {
      stopListening()
      setDatabasesHost(null)
    },
  }
}
