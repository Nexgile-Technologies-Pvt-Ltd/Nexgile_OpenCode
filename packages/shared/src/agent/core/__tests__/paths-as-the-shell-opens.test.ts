/**
 * A command is judged by the file that it opens. The shell itself is asked here: each line runs for real, and what it printed must be the
 * file that the check found in it. On Windows this is Git Bash, where every drive is a folder of `/` and a path has more ways to be written.
 */
import { afterAll, describe, expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { getAlwaysAskMatch } from '../always-ask.ts';
import { getFolderScopeViolation, shellPaths, shellWordToPath } from '../folder-scope.ts';
import { shellPathArguments } from '../shell-path-arguments.ts';

const windows = process.platform === 'win32';
const gitBash = ['C:\\Program Files\\Git\\bin\\bash.exe'].find(existsSync);
const bash = windows ? gitBash : Bun.which('bash');

const root = realpathSync(mkdtempSync(join(tmpdir(), 'as-the-shell-')));
const work = join(root, 'work', 'shop');
const wiki = join(root, 'wiki', 'deep', 'docs');
for (const folder of [join(work, 'src'), wiki]) mkdirSync(folder, { recursive: true });
/** Each folder has a `key.txt` with its own name in it, so what a line prints says which one it opened. */
const FOLDERS = { root, 'work': join(root, 'work'), shop: work, src: join(work, 'src'), wiki: join(root, 'wiki'), deep: join(root, 'wiki', 'deep'), docs: wiki };
for (const [name, folder] of Object.entries(FOLDERS)) writeFileSync(join(folder, 'key.txt'), name);
let links = true;
try {
  symlinkSync(wiki, join(work, 'docs'), 'junction');
  symlinkSync(join('..', '..', '..', 'wiki', 'deep'), join(work, 'src', 'up'), 'dir');
  links = readFileSync(join(work, 'docs', 'key.txt'), 'utf8') === 'docs';
} catch {
  links = false;
}
afterAll(() => rmSync(root, { recursive: true, force: true }));

const slashes = (path: string) => path.replaceAll('\\', '/');
/** `C:\x` as Git Bash writes it below `/` */
const below = slashes(root).replace(/^([A-Za-z]):/, (_, drive: string) => `/${drive.toLowerCase()}`);
const up = (count: number) => Array.from({ length: count }, () => '..').join('/');
/** From `work` to `/`: one more on Windows, where the drive is a folder too */
const toTop = up(slashes(work).split('/').length - (windows ? 0 : 1));

const PLAIN = ['key.txt', './key.txt', '../key.txt', 'src/../key.txt', 'src/../../key.txt', 'src//..//../../key.txt', `${below}/key.txt`, `${below}/work/../key.txt`, `${toTop}${below}/key.txt`, `/usr/..${below}/key.txt`];
const PROC = [`/proc/self/root${below}/key.txt`, `/proc/self/root/usr/..${below}/wiki/key.txt`];
const LINUX = ['/proc/self/cwd/key.txt', '/proc/self/cwd/../key.txt', '/proc/thread-self/cwd/src/key.txt', `/proc/thread-self/root${below}/key.txt`];
const WINDOWS = [
  `/.${below}/key.txt`, `/proc/cygdrive${below}/key.txt`, `/proc/self/root/proc/cygdrive${below}/key.txt`, `${slashes(root)}/key.txt`, `${root}\\key.txt`, `${root.slice(2)}\\key.txt`, `//?/${slashes(root)}/key.txt`, `\\\\?\\${root}\\key.txt`,
  '..\\key.txt', 'src\\..\\..\\key.txt', below.toUpperCase().slice(0, 2) + below.slice(2) + '/key.txt',
];
const THROUGH_LINKS = ['docs/key.txt', 'docs/../key.txt', 'docs/../../key.txt', 'docs/../../../key.txt', 'docs/.././docs/../key.txt', 'src/up/key.txt', 'src/up/../key.txt', 'src/up/docs/../../key.txt', 'src/up/../../work/shop/docs/../key.txt'];

/** `WORD` is given beside the line: Git Bash reads a backslash among the words that start it in another way. */
const shell = (command: string, word = '') => {
  const run = spawnSync(bash!, ['-c', command], { cwd: work, env: { ...process.env, WORD: word }, encoding: 'utf8', input: '', timeout: 20_000 });
  return run.stdout.trim();
};
const nameOf = (path: string | null) => (path && existsSync(path) ? readFileSync(path, 'utf8') : '');

describe.skipIf(!bash)('the file that a command opens', () => {
  it.each([...PLAIN, ...(process.platform === 'darwin' ? [] : PROC), ...(process.platform === 'linux' ? LINUX : []), ...(windows ? WINDOWS : []), ...(links ? THROUGH_LINKS : [])])('%s', word => {
    const printed = shell('cat "$WORD"', word);
    expect(Object.keys(FOLDERS)).toContain(printed);
    expect(nameOf(shellWordToPath(word, work))).toBe(printed);
  });

  it.skipIf(!links)('goes with `cd` as the shell goes, and from there as the program does', () => {
    for (const line of ['cd docs && cat ./key.txt', 'cd docs && cat ../key.txt', 'cd docs/.. && cat ./key.txt', 'cd docs; cd ..; cat ./key.txt', 'cd -P docs/.. && cat ./key.txt', 'cd -P docs && cat ../key.txt', 'cd src/up/docs && cat ../../key.txt', 'pushd docs/../src > /dev/null && cat ./key.txt']) {
      const printed = shell(line);
      expect([line, Object.keys(FOLDERS).includes(printed)]).toEqual([line, true]);
      expect([line, nameOf(shellPaths(line, work).at(-1)!.path)]).toEqual([line, printed]);
    }
  });
});

describe.skipIf(!links)('a folder of the project that is a link to another place', () => {
  const see = (command: string) => getFolderScopeViolation('Bash', { command }, { workingDirectory: work, workspaceRootPath: work });

  it('brings nobody to the files beside that place without a question', () => {
    const notes = mkdtempSync(join(homedir(), 'as-the-shell-'));
    try {
      mkdirSync(join(notes, 'shared'));
      writeFileSync(join(notes, 'private.txt'), 'x');
      symlinkSync(join(notes, 'shared'), join(work, 'shared'), 'junction');
      for (const command of ['cat shared/../private.txt', 'grep -n x shared/../private.txt', 'cat < shared/../private.txt', 'cp shared/../private.txt a.txt', 'env -C shared/.. cat private.txt', 'head -3 "shared/../private.txt"']) {
        expect({ command, asks: see(command)?.access }).toEqual({ command, asks: 'read' });
      }
      expect(see('cat shared/../private.txt')).toMatchObject({ folder: notes, paths: [join(notes, 'private.txt')] });
      for (const command of ['echo x > shared/../private.txt', 'rm shared/../private.txt', 'tee shared/../private.txt']) expect({ command, asks: see(command)?.access }).toEqual({ command, asks: 'write' });
      expect(getAlwaysAskMatch('Bash', { command: 'rm shared/../private.txt' }, { workingDirectory: work })?.targets).toEqual([join(notes, 'private.txt')]);
      // The shell takes the word before `..` away, so this one stays in the project
      expect(see('cd shared/.. && cat key.txt')).toBeNull();
    } finally {
      rmSync(join(work, 'shared'), { force: true });
      rmSync(notes, { recursive: true, force: true });
    }
  });

  it('brings nobody to a file that is closed', () => {
    mkdirSync(join(work, 'closed', 'open'), { recursive: true });
    writeFileSync(join(work, 'closed', 'plan.txt'), 'x');
    symlinkSync(join(work, 'closed', 'open'), join(work, 'here'), 'junction');
    for (const command of ['cat here/../plan.txt', 'git -C here/.. show plan.txt', 'cat ~/../x; cat here/./../plan.txt']) {
      const named = shellPathArguments(command, work).map(({ path, cwd }) => (path.startsWith('~') ? path : join(path.startsWith(root) ? path : join(cwd, path))));
      expect({ command, named: named.includes(join(work, 'closed', 'plan.txt')) }).toEqual({ command, named: true });
    }
    // A word without a link on its way is named once, as it is written
    expect(shellPathArguments('cat src/../key.txt', work).map(({ path }) => path)).toEqual(['src/../key.txt']);
  });

  it('is the same file in the words of the line where the link makes no difference', () => {
    expect(shellWordToPath('src/../key.txt', work)).toBe(join(work, 'key.txt'));
    expect(shellWordToPath('docs/../docs/key.txt', work)).toBe(join(work, 'docs', 'key.txt'));
    expect(shellWordToPath('nothing/../key.txt', work)).toBe(join(work, 'key.txt'));
  });
});
