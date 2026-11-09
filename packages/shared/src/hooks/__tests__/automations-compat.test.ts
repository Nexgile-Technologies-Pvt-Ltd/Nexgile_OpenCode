import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AGENT_EVENTS } from '../../automations/types.ts';
import { getProjectHooksDir } from '../../nexgile-project/paths.ts';
import {
  AUTOMATION_EVENT_TO_HOOK_TRIGGER,
  automationActionToHookAction,
  convertAutomationToHooks,
  hookTriggerForAutomationEvent,
  listAutomationHookEntries,
} from '../automations-compat.ts';
import { parseHookDefinition } from '../schema.ts';

const dirs: string[] = [];
function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-hooks-compat-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('event → trigger mapping', () => {
  it('covers every agent event', () => {
    for (const event of AGENT_EVENTS) expect(event in AUTOMATION_EVENT_TO_HOOK_TRIGGER).toBe(true);
  });

  it('maps agent events to hook triggers', () => {
    expect(hookTriggerForAutomationEvent('PreToolUse')).toBe('preToolUse');
    expect(hookTriggerForAutomationEvent('PostToolUse')).toBe('postToolUse');
    expect(hookTriggerForAutomationEvent('UserPromptSubmit')).toBe('promptSubmit');
    expect(hookTriggerForAutomationEvent('Stop')).toBe('agentStop');
    expect(hookTriggerForAutomationEvent('SessionStart')).toBe('sessionStart');
    expect(hookTriggerForAutomationEvent('PreCompact')).toBe('preCompact');
    expect(hookTriggerForAutomationEvent('Notification')).toBeNull();
    expect(hookTriggerForAutomationEvent('LabelAdd')).toBeNull();
  });
});

describe('action mapping', () => {
  it('maps prompt → agent and script → shell, not webhooks', () => {
    expect(automationActionToHookAction({ type: 'prompt', prompt: 'Review it' })).toEqual({ type: 'agent', prompt: 'Review it' });
    expect(automationActionToHookAction({ type: 'script', script: 'scripts/check.ts', args: ['--fast', 'a b'] }, '/ws')).toEqual({
      type: 'shell', command: 'bun scripts/check.ts --fast "a b"', cwd: '/ws',
    });
    expect(automationActionToHookAction({ type: 'script', script: 'x.py', runtime: 'python3' })).toEqual({ type: 'shell', command: 'python3 x.py' });
    expect(automationActionToHookAction({ type: 'webhook', url: 'https://x' })).toBeNull();
  });
});

describe('convertAutomationToHooks', () => {
  it('converts a tool automation into valid hook files', () => {
    const { trigger, conversions, notes } = convertAutomationToHooks('PreToolUse', {
      id: 'abc123', name: 'Guard bash', matcher: 'Bash', enabled: false,
      actions: [{ type: 'script', script: 'guard.ts', timeoutMs: 2500 }, { type: 'prompt', prompt: 'Check' }, { type: 'webhook', url: 'https://x' }],
    }, 0, '/ws');
    expect(trigger).toBe('preToolUse');
    expect(conversions.map(c => c.id)).toEqual(['automation-abc123', 'automation-abc123-2']);
    expect(conversions[0]!.hook).toMatchObject({
      name: 'Guard bash (1)', enabled: false, trigger: 'preToolUse', matcher: 'Bash', timeout: 3,
      action: { type: 'shell', command: 'bun guard.ts', cwd: '/ws' },
    });
    expect(conversions[1]!.hook.action).toEqual({ type: 'agent', prompt: 'Check' });
    expect(notes.join()).toContain('Webhook');
    for (const c of conversions) expect(parseHookDefinition(c.hook, c.id).ok).toBe(true);
  });

  it('drops matchers of non-tool triggers and reports events without a trigger', () => {
    const stop = convertAutomationToHooks('Stop', { matcher: '.*', actions: [{ type: 'prompt', prompt: 'Summarise' }] }, 2);
    expect(stop.conversions[0]!.id).toBe('automation-stop-2');
    expect(stop.conversions[0]!.hook.matcher).toBeUndefined();
    expect(stop.notes.join()).toContain('not carried over');
    const none = convertAutomationToHooks('Notification', { actions: [{ type: 'prompt', prompt: 'x' }] }, 0);
    expect(none.trigger).toBeNull();
    expect(none.conversions).toEqual([]);
  });
});

describe('listAutomationHookEntries', () => {
  it('lists agent-event entries only and marks converted ones', () => {
    const ws = tmp();
    const project = tmp();
    writeFileSync(join(ws, 'automations.json'), JSON.stringify({
      version: 2,
      automations: {
        SchedulerTick: [{ cron: '0 9 * * *', actions: [{ type: 'prompt', prompt: 'Daily' }] }],
        PreToolUse: [{ id: 'aa11bb', name: 'Guard', matcher: 'Bash', actions: [{ type: 'prompt', prompt: 'Check' }] }],
        UserPromptSubmit: [{ actions: [] }],
      },
    }));
    let entries = listAutomationHookEntries(ws, project);
    expect(entries.map(e => [e.event, e.id, e.trigger, e.converted])).toEqual([['PreToolUse', 'aa11bb', 'preToolUse', false]]);

    mkdirSync(getProjectHooksDir(project), { recursive: true });
    writeFileSync(join(getProjectHooksDir(project), 'automation-aa11bb.json'), '{}');
    entries = listAutomationHookEntries(ws, project);
    expect(entries[0]!.converted).toBe(true);
  });

  it('returns nothing without a valid automations.json', () => {
    const ws = tmp();
    expect(listAutomationHookEntries(ws)).toEqual([]);
    writeFileSync(join(ws, 'automations.json'), '{ broken');
    expect(listAutomationHookEntries(ws)).toEqual([]);
  });
});
