/** The service that opens files of old Office programs, and prints files as PDFs, as the Runtime sees it: on another machine, or in another container, and it may be away. */
import { pause, systemClock } from '../../clock/index.ts'
import { type Clock, NotNow } from '../../contracts/index.ts'
import type { OwnProcessAnswer, RunOptions, WorksOnBytes } from '../../own-process/index.ts'
import { MOST_BYTES, NO_ROOM, OfficeAnswer, OfficeState } from './order.ts'

/** A file waits for others there, and is read then. Each takes a minute at most. */
const ANSWER_MS = 240_000
const STATE_MS = 5_000
/** Between the tries when the service has too much to do, and when it is just being started anew. */
const PAUSES_MS = [500, 1_000, 2_000, 4_000, 8_000]
const BUSY_MS = 60_000
/** A line that breaks so often in a row while one file is read: that file brings the service down, and the next try would do it again. */
const MOST_BROKEN = 3

/**
 * The service cannot open the file now, so nothing was read. It passes: the operators have heard of it, and a run waits until the service is
 * back. The file does not count as one that cannot be read.
 */
export class OfficeAway extends NotNow {
  constructor(readonly why: string) {
    super(`A file of an Office program cannot be opened or printed now: ${why}`)
  }
}

export interface RemoteOfficeOptions {
  /** `http://agents-office:4170`. */
  address: string
  key: string
  fetch?: (url: string, init: RequestInit) => Promise<Response>
  /** For a test. */
  clock?: Clock
}

export class RemoteOffice implements WorksOnBytes {
  constructor(private readonly options: RemoteOfficeOptions) {}

  /** Throws `OfficeAway`, with the reason in words for an operator. */
  async state(): Promise<OfficeState> {
    let response: Response
    try {
      response = await this.ask('/v1/state', { signal: AbortSignal.timeout(STATE_MS) })
    } catch {
      throw new OfficeAway(NO_ANSWER)
    }
    if (!response.ok) throw new OfficeAway(wordsOf(response.status))
    const state = OfficeState.safeParse(await response.json().catch(() => null))
    if (!state.success) throw new OfficeAway(NO_SENSE)
    return state.data
  }

  async run(bytes: Uint8Array, { args = [], signal }: RunOptions = {}): Promise<OwnProcessAnswer> {
    if (bytes.byteLength > MOST_BYTES) return { ok: false, why: 'too_much' }
    const { clock = systemClock } = this.options
    const until = clock.now().getTime() + BUSY_MS
    let broken = 0
    for (let tries = 0; ; tries++) {
      signal?.throwIfAborted()
      const body = new FormData()
      body.set('order', JSON.stringify(args))
      body.set('file', new Blob([bytes as Uint8Array<ArrayBuffer>]))
      let why = NO_ANSWER
      let mayWait = tries < PAUSES_MS.length - 1
      try {
        const time = AbortSignal.timeout(ANSWER_MS)
        const response = await this.ask('/v1/read', { method: 'POST', body, signal: signal ? AbortSignal.any([signal, time]) : time })
        if (response.ok) {
          const answer = OfficeAnswer.safeParse(await response.json())
          if (!answer.success) throw new OfficeAway(NO_SENSE)
          return answer.data.ok ? answer.data : { ok: false, why: answer.data.why, ...(answer.data.said !== undefined && { said: answer.data.said }) }
        }
        await response.body?.cancel()
        if (response.status !== 503) throw new OfficeAway(wordsOf(response.status))
        why = wordsOf(503)
        mayWait = clock.now().getTime() < until
      } catch (error) {
        signal?.throwIfAborted()
        if (error instanceof OfficeAway) throw error
        // a line that never came about has begun nothing. One that broke has: the service ended with this file, or was told to
        if (!isRefused(error) && ++broken === MOST_BROKEN) return { ok: false, why: 'too_much' }
      }
      if (!mayWait) throw new OfficeAway(why)
      await pause(clock, PAUSES_MS[Math.min(tries, PAUSES_MS.length - 1)]!, signal)
    }
  }

  private ask(path: string, init: RequestInit): Promise<Response> {
    const { address, key, fetch: way = fetch } = this.options
    // in the closed network of the company, without its proxy. A large file may take longer than Bun waits by itself: the signals end it
    return way(`${address}${path}`, { ...init, headers: { authorization: `Bearer ${key}` }, redirect: 'error', proxy: false, timeout: false } as RequestInit)
  }
}

const NO_ANSWER = 'the service for it does not answer.'
const NO_SENSE = 'the service for it gave no answer that makes sense. Is it of the same version as this Runtime?'
const wordsOf = (status: number): string =>
  status === 401 ? 'the service for it does not take the key of this Runtime.'
  : status === 503 ? 'the service for it has too much to do.'
  : status === NO_ROOM ? 'the disk for temporary files is full where the service for it runs. Make room there, and it goes on by itself.'
  : status === 400 || status === 404 || status === 413 ? 'the service for it does not take this order. Is it of the same version as this Runtime?'
  : `the service for it has a mistake (${status}).`
const isRefused = (error: unknown): boolean => ['ConnectionRefused', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'FailedToOpenSocket', 'EHOSTUNREACH', 'ENETUNREACH'].includes(String((error as { code?: unknown }).code))
