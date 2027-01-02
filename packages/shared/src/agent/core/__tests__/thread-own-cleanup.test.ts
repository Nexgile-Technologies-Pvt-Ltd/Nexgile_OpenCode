/**
 * #347: a thread deletes what it made itself (build output and scratch files in its own worktree,
 * its own files in the OS temp folder) without an ask; anything else still asks.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { threadOwnCleanup } from '../thread-own-cleanup.ts';
import { installFolders } from '../../../sandbox/tool-folders.ts';
import { cleanupModeState, initializeModeState } from '../../mode-manager.ts';
import { runPreToolUseChecks, type PreToolUseInput } from '../pre-tool-use.ts';
import { permissionsConfigCache } from '../../permissions-config.ts';
import { setThreadApprovals, setThreadReportCallbacks } from '../../session-scoped-tool-callback-registry.ts';
import { addTrustedFolder, removeTrustedFolder } from '../../../config/trusted-folders.ts';

let worktree: string;
let outside: string;
let configDir: string;
let since: number;
const originalConfigDir = process.env.NEXGILE_CONFIG_DIR;

function git(...args: string[]): void {
  execFileSync('git', ['-C', worktree, ...args], { stdio: 'ignore' });
}

beforeEach(() => {
  since = Date.now() - 1_000;
  worktree = realpathSync(mkdtempSync(join(tmpdir(), 'own-cleanup-worktree-')));
  outside = realpathSync(mkdtempSync(join(tmpdir(), 'own-cleanup-outside-')));
  configDir = realpathSync(mkdtempSync(join(tmpdir(), 'own-cleanup-config-')));
  git('init', '-q');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  mkdirSync(join(worktree, 'src'));
  writeFileSync(join(worktree, 'src', 'main.go'), 'package main\n');
  writeFileSync(join(worktree, 'README.md'), '# app\n');
  git('add', '.');
  git('commit', '-qm', 'base');
  // Made by the thread since: build output and a scratch file.
  mkdirSync(join(worktree, 'bin'));
  writeFileSync(join(worktree, 'bin', 'app'), 'binary');
  writeFileSync(join(worktree, 'src', 'scratch.txt'), 'notes');
});

afterEach(() => {
  for (const dir of [worktree, outside, configDir]) rmSync(dir, { recursive: true, force: true });
});

const ctx = (workingDirectory = worktree) => ({ workingDirectory, protectedFolders: [configDir] });
// A path as a command line names it: quoted, since a Windows path's backslashes are escapes to the shell (unquoted,
// C:\Users\... read as the relative C:Users...), and a link's target that exists on every OS (DSK-06)
const q = (path: string) => `'${path}'`;
const ELSEWHERE = process.platform === 'win32' ? homedir() : '/etc';
const link = (target: string, path: string) => symlinkSync(target, path, process.platform === 'win32' ? 'junction' : undefined);
const grant = () => ({ worktree, since });

describe('threadOwnCleanup: files in its own worktree', () => {
  it('deletes build output and scratch files git does not track', () => {
    expect(threadOwnCleanup('rm -rf bin', grant(), ctx())).toBe(true);
    expect(threadOwnCleanup('rm bin/app src/scratch.txt', grant(), ctx())).toBe(true);
    expect(threadOwnCleanup(`rm -f ${q(join(worktree, 'bin', 'app'))}`, grant(), ctx('/'))).toBe(true);
    // Already gone: nothing to lose.
    expect(threadOwnCleanup('rm -f coverage.out', grant(), ctx())).toBe(true);
  });

  it('asks for a folder holding a tracked file, its root and .git', () => {
    expect(threadOwnCleanup('rm -rf src', grant(), ctx())).toBe(false);
    expect(threadOwnCleanup('rm -rf .', grant(), ctx())).toBe(false);
    expect(threadOwnCleanup(`rm -rf ${q(worktree)}`, grant(), ctx('/'))).toBe(false);
    expect(threadOwnCleanup('rm -rf .git', grant(), ctx())).toBe(false);
    expect(threadOwnCleanup('rm -rf bin src', grant(), ctx())).toBe(false);
  });

  it('deletes one tracked file that is as the last commit has it: git keeps it (#1111)', () => {
    for (const command of ['rm README.md', 'git rm README.md', 'rm -f src/main.go README.md bin/app', `cd ${q(worktree)} && rm src/main.go`]) {
      expect([command, threadOwnCleanup(command, grant(), ctx())]).toEqual([command, true]);
    }
  });

  it('asks for a tracked file with changes that no commit has', () => {
    writeFileSync(join(worktree, 'README.md'), '# app\nmore\n');
    expect(threadOwnCleanup('rm README.md', grant(), ctx())).toBe(false);
    // Staged only: the last commit does not have it
    git('add', 'README.md');
    expect(threadOwnCleanup('rm README.md', grant(), ctx())).toBe(false);
    git('commit', '-qm', 'more');
    expect(threadOwnCleanup('rm README.md', grant(), ctx())).toBe(true);
    // Added and never committed: git's last commit has no copy
    writeFileSync(join(worktree, 'new.txt'), 'one');
    git('add', 'new.txt');
    expect(threadOwnCleanup('rm new.txt', grant(), ctx())).toBe(false);
  }, 20_000);

  it('asks for a tracked file whose changes git was told not to show', () => {
    git('update-index', '--assume-unchanged', 'README.md');
    writeFileSync(join(worktree, 'README.md'), '# hidden change\n');
    expect(threadOwnCleanup('rm README.md', grant(), ctx())).toBe(false);
    git('update-index', '--no-assume-unchanged', 'README.md');
    git('update-index', '--skip-worktree', 'README.md');
    expect(threadOwnCleanup('rm README.md', grant(), ctx())).toBe(false);
  }, 20_000);

  it.skipIf(process.platform === 'win32')('asks when what git wrote is lost on the way, and only that git ended well is known', () => {
    writeFileSync(join(outside, 'git'), `#!/bin/sh\n'${Bun.which('git')}' "$@" > /dev/null\n`, { mode: 0o755 });
    writeFileSync(join(worktree, 'README.md'), '# app\nmore\n');
    const path = process.env.PATH;
    try {
      process.env.PATH = `${outside}:${path}`;
      const own = (command: string) => [command, threadOwnCleanup(command, grant(), ctx())];
      expect(['rm -rf src', 'rm README.md', 'rm src/main.go', 'rm -rf bin'].map(own)).toEqual([['rm -rf src', false], ['rm README.md', false], ['rm src/main.go', false], ['rm -rf bin', true]]);
    } finally {
      process.env.PATH = path;
    }
  }, 20_000);

  it('asks when the line does not name its files, or runs as another user', () => {
    for (const command of ['rm -rf bin/*', 'rm -rf $OUT', 'rm -rf `pwd`/bin', 'git clean -fdx', 'echo bin | xargs rm -rf', 'sudo rm -rf bin', 'rm -rf ~/bin']) {
      expect({ command, own: threadOwnCleanup(command, grant(), ctx()) }).toEqual({ command, own: false });
    }
  });

  it('asks when the line deletes more than its first path', () => {
    const own = (command: string) => ({ command, own: threadOwnCleanup(command, grant(), ctx()) });
    for (const command of ['find bin -delete', 'find bin -name "*.o" -exec rm {} +', 'find bin src/scratch.txt -delete', 'nice rm -rf bin', 'git rm -rf bin', 'mv src/main.go kept.go; rm -rf bin']) expect(own(command)).toEqual({ command, own: true });
    for (const command of [`find bin ${q(ELSEWHERE)} -delete`, `find bin ${q(ELSEWHERE)} -exec rm -rf {} +`, `find -D tree bin ${q(ELSEWHERE)} -delete`, `find ${q(ELSEWHERE)} -exec nice rm {} \\; ; rm -rf bin`, 'find bin src -delete',
      // A link below it leads elsewhere, and a file may name the folders
      'find -L bin -delete', 'find bin -follow -delete', 'find bin -files0-from list -delete', `find bin -exec rm -rf {} ${q(ELSEWHERE)} \\;`, 'find bin -exec rm -rf {}/../src \\;', 'find bin -execdir rm app \\;',
      `git -C ${q(ELSEWHERE)} rm -rf bin`, `git --work-tree=${ELSEWHERE} rm -rf bin`, "git rm -rf ':!bin'", "git rm -rf ':/src'", `env -C ${q(ELSEWHERE)} rm -rf bin`, 'env -C src rm -rf main.go',
      // What the other shells make of a word, and another person's home
      'rm -rf bin,src', 'rd /s /q bin,src', 'rm @list', 'rd /s /q %USERPROFILE%', 'rd /s /q !HOME!', 'rm -rf ~root/x', 'rm -rf .GIT', 'rm -rf bin -- src',
      // What was not there when the check looked
      `mv ${q(ELSEWHERE)} bin/kept; rm -rf bin`, 'mv src bin/ && rm -rf bin', 'mv -t bin src; rm -rf bin/src', `ln -s ${q(ELSEWHERE)} way; rm -rf way/x`, `ln -s ${q(ELSEWHERE)} bin/way && rm -rf bin/way/x`, 'mv src "$X"; rm -rf bin',
      `T=$(mktemp -d); mv src "$T"; rm -rf "$T"`, 'T=$(mktemp -d); cd "$T" && mv ../x . ; rm -rf "$T"'].filter((command) => process.platform !== 'win32' || !command.includes('--work-tree='))) expect(own(command)).toEqual({ command, own: false });
  });

  it('asks for a link, even one inside the worktree', () => {
    link(ELSEWHERE, join(worktree, 'link'));
    expect(threadOwnCleanup('rm -rf link', grant(), ctx())).toBe(false);
    expect(threadOwnCleanup('rm -rf link/hosts', grant(), ctx())).toBe(false);
  });

  it('reads a relative path from every folder the line changes to, and asks for one it cannot follow', () => {
    expect(threadOwnCleanup(`cd ${q(worktree)} && rm -rf bin`, grant(), ctx())).toBe(true);
    expect(threadOwnCleanup('cd /etc && rm -rf bin', grant(), ctx())).toBe(false);
    // A temp folder of before the thread: its bin is not the thread's.
    mkdirSync(join(outside, 'bin'));
    expect(threadOwnCleanup(`cd ${q(outside)} && rm -rf bin`, { worktree, since: Date.now() + 60_000 }, ctx())).toBe(false);
    expect(threadOwnCleanup('cd src && rm scratch.txt', grant(), ctx())).toBe(false);
    expect(threadOwnCleanup('cd - && rm -rf bin', grant(), ctx())).toBe(false);
  });

  it('asks for anything outside the worktree that is not a temp file of its own', () => {
    expect(threadOwnCleanup('rm -rf /etc/hosts', grant(), ctx())).toBe(false);
    expect(threadOwnCleanup(`rm -rf ${q(join(homedir(), 'nexgile-own-cleanup-missing'))}`, grant(), ctx())).toBe(false);
    expect(threadOwnCleanup('rm -rf ../../usr', grant(), ctx())).toBe(false);
  });
});

describe('threadOwnCleanup: its own files in the temp folder', () => {
  it('deletes a file or folder made since the thread was', () => {
    const dir = join(outside, 'scratch');
    mkdirSync(dir);
    writeFileSync(join(dir, 'script.py'), 'print(1)');
    expect(threadOwnCleanup(`rm ${q(join(dir, 'script.py'))}`, grant(), ctx())).toBe(true);
    expect(threadOwnCleanup(`rm -rf ${q(dir)}`, grant(), ctx())).toBe(true);
    expect(threadOwnCleanup(`rm -rf ${q(join(outside, 'gone'))}`, grant(), ctx())).toBe(true);
  });

  it('deletes what a * in the last part of the path matches there, when all of it is its own (#1111)', () => {
    for (const name of ['epg1', 'epg2']) mkdirSync(join(outside, name));
    writeFileSync(join(outside, 'epg1', 'PG_VERSION'), '14');
    // As a shell writes it, also on Windows
    const glob = (pattern: string) => q(join(outside, pattern).replaceAll('\\', '/'));
    expect(threadOwnCleanup(`df -h; rm -rf ${glob('epg*')}; df -h`, grant(), ctx())).toBe(true);
    expect(threadOwnCleanup(`rm -rf ${glob('epg?')} ${glob('none-*')}`, grant(), ctx())).toBe(true);
    // One of them is a link, or was there before the thread
    link(ELSEWHERE, join(outside, 'epg3'));
    expect(threadOwnCleanup(`rm -rf ${glob('epg*')}`, grant(), ctx())).toBe(false);
    expect(threadOwnCleanup(`rm -rf ${glob('epg1*')}`, grant(), ctx())).toBe(true);
    expect(threadOwnCleanup(`rm -rf ${glob('epg1*')}`, { worktree, since: Date.now() + 60_000 }, ctx())).toBe(false);
    // Any other glob, and one outside of a temp folder
    for (const command of [`rm -rf ${glob('*/PG_VERSION')}`, `rm -rf ${glob('epg[12]')}`, `rm -rf ${glob('epg1*')} $OUT`, `rm -rf ${q(join(homedir(), 'nexgile-own-cleanup-*'))}`, `rm -rf ${q(join(configDir, '..', 'own-cleanup-*'))}`]) {
      expect({ command, own: threadOwnCleanup(command, grant(), ctx()) }).toEqual({ command, own: false });
    }
  });

  // Found with a real model (#1119): a thread tried its tests against changed code in a folder of `mktemp`, and waited for a person to allow `rm -rf "$T"`
  it('deletes what the line has just made with mktemp, by its variable', () => {
    // On Windows `tmp` is a variable of the system, whatever its letters: where `mktemp` fails it still names the folder of every program, so a line with it asks
    const named = (name: string) => `cd ${q(worktree)} && ${name}="$(mktemp -d -t shop.XXXXXX)" && echo x > "$${name}/a" && rm -rf "\${${name}}"`;
    expect(threadOwnCleanup(named('tmp'), grant(), ctx())).toBe(process.platform !== 'win32');
    for (const command of [
      'T=$(mktemp -d); cp -r src "$T/src"; rm -rf "$T"',
      `cd ${q(worktree)} && bun test 2>&1 | tail -12\nset -e\nT=$(mktemp -d)\ncp -r src "$T/src"; cd "$T"\nrun() { bun test 2>&1; }\nsed -i 's/1/2/' src/a.ts; run\nrm -rf "$T"`,
      named('made'),
      'out=`mktemp`; sort README.md > $out; rm -f $out bin/app',
      'T=$(mktemp -d) || exit 1; U=$(mktemp); rm -rf "$T" "$U"',
      `T=$(mktemp -d); trap 'rm -rf "$T"' EXIT; cp -r src "$T/src"`,
      'T=$(mktemp -d); cd "$T" && touch a && rm -f a; rm -rf "$T"',
      // A thread with a real model tried a release script against a repository that it had cloned there, and waited for a person (#2305)
      'set -e\nT=$(mktemp -d)\ngit init --bare -q "$T/remote.git"\ngit clone -q "$T/remote.git" "$T/work"\ncd "$T/work"\ncp ../../release.sh .\n./release.sh 1.4.1 > /dev/null\nrm -rf "$T"',
      'T=$(mktemp -d); mkdir -p "$T/a/b"; cd "${T}/a/b/" && make; cd / && rm -rf "$T"',
    ]) {
      expect({ command, own: threadOwnCleanup(command, grant(), ctx()) }).toEqual({ command, own: true });
    }
  });

  it('asks where that variable may hold anything else', () => {
    process.env.OWN_CLEANUP_SET = ELSEWHERE;
    try {
      for (const command of [
        'rm -rf "$T"',
        'T=/home; rm -rf "$T"',
        'T=$(mktemp -d); T=/home; rm -rf "$T"',
        'T=$(mktemp -d); read T < list; rm -rf "$T"',
        'T=$(mktemp -d); printf -vT /home; rm -rf "$T"',
        'T=$(mktemp -d); for T in /home/*; do rm -rf "$T"; done',
        'T=$(mktemp -d); rm -rf "$T/"',
        // Below the folder that it made, a link may lead anywhere: nothing may then be named from there
        'T=$(mktemp -d); git clone -q ../x "$T/work"; cd "$T/work"; rm -rf data; rm -rf "$T"',
        'T=$(mktemp -d); git clone -q ../x "$T/work"; cd "$T/work"; rm -f build-*; rm -rf "$T"',
        'T=$(mktemp -d); cd "$T/../.."; rm -rf "$T"',
        'T=$(mktemp -d); cd "$T/$X"; rm -rf "$T"',
        'T=$(mktemp -d); cd "$OUT/work"; rm -rf "$T"',
        'T=$(mktemp -d); rm -rf "$T"/src',
        'T=$(mktemp -d); rm -rf "$T" "$OUT"',
        'T=$(mktemp -d); rm -rf "$T" /home/anna',
        // The value from before this line is the one `rm` sees
        'T=$(mktemp -d) rm -rf "$T"',
        'T=$(mktemp -d) | cat; rm -rf "$T"',
        'T=$(mktemp -d) & rm -rf "$T"',
        'OWN_CLEANUP_SET=$(mktemp -d); rm -rf "$OWN_CLEANUP_SET"',
        '(HOME=$(mktemp -d); true); rm -rf "$HOME"',
        // Another mktemp, folder or value than the line shows
        'mktemp() { echo /home; }; T=$(mktemp -d); rm -rf "$T"',
        'export TMPDIR="/ home"; T=$(mktemp -d); rm -rf $T',
        'T=$(mktemp -d); eval "$X"; rm -rf "$T"',
        'T=$(mktemp -d); . ./env.sh; rm -rf "$T"',
        'T=$(mktemp -d)\n. ./env.sh\nrm -rf "$T"',
        'T=$(mktemp -d); X=1 . \\\n  ./env.sh; rm -rf "$T"',
        'T=$(mktemp -d); mount --bind / "$T"; rm -rf "$T"',
        'T=$(mktemp -d; echo /home); rm -rf "$T"',
        "T='$(mktemp -d)'; rm -rf \"$T\"",
        'T=$(mktemp -d "$OUT/x.XXXX"); rm -rf "$T"',
        'T=$(mktemp -d); sudo rm -rf "$T"',
      ]) {
        expect({ command, own: threadOwnCleanup(command, grant(), ctx()) }).toEqual({ command, own: false });
      }
    } finally {
      delete process.env.OWN_CLEANUP_SET;
    }
  });

  it('asks for a temp file made before the thread was', () => {
    writeFileSync(join(outside, 'old.txt'), 'x');
    expect(threadOwnCleanup(`rm ${q(join(outside, 'old.txt'))}`, { worktree, since: Date.now() + 60_000 }, ctx())).toBe(false);
    expect(threadOwnCleanup(`rm -rf ${q(outside)}`, { worktree, since: Date.now() + 60_000 }, ctx())).toBe(false);
  });

  it('asks for the temp folder itself, the app\'s folders and a grant with no start time', () => {
    expect(threadOwnCleanup(`rm -rf ${q(tmpdir())}`, grant(), ctx())).toBe(false);
    writeFileSync(join(configDir, 'config.json'), '{}');
    expect(threadOwnCleanup(`rm -rf ${q(configDir)}`, grant(), ctx())).toBe(false);
    expect(threadOwnCleanup(`rm -f ${q(join(configDir, 'config.json'))}`, grant(), ctx())).toBe(false);
    writeFileSync(join(outside, 'new.txt'), 'x');
    expect(threadOwnCleanup(`rm ${q(join(outside, 'new.txt'))}`, { worktree }, ctx())).toBe(false);
  });

  it('asks for a temp folder holding a link', () => {
    const dir = join(outside, 'with-link');
    mkdirSync(dir);
    link(ELSEWHERE, join(dir, 'etc'));
    // The link itself is made since: rm removes the link, not /etc. Its folder is still its own.
    expect(threadOwnCleanup(`rm -rf ${q(dir)}`, grant(), ctx())).toBe(true);
    expect(threadOwnCleanup(`rm -rf ${q(join(dir, 'etc'))}`, grant(), ctx())).toBe(false);
  });
});

describe("threadOwnCleanup: where a workspace's languages are installed (#2305)", () => {
  let home: string;
  beforeEach(() => {
    // Not in the temp folder, which has a rule of its own
    home = realpathSync(mkdtempSync(join(homedir(), 'own-cleanup-home-')));
    mkdirSync(join(home, '.local', 'bin'), { recursive: true });
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));
  const inWorkspace = () => ({ ...ctx(), installFolders: installFolders(home) });
  /** As a thread of a later time sees what is there now. */
  const later = () => ({ worktree, since: Date.now() + 60_000 });

  it('clears the place before it unpacks a language there, when nothing is there yet', () => {
    const at = q(join(home, '.local', 'jdk-21'));
    const line = `rm -rf ${at} && mkdir -p ${at} && tar -xzf /tmp/jdk.tar.gz -C ${at} --strip-components=1`;
    expect(threadOwnCleanup(line, later(), inWorkspace())).toBe(true);
    for (const folder of ['go', '.cargo', '.m2', '.dotnet']) expect(threadOwnCleanup(`rm -rf ${q(join(home, folder, 'new'))}`, later(), inWorkspace())).toBe(true);
  });

  it('clears what a try of its own left there, and asks for what was there before the thread', () => {
    mkdirSync(join(home, '.local', 'go', 'bin'), { recursive: true });
    for (let at = 0; at < 2_500; at++) writeFileSync(join(home, '.local', 'go', `${at}.go`), '');
    const line = `rm -rf ${q(join(home, '.local', 'go'))}`;
    expect(threadOwnCleanup(line, grant(), inWorkspace())).toBe(true);
    expect(threadOwnCleanup(line, later(), inWorkspace())).toBe(false);
  });

  it('takes away a link to a program that it made there itself, as `~/.local/bin/go`', () => {
    for (const name of ['go', 'gofmt']) link(outside, join(home, '.local', 'bin', name));
    expect(threadOwnCleanup(`rm -f ${q(join(home, '.local', 'bin', 'go'))} ${q(join(home, '.local', 'bin', 'gofmt'))}`, grant(), inWorkspace())).toBe(true);
    // In the temporary folder a link still asks
    expect(threadOwnCleanup(`rm -f ${q(join(home, '.local', 'bin', 'go'))}`, grant(), ctx())).toBe(false);
  });

  it('asks for one of these folders itself, for the rest of the home folder, and for what the line has just put there', () => {
    for (const path of ['.local', 'go', '.ssh/new', 'Documents/new', '.']) expect(threadOwnCleanup(`rm -rf ${q(join(home, path))}`, later(), inWorkspace())).toBe(false);
    const at = q(join(home, '.local', 'old'));
    expect(threadOwnCleanup(`mv ${q(outside)} ${at} && rm -rf ${at}`, later(), inWorkspace())).toBe(false);
    mkdirSync(join(outside, 'kept'));
    link(outside, join(home, '.local', 'link'));
    expect(threadOwnCleanup(`rm -f ${q(join(home, '.local', 'link'))}`, later(), inWorkspace())).toBe(false);
    expect(threadOwnCleanup(`rm -rf ${q(`${join(home, '.local', 'link')}/`)}`, grant(), inWorkspace())).toBe(false);
    expect(threadOwnCleanup(`rm -rf ${q(join(home, '.local', 'link', 'kept'))}`, later(), inWorkspace())).toBe(false);
  });

  it("asks on a person's computer, where that folder is the person's", () => {
    expect(threadOwnCleanup(`rm -rf ${q(join(homedir(), '.local', 'jdk-of-nobody-21'))}`, later(), ctx())).toBe(false);
  });
});

describe('threadOwnCleanup: no grant', () => {
  it('decides nothing without a worktree or start time', () => {
    expect(threadOwnCleanup('rm -rf bin', undefined, ctx())).toBe(false);
    expect(threadOwnCleanup('rm -rf bin', {}, ctx())).toBe(false);
    expect(threadOwnCleanup('ls', grant(), ctx())).toBe(false);
  });
});

describe('A thread deletes its own files without an ask (pre-tool-use step 5h)', () => {
  const THREAD = 'own-cleanup-thread';
  const OTHER = 'own-cleanup-chat';
  beforeEach(() => {
    mkdirSync(join(configDir, 'permissions'), { recursive: true });
    writeFileSync(join(configDir, 'permissions', 'default.json'), JSON.stringify({ version: '2026-09-27', allowedBashPatterns: [], allowedMcpPatterns: [], allowedApiEndpoints: [], allowedWritePaths: [], rules: [] }));
    process.env.NEXGILE_CONFIG_DIR = configDir;
    permissionsConfigCache.clear();
    addTrustedFolder(worktree);
    setThreadReportCallbacks(THREAD, { report: async () => ({ message: 'ok' }) } as never);
  });
  afterEach(() => {
    if (originalConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR;
    else process.env.NEXGILE_CONFIG_DIR = originalConfigDir;
    permissionsConfigCache.clear();
    removeTrustedFolder(worktree);
    setThreadReportCallbacks(THREAD, undefined);
    setThreadApprovals(THREAD, undefined);
    cleanupModeState(THREAD);
    cleanupModeState(OTHER);
  });
  const bash = (sessionId: string, command: string, permissionMode: PreToolUseInput['permissionMode']): PreToolUseInput => ({
    toolName: 'Bash',
    input: { command },
    sessionId,
    permissionMode,
    workspaceRootPath: configDir,
    workspaceId: 'ws',
    workingDirectory: worktree,
    activeSourceSlugs: [],
    allSourceSlugs: [],
    hasSourceActivation: false,
    permissionManager: { isCommandWhitelisted: () => false, getBaseCommand: (c: string) => c, isDomainWhitelisted: () => false },
  });

  it('skips the permanent-deletion ask for its own build output, in auto mode and in Bypass', () => {
    for (const mode of ['guarded', 'allow-all'] as const) {
      initializeModeState(THREAD, mode);
      setThreadApprovals(THREAD, { folder: worktree, edits: true, commands: [], autoMode: true, worktree, since });
      expect({ mode, type: runPreToolUseChecks(bash(THREAD, 'rm -rf bin', mode)).type }).toEqual({ mode, type: 'allow' });
      // A folder with files that git tracks still asks, and so does one of them with a change that no commit has.
      expect({ mode, type: runPreToolUseChecks(bash(THREAD, 'rm -rf src', mode)).type }).toEqual({ mode, type: 'prompt' });
      expect({ mode, type: runPreToolUseChecks(bash(THREAD, 'rm README.md', mode)).type }).toEqual({ mode, type: 'allow' });
      writeFileSync(join(worktree, 'README.md'), '# changed\n');
      expect({ mode, type: runPreToolUseChecks(bash(THREAD, 'rm README.md', mode)).type }).toEqual({ mode, type: 'prompt' });
      git('checkout', '-q', 'README.md');
    }
  });

  it('still asks in any chat that is not a thread', () => {
    initializeModeState(OTHER, 'allow-all');
    expect(runPreToolUseChecks(bash(OTHER, 'rm -rf bin', 'allow-all')).type).toBe('prompt');
  });
});
