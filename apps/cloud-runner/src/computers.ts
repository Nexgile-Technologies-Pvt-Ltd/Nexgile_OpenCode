/**
 * The runner's part of the folders of people's own computers (CLI-7, docs/desktop/share-a-folder.md; the words are in `@nexgile/shared/computers`, the chat's side in
 * server-core `sessions/session-manager/computers.ts`): it asks platform-api with the runner's session token, for the person who writes in their own chat.
 *
 * - **Which computers there are** is asked at the start of a turn, once in half a minute for each person at most, and again before a call.
 * - **A call** has a number that stays the same when it is sent again: the computer does nothing twice. A line comes every few seconds while it works or waits for its
 *   person. When the line to the platform, or the one from there to the computer, breaks in the middle, the same call is sent again for a while, so that its answer is
 *   not lost; a computer that is not there when a call begins is said at once.
 * - **Off:** the operator's switch `cloud.local_folder` (the heartbeat names it). A platform that does not know the routes has no computers.
 *
 * No name, path, command or content goes into a log line.
 */
import { COMPUTER_CALL_ROUTE, COMPUTER_SILENCE_MS, COMPUTERS_ROUTE, type RunnerComputer, type RunnerComputerCall, RunnerComputerLine, RunnerComputers } from '@nexgile/platform-client/internal'
import type { ComputerAnswer, ComputerAsk, ComputersHost } from '@nexgile/server-core/sessions'
import { isFeatureDisabled } from './disabled-features.ts'
import { logEvent } from './log.ts'
import { INTERNAL_RUNNER_PREFIX, PlatformApiError, type PlatformApi } from './platform-api.ts'

export const COMPUTERS_FEATURE = 'cloud.local_folder'
/** So long it is known which computers a person has. */
export const COMPUTERS_KNOWN_MS = 30_000
/** After an answer that did not come, no turn waits for another one this long. */
export const COMPUTERS_UNREACHABLE_MS = 30_000
/** Between the tries of one call. Together over a minute: the platform may be away for that long. */
export const COMPUTERS_AGAIN_MS = [500, 1_000, 2_000, 4_000, 8_000, 15_000, 15_000, 20_000]
/** So long the same call is sent again to a computer whose line broke in the middle. */
export const COMPUTERS_LOST_MS = 30_000
/** One line, with a part of a file in it. The platform sends less. */
const LONGEST_LINE = 8 * 1024 * 1024

export interface ComputersOptions {
  /** Its own one, with a short timeout (`createPlatformApi`): a turn waits for it. */
  api: PlatformApi
  /** The runner's session token now. */
  token: () => string
  now?: () => number
  fetch?: (url: string, init: RequestInit) => Promise<Response>
  silenceMs?: number
  againMs?: readonly number[]
  lostMs?: number
}

/** `broke`: the line ended without an answer. `isBegun`: something came before, so the call may have been done. */
type Tried = ComputerAnswer | { broke: { isBegun: boolean } }

export function createComputers({ api, token, now = Date.now, fetch: doFetch = (url, init) => fetch(url, init), silenceMs = COMPUTER_SILENCE_MS, againMs = COMPUTERS_AGAIN_MS, lostMs = COMPUTERS_LOST_MS }: ComputersOptions): ComputersHost {
  const known = new Map<string, { at: number; computers: readonly RunnerComputer[] }>()
  let silentUntil = 0
  const isOff = () => isFeatureDisabled(COMPUTERS_FEATURE)

  async function once(call: ComputerAsk, { signal, waits }: Parameters<ComputersHost['ask']>[1]): Promise<Tried> {
    const silence = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const heard = () => {
      clearTimeout(timer)
      timer = setTimeout(() => silence.abort(), silenceMs)
    }
    heard()
    let isBegun = false
    let body: ReadableStream<Uint8Array> | null = null
    try {
      const { content, ...rest } = call
      const asked: RunnerComputerCall = { ...rest, ...(content ? { content: content.toString('base64') } : {}) }
      const response = await doFetch(`${api.baseUrl}${INTERNAL_RUNNER_PREFIX}${COMPUTER_CALL_ROUTE}`, {
        method: 'POST', headers: { authorization: `Bearer ${token()}`, 'content-type': 'application/json' }, body: JSON.stringify(asked), signal: AbortSignal.any([signal, silence.signal]),
      })
      body = response.body
      if (!response.ok || !body) return response.status >= 500 || response.status === 429 ? { broke: { isBegun: false } } : { notAsked: response.status === 404 ? 'off' : 'failed' }
      const decoder = new TextDecoder()
      const parts: Buffer[] = []
      let open = ''
      for await (const came of body) {
        heard()
        open += decoder.decode(came, { stream: true })
        const lines = open.split('\n')
        open = lines.pop()!
        if (open.length > LONGEST_LINE) return { notAsked: 'failed' }
        for (const text of lines) {
          if (text.trim() === '') continue
          const line = RunnerComputerLine.parse(JSON.parse(text))
          // from here on the computer may have it
          isBegun = true
          if (line.line === 'wait') {
            waits(line.asks)
          } else if (line.line === 'part') parts.push(Buffer.from(line.data, 'base64'))
          else if (line.line === 'said') return { said: line.said, content: line.said.did === 'read' ? Buffer.concat(parts) : null }
          else if (line.line === 'no') return { no: line.no }
          else return { notAsked: line.why }
        }
      }
      return { broke: { isBegun } }
    } catch (error) {
      if (signal.aborted) return { notAsked: 'stopped' }
      // a line that is none of ours: a platform that is newer than this runner
      if (error instanceof SyntaxError || (error instanceof Error && error.name === 'ZodError')) return { notAsked: 'failed' }
      return { broke: { isBegun } }
    } finally {
      clearTimeout(timer)
      if (body && !body.locked) await body.cancel().catch(() => undefined)
    }
  }

  const pause = (ms: number, signal: AbortSignal): Promise<void> => new Promise((resolve) => {
    const go = () => { clearTimeout(timer); signal.removeEventListener('abort', go); resolve() }
    const timer = setTimeout(go, ms)
    signal.addEventListener('abort', go)
  })

  return {
    async see(personId, { isQuick = false } = {}) {
      if (isOff()) return 'off'
      const before = known.get(personId)
      if (isQuick && before && now() - before.at < COMPUTERS_KNOWN_MS) return before.computers
      if (isQuick && now() < silentUntil) return before?.computers ?? 'unreachable'
      try {
        const { computers, reach } = await api.call({ method: 'POST', route: COMPUTERS_ROUTE, token: token(), body: { personId }, schema: RunnerComputers })
        const there = reach === 'off' ? [] : computers
        known.set(personId, { at: now(), computers: there })
        silentUntil = 0
        return there
      } catch (error) {
        // createPlatformApi logged the attempt. A platform without the route is there, and has no computers.
        if (error instanceof PlatformApiError && error.status === 404) return []
        silentUntil = now() + COMPUTERS_UNREACHABLE_MS
        return 'unreachable'
      }
    },
    async ask(call, o) {
      const began = performance.now()
      const over = (came: ComputerAnswer): ComputerAnswer => {
        logEvent('runner.computer_asked', { what: call.what.do, end: 'said' in came ? 'done' : 'no' in came ? came.no.why : came.notAsked, ms: Math.round(performance.now() - began) })
        return came
      }
      /** When the line broke after the computer may have had the call. */
      let lostAt: number | null = null
      for (let attempt = 0; ; attempt++) {
        if (o.signal.aborted) return over({ notAsked: 'stopped' })
        if (isOff()) return over({ notAsked: 'off' })
        const came = await once(call, o)
        if ('broke' in came) {
          if (came.broke.isBegun) lostAt ??= performance.now()
        } else if ('notAsked' in came && came.notAsked === 'lost') lostAt ??= performance.now()
        // it is not there yet again: the answer of before may still come
        else if (!('notAsked' in came && came.notAsked === 'away' && lostAt !== null)) return over(came)
        const isOver = lostAt !== null && !('broke' in came) && performance.now() - lostAt > lostMs
        const wait = againMs[attempt]
        if (isOver || wait === undefined) return over({ notAsked: lostAt === null ? 'unreachable' : 'lost' })
        await pause(wait, o.signal)
      }
    },
  }
}
