import { afterEach, expect, it } from 'bun:test';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { join } from 'node:path';

/**
 * The app ends a chat's process with a `shutdown` message and SIGTERM right after it. The signal came first and ended
 * the process at once, so what it does at its end was left out: the sandbox's folder in /tmp stayed (#1111).
 */

const WAIT_MS = 20_000;
let child: ChildProcessWithoutNullStreams | null = null;

afterEach(() => {
  child?.kill('SIGKILL');
  child = null;
});

// Windows has no SIGTERM: a process is ended there without being asked
it.skipIf(process.platform === 'win32')('shuts down by itself on SIGTERM instead of being ended', async () => {
  child = spawn(process.execPath, [join(import.meta.dir, 'index.ts')], { stdio: 'pipe' });
  // It answers a line that it cannot read once its reader and its handlers are there
  let output = '';
  child.stdout.on('data', data => { output += data; });
  child.stderr.on('data', data => { output += data; });
  const until = Date.now() + WAIT_MS;
  child.stdin.write('{"type":"init"\n');
  while (!output && Date.now() < until) await Bun.sleep(20);
  const ended = new Promise<{ code: number | null; signal: string | null }>(resolve => child!.once('exit', (code, signal) => resolve({ code, signal })));
  child.kill('SIGTERM');
  expect(await ended).toEqual({ code: 0, signal: null });
}, WAIT_MS + 5_000);
