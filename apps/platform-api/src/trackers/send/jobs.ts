/** JSY-2.2 (#1091): the jobs that send what changed here to the tickets. */
import type { JobRegistry } from '../../jobs/registry.ts'
import { TRACKER_SEND_DUE_JOB, TRACKER_SEND_JOB } from './queue.ts'
import { createSendHandler, startDueSends, type SendDeps } from './send.ts'

export function registerTrackerSendingJobs(registry: JobRegistry, deps: SendDeps): void {
  if (registry.has(TRACKER_SEND_JOB)) return
  const send = createSendHandler(deps)
  registry.register(TRACKER_SEND_JOB, {
    samplePayload: { trackerId: '01a2273d-97a2-7000-9e62-918f72541c90', failures: 0 },
    async handler(payload, ctx) {
      await send(payload, ctx)
    },
  })
  registry.register(TRACKER_SEND_DUE_JOB, {
    samplePayload: {},
    schedule: { everySeconds: 60 },
    maxAttempts: 1,
    async handler(_payload, ctx) {
      await startDueSends(deps, ctx)
    },
  })
}
