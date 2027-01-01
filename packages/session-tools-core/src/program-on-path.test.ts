import { describe, expect, it } from 'bun:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { commandOnPath, programOnPath, programsOnPath } from './program-on-path.ts';

const windows = (files: string[], env: NodeJS.ProcessEnv) => ({ platform: 'win32' as const, env, has: (path: string) => files.some(file => file.toLowerCase() === path.toLowerCase()) });

describe('where a program lies', () => {
  it('on Windows it is the one of PATH, whatever lies in the folder it works in', () => {
    const look = windows(['C:\\Git\\cmd\\git.exe', 'D:\\later\\git.exe', 'git.exe', '.\\git.exe'], { Path: '.;;bin;"C:\\Program Files\\x";C:\\Git\\cmd;D:\\later' });
    expect(programOnPath('git', look)).toBe('C:\\Git\\cmd\\git.exe');
    expect(programsOnPath('git', look)).toEqual(['C:\\Git\\cmd\\git.exe', 'D:\\later\\git.exe']);
  });

  it('a folder of PATH in quotes, and .com before .exe', () => {
    expect(programOnPath('git', windows(['C:\\Program Files\\x\\git.com', 'C:\\Program Files\\x\\git.exe'], { PATH: '"C:\\Program Files\\x"' }))).toBe('C:\\Program Files\\x\\git.com');
  });

  it('a script of that name is listed, and not started', () => {
    const look = windows(['C:\\npm\\bun', 'C:\\npm\\bun.cmd', 'C:\\b\\bun.exe'], { PATH: 'C:\\npm;C:\\b', PATHEXT: '.EXE;.CMD' });
    expect(programsOnPath('bun', look)).toEqual(['C:\\npm\\bun', 'C:\\npm\\bun.cmd', 'C:\\b\\bun.exe']);
    expect(programOnPath('bun', look)).toBe('C:\\b\\bun.exe');
    expect(programsOnPath('bash.exe', windows(['C:\\g\\bash.exe', 'C:\\g\\bash.exe.exe'], { PATH: 'C:\\g' }))).toEqual(['C:\\g\\bash.exe']);
  });

  it('a command that somebody wrote down can be a script, and a path stays a path', () => {
    const look = windows(['C:\\node\\npx', 'C:\\node\\npx.cmd', 'D:\\x\\npx.exe', 'npx.cmd', 'C:\\node\\tool.v2.exe'], { Path: 'C:\\node;D:\\x', PATHEXT: '.EXE;.CMD' });
    expect(commandOnPath('npx', look)).toBe('C:\\node\\npx.cmd');
    expect(commandOnPath('npx.cmd', look)).toBe('C:\\node\\npx.cmd');
    expect(commandOnPath('uvx', look)).toEndWith('\\System32\\not-installed\\uvx.exe');
    for (const path of ['.\\run.cmd', 'bin/run', 'C:\\x\\run.exe']) expect(commandOnPath(path, look)).toBe(path);
    expect(commandOnPath('npx', { platform: 'darwin' })).toBe('npx');
  });

  it('one that is not installed is never looked for by its name', () => {
    expect(programOnPath('git', windows(['git.exe'], { PATH: 'C:\\x', SystemRoot: 'E:\\Win' }))).toBe('E:\\Win\\System32\\not-installed\\git.exe');
    expect(programOnPath('git', windows([], {}))).toBe('C:\\Windows\\System32\\not-installed\\git.exe');
    expect(spawnSync(join(tmpdir(), 'not-installed', 'git.exe')).error).toMatchObject({ code: 'ENOENT' });
  });

  it.skipIf(process.platform !== 'win32')('a git.exe in the folder it works in is not the one that runs', () => {
    const folder = mkdtempSync(join(tmpdir(), 'on-path-'));
    try {
      copyFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'hostname.exe'), join(folder, 'git.exe'));
      expect(execFileSync(programOnPath('git'), ['--version'], { cwd: folder, encoding: 'utf8' })).toStartWith('git version');
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('elsewhere the name stays, and the list is what `which` says', () => {
    expect(programOnPath('git', { platform: 'linux' })).toBe('git');
    if (process.platform === 'win32') return;
    const base = mkdtempSync(join(tmpdir(), 'on-path-'));
    try {
      for (const name of ['a', 'b', 'c']) mkdirSync(join(base, name));
      writeFileSync(join(base, 'a/tool'), 'no program');
      for (const name of ['b', 'c']) {
        writeFileSync(join(base, name, 'tool'), '#!/bin/sh\n');
        chmodSync(join(base, name, 'tool'), 0o755);
      }
      mkdirSync(join(base, 'a/folder'));
      const env = { PATH: `:${['a', 'b', 'c'].map(name => join(base, name)).join(':')}` };
      expect(programsOnPath('tool', { env })).toEqual([join(base, 'b/tool'), join(base, 'c/tool')]);
      expect(programsOnPath('folder', { env })).toEqual([]);
      expect(programsOnPath('sh')[0]).toBe(execFileSync('which', ['sh'], { encoding: 'utf8' }).trim());
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});

/** Those that are called on other systems alone. */
const NEVER_ON_WINDOWS = ['cp', 'ps', 'sh'];

it('no file of the app starts a program by its name alone, or asks `where`', () => {
  const root = join(import.meta.dir, '../../..');
  const found: string[] = [];
  for (const place of ['packages/shared/src', 'packages/server-core/src', 'packages/session-tools-core/src', 'packages/pi-agent-server/src', 'apps/electron/src', 'apps/terminal/src']) {
    for (const file of new Bun.Glob('**/*.{ts,tsx}').scanSync(join(root, place))) {
      const path = `${place}/${file.replaceAll('\\', '/')}`;
      if (/\.test\.|\.test-support\.|__tests__|__fixtures__|program-on-path\.ts$/.test(path)) continue;
      const text = readFileSync(join(root, path), 'utf8');
      const named = [...text.matchAll(/\b(?:execFile|execFileSync|spawn|spawnSync)\(\s*'([\w.-]+)'/g)].map(match => match[1]!).filter(name => !NEVER_ON_WINDOWS.includes(name));
      if (named.length || /\bexecSync\(\s*['"`](?:git|gh|where|powershell|reg|taskkill|tasklist)\b|\? 'where' : 'which'/.test(text)) found.push(`${path} ${named.join(' ')}`);
    }
  }
  expect(found).toEqual([]);
});
