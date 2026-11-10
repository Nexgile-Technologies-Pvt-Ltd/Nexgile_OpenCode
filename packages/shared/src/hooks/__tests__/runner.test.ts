import { afterEach, describe, expect, it, beforeAll, afterAll } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getProjectHooksDir } from '../../nexgile-project/paths.ts';
import { buildHookEnv, createShellHookRunRecord, findHooksForTrigger, runShellHookAction } from '../runner.ts';
import type { HookDefinition } from '../types.ts';
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts';
import { approveAllProjectHooks } from '../storage.ts';

// Project folders under the temp folder are trusted here: project hooks and steering load only
// from trusted folders (issue #15, KR-130). The untrusted case has its own tests.
beforeAll(() => { addTrustedFolder(tmpdir()); });
afterAll(() => { removeTrustedFolder(tmpdir()); });

const IS_WINDOWS = process.platform === 'win32';
const dirs: string[] = [];
function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-hook-runner-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function shellHook(command: string, extra: Partial<HookDefinition> = {}): HookDefinition {
  return { version: 1, name: 'Test', enabled: true, trigger: 'manual', action: { type: 'shell', command }, timeout: 60, ...extra };
}

describe('runShellHookAction', () => {
  it('runs through the shell in the project root and captures output', async () => {
    const root = tmp();
    writeFileSync(join(root, 'marker.txt'), 'here');
    const result = await runShellHookAction(shellHook(IS_WINDOWS ? 'echo hook-ran && type marker.txt' : 'echo hook-ran && cat marker.txt'), { projectRoot: root });
    expect(result.exitCode).toBe(0);
    expect(result.blocked).toBe(false);
    expect(result.timedOut).toBe(false);
    expect(result.stdout).toContain('hook-ran');
    expect(result.stdout).toContain('here');
  });

  it('a non-zero exit blocks and keeps stderr', async () => {
    const root = tmp();
    const result = await runShellHookAction(shellHook('echo nope 1>&2 && exit 3'), { projectRoot: root });
    expect(result.exitCode).toBe(3);
    expect(result.blocked).toBe(true);
    expect(result.stderr).toContain('nope');
  });

  it('passes NEXGILE_* event context', async () => {
    const root = tmp();
    const command = IS_WINDOWS ? 'echo %NEXGILE_HOOK_ID% %NEXGILE_HOOK_TRIGGER% %NEXGILE_TOOL_NAME% %NEXGILE_SESSION_ID%' : 'echo "$NEXGILE_HOOK_ID $NEXGILE_HOOK_TRIGGER $NEXGILE_TOOL_NAME $NEXGILE_SESSION_ID"';
    const result = await runShellHookAction(shellHook(command, { trigger: 'preToolUse' }), {
      projectRoot: root, hookId: 'my-hook', toolName: 'Bash', sessionId: 's-1',
    });
    expect(result.stdout).toBe('my-hook preToolUse Bash s-1');
  });

  it('runs in a relative cwd and reports a missing one', async () => {
    const root = tmp();
    mkdirSync(join(root, 'sub'));
    writeFileSync(join(root, 'sub', 'inner.txt'), 'inner');
    const ok = await runShellHookAction(shellHook(IS_WINDOWS ? 'type inner.txt' : 'cat inner.txt', { action: { type: 'shell', command: IS_WINDOWS ? 'type inner.txt' : 'cat inner.txt', cwd: 'sub' } }), { projectRoot: root });
    expect(ok.stdout).toBe('inner');
    const missing = await runShellHookAction(shellHook('echo x', { action: { type: 'shell', command: 'echo x', cwd: 'nope' } }), { projectRoot: root });
    expect(missing.blocked).toBe(true);
    expect(missing.stderr).toContain('Working directory not found');
  });

  it.skipIf(IS_WINDOWS)('kills the command tree on timeout', async () => {
    const root = tmp();
    const started = Date.now();
    const result = await runShellHookAction(shellHook('sleep 30; echo late', { timeout: 1 }), { projectRoot: root });
    expect(result.timedOut).toBe(true);
    expect(result.blocked).toBe(true);
    expect(result.exitCode).toBeNull();
    expect(result.stdout).not.toContain('late');
    expect(result.stderr).toContain('Timed out after 1s');
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it('refuses agent actions', async () => {
    await expect(runShellHookAction({ ...shellHook('x'), action: { type: 'agent', prompt: 'p' } }, { projectRoot: tmp() })).rejects.toThrow('not a shell action');
  });
});

describe('buildHookEnv', () => {
  it('resolves relative file paths and only passes NEXGILE_* extras', () => {
    const root = tmp();
    const env = buildHookEnv(shellHook('x', { trigger: 'fileSave' }), {
      projectRoot: root, filePath: 'src/a.ts', toolInput: { a: 1 }, prompt: 'hello', extraEnv: { NEXGILE_X: '1', OTHER: '2' },
    });
    expect(env.NEXGILE_FILE_PATH).toBe(join(root, 'src', 'a.ts'));
    expect(env.NEXGILE_TOOL_INPUT).toBe('{"a":1}');
    expect(env.NEXGILE_PROMPT).toBe('hello');
    expect(env.NEXGILE_X).toBe('1');
    expect(env.OTHER).toBeUndefined();
  });
});

describe('findHooksForTrigger', () => {
  it('returns enabled hooks of the trigger whose matcher matches', () => {
    const root = tmp();
    const dir = getProjectHooksDir(root);
    mkdirSync(dir, { recursive: true });
    const write = (id: string, hook: object) => writeFileSync(join(dir, `${id}.json`), JSON.stringify(hook));
    write('ts-save', { name: 'TS', trigger: 'fileSave', matcher: 'src/**/*.ts', action: { type: 'shell', command: 'x' } });
    write('md-save', { name: 'MD', trigger: 'fileSave', matcher: '*.md', action: { type: 'shell', command: 'x' } });
    write('off', { name: 'Off', enabled: false, trigger: 'fileSave', action: { type: 'shell', command: 'x' } });
    write('shell-guard', { name: 'Guard', trigger: 'preToolUse', matcher: 'shell', action: { type: 'shell', command: 'x' } });
    write('invalid', { name: 'Invalid', trigger: 'fileSave' });
    approveAllProjectHooks(root); // MSH-15: project hooks run once approved

    expect(findHooksForTrigger(root, 'fileSave', { filePath: join(root, 'src', 'x.ts') }).map(h => h.id)).toEqual(['ts-save']);
    expect(findHooksForTrigger(root, 'preToolUse', { toolName: 'bash' }).map(h => h.id)).toEqual(['shell-guard']);
    expect(findHooksForTrigger(root, 'preToolUse', { toolName: 'Read' })).toEqual([]);
    expect(findHooksForTrigger(root, 'manual')).toEqual([]);
  });

  it('builds history records', async () => {
    const root = tmp();
    const hook = shellHook('echo hi');
    const result = await runShellHookAction(hook, { projectRoot: root });
    const record = createShellHookRunRecord({ id: 'h', scope: 'project', filePath: 'x', hook }, result, { source: 'manual', startedAt: 5 });
    expect(record).toMatchObject({ hookId: 'h', scope: 'project', trigger: 'manual', actionType: 'shell', ts: 5, ok: true, exitCode: 0, stdout: 'hi' });
  });
});
