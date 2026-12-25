/**
 * The protocol of docs/agents/worker-protocol.md, as a worker speaks it: three requests, asked again while the Runtime is away. Nothing
 * here looks at the clock of the machine.
 */
import type { IncomingMessage } from 'node:http'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { addressOf, NoAnswer, sender } from '../cli/http.ts'
import { VERSION } from '../cli/version.ts'
import { whyNoAnswer } from '../why-no-answer.ts'
import type { Logger } from './log.ts'

export const LIMITS = {
  /** Characters of the name and of the version of a function. */
  name: 200,
  /** Characters of the name of a worker. */
  workerName: 100,
  functions: 200,
  waitSeconds: 25,
  aliveSeconds: 10,
  resultBytes: 10_000_000,
  message: 2_000,
  /** So long a result is sent again while the Runtime is away. */
  resultSeconds: 600,
} as const

/** Nothing came for so long. */
const QUIET_MS = 60_000
const LONGEST_PAUSE_MS = 30_000
/** The Runtime takes a worker that is silent for 30 seconds for lost, also when it was away itself. */
const LONGEST_PAUSE_ALIVE_MS = 5_000
/** More than any answer of the Runtime has: the input of a call is the largest thing in one. */
const MOST_BYTES = 64 * 1024 * 1024
const KEY = /^nxr_[A-Za-z0-9_-]{43}$/

export interface Offer {
  worker: string
  connection: string
  functions: Array<{ name: string; version: string; kind: 'read' | 'action'; input?: ObjectData; output?: ObjectData }>
}

export interface Call {
  ticket: string
  function: string
  version: string
  kind: 'read' | 'action'
  input: unknown
  secrets: Record<string, string>
  key: string
  attempt: number
  timeoutSeconds: number
  run: string
  step: string
  /** Only in a test of a package. */
  system?: string
}

/** `givenBack`: the worker has to stop, and another one shall do it. */
export type CallResult = { output: unknown } | { givenBack: true } | { error: { code: string; message: string; again?: boolean; nothingHappened?: boolean } }

/** The Runtime takes no work from this worker, and asking again does not help: the key, the functions or the address have to change. */
export class WorkerRefused extends Error {
  override readonly name = 'WorkerRefused'
  constructor(
    /** What the Runtime calls it: `not_signed_in`, `forbidden`. */
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

/** The Runtime does not take the body of one request as it is. */
class NotTaken extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

export interface Wire {
  /** Waits for work, at most as long as the Runtime does. */
  next(offer: Offer, signal: AbortSignal): Promise<Call | null>
  /** Says that the function begins, or still runs. */
  alive(ticket: string, signal: AbortSignal): Promise<{ goOn: boolean; why?: string }>
  /** False: the Runtime does not want the result any longer. */
  result(ticket: string, result: string, signal: AbortSignal): Promise<{ taken: boolean; why?: string }>
}

/** The body of a result. The caller has looked at its size. */
export const written = (result: CallResult): string => JSON.stringify(result)

export function openWire({ address, key, log, random = Math.random }: { address: string; key: string; log: Logger; random?: () => number }): Wire {
  let base: URL
  try {
    base = addressOf(address, 'The address', { address: 'https://tools.example.com/agents', key: 'the access key', how: 'give the access key as "key"', what: 'a Runtime' })
  } catch (error) {
    throw new TypeError((error as Error).message)
  }
  if (typeof key !== 'string' || !KEY.test(key)) throw new TypeError('"key" has no access key in it. One begins with nxr_ and has 47 characters.')
  const open = sender(base, process.env)
  const shown = base.href.replace(/\/$/, '')

  const send = (path: string, body: string, signal: AbortSignal): Promise<{ status: number; text: string }> =>
    new Promise((resolve, reject) => {
      const bytes = Buffer.from(body)
      const answered = (response: IncomingMessage): void => {
        const parts: Buffer[] = []
        let size = 0
        response.on('data', (part: Buffer) => {
          parts.push(part)
          if ((size += part.length) > MOST_BYTES) request.destroy(new Error('too much for an answer'))
        })
        response.on('error', reject)
        response.on('end', () => resolve({ status: response.statusCode!, text: Buffer.concat(parts).toString('utf8') }))
      }
      const headers = { authorization: `Bearer ${key}`, accept: 'application/json', 'content-type': 'application/json', 'content-length': String(bytes.length), 'user-agent': `nexgile-worker/${VERSION}` }
      const request = open(`/api/v1/worker/${path}`, { method: 'POST', headers, timeout: QUIET_MS, signal }, answered)
      request.on('timeout', () => request.destroy(new NoAnswer()))
      request.on('error', reject)
      request.end(bytes)
    })

  /** What the Runtime says of itself as JSON; null when something else answered. */
  const read = (text: string): Record<string, any> | null => {
    try {
      const value: unknown = JSON.parse(text)
      return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : null
    } catch {
      return null
    }
  }

  let isAway = false
  /** Whether a Runtime has ever answered here: then a 404 is a proxy that has nobody to ask at the moment. */
  let wasThere = false
  /** Asks until the Runtime answers. Rejects with `WorkerRefused`, with `NotTaken`, or when the signal is aborted. */
  const ask = async (path: string, body: string, signal: AbortSignal, longest = LONGEST_PAUSE_MS): Promise<Record<string, any>> => {
    for (let pause = 1_000; ; pause = Math.min(pause * 2, longest)) {
      signal.throwIfAborted()
      let why: string
      try {
        const { status, text } = await send(path, body, signal)
        const json = read(text)
        const message = typeof json?.error?.message === 'string' ? (json.error.message as string) : `The status is ${status}.`
        if (status === 200 && json && json.error === undefined) {
          wasThere = true
          if (isAway) log.info('The Runtime answers again.', { address: shown })
          isAway = false
          return json
        }
        // a proxy in front of the Runtime may ask for a login of its own: only the Runtime's own word ends the worker
        if ((status === 401 || status === 403) && typeof json?.error?.code === 'string') throw new WorkerRefused(json.error.code as string, message)
        if (status === 404 && !wasThere) throw new WorkerRefused('no_runtime', `What answers at ${shown} knows nothing of workers. Is the address right, with its path, and is the Runtime new enough?`)
        if (status === 413 || (status === 400 && json?.error)) throw new NotTaken(status, message)
        why = json?.error ? message : `something else than the Runtime answers, with the status ${status}`
      } catch (error) {
        if (error instanceof WorkerRefused || error instanceof NotTaken) throw error
        signal.throwIfAborted()
        const code = (error as NodeJS.ErrnoException).code ?? 'unknown error'
        why = `${whyNoAnswer(code)} (${code})`
      }
      if (!isAway) log.warn('The Runtime does not answer. The worker asks again until it does.', { address: shown, why })
      isAway = true
      await sleep(pause + random() * pause, signal)
    }
  }

  return {
    async next(offer, signal) {
      const { call } = await ask('next', JSON.stringify({ ...offer, waitSeconds: LIMITS.waitSeconds }), signal).catch((error: unknown) => {
        throw error instanceof NotTaken ? new WorkerRefused('bad_request', `The Runtime does not take the offer of this worker: ${error.message}`) : error
      })
      return (call as Call | null | undefined) ?? null
    },
    async alive(ticket, signal) {
      const { goOn, why } = await ask(`calls/${encodeURIComponent(ticket)}/alive`, '{}', signal, LONGEST_PAUSE_ALIVE_MS)
      return { goOn: goOn === true, ...(typeof why === 'string' && { why }) }
    },
    async result(ticket, result, signal) {
      const path = `calls/${encodeURIComponent(ticket)}/result`
      const { taken, why } = await ask(path, result, signal).catch((error: unknown) => {
        if (!(error instanceof NotTaken)) throw error
        // a Runtime that is older than this worker takes no call back
        if (result === written({ givenBack: true })) return ask(path, written({ error: { code: 'stopped', message: 'The worker was stopped.' } }), signal)
        // the step must not wait for a result that never fits through
        const isLarge = error.status === 413
        log.error('The Runtime does not take the result.', { why: error.message })
        return ask(path, written({ error: { code: isLarge ? 'too_large' : 'output', message: isLarge ? 'The result is too large for the Runtime, or for a proxy in front of it.' : `The Runtime could not read the result: ${error.message}`.slice(0, LIMITS.message) } }), signal)
      })
      return { taken: taken === true, ...(typeof why === 'string' && { why }) }
    },
  }
}

/** Waits, and rejects when the signal is aborted. */
export function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const stop = () => {
      clearTimeout(timer)
      reject(signal.reason as Error)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop)
      resolve()
    }, ms)
    signal.addEventListener('abort', stop, { once: true })
  })
}
