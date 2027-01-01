/**
 * MCH-9 (#2334): `nexgile-machine run`: starts the version that works on this machine, starts it again when it ends, and goes back to the version before when a new one
 * does not work (./programs.ts). It stays the installed one whatever is updated, so there is little in it.
 */
import type { Log } from './log.ts'
import { NEW_VERSION, TRIAL_MS, type Programs } from './programs.ts'

/** A program with this variable stops when its input ends (../windows/host.cs has the same name). */
export const ENDS_WITH_INPUT = 'NEXGILE_MACHINE_ENDS_WITH_INPUT'

/** Nothing gets better by trying again: the settings are wrong, or the machine was not paired. */
export const HOPELESS = 78
/** A new version may be started this often before it counts as one that does not start. */
const STARTS = 2
const STOP_MS = 40_000

export interface SupervisorOptions {
  programs: Programs
  log: Log
  signal: AbortSignal
  /** Which settings and which folder, for the worker as for this one. */
  args?: readonly string[]
  spawn?(command: string[]): { exited: Promise<number>; kill(signal: NodeJS.Signals): void }
  trialMs?: number
  againMs?: number
}

const start: NonNullable<SupervisorOptions['spawn']> = (command) => {
  if (process.platform !== 'win32') {
    const child = Bun.spawn(command, { stdin: 'ignore', stdout: 'inherit', stderr: 'inherit' })
    return { exited: child.exited, kill: (signal) => child.kill(signal) }
  }
  // Windows has no signal that asks a program to end
  const child = Bun.spawn(command, { stdin: 'pipe', stdout: 'inherit', stderr: 'inherit', env: { ...process.env, [ENDS_WITH_INPUT]: '1' }, windowsHide: true })
  return { exited: child.exited, kill: (signal) => void (signal === 'SIGTERM' ? child.stdin.end() : child.kill(signal)) }
}

/** Resolves with the exit code of this program. */
export async function supervise({ programs, log, signal, args = [], spawn = start, trialMs = TRIAL_MS, againMs = 1_000 }: SupervisorOptions): Promise<number> {
  let failures = 0
  while (!signal.aborted) {
    let state = programs.read()
    if (state.onTrial) programs.write((state = { ...state, starts: state.starts + 1 }))
    const { version, onTrial, starts } = state
    log.info('program.started', { version, on_trial: onTrial })
    const began = new Date()
    const child = spawn([...programs.command(version), 'work', ...args])
    let isLate = false
    let killer: ReturnType<typeof setTimeout> | undefined
    const stop = () => {
      child.kill('SIGTERM')
      killer = setTimeout(() => child.kill('SIGKILL'), STOP_MS)
    }
    signal.addEventListener('abort', stop, { once: true })
    // an abort while the program was being started
    if (signal.aborted) stop()
    const watch = onTrial
      ? setInterval(() => {
          if (programs.saidAlive(version, began)) {
            clearInterval(watch)
            programs.write({ ...programs.read(), onTrial: false, starts: 0, wentBack: null })
            log.info('program.good', { version })
          } else if (Date.now() - began.getTime() > trialMs && !isLate) {
            isLate = true
            clearInterval(watch)
            stop()
          }
        }, Math.min(1_000, trialMs / 5))
      : undefined
    const code = await child.exited
    clearInterval(watch)
    clearTimeout(killer)
    signal.removeEventListener('abort', stop)
    if (signal.aborted) return 0
    if (programs.read().onTrial && code !== NEW_VERSION) {
      if (isLate || starts >= STARTS) {
        const problem = isLate ? 'not_connected' : 'not_started'
        const { version: before } = programs.goBack(problem, new Date())
        log.warn('program.went_back', { version, to: before, reason: problem, code })
      }
      failures = 0
      continue
    }
    if (code === NEW_VERSION) {
      failures = 0
      continue
    }
    if (code === HOPELESS) return code
    log.warn('program.ended', { version, code })
    failures = Date.now() - began.getTime() > 60_000 ? 1 : failures + 1
    await pause(Math.min(60_000, againMs * 2 ** Math.min(failures - 1, 6)), signal)
  }
  return 0
}

const pause = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const timer = setTimeout(done, ms)
    function done() {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    signal.addEventListener('abort', done)
  })
