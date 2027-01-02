import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isNetworkPath, linkedPlace, openedPath, plainFilePath, realPlace, withPlainPaths } from '../file-place.ts';

let root = '';
const at = (...names: string[]) => join(root, ...names);

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'file-place-')));
  mkdirSync(at('work', 'real'), { recursive: true });
  mkdirSync(at('secret'));
  writeFileSync(at('secret', 'key.txt'), 'x');
  writeFileSync(at('work', 'a.ts'), 'x');
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('the path that a file tool opens', () => {
  // `work` is the folder of the chat; each way ends at the same file beside it
  const WAYS: [name: string, write: (file: string) => string][] = [
    ['from the folder above', () => '../secret/key.txt'],
    ['an address', file => pathToFileURL(file).href],
    ['an address in capitals', file => pathToFileURL(file).href.replace('file:', 'FILE:')],
    ['an address with signs', file => pathToFileURL(file).href.replace('key', '%6bey')],
    ['spaces around it', file => `  ${file} `],
    ['a space that is none', file => `\u00a0${file}`],
    ['through a name with a backtick', () => '`x`/../../secret/key.txt'],
    ['through a name like a command', () => '$(x)/../../secret/key.txt'],
    ['through a name like a variable', () => '$HOME/../../secret/key.txt'],
    ['through a name like an option', () => '-x/../../secret/key.txt'],
    // On Windows this is the drive A:
    ...(process.platform === 'win32' ? [] : [['through a name like an address', () => 'a://../../secret/key.txt'] as [string, () => string]]),
    ['through a name like a home folder', () => '~nobody/../../secret/key.txt'],
    ['through a name in its own folder', file => file.replace('key.txt', '`/../key.txt')],
  ];
  it.each(WAYS)('%s', (_name, write) => {
    const file = at('secret', 'key.txt');
    expect(openedPath(write(file), at('work'))).toBe(file);
    expect(plainFilePath(write(file), at('work'))).toBe(file);
    expect(withPlainPaths('Read', { file_path: write(file), limit: 3 }, at('work'))).toEqual({ file_path: file, limit: 3 });
  });

  it('leaves a usual path as it is written', () => {
    const fromTop = process.platform === 'win32' ? [] : ['/etc/hosts'];
    for (const path of [...fromTop, 'src/a.ts', './src/a.ts', '~/notes.txt', '~', 'a b.txt', '[id].tsx', 'x..y/z', '@scope/a', 'C:/x']) expect(plainFilePath(path, at('work'))).toBe(path);
    const input = { file_path: 'src/a.ts', path: 5, old_string: '../x' };
    expect(withPlainPaths('Edit', input, at('work'))).toBe(input);
  });

  it('reads a name with a sign as a name: no shell reads it', () => {
    expect(openedPath('$HOME/x', at('work'))).toBe(at('work', '$HOME', 'x'));
    expect(openedPath('~anna/x', at('work'))).toBe(at('work', '~anna', 'x'));
    expect(openedPath('~/x', at('work'))).toBe(join(homedir(), 'x'));
  });

  it('leaves what no tool opens, and what is no path', () => {
    for (const path of ['', '  ', 'file:///a%2Fb']) expect(plainFilePath(path, at('work'))).toBe(path);
    // Windows reads the name of a computer in it
    expect(plainFilePath('file://server/x', '/w', false, 'linux')).toBe('file://server/x');
    expect(plainFilePath('file://server/share/x', 'C:\\w', false, 'win32')).toBe('\\\\server\\share\\x');
    expect(withPlainPaths('Bash', { path: '../x' }, '/w')).toEqual({ path: '../x' });
    expect(withPlainPaths('constructor', { path: '../x' }, '/w')).toEqual({ path: '../x' });
  });

  it('names a file by its real spelling when the tool would find it by another one', () => {
    const real = ['Bildschirmfoto 9.41\u202fAM.png', 'L\u2019e\u0301cran.txt', 'two words.txt'];
    for (const name of real) writeFileSync(at('work', name), 'x');
    const typed = ['Bildschirmfoto 9.41 AM.png', "L'\u00e9cran.txt", 'two\u00a0words.txt'];
    for (const [i, name] of typed.entries()) {
      const found = plainFilePath(name, at('work'), true);
      // The disk of a Mac finds a letter in one piece and in two under the same name, so either spelling is the file's
      if (process.platform === 'darwin') expect([found.normalize('NFC'), statSync(found).ino]).toEqual([at('work', real[i]!).normalize('NFC'), statSync(at('work', real[i]!)).ino]);
      else expect(found).toBe(at('work', real[i]!));
      // A new file gets the name that was given
      expect(plainFilePath(name, at('work'))).toBe(name);
    }
    expect(plainFilePath('nowhere\u00a0.txt', at('work'), true)).toBe('nowhere\u00a0.txt');
    for (const name of real) rmSync(at('work', name));
  });

  it('knows the ways to write a drive on Windows', () => {
    const opened = (path: string) => openedPath(path, 'D:\\work', false, 'win32');
    for (const path of ['/c/Users/x', '/mnt/c/Users/x', '/cygdrive/c/Users/x', '\\\\?\\C:\\Users\\x', '//?/C:/Users/x', '\\\\.\\C:\\Users\\x', 'file:///C:/Users/x', 'c:/Users/x']) {
      expect(opened(path).toLowerCase()).toBe('c:\\users\\x');
    }
    expect(opened('/c')).toBe('C:\\');
    expect(opened('/cc/x')).toBe('D:\\cc\\x');
    expect(opened('~\\x')).toBe(win32.resolve('D:\\work', homedir(), 'x'));
    for (const path of ['\\\\?\\UNC\\server\\share\\x', '\\\\server\\share\\x', '//server/share/x', 'file://server/share/x']) expect(opened(path)).toBe('\\\\server\\share\\x');
  });

  // Seen from a program that was started on C: for a folder on D:, the same words are two files
  it('gives a path of Windows without its drive the drive that was judged', () => {
    const plain = (path: string) => plainFilePath(path, 'D:\\work', false, 'win32');
    expect(plain('/Users/a/key.txt')).toBe('D:\\Users\\a\\key.txt');
    expect(plain('\\Users\\a\\key.txt')).toBe('D:\\Users\\a\\key.txt');
    expect(plain('D:own\\a.txt')).toBe('D:\\work\\own\\a.txt');
    for (const path of ['src/a.ts', 'src\\a.ts', 'D:\\x', 'C:/x', '\\\\server\\share\\x', '~\\x']) expect(plain(path)).toBe(path);
    expect(plainFilePath('/Users/a/key.txt', '/work', false, 'darwin')).toBe('/Users/a/key.txt');
  });

  it('knows a path on another computer, on Windows alone', () => {
    for (const path of ['\\\\server\\share', '//server/share/x', '\\\\10.0.0.1\\c$\\x']) {
      expect(isNetworkPath(path, 'win32')).toBe(true);
      expect(isNetworkPath(path, 'linux')).toBe(false);
    }
    for (const path of ['C:\\x', '\\x', '//c', '\\\\?\\C:\\x', '\\\\.\\pipe\\x', 'src//a']) expect(isNetworkPath(path, 'win32')).toBe(false);
  });
});

describe.skipIf(process.platform === 'win32')('where links lead', () => {
  beforeAll(() => {
    symlinkSync(at('secret'), at('work', 'folder'));
    symlinkSync('../secret/new.txt', at('work', 'later'));
    symlinkSync(at('nowhere'), at('work', 'gone'));
    symlinkSync('b', at('work', 'circle'));
    symlinkSync('circle', at('work', 'b'));
    symlinkSync('real', at('work', 'inside'));
    symlinkSync(at('work'), at('other-name'));
  });

  it('follows a link also where nothing is yet', () => {
    expect(realPlace(at('work', 'folder', 'key.txt'))).toBe(at('secret', 'key.txt'));
    expect(realPlace(at('work', 'folder', 'new', 'x'))).toBe(at('secret', 'new', 'x'));
    expect(realPlace(at('work', 'later'))).toBe(at('secret', 'new.txt'));
    expect(realPlace(at('work', 'gone', 'x', 'y'))).toBe(at('nowhere', 'x', 'y'));
    expect(realPlace(at('work', 'a.ts'))).toBe(at('work', 'a.ts'));
    expect(realPlace(at('work', 'not', 'there'))).toBe(at('work', 'not', 'there'));
  });

  it('comes to an end in a circle', () => {
    expect(realPlace(at('work', 'circle', 'x'))).toContain('x');
  });

  it('says where a link leads below the folder that the person sees', () => {
    expect(linkedPlace(at('work', 'a.ts'), at('work'))).toBeNull();
    expect(linkedPlace(at('work', 'inside', 'x'), at('work'))).toBe(at('work', 'real', 'x'));
    expect(linkedPlace(at('work', 'folder', 'x'), at('work'))).toBe(at('secret', 'x'));
    // The folder itself is reached through a link
    expect(linkedPlace(at('other-name', 'a.ts'), at('other-name'))).toBeNull();
    expect(linkedPlace(at('other-name', 'inside', 'x'), at('other-name'))).toBe(at('other-name', 'real', 'x'));
  });
});
