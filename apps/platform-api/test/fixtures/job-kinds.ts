/**
 * Job kinds of the test fixture (registered in the process-wide registry when imported):
 * - `test.sleep`: payload `{ ms, firstAttemptOnly? }`; sleeps ms (on every attempt, or only the first), then logs
 *   `test_job_done` with the attempt;
 * - `test.fail`: always throws (`test.fail always fails`); two attempts, then dead.
 */
import { registerJobKind } from '../../src/jobs/registry.ts'

registerJobKind('test.sleep', {
  samplePayload: { ms: 100 },
  async handler(payload, ctx) {
    const ms = Number(payload.ms ?? 0)
    if (!payload.firstAttemptOnly || ctx.attempt === 1) await Bun.sleep(ms)
    ctx.log.info('Test job done', { event: 'test_job_done', attempt: ctx.attempt })
  },
})

registerJobKind('test.fail', {
  samplePayload: { n: 1 },
  maxAttempts: 2,
  async handler() {
    throw new Error('test.fail always fails')
  },
})
