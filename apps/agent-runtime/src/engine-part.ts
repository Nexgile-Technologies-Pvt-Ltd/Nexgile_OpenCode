/** The durable engine as a part of the program: it opens after the database, and hands its runs over at the stop. */
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { PostgresEngine, type EngineNotice, type EngineSettings } from '@nexgile/agent-runtime/engine'
import type { ObjectStore } from '@nexgile/agent-runtime/store'
import type { Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'
import { VERSION } from './version.ts'

/** Notices have no text of an error and no value of a run, so all of them go into the log. */
function write(log: Log, notice: EngineNotice): void {
  switch (notice.kind) {
    case 'engine_log':
      return log[notice.level]('engine_says', { message: notice.message })
    case 'program_missing':
      return log.warn('run_has_no_program', { run: notice.runId, program: notice.program })
    case 'database_away':
      return log.warn('engine_waits_for_the_database', { code: notice.code })
    case 'object_store_away':
      return log.warn('engine_waits_for_the_object_store', { objectStore: notice.why })
    case 'worker_gone':
      return log.info('runs_taken_over', { from: notice.workerId, runs: notice.runs })
    case 'late_result':
      return log.info('late_result_dropped', { run: notice.runId, step: notice.step, attempt: notice.attempt, lateByMs: notice.lateByMs, ended: notice.ended })
  }
}

export function createEngine(base: { settings: Settings; objects: ObjectStore; log: Log; clock: Clock; onRetry: EngineSettings['onRetry'] }): PostgresEngine {
  const { settings, objects, log, clock, onRetry } = base
  return new PostgresEngine({
    databaseUrl: settings.database.url,
    // The engine needs three to work at all
    poolSize: Math.max(settings.database.connections, 3),
    codeVersion: VERSION,
    objects,
    clock,
    onRetry,
    onNotice: (notice) => write(log, notice),
  })
}

export const enginePart = (engine: PostgresEngine, clock: Clock): Part => ({
  name: 'engine',
  start: () => engine.open(),
  check: () => engine.check(),
  stop: (deadline) => engine.close({ graceMs: Math.max(deadline.getTime() - clock.now().getTime(), 0) }),
})
