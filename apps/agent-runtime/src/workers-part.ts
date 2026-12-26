/** The exchange with action workers (ADK-4) in the program, and the part that looks after lost workers and calls that nobody takes. */
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { WorkerExchange, type ExchangeDeps, type WorkerTimes } from '@nexgile/agent-runtime/workers'
import type { StoredStops } from '@nexgile/agent-runtime/stops'
import type { AreaSecrets } from '@nexgile/agent-runtime/secrets'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

interface Base extends Pick<ExchangeDeps, 'store' | 'engine' | 'log'> {
  settings: Pick<Settings, 'encryptionKeys' | 'database'>
  secrets: Pick<AreaSecrets, 'read'>
  stops: Pick<StoredStops, 'covering'>
  clock: Clock
}

export function createWorkers({ settings, secrets, stops, clock, ...deps }: Base, times?: Partial<WorkerTimes>): { workers: WorkerExchange; part: Part } {
  const workers = new WorkerExchange(
    { ...deps, clock, keys: settings.encryptionKeys, databaseUrl: settings.database.url, secretOf: (area, name) => secrets.read(area, name), stopped: (question) => stops.covering(question) },
    times,
  )
  return {
    workers,
    part: {
      name: 'workers',
      async start() {
        workers.start()
      },
      async stop(deadline) {
        workers.leave()
        // an action that a worker has gets its answer, as every other one
        while (workers.isAwaited && clock.now() < deadline) await Bun.sleep(50)
        await workers.stop()
      },
    },
  }
}
