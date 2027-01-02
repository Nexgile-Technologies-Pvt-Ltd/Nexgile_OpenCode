import { afterEach, describe, expect, it, beforeAll, afterAll } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getProjectHooksDir } from '../../nexgile-project/paths.ts';
import { buildHookEnv, buildHookRunEnv, createShellHookRunRecord, findHooksForTrigger, runShellHookAction } from '../runner.ts';
import { parseHooksJsonHook, type HooksJsonHook } from '../hooks-file.ts';
import type { HookDefinition } from '../types.ts';
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts';
import { approveAllProjectHooks } from '../storage.ts';
import { setExtraCommandEnv } from '../../agent/extra-env.ts';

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

  it.skipIf(IS_WINDOWS)('keeps a letter whose bytes come in two pieces', async () => {
    const result = await runShellHookAction(shellHook(String.raw`printf 'Gr\303'; sleep 0.2; printf '\274\303\237e'; printf 'f\303' >&2; sleep 0.2; printf '\274r' >&2`), { projectRoot: tmp() });
    expect(result).toMatchObject({ exitCode: 0, stdout: 'Grüße', stderr: 'für' });
  });

  it('a non-zero exit blocks and keeps stderr', async () => {
    const root = tmp();
    const result = await runShellHookAction(shellHook('echo nope 1>&2 && exit 3'), { projectRoot: root });
    expect(result.exitCode).toBe(3);
    expect(result.blocked).toBe(true);
    expect(result.stderr).toContain('nope');
  });

  it("shows a workspace's secret by its name in what the hook printed", async () => {
    setExtraCommandEnv(() => ({ DEPLOY_TOKEN: 'northwind-demo-1' }));
    try {
      const result = await runShellHookAction(shellHook('echo token northwind-demo-1 && echo bad northwind-demo-1 1>&2'), { projectRoot: tmp() });
      expect(result).toMatchObject({ exitCode: 0, stdout: 'token [secret DEPLOY_TOKEN]', stderr: 'bad [secret DEPLOY_TOKEN]' });
    } finally {
      setExtraCommandEnv(null);
    }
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

  it('kills the command tree on timeout', async () => {
    const root = tmp();
    const started = Date.now();
    // A child of the shell that would run on for 30 s: cmd.exe on Windows (taskkill /T ends the tree), sh elsewhere
    const command = IS_WINDOWS ? `"${process.execPath}" -e "setTimeout(() => {}, 30000)" && echo late` : 'sleep 30; echo late';
    const result = await runShellHookAction(shellHook(command, { timeout: 1 }), { projectRoot: root });
    expect(result.timedOut).toBe(true);
    expect(result.blocked).toBe(true);
    expect(result.exitCode).toBeNull();
    expect(result.stdout).not.toContain('late');
    expect(result.stderr).toContain('Timed out after 1s');
    expect(Date.now() - started).toBeLessThan(10_000);
  }, 30_000);

  it('refuses agent actions', async () => {
    await expect(runShellHookAction({ ...shellHook('x'), action: { type: 'agent', prompt: 'p' } }, { projectRoot: tmp() })).rejects.toThrow('not a shell action');
  });
});

/** A script that prints its environment and stdin as one JSON line. */
const DUMP = 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>process.stdout.write(JSON.stringify({env:process.env,stdin:d})))';

function entry(raw: Record<string, unknown>): HooksJsonHook {
  const parsed = parseHooksJsonHook({ id: 'dump', event: 'manual', ...raw }, 'project');
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  return parsed.hook;
}

describe('runShellHookAction runs like an event hook (MSH-14)', () => {
  const SECRET = 'NEXGILE_TEST_FAKE_API_KEY';
  beforeAll(() => { process.env[SECRET] = 'sk-should-not-leak'; process.env.ANTHROPIC_API_KEY_TEST_ONLY = 'sk-ant-leak'; });
  afterAll(() => { delete process.env[SECRET]; delete process.env.ANTHROPIC_API_KEY_TEST_ONLY; });

  it('the Run button: a clean environment, the event name and the JSON payload on stdin', async () => {
    const root = tmp();
    const hook = entry({ command: process.execPath, args: ['-e', DUMP], env: { MY_TOKEN: 'given-by-env' } });
    const result = await runShellHookAction(shellHook('unused'), { projectRoot: root, hookId: 'dump', scope: 'project', trigger: 'manual', entry: hook });
    expect(result.exitCode).toBe(0);
    const { env, stdin } = JSON.parse(result.stdout) as { env: Record<string, string>; stdin: string };
    expect(env[SECRET]).toBeUndefined();
    expect(env.ANTHROPIC_API_KEY_TEST_ONLY).toBeUndefined();
    expect(env.NEXGILE_HOOK_EVENT).toBe('manual');
    expect(env.NEXGILE_HOOK_ID).toBe('dump');
    expect(env.NEXGILE_HOOK_SCOPE).toBe('project');
    expect(env.NEXGILE_HOOK_DEPTH).toBe('1');
    expect(env.NEXGILE_WORKSPACE_ROOT).toBe(root);
    expect(env.CLAUDE_PROJECT_DIR).toBe(root);
    expect(env.MY_TOKEN).toBe('given-by-env');
    // The older variables stay for scripts that read them
    expect(env.NEXGILE_HOOK_TRIGGER).toBe('manual');
    expect(env.NEXGILE_PROJECT_ROOT).toBe(root);
    const payload = JSON.parse(stdin);
    expect(payload).toMatchObject({ version: 1, event: 'manual', hook_event_name: 'manual', workspace: { root, scopeTrust: 'trusted' } });
    expect(payload.session).toBeUndefined();
  });

  it('a hooks.json command runs its own argv, without a shell', async () => {
    const root = tmp();
    // With a shell, `$HOME` would be expanded; as an argument it stays as written
    const hook = entry({ command: process.execPath, args: ['-e', 'process.stdout.write(process.argv[1])', '$HOME && echo x'] });
    const result = await runShellHookAction(shellHook('unused'), { projectRoot: root, trigger: 'manual', entry: hook });
    expect(result.stdout).toBe('$HOME && echo x');
  });

  it('passStdin: false closes stdin at once', async () => {
    const root = tmp();
    const hook = entry({ command: process.execPath, args: ['-e', DUMP], passStdin: false });
    const result = await runShellHookAction(shellHook('unused'), { projectRoot: root, trigger: 'manual', entry: hook });
    expect(JSON.parse(result.stdout).stdin).toBe('');
  });

  it('a Stop hook that asked first gets Stop, the session and the choice', async () => {
    const root = tmp();
    const hook = entry({ event: 'Stop', command: process.execPath, args: ['-e', DUMP], confirm: true });
    const result = await runShellHookAction(shellHook('unused', { trigger: 'agentStop' }), {
      projectRoot: root, hookId: 'dump', trigger: 'agentStop', sessionId: 's-7', entry: hook,
      extraEnv: { NEXGILE_CONFIRM_VALUE: 'unit' }, fields: { confirm: { value: 'unit', label: 'Unit' } },
    });
    const { env, stdin } = JSON.parse(result.stdout) as { env: Record<string, string>; stdin: string };
    expect(env.NEXGILE_HOOK_EVENT).toBe('Stop');
    expect(env.NEXGILE_HOOK_TASK_ID).toBe('s-7');
    expect(env.NEXGILE_CONFIRM_VALUE).toBe('unit');
    expect(env[SECRET]).toBeUndefined();
    expect(JSON.parse(stdin)).toMatchObject({ event: 'Stop', session: { taskId: 's-7' }, stop: { reason: 'completion' }, confirm: { value: 'unit', label: 'Unit' } });
  });

  it('a shell action without an entry (a custom agent hook) gets the same environment and payload', async () => {
    const root = tmp();
    // The script in a file: cmd.exe on Windows has no single quotes to pass it on the command line
    const dump = join(root, 'dump.js');
    writeFileSync(dump, DUMP);
    const result = await runShellHookAction(shellHook(`"${process.execPath}" "${dump}"`, { trigger: 'preToolUse' }), {
      projectRoot: root, hookId: 'agent-hook', trigger: 'preToolUse', toolName: 'Bash', toolInput: { command: 'ls' }, sessionId: 's-1',
    });
    expect(result.exitCode).toBe(0);
    const { env, stdin } = JSON.parse(result.stdout) as { env: Record<string, string>; stdin: string };
    expect(env[SECRET]).toBeUndefined();
    expect(env.NEXGILE_HOOK_EVENT).toBe('PreToolUse');
    expect(env.NEXGILE_TOOL_NAME).toBe('Bash');
    expect(JSON.parse(stdin)).toMatchObject({ event: 'PreToolUse', tool: { kind: 'tool_use', name: 'Bash', arguments: { command: 'ls' } } });
  });

  it('a hook env cannot set reserved variables', () => {
    const hook = entry({ command: 'x', env: { SAFE: '1' } });
    // NEXGILE_* and PATH are refused when the file loads; the runner never copies the app's
    const env = buildHookRunEnv(shellHook('x'), { projectRoot: '/p', trigger: 'manual', entry: hook }, { sourceEnv: { PATH: '/usr/bin:./node_modules/.bin:/p/bin', SECRET_TOKEN: 'x', HOME: '/h' }, platform: 'linux' });
    expect(env.SAFE).toBe('1');
    expect(env.SECRET_TOKEN).toBeUndefined();
    expect(env.PATH).toBe('/usr/bin');
  });

  it('a missing command fails the run instead of throwing', async () => {
    const root = tmp();
    const hook = entry({ command: 'nexgile-no-such-command-xyz' });
    const result = await runShellHookAction(shellHook('unused'), { projectRoot: root, trigger: 'manual', entry: hook });
    expect(result.blocked).toBe(true);
    expect(result.exitCode).toBeNull();
    expect(result.stderr).toMatch(/ENOENT|not found/);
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
