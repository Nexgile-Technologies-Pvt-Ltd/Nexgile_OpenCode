/**
 * Graceful stop (RUN-01 step 8). On SIGTERM or SIGINT: mark the runner not ready (new upgrades are
 * refused), run the steps in order (the engine's `stop()`, which pushes `server:shuttingDown`, then
 * ends and flushes the sessions; the health listener last) and exit 0. When `NEXGILE_RUNNER_SHUTDOWN_MS`
 * passes first, log the step that hung and exit 1. A second signal exits at once with 130. A runner that stops by itself
 * may name another code than 0, which tells the platform why.
 */
import { logEvent } from './log.ts'

export interface ShutdownStep {
  name: string
  run: () => Promise<void> | void
}

export interface ShutdownOptions {
  limitMs: number
  /** Called first, synchronously: mark not ready and refuse upgrades. */
  beginStopping: () => void
  steps: ShutdownStep[]
  exit?: (code: number) => void
  /** Prints the line people see when the stop starts. */
  announce?: (line: string) => void
}

export interface ShutdownController {
  /** Starts the stop (what a signal does) and exits with `exitCode` (0 when not given); a second call exits with 130. */
  trigger(signal: string, exitCode?: number): Promise<void>
  readonly stopping: boolean
}

export function createShutdown(opts: ShutdownOptions): ShutdownController {
  const exit = opts.exit ?? ((code: number) => process.exit(code))
  let stopping = false
  let exited = false
  const finish = (code: number) => {
    if (exited) return
    exited = true
    exit(code)
  }

  const trigger = async (signal: string, exitCode = 0): Promise<void> => {
    if (stopping) {
      logEvent('runner.shutdown_step', { step: 'second_signal', signal, exitCode: 130 }, 'warn')
      finish(130)
      return
    }
    stopping = true
    opts.announce?.(`Shutting down (${signal})...`)
    opts.beginStopping()
    const started = performance.now()
    let current = 'begin'
    const watchdog = setTimeout(() => {
      logEvent('runner.shutdown_step', { step: current, result: 'hung', limitMs: opts.limitMs, ms: Math.round(performance.now() - started), exitCode: 1 }, 'error')
      finish(1)
    }, opts.limitMs)
    try {
      for (const step of opts.steps) {
        current = step.name
        const stepStarted = performance.now()
        try {
          await step.run()
          logEvent('runner.shutdown_step', { step: step.name, result: 'ok', ms: Math.round(performance.now() - stepStarted) })
        } catch (error) {
          logEvent('runner.shutdown_step', { step: step.name, result: 'failed', error: error instanceof Error ? error.message.slice(0, 200) : String(error), ms: Math.round(performance.now() - stepStarted) }, 'error')
        }
        if (exited) return
      }
      clearTimeout(watchdog)
      logEvent('runner.shutdown_step', { step: 'done', result: 'ok', ms: Math.round(performance.now() - started), exitCode })
      finish(exitCode)
    } finally {
      clearTimeout(watchdog)
    }
  }

  return {
    trigger,
    get stopping() { return stopping },
  }
}

/** Wires SIGTERM and SIGINT to the controller. */
export function installSignalHandlers(controller: ShutdownController): void {
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => { void controller.trigger(signal) })
  }
}

/**
 * MCH-11: on a company's own Windows or Mac the program of that machine holds the runner by its standard input. Windows has no signal that asks a process
 * to end, and when that program is gone nobody could reach this runner any more: at the end of the input it stops, as with SIGTERM.
 */
export function followParent(leave: () => void, input: Pick<NodeJS.ReadStream, 'on' | 'resume'> = process.stdin): void {
  let left = false
  const once = () => {
    if (left) return
    left = true
    leave()
  }
  input.on('end', once)
  input.on('close', once)
  input.on('error', once)
  input.resume()
}
