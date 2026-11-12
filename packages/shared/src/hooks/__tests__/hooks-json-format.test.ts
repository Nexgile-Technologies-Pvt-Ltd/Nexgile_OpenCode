/**
 * hooks.json file format (MSH-12): the loader, the command runner and the
 * payload limits.
 */

import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cmdExeVerbatimArgs, HOOK_PAYLOAD_MAX_BYTES, runHookCommand, serializeHookPayload } from '../engine.ts';
import {
  getProjectHooksJsonPath,
  HOOK_TIMEOUT_DEFAULT_MS,
  HOOK_TIMEOUT_MAX_GLOBAL_MS,
  HOOK_TIMEOUT_MAX_PROJECT_MS,
  HOOKS_JSON_MAX_HOOKS,
  loadHooksJsonFile,
  parseHooksJsonDocument,
  parseHooksJsonHook,
  parseHooksJsonText,
} from '../hooks-file.ts';
import { loadHooksJsonSnapshot } from '../session.ts';
import { classifyStopFailure } from '../payload-helpers.ts';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hooks-json-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('hooks.json loader', () => {
  it('reads JSONC with comments and trailing commas', () => {
    const doc = parseHooksJsonText(`{
      // team rules
      "version": 1,
      "hooks": [
        { "id": "typecheck-before-done", "event": "BeforeTaskComplete", "command": "sh", "args": ["-c", "true"], },
      ],
    }`);
    const result = parseHooksJsonDocument(doc, 'project', '/p/.nexgile/hooks.json');
    expect(result.issues).toEqual([]);
    expect(result.hooks.length).toBe(1);
    const hook = result.hooks[0]!.hook;
    expect(hook).toMatchObject({ id: 'typecheck-before-done', event: 'BeforeTaskComplete', command: 'sh', args: ['-c', 'true'], enabled: true, type: 'command', timeoutMs: HOOK_TIMEOUT_DEFAULT_MS, failureMode: 'warn', enforcement: 'advisory', passStdin: true });
    expect(result.hooks[0]!.origin).toEqual({ format: 'nexgile' });
  });

  it('reads every documented field', () => {
    const parsed = parseHooksJsonHook({
      id: 'guard', event: 'PreToolUse', description: 'Protect generated code', enabled: false, type: 'command', command: 'node', args: ['guard.js'],
      cwd: 'scripts', env: { MODE: 'strict' }, timeoutMs: 5000, matcher: { tools: ['Write'], excludeTools: ['Read'], paths: ['src/gen/**'], modes: ['code'], subjects: [] },
      failureMode: 'block', enforcement: 'security', passStdin: false,
    }, 'global');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.hook).toMatchObject({ description: 'Protect generated code', enabled: false, cwd: 'scripts', env: { MODE: 'strict' }, timeoutMs: 5000, failureMode: 'block', enforcement: 'security', passStdin: false });
    expect(parsed.hook.matcher).toEqual({ tools: ['Write'], excludeTools: ['Read'], paths: ['src/gen/**'], modes: ['code'], subjects: [] });
  });

  it('rejects a document of another version, and more than 64 hooks', () => {
    expect(parseHooksJsonDocument({ version: 2, hooks: [] }, 'global', 'g').issues[0]!.message).toContain('version');
    const many = Array.from({ length: HOOKS_JSON_MAX_HOOKS + 1 }, (_, i) => ({ id: `h${i}`, event: 'Stop', command: 'true' }));
    const result = parseHooksJsonDocument({ version: 1, hooks: many }, 'global', 'g');
    expect(result.hooks.length).toBe(HOOKS_JSON_MAX_HOOKS);
    expect(result.issues.some(i => i.message.includes('64'))).toBe(true);
  });

  it('rejects bad ids, unknown events, unknown fields and duplicate ids', () => {
    expect(parseHooksJsonHook({ id: 'Bad Id', event: 'Stop', command: 'true' }, 'global').ok).toBe(false);
    expect(parseHooksJsonHook({ id: 'x'.repeat(65), event: 'Stop', command: 'true' }, 'global').ok).toBe(false);
    expect(parseHooksJsonHook({ id: 'a', event: 'OnLunch', command: 'true' }, 'global').ok).toBe(false);
    expect(parseHooksJsonHook({ id: 'a', event: 'Stop', command: 'true', shell: true }, 'global').ok).toBe(false);
    expect(parseHooksJsonHook({ id: 'a', event: 'Stop' }, 'global').ok).toBe(false);
    const dup = parseHooksJsonDocument({ version: 1, hooks: [{ id: 'a', event: 'Stop', command: 'true' }, { id: 'a', event: 'Stop', command: 'true' }] }, 'global', 'g');
    expect(dup.hooks.length).toBe(1);
    expect(dup.issues.some(i => i.message.toLowerCase().includes('duplicate') || i.message.includes('"a"'))).toBe(true);
  });

  it('clamps timeouts to the scope limit', () => {
    const project = parseHooksJsonHook({ id: 'a', event: 'Stop', command: 'true', timeoutMs: 999_999 }, 'project');
    const global = parseHooksJsonHook({ id: 'a', event: 'Stop', command: 'true', timeoutMs: 999_999 }, 'global');
    expect(project.ok && project.hook.timeoutMs).toBe(HOOK_TIMEOUT_MAX_PROJECT_MS);
    expect(global.ok && global.hook.timeoutMs).toBe(HOOK_TIMEOUT_MAX_GLOBAL_MS);
    expect(project.ok && project.warnings.length).toBe(1);
  });

  it('makes security enforcement global-only and its failure mode block', () => {
    const project = parseHooksJsonHook({ id: 'a', event: 'PreToolUse', command: 'true', enforcement: 'security' }, 'project');
    const global = parseHooksJsonHook({ id: 'a', event: 'PreToolUse', command: 'true', enforcement: 'security' }, 'global');
    expect(project.ok && project.hook.enforcement).toBe('advisory');
    expect(global.ok && global.hook.failureMode).toBe('block');
  });

  it('allows agent hooks on file and post-tool events, and on the events OpenCode\'s agent action ran on (MSH-20)', () => {
    expect(parseHooksJsonHook({ id: 'a', event: 'PostFileSave', type: 'agent', prompt: 'Review {{filePath}}' }, 'project').ok).toBe(true);
    // OpenCode extension: an agent hook that adds to the conversation, run by OpenCode's own runtime
    expect(parseHooksJsonHook({ id: 'a', event: 'PreToolUse', type: 'agent', prompt: 'x' }, 'project').ok).toBe(true);
    expect(parseHooksJsonHook({ id: 'a', event: 'manual', type: 'agent', prompt: 'x' }, 'project').ok).toBe(true);
    expect(parseHooksJsonHook({ id: 'a', event: 'SessionEnd', type: 'agent', prompt: 'x' }, 'project').ok).toBe(false);
    // newChat is for agent hooks only, confirm for Stop only
    expect(parseHooksJsonHook({ id: 'a', event: 'PostFileSave', type: 'agent', prompt: 'x', newChat: true }, 'project').ok).toBe(true);
    expect(parseHooksJsonHook({ id: 'a', event: 'PostFileSave', command: 'true', newChat: true }, 'project').ok).toBe(false);
    expect(parseHooksJsonHook({ id: 'a', event: 'Stop', command: 'true', confirm: { message: 'Run it?' } }, 'project').ok).toBe(true);
    expect(parseHooksJsonHook({ id: 'a', event: 'PreToolUse', command: 'true', confirm: { message: 'Run it?' } }, 'project').ok).toBe(false);
  });

  it('loads the project file, and marks it untrusted for a folder the user has not trusted', () => {
    const root = tempDir();
    mkdirSync(join(root, '.nexgile'));
    writeFileSync(getProjectHooksJsonPath(root), JSON.stringify({ version: 1, hooks: [{ id: 'p', event: 'Stop', command: 'true' }] }));
    expect(loadHooksJsonFile(getProjectHooksJsonPath(root), 'project').hooks.length).toBe(1);
    const untrusted = loadHooksJsonSnapshot(root, { projectTrusted: false });
    expect(untrusted.hooks.find(h => h.hook.id === 'p')?.untrusted).toBe(true);
    const trusted = loadHooksJsonSnapshot(root, { projectTrusted: true });
    expect(trusted.hooks.find(h => h.hook.id === 'p')?.untrusted).toBeUndefined();
  });

  it('reports a file that is not valid JSON, without throwing', () => {
    const root = tempDir();
    mkdirSync(join(root, '.nexgile'));
    writeFileSync(getProjectHooksJsonPath(root), '{ "version": 1, "hooks": [ ');
    const result = loadHooksJsonFile(getProjectHooksJsonPath(root), 'project');
    expect(result.hooks).toEqual([]);
    expect(result.issues[0]!.level).toBe('error');
  });
});

describe('hooks.json command runner', () => {
  it('runs argv without a shell, passes stdin, and reports the exit code', async () => {
    const result = await runHookCommand({ command: process.execPath, args: ['-e', 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{process.stderr.write("got "+JSON.parse(d).event);process.exit(2)})'], cwd: tmpdir(), env: { ...process.env } as Record<string, string>, stdin: JSON.stringify({ event: 'Stop' }), timeoutMs: 10_000 });
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toBe('got Stop');
  });

  it('does not expand shell syntax in args', async () => {
    const result = await runHookCommand({ command: process.execPath, args: ['-e', 'process.stdout.write(process.argv[1])', '$(echo hi) && rm -rf /'], cwd: tmpdir(), env: { ...process.env } as Record<string, string>, timeoutMs: 10_000 });
    expect(result.stdout).toBe('$(echo hi) && rm -rf /');
  });

  it('kills a hook that runs past its timeout', async () => {
    const result = await runHookCommand({ command: process.execPath, args: ['-e', 'setTimeout(()=>{},60000)'], cwd: tmpdir(), env: { ...process.env } as Record<string, string>, timeoutMs: 300 });
    expect(result.timedOut).toBe(true);
  });

  it('hands cmd.exe its command line verbatim, in quotes (Windows)', () => {
    const line = '"C:\\Program Files\\nodejs\\node.exe" "a b.js"';
    expect(cmdExeVerbatimArgs('cmd.exe', ['/d', '/s', '/c', line], 'win32')).toEqual(['/d', '/s', '/c', `"${line}"`]);
    expect(cmdExeVerbatimArgs('C:\\Windows\\System32\\CMD.EXE', ['/D', '/S', '/C', 'echo hi'], 'win32')).toEqual(['/D', '/S', '/C', '"echo hi"']);
    // Any other program, other cmd.exe arguments, or another platform keep Node's own quoting
    expect(cmdExeVerbatimArgs('node.exe', ['/d', '/s', '/c', line], 'win32')).toBeUndefined();
    expect(cmdExeVerbatimArgs('cmd.exe', ['/c', line], 'win32')).toBeUndefined();
    expect(cmdExeVerbatimArgs('cmd.exe', ['/d', '/s', '/c', line], 'linux')).toBeUndefined();
  });

  it.skipIf(process.platform !== 'win32')('runs a shell action whose program and script paths have spaces and quotes (Windows)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hook cmd '));
    try {
      const script = join(dir, 'hook script.js');
      writeFileSync(script, "process.stdout.write('ran ' + process.argv.slice(2).join('|'))");
      const line = `"${process.execPath}" "${script}" "a b" plain`;
      const result = await runHookCommand({ command: 'cmd.exe', args: ['/d', '/s', '/c', line], cwd: dir, env: { ...process.env } as Record<string, string>, timeoutMs: 20_000 });
      expect(result.stderr).toBe('');
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toBe('ran a b|plain');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('hooks.json payload', () => {
  it('shrinks a payload over 256 KB but keeps the fields a guard reads', () => {
    const big = 'x'.repeat(HOOK_PAYLOAD_MAX_BYTES);
    const text = serializeHookPayload({ event: 'PreToolUse', tool: { name: 'Write', arguments: { file_path: 'src/a.ts', content: big } } });
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(HOOK_PAYLOAD_MAX_BYTES);
    const payload = JSON.parse(text);
    expect(payload.payloadElided).toBe(true);
    expect(payload.tool.name).toBe('Write');
    expect(payload.tool.arguments.file_path).toBe('src/a.ts');
    expect(payload.tool.arguments.content).toBe(`[elided ${HOOK_PAYLOAD_MAX_BYTES} bytes]`);
  });

  it('leaves a small payload as it is', () => {
    expect(serializeHookPayload({ event: 'Stop' })).toBe('{"event":"Stop"}');
  });

  it('classifies a failed request as StopFailure subjects', () => {
    expect(classifyStopFailure('Request failed: HTTP 429 Too Many Requests')).toEqual({ error: 'rate_limit', details: 'HTTP 429' });
    expect(classifyStopFailure('API is overloaded')).toEqual({ error: 'overloaded' });
    expect(classifyStopFailure('Invalid API key')).toEqual({ error: 'authentication_failed' });
    expect(classifyStopFailure('Your credit balance is too low')).toEqual({ error: 'billing_error' });
    expect(classifyStopFailure('status 500 internal')).toEqual({ error: 'server_error', details: 'HTTP 500' });
    expect(classifyStopFailure('something odd')).toEqual({ error: 'unknown' });
  });
});
