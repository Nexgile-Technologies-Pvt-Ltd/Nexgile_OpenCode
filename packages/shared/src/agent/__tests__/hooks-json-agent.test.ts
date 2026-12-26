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
import { createHookClaim } from '../../hooks/session.ts';
import { TestAgent, createMockBackendConfig, createMockSession, createMockWorkspace } from './test-utils.ts';

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    removeTrustedFolder(dir);
    // On Windows a hook process still finishing in the folder holds it for a moment (EBUSY): the
    // file watcher can start a FileChanged hook for the agent's own write just before dispose()
    for (let attempt = 0; ; attempt++) {
      try {
        rmSync(dir, { recursive: true, force: true });
        break;
      } catch (error) {
        if (attempt >= 30) throw error;
        await Bun.sleep(100);
      }
    }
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

  it('gives up on a Stop hook that always blocks after three blocks in a row (no BeforeTaskComplete hook)', async () => {
    const root = project([]);
    writeHooksJson(root, JSON.stringify({ version: 1, hooks: [{ id: 'always-stop', event: 'Stop', command: 'sh', args: ['-c', 'echo keep going 1>&2; exit 2'] }] }));
    const agent = agentIn(root);
    scriptTurns(agent, () => undefined);
    const events = await collect(agent.chat('implement the feature'));
    expect(agent.chatCalls.length).toBe(4);
    expect(agent.chatCalls[1]!.message).toContain('<hook_follow_up event="Stop">');
    expect(events.filter(e => e.type === 'info' && e.message.includes('Final-validation hooks blocked completion 4 times and were bypassed')).length).toBe(1);
    expect(events.at(-1)!.type).toBe('complete');
    agent.destroy();
  });

  it('gives up when BeforeTaskComplete and Stop hooks both always block', async () => {
    const root = project([]);
    writeHooksJson(root, JSON.stringify({ version: 1, hooks: [
      { id: 'always-btc', event: 'BeforeTaskComplete', command: 'sh', args: ['-c', 'echo not yet 1>&2; exit 2'] },
      { id: 'always-stop', event: 'Stop', command: 'sh', args: ['-c', 'echo keep going 1>&2; exit 2'] },
    ] }));
    const agent = agentIn(root);
    scriptTurns(agent, () => undefined);
    const events = await collect(agent.chat('implement the feature'));
    expect(agent.chatCalls.length).toBe(4);
    expect(events.at(-1)!.type).toBe('complete');
    // The next message starts a new run of blocks
    agent.chatCalls.length = 0;
    await collect(agent.chat('one more thing'));
    expect(agent.chatCalls.length).toBe(4);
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

  it('a PreCompact hook cancelling /compact and a broken hook\'s warning are warning notices, not errors (hooks findings 13, 15)', async () => {
    const root = project([]);
    writeHooksJson(root, JSON.stringify({ version: 1, hooks: [
      { id: 'keep-history', event: 'PreCompact', command: 'sh', args: ['-c', 'echo "not during the release" 1>&2; exit 2'] },
      { id: 'crashy', event: 'UserPromptSubmit', command: 'sh', args: ['-c', 'echo boom 1>&2; exit 1'] },
    ] }, null, 2));
    const agent = agentIn(root);
    scriptTurns(agent, () => undefined);
    const compact = await collect(agent.chat('/compact'));
    expect(agent.chatCalls.length).toBe(0);
    const cancelled = compact.find(e => e.type === 'info' && JSON.stringify(e).includes('not during the release'));
    expect(cancelled).toMatchObject({ type: 'info', hookLevel: 'warning' });
    expect((cancelled as { message: string }).message).toBe('A PreCompact hook ("keep-history") cancelled the condense: not during the release');
    expect(compact.some(e => e.type === 'error' || e.type === 'typed_error')).toBe(false);
    // A hook that fails without blocking: its warning reaches the chat as a saved warning
    const turn = await collect(agent.chat('hello'));
    expect(agent.chatCalls.length).toBe(1);
    const warning = turn.find(e => e.type === 'info' && JSON.stringify(e).includes('crashy'));
    expect(warning).toMatchObject({ type: 'info', hookLevel: 'warning' });
    agent.destroy();
  });

  it('PostCompact hooks read the summary the condense produced (hooks finding 14)', async () => {
    const root = project([]);
    writeHooksJson(root, JSON.stringify({ version: 1, hooks: [recorder(root, 'save-summary', 'PostCompact')] }, null, 2));
    const agent = agentIn(root);
    // Pi: the summary rides on the "Compacted" line
    scriptTurns(agent, () => [{ type: 'info', message: 'Compacted context to fit within limits', compactionTrigger: 'auto', compactSummary: 'We fixed the login bug.' } as AgentEvent, { type: 'text_complete', text: 'done' } as AgentEvent]);
    await collect(agent.chat('go on'));
    expect(logged(root).map(p => p.compact)).toEqual([expect.objectContaining({ trigger: 'auto', summary: 'We fixed the login bug.' })]);

    // Claude: the SDK's PostCompact callback hands it over apart, before or after the line
    agent['reportsCompactSummaryApart'] = () => true;
    scriptTurns(agent, () => {
      agent.noteCompactSummary('Summary handed over first');
      return [{ type: 'info', message: 'Compacted Conversation', compactionTrigger: 'auto' } as AgentEvent, { type: 'text_complete', text: 'done' } as AgentEvent];
    });
    await collect(agent.chat('more'));
    setTimeout(() => agent.noteCompactSummary('Summary handed over after the line'), 200);
    scriptTurns(agent, () => [{ type: 'info', message: 'Compacted Conversation', compactionTrigger: 'manual' } as AgentEvent, { type: 'text_complete', text: 'done' } as AgentEvent]);
    await collect(agent.chat('/compact'));
    expect(logged(root).map(p => p.compact.summary)).toEqual(['We fixed the login bug.', 'Summary handed over first', 'Summary handed over after the line']);
    agent.destroy();
  });

  it('lets TaskStart and UserPromptSubmit refuse a message before it is sent', async () => {
    const root = project([{ id: 'no-secrets', event: 'UserPromptSubmit', command: 'sh', args: ['-c', 'grep -q password && { echo "contains a password" 1>&2; exit 2; }; exit 0'] }]);
    const agent = agentIn(root);
    scriptTurns(agent, () => undefined);
    const refused = await collect(agent.chat('my password is hunter2'));
    expect(agent.chatCalls.length).toBe(0);
    // A deliberate refusal is a warning notice saved with the chat, not an error (hooks finding 13)
    expect(refused.some(e => e.type === 'info' && (e as { hookLevel?: string }).hookLevel === 'warning' && JSON.stringify(e).includes('contains a password'))).toBe(true);
    expect(refused.some(e => e.type === 'error' || e.type === 'typed_error')).toBe(false);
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

  it('tells the host a message passed the prompt hooks, never one they refused, and says whether such hooks apply (#561)', async () => {
    const root = project([{ id: 'no-secrets', event: 'UserPromptSubmit', command: 'sh', args: ['-c', 'grep -q password && { echo "contains a password" 1>&2; exit 2; }; exit 0'] }]);
    const agent = agentIn(root);
    expect(agent.hasPromptHooks()).toBe(true);
    scriptTurns(agent, () => undefined);
    let accepted = 0;
    const onPromptAccepted = () => { accepted++; };
    await collect(agent.chat('my password is hunter2', undefined, { onPromptAccepted }));
    expect(accepted).toBe(0);
    expect(agent.chatCalls.length).toBe(0);
    await collect(agent.chat('hello', undefined, { onPromptAccepted, turnContext: 'TURN_NOTE' }));
    expect(accepted).toBe(1);
    // The callback is the host's, not the backend's: the turn gets the other options only
    expect(agent.chatCalls[0]!.options).toEqual({ turnContext: 'TURN_NOTE' });
    agent.destroy();

    const plain = agentIn(project([recorder(root, 'after', 'Stop')]));
    expect(plain.hasPromptHooks()).toBe(false);
    plain.destroy();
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

  it('runs the hooks of a folder the person picks while the chat is open, after CwdChanged of the one it leaves', async () => {
    const first = project([]);
    writeHooksJson(first, JSON.stringify({ version: 1, hooks: [recorder(first, 'cwd', 'CwdChanged')] }));
    const second = project([{ id: 'protect', event: 'PreToolUse', matcher: { tools: ['Write'] }, command: 'sh', args: ['-c', 'echo "read-only here" 1>&2; exit 2'] }]);
    const agent = agentIn(first);
    const write = { file_path: join(second, 'a.ts'), content: 'x' };
    expect((await agent.runHooksJsonPreToolUse('Write', write, 'toolu_1')).blockReason).toBeNull();
    agent.updateWorkingDirectory(second);
    expect((await agent.runHooksJsonPreToolUse('Write', write, 'toolu_2')).blockReason).toContain('read-only here');
    await waitFor(() => logged(first).length > 0);
    expect(logged(first).map(p => [p.event, p.cwdChange])).toEqual([['CwdChanged', { oldCwd: first, newCwd: second }]]);
    agent.updateWorkingDirectory(first);
    expect((await agent.runHooksJsonPreToolUse('Write', write, 'toolu_3')).blockReason).toBeNull();
    agent.destroy();
  });

  it('runs PreToolUse before the permission pipeline and refuses the call', async () => {
    const root = project([{ id: 'protect-gen', event: 'PreToolUse', matcher: { tools: ['Write'], paths: ['src/gen/**'] }, command: 'sh', args: ['-c', 'echo "generated code is read-only" 1>&2; exit 2'] }]);
    const agent = agentIn(root);
    const refused = await agent.runHooksJsonPreToolUse('Write', { file_path: join(root, 'src/gen/a.ts'), content: 'x' }, 'toolu_1');
    // the hook's words alone would read as the output of a command that never ran
    const [said, meaning] = refused.blockReason!.split('\n');
    expect(said).toBe('A PreToolUse hook of the user ("protect-gen") blocked this call, so it did not run: generated code is read-only');
    // nor may the agent write the same file with a script in the shell, which this hook does not look at
    expect(meaning).toStartWith('It is a rule of the user. Unless these words name the way to take instead, do not try to reach the same result another way');
    expect(meaning).toEndWith('tell the user what was blocked and why.');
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
    // The agent reads the hook's own reason, not "denied by user" (hooks finding 7); read once
    expect(agent.takeHookPermissionDenial('req-1')).toBe('Permission denied by the PermissionRequest hook "no-rm": never');
    expect(agent.takeHookPermissionDenial('req-1')).toBeUndefined();
    agent.destroy();
  });

  it('a person\'s Deny leaves no hook reason, and a hook that allows records none either', async () => {
    const root = project([{ id: 'fine', event: 'PermissionRequest', command: 'sh', args: ['-c', 'exit 0'] }]);
    const agent = agentIn(root);
    (agent as any).pendingPermissions = new Map([['req-2', {}]]);
    agent['isPermissionRequestPending'] = (id: string) => id === 'req-2';
    agent.notePermissionRequest({ requestId: 'req-2', toolName: 'Bash', command: 'ls', type: 'bash' });
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(agent.respondToPermissionCalls).toEqual([]);
    expect(agent.takeHookPermissionDenial('req-2')).toBeUndefined();
    agent.destroy();
  });

  it('a hook\'s refusal of a script call reaches the script as its reason', async () => {
    const root = project([{ id: 'no-curl', event: 'PermissionRequest', command: 'sh', args: ['-c', 'echo "network calls need a ticket" 1>&2; exit 2'] }]);
    const agent = agentIn(root);
    const pending = new Map<string, { resolve: (allowed: boolean) => void }>();
    (agent as any).pendingPermissions = pending;
    agent['isPermissionRequestPending'] = (id: string) => pending.has(id);
    (agent as any).respondToPermission = (id: string, allowed: boolean) => { pending.get(id)?.resolve(allowed); };
    agent.onPermissionRequest = (request: { requestId: string; toolName: string; command?: string; type?: string }) => agent.notePermissionRequest(request);
    const answer = await (agent as any).askScriptCallPermission({ toolName: 'Bash', command: 'curl x', description: 'run curl', type: 'bash' }, undefined, new AbortController().signal);
    expect(answer).toBe('Permission denied by the PermissionRequest hook "no-curl": network calls need a ticket');
    agent.destroy();
  });

  it('one change runs each ConfigChange hook once, however many chats are open (hooks finding 9)', async () => {
    const root = project([]);
    writeHooksJson(root, JSON.stringify({ version: 1, hooks: [recorder(root, 'sync', 'ConfigChange')] }, null, 2));
    const agents = [agentIn(root), agentIn(root), agentIn(root), agentIn(root), agentIn(root)];
    const claimHook = createHookClaim();
    const answers = await Promise.all(agents.map(agent => agent.confirmConfigChange('skills', join(root, 'skills/a/SKILL.md'), { claimHook })));
    expect(answers).toEqual([true, true, true, true, true]);
    expect(logged(root)).toHaveLength(1);
    // The next change is told again, once
    const next = createHookClaim();
    await Promise.all(agents.map(agent => agent.confirmConfigChange('skills', join(root, 'skills/a/SKILL.md'), { claimHook: next })));
    expect(logged(root)).toHaveLength(2);
    for (const agent of agents) agent.destroy();
  });

  it('a refusal from the one session that ran the hook still holds the change for all', async () => {
    const root = project([]);
    // The sh script names the file with `/`: unquoted, sh reads a Windows `\` as an escape
    const runs = join(root, 'runs.txt').replaceAll('\\', '/');
    writeHooksJson(root, JSON.stringify({ version: 1, hooks: [{ id: 'freeze', event: 'ConfigChange', command: 'sh', args: ['-c', `echo frozen >> ${runs}; exit 2`] }] }, null, 2));
    const agents = [agentIn(root), agentIn(root), agentIn(root)];
    const claimHook = createHookClaim();
    const answers = await Promise.all(agents.map(agent => agent.confirmConfigChange('project_settings', join(root, 'permissions.json'), { claimHook })));
    expect(answers.filter(answer => answer === false)).toHaveLength(1);
    expect(answers.every(Boolean)).toBe(false);
    expect(readFileSync(join(root, 'runs.txt'), 'utf8').trim().split('\n')).toEqual(['frozen']);
    for (const agent of agents) agent.destroy();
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

  it('hands the SDK\'s PostCompact summary to the agent, only when PostCompact hooks exist (hooks finding 14)', async () => {
    const summaries: string[] = [];
    const emitted: string[] = [];
    const host = {
      sessionId: 's',
      hasHookEvent: (event: string) => event === 'PostCompact',
      emitHookEvent: async (event: string) => { emitted.push(event); return { ...emptyHookOutcome(event as never), extras: [] }; },
      noteCompactSummary: (summary: string) => summaries.push(summary),
    };
    const hooks = buildHooksJsonSdkHooks(host as never);
    expect(Object.keys(hooks)).toEqual(['PostCompact']);
    expect(await (hooks.PostCompact![0]!.hooks[0] as any)({ hook_event_name: 'PostCompact', trigger: 'auto', compact_summary: 'The summary' }, undefined, {})).toEqual({ continue: true });
    expect(summaries).toEqual(['The summary']);
    // BaseAgent runs the hooks themselves when the "Compacted" line arrives: never twice
    expect(emitted).toEqual([]);
    expect(Object.keys(buildHooksJsonSdkHooks({ ...host, hasHookEvent: () => false } as never))).toEqual([]);
  });

  it('never fails the SDK when a hook throws', async () => {
    const hooks = buildHooksJsonSdkHooks({ sessionId: 's', hasHookEvent: () => true, emitHookEvent: async () => { throw new Error('boom'); } } as never);
    expect(await (hooks.SubagentStop![0]!.hooks[0] as any)({}, undefined, {})).toEqual({ continue: true });
  });
});
