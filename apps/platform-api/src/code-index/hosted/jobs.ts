/**
 * The jobs of the code index on the platform (WIS-1), in the worker role:
 * - `code_index.hosted_pass`, every 5 seconds: takes every index that is due a step further (build.ts). A pass that runs longer overlaps with the next one, and the
 *   claims of the rows keep them apart;
 * - `code_index.hosted_settle`, every minute: which repositories have an index, and what nobody needs any more (sweep.ts).
 */
import type { JobRegistry } from '../../jobs/registry.ts'
import { advanceIndexes } from './build.ts'
import type { HostedCodeEnv } from './env.ts'
import { sweepIndexes } from './sweep.ts'

export const HOSTED_PASS_JOB = 'code_index.hosted_pass'
export const HOSTED_PASS_SECONDS = 5
export const HOSTED_SETTLE_JOB = 'code_index.hosted_settle'
export const HOSTED_SETTLE_SECONDS = 60
/** Every so many looks, all organisations. */
const EVERYBODY_MS = 3_600_000

export function registerHostedCodeJobs(registry: JobRegistry, deps: { env: () => HostedCodeEnv }): void {
  registry.register(HOSTED_PASS_JOB, {
    samplePayload: {},
    maxAttempts: 1,
    schedule: { everySeconds: HOSTED_PASS_SECONDS },
    async handler(_payload, ctx) {
      const { rows, failed } = await advanceIndexes(deps.env())
      if (failed > 0) ctx.log.warn('Some code indexes could not be taken further', { event: 'hosted_code.pass', rows, failed })
    },
  })
  let lastOfAll = 0
  registry.register(HOSTED_SETTLE_JOB, {
    samplePayload: {},
    maxAttempts: 1,
    schedule: { everySeconds: HOSTED_SETTLE_SECONDS },
    async handler(_payload, ctx) {
      const at = ctx.now().getTime()
      const everybody = at - lastOfAll >= EVERYBODY_MS
      if (everybody) lastOfAll = at
      const swept = await sweepIndexes(deps.env(), everybody, ctx.signal)
      if (Object.values(swept).some((n) => n > 0)) ctx.log.info('The code indexes of the platform were settled', { event: 'hosted_code.settled', ...swept })
    },
  })
}
