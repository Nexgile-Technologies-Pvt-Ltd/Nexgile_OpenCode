/**
 * The runner image of a new runner instance (PLT-07 step 5, "Runner image setting").
 *
 * The `platform_settings` row `runner_image` holds `{ image, canaryImage?, canaryPercent }` (by digest in staging and
 * production). At create and at every wake (and crash restart), a workspace gets `canaryImage` when
 * `sha256(workspaceId + ':' + canaryImage)` modulo 100 is below `canaryPercent`, else `image`; the choice is recorded
 * in `runner_instances.image`. The same workspace gets the same image on every wake while the setting stays, and a
 * new canary image picks a new set of workspaces. Without the row, `RUNNER_IMAGE`. Running runners keep their image
 * until their next start.
 *
 * OPS-03's deploy and rollback jobs write the row; operators use `bun scripts/settings.ts` (apps/platform-api).
 */
import { createHash } from 'node:crypto'
import type { Db, Tx } from '@nexgile/db'
import { z } from 'zod'
import { RUNNER_IMAGE_REFERENCE } from '../../config.ts'
import type { Logger } from '../../observability/logger.ts'

export const RUNNER_IMAGE_SETTING = 'runner_image'

/** An image reference as RUNNER_IMAGE takes it, at most 200 characters (it appears in audit rows). */
export const ImageReference = z
  .string()
  .min(1)
  .max(200)
  .regex(RUNNER_IMAGE_REFERENCE, 'must be an image reference such as nexgile/cloud-runner:dev or registry.example.com/runner@sha256:<digest>')

export const RunnerImageSetting = z
  .strictObject({
    image: ImageReference,
    canaryImage: ImageReference.optional(),
    canaryPercent: z.number().int().min(0).max(100),
  })
  .superRefine((v, ctx) => {
    if (v.canaryPercent > 0 && v.canaryImage === undefined) ctx.addIssue({ code: 'custom', path: ['canaryImage'], message: 'is required when canaryPercent is above 0' })
  })
export type RunnerImageSetting = z.infer<typeof RunnerImageSetting>

/** Every image of the setting is pinned by digest (required in staging and production). */
export function pinnedByDigest(v: RunnerImageSetting): boolean {
  return v.image.includes('@sha256:') && (v.canaryImage === undefined || v.canaryImage.includes('@sha256:'))
}

/** The workspace's bucket for a canary image: 0 to 99, the same for the same workspace and image. */
export function canaryBucket(workspaceId: string, canaryImage: string): number {
  const digest = createHash('sha256').update(`${workspaceId}:${canaryImage}`).digest('hex')
  return Number(BigInt(`0x${digest}`) % 100n)
}

/** The image a new runner instance of `workspaceId` gets. */
export function imageChoice(setting: RunnerImageSetting | null, workspaceId: string, fallback: string): { image: string; canary: boolean } {
  if (!setting) return { image: fallback, canary: false }
  if (setting.canaryImage !== undefined && setting.canaryPercent > 0 && canaryBucket(workspaceId, setting.canaryImage) < setting.canaryPercent) {
    return { image: setting.canaryImage, canary: true }
  }
  return { image: setting.image, canary: false }
}

/**
 * The stored setting, or null when there is none. A stored value that fails the schema, or (in staging and production)
 * names an image that is not pinned by digest, is logged and ignored, so RUNNER_IMAGE applies: the reader does not
 * trust that every row came through scripts/settings.ts.
 */
export async function readRunnerImageSetting(db: Db, logger?: Logger, env?: string): Promise<RunnerImageSetting | null> {
  const rows = await db.system(
    'runner.reconcile',
    (tx: Tx) => tx.named('runners.image_setting')<{ value: unknown }>`select value from platform_settings where key = ${RUNNER_IMAGE_SETTING}`,
    { name: 'runners.image_setting' },
  )
  if (!rows[0]) return null
  const parsed = RunnerImageSetting.safeParse(rows[0].value)
  if (parsed.success) {
    if ((env === 'staging' || env === 'production') && !pinnedByDigest(parsed.data)) {
      logger?.error('The runner_image platform setting names an image that is not pinned by digest; RUNNER_IMAGE is used (fix it with scripts/settings.ts)', {
        event: 'runner_image_setting_invalid',
        problems: ['not_pinned_by_digest'],
      })
      return null
    }
    return parsed.data
  }
  logger?.error('The runner_image platform setting is not valid; RUNNER_IMAGE is used (fix it with scripts/settings.ts)', {
    event: 'runner_image_setting_invalid',
    problems: parsed.error.issues.map((i) => i.path.join('.') || '(value)').slice(0, 10),
  })
  return null
}
