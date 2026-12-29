/** Asks the Runtime for work, runs own functions, and gives their results back. It only calls out and listens nowhere. */
import { randomBytes } from 'node:crypto'
import { hostname } from 'node:os'
import { filesOf } from './files.ts'
import type { WorkerFunction } from './function.ts'
import { createLogger, hiding, type WriteLine } from './log.ts'
import { GRACE_MS, Interrupted, runCall } from './run-call.ts'
import { watchProcess } from './watchdog.ts'
import { LIMITS, openWire, sleep, WorkerRefused, type Call, type Offer } from './wire.ts'

export interface WorkerOptions {
  /** The address of the Runtime: `https://tools.example.com/agents`. */
  address: string
  /** An access key of the role `worker`. */
  key: string
  /** The connection of the kind `worker` that the functions belong to, as the packages name it. */
  connection: string
  functions: readonly WorkerFunction[]
  /** How many functions run beside each other, 1 to 100 (4). */
  atOnce?: number
  /** For people: which of your workers this is, a name that no other one has. Without it, the name of the machine and a random end. */
  name?: string
  /** Takes each line of the log, one JSON object. Without it, they go to the standard output. */
  log?: WriteLine
  /** At SIGTERM and Ctrl+C the worker lets its functions end first (true). `false`: you call `stop` yourself. */
  stopsAtSignals?: boolean
  /** After so many seconds in which a function lets nothing else run, the process is ended (60). 0: never. */
  blockedSeconds?: number
}

export interface RunningWorker {
  /**
   * Settles when the worker has ended. It rejects when it cannot go on: with `WorkerRefused` when the Runtime takes no work from it, for
   * example because its key was taken back.
   */
  readonly ended: Promise<void>
  /** Takes no new work, and lets the functions that run end: so many seconds at most (25), then their signal is aborted. */
  stop(options?: { withinSeconds?: number }): Promise<void>
}

const SIGNALS = ['SIGTERM', 'SIGINT'] as const
/** From the signal of the functions to the end: they get their time to end, and the result a moment to go out. */
const LEAVING_MS = GRACE_MS + 3_000

/** A function whose call was over has not ended. When there are too many of them, only a new process gets rid of them. */
class TooManyLeft extends Error {
  override readonly name = 'TooManyLeft'
}

/** Two workers with one name are one to the Runtime, and in a container each process has the same number. */
const nameOfItsOwn = (): string => `${hostname()}-${randomBytes(3).toString('hex')}`.slice(-LIMITS.workerName)

/**
 * Starts a worker.
 *
 * @example
 * const worker = startWorker({
 *   address: 'https://tools.example.com/agents',
 *   key: readFileSync('/run/secrets/worker-key', 'utf8').trim(),
 *   connection: 'prices',
 *   functions: [computeTax],
 * })
 * await worker.ended
 */
export function startWorker(options: WorkerOptions): RunningWorker {
  const { address, key, connection, functions, atOnce = 4, name = nameOfItsOwn(), log: write, stopsAtSignals = true, blockedSeconds = 60 } = options
  if (functions.length === 0 || functions.length > LIMITS.functions) throw new TypeError(`"functions" has 1 to ${LIMITS.functions} functions.`)
  if (!Number.isInteger(atOnce) || atOnce < 1 || atOnce > 100) throw new TypeError('"atOnce" is a whole number from 1 to 100.')
  if (typeof connection !== 'string' || connection === '') throw new TypeError('"connection" is the name of a connection of the kind worker.')
  if (name.trim() === '' || name.length > LIMITS.workerName) throw new TypeError(`"name" has 1 to ${LIMITS.workerName} characters.`)
  const nameOf = (one: { name: string; version: string }): string => JSON.stringify([one.name, one.version])
  const byName = new Map(functions.map((fn) => [nameOf(fn), fn]))
  if (byName.size !== functions.length) throw new TypeError('Two functions have the same name and the same version.')

  const log = createLogger({ worker: name }, { write, hide: hiding({ key: String(key) }) })
  const wire = openWire({ address, key, log })
  const offer: Offer = { worker: name, connection, functions: functions.map(({ name: fn, version, kind, input, output }) => ({ name: fn, version, kind, input, output })) }

  /** No new work any longer. */
  const closing = new AbortController()
  /** The functions that run have to end, too. */
  const cutting = new AbortController()
  /** The process is about to end: a result that did not go out by now stays here. */
  const leaving = new AbortController()
  let left = 0

  const work = async (call: Call): Promise<void> => {
    const fn = byName.get(nameOf({ name: call.function, version: call.version }))
    // only a Runtime that is not one sends such a call. It goes to another worker
    if (!fn || fn.kind !== call.kind) return log.error('The Runtime gave a call that this worker did not offer.', { function: call.function, version: call.version })
    // not `closing`: when the Runtime heard it and we did not hear the answer, an action would count as begun
    const { goOn } = await wire.alive(call.ticket, cutting.signal)
    if (!goOn) return
    const own = new AbortController()
    const isOver = new AbortController()
    const { ticket } = call
    const beat = async (): Promise<void> => {
      for (;;) {
        await sleep(LIMITS.aliveSeconds * 1_000, isOver.signal)
        const answer = await wire.alive(ticket, isOver.signal)
        if (answer.goOn) continue
        own.abort(new Interrupted('canceled', answer.why === 'too_late' ? 'The time of the call was over.' : 'Nobody waits for the result any longer.'))
        return
      }
    }
    // only a refusal gets here: the next request for work meets the same one, and then the worker ends
    const beating = beat().catch(() => {
      if (isOver.signal.aborted) return
      own.abort(new Interrupted('canceled', 'The Runtime does not take the access key any longer.'))
    })
    const { result, ended } = await runCall(fn, call, { signal: AbortSignal.any([own.signal, cutting.signal]), worker: name, write, files: filesOf(wire, ticket) })
    const isUnwanted = own.signal.aborted
    left++
    void ended.then(() => left--)
    if (!isUnwanted) {
      try {
        const { taken, why } = await wire.result(ticket, result, AbortSignal.any([AbortSignal.timeout(LIMITS.resultSeconds * 1_000), leaving.signal]))
        if (!taken) log.warn('The Runtime did not take a result.', { function: fn.name, run: call.run, step: call.step, why })
      } catch (error) {
        if (!(error instanceof WorkerRefused)) log.error('A result could not be given: the Runtime was away for too long.', { function: fn.name, run: call.run, step: call.step })
      }
    }
    isOver.abort()
    await beating
    // one turn, so that a function that has ended is not counted
    await new Promise((resolve) => setImmediate(resolve))
    if (left > atOnce) throw new TooManyLeft(`${left} functions go on although their calls are over, because they do not listen to their signal. Only a new process ends them.`)
  }

  const place = async (): Promise<void> => {
    while (!closing.signal.aborted) {
      const asked = performance.now()
      const call = await wire.next(offer, closing.signal)
      if (call) await work(call)
      // no work, and it did not wait as it was asked to: without a pause this would be a storm
      else if (performance.now() - asked < 1_000) await sleep(1_000, closing.signal)
    }
  }

  const unwatch = watchProcess(blockedSeconds, JSON.stringify({ level: 'error', message: `A function let nothing else run for ${blockedSeconds} seconds. The process of the worker ends.`, worker: name }))
  log.info('The worker begins.', { address, connection, functions: functions.map((fn) => `${fn.name} ${fn.version}`), atOnce })

  let failure: unknown = null
  const running = Promise.all(
    Array.from({ length: atOnce }, () =>
      place().catch((error: unknown) => {
        // a stop is no failure
        if (error instanceof Interrupted) return
        failure ??= error
        // the others end what they have
        void stop()
      }),
    ),
  )

  const stop = async ({ withinSeconds = 25 }: { withinSeconds?: number } = {}): Promise<void> => {
    const why = new Interrupted('stopped', 'The worker was stopped.')
    closing.abort(why)
    const timers = [setTimeout(() => cutting.abort(why), withinSeconds * 1_000), setTimeout(() => leaving.abort(why), withinSeconds * 1_000 + LEAVING_MS)]
    await running
    timers.forEach(clearTimeout)
  }

  const onSignal = (signal: NodeJS.Signals): void => {
    log.info(`The worker ends: ${signal}.`)
    // a second one ends the process at once, as it would without us
    release()
    void stop().then(() => process.kill(process.pid, signal))
  }
  // the types of Bun do not know the signals
  const own: NodeJS.EventEmitter = process
  const release = (): void => {
    for (const signal of SIGNALS) own.off(signal, onSignal)
  }
  if (stopsAtSignals) for (const signal of SIGNALS) own.on(signal, onSignal)

  const ended = running.then(() => {
    unwatch()
    release()
    if (failure !== null) {
      log.error('The worker cannot go on.', { error: failure })
      throw failure
    }
    log.info('The worker has ended.')
  })
  return { ended, stop }
}
