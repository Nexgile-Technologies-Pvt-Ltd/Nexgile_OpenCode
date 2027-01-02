/** Runs one function for one call. Whatever it does, a result comes out: it gives something, throws something, or never ends. */
import { checkData, fitAnswer, fitData, type DataProblem } from '@nexgile/agent-spec/schema'
import type { CallFiles } from './files.ts'
import { FunctionFailure, type CallContext, type WorkerFunction } from './function.ts'
import { createLogger, hiding, type Logger, type WriteLine } from './log.ts'
import { LIMITS, written, type Call } from './wire.ts'

/** So long a function may still end by itself after its signal: what it says is more exact than "it took too long". */
export const GRACE_MS = 2_000

export interface Ran {
  /** The body for the Runtime. */
  result: string
  /** Settles when the function itself has ended. After a time that was over, this can be later than the result, or never. */
  ended: Promise<void>
}

const codePoints = (text: string): string[] => Array.from(text)
/** At most so many characters, and never half of one. */
const cut = (text: string, most: number): string => (text.length <= most ? text : codePoints(text).slice(0, most).join(''))

const placeOf = ({ path, message }: DataProblem): string => (path.length === 0 ? message : `${path.join('.')}: ${message}`)
const placesOf = (problems: DataProblem[]): string => `${problems.slice(0, 5).map(placeOf).join(' ')}${problems.length > 5 ? ` And ${problems.length - 5} more.` : ''}`

/** What was thrown, in words. It can be anything: a text, nothing, an object without a message. */
function wordsOf(thrown: unknown): string {
  if (thrown instanceof Error && thrown.message.trim() !== '') return thrown.message
  if (typeof thrown === 'string' && thrown.trim() !== '') return thrown
  try {
    const message: unknown = (thrown as { message?: unknown } | null | undefined)?.message
    if (typeof message === 'string' && message.trim() !== '') return message
  } catch {
    // a getter that throws
  }
  return 'The function failed and did not say why.'
}

export interface Around {
  /** Is aborted when nobody wants the result any longer, or when the worker stops. Its reason is an `Interrupted`. */
  signal: AbortSignal
  worker: string
  write: WriteLine | undefined
  /** The files of this call, for as long as somebody waits for its result. */
  files(signal: AbortSignal): CallFiles
}

/** Why the signal of a function was aborted, and what the Runtime hears of it. */
export class Interrupted extends Error {
  override readonly name = 'AbortError'
  constructor(
    readonly code: 'timeout' | 'stopped' | 'canceled',
    message: string,
  ) {
    super(message)
  }
}

export async function runCall(fn: WorkerFunction, call: Call, { signal: outside, worker, write, files }: Around): Promise<Ran> {
  const secrets = Object.freeze({ ...call.secrets })
  const hide = hiding(secrets)
  const log: Logger = createLogger({ worker, function: fn.name, version: fn.version, run: call.run, step: call.step }, { write, hide })
  const failed = (code: string, message: string, more: { again?: boolean; nothingHappened?: boolean } = {}): string => written({ error: { code, message: cut(hide(message), LIMITS.message), ...more } })
  /** A function that only reads may be begun anew, so another worker gets the call at once. What an action did by now, the Runtime has to find out. */
  const interrupted = ({ code, message }: Interrupted): string => (code === 'stopped' && fn.kind === 'read' ? written({ givenBack: true }) : failed(code, message))
  const over = (result: string): Ran => ({ result, ended: Promise.resolve() })

  // `fitData` leaves out what nobody knows, and reads an amount that comes as a number: each of the two sees what the other one does not
  const fits = fitData(fn.input, call.input)
  const wrong = [...(fits.ok ? [] : fits.problems), ...checkData(fn.input, call.input).filter(({ code }) => code === 'unknown_field')]
  if (!fits.ok || wrong.length > 0) return over(failed('wrong_input', `The input does not fit the function "${fn.name}" ${fn.version}: ${placesOf(wrong)}`, { again: false, nothingHappened: true }))

  const time = new AbortController()
  const signal = AbortSignal.any([outside, time.signal])
  const timer = setTimeout(() => time.abort(new Interrupted('timeout', `The function took longer than ${call.timeoutSeconds} seconds.`)), Math.min(call.timeoutSeconds * 1_000, 2 ** 31 - 1))
  const context: CallContext = { signal, log, secrets, key: call.key, attempt: call.attempt, run: call.run, step: call.step, system: call.system ?? null, files: files(signal) }

  // `async`: a function that throws at once is one that failed too
  const work = (async () => fn.run(fits.value as never, context))()
  const ended = work.then(
    () => {},
    () => {},
  )
  const outcome = work.then(
    (output): string => {
      const given = fitAnswer(fn.output, output)
      if (!given.ok) return failed('output', `The function gave something else than it says: ${placesOf(given.problems)}`, { again: false })
      const result = written({ output: given.value })
      const bytes = Buffer.byteLength(result)
      return bytes > LIMITS.resultBytes ? failed('too_large', `The function gave ${(bytes / 1_000_000).toFixed(1)} MB. At most ${LIMITS.resultBytes / 1_000_000} MB are possible.`, { again: false }) : result
    },
    (thrown: unknown): string => {
      if (thrown instanceof FunctionFailure) return failed(thrown.code, wordsOf(thrown), { again: thrown.again, ...(fn.kind === 'action' && { nothingHappened: thrown.nothingHappened }) })
      // what a function throws because of its signal says less than the reason of the signal
      if (signal.aborted && signal.reason instanceof Interrupted) return interrupted(signal.reason)
      // a file of a call that is over
      if (thrown instanceof Interrupted) return interrupted(thrown)
      log.error('The function failed.', { error: thrown })
      return failed('failed', wordsOf(thrown))
    },
  ).catch((error: unknown) => failed('output', `What the function gave cannot be written as JSON: ${wordsOf(error)}`, { again: false }))

  const isLate = new Promise<string>((resolve) => {
    const wait = () => setTimeout(() => {
      resolve(interrupted(signal.reason instanceof Interrupted ? signal.reason : new Interrupted('stopped', 'The worker was stopped.')))
    }, GRACE_MS)
    let late: NodeJS.Timeout | undefined
    const begin = () => (late = wait())
    if (signal.aborted) begin()
    else signal.addEventListener('abort', begin, { once: true })
    void ended.then(() => {
      signal.removeEventListener('abort', begin)
      clearTimeout(late)
    })
  })
  try {
    return { result: await Promise.race([outcome, isLate]), ended }
  } finally {
    clearTimeout(timer)
  }
}
