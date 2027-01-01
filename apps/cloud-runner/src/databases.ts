/**
 * The runner's part of the databases of an organisation (WIS-4, docs/cloud/data-connections.md; the words are in `@nexgile/shared/databases`, the chat's side in
 * server-core `sessions/session-manager/databases.ts`): it asks platform-api with the runner's session token, for the person the turn works for.
 *
 * - **The tools** `database_*` are offered while somebody of this workspace may ask a database, as far as the last answer knew. That is asked at the start of a turn,
 *   once a minute for each person at most.
 * - **A question** takes as long as the database needs: the platform sends a line every few seconds, and the answer as the last one. When nothing comes for half
 *   a minute, or the line breaks, the question is over for both sides: the platform stops it, and the chat hears that there are no rows.
 * - **The platform is not there** when a question begins: it is tried again for a minute, with the same id, so that it is asked once whatever arrived.
 * - **The company map** (ACR-3, docs/cloud/questions-over-several-sources.md): `company_map_search`, `company_map_read` and `data_ask` are offered while the same answer says that there is a map
 *   to ask with. A question over several sources is one line to the platform, as a question to one database is, and ends in the same way. Which words of a person mean several things in the map,
 *   and what they chose, goes the same way (#2465).
 * - **A number that measures the goal of a workstream** (#2470, workstream-goals.ts) is asked in the same way, in the name of whoever set the goal.
 * - **Off:** the operator's switch `cloud.data_agent` (the heartbeat names it), and `cloud.company_map` for the map alone. A platform that does not know the routes has no databases and no map.
 *
 * No name, statement or row goes into a log line.
 */
import { DATA_ASK_ACROSS_ROUTE, DATA_ASK_ROUTE, DATA_MAP_NUMBERS_ROUTE, DATA_MAP_ROUTE, DATA_MAP_WORDS_ROUTE, DATA_NOTE_ROUTE, DATA_NUMBER_ROUTE, DATA_ROUTE, DATA_SILENCE_MS, RunnerData, RunnerDataAcrossLine, RunnerDataLine, RunnerDataMap, RunnerDataMapNumbers, RunnerDataMapWords, type RunnerDataNumber, RunnerDataNumberLine, RunnerDataProposed } from '@nexgile/platform-client/internal'
import type { AcrossAsked, AcrossQuestion, DatabaseAsked, DatabaseQuestion, DatabasesHost, DatabasesLook, DatabasesSeen } from '@nexgile/server-core/sessions'
import { setDatabasesHost } from '@nexgile/shared/databases/offered'
import type { GoalNumbersHost, NumberAnswered } from '@nexgile/server-core/threads/goal-numbers'
import { isFeatureDisabled, onDisabledFeaturesChanged } from './disabled-features.ts'
import { logEvent } from './log.ts'
import { INTERNAL_RUNNER_PREFIX, PlatformApiError, type PlatformApi } from './platform-api.ts'

/** OPS-16's switch. */
export const DATABASES_FEATURE = 'cloud.data_agent'
export const COMPANY_MAP_FEATURE = 'cloud.company_map'
/** So long it is known whether somebody may ask one. */
export const DATABASES_KNOWN_MS = 60_000
/** After an answer that did not come, no turn waits for another one this long. */
export const DATABASES_UNREACHABLE_MS = 30_000
/** Between the tries to begin a question while the platform is away. */
export const DATABASES_AGAIN_MS = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000]
/** What an answer may have: the platform gives less. */
const LONGEST_LINE = 64 * 1024 * 1024

const NO_MAP: RunnerDataMap = { tables: 0, rules: '', text: '', unknown: [], notes: { items: [], isMore: false }, away: [] }
const NOTHING: RunnerData = { databases: [], tables: null, named: null, notes: null, map: null }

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
  /** #2470: numbers of the company map that measure a goal. */
  numbers: Omit<GoalNumbersHost, 'stands'>
  stop(): void
}

/** What somebody may ask, as far as the last answer knew. */
interface Has {
  database: boolean
  map: boolean
}
const readOne = (text: unknown): DatabaseAsked | null => {
  const line = RunnerDataLine.parse(text)
  return line.line === 'answer' ? { answer: line.answer } : line.line === 'estimate' ? { estimate: line.estimate } : line.line === 'no' ? line.why : null
}
const readAcross = (text: unknown): AcrossAsked | null => {
  const line = RunnerDataAcrossLine.parse(text)
  return line.line === 'answer' ? { answer: line.answer } : line.line === 'no' ? line.why : null
}
const readNumber = (text: unknown): NumberAnswered | null => {
  const line = RunnerDataNumberLine.parse(text)
  if (line.line === 'wait') return null
  if (line.line === 'answer') {
    const value = Number(line.value)
    return line.value.trim() === '' || !Number.isFinite(value) ? { no: 'What the sources gave is no number.', isAway: false } : { value, meaning: line.meaning }
  }
  return line.why === 'off' ? 'off' : { no: line.message || 'The number could not be asked.', isAway: line.why === 'away' || line.why === 'failed' }
}

export function createDatabases({ api, token, now = Date.now, fetch: doFetch = (url, init) => fetch(url, init), silenceMs = DATA_SILENCE_MS, againMs = DATABASES_AGAIN_MS }: DatabasesOptions): RunnerDatabases {
  /** Whether each person may ask one, and when that was asked. */
  const known = new Map<string, { at: number; has: Promise<Has | null> }>()
  const has = new Map<string, Has>()
  let silentUntil = 0

  const isOff = () => isFeatureDisabled(DATABASES_FEATURE)
  const isMapOff = () => isOff() || isFeatureDisabled(COMPANY_MAP_FEATURE)
  const isOffered = () => !isOff() && [...has.values()].some(({ database }) => database)
  const isMapOffered = () => !isMapOff() && [...has.values()].some(({ map }) => map)
  const offer = () => setDatabasesHost(isOffered, isMapOffered)
  const know = (person: string, now: Has): void => {
    const before = [isOffered(), isMapOffered()]
    has.set(person, now)
    if (before[0] !== isOffered() || before[1] !== isMapOffered()) offer()
  }
  offer()
  const stopListening = onDisabledFeaturesChanged(() => {
    known.clear()
    offer()
  })

  async function see(question: DatabasesLook): Promise<(DatabasesSeen & Pick<RunnerData, 'map'>) | 'off' | 'unreachable'> {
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

  /** One try. `again`: nobody was there, and nothing was asked as far as we know. `read`: what the last line says; null for a line that is not the last one. */
  async function once<Question extends object & Partial<Pick<DatabaseQuestion, 'chatId' | 'from'>>, Asked>(route: string, question: Question, read: (line: unknown) => Asked | null, signal: AbortSignal): Promise<Asked | 'again' | 'no_connection' | 'failed' | 'lost' | 'stopped'> {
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
      const response = await doFetch(`${api.baseUrl}${INTERNAL_RUNNER_PREFIX}${route}`, {
        method: 'POST', headers: { authorization: `Bearer ${token()}`, 'content-type': 'application/json' }, body: JSON.stringify(question), signal: AbortSignal.any([signal, silence.signal]),
      })
      body = response.body
      if (!response.ok || !body) {
        // a platform from before ACR-5 does not know these two, and has no rule about rows that they are for
        if (response.status === 400 && (question.chatId !== undefined || question.from !== undefined)) {
          const { chatId: _chat, from: _from, ...rest } = question
          await body?.cancel().catch(() => undefined)
          return await once(route, rest as Question, read, signal)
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
          const last = read(JSON.parse(text))
          if (last !== null) return last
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

  /** Until the platform is there, with the same question, so that it is asked once. */
  async function patiently<Asked>(isSwitchedOff: () => boolean, ask: () => Promise<Asked | 'again'>, signal: AbortSignal): Promise<Asked | 'off' | 'stopped' | 'unreachable'> {
    for (let attempt = 0; ; attempt++) {
      if (isSwitchedOff()) return 'off'
      if (signal.aborted) return 'stopped'
      const asked = await ask()
      if (asked !== 'again') return asked as Exclude<typeof asked, 'again'>
      const wait = againMs[attempt]
      if (wait === undefined) return 'unreachable'
      await new Promise<void>((resolve) => {
        const go = () => { clearTimeout(timer); signal.removeEventListener('abort', go); resolve() }
        const timer = setTimeout(go, wait)
        signal.addEventListener('abort', go)
      })
    }
  }

  return {
    see,
    async look(personId) {
      if (isOff() || now() < silentUntil) return
      const before = known.get(personId)
      if (before && now() - before.at < DATABASES_KNOWN_MS) return void (await before.has)
      const answer = see({ what: 'list', personId }).then((seen): Has | null => (typeof seen === 'string' ? null : { database: seen.databases.length > 0, map: (seen.map?.tables ?? 0) > 0 }))
      known.set(personId, { at: now(), has: answer })
      const there = await answer
      if (there === null) {
        silentUntil = now() + DATABASES_UNREACHABLE_MS
        known.delete(personId)
      } else if (!isOff()) know(personId, there)
    },
    async map(look) {
      if (isMapOff()) return 'off'
      try {
        return await api.call({ method: 'POST', route: DATA_MAP_ROUTE, token: token(), body: look, schema: RunnerDataMap })
      } catch (error) {
        // a platform from before ACR-3 has no map
        return error instanceof PlatformApiError && (error.status === 404 || error.status === 400) ? NO_MAP : 'unreachable'
      }
    },
    async words(ask) {
      if (isMapOff()) return 'off'
      try {
        return await api.call({ method: 'POST', route: DATA_MAP_WORDS_ROUTE, token: token(), body: ask, schema: RunnerDataMapWords })
      } catch (error) {
        // a platform from before #2465 knows of no word, and the agent reads beside the tables what is unclear
        return error instanceof PlatformApiError && (error.status === 404 || error.status === 400) ? { several: [], kept: false } : 'unreachable'
      }
    },
    async askAcross(question, signal) {
      const begun = performance.now()
      const asked = await patiently(isMapOff, () => once(DATA_ASK_ACROSS_ROUTE, question, readAcross, signal), signal)
      // no such route: a platform that went back to an older release in the middle
      const end: AcrossAsked = asked === 'no_connection' ? 'off' : asked
      logEvent('runner.database_asked', { end: typeof end === 'string' ? end : end.answer.state, parts: typeof end === 'string' ? 0 : end.answer.parts.length, ms: Math.round(performance.now() - begun) })
      return end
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
      const asked: DatabaseAsked = await patiently(isOff, () => once(DATA_ASK_ROUTE, question, readOne, signal), signal)
      logEvent('runner.database_asked', { end: typeof asked === 'string' ? asked : 'estimate' in asked ? 'estimate' : asked.answer.state, ms: Math.round(performance.now() - begun) })
      return asked
    },
    numbers: {
      isOn: () => !isMapOff(),
      async find(personId, words) {
        if (isMapOff()) return 'off'
        try {
          return await api.call({ method: 'POST', route: DATA_MAP_NUMBERS_ROUTE, token: token(), body: { personId, words }, schema: RunnerDataMapNumbers })
        } catch (error) {
          return error instanceof PlatformApiError && (error.status === 404 || error.status === 400) ? { numbers: [], isMore: false } : 'unreachable'
        }
      },
      async ask({ goal, ...question }, signal) {
        const begun = performance.now()
        const body: RunnerDataNumber = { ...question, goal: goal && { projectId: goal.projectId, goalId: goal.goalId, version: goal.version, now: goal.now } }
        const asked = await patiently(isMapOff, () => once(DATA_NUMBER_ROUTE, body, readNumber, signal), signal)
        const end: NumberAnswered = asked === 'no_connection' ? 'off' : asked === 'failed' || asked === 'lost' ? { no: 'The platform gave no answer that can be read.', isAway: true } : asked
        logEvent('runner.goal_number_asked', { end: typeof end === 'string' ? end : 'no' in end ? (end.isAway ? 'away' : 'no') : 'answer', ms: Math.round(performance.now() - begun) })
        return end
      },
    },
    stop() {
      stopListening()
      setDatabasesHost(null)
    },
  }
}
