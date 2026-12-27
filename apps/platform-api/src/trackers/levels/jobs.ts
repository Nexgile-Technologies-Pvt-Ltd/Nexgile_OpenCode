/** The jobs that make the tickets of whole specs, and keep those above the work items as the specs say. */
import type { JobRegistry } from '../../jobs/registry.ts'
import { createFollowHandler, startDueLevels } from './follow.ts'
import { createLevelsHandler, type LevelsDeps } from './make.ts'
import { TRACKER_LEVELS_DUE_JOB, TRACKER_LEVELS_FOLLOW_JOB, TRACKER_LEVELS_JOB } from './queue.ts'

const SAMPLE = { trackerId: '01a2273d-97a2-7000-9e62-918f72541c90', specId: '01a2273d-97a2-7000-9e62-918f72541c91' }

export function registerTrackerLevelsJobs(registry: JobRegistry, deps: LevelsDeps): void {
  if (registry.has(TRACKER_LEVELS_JOB)) return
  const make = createLevelsHandler(deps)
  const follow = createFollowHandler(deps)
  registry.register(TRACKER_LEVELS_JOB, {
    samplePayload: { ...SAMPLE, failures: 0 },
    async handler(payload, ctx) {
      await make(payload, ctx)
    },
  })
  registry.register(TRACKER_LEVELS_FOLLOW_JOB, {
    samplePayload: SAMPLE,
    maxAttempts: 1,
    async handler(payload, ctx) {
      await follow(payload, ctx)
    },
  })
  registry.register(TRACKER_LEVELS_DUE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 60 },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      await startDueLevels(deps, ctx)
    },
  })
}
