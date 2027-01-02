/**
 * AUT-4: a script that says whether something that came in starts a run: its exit codes, what it writes, its time, and the ways in which it can fail. The
 * launcher of these tests starts the command as it is; that a check runs in the sandbox is asked for in what the launcher gets, and tried in a real workspace.
 */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setCommandEnvRule } from '../sandbox/command-env.ts';
import { setCommandLauncher, type CommandLauncher, type LaunchRequest } from '../sandbox/command-launcher.ts';
import { readCheckEnd, readCheckOutput, runCheckScript, type CheckEvent, type RunCheckOptions, type ScriptCheckAnswer } from './run-check.ts';

const event: CheckEvent = { json: '{"title":"Checkout answers 500","alert":{"severity":"high"}}', number: 41, kind: 'address', at: '2026-12-31T19:50:00.000Z', title: 'Checkout answers 500' };
let folder: string;
let asked: LaunchRequest[];
let released: string[];
/** The environment of the launcher, as the cloud runner's: what a program needs, and nothing of this process. */
const launcher: CommandLauncher = Object.assign(async (request: LaunchRequest) => {
  asked.push(request);
  return { file: request.command, args: request.args ?? [], env: { PATH: process.env.PATH ?? '', HOME: request.writable?.[0] ?? '', ...request.env } };
}, { release: (of: { sessionId?: string }) => void released.push(of.sessionId ?? '') });

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'run-check-test-'));
  asked = [];
  released = [];
  setCommandLauncher(launcher);
});
afterEach(() => {
  setCommandLauncher(null);
  rmSync(folder, { recursive: true, force: true });
});

const run = (name: string, text: string, options: Partial<RunCheckOptions & { network: boolean; event: CheckEvent }> = {}): Promise<ScriptCheckAnswer> => {
  writeFileSync(join(folder, name), text);
  return runCheckScript({ script: name, network: options.network ?? false }, options.event ?? event, { folder, ...options });
};

/** As on a company's own Windows (MCH-11): a launcher is there, and no sandbox behind it. */
async function onOwnWindows<T>(work: () => Promise<T>): Promise<T> {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  process.env.NEXGILE_OWN_SYSTEM = 'windows';
  Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
  try {
    return await work();
  } finally {
    Object.defineProperty(process, 'platform', platform);
    delete process.env.NEXGILE_OWN_SYSTEM;
  }
}

/** On Windows no sandbox holds a check, so none starts there: the rest of this file is for the other systems. */
const isWindows = process.platform === 'win32';

it.skipIf(!isWindows)('does not run on Windows', async () => {
  expect(await run('yes.sh', 'touch ran')).toEqual({ answer: 'failed', problem: 'not_started' });
  expect(existsSync(join(folder, 'ran'))).toBe(false);
});

it.skipIf(isWindows)('does not run where no sandbox holds it, also when a launcher is there', async () => {
  expect(await run('yes.sh', 'exit 0')).toMatchObject({ answer: 'yes' });
  asked = [];
  expect(await onOwnWindows(() => run('yes.sh', 'touch ran'))).toEqual({ answer: 'failed', problem: 'not_started' });
  expect(asked).toEqual([]);
  expect(existsSync(join(folder, 'ran'))).toBe(false);
});

describe('what the end of a script means (AUT-4)', () => {
  it('0 yes, 10 no, 20 not sure, and every other code a failure: one that crashed never says no', () => {
    const end = (code: number | null, over = {}) => readCheckEnd({ code, isLate: false, stdout: '', stderr: '', ...over });
    expect([0, 10, 20].map((code) => end(code).answer)).toEqual(['yes', 'no', 'unsure']);
    for (const code of [1, 2, 9, 11, 19, 21, 126, 127, 137, 255, -1, null]) expect(end(code)).toEqual({ answer: 'failed', problem: 'script_error' });
    expect(end(1, { stdout: 'a\n', stderr: 'Traceback\nKeyError: no severity\n\n' })).toEqual({ answer: 'failed', problem: 'script_error', reason: 'KeyError: no severity' });
    expect(end(1, { stdout: 'nothing there\n' }).reason).toBe('nothing there');
    // the line that says what went wrong, not the stack or the version below it
    const bun = "1 | throw new Error('cannot read it')\n          ^\nerror: cannot read it\n      at /x/checks/broken.ts:1:7\n\nBun v1.4.4 (Linux x64)\n";
    expect(end(1, { stderr: bun }).reason).toBe('error: cannot read it');
    expect(end(1, { stderr: "TypeError: undefined is not an object (evaluating 'a.b')\n      at /x.ts:1:1\n\nBun v1.4.4 (Linux x64)\n" }).reason).toBe("TypeError: undefined is not an object (evaluating 'a.b')");
    expect(end(127, { stderr: './x.sh: line 1: jqq: command not found\n' }).reason).toBe('./x.sh: line 1: jqq: command not found');
    // one that was ended for its time has no answer, whatever it wrote and with whatever code it went
    expect(end(0, { isLate: true, stdout: '{"reason":"fine"}' })).toEqual({ answer: 'failed', problem: 'too_slow' });
  });

  it('reads a JSON object, over several lines or as the last one; else the last line is the reason', () => {
    expect(readCheckOutput('{\n "reason": "It is high",\n "severity": "high",\n "count": 3, "tags": ["a", "b"], "off": false\n}\n')).toEqual({ reason: 'It is high', result: { severity: 'high', count: '3', tags: '["a","b"]', off: 'false' } });
    expect(readCheckOutput('looking…\n{"reason":"r","a":"b"}\n\n')).toEqual({ reason: 'r', result: { a: 'b' } });
    expect(readCheckOutput('first\nThe severity is low  \n\n')).toEqual({ reason: 'The severity is low' });
    expect(readCheckOutput('')).toEqual({});
    expect(readCheckOutput('[1,2]')).toEqual({ reason: '[1,2]' });
    expect(readCheckOutput('{"reason": half')).toEqual({ reason: '{"reason": half' });
    expect(readCheckOutput('null')).toEqual({ reason: 'null' });
  });

  it('cuts what is too long, and leaves out what the check says itself and what nobody could name', () => {
    const many = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`f${i}`, 'x'.repeat(5_000)]));
    const said = readCheckOutput(JSON.stringify({ reason: 'r'.repeat(900), ...many }));
    expect(said.reason).toHaveLength(300);
    expect(Object.keys(said.result!)).toHaveLength(50);
    expect(said.result!.f0).toHaveLength(1_000);
    expect(readCheckOutput('{"answer":"yes","a":null,"  ":"x","{{x}}":"named","reason":7}')).toEqual({ result: { x: 'named' } });
    // signs that turn a line around or that nobody sees
    expect(readCheckOutput('{"reason":"a\\u202eb\\nc\\u0000d\\ud800"}').reason).toBe('ab c d\ufffd');
    expect(readCheckOutput('{"__proto__":"x","constructor":"y"}').result!.constructor).toBe('y');
  });
});

describe.skipIf(isWindows)('running it (AUT-4)', () => {
  it('gets the event as JSON on its input and the rest in its environment, in the folder of the task', async () => {
    writeFileSync(join(folder, 'limit.txt'), 'high');
    const said = await run('check.py', `
import json, os, sys
event = json.load(sys.stdin)
limit = open('limit.txt').read()
print(json.dumps({'reason': 'The severity is ' + event['alert']['severity'], 'severity': event['alert']['severity'], 'kind': os.environ['NEXGILE_EVENT_KIND'], 'at': os.environ['NEXGILE_EVENT_AT'], 'number': os.environ['NEXGILE_EVENT_NUMBER'], 'title': os.environ['NEXGILE_EVENT_TITLE']}))
sys.exit(0 if event['alert']['severity'] == limit else 10)
`);
    expect(said).toEqual({ answer: 'yes', reason: 'The severity is high', result: { severity: 'high', kind: 'address', at: '2026-12-31T19:50:00.000Z', number: '41', title: 'Checkout answers 500' } });
    expect((await run('check.py', 'import sys; sys.exit(10)')).answer).toBe('no');
  });

  it('runs TypeScript, JavaScript and shell; a file of another kind is no script', async () => {
    expect(await run('a.ts', "const e: { title: string } = await Bun.stdin.json(); console.log(e.title); process.exit(20)")).toEqual({ answer: 'unsure', reason: 'Checkout answers 500' });
    expect(await run('b.mjs', "process.exit(10)")).toEqual({ answer: 'no' });
    expect(await run('c.sh', 'grep -q high && echo "it is high"')).toEqual({ answer: 'yes', reason: 'it is high' });
    expect(await run('d.SH', 'exit 10')).toEqual({ answer: 'no' });
    for (const name of ['e.rb', 'f', 'g.exe', '.sh']) expect(await run(name, 'exit 0')).toEqual({ answer: 'failed', problem: 'no_script' });
  });

  it('asks for a sandbox that reads the folder, writes only to a folder of its own, and has no network unless the person allowed it', async () => {
    const before = process.env.GITHUB_TOKEN;
    // one that no script gets, and one that the runner's rule keeps back
    process.env.GITHUB_TOKEN = 'do-not-tell';
    process.env.NEXGILE_RUNNER_CHECK_TEST = 'do-not-tell';
    setCommandEnvRule((name) => name.startsWith('NEXGILE_RUNNER_'));
    try {
      const said = await run('env.sh', 'env | grep -c -i "do-not-tell"; [ -n "$NEXGILE_EVENT_NUMBER" ] || exit 1; exit 0');
      expect(said).toEqual({ answer: 'yes', reason: '0' });
    } finally {
      setCommandEnvRule(null);
      delete process.env.NEXGILE_RUNNER_CHECK_TEST;
      if (before === undefined) delete process.env.GITHUB_TOKEN;
      else process.env.GITHUB_TOKEN = before;
    }
    const [first] = asked;
    expect(first).toMatchObject({ cwd: folder, cwdReadOnly: true, purpose: 'script', network: 'blocked' });
    expect(first!.writable).toHaveLength(1);
    expect(existsSync(first!.writable![0]!)).toBe(false);
    expect(released).toEqual([first!.sessionId!]);
    await run('env.sh', 'exit 0', { network: true });
    expect('network' in asked[1]!).toBe(false);
    expect(asked[1]!.sessionId).not.toBe(first!.sessionId);
  });

  it('is ended after its time with all that it started, also when that will not go', async () => {
    const began = performance.now();
    const said = await run('slow.sh', `trap '' TERM INT HUP\n(trap '' TERM HUP; sleep 30; touch "${folder}/late") &\necho $! > "${folder}/child"\nsleep 30`, { timeoutMs: 400 });
    expect(said).toEqual({ answer: 'failed', problem: 'too_slow' });
    expect(performance.now() - began).toBeLessThan(3_000);
    const child = Number(readFileSync(join(folder, 'child'), 'utf8'));
    await Bun.sleep(100);
    const state = existsSync(`/proc/${child}/stat`) ? readFileSync(`/proc/${child}/stat`, 'utf8').split(' ')[2] : 'gone';
    expect(['gone', 'Z']).toContain(state!);
  });

  it('does not wait for a program that it left behind with its output open, nor for one that got away', async () => {
    const began = performance.now();
    expect(await run('left.sh', 'sleep 20 &\necho "said it"\nexit 10', { timeoutMs: 15_000 })).toEqual({ answer: 'no', reason: 'said it' });
    if (Bun.which('setsid')) expect(await run('away.sh', 'setsid sleep 4 &\nsleep 20', { timeoutMs: 300 })).toEqual({ answer: 'failed', problem: 'too_slow' });
    expect(performance.now() - began).toBeLessThan(5_000);
  });

  it('reads all that it writes and keeps the end; one that reads nothing does not break', async () => {
    const large = { ...event, json: JSON.stringify({ text: 'x'.repeat(900_000) }) };
    expect(await run('loud.py', "import sys\nfor _ in range(20000): print('y' * 200)\nprint('the end')\nsys.exit(10)", { event: large })).toEqual({ answer: 'no', reason: 'the end' });
    expect(await run('deaf.sh', 'exec 0<&-; exit 0', { event: large })).toEqual({ answer: 'yes' });
    expect(await run('whole.py', "import json, sys\nprint(len(json.load(sys.stdin)['text']))", { event: large })).toEqual({ answer: 'yes', reason: '900000' });
  });

  it('says why nothing could be run: no file, a folder, one outside, a full disk, no sandbox', async () => {
    const none = { answer: 'failed', problem: 'no_script' } as const;
    const check = (script: string) => runCheckScript({ script, network: false }, event, { folder });
    mkdirSync(join(folder, 'dir.sh'));
    const outside = mkdtempSync(join(tmpdir(), 'run-check-outside-'));
    writeFileSync(join(outside, 'x.sh'), `touch "${outside}/ran"`);
    symlinkSync(join(outside, 'x.sh'), join(folder, 'link.sh'));
    symlinkSync(join(folder, 'nowhere.sh'), join(folder, 'broken.sh'));
    try {
      for (const script of ['gone.sh', 'dir.sh', 'link.sh', 'broken.sh', join(outside, 'x.sh'), `../${outside.split('/').at(-1)}/x.sh`, '']) expect(await check(script)).toEqual(none);
      expect(existsSync(join(outside, 'ran'))).toBe(false);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
    expect(await run('ok.sh', 'exit 0', { freeBytes: () => 1_000 })).toEqual({ answer: 'failed', problem: 'no_disk' });
    expect(asked).toHaveLength(0);
    setCommandLauncher(async () => { throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }); });
    expect(await run('ok.sh', 'exit 0')).toEqual({ answer: 'failed', problem: 'no_disk' });
    setCommandLauncher(async () => { throw new Error('no sandbox here'); });
    expect(await run('ok.sh', 'exit 0')).toEqual({ answer: 'failed', problem: 'not_started' });
    setCommandLauncher(async (request) => ({ file: join(folder, 'no-such-program'), args: [], env: request.env }));
    expect(await run('ok.sh', 'exit 0')).toEqual({ answer: 'failed', problem: 'not_started' });
  });

  it('never runs a script beside the sandbox when the machine must have one', async () => {
    setCommandLauncher(null);
    const settings = await import('../sandbox/settings.ts');
    const forced = spyOn(settings, 'isSandboxForced').mockReturnValue(true);
    try {
      expect(await run('ok.sh', `touch "${folder}/ran"`)).toEqual({ answer: 'failed', problem: 'not_started' });
      expect(existsSync(join(folder, 'ran'))).toBe(false);
    } finally {
      forced.mockRestore();
    }
  });

  it('is not run where the system has no sandbox', async () => {
    setCommandLauncher(null);
    const tools = await import('@nexgile/session-tools-core');
    const without = spyOn(tools, 'applyScriptIsolation').mockImplementation((command, args) => ({ command, args, status: 'not_supported', backend: 'none' }) as unknown as ReturnType<typeof tools.applyScriptIsolation>);
    try {
      expect(await run('ok.sh', `touch "${folder}/ran"`)).toEqual({ answer: 'failed', problem: 'not_started' });
      expect(without).toHaveBeenCalledTimes(1);
      expect(existsSync(join(folder, 'ran'))).toBe(false);
    } finally {
      without.mockRestore();
    }
  });

  it('an error of the script says what went wrong; one without the right to read it fails', async () => {
    const said = await run('broken.py', "import json, sys\nprint('half')\nraise KeyError('severity')");
    expect(said).toEqual({ answer: 'failed', problem: 'script_error', reason: "KeyError: 'severity'" });
    if (process.getuid?.() !== 0) {
      writeFileSync(join(folder, 'closed.sh'), 'exit 0');
      chmodSync(join(folder, 'closed.sh'), 0);
      expect((await runCheckScript({ script: 'closed.sh', network: false }, event, { folder })).answer).toBe('failed');
    }
  });

  it('stops when the caller does', async () => {
    const stop = new AbortController();
    const running = run('wait.sh', 'sleep 20', { signal: stop.signal });
    setTimeout(() => stop.abort(), 200);
    expect(await running).toEqual({ answer: 'failed', problem: 'too_slow' });
    expect((await run('wait.sh', 'exit 0', { signal: AbortSignal.abort() })).answer).toBe('failed');
  });
});
