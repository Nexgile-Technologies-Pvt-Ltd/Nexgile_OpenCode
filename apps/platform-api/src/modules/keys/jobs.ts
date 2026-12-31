/**
 * The key jobs of the worker role (PLT-09):
 * - `keys.rotate_signing`, daily: rotates the signing key when the newest one is 30 days old (the new key is
 *   published 24 hours before it signs), deletes keys retired more than a day ago, and sets
 *   `keys_rotation_last_success_timestamp{kind="signing"}` to when the newest key was created (OPS-04 alerts when it
 *   is older than 35 days).
 * - `keys.rotate_identity`, daily: the same for the keys of the tokens that a customer's cloud checks (MCH-13), every 90 days and published three days ahead.
 *   While nobody uses them there is no key, and none is made.
 */
import type { JobRegistry } from '../../jobs/registry.ts'
import type { HttpMetrics } from '../../observability/metrics.ts'
import type { KeyServices } from './index.ts'

export const ROTATE_SIGNING_JOB = 'keys.rotate_signing'
export const ROTATE_SIGNING_EVERY_SECONDS = 86_400
export const ROTATE_IDENTITY_JOB = 'keys.rotate_identity'

export function registerKeyJobs(registry: JobRegistry, keys: KeyServices, metrics?: Pick<HttpMetrics, 'keysRotationLastSuccess'>): void {
  if (registry.has(ROTATE_SIGNING_JOB)) return
  registry.register(ROTATE_SIGNING_JOB, {
    samplePayload: {},
    schedule: { everySeconds: ROTATE_SIGNING_EVERY_SECONDS },
    maxAttempts: 5,
    async handler(_payload, ctx) {
      const { rotated, deleted, newestCreatedAt } = await keys.signing.rotateIfDue({ type: 'system', id: ROTATE_SIGNING_JOB })
      if (newestCreatedAt) metrics?.keysRotationLastSuccess.set(Math.floor(newestCreatedAt.getTime() / 1000), { kind: 'signing' })
      ctx.log.info('Signing key check done', {
        event: 'keys_rotate_signing',
        rotated: rotated?.created === true,
        ...(rotated ? { kid: rotated.kid, active_from: rotated.activeFrom.toISOString() } : {}),
        retired_deleted: deleted,
      })
    },
  })
  registry.register(ROTATE_IDENTITY_JOB, {
    samplePayload: {},
    schedule: { everySeconds: ROTATE_SIGNING_EVERY_SECONDS },
    maxAttempts: 5,
    async handler(_payload, ctx) {
      if (!(await keys.identity.any())) return
      const { rotated, deleted, newestCreatedAt } = await keys.identity.rotateIfDue({ type: 'system', id: ROTATE_IDENTITY_JOB })
      if (newestCreatedAt) metrics?.keysRotationLastSuccess.set(Math.floor(newestCreatedAt.getTime() / 1000), { kind: 'identity' })
      ctx.log.info('Check of the keys for customers\' clouds done', {
        event: 'keys_rotate_identity',
        rotated: rotated?.created === true,
        ...(rotated ? { kid: rotated.kid, active_from: rotated.activeFrom.toISOString() } : {}),
        retired_deleted: deleted,
      })
    },
  })
}
