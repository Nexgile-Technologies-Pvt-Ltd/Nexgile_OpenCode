/** When environments are built by themselves (MCH-3): the night, and the tries after an address did not answer. Pure. */
import { createHash } from 'node:crypto'
import { nextCronTime } from '@nexgile/shared/automations/cron-next'

/** The nightly builds begin between these hours, by the clock of the environment's time zone. */
export const NIGHT_FROM_HOUR = 1
export const NIGHT_MINUTES = 180

/** The next night after `after`. Each environment has a minute of its own, always the same one, so that they do not begin together. */
export function nextNight(environmentId: string, timeZone: string, after: Date): Date {
  const minute = createHash('sha256').update(environmentId).digest().readUInt32BE(0) % NIGHT_MINUTES
  return nextCronTime(`${minute % 60} ${NIGHT_FROM_HOUR + Math.floor(minute / 60)} * * *`, timeZone, after) ?? new Date(after.getTime() + 24 * 3_600_000)
}

const RETRY_MINUTES = [15, 60, 240] as const
export const RETRIES_MAX = RETRY_MINUTES.length

/** When a build that failed because an address did not answer is tried again; null after the last try: then the night has its turn. */
export function nextRetry(retries: number, at: Date): Date | null {
  const minutes = RETRY_MINUTES[retries]
  return minutes === undefined ? null : new Date(at.getTime() + minutes * 60_000)
}
