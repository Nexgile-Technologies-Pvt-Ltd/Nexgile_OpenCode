/**
 * Refresh-cron validation: the spec is checked on WRITE with the same engine
 * the scheduler matches with (croner), so a stored cron can no longer be
 * unparseable (silently never fires) or run more often than the policy floor
 * (subprocess spawn per run).
 */

import { afterEach, describe, it, expect, setSystemTime } from 'bun:test';
import {
  PAGE_REFRESH_MIN_INTERVAL_MS,
  PageRefreshSpecSchema,
  validatePageConfig,
} from './validation.ts';

function refreshSpec(cron: string, timezone?: string) {
  return { cron, script: 'scripts/refresh.ts', ...(timezone ? { timezone } : {}) };
}

describe('PageRefreshSpecSchema cron validation', () => {
  afterEach(() => { setSystemTime(); });

  it('accepts real schedules at or above the 5-minute floor', () => {
    expect(PAGE_REFRESH_MIN_INTERVAL_MS).toBe(5 * 60 * 1000);
    for (const cron of ['*/5 * * * *', '*/15 * * * *', '0 * * * *', '0 9 * * 1-5', '30 6 1 * *']) {
      expect(PageRefreshSpecSchema.safeParse(refreshSpec(cron)).success).toBe(true);
    }
    expect(PageRefreshSpecSchema.safeParse(refreshSpec('0 9 * * *', 'Europe/Budapest')).success).toBe(true);
  });

  it('rejects unparseable expressions and invalid timezones', () => {
    for (const cron of ['not a cron', '61 * * * *', 'a b c d e']) {
      const result = PageRefreshSpecSchema.safeParse(refreshSpec(cron));
      expect(result.success).toBe(false);
      expect(result.error!.issues[0]!.message).toContain('Invalid cron expression');
    }
    const badTz = PageRefreshSpecSchema.safeParse(refreshSpec('0 9 * * *', 'Mars/Olympus-Mons'));
    expect(badTz.success).toBe(false);
  });

  it('accepts an hourly refresh also in the night the clock changes', () => {
    // croner names 03:00 twice where 02:00 does not exist
    for (const now of ['2027-03-28T00:20:00Z', '2027-10-31T00:20:00Z']) {
      setSystemTime(new Date(now));
      for (const cron of ['0 * * * *', '*/30 * * * *', '*/5 * * * *', '0 1-4 * * *']) {
        expect(PageRefreshSpecSchema.safeParse(refreshSpec(cron, 'Europe/Berlin')).success).toBe(true);
      }
      expect(PageRefreshSpecSchema.safeParse(refreshSpec('* * * * *', 'Europe/Berlin')).success).toBe(false);
    }
  });

  it('rejects expressions that never fire instead of storing a silent no-op', () => {
    const result = PageRefreshSpecSchema.safeParse(refreshSpec('0 0 30 2 *')); // Feb 30
    expect(result.success).toBe(false);
    expect(result.error!.issues[0]!.message).toContain('never fires');
  });

  it('rejects schedules below the minimum interval, including bursty and seconds-granularity patterns', () => {
    for (const cron of [
      '* * * * *', // every minute
      '*/2 * * * *', // every 2 minutes
      '0,1 0 * * *', // daily burst: two runs 60s apart
      '*/30 * * * * *', // 6-field: every 30 seconds
    ]) {
      const result = PageRefreshSpecSchema.safeParse(refreshSpec(cron));
      expect(result.success).toBe(false);
      expect(result.error!.issues[0]!.message).toContain('too frequently');
    }
  });

  it('surfaces cron issues through validatePageConfig at refresh.cron', () => {
    const config = {
      schemaVersion: 1,
      id: 'page_1',
      slug: 'dash',
      name: 'Dash',
      kind: 'live',
      createdAt: 1,
      updatedAt: 1,
      refresh: refreshSpec('* * * * *'),
    };
    const result = validatePageConfig(config);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.path === 'refresh.cron')).toBe(true);

    expect(validatePageConfig({ ...config, refresh: refreshSpec('*/10 * * * *') }).valid).toBe(true);
  });
});
