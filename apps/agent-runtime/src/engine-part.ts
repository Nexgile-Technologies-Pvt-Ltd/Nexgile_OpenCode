/** The durable engine as a part of the program: it opens after the database, and hands its runs over at the stop. */
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { PostgresEngine, type EngineNotice, type EngineSettings } from '@nexgile/agent-runtime/engine'
import type { ObjectStore } from '@nexgile/agent-runtime/store'
import type { Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'
import { VERSION } from './version.ts'

const WHY: ReadonlyArray<readonly [RegExp, string]> = [
  [/^(?:53100|full)$/, 'its disk is full'],
  [/^53300$/, 'it has no free connection'],
  [/^busy$/, 'it has no free connection, or not enough memory or another resource'],
  [/^53/, 'it has not enough memory or another resource'],
  [/^58/, 'its disk or its system gives errors'],
  [/^(?:40001|40P01|55P03)$/, 'other work in it was in the way'],
  [/^(?:28|login_refused$)/, 'it refuses the login'],
  [/CERT|^certificate_refused$/, 'this program does not trust its certificate'],
  [/^3D000$/, 'there is no database of this name'],
  [/^25006$/, 'it takes no changes'],
  [/^57P/, 'it starts, stops or ended the connection'],
  [/^E[MN]FILE$/, 'this program may open no more files and connections'],
  [/^too_slow$/, 'it takes too long'],
  [/^not_known$/, 'it did not do a statement, which is tried again'],
]
/** What an operator reads beside the code, which only a few know by heart. */
export const whyAway = (code: string): string => WHY.find(([codes]) => codes.test(code))?.[1] ?? 'it does not answer'

/** Notices have no text of an error and no value of a run, so all of them go into the log. */
function write(log: Log, notice: EngineNotice): void {
  switch (notice.kind) {
    case 'engine_log':
      return log[notice.level]('engine_says', { message: notice.message })
    case 'program_missing':
      return log.warn('run_has_no_program', { run: notice.runId, program: notice.program })
    case 'run_stands_still':
      return log.warn(notice.needs === 'version' ? 'run_has_no_program' : 'run_has_no_release', { run: notice.runId, why: notice.says })
    case 'database_away':
      return log.warn('engine_waits_for_the_database', { code: notice.code, why: whyAway(notice.code) })
    case 'object_store_away':
      return log.warn('engine_waits_for_the_object_store', { objectStore: notice.why })
    case 'run_let_go':
      return log.warn('run_goes_on_later', { run: notice.runId, code: notice.code })
    case 'runs_wait_for_room':
      return log.warn('runs_wait_for_room', { runs: notice.runs })
    case 'worker_gone':
      return log.info('runs_taken_over', { from: notice.workerId, runs: notice.runs })
    case 'late_result':
      return log.info('late_result_dropped', { run: notice.runId, step: notice.step, attempt: notice.attempt, lateByMs: notice.lateByMs, ended: notice.ended })
  }
}

export function createEngine(base: { settings: Settings; objects: ObjectStore; log: Log; clock: Clock; onRetry: EngineSettings['onRetry']; awayWhileOpeningMs: number }): PostgresEngine {
  const { settings, objects, log, clock, onRetry, awayWhileOpeningMs } = base
  return new PostgresEngine({
    databaseUrl: settings.database.url,
    // The engine needs three to work at all
    poolSize: Math.max(settings.database.connections, 3),
    codeVersion: VERSION,
    keys: [...settings.encryptionKeys.keys.keys()],
    objects,
    clock,
    onRetry,
    awayWhileOpeningMs,
    onNotice: (notice) => write(log, notice),
  })
}

export const enginePart = (engine: PostgresEngine, clock: Clock): Part => ({
  name: 'engine',
  start: () => engine.open(),
  check: () => engine.check(),
  stop: (deadline) => engine.close({ graceMs: Math.max(deadline.getTime() - clock.now().getTime(), 0) }),
})
