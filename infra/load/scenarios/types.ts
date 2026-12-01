/** What a load scenario is (OPS-08 step 3): its planned load at a scale, and one run of it. */
import type { ScenarioId } from '../result.ts'

export interface ScenarioContext {
  env: 'local' | 'staging'
  scale: number
  durationMs: number
  log: (line: string) => void
}

export interface ScenarioRun {
  /** The planned load at this scale. */
  load: Record<string, number>
  limits: Record<string, number | string | null>
  environment: Record<string, unknown>
  metrics: Record<string, number | null>
  notCollected?: Record<string, string>
  notes: string[]
}

export interface Scenario {
  id: ScenarioId
  title: string
  /** Seconds a run lasts unless `--duration` says otherwise. */
  defaultDurationSeconds: { local: number; staging: number }
  plan(scale: number): Record<string, number>
  run(ctx: ScenarioContext): Promise<ScenarioRun>
}

/** Server-side metrics a local run has no store for (OPS-04's metrics store is staging's). */
export const NOT_COLLECTED_LOCALLY = 'a local run reads no metrics store; staging reads it from OPS-04 (OPS-08 M2)'
