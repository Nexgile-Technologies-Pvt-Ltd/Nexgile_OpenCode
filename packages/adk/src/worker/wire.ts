/**
 * The protocol of docs/agents/worker-protocol.md, as a worker speaks it: three requests and two for files, asked again while the Runtime is
 * away. Nothing here looks at the clock of the machine.
 */
import { createHash } from 'node:crypto'
import type { IncomingHttpHeaders, IncomingMessage } from 'node:http'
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
  /** Of one file. */
  fileBytes: 100 * 1024 * 1024,
  /** Characters of the name of a file. */
  fileName: 1_000,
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

/** The Runtime does not do what one request asks for, and does not do it later either. */
export class NotTaken extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** A word of the Runtime for programs: `held`. */
    readonly reason: string | null = null,
  ) {
    super(message)
  }
}

/** A file of a call. */
export interface CallFile {
  /** What it was called where it came from. It says nothing about what is in it, and is no safe name for a file of yours. */
  name: string
  /** What a look into it found: `application/pdf`. */
  type: string
  size: number
  /** SHA-256 in hexadecimal. The bytes have it: that was looked at. */
  sha256: string
  bytes: Uint8Array
}

export interface Wire {
  /** Waits for work, at most as long as the Runtime does. */
  next(offer: Offer, signal: AbortSignal): Promise<Call | null>
  /** Says that the function begins, or still runs. */
  alive(ticket: string, signal: AbortSignal): Promise<{ goOn: boolean; why?: string }>
  /** False: the Runtime does not want the result any longer. */
  result(ticket: string, result: string, signal: AbortSignal): Promise<{ taken: boolean; why?: string }>
  /** A file whose number stands in the input of the call. Rejects with `NotTaken` when the call has none of this number, or may not have it. */
  readFile(ticket: string, file: string, signal: AbortSignal): Promise<CallFile>
  /** Hands over a file, and gives the text that stands for it in the output. Rejects with `NotTaken` when the Runtime does not want it. */
  giveFile(ticket: string, file: { name: string; type?: string | undefined; bytes: Uint8Array }, signal: AbortSignal): Promise<string>
}

interface Request {
  path: string
  method: 'GET' | 'POST'
  /** Without it, the body is JSON. */
  type?: string
  body: Uint8Array | string
  /** With one about a file, "not found" and "not now" are an answer. */
  isOfFile?: boolean
}
interface Answer {
  status: number
  headers: IncomingHttpHeaders
  bytes: Buffer
  /** What the Runtime says of itself; null when something else answered, or a file. */
  json: Record<string, any> | null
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

  const send = ({ path, method, type = 'application/json', body }: Request, signal: AbortSignal): Promise<Answer> =>
    new Promise((resolve, reject) => {
      const bytes = typeof body === 'string' ? Buffer.from(body) : body
      const answered = (response: IncomingMessage): void => {
        const parts: Buffer[] = []
        let size = 0
        response.on('data', (part: Buffer) => {
          parts.push(part)
          if ((size += part.length) > MOST_BYTES) request.destroy(new Error('too much for an answer'))
        })
        response.on('error', reject)
        response.on('end', () => {
          const whole = Buffer.concat(parts)
          resolve({ status: response.statusCode!, headers: response.headers, bytes: whole, json: response.headers['repr-digest'] === undefined ? jsonOf(whole) : null })
        })
      }
      const headers = { authorization: `Bearer ${key}`, accept: '*/*', 'user-agent': `nexgile-worker/${VERSION}`, ...(method === 'POST' && { 'content-type': type, 'content-length': String(bytes.length) }) }
      const request = open(`/api/v1/worker/${path}`, { method, headers, timeout: QUIET_MS, signal }, answered)
      request.on('timeout', () => request.destroy(new NoAnswer()))
      request.on('error', reject)
      request.end(bytes)
    })

  let isAway = false
  /** Whether a Runtime has ever answered here: then a 404 is a proxy that has nobody to ask at the moment. */
  let wasThere = false
  /**
   * Asks until the Runtime answers. `take` gives what the answer says, or undefined when it is none of the Runtime. Rejects with
   * `WorkerRefused`, with `NotTaken`, or when the signal is aborted.
   */
  const asked = async <T>(request: Request, take: (answer: Answer) => T | undefined, signal: AbortSignal, longest = LONGEST_PAUSE_MS): Promise<T> => {
    for (let pause = 1_000; ; pause = Math.min(pause * 2, longest)) {
      signal.throwIfAborted()
      let why: string
      try {
        const answer = await send(request, signal)
        const { status, json } = answer
        const taken = take(answer)
        if (taken !== undefined) {
          wasThere = true
          if (isAway) log.info('The Runtime answers again.', { address: shown })
          isAway = false
          return taken
        }
        const message = typeof json?.error?.message === 'string' ? (json.error.message as string) : `The status is ${status}.`
        // a proxy in front of the Runtime may ask for a login of its own: only the Runtime's own word ends the worker
        if ((status === 401 || status === 403) && typeof json?.error?.code === 'string') throw new WorkerRefused(json.error.code as string, message)
        if (status === 404 && !wasThere) throw new WorkerRefused('no_runtime', `What answers at ${shown} knows nothing of workers. Is the address right, with its path, and is the Runtime new enough?`)
        const isItsWord = status === 400 || (request.isOfFile && (status === 404 || status === 409))
        if (status === 413 || (isItsWord && json?.error)) throw new NotTaken(status, message, typeof json?.error?.reason === 'string' ? (json.error.reason as string) : null)
        why = json?.error ? message : status === 200 || status === 201 ? 'what came is not what the Runtime sent' : `something else than the Runtime answers, with the status ${status}`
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
  const ask = (path: string, body: string, signal: AbortSignal, longest?: number): Promise<Record<string, any>> => asked({ method: 'POST', path, body }, ({ status, json }) => (status === 200 && json && json.error === undefined ? json : undefined), signal, longest)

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
        return ask(path, written({ error: { code: isLarge ? 'too_large' : 'output', message: isLarge ? 'The result is too large for the Runtime, or for a proxy in front of it.' : `The Runtime could not read the result: ${error.message}`.slice(0, LIMITS.message).toWellFormed() } }), signal)
      })
      return { taken: taken === true, ...(typeof why === 'string' && { why }) }
    },
    readFile(ticket, file, signal) {
      const whole = ({ status, headers, bytes }: Answer): CallFile | undefined => {
        const sha256 = digestOf(bytes)
        // one that was cut on the way is asked for again
        if (status !== 200 || headers['repr-digest'] !== `sha-256=:${Buffer.from(sha256, 'hex').toString('base64')}:`) return undefined
        return { name: nameIn(headers['content-disposition'] ?? ''), type: headers['content-type'] ?? 'application/octet-stream', size: bytes.length, sha256, bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length) }
      }
      return asked({ method: 'GET', path: `calls/${encodeURIComponent(ticket)}/files/${encodeURIComponent(file)}`, body: '', isOfFile: true }, whole, signal)
    },
    giveFile(ticket, { name, type, bytes }, signal) {
      const about = new URLSearchParams({ name, ...(type !== undefined && { type }) })
      const sha256 = digestOf(bytes)
      return asked(
        { method: 'POST', path: `calls/${encodeURIComponent(ticket)}/files?${about}`, type: 'application/octet-stream', body: bytes, isOfFile: true },
        ({ status, json }) => (status === 201 && json?.sha256 === sha256 && typeof json.file === 'string' ? json.file : undefined),
        signal,
      )
    },
  }
}

const digestOf = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/** What the Runtime says of itself as JSON; null when something else answered. */
function jsonOf(bytes: Buffer): Record<string, any> | null {
  try {
    const value: unknown = JSON.parse(bytes.toString('utf8'))
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

/** The name out of `Content-Disposition`, in the form that keeps every letter (RFC 8187). */
function nameIn(header: string): string {
  const [, letters = ''] = /filename\*=UTF-8''([^;]*)/i.exec(header) ?? []
  try {
    return decodeURIComponent(letters)
  } catch {
    return ''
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
