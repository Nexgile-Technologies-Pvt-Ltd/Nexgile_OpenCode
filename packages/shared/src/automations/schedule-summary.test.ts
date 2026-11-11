/**
 * Tests for the background schedule summary (tray / menu bar) and the
 * app-wide "Pause schedules" switch of SchedulerService (issue #77, CW-67).
 */

import { describe, it, expect, afterEach } from 'bun:test';
import { summarizeSchedules, nextCronRun } from './schedule-summary.ts';
import { SchedulerService, setSchedulerPaused, isSchedulerPaused } from '../scheduler/scheduler-service.ts';
import type { AutomationsConfig } from './types.ts';

const prompt = [{ type: 'prompt' as const, prompt: 'Summarize my inbox' }];

describe('nextCronRun', () => {
  it('returns the next run strictly after the given time', () => {
    const from = new Date(2026, 10, 9, 9, 30, 15);
    expect(nextCronRun('0 10 * * *', undefined, from)?.getTime()).toBe(new Date(2026, 10, 9, 10, 0, 0).getTime());
    expect(nextCronRun('* * * * *', undefined, from)?.getTime()).toBe(new Date(2026, 10, 9, 9, 31, 0).getTime());
  });

  it('returns null for an invalid expression', () => {
    expect(nextCronRun('not a cron')).toBeNull();
  });
});

describe('summarizeSchedules', () => {
  const from = new Date(2026, 10, 9, 9, 30, 15);

  it('counts enabled scheduled automations across workspaces and finds the earliest next run', () => {
    const a: AutomationsConfig = {
      automations: {
        SchedulerTick: [
          { cron: '0 12 * * *', actions: prompt },
          { cron: '45 9 * * *', actions: prompt },
          { cron: '0 9 * * *', enabled: false, actions: prompt },
        ],
        LabelAdd: [{ matcher: 'urgent', actions: prompt }],
      },
    };
    const b: AutomationsConfig = { automations: { SchedulerTick: [{ cron: '40 9 * * *', actions: prompt }] } };

    const summary = summarizeSchedules([a, null, b], from);
    expect(summary.scheduledCount).toBe(3);
    expect(summary.nextRunAt).toBe(new Date(2026, 10, 9, 9, 40, 0).getTime());
  });

  it('reports nothing scheduled when there are no SchedulerTick automations', () => {
    expect(summarizeSchedules([{ automations: {} }, undefined], from)).toEqual({ scheduledCount: 0, nextRunAt: null });
  });
});

describe('SchedulerService pause (tray "Pause schedules")', () => {
  afterEach(() => setSchedulerPaused(false));

  async function tick(service: SchedulerService): Promise<void> {
    await (service as unknown as { tick(): Promise<void> }).tick();
  }

  it('emits ticks normally and none while paused, then resumes', async () => {
    let ticks = 0;
    const service = new SchedulerService(async () => { ticks++; });

    await tick(service);
    expect(ticks).toBe(1);

    setSchedulerPaused(true);
    expect(isSchedulerPaused()).toBe(true);
    await tick(service);
    await tick(service);
    expect(ticks).toBe(1);

    setSchedulerPaused(false);
    await tick(service);
    expect(ticks).toBe(2);
  });
});
