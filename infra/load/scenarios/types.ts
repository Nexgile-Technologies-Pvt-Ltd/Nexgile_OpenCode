/** What a load scenario is (OPS-08 step 3): its planned load at a scale, and one run of it. */
import type { ServerMetrics } from '../driver/store.ts'
import type { ScenarioId } from '../result.ts'

export interface ScenarioContext {
  env: 'local' | 'staging'
  scale: number
  durationMs: number
  log: (line: string) => void
  /**
   * OPS-04's metrics store for the run's server-side metrics (driver/store.ts). A scenario reads them at its end with
   * `server.read(...)` after `settle()`; what it reads is merged into the result, and what it could not read is
   * recorded as not collected, with why.
   */
  server: ServerMetrics
  /** Waits until the store holds the run's last samples (a scrape and the collector's batch). */
  settle(): Promise<void>
}

export interface ScenarioRun {
  /** The planned load at this scale. */
  load: Record<string, number>
  limits: Record<string, number | string | null>
  environment: Record<string, unknown>
  metrics: Record<string, number | null>
  notCollected?: Record<string, string>
  notes: string[]
  /**
   * Raw samples behind some percentiles, by name, for a run made of several processes (GA): their percentiles are
   * taken over every process's samples together. Not written to the result file.
   */
  samples?: Record<string, number[]>
}

export interface Scenario {
  id: ScenarioId
  title: string
  /** It starts what it loads, on this machine: no stack has to run, and there is no staging run. */
  startsItsOwn?: boolean
  /** Seconds a run lasts unless `--duration` says otherwise. */
  defaultDurationSeconds: { local: number; staging: number }
  plan(scale: number): Record<string, number>
  run(ctx: ScenarioContext): Promise<ScenarioRun>
}

/** Why a server-side metric is missing from a local run without the `otel` profile. */
export const NOT_COLLECTED_LOCALLY = 'the local stack runs without OPS-04\'s local store: start it with bun run cloud:dev --profile=otel'
