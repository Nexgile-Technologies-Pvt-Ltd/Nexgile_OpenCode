/**
 * The privacy clock (OPS-07): the clock the deletion and retention jobs and the restore deadline read, moved
 * `PLATFORM_PRIVACY_CLOCK_OFFSET_DAYS` days ahead so a 7-day grace period or a 90-day rule can be tried at once. The
 * configuration refuses an offset in staging and production (config.ts), and this refuses it again, so production
 * always runs on the real clock.
 */
import type { PlatformConfig } from '../config.ts'

const DAY_MS = 86_400_000

/** `now` moved by the configured offset (development and test only); `now` itself when there is none. */
export function privacyClock(config: Pick<PlatformConfig, 'env' | 'privacyClockOffsetDays'>, now: () => number): () => number {
  const days = config.privacyClockOffsetDays
  if (!days) return now
  if (config.env !== 'development' && config.env !== 'test') throw new Error(`PLATFORM_PRIVACY_CLOCK_OFFSET_DAYS is refused in ${config.env}`)
  return () => now() + days * DAY_MS
}
