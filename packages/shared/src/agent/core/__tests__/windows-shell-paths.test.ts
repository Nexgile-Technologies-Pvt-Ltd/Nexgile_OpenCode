/**
 * Windows QA run (10 Nov 2026), items 4, 5 and 8:
 * - `2>/dev/null` was read as a write to `C:\dev\null` outside the connected folders,
 * - Git Bash drive paths (`/c/NexgileQA/project`) were read as `C:\c\NexgileQA\project`,
 * - `rm "C:\NexgileQA\project\test.js"` was shown as deleting `C:\NexgileQA\project<tab>est.js`.
 *
 * The Windows path logic takes the platform as a parameter, so it runs here on any OS.
 */
import { describe, expect, it } from 'bun:test';
import { homedir } from 'node:os';
import { resolve, win32 } from 'node:path';
import { bashQuoteRemoval, parseBash } from '../../bash-parse.ts';
import { getAlwaysAskMatch } from '../always-ask.ts';
import { getFolderScopeViolation, shellPaths, shellWordToPath } from '../folder-scope.ts';
import { shellPathArguments } from '../shell-path-arguments.ts';
import { collectShellCommands, isDeviceTarget, shellPathFrom, shellPathToNative } from '../shell-commands.ts';

const argvOf = (command: string) => collectShellCommands(command).map(c => c.argv);
const paths = (...args: Parameters<typeof shellPathArguments>) => shellPathArguments(...args).map(p => p.path);

describe('shell words keep their backslashes (item 8)', () => {
  it('double, single and unquoted words follow bash, not JavaScript escapes', () => {
    expect(argvOf(String.raw`rm "C:\NexgileQA\project\test.js"`)).toEqual([['rm', String.raw`C:\NexgileQA\project\test.js`]]);
    expect(argvOf(String.raw`rm 'C:\new\test.js'`)).toEqual([['rm', String.raw`C:\new\test.js`]]);
    // Unquoted, bash removes the backslash and keeps the next character
    expect(argvOf(String.raw`rm C:\\a\\test.js a\ b`)).toEqual([['rm', String.raw`C:\a\test.js`, 'a b']]);
    expect(argvOf(String.raw`echo "x\"y" "a\$b" "c\d"`)).toEqual([['echo', 'x"y', 'a$b', String.raw`c\d`]]);
  });

  it('commands inside $(...) and backticks are read from their own text', () => {
    expect(argvOf(String.raw`echo $(rm 'C:\tmp\x') ` + '`rm "D:\\n.txt"`')).toEqual([
      ['echo', String.raw`$(rm 'C:\tmp\x')`, '`rm "D:\\n.txt"`'],
      ['rm', String.raw`C:\tmp\x`],
      ['rm', String.raw`D:\n.txt`],
    ]);
  });

  it('an emoji before a word does not move the word (#1110)', () => {
    expect(argvOf(`rm 'a-💳.md' '../other/keep.txt' b`)).toEqual([['rm', 'a-💳.md', '../other/keep.txt', 'b']]);
    expect(argvOf(`echo "💳👩‍💻" > log; rm -rf ../x`)).toEqual([['echo', '💳👩‍💻'], ['rm', '-rf', '../x']]);
    expect(argvOf('echo "💳 $(rm \'../y\') z" 💳`rm "D:\\n.txt"`').slice(1)).toEqual([['rm', '../y'], ['rm', String.raw`D:\n.txt`]]);
    // What a line deletes is asked for, and what it reads outside the folders is seen, also after an emoji
    expect(getAlwaysAskMatch('Bash', { command: `echo '💳 done' && rm -rf docs` }, { workingDirectory: '/work/shop' })).toMatchObject({
      kind: 'deletion', targets: [resolve('/work/shop', 'docs')],
    });
    expect(shellPaths(`echo 💳; cat ../../secret`, '/work/shop').map(p => p.path)).toContain(resolve('/secret'));
  });

  it('the fallback tokenizer (input bash-parser rejects) removes quotes like bash', () => {
    // bash-parser cannot parse $'...'; the fallback still keeps Windows backslashes in quotes
    const argv = argvOf(String.raw`printf $'x' ; rm "C:\NexgileQA\test.js" 'C:\b\t.js'`);
    expect(argv.at(-1)).toEqual(['rm', String.raw`C:\NexgileQA\test.js`, String.raw`C:\b\t.js`]);
  });

  it('bashQuoteRemoval covers the quoting forms', () => {
    expect(bashQuoteRemoval(String.raw`'a\tb'`)).toBe(String.raw`a\tb`);
    expect(bashQuoteRemoval(String.raw`"a\tb\\c\"d"`)).toBe(String.raw`a\tb\c"d`);
    expect(bashQuoteRemoval(String.raw`$'a\tb\'c'`)).toBe("a\tb'c");
    expect(bashQuoteRemoval(String.raw`pre"mid"'end'\x`)).toBe('premidendx');
    expect(bashQuoteRemoval('a\\\nb')).toBe('ab');
  });

  it('parseBash keeps the AST shape (no loc) for other callers', () => {
    const ast = parseBash('ls -la') as { commands: Array<{ name: { text: string; loc?: unknown } }> };
    expect(ast.commands[0]!.name.text).toBe('ls');
    expect(ast.commands[0]!.name.loc).toBeUndefined();
  });

  it('the deletion prompt names the real file', () => {
    // This API uses the host's path rules; /w is a drive alias on Windows.
    const target = process.platform === 'win32' ? String.raw`C:\NexgileQA\project\test.js` : String.raw`/w/te\test.js`;
    const folder = process.platform === 'win32' ? String.raw`C:\NexgileQA\project` : '/w';
    const match = getAlwaysAskMatch('Bash', { command: `rm "${target}"` }, { workingDirectory: folder, workspaceRootPath: folder });
    expect(match?.kind).toBe('deletion');
    expect(match?.description).toBe(`Permanently deletes ${target}`);
    expect(match?.description).not.toContain('\t');
  });

  it('.nexgileignore checks see the real path, not one with a tab in it', () => {
    // On Windows `secret\token.txt` is secret/token.txt; the old parsing made it `secret<tab>oken.txt`
    expect(paths(String.raw`cat "secret\token.txt"`, '/w')).toEqual([String.raw`secret\token.txt`]);
  });
});

describe('device targets are never folders (item 4)', () => {
  it('knows the usual devices', () => {
    for (const word of ['/dev/null', '/dev/stderr', '/dev/stdout', '/dev/tty', '/dev/fd/3', 'nul', 'NUL']) expect(isDeviceTarget(word)).toBe(true);
    expect(isDeviceTarget('/dev/sda')).toBe(false);
    expect(isDeviceTarget('null')).toBe(false);
  });

  it('`2>/dev/null` on Windows is not a write to C:\\dev\\null', () => {
    const paths = shellPaths(String.raw`ls C:/NexgileQA/project 2>/dev/null; cat C:/NexgileQA/project/a.txt 2>/dev/null`, String.raw`C:\NexgileQA\project`, 'win32');
    expect(paths.map(p => p.path)).toEqual([String.raw`C:\NexgileQA\project`, String.raw`C:\NexgileQA\project\a.txt`]);
    expect(paths.some(p => p.access === 'write')).toBe(false);
    expect(shellWordToPath('/dev/null', String.raw`C:\x`, 'win32')).toBeNull();
    expect(shellWordToPath('NUL', String.raw`C:\x`, 'win32')).toBeNull();
  });
});

describe('Git Bash paths on Windows (item 5)', () => {
  it('converts drive and /tmp paths', () => {
    expect(shellPathToNative('/c/NexgileQA/project', 'win32')).toBe(String.raw`C:\NexgileQA\project`);
    expect(shellPathToNative('/d', 'win32')).toBe('D:\\');
    expect(shellPathToNative('/cygdrive/e/x/y', 'win32')).toBe(String.raw`E:\x\y`);
    expect(shellPathToNative('/tmp/build.log', 'win32', String.raw`C:\Users\q\AppData\Local\Temp`)).toBe(String.raw`C:\Users\q\AppData\Local\Temp\build.log`);
    // Not drive paths: longer first segments, and every path on other systems
    expect(shellPathToNative('/cd/x', 'win32')).toBe('/cd/x');
    expect(shellPathToNative('/c/x', 'linux')).toBe('/c/x');
    expect(shellPathToNative('/c/x', 'darwin')).toBe('/c/x');
  });

  it('reads every way to a drive as Git Bash does, also past the top of another one', () => {
    for (const word of ['/c/Users/a', '/./c/Users/a', '/usr/../c/Users/a', '/d/../c/Users/a', '/tmp/../c/Users/a', '/c/x/../Users/a', '/proc/cygdrive/c/Users/a', '/proc/self/root/c/Users/a', '/proc/12/root/proc/cygdrive/c/Users/a', '/usr\\..\\c\\Users\\a']) {
      expect([word, shellPathToNative(word, 'win32')]).toEqual([word, String.raw`C:\Users\a`]);
    }
    const from = (base: string, word: string) => shellPathFrom(base, word, 'win32');
    const work = String.raw`D:\work\shop`;
    for (const word of ['../../../c/Users/a', 'src/../../../../c/Users/a', '..\\..\\..\\c\\Users\\a', '/c/Users/a', 'C:/Users/a', 'C:\\Users\\a']) expect([word, from(work, word)]).toEqual([word, String.raw`C:\Users\a`]);
    // Without a drive it is the one where the line runs, whatever drive the app was started on
    for (const [word, at] of [['/', 'D:\\'], ['/opt/x', String.raw`D:\opt\x`], ['../../..', 'D:\\'], ['../x', String.raw`D:\work\x`], ['src/a.ts', String.raw`D:\work\shop\src\a.ts`], ['.', work], ['D:x', String.raw`D:\work\shop\x`]]) expect([word, from(work, word!)]).toEqual([word, at!]);
    expect(from(String.raw`\\server\share\x`, '../y')).toBe(String.raw`\\server\share\y`);
    expect(shellPathFrom('/home/u/p', '../../../c/x', 'linux')).toBe('/c/x');
    expect(shellPathFrom('/home/u/p', String.raw`a\..\b`, 'darwin')).toBe(String.raw`/home/u/p/a\..\b`);
  });

  it('asks for the files of the person by each of them', () => {
    const home = homedir().replaceAll('\\', '/').replace(/^[A-Za-z]:/, '');
    for (const word of ['/c', '/usr/../c', '/proc/cygdrive/c', '../../../../c']) {
      expect(shellPaths(`cat ${word}${home}/.ssh/id_rsa`, String.raw`C:\work\a\b`, 'win32').map(p => p.path)).toEqual([win32.resolve('C:\\', `${home.slice(1)}/.ssh/id_rsa`)]);
    }
  });

  it('`cd /c/NexgileQA/project && find .` stays inside the project', () => {
    const paths = shellPaths('cd /c/NexgileQA/project && find . -name "*.ts"', String.raw`C:\NexgileQA\project`, 'win32');
    expect([...new Set(paths.map(p => p.path))]).toEqual([String.raw`C:\NexgileQA\project`]);
    expect(shellWordToPath('/c/Windows/System32', String.raw`C:\NexgileQA\project`, 'win32')).toBe(String.raw`C:\Windows\System32`);
  });

  it('a deletion prompt shows the Windows path', () => {
    if (process.platform !== 'win32') return; // always-ask resolves with the host's path rules
    const match = getAlwaysAskMatch('Bash', { command: 'rm /c/NexgileQA/project/test.js' }, { workingDirectory: String.raw`C:\NexgileQA\project`, workspaceRootPath: String.raw`C:\ws` });
    expect(match?.description).toBe(String.raw`Permanently deletes C:\NexgileQA\project\test.js`);
  });

  it('POSIX paths are unchanged on Linux and macOS', () => {
    expect(shellPaths('ls /c/x 2>/dev/null', '/home/u/p', 'linux').map(p => p.path)).toEqual(['/c/x']);
  });
});

describe('cd follows the folder instead of counting as a write (F6)', () => {
  it('reads the folder and resolves later relative paths inside it', () => {
    expect(shellPaths('cd /c/NexgileQA/project && ls', String.raw`C:\NexgileQA\project`, 'win32')).toEqual([
      { path: String.raw`C:\NexgileQA\project`, access: 'read' },
    ]);
    expect(shellPaths('cd /etc && echo x > hosts.bak', '/home/u/p', 'linux')).toEqual([
      { path: '/etc', access: 'read' },
      { path: '/etc/hosts.bak', access: 'write' },
    ]);
    expect(shellPaths('cd src && cp a.ts ../out/a.ts', '/home/u/p', 'linux')).toEqual([
      { path: '/home/u/p/src', access: 'read' },
      { path: '/home/u/p/out/a.ts', access: 'write' },
    ]);
    expect(shellPaths('pushd /tmp/x && touch y/z', '/home/u/p', 'linux').map(p => p.path)).toEqual(['/tmp/x', '/tmp/x/y/z']);
  });

  it('a folder outside the home folder is a read, so system folders need no prompt', () => {
    const windows = process.platform === 'win32';
    const target = windows ? String.raw`C:\Windows\System32` : '/usr/share';
    const context = windows
      ? { workingDirectory: String.raw`C:\Users\qa\project`, workspaceRootPath: String.raw`C:\Users\qa\workspace` }
      : { workingDirectory: '/home/u/p', workspaceRootPath: '/home/u/ws' };
    expect(getFolderScopeViolation('Bash', { command: `cd "${target}" && ls` }, context)).toBeNull();
    const violation = getFolderScopeViolation('Bash', { command: `cd "${target}" && echo x > note.txt` }, context);
    expect(violation).toMatchObject({ access: 'write', paths: [windows ? String.raw`C:\Windows\System32\note.txt` : '/usr/share/note.txt'] });
  });
});

describe('commands that write nothing their words name (found in the app, Auto mode)', () => {
  // Asked as "Writes outside the connected folders (C:\n, C:\)" for a read-only line
  const line = String.raw`echo "HOME: $HOME"; echo "PATH entries: $(echo "$PATH" | tr ':' '\n' | grep -v '^$' | wc -l)"; echo "Now: $(date)"; echo "--- C: drive ---"; df -h /c 2>/dev/null || df -h "C:" 2>/dev/null`;
  const base = String.raw`C:\Users\qa\.nexgile\workspaces\ws\sessions\s1`;

  it("reads `df /c` as the read it is, and `tr`'s '\\n' as no path at all", () => {
    expect(shellPaths(line, base, 'win32')).toEqual([{ path: 'C:\\', access: 'read' }]);
    expect(shellPaths(String.raw`tr '\t' '\n' < notes.txt`, '/home/u/p', 'linux')).toEqual([{ path: '/home/u/p/notes.txt', access: 'read' }]);
  });

  it('asks nothing for that line on this machine: a drive or system folder outside the home folder stays readable', () => {
    const windows = process.platform === 'win32';
    const context = windows
      ? { workingDirectory: base, workspaceRootPath: String.raw`C:\Users\qa\.nexgile\workspaces\ws` }
      : { workingDirectory: '/home/u/ws/sessions/s1', workspaceRootPath: '/home/u/ws' };
    const command = windows ? line : line.replace('df -h /c', 'df -h /');
    expect(getFolderScopeViolation('Bash', { command }, context)).toBeNull();
  });

  // A thread on a real Windows computer waited for somebody: "Writes outside the connected folders (D:\d, D:\c)"
  it('a switch of a Windows program is no folder, and what the program is given still counts', () => {
    const of = (command: string, platform: NodeJS.Platform = 'win32') => shellPaths(command, String.raw`D:\p`, platform).map(({ path }) => path)
    for (const quiet of ['cmd.exe //d //c "total.cmd 3"', 'cmd /d /s /c dir', 'cmd //d/e:on/c dir', 'tasklist //NH //FI "IMAGENAME eq node.exe"', 'C:/Windows/System32/cmd.exe //c ver']) expect([quiet, of(quiet)]).toEqual([quiet, []])
    // as the agent's instructions write it: a file of its own folder, which asks nobody
    expect(of(String.raw`cmd.exe //c '.\build.cmd'`)).toEqual([String.raw`D:\p\build.cmd`])
    expect(of('cmd //c type C:/secret/a.txt')).toContain(String.raw`C:\secret\a.txt`)
    expect(of('xcopy //E //I src /c/out')).toEqual([String.raw`C:\out`])
    expect(of('cmd //c "echo x" > /c/out.txt')).toEqual([String.raw`C:\out.txt`])
    // Of any other program it is the folder that the program gets, and elsewhere there is no such program
    expect(of('node write.js //data')).toHaveLength(1)
    expect(of('icacls /c')).toEqual(['C:\\'])
    expect(of('cmd /c dir', 'linux')).toEqual(['/c'])
  });

  it('still counts the words of commands that can write them', () => {
    expect(shellPaths('sort -o /c/out.txt in.txt', String.raw`C:\p`, 'win32')).toContainEqual({ path: 'C:\\out.txt', access: 'write' });
    expect(shellPaths('uniq in.txt /c/out.txt', String.raw`C:\p`, 'win32')).toContainEqual({ path: 'C:\\out.txt', access: 'write' });
    expect(shellPaths('tee /c/log.txt', String.raw`C:\p`, 'win32')).toEqual([{ path: 'C:\\log.txt', access: 'write' }]);
  });
});

describe('protected paths written with backslashes (F7)', () => {
  it('keeps the redirect target intact', () => {
    const [cmd] = collectShellCommands(String.raw`echo x > "C:\Users\Administrator\.nexgile\trusted-folders.json"`);
    expect(cmd!.redirects).toEqual([{ op: '>', target: String.raw`C:\Users\Administrator\.nexgile\trusted-folders.json` }]);
  });
});

describe('.nexgileignore sees Windows shell paths (F1)', () => {
  it('converts Git Bash paths and keeps backslash paths', () => {
    expect(paths('cat /c/NexgileQA/project/secret/key.txt', String.raw`C:\NexgileQA\project`, 'win32')).toEqual([String.raw`C:\NexgileQA\project\secret\key.txt`]);
    expect(paths(String.raw`cat "C:\NexgileQA\project\secret\token.txt"`, String.raw`C:\NexgileQA\project`, 'win32')).toEqual([String.raw`C:\NexgileQA\project\secret\token.txt`]);
    expect(paths('cat /c/x/key.txt', '/home/u', 'linux')).toEqual(['/c/x/key.txt']);
  });
});
