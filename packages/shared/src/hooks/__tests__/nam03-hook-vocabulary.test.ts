/**
 * NAM-03: hooks.json uses the Coding Agent's names, and still reads OpenCode's
 * older ones (epic table 1.4: "Show the Coding Agent names; accept OpenCode names
 * as aliases"; "`command` action / `shell` action: accept both").
 */

import { describe, expect, it } from 'bun:test';
import type { HookCommandSpec } from '../engine.ts';
import { HOOK_ACTION_TYPE_ALIASES, parseHooksJsonDocument, parseHooksJsonHook } from '../hooks-file.ts';
import { HookSession } from '../session.ts';

describe('NAM-03 hook vocabulary', () => {
  it('reads "type": "shell" as a command hook and remembers how it was written', () => {
    expect(HOOK_ACTION_TYPE_ALIASES).toEqual({ shell: 'command' });
    const parsed = parseHooksJsonHook({ id: 'fmt', event: 'PostFileSave', type: 'shell', command: 'prettier', args: ['--write', '.'] }, 'global');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.hook).toMatchObject({ type: 'command', typeAlias: 'shell', command: 'prettier', args: ['--write', '.'] });
    // The reference name keeps no alias
    const plain = parseHooksJsonHook({ id: 'fmt', event: 'PostFileSave', type: 'command', command: 'prettier' }, 'global');
    expect(plain.ok && plain.hook.typeAlias).toBeUndefined();
  });

  it('takes the older trigger and action names together', () => {
    const result = parseHooksJsonDocument({ version: 1, hooks: [{ id: 'gate', event: 'promptSubmit', type: 'shell', command: 'true' }] }, 'global', 'g');
    expect(result.issues).toEqual([]);
    expect(result.hooks[0]!.hook).toMatchObject({ event: 'UserPromptSubmit', eventAlias: 'promptSubmit', type: 'command', typeAlias: 'shell' });
  });

  it('still refuses an unknown type, and a shell hook needs its command', () => {
    expect(parseHooksJsonHook({ id: 'a', event: 'Stop', type: 'script', command: 'true' }, 'global').ok).toBe(false);
    const missing = parseHooksJsonHook({ id: 'a', event: 'Stop', type: 'shell' }, 'global');
    expect(missing.ok).toBe(false);
  });

  it('a "shell" hook runs like a command hook at its event', async () => {
    const parsed = parseHooksJsonDocument({ version: 1, hooks: [{ id: 'log', event: 'agentStop', type: 'shell', command: 'echo', args: ['stopped'] }] }, 'global', '/g/hooks.json');
    const calls: HookCommandSpec[] = [];
    const session = new HookSession({
      sessionId: 's',
      projectRoot: '/tmp/nam03',
      loadSnapshot: () => ({ hooks: parsed.hooks, issues: [], takenAt: 0 }),
      runCommand: async spec => {
        calls.push(spec);
        return { exitCode: 0, stdout: '', stderr: '', timedOut: false, aborted: false, durationMs: 1 };
      },
      isProjectTrusted: () => true,
      isHookApproved: () => true,
      onRun: () => {},
    });
    await session.emit('Stop', { subject: 'completion', fields: { stop: { reason: 'completion', lastAssistantMessage: '', stopHookActive: false } } });
    expect(calls.map(c => [c.command, ...c.args])).toEqual([['echo', 'stopped']]);
  });
});
