/**
 * SchedulerService - Emits SchedulerTick events every minute
 *
 * Aligned to minute boundaries for consistent timing.
 * Automations can subscribe using cron expressions in automations.json.
 *
 * Each minute has one tick, never two and never none while this runs: the timer is set anew for each minute, so that
 * one that came late does not move all that follow; a minute that the clock shows twice (it was set back a little) has
 * its tick already; one that was passed over, because the process stood still or the clock was set forward a little, is
 * made up for. No tick waits for what the one before it started: a script that runs for ten minutes holds up nobody
 * else's task.
 */

export interface SchedulerTickPayload {
  /** ISO 8601 UTC timestamp: now, or the start of the minute that the tick makes up for */
  timestamp: string;
  /** HH:MM in local time */
  localTime: string;
  /** Hour (0-23) */
  hour: number;
  /** Minute (0-59) */
  minute: number;
  /** Day of week (0-6, Sunday = 0) */
  dayOfWeek: number;
  /** Day name abbreviation (Sun, Mon, Tue, etc.) */
  dayName: string;
}

// App-wide pause switch for scheduled automations (tray menu "Pause schedules").
// Module-level so every workspace's scheduler honours one setting; the host
// process (Electron main) seeds it from config at startup and on each toggle.
let schedulesPaused = false;

/** Pause or resume every SchedulerService in this process. Paused ticks emit nothing. */
export function setSchedulerPaused(paused: boolean): void {
  schedulesPaused = paused;
}

/** Whether scheduled automations are paused app-wide. */
export function isSchedulerPaused(): boolean {
  return schedulesPaused;
}

// The last minute (since 1970) of whose times somebody else takes care, or -Infinity. A host that looks for the times
// that passed before this process was ready (the cloud runner) says how far it looked, so that none runs twice.
let caredForUntil = -Infinity;

/** Times up to and with the minute of `at` (ms) are taken care of: no tick is emitted for them. */
export function setSchedulesCaredForUntil(at: number): void {
  caredForUntil = Math.floor(at / MINUTE_MS);
}

const MINUTE_MS = 60_000;
/** A gap of more minutes than this is no delay: the computer slept, or its clock was set. What was due in it is not run late. */
const MADE_UP_MINUTES = 5;

export class SchedulerService {
  private timer: NodeJS.Timeout | null = null;
  /** The latest minute (since 1970) that had its tick. */
  private latest: number | null = null;
  private onTick: (payload: SchedulerTickPayload) => Promise<void>;

  constructor(onTick: (payload: SchedulerTickPayload) => Promise<void>) {
    this.onTick = onTick;
  }

  start(): void {
    if (this.timer) return;
    this.latest = Math.floor(Date.now() / MINUTE_MS);
    this.arm();
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Align to the next minute boundary, each time. */
  private arm(): void {
    this.timer = setTimeout(() => {
      this.arm();
      for (const at of this.due(Date.now())) void this.tick(at);
    }, MINUTE_MS - (Date.now() % MINUTE_MS));
  }

  /** The times whose ticks are due at `now`: this minute, after the ones that were passed over; none for a minute that had its tick. */
  private due(now: number): number[] {
    const minute = Math.floor(now / MINUTE_MS);
    const since = this.latest === null ? Infinity : minute - this.latest;
    if (since <= 0 && since > -MADE_UP_MINUTES) return [];
    this.latest = minute;
    const passedOver = since > 1 && since <= MADE_UP_MINUTES ? since - 1 : 0;
    return [...Array.from({ length: passedOver }, (_, i) => (minute - passedOver + i) * MINUTE_MS), now];
  }

  private async tick(at: number = Date.now()): Promise<void> {
    if (schedulesPaused) {
      console.log('[SchedulerService] Schedules paused, skipping tick');
      return;
    }
    if (Math.floor(at / MINUTE_MS) <= caredForUntil) return;

    try {
      const now = new Date(at);
      const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

      const payload: SchedulerTickPayload = {
        timestamp: now.toISOString(),
        localTime: now.toTimeString().slice(0, 5), // HH:MM
        hour: now.getHours(),
        minute: now.getMinutes(),
        dayOfWeek: now.getDay(),
        dayName: days[now.getDay()]!, // getDay() always returns 0-6
      };

      console.log('[SchedulerService] TICK at', payload.localTime, 'UTC:', payload.timestamp);

      await this.onTick(payload);
      console.log('[SchedulerService] TICK callback completed');
    } catch (error) {
      console.error('[SchedulerService] Tick failed:', error);
    }
  }
}
