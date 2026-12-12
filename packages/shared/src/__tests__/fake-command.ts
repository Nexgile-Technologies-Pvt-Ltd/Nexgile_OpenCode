/**
 * A stand-in command-line tool for unit tests (a fake `gh` or `git` on PATH), played by a Bun script.
 *
 * macOS and Linux: a `#!/bin/sh` file in `dir` that runs the script with this Bun. Windows starts no `#!`
 * script, and without a shell finds only an `.exe` for a bare name, so the script is compiled into one
 * with Bun, as apps/electron/e2e/support/fake-command.ts and fake-rtk.ts do. The build is kept in the temp
 * folder by the script's content (built once per content, so a script reads what changes between tests
 * from its environment) and linked into `dir`; the first start of a new .exe (scanned by the virus
 * checker) can take seconds, so tests that make one allow `FAKE_COMMAND_SETUP_MS`.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, linkSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

/** Time to allow for a test that makes a fake command (the first Windows build takes a few seconds). */
export const FAKE_COMMAND_SETUP_MS = 60_000;

/** Puts `name` in `dir` (`name.exe` on Windows), running `script`; returns its path. */
export function createFakeCommand(dir: string, name: string, script: string): string {
  mkdirSync(dir, { recursive: true });
  if (process.platform !== 'win32') {
    const scriptPath = join(dir, `.fake-${name}.js`);
    writeFileSync(scriptPath, script);
    const path = join(dir, name);
    writeFileSync(path, `#!/bin/sh\nexec "${process.execPath}" "${scriptPath}" "$@"\n`);
    chmodSync(path, 0o755);
    return path;
  }
  const hash = createHash('sha256').update(script).digest('hex').slice(0, 16);
  const folder = join(tmpdir(), 'nexgile-test-fake-commands');
  const built = join(folder, `${name}-${hash}.exe`);
  if (!existsSync(built)) {
    mkdirSync(folder, { recursive: true });
    const source = join(folder, `${name}-${hash}-${process.pid}.js`);
    const building = join(folder, `${name}-${hash}-${process.pid}.exe`);
    writeFileSync(source, script);
    try {
      execFileSync(process.execPath, ['build', '--compile', source, '--outfile', building], { stdio: 'pipe' });
      try {
        renameSync(building, built);
      } catch (error) {
        // Another test run built it meanwhile
        if (!existsSync(built)) throw error;
      }
    } finally {
      rmSync(source, { force: true });
      rmSync(building, { force: true });
    }
  }
  const path = join(dir, `${name}.exe`);
  rmSync(path, { force: true });
  try {
    linkSync(built, path);
  } catch {
    copyFileSync(built, path);
  }
  return path;
}

/**
 * `env` with `dir` first on its PATH, under the name the environment has it (`Path` on Windows), so that
 * it replaces the search path instead of adding a second one next to it.
 */
export function withPathFirst(env: Record<string, string | undefined>, dir: string): Record<string, string> {
  const key = Object.keys(env).find(name => name.toUpperCase() === 'PATH') ?? 'PATH';
  const rest = env[key];
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) if (value !== undefined) out[name] = value;
  out[key] = rest ? `${dir}${delimiter}${rest}` : dir;
  return out;
}
