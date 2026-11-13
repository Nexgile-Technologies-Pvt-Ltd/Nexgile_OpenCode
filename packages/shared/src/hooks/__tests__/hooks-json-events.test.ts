/**
 * hooks.json (MSH-12): every one of the 39 events fires with its documented
 * payload (docs/HOOKS.md "Reading the payload"), and blocks only where the
 * docs say it can.
 */

import { describe, expect, it } from 'bun:test';
import {
  BARE_PAYLOAD_HOOK_EVENTS,
  canHookEventBlock,
  HOOK_COMPLETION_BLOCK_BUDGET,
  HOOK_EVENT_NAMES,
  HOOK_EVENT_PAYLOAD_KEYS,
  type HookEventName,
} from '../events.ts';
import type { HookCommandResult, HookCommandSpec } from '../engine.ts';
import { parseHooksJsonHook, type LoadedHooksJsonHook } from '../hooks-file.ts';
import { HookSession, type HookEmitInput } from '../session.ts';

const ROOT = '/tmp/hooks-json-events-project';

/** The payload fields each event documents (docs/HOOKS.md), with a subject where the event has one. */
const DOCUMENTED: Record<(typeof HOOK_EVENT_NAMES)[number], HookEmitInput> = {
  TaskStart: { subject: 'new', fields: { start: { reason: 'new' } } },
  UserPromptSubmit: { fields: { prompt: { text: 'fix the bug', images: 1 } } },
  UserPromptExpansion: { subject: 'review', fields: { expansion: { name: 'review', args: 'src', kind: 'skill', source: 'project', file: '/p/.nexgile/skills/review/SKILL.md', prompt: '/review src' } } },
  InstructionsLoaded: { subject: 'session_start', fields: { instructions: { file: '/p/AGENTS.md', memoryType: 'Project', loadReason: 'session_start' } } },
  MessageDisplay: { fields: { display: { turnId: 't1', messageId: 'm1', index: 0, final: true, delta: ['Done.'] } } },
  PreToolUse: { tool: { name: 'Bash', input: { command: 'ls' } }, fields: { tool: { kind: 'tool_use', name: 'Bash', toolUseId: 'toolu_1', arguments: { command: 'ls' } } } },
  PostToolUse: { tool: { name: 'Bash', input: { command: 'ls' } }, fields: { tool: { kind: 'tool_use', name: 'Bash', toolUseId: 'toolu_1', arguments: { command: 'ls' } }, result: { outcome: 'ok' } } },
  PostToolUseFailure: { tool: { name: 'Bash', input: { command: 'false' } }, fields: { tool: { kind: 'tool_use', name: 'Bash', toolUseId: 'toolu_2', arguments: { command: 'false' } }, result: { outcome: 'failed', error: 'exit 1', output: 'exit 1' } } },
  PostFileCreate: { tool: { name: 'Write' }, filePath: `${ROOT}/a.ts`, fields: { file: { path: 'a.ts', absolutePath: `${ROOT}/a.ts`, change: 'create' }, tool: { name: 'Write', toolUseId: 'toolu_3' } } },
  PostFileSave: { tool: { name: 'Edit' }, filePath: `${ROOT}/a.ts`, fields: { file: { path: 'a.ts', absolutePath: `${ROOT}/a.ts`, change: 'save' }, tool: { name: 'Edit', toolUseId: 'toolu_4' } } },
  PostFileDelete: { tool: { name: 'Write' }, filePath: `${ROOT}/a.ts`, fields: { file: { path: 'a.ts', absolutePath: `${ROOT}/a.ts`, change: 'delete' }, tool: { name: 'Write', toolUseId: 'toolu_5' } } },
  PermissionRequest: { tool: { name: 'Bash', input: { command: 'rm x' } }, fields: { permission: { ask: 'bash', tool: { kind: 'tool_use', name: 'Bash', arguments: { command: 'rm x' } } } } },
  Notification: { subject: 'permission', fields: { notification: { reason: 'permission', ask: 'bash', isSubtask: false, message: 'Nexgile Code is waiting for your approval.' } } },
  PreCompact: { subject: 'manual', fields: { compact: { trigger: 'manual', cause: 'button', contextTokens: 120000, contextWindow: 200000 } } },
  PostCompact: { subject: 'manual', fields: { compact: { trigger: 'manual', cause: 'button', summary: '', prevContextTokens: 120000, newContextTokens: 8000 } } },
  SubagentStart: { subject: 'Explore', fields: { subagent: { agentId: 'a1', agentType: 'Explore', parentTaskId: 's1' } } },
  SubagentStop: { subject: 'Explore', fields: { subagent: { agentId: 'a1', agentType: 'Explore', parentTaskId: 's1', lastAssistantMessage: 'found it', stopHookActive: false } } },
  TeammateIdle: { fields: { teammate: { name: 'tester', teamId: 'team', agentId: 'a2', mode: 'code', parentTaskId: 's1', lastAssistantMessage: '', stopHookActive: false, heldTasks: [{ id: '1', title: 'Write tests' }] } } },
  Stop: { subject: 'completion', fields: { stop: { reason: 'completion', lastAssistantMessage: 'All done', stopHookActive: false } } },
  TeamTaskCreated: { fields: { teamTask: { teamId: 'team', id: '1', title: 'Write tests', status: 'pending', createdBy: 'lead' } } },
  TeamTaskCompleted: { fields: { teamTask: { teamId: 'team', id: '1', title: 'Write tests', status: 'completed', createdBy: 'lead', owner: 'tester', completedBy: 'tester' } } },
  BeforeTaskComplete: { fields: { completion: { result: 'All done', stopHookActive: false } } },
  TaskComplete: { fields: { completion: { result: 'All done' } } },
  TaskAbort: { fields: { abort: { reason: 'user_stop' } } },
  PostToolBatch: { tool: { name: 'Read' }, fields: { toolBatch: { calls: [{ kind: 'tool_use', name: 'Read', toolUseId: 'toolu_6', arguments: { file_path: 'a.ts' }, response: 'text' }] } } },
  PermissionDenied: { tool: { name: 'Bash' }, fields: { permissionDenied: { ask: 'tool', tool: { kind: 'tool_use', name: 'Bash', arguments: {} }, category: 'auto_mode', reason: '[auto_mode] risky' } } },
  StopFailure: { subject: 'rate_limit', fields: { stopFailure: { error: 'rate_limit', details: 'HTTP 429', message: 'Too many requests' } } },
  SessionEnd: { subject: 'other', fields: { sessionEnd: { reason: 'other' } } },
  ConfigChange: { subject: 'project_settings', fields: { config: { source: 'project_settings', file: `${ROOT}/permissions.json` } } },
  CwdChanged: { fields: { cwdChange: { oldCwd: ROOT, newCwd: `${ROOT}/sub` } } },
  DirectoryAdded: { subject: 'workspace_folder', fields: { directoryAdded: { directory: '/other', source: 'workspace_folder' } } },
  FileChanged: { subject: '.envrc', filePath: `${ROOT}/.envrc`, fields: { file: { path: '.envrc', absolutePath: `${ROOT}/.envrc`, change: 'change' } } },
  Elicitation: { subject: 'github', fields: { elicitation: { server: 'github', message: 'Pick a repo', mode: 'form', elicitationId: 'e1', requestedSchema: { type: 'object' } } } },
  ElicitationResult: { subject: 'github', fields: { elicitationResult: { server: 'github', action: 'accept', content: { repo: 'x' }, mode: 'form', elicitationId: 'e1' } } },
  Setup: { subject: 'init', fields: { setup: { trigger: 'init' } } },
  ThreadCreated: { fields: { thread: { id: 'th1', projectId: 'p1', title: 'Fix bug', folder: ROOT, state: 'working' } } },
  ThreadReported: { fields: { thread: { id: 'th1', projectId: 'p1', title: 'Fix bug', folder: ROOT, state: 'done' }, report: { outcome: 'done', summary: 'Fixed' } } },
  WorktreeCreate: { fields: { name: 'feature', cwd: ROOT } },
  WorktreeRemove: { fields: { path: `${ROOT}-wt`, cwd: ROOT } },
};

function loadedHook(event: string, extra: Record<string, unknown> = {}, scope: 'global' | 'project' = 'global'): LoadedHooksJsonHook {
  const parsed = parseHooksJsonHook({ id: `h-${event.toLowerCase()}`, event, command: 'check', ...extra }, scope);
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  return { scope, filePath: `${ROOT}/hooks.json`, hook: parsed.hook, origin: { format: 'nexgile' } };
}

function result(exitCode: number, stderr = '', stdout = ''): HookCommandResult {
  return { exitCode, stdout, stderr, timedOut: false, aborted: false, durationMs: 1 };
}

function sessionWith(hooks: LoadedHooksJsonHook[], answer: (spec: HookCommandSpec) => HookCommandResult = () => result(0)) {
  const calls: HookCommandSpec[] = [];
  const session = new HookSession({
    sessionId: 'session-1',
    projectRoot: ROOT,
    mode: 'code',
    loadSnapshot: () => ({ hooks, issues: [], takenAt: Date.now() }),
    runCommand: async spec => {
      calls.push(spec);
      return answer(spec);
    },
    isProjectTrusted: () => true,
    isHookApproved: () => true,
    onRun: () => {},
  });
  return { session, calls };
}

describe('hooks.json events (MSH-12)', () => {
  it('lists the 39 events of the reference', () => {
    expect(HOOK_EVENT_NAMES.length).toBe(39);
    expect(new Set(HOOK_EVENT_NAMES).size).toBe(39);
    expect(Object.keys(DOCUMENTED).sort()).toEqual([...HOOK_EVENT_NAMES].sort());
  });

  for (const event of HOOK_EVENT_NAMES) {
    it(`fires ${event} with its documented payload`, async () => {
      const { session, calls } = sessionWith([loadedHook(event)]);
      const input = DOCUMENTED[event];
      const outcome = await session.emit(event, input);
      expect(outcome.runs.length).toBe(1);
      expect(calls.length).toBe(1);

      const payload = JSON.parse(calls[0]!.stdin!) as Record<string, unknown>;
      expect(payload.event).toBe(event);
      expect(payload.hook_event_name).toBe(event);
      for (const key of HOOK_EVENT_PAYLOAD_KEYS[event]) expect(payload[key]).toEqual(input.fields![key]);
      if (BARE_PAYLOAD_HOOK_EVENTS.has(event)) {
        expect(payload.version).toBeUndefined();
        expect(payload.session).toBeUndefined();
      } else {
        expect(payload.version).toBe(1);
        expect(payload.session).toEqual({ taskId: 'session-1', instanceId: expect.any(String), rootTaskId: 'session-1', isSubtask: false, mode: 'code' });
        expect(payload.workspace).toEqual({ root: ROOT, scopeTrust: 'trusted' });
      }

      // The environment names the run
      expect(calls[0]!.env.NEXGILE_HOOK_EVENT).toBe(event);
      expect(calls[0]!.env.NEXGILE_HOOK_ID).toBe(`h-${event.toLowerCase()}`);
      expect(calls[0]!.env.NEXGILE_HOOK_SCOPE).toBe('global');
      expect(calls[0]!.env.CLAUDE_PROJECT_DIR).toBe(ROOT);
    });

    it(`${event} ${canHookEventBlock(event) ? 'blocks' : 'does not block'} on exit 2`, async () => {
      const { session } = sessionWith([loadedHook(event)], () => result(2, 'not yet'));
      const outcome = await session.emit(event, DOCUMENTED[event]);
      expect(outcome.blocked).toBe(canHookEventBlock(event));
      if (canHookEventBlock(event)) {
        expect(outcome.reason).toBe('not yet');
        expect(outcome.blockedBy).toBe(`h-${event.toLowerCase()}`);
      }
    });
  }

  it('blocks exactly where the reference says an event can', () => {
    const blocking = HOOK_EVENT_NAMES.filter(canHookEventBlock).sort();
    expect(blocking).toEqual([
      'BeforeTaskComplete', 'ConfigChange', 'Elicitation', 'ElicitationResult', 'PermissionRequest', 'PostToolBatch', 'PreCompact',
      'PreToolUse', 'Stop', 'SubagentStop', 'TaskStart', 'TeamTaskCompleted', 'TeamTaskCreated', 'TeammateIdle', 'UserPromptExpansion', 'UserPromptSubmit',
    ]);
  });

  it('honours three completion blocks in a row, then bypasses the fourth with a warning', async () => {
    const { session } = sessionWith([loadedHook('BeforeTaskComplete')], () => result(2, 'types fail'));
    for (let i = 1; i <= HOOK_COMPLETION_BLOCK_BUDGET; i++) {
      const outcome = await session.emit('BeforeTaskComplete', DOCUMENTED.BeforeTaskComplete);
      expect(outcome.blocked).toBe(true);
      expect(session.getCompletionBlockCount()).toBe(i);
    }
    const fourth = await session.emit('BeforeTaskComplete', DOCUMENTED.BeforeTaskComplete);
    expect(fourth.blocked).toBe(false);
    expect(fourth.notices).toContain('Final-validation hooks blocked completion 4 times and were bypassed. Verify the result manually.');
    expect(session.getCompletionBlockCount()).toBe(0);
  });

  it('shares the completion budget between Stop and SubagentStop', async () => {
    const { session } = sessionWith([loadedHook('Stop'), loadedHook('SubagentStop')], () => result(2, 'again'));
    expect((await session.emit('Stop', DOCUMENTED.Stop)).blocked).toBe(true);
    expect((await session.emit('SubagentStop', DOCUMENTED.SubagentStop)).blocked).toBe(true);
    expect((await session.emit('Stop', DOCUMENTED.Stop)).blocked).toBe(true);
    expect((await session.emit('SubagentStop', DOCUMENTED.SubagentStop)).blocked).toBe(false);
  });

  it('counts Stop blocks in a row when BeforeTaskComplete has no hooks (it runs first in each attempt)', async () => {
    const { session } = sessionWith([loadedHook('Stop')], () => result(2, 'keep going'));
    const attempt = async () => {
      await session.emit('BeforeTaskComplete', { ...DOCUMENTED.BeforeTaskComplete, completionContinues: true });
      return session.emit('Stop', DOCUMENTED.Stop);
    };
    for (let i = 1; i <= HOOK_COMPLETION_BLOCK_BUDGET; i++) {
      expect((await attempt()).blocked).toBe(true);
      expect(session.getCompletionBlockCount()).toBe(i);
    }
    const fourth = await attempt();
    expect(fourth.blocked).toBe(false);
    expect(fourth.notices).toContain('Final-validation hooks blocked completion 4 times and were bypassed. Verify the result manually.');
    expect(session.getCompletionBlockCount()).toBe(0);
  });

  it('counts Stop blocks in a row when a BeforeTaskComplete hook passes', async () => {
    const { session } = sessionWith([loadedHook('BeforeTaskComplete'), loadedHook('Stop')], spec => (spec.env.NEXGILE_HOOK_EVENT === 'Stop' ? result(2, 'no') : result(0)));
    const blocked: boolean[] = [];
    for (let i = 0; i < 5; i++) {
      const before = await session.emit('BeforeTaskComplete', { ...DOCUMENTED.BeforeTaskComplete, completionContinues: true });
      expect(before.blocked).toBe(false);
      blocked.push((await session.emit('Stop', DOCUMENTED.Stop)).blocked);
    }
    expect(blocked).toEqual([true, true, true, false, true]);
  });

  it('lets an attempt through when BeforeTaskComplete and Stop both always block', async () => {
    const { session } = sessionWith([loadedHook('BeforeTaskComplete'), loadedHook('Stop')], () => result(2, 'never'));
    let rounds = 0;
    let warnings = 0;
    for (;;) {
      rounds++;
      const before = await session.emit('BeforeTaskComplete', { ...DOCUMENTED.BeforeTaskComplete, completionContinues: true });
      warnings += before.notices.filter(n => n.startsWith('Final-validation hooks')).length;
      if (before.blocked) continue;
      const stop = await session.emit('Stop', DOCUMENTED.Stop);
      warnings += stop.notices.filter(n => n.startsWith('Final-validation hooks')).length;
      if (!stop.blocked) break;
      expect(rounds).toBeLessThan(10);
    }
    // Three blocks honoured, the fourth attempt goes through (BeforeTaskComplete and Stop both bypassed), one warning
    expect(rounds).toBe(HOOK_COMPLETION_BLOCK_BUDGET + 1);
    expect(warnings).toBe(1);
    expect(session.getCompletionBlockCount()).toBe(0);
  });

  it('starts the count again after an attempt is let through, and with a new message', async () => {
    let block = true;
    const { session } = sessionWith([loadedHook('Stop')], () => (block ? result(2, 'no') : result(0)));
    expect((await session.emit('Stop', DOCUMENTED.Stop)).blocked).toBe(true);
    expect((await session.emit('Stop', DOCUMENTED.Stop)).blocked).toBe(true);
    block = false;
    expect((await session.emit('Stop', DOCUMENTED.Stop)).blocked).toBe(false);
    expect(session.getCompletionBlockCount()).toBe(0);
    block = true;
    expect((await session.emit('Stop', DOCUMENTED.Stop)).blocked).toBe(true);
    session.resetCompletionBudget();
    expect(session.getCompletionBlockCount()).toBe(0);
    for (let i = 0; i < HOOK_COMPLETION_BLOCK_BUDGET; i++) expect((await session.emit('Stop', DOCUMENTED.Stop)).blocked).toBe(true);
    expect((await session.emit('Stop', DOCUMENTED.Stop)).blocked).toBe(false);
  });

  it('matches subjects, modes and tools', async () => {
    const { session, calls } = sessionWith([
      loadedHook('UserPromptExpansion', { matcher: { subjects: ['deploy'] } }),
      loadedHook('PreToolUse', { id: 'bash-only', matcher: { tools: ['Bash'], modes: ['code'] } }),
      loadedHook('PreToolUse', { id: 'ask-mode', matcher: { modes: ['ask'] } }),
    ]);
    await session.emit('UserPromptExpansion', DOCUMENTED.UserPromptExpansion);
    expect(calls.length).toBe(0);
    await session.emit('UserPromptExpansion', { ...DOCUMENTED.UserPromptExpansion, subject: 'deploy' });
    expect(calls.length).toBe(1);
    await session.emit('PreToolUse', { tool: { name: 'Read' } });
    expect(calls.length).toBe(1);
    await session.emit('PreToolUse', DOCUMENTED.PreToolUse);
    expect(calls.map(c => c.env.NEXGILE_HOOK_ID)).toEqual(['h-userpromptexpansion', 'bash-only']);
  });

  it('runs hooks in order and stops at the first block', async () => {
    const { session, calls } = sessionWith(
      [loadedHook('PreToolUse', { id: 'first' }), loadedHook('PreToolUse', { id: 'second' })],
      spec => (spec.env.NEXGILE_HOOK_ID === 'first' ? result(2, 'no') : result(0)),
    );
    const outcome = await session.emit('PreToolUse', DOCUMENTED.PreToolUse);
    expect(outcome.blocked).toBe(true);
    expect(calls.length).toBe(1);
  });

  it('hands exit 2 stderr of a post-tool hook to the agent, not as a block', async () => {
    const { session } = sessionWith([loadedHook('PostToolUse')], () => result(2, 'lint: 3 errors'));
    const outcome = await session.emit('PostToolUse', DOCUMENTED.PostToolUse);
    expect(outcome.blocked).toBe(false);
    expect(outcome.agentContext.join('\n')).toContain('lint: 3 errors');
  });

  it('never runs project hooks of an untrusted folder, and stops them when trust is revoked', async () => {
    let trusted = true;
    const calls: string[] = [];
    const hook = loadedHook('PreToolUse', {}, 'project');
    const session = new HookSession({
      sessionId: 's',
      projectRoot: ROOT,
      loadSnapshot: () => ({ hooks: [hook], issues: [], takenAt: 0 }),
      runCommand: async spec => {
        calls.push(spec.command);
        return result(0);
      },
      isProjectTrusted: () => trusted,
      isHookApproved: () => true,
      onRun: () => {},
    });
    await session.emit('PreToolUse', DOCUMENTED.PreToolUse);
    expect(calls.length).toBe(1);
    trusted = false;
    await session.emit('PreToolUse', DOCUMENTED.PreToolUse);
    expect(calls.length).toBe(1);
  });

  it('runs a project hook only while it is approved (MSH-15), checked at each run', async () => {
    let approved = false;
    const calls: string[] = [];
    const project = loadedHook('PreToolUse', {}, 'project');
    const global = loadedHook('PreToolUse', { id: 'mine' }, 'global');
    const session = new HookSession({
      sessionId: 's',
      projectRoot: ROOT,
      loadSnapshot: () => ({ hooks: [project, global], issues: [], takenAt: 0 }),
      runCommand: async spec => {
        calls.push(spec.command);
        return result(0);
      },
      isProjectTrusted: () => true,
      isHookApproved: loaded => loaded.scope !== 'project' || approved,
      onRun: () => {},
    });
    await session.emit('PreToolUse', DOCUMENTED.PreToolUse);
    expect(calls.length).toBe(1); // the global hook only
    approved = true;
    await session.emit('PreToolUse', DOCUMENTED.PreToolUse);
    expect(calls.length).toBe(3);
    approved = false; // revoked in another window
    await session.emit('PreToolUse', DOCUMENTED.PreToolUse);
    expect(calls.length).toBe(4);
  });

  it('keeps the snapshot it took for the rest of the session', async () => {
    let loads = 0;
    const session = new HookSession({
      sessionId: 's',
      projectRoot: ROOT,
      loadSnapshot: () => {
        loads++;
        return { hooks: [loadedHook('Stop')], issues: [], takenAt: 0 };
      },
      runCommand: async () => result(0),
      isProjectTrusted: () => true,
      onRun: () => {},
    });
    await session.emit('Stop', DOCUMENTED.Stop);
    await session.emit('Stop', DOCUMENTED.Stop);
    expect(loads).toBe(1);
  });
});

describe('hooks.json event names', () => {
  it('reads OpenCode trigger names and Claude Code names as their events', () => {
    const cases: Array<[string, HookEventName]> = [
      ['sessionStart', 'TaskStart'], ['promptSubmit', 'UserPromptSubmit'], ['preToolUse', 'PreToolUse'], ['postToolUse', 'PostToolUse'],
      ['preCompact', 'PreCompact'], ['postCompact', 'PostCompact'], ['agentStop', 'Stop'], ['fileCreate', 'PostFileCreate'],
      ['fileSave', 'PostFileSave'], ['fileDelete', 'PostFileDelete'], ['SessionStart', 'TaskStart'], ['TaskCreated', 'TeamTaskCreated'],
      ['TaskCompleted', 'TeamTaskCompleted'],
    ];
    for (const [alias, event] of cases) {
      const parsed = parseHooksJsonHook({ id: 'x', event: alias, command: 'true' }, 'global');
      expect(parsed.ok).toBe(true);
      if (parsed.ok) expect(parsed.hook.event).toBe(event);
    }
  });

  it('keeps OpenCode-only events', () => {
    for (const event of ['preTaskExecution', 'postTaskExecution', 'manual']) {
      expect(parseHooksJsonHook({ id: 'x', event, command: 'true' }, 'global').ok).toBe(true);
    }
  });
});
