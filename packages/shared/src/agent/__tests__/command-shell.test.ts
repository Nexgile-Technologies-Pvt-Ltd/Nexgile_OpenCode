import { describe, expect, it } from 'bun:test';
import { commandShellOf, readsAlikeInEveryShell } from '../command-shell.ts';

describe('commandShellOf', () => {
  const of = (family: 'posix' | 'wsl' | 'powershell' | 'cmd', wrapBash: boolean, sandbox: boolean) => commandShellOf({ profile: { family }, wrapBash }, () => sandbox);

  it('is bash without a profile, and for every shell that reads as bash does', () => {
    expect(commandShellOf(undefined, () => false)).toBe('bash');
    expect(of('posix', true, false)).toBe('bash');
    expect(of('wsl', false, true)).toBe('bash');
  });

  it('is PowerShell only where nothing else can read the command', () => {
    expect(of('powershell', true, false)).toBe('powershell');
    expect(of('powershell', true, true)).toBe('powershell');
    expect(of('powershell', false, false)).toBe('powershell');
    // Pi: bash in the sandbox, PowerShell where no sandbox can be made
    expect(of('powershell', false, true)).toBe('other');
  });

  it('is not known for the Command Prompt', () => {
    for (const wrapBash of [true, false]) for (const sandbox of [true, false]) expect(of('cmd', wrapBash, sandbox)).toBe('other');
  });
});

describe('readsAlikeInEveryShell', () => {
  it.each(['git status', 'git log --oneline -5 | head -3', 'ls src && cat src/a.ts', 'rg foo ./src || git diff HEAD~1', 'npm ls'])('%s', line => {
    expect(readsAlikeInEveryShell(line)).toBe(true);
  });

  it.each([
    'echo "a"', "echo 'a'", 'echo $x', 'echo %x%', 'echo a^b', 'echo a\\b', 'echo `a`', 'echo (a)', 'echo {a}', 'echo @a', 'ls a,b', 'ls *', 'git log; git status', 'git log & git push',
    'git log > x', 'git log\ngit push', 'git log ||| cat', 'Get-Content x -OutVariable PATH', 'gc x -pv y', 'gc x -ov:y',
  ])('not %s', line => {
    expect(readsAlikeInEveryShell(line)).toBe(false);
  });
});
