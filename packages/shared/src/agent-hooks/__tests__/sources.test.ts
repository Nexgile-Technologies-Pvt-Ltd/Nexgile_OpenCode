import { afterEach, describe, expect, it, beforeAll, afterAll } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createAgentHookShellRunner, hooksFromCustomAgent, loadAgentEventHookFiles, recordAgentHookRuns } from '../sources.ts';
import { runAgentHooks } from '../runtime.ts';
import { getHooksHistoryPath } from '../../hooks/storage.ts';
import { approveAllProjectHooks } from '../../hooks/storage.ts';
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts';

// Project folders under the temp folder are trusted here: project hooks and steering load only
// from trusted folders (issue #15, KR-130). The untrusted case has its own tests.
beforeAll(() => { addTrustedFolder(tmpdir()); });
afterAll(() => { removeTrustedFolder(tmpdir()); });

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function project(hooks: object[]): string {
  const root = mkdtempSync(join(tmpdir(), 'nexgile-agent-hooks-'));
  dirs.push(root);
  mkdirSync(join(root, '.nexgile'), { recursive: true });
  writeFileSync(join(root, '.nexgile', 'hooks.json'), JSON.stringify({ version: 1, hooks }));
  approveAllProjectHooks(root); // MSH-15: project hooks run once approved
  return root;
}

const confirmStop = { id: 'ask', event: 'Stop', name: 'Ask', confirm: { message: 'Deploy?', options: [{ label: 'Staging', value: 'staging' }] }, command: 'sh', args: ['-c', 'echo "$NEXGILE_HOOK_TRIGGER $NEXGILE_CONFIRM_VALUE"; exit 3'] };

describe('agent-event hook sources (E7-2)', () => {
  it('loads only the hooks.json hooks the hooks.json engine leaves to it (MSH-20): no hook runs twice', () => {
    const root = project([
      { id: 'guard', event: 'PreToolUse', name: 'Guard', matcher: { tools: ['Bash'] }, command: 'true' },
      { id: 'note', event: 'PreToolUse', name: 'Note', matcher: { tools: ['Bash', 'mcp:github/*'] }, type: 'agent', prompt: 'Mind the branch.' },
      { id: 'review', event: 'PostFileSave', name: 'Review', type: 'agent', prompt: 'Review it.', newChat: true },
      confirmStop,
      { id: 'broken', event: 'Nope', command: 'x' },
    ]);
    const hooks = loadAgentEventHookFiles(root);
    expect(hooks.map(h => h.id)).toEqual(['note', 'ask']);
    expect(hooks[0]).toMatchObject({ trigger: 'preToolUse', toolEntries: ['Bash', 'mcp:github/*'], origin: 'project', file: { scope: 'project', id: 'note' }, action: { type: 'agent' } });
    expect(hooks[1]).toMatchObject({ trigger: 'agentStop', confirm: { message: 'Deploy?' } });
  });

  it('reads a custom agent\'s hooks, with Kiro-style aliases', () => {
    const hooks = hooksFromCustomAgent({
      id: 'reviewer', name: 'Reviewer', description: '', prompt: '', scope: 'workspace',
      hooks: [
        { trigger: 'agentStop', command: 'bun test' },
        { trigger: 'promptSubmit', action: { type: 'askAgent', prompt: 'Be brief.' } },
        { trigger: 'fileSave', command: 'x' },
      ],
    });
    expect(hooks.map(h => [h.trigger, h.action.type])).toEqual([['agentStop', 'shell'], ['promptSubmit', 'agent']]);
    expect(hooks[0]?.origin).toBe('agent:reviewer');
  });

  it('runs shell hooks through the hook-file runner with the event as NEXGILE_* variables (KR-88)', async () => {
    const root = project([confirmStop]);
    // A custom agent's shell hook runs through cmd.exe on Windows (hooks/runner.ts), which reads %VAR%, not $VAR
    const onWindows = process.platform === 'win32';
    const agentHooks = hooksFromCustomAgent({
      id: 'reviewer', name: 'Reviewer', description: '', prompt: '', scope: 'user',
      hooks: [
        { id: 'echo', name: 'Echo', trigger: 'postToolUse', command: onWindows ? 'echo %NEXGILE_HOOK_TRIGGER% %NEXGILE_TOOL_NAME% %NEXGILE_TOOL_IS_ERROR% %NEXGILE_TOOL_OUTPUT%' : 'echo "$NEXGILE_HOOK_TRIGGER $NEXGILE_TOOL_NAME $NEXGILE_TOOL_IS_ERROR $NEXGILE_TOOL_OUTPUT"' },
        { id: 'block', name: 'Block', trigger: 'preToolUse', command: onWindows ? 'echo no rm -rf>&2& exit 3' : 'echo "no rm -rf" >&2; exit 3' },
      ],
    });
    const runShell = createAgentHookShellRunner({ workspaceRootPath: root });
    const post = await runAgentHooks(agentHooks, { trigger: 'postToolUse', sessionId: 's', projectRoot: root, toolName: 'Bash', toolOutput: 'done', toolIsError: false }, runShell);
    expect(post.context).toContain('postToolUse Bash 0 done');
    const pre = await runAgentHooks(agentHooks, { trigger: 'preToolUse', sessionId: 's', projectRoot: root, toolName: 'Bash', toolInput: { command: 'rm -rf /' } }, runShell);
    expect(pre.blocked).toBe(true);
    expect(pre.blockReason).toBe('Blocked by hook "Block" (exit code 3):\nno rm -rf');

    // A Stop hook that asks first runs with the choice; hooks.json runs go to the Hooks panel's history
    const fileHooks = loadAgentEventHookFiles(root);
    const asked = await runAgentHooks(fileHooks, { trigger: 'agentStop', sessionId: 's', projectRoot: root }, runShell);
    expect(asked.confirms.map(c => c.hook.id)).toEqual(['ask']);
    const stop = await runAgentHooks(fileHooks, { trigger: 'agentStop', sessionId: 's', projectRoot: root, confirmChoice: { label: 'Staging', value: 'staging' } }, runShell);
    expect(stop.runs.map(r => r.output.trim())).toEqual(['agentStop staging']);
    recordAgentHookRuns(root, 'agentStop', stop.runs, { sessionId: 's' });
    const history = readFileSync(getHooksHistoryPath(root), 'utf-8').trim().split('\n').map(line => JSON.parse(line));
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ hookId: 'ask', scope: 'project', trigger: 'agentStop', source: 'event', ok: false, exitCode: 3, sessionId: 's' });
  });
});
