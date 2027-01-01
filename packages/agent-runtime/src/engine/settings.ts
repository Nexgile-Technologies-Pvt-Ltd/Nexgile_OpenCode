/** What the engine needs to know, with its defaults. */
import { randomBytes } from 'node:crypto'
import { hostname } from 'node:os'
import { systemClock } from '../clock/index.ts'
import type { Clock, StandsFor } from '../contracts/index.ts'
import { INLINE_BYTES, PROGRAM_ROLE, type ObjectStore } from '../store/index.ts'

/** Something an operator may want to know. It holds ids, codes and times, and never a value of a run. */
export type EngineNotice =
  | { kind: 'late_result'; runId: string; step: string; attempt: number; lateByMs: number; ended: 'with_a_result' | 'with_an_error' }
  | { kind: 'worker_gone'; workerId: string; runs: number }
  | { kind: 'program_missing'; runId: string; program: string }
  /** This version of the program cannot go on with the run, or its release cannot be opened (`needs`). It is said once, and the run is looked at again and again. */
  | { kind: 'run_stands_still'; runId: string; needs: StandsFor; says: string }
  /** `code`: an SQLSTATE, a word of the network, a code of the store, or `not_known`. */
  | { kind: 'database_away'; code: string }
  | { kind: 'object_store_away'; why: string }
  /** The database refused what the engine writes down for this run, with this SQLSTATE. The run left the memory, and goes on a moment later. */
  | { kind: 'run_let_go'; runId: string; code: string }
  /** Large runs that wait until there is room for them in the memory. They go on by themselves. */
  | { kind: 'runs_wait_for_room'; runs: number }
  | { kind: 'engine_log'; level: 'warn' | 'error'; message: string }

export interface EngineSettings {
  /** The Runtime's own database. */
  databaseUrl: string
  /** The role that the engine works as (default: the one of the program, `PROGRAM_ROLE`). */
  role?: string
  /** One name for each process that runs. Two processes must never share one. */
  workerId?: string
  /** The version of the program, shown to the operator. */
  codeVersion?: string
  /** The names of the keys that this program can open. A new key encrypts nothing before every worker has it (`../keys/first.ts`). */
  keys?: readonly string[]
  poolSize?: number
  clock?: Clock
  /** Where values lie that are too large for the engine's tables. */
  objects: ObjectStore
  /** The largest value in the engine's tables, in bytes of its JSON. */
  inlineBytes?: number
  /** How often a waiting run looks for its signal when no notification came, and for its deadline. */
  lookEveryMs?: number
  /** How often a worker says that it lives. */
  beatEveryMs?: number
  /** A worker that said nothing for this long is gone, and others take its runs. */
  deadAfterMs?: number
  /** After this time without an answer on a connection, the server is asked whether it is at work for it (`connections.ts`). */
  silentAfterMs?: number
  /** For so long the database may be away while the engine opens. After that the start fails and says so. */
  awayWhileOpeningMs?: number
  /** A run that did nothing but wait for this long leaves the memory, unless its time is over within as long again. Any worker goes on with it. */
  putAsideAfterMs?: number
  /** A step whose process was stopped this often in the middle of it fails: it may be the step that stops the process. */
  maxInterruptions?: number
  /** How much all runs in the memory hold together, in bytes of the JSON that they keep. With more, some of them wait outside (`room.ts`). */
  mostHeldBytes?: number
  /** With so many runs in the memory, no new one should begin here (`freeRoom`). What goes on after a wait may fill it up to twice as many. */
  mostRuns?: number
  onNotice?: (notice: EngineNotice) => void
  /**
   * Writes into the record of the run that a person let a step run again. The run goes on only after that. It can be called twice for the
   * same retry. When it rejects, the run has failed at this step again. `again`: the keys of all steps that are done anew with it.
   */
  onRetry?: (retry: { runId: string; step: string; by: string; reason: string; number: number; again: string[] }) => Promise<void>
}

export type CompleteSettings = Required<EngineSettings>

/** A timer of JavaScript that is longer than this fires at once. */
export const LONGEST_TIMER_MS = 2 ** 31 - 1

const ROLE = /^[a-z_][a-z0-9_]{0,62}$/

export function completeSettings(settings: EngineSettings): CompleteSettings {
  const complete: CompleteSettings = {
    databaseUrl: settings.databaseUrl,
    role: settings.role ?? PROGRAM_ROLE,
    workerId: settings.workerId ?? `${hostname()}-${process.pid}-${randomBytes(4).toString('hex')}`,
    codeVersion: settings.codeVersion ?? 'unknown',
    keys: settings.keys ?? [],
    poolSize: settings.poolSize ?? 10,
    clock: settings.clock ?? systemClock,
    objects: settings.objects,
    inlineBytes: settings.inlineBytes ?? INLINE_BYTES,
    lookEveryMs: settings.lookEveryMs ?? 1000,
    beatEveryMs: settings.beatEveryMs ?? 2000,
    deadAfterMs: settings.deadAfterMs ?? 10_000,
    silentAfterMs: settings.silentAfterMs ?? 10_000,
    awayWhileOpeningMs: settings.awayWhileOpeningMs ?? 60_000,
    putAsideAfterMs: settings.putAsideAfterMs ?? 60_000,
    maxInterruptions: settings.maxInterruptions ?? 50,
    mostHeldBytes: settings.mostHeldBytes ?? 150_000_000,
    mostRuns: settings.mostRuns ?? 1_000,
    onNotice: settings.onNotice ?? (() => {}),
    onRetry: settings.onRetry ?? (async () => {}),
  }
  const problems: string[] = []
  if (!ROLE.test(complete.role)) problems.push('role: only a-z, 0-9 and _, at most 63 characters')
  if (complete.workerId.length === 0) problems.push('workerId: is empty')
  for (const name of ['poolSize', 'inlineBytes', 'lookEveryMs', 'beatEveryMs', 'deadAfterMs', 'silentAfterMs', 'awayWhileOpeningMs', 'putAsideAfterMs', 'maxInterruptions', 'mostHeldBytes', 'mostRuns'] as const) {
    if (!Number.isInteger(complete[name]) || complete[name] < 1) problems.push(`${name}: must be a whole number of at least 1`)
  }
  if (complete.poolSize < 3) problems.push('poolSize: must be at least 3')
  if (complete.deadAfterMs < 2 * complete.beatEveryMs) problems.push('deadAfterMs: must be at least twice beatEveryMs')
  if (problems.length > 0) throw new Error(`The settings of the engine have ${problems.length === 1 ? 'a mistake' : 'mistakes'}: ${problems.join('; ')}`)
  return complete
}
