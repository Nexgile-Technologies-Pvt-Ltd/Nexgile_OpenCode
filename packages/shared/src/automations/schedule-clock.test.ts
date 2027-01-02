import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AutomationSystem } from './automation-system.ts';
import { AUTOMATIONS_CONFIG_FILE } from './constants.ts';
import { buildPromptEnv, buildScriptEnv, buildWebhookEnv, matcherMatchesWithContext } from './utils.ts';
import type { AutomationMatcher, PendingPrompt } from './types.ts';

/** What the scheduler sends for the minute of `utcTime`. */
const tick = (utcTime: string) => ({ workspaceId: 'ws', timestamp: Date.parse(utcTime), localTime: '00:00', utcTime });
const clockOf = (env: Record<string, string>) => `${env.NEXGILE_LOCAL_DATE} ${env.NEXGILE_LOCAL_TIME}`;

describe('the date and time that a scheduled task may ask for', () => {
  it.each([
    // A task of the morning in Auckland runs on the evening before by UTC
    ['Pacific/Auckland', '2026-12-31T19:00:00Z', '2027-01-01 08:00'],
    ['Asia/Kolkata', '2026-12-31T18:30:00Z', '2027-01-01 00:00'],
    ['America/Los_Angeles', '2027-01-01T07:59:00Z', '2026-12-31 23:59'],
    // Both of the two 01:30 of the night when the clocks go back, and the hour that is missing
    ['Europe/London', '2027-10-31T00:30:00Z', '2027-10-31 01:30'],
    ['Europe/London', '2027-10-31T01:30:00Z', '2027-10-31 01:30'],
    ['America/Los_Angeles', '2027-03-14T10:30:00Z', '2027-03-14 03:30'],
    ['Europe/London', '2028-02-29T12:00:00Z', '2028-02-29 12:00'],
  ])('are the ones of its clock in %s at %s', (timezone, at, shown) => {
    expect(clockOf(buildPromptEnv('SchedulerTick', tick(at), timezone))).toBe(shown);
    expect(clockOf(buildWebhookEnv('SchedulerTick', tick(at), timezone))).toBe(shown);
    expect(clockOf(buildScriptEnv('SchedulerTick', tick(at), { workspaceRootPath: '/w', timezone }))).toBe(shown);
  });

  it('are the ones of this computer without a time zone, and for a name that is none', () => {
    const at = new Date('2026-12-31T19:00:00Z');
    const here = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')} ${at.toTimeString().slice(0, 5)}`;
    expect(clockOf(buildPromptEnv('SchedulerTick', tick(at.toISOString())))).toBe(here);
    expect(clockOf(buildPromptEnv('SchedulerTick', tick(at.toISOString()), 'Mars/Olympus'))).toBe(here);
  });
});

describe('a time that is made up for', () => {
  let root: string;
  let system: AutomationSystem;
  let started: PendingPrompt[];
  const DUE = Date.parse('2027-01-03T02:00:00Z');
  const task = (id: string, more: Partial<AutomationMatcher> = {}) => ({ id, cron: '0 2 * * *', timezone: 'UTC', actions: [{ type: 'prompt', prompt: `${id} $NEXGILE_LOCAL_DATE $NEXGILE_LOCAL_TIME` }], ...more });
  const withTasks = (tasks: unknown[]) => {
    writeFileSync(join(root, AUTOMATIONS_CONFIG_FILE), JSON.stringify({ version: 2, automations: { SchedulerTick: tasks } }));
    system = new AutomationSystem({ workspaceRootPath: root, workspaceId: 'ws', onPromptsReady: prompts => { started.push(...prompts); } });
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'late-runs-'));
    started = [];
  });
  afterEach(async () => {
    await system.dispose();
    rmSync(root, { recursive: true, force: true });
  });

  it('starts the named tasks as at their time, and no other task of the same minute', async () => {
    withTasks([task('nightly'), task('other'), task('later', { cron: '0 3 * * *' }), task('off', { enabled: false })]);
    await system.runLate(DUE, ['nightly', 'later', 'off']);
    expect(started.map(({ prompt }) => prompt)).toEqual(['nightly 2027-01-03 02:00']);
  });

  it('asks the conditions of a task about that time', async () => {
    withTasks([
      task('night', { conditions: [{ condition: 'time', after: '01:00', before: '02:10' }] }),
      task('day', { conditions: [{ condition: 'time', after: '02:10', before: '22:00' }] }),
      task('sunday', { conditions: [{ condition: 'time', weekday: ['sun'] }] }),
    ]);
    await system.runLate(DUE, ['night', 'day', 'sunday']);
    expect(started.map(({ matcherId }) => matcherId)).toEqual(['night', 'sunday']);
  });

  it('starts a task with a date once, also when a tick switched it off before', async () => {
    withTasks([task('once', { cron: '0 2 3 1 *', runAt: new Date(DUE).toISOString() })]);
    expect(system.retireDueOnceTasks(DUE + 60_000)).toEqual(['once']);
    await system.runLate(DUE, ['once']);
    expect(started.map(({ matcherId }) => matcherId)).toEqual(['once']);
    expect(JSON.parse(readFileSync(join(root, AUTOMATIONS_CONFIG_FILE), 'utf8')).automations.SchedulerTick[0].enabled).toBe(false);
    // No tick starts it again
    expect(matcherMatchesWithContext({ cron: '0 2 3 1 *', runAt: new Date(DUE).toISOString(), enabled: false, actions: [] }, 'SchedulerTick', { matchValue: '', payload: { utcTime: new Date(DUE).toISOString() } })).toBe(false);
  });
});
