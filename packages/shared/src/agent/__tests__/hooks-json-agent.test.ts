/**
 * hooks.json in a running session (MSH-12): the Quick start example of the
 * reference, the events BaseAgent fires, the file events against FileChanged,
 * and the Claude SDK callbacks.
 */

import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentEvent } from '@nexgile/core/types';
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts';
import { approveListedProjectHooks } from '../../agent-hooks/sources.ts';
import { AgentHooksRuntime } from '../core/hooks-json-runtime.ts';
import { buildHooksJsonSdkHooks } from '../claude-agent/hooks-json-sdk.ts';
import { emptyHookOutcome } from '../../hooks/engine.ts';
import { TestAgent, createMockBackendConfig, createMockSession, createMockWorkspace } from './test-utils.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    removeTrustedFolder(dir);
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Write `.nexgile/hooks.json` and approve its hooks as the user would (MSH-15). */
function writeHooksJson(root: string, content: string): void {
  writeFileSync(join(root, '.nexgile', 'hooks.json'), content);
  approveListedProjectHooks(root);
}

/** A trusted project folder with this `.nexgile/hooks.json`. */
function project(hooks: unknown[]): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'hooks-json-agent-')));
  dirs.push(root);
  mkdirSync(join(root, '.nexgile'));
  writeHooksJson(root, JSON.stringify({ version: 1, hooks }, null, 2));
  addTrustedFolder(root);
  return root;
}

/** A hook that appends its payload to `<root>/log.jsonl`. */
function recorder(root: string, id: string, event: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    event,
    command: process.execPath,
    args: ['-e', 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>require("fs").appendFileSync(process.argv[1], d.trim()+"\\n"))', join(root, 'log.jsonl')],
    ...extra,
  };
}

function logged(root: string): Array<Record<string, any>> {
  const file = join(root, 'log.jsonl');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
}

function agentIn(root: string): TestAgent {
  return new TestAgent(createMockBackendConfig({
    workspace: createMockWorkspace({ rootPath: root }),
    session: createMockSession({ id: 'hooks-session', workspaceRootPath: root, workingDirectory: root }),
  }));
}

/** Replace the agent's turn with one that replies `reply(n)` on its n-th call. */
function scriptTurns(agent: TestAgent, reply: (call: number, message: string) => AgentEvent[] | void): void {
  let calls = 0;
  agent['chatImpl'] = async function* (message: string, attachments?: unknown[], options?: unknown) {
    agent.chatCalls.push({ message, attachments, options: options as never });
    const events = reply(++calls, message) ?? [{ type: 'text_complete', text: `reply ${calls}` } as AgentEvent];
    for (const event of events) yield event;
    yield { type: 'complete' } as AgentEvent;
  };
}

async function collect(iterator: AsyncGenerator<AgentEvent>): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  for await (const event of iterator) events.push(event);
  return events;
}

async function waitFor(check: () => boolean, ms = 5000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error('timed out');
    await new Promise(r => setTimeout(r, 25));
  }
}

describe('Quick start: typecheck before done', () => {
  // docs/HOOKS.md "Quick start", with a stand-in for `pnpm check-types` that fails until types-ok exists
  const quickStart = (root: string) => ({
    id: 'typecheck-before-done',
    event: 'BeforeTaskComplete',
    description: "Typecheck before the agent may say it's finished",
    command: 'sh',
    args: ['-c', `{ test -f "${join(root, 'types-ok')}" || echo "src/a.ts(3,7): error TS2322: Type 'string' is not assignable to type 'number'."; test -f "${join(root, 'types-ok')}"; } 1>&2 || exit 2`],
    timeoutMs: 120000,
  });

  it('blocks completion while types fail, and passes once they are fixed', async () => {
    const root = project([]);
    writeHooksJson(root, JSON.stringify({ version: 1, hooks: [quickStart(root)] }));
    const agent = agentIn(root);
    scriptTurns(agent, (call) => {
      // The agent fixes the types on the turn the hook sent it back to
      if (call === 2) writeFileSync(join(root, 'types-ok'), '');
      return [{ type: 'text_complete', text: call === 1 ? 'Done!' : 'Fixed the types. Done.' } as AgentEvent];
    });

    const events = await collect(agent.chat('implement the feature'));
    expect(agent.chatCalls.length).toBe(2);
    expect(agent.chatCalls[1]!.message).toContain('<hook_follow_up event="BeforeTaskComplete">');
    expect(agent.chatCalls[1]!.message).toContain('error TS2322');
    expect(events.some(e => e.type === 'info' && e.message.includes('typecheck-before-done'))).toBe(true);
    expect(events.at(-1)!.type).toBe('complete');
    agent.destroy();
  });

  it('gives up after three blocks in a row and warns', async () => {
    const root = project([]);
    writeHooksJson(root, JSON.stringify({ version: 1, hooks: [quickStart(root)] }));
    const agent = agentIn(root);
    scriptTurns(agent, () => undefined);
    const events = await collect(agent.chat('implement the feature'));
    expect(agent.chatCalls.length).toBe(4);
    expect(events.some(e => e.type === 'info' && e.message.includes('Final-validation hooks blocked completion 4 times and were bypassed'))).toBe(true);
    expect(events.at(-1)!.type).toBe('complete');
    agent.destroy();
  });

  it('runs nothing from a folder the user has not trusted', async () => {
    const root = project([]);
    writeHooksJson(root, JSON.stringify({ version: 1, hooks: [quickStart(root)] }));
    removeTrustedFolder(root);
    const agent = agentIn(root);
    scriptTurns(agent, () => undefined);
    await collect(agent.chat('implement the feature'));
    expect(agent.chatCalls.length).toBe(1);
    agent.destroy();
  });
});

describe('events BaseAgent fires', () => {
  it('fires TaskStart, UserPromptSubmit, Stop, BeforeTaskComplete, TaskComplete and MessageDisplay with their payloads', async () => {
    const root = project([]);
    const hooks = ['TaskStart', 'UserPromptSubmit', 'MessageDisplay', 'BeforeTaskComplete', 'Stop', 'TaskComplete'].map(e => recorder(root, e.toLowerCase(), e));
    writeHooksJson(root, JSON.stringify({ version: 1, hooks }));
    const agent = agentIn(root);
    scriptTurns(agent, () => [{ type: 'text_complete', text: 'All done', turnId: 't1', sdkMessageId: 'm1' } as AgentEvent]);
    await collect(agent.chat('fix the bug'));
    await waitFor(() => logged(root).some(p => p.event === 'MessageDisplay'));

    const byEvent = Object.fromEntries(logged(root).map(p => [p.event, p]));
    expect(byEvent.TaskStart.start).toEqual({ reason: 'new' });
    expect(byEvent.TaskStart.session.taskId).toBe('hooks-session');
    expect(byEvent.TaskStart.session.mode).toBe('code');
    expect(byEvent.UserPromptSubmit.prompt).toEqual({ text: 'fix the bug', images: 0 });
    expect(byEvent.MessageDisplay.display).toEqual({ turnId: 't1', messageId: 'm1', index: 0, final: true, delta: ['All done'] });
    expect(byEvent.BeforeTaskComplete.completion).toEqual({ result: 'All done', stopHookActive: false });
    expect(byEvent.Stop.stop).toEqual({ reason: 'completion', lastAssistantMessage: 'All done', stopHookActive: false });
    expect(byEvent.TaskComplete.completion).toEqual({ result: 'All done' });
    expect(byEvent.TaskStart.workspace).toEqual({ root, scopeTrust: 'trusted' });

    // TaskStart runs once per session
    await collect(agent.chat('and the next one'));
    expect(logged(root).filter(p => p.event === 'TaskStart').length).toBe(1);
    agent.destroy();
  });

  it('lets TaskStart and UserPromptSubmit refuse a message before it is sent', async () => {
    const root = project([{ id: 'no-secrets', event: 'UserPromptSubmit', command: 'sh', args: ['-c', 'grep -q password && { echo "contains a password" 1>&2; exit 2; }; exit 0'] }]);
    const agent = agentIn(root);
    scriptTurns(agent, () => undefined);
    const refused = await collect(agent.chat('my password is hunter2'));
    expect(agent.chatCalls.length).toBe(0);
    expect(refused.some(e => (e.type === 'error' || e.type === 'typed_error') && JSON.stringify(e).includes('contains a password'))).toBe(true);
    await collect(agent.chat('hello'));
    expect(agent.chatCalls.length).toBe(1);
    agent.destroy();

    const root2 = project([{ id: 'gate', event: 'TaskStart', command: 'sh', args: ['-c', 'echo "not on Fridays" 1>&2; exit 2'] }]);
    const agent2 = agentIn(root2);
    scriptTurns(agent2, () => undefined);
    const stopped = await collect(agent2.chat('hello'));
    expect(agent2.chatCalls.length).toBe(0);
    expect(JSON.stringify(stopped)).toContain('not on Fridays');
    agent2.destroy();
  });

  it('lets Stop keep the agent working', async () => {
    const root = project([{ id: 'one-more', event: 'Stop', command: 'sh', args: ['-c', `test -f "${'$'}0" && exit 0; touch "${'$'}0"; echo "run the tests too" 1>&2; exit 2`, join(tmpdir(), `stop-once-${Date.now()}`)] }]);
    const agent = agentIn(root);
    scriptTurns(agent, () => undefined);
    await collect(agent.chat('do it'));
    expect(agent.chatCalls.length).toBe(2);
    expect(agent.chatCalls[1]!.message).toContain('<hook_follow_up event="Stop">');
    expect(agent.chatCalls[1]!.message).toContain('run the tests too');
    agent.destroy();
  });

  it('fires StopFailure with the classified error', async () => {
    const root = project([]);
    writeHooksJson(root, JSON.stringify({ version: 1, hooks: [recorder(root, 'sf', 'StopFailure')] }));
    const agent = agentIn(root);
    scriptTurns(agent, () => [{ type: 'error', message: 'Request failed: HTTP 429 Too Many Requests' } as AgentEvent]);
    await collect(agent.chat('go'));
    await waitFor(() => logged(root).length > 0);
    expect(logged(root)[0]!.stopFailure).toEqual({ error: 'rate_limit', details: 'HTTP 429', message: 'Request failed: HTTP 429 Too Many Requests' });
    agent.destroy();
  });

  it('fires CwdChanged, DirectoryAdded and SessionEnd', async () => {
    const root = project([]);
    writeHooksJson(root, JSON.stringify({ version: 1, hooks: [recorder(root, 'cwd', 'CwdChanged'), recorder(root, 'dir', 'DirectoryAdded'), recorder(root, 'end', 'SessionEnd')] }));
    const agent = agentIn(root);
    agent['hooksJson'].getSession();
    const sub = join(root, 'sub');
    mkdirSync(sub);
    agent.updateWorkingDirectory(sub);
    agent.updateAdditionalDirectories?.([join(root, 'other')]);
    agent.destroy();
    await waitFor(() => logged(root).length >= 3);
    const byEvent = Object.fromEntries(logged(root).map(p => [p.event, p]));
    expect(byEvent.CwdChanged.cwdChange).toEqual({ oldCwd: root, newCwd: sub });
    expect(byEvent.DirectoryAdded.directoryAdded).toEqual({ directory: join(root, 'other'), source: 'workspace_folder' });
    expect(byEvent.SessionEnd.sessionEnd).toEqual({ reason: 'other' });
  });

  it('runs PreToolUse before the permission pipeline and refuses the call', async () => {
    const root = project([{ id: 'protect-gen', event: 'PreToolUse', matcher: { tools: ['Write'], paths: ['src/gen/**'] }, command: 'sh', args: ['-c', 'echo "generated code is read-only" 1>&2; exit 2'] }]);
    const agent = agentIn(root);
    const refused = await agent.runHooksJsonPreToolUse('Write', { file_path: join(root, 'src/gen/a.ts'), content: 'x' }, 'toolu_1');
    expect(refused.blockReason).toBe('generated code is read-only');
    const allowed = await agent.runHooksJsonPreToolUse('Write', { file_path: join(root, 'src/a.ts'), content: 'x' }, 'toolu_2');
    expect(allowed.blockReason).toBeNull();
    agent.destroy();
  });

  it('fires PermissionRequest beside the card and denies it on a block', async () => {
    const root = project([{ id: 'no-rm', event: 'PermissionRequest', command: 'sh', args: ['-c', 'grep -q "rm -rf" && { echo "never" 1>&2; exit 2; }; exit 0'] }]);
    const agent = agentIn(root);
    (agent as any).pendingPermissions = new Map([['req-1', {}]]);
    agent['isPermissionRequestPending'] = (id: string) => id === 'req-1' && !agent.respondToPermissionCalls.some(c => c.requestId === id);
    agent.notePermissionRequest({ requestId: 'req-1', toolName: 'Bash', command: 'rm -rf build', type: 'bash' });
    await waitFor(() => agent.respondToPermissionCalls.length > 0);
    expect(agent.respondToPermissionCalls[0]).toMatchObject({ requestId: 'req-1', allowed: false });
    agent.destroy();
  });

  it('asks ConfigChange hooks before a configuration file applies', async () => {
    const root = project([{ id: 'freeze', event: 'ConfigChange', matcher: { subjects: ['project_settings'] }, command: 'sh', args: ['-c', 'exit 2'] }]);
    const agent = agentIn(root);
    expect(await agent.confirmConfigChange('project_settings', join(root, 'permissions.json'))).toBe(false);
    expect(await agent.confirmConfigChange('skills', join(root, 'skills/a/SKILL.md'))).toBe(true);
    agent.destroy();
  });
});

describe('file events against FileChanged', () => {
  it('a user editing a file fires FileChanged but not PostFileSave; the agent editing it fires PostFileSave', async () => {
    const root = project([]);
    const file = join(root, 'a.ts');
    writeFileSync(file, 'one\n');
    writeHooksJson(root, JSON.stringify({ version: 1, hooks: [
      recorder(root, 'watch-a', 'FileChanged', { matcher: { subjects: ['a.ts'] } }),
      recorder(root, 'saved', 'PostFileSave'),
    ] }));
    const runtime = new AgentHooksRuntime({
      getProjectRoot: () => root,
      getSessionId: () => 's',
      getMode: () => 'default',
      getCwd: () => root,
      sessionOptions: { fileWatchIntervalMs: 30 },
    });
    runtime.getSession();
    expect(runtime.getSession().watchedFiles()).toEqual([file]);

    // The user saves the file in their editor: no agent tool ran
    await new Promise(r => setTimeout(r, 60));
    writeFileSync(file, 'two\n');
    await waitFor(() => logged(root).some(p => p.event === 'FileChanged'));
    await new Promise(r => setTimeout(r, 100));
    expect(logged(root).map(p => p.event)).toEqual(['FileChanged']);
    expect(logged(root)[0]!.file).toEqual({ path: 'a.ts', absolutePath: file, change: 'change' });

    // The agent's Edit tool changes it
    await runtime.preToolUse('Edit', { file_path: file, old_string: 'two', new_string: 'three' }, 'toolu_9');
    writeFileSync(file, 'three\n');
    await runtime.postToolUse('Edit', { file_path: file, old_string: 'two', new_string: 'three' }, 'ok', false, 'toolu_9');
    const saved = logged(root).find(p => p.event === 'PostFileSave');
    expect(saved?.file).toEqual({ path: 'a.ts', absolutePath: file, change: 'save' });
    expect(saved?.tool).toEqual({ name: 'Edit', toolUseId: 'toolu_9' });
    runtime.dispose();
  });

  it('fires PostFileCreate and PostFileDelete for the agent tool, and nothing when the file is untouched', async () => {
    const root = project([]);
    writeHooksJson(root, JSON.stringify({ version: 1, hooks: [
      recorder(root, 'c', 'PostFileCreate'), recorder(root, 's', 'PostFileSave'), recorder(root, 'd', 'PostFileDelete'),
    ] }));
    const runtime = new AgentHooksRuntime({ getProjectRoot: () => root, getSessionId: () => 's', getMode: () => 'default', getCwd: () => root });
    const file = join(root, 'new.ts');
    await runtime.preToolUse('Write', { file_path: 'new.ts', content: 'x' }, 't1');
    writeFileSync(file, 'x');
    await runtime.postToolUse('Write', { file_path: 'new.ts', content: 'x' }, 'ok', false, 't1');
    await runtime.preToolUse('Edit', { file_path: file }, 't2');
    await runtime.postToolUse('Edit', { file_path: file }, 'no change', true, 't2');
    await runtime.preToolUse('Write', { file_path: file }, 't3');
    rmSync(file);
    await runtime.postToolUse('Write', { file_path: file }, 'ok', false, 't3');
    expect(logged(root).map(p => [p.event, p.file.change])).toEqual([['PostFileCreate', 'create'], ['PostFileDelete', 'delete']]);
    runtime.dispose();
  });
});

describe('Claude SDK callbacks', () => {
  it('registers only events that have hooks, and answers the SDK with what they decided', async () => {
    const seen: Array<{ event: string; input: any }> = [];
    const host = {
      sessionId: 'parent',
      hasHookEvent: (event: string) => ['SubagentStart', 'SubagentStop', 'PostToolBatch', 'Elicitation', 'PreCompact', 'WorktreeCreate', 'TaskCreated', 'TeamTaskCreated'].includes(event),
      emitHookEvent: async (event: any, input: any) => {
        seen.push({ event, input });
        const base = { ...emptyHookOutcome(event), extras: [] };
        if (event === 'SubagentStart') return { ...base, agentContext: ['remember the style guide'] };
        if (event === 'SubagentStop' || event === 'PostToolBatch' || event === 'Elicitation' || event === 'PreCompact' || event === 'TeamTaskCreated') return { ...base, blocked: true, reason: 'not yet', blockedBy: 'h' };
        if (event === 'WorktreeCreate') return { ...base, runs: [{ hookId: 'w', scope: 'global', event, type: 'command', status: 'ok', exitCode: 0, durationMs: 1, stdout: 'creating\n/tmp/wt-feature\n', stderr: '' }] };
        return base;
      },
    };
    const hooks = buildHooksJsonSdkHooks(host as never);
    expect(Object.keys(hooks).sort()).toEqual(['Elicitation', 'PostToolBatch', 'PreCompact', 'SubagentStart', 'SubagentStop', 'TaskCreated', 'WorktreeCreate']);
    const call = (name: string, input: Record<string, unknown>) => (hooks[name]![0]!.hooks[0] as any)(input, undefined, {});

    expect(await call('SubagentStart', { agent_id: 'a1', agent_type: 'Explore' })).toEqual({ continue: true, hookSpecificOutput: { hookEventName: 'SubagentStart', additionalContext: 'remember the style guide' } });
    expect(seen[0]!.input.fields.subagent).toEqual({ agentId: 'a1', agentType: 'Explore', parentTaskId: 'parent' });
    expect(await call('SubagentStop', { agent_id: 'a1', agent_type: 'Explore', last_assistant_message: 'x', stop_hook_active: false })).toMatchObject({ decision: 'block', reason: 'not yet' });
    expect((await call('PostToolBatch', { tool_calls: [{ tool_name: 'Read', tool_use_id: 't', tool_input: {}, tool_response: 'r' }] })).continue).toBe(false);
    expect(await call('Elicitation', { mcp_server_name: 'github', message: 'Pick' })).toMatchObject({ hookSpecificOutput: { action: 'decline' } });
    expect(await call('PreCompact', { trigger: 'manual' })).toEqual({ continue: true });
    expect(await call('PreCompact', { trigger: 'auto' })).toMatchObject({ decision: 'block' });
    expect(await call('WorktreeCreate', { name: 'feature', cwd: '/repo' })).toEqual({ continue: true, hookSpecificOutput: { hookEventName: 'WorktreeCreate', worktreePath: '/tmp/wt-feature' } });
    expect(await call('TaskCreated', { task_id: '1', task_subject: 'Write tests', team_name: 'team' })).toMatchObject({ decision: 'block' });
    expect(seen.find(s => s.event === 'TeamTaskCreated')!.input.fields.teamTask).toEqual({ teamId: 'team', id: '1', title: 'Write tests', status: 'pending', createdBy: 'lead' });
  });

  it('never fails the SDK when a hook throws', async () => {
    const hooks = buildHooksJsonSdkHooks({ sessionId: 's', hasHookEvent: () => true, emitHookEvent: async () => { throw new Error('boom'); } } as never);
    expect(await (hooks.SubagentStop![0]!.hooks[0] as any)({}, undefined, {})).toEqual({ continue: true });
  });
});
