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

function project(hooks: Record<string, unknown>): string {
  const root = mkdtempSync(join(tmpdir(), 'nexgile-agent-hooks-'));
  dirs.push(root);
  mkdirSync(join(root, '.nexgile', 'hooks'), { recursive: true });
  for (const [id, hook] of Object.entries(hooks)) {
    writeFileSync(join(root, '.nexgile', 'hooks', `${id}.json`), JSON.stringify(hook));
  }
  approveAllProjectHooks(root); // MSH-15: project hooks run once approved
  return root;
}

describe('agent-event hook sources (E7-2)', () => {
  it('loads agent-event hooks from the hook files, skipping other triggers and invalid files', () => {
    const root = project({
      guard: { name: 'Guard', trigger: 'preToolUse', matcher: ['shell'], action: { type: 'shell', command: 'exit 0' } },
      lint: { name: 'Lint', trigger: 'fileSave', matcher: '**/*.ts', action: { type: 'shell', command: 'true' } },
      broken: { name: 'Broken', trigger: 'nope', action: { type: 'shell', command: 'x' } },
    });
    const hooks = loadAgentEventHookFiles(root);
    expect(hooks.map(h => h.id)).toEqual(['guard']);
    expect(hooks[0]).toMatchObject({ trigger: 'preToolUse', matcher: ['shell'], origin: 'project', file: { scope: 'project', id: 'guard' } });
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
    const root = project({
      echo: {
        name: 'Echo',
        trigger: 'postToolUse',
        action: { type: 'shell', command: 'echo "$NEXGILE_HOOK_TRIGGER $NEXGILE_TOOL_NAME $NEXGILE_TOOL_IS_ERROR $NEXGILE_TOOL_OUTPUT"' },
      },
      block: { name: 'Block', trigger: 'preToolUse', action: { type: 'shell', command: 'echo "no rm -rf" >&2; exit 3' } },
    });
    const hooks = loadAgentEventHookFiles(root);
    const runShell = createAgentHookShellRunner({ workspaceRootPath: root });
    const post = await runAgentHooks(hooks, { trigger: 'postToolUse', sessionId: 's', projectRoot: root, toolName: 'Bash', toolOutput: 'done', toolIsError: false }, runShell);
    expect(post.context).toContain('postToolUse Bash 0 done');
    const pre = await runAgentHooks(hooks, { trigger: 'preToolUse', sessionId: 's', projectRoot: root, toolName: 'Bash', toolInput: { command: 'rm -rf /' } }, runShell);
    expect(pre.blocked).toBe(true);
    expect(pre.blockReason).toBe('Blocked by hook "Block" (exit code 3):\nno rm -rf');

    // Hook-file runs are recorded in the run history the Hooks panel shows
    recordAgentHookRuns(root, 'preToolUse', pre.runs, { sessionId: 's', toolName: 'Bash' });
    const history = readFileSync(getHooksHistoryPath(root), 'utf-8').trim().split('\n').map(line => JSON.parse(line));
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ hookId: 'block', scope: 'project', trigger: 'preToolUse', source: 'event', ok: false, exitCode: 3, toolName: 'Bash', sessionId: 's' });
  });
});
