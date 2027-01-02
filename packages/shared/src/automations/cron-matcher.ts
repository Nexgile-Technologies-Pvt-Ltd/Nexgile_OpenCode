/**
 * Cron Matching Utilities for Automations
 *
 * Determines if a cron expression matches the current time.
 * Used by SchedulerTick automations to trigger at specific intervals.
 */

import { nextCronTime } from './cron-next.ts';
import { createLogger } from '../utils/debug.ts';

const log = createLogger('cron-matcher');

/**
 * Check if a cron expression matches the current time.
 * Asks `nextCronTime`, which also gives the next runs people are shown: what is announced is what runs, on the days the
 * clock changes too.
 *
 * @param cronExpr - Cron expression in 5-field format (minute hour day-of-month month day-of-week)
 * @param timezone - Optional IANA timezone (e.g., "Europe/Budapest", "America/New_York")
 * @param now - The moment whose minute is asked about; the current one without it
 * @returns true if the cron expression matches the current minute
 *
 * @example
 * matchesCron('* * * * *')                    // Matches every minute
 * matchesCron('0 9 * * *', 'Europe/Budapest') // Matches 9:00 AM Budapest time
 */
export function matchesCron(cronExpr: string, timezone?: string, now: Date = new Date()): boolean {
  try {
    // Get start of current minute (floored to :00 seconds). Not with `setSeconds`: in the hour that comes twice when the
    // clocks go back it answers with the first one, so a task of that hour ran twice where the process has that zone
    const startOfMinute = new Date(Math.floor(now.getTime() / 60_000) * 60_000);

    // Check from 1 second before the start of this minute
    const checkFrom = new Date(startOfMinute.getTime() - 1000);
    const nextRun = nextCronTime(cronExpr, timezone, checkFrom);

    log.debug(`[matchesCron] cron=${cronExpr}, tz=${timezone || 'default'}`);
    log.debug(`[matchesCron] now=${now.toISOString()}, startOfMinute=${startOfMinute.toISOString()}`);
    log.debug(`[matchesCron] checkFrom=${checkFrom.toISOString()}, nextRun=${nextRun?.toISOString() || 'null'}`);

    // If nextRun falls within the current minute, we have a match
    if (!nextRun) {
      log.debug(`[matchesCron] No nextRun, returning false`);
      return false;
    }

    const matches = nextRun.getTime() >= startOfMinute.getTime() &&
           nextRun.getTime() < startOfMinute.getTime() + 60_000;
    log.debug(`[matchesCron] matches=${matches} (nextRun ${nextRun.getTime()} vs startOfMinute ${startOfMinute.getTime()} to ${startOfMinute.getTime() + 60_000})`);
    return matches;
  } catch (e) {
    console.error(`[matchesCron] Error:`, e);
    return false;
  }
}
