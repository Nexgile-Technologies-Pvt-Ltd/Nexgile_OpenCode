import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts';
import { gitProgramOf, gitRestsText, setGitIsBoxed } from '../own-programs.ts';

const configDirBefore = process.env.NEXGILE_CONFIG_DIR;
let base: string;
let repo: string;

/** Git without what this computer or a repository says about programs, so that the test itself starts none. */
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'protocol.file.allow=always', '-c', 'user.name=x', '-c', 'user.email=x@example.test', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const settings = (text: string) => appendFileSync(join(repo, '.git/config'), `${text}\n`);

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'own-programs-')));
  process.env.NEXGILE_CONFIG_DIR = join(base, 'config');
  mkdirSync(join(base, 'config'));
  repo = join(base, 'repo');
  git(base, 'init', '-q', '-b', 'main', repo);
  writeFileSync(join(repo, 'a.txt'), 'a\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'first');
});
afterEach(() => {
  setGitIsBoxed(false);
  if (configDirBefore === undefined) delete process.env.NEXGILE_CONFIG_DIR;
  else process.env.NEXGILE_CONFIG_DIR = configDirBefore;
  rmSync(base, { recursive: true, force: true });
});

describe('what the Git settings of a folder start by themselves', () => {
  it('nothing in a repository that was made or cloned here, in a folder below it, and where there is none', () => {
    git(base, 'clone', '-q', '--branch', 'main', repo, 'clone');
    git(join(base, 'clone'), 'switch', '-qc', 'work', '--track', 'origin/main');
    git(join(base, 'clone'), 'worktree', 'add', '-q', '../beside');
    mkdirSync(join(base, 'clone/src/deep'), { recursive: true });
    mkdirSync(join(base, 'plain'));
    for (const folder of ['repo', 'clone', 'clone/src/deep', 'beside', 'plain', 'gone']) expect([folder, gitProgramOf(join(base, folder))]).toEqual([folder, null]);
  });

  it.each([
    ['[core]\n fsmonitor = ./watch.sh', 'core.fsmonitor'],
    ['[CORE]\n FSMonitor = ./watch.sh', 'core.fsmonitor'],
    ['[core] sshCommand = ./ssh.sh', 'core.sshcommand'],
    ['[core] hooksPath = hooks', 'core.hookspath'],
    ['[core]\n pager = ./p.sh', 'core.pager'],
    ['[filter "x"]\n clean = ./clean.sh', 'filter.x.clean'],
    ['[filter "x.y"]\n process = ./p.sh', 'filter.x.y.process'],
    ['[diff]\n external = ./d.sh', 'diff.external'],
    ['[diff "x"]\n textconv = ./t.sh', 'diff.x.textconv'],
    ['[merge "x"]\n driver = ./m.sh', 'merge.x.driver'],
    ['[credential]\n helper = !./c.sh', 'credential.helper'],
    ['[credential "https://example.test"]\n helper = !./c.sh', 'credential.https://example.test.helper'],
    ['[alias]\n st = !./a.sh', 'alias.st'],
    ['[gpg]\n program = ./g.sh', 'gpg.program'],
    ['[gc]\n recentObjectsHook = ./g.sh', 'gc.recentobjectshook'],
    ['[remote "origin"]\n uploadpack = ./u.sh', 'remote.origin.uploadpack'],
    ['[uploadpack]\n packObjectsHook = ./u.sh', 'uploadpack.packobjectshook'],
    ['[submodule "x"]\n update = !./s.sh', 'submodule.x.update'],
    ['[lfs "customtransfer.x"]\n path = ./l.sh', 'lfs.customtransfer.x.path'],
    ['[include]\n path = more', 'include.path'],
    ['[includeIf "gitdir:/"]\n path = more', 'includeif.gitdir:/.path'],
    ['[something]\n new = 1', 'something.new'],
  ])('%j names one', (text, program) => {
    settings(text);
    expect(gitProgramOf(repo)).toBe(program);
    expect(gitRestsText(program)).toContain(`(${program})`);
  });

  it('a file of settings that Git cannot read counts as one', () => {
    settings('[core');
    expect(gitProgramOf(repo)).toBe(join(repo, '.git/config'));
  });

  it('settings that name none', () => {
    settings('[core]\n fsmonitor = true\n autocrlf = input\n[remote "origin"]\n url = https://example.test/a.git\n fetch = +refs/heads/*:refs/remotes/origin/*\n[branch "a.b"]\n remote = origin\n merge = refs/heads/a\n[user]\n name = fsmonitor\n email = x@example.test\n[pull]\n rebase = true\n[url "https://example.test/"]\n insteadOf = ex:');
    expect(gitProgramOf(repo)).toBeNull();
  });

  it('a hook that is switched on, and no example of one', () => {
    const hook = join(repo, '.git/hooks/post-index-change');
    mkdirSync(join(repo, '.git/hooks'), { recursive: true });
    writeFileSync(`${hook}.sample`, '#!/bin/sh\n', { mode: 0o755 });
    expect(gitProgramOf(repo)).toBeNull();
    writeFileSync(hook, '#!/bin/sh\n', { mode: 0o644 });
    // Windows knows no right to run a file
    if (process.platform !== 'win32') expect(gitProgramOf(repo)).toBeNull();
    chmodSync(hook, 0o755);
    expect(gitProgramOf(repo)).toBe('hooks/post-index-change');
  });

  describe('repositories inside of it, which Git asks with their own settings', () => {
    let inner: string;
    beforeEach(() => {
      git(base, 'init', '-q', '-b', 'main', 'deep');
      writeFileSync(join(base, 'deep/d.txt'), 'd\n');
      git(join(base, 'deep'), 'add', '.');
      git(join(base, 'deep'), 'commit', '-qm', 'deep');
      git(base, 'init', '-q', '-b', 'main', 'part');
      git(join(base, 'part'), 'submodule', 'add', '-q', join(base, 'deep'), 'deep');
      git(join(base, 'part'), 'commit', '-qm', 'part');
      git(repo, 'submodule', 'add', '-q', join(base, 'part'), 'libs/part');
      git(repo, 'submodule', 'update', '-q', '--init', '--recursive');
      inner = join(repo, '.git/modules/libs/part');
    });

    it('as they were cloned here they start nothing', () => {
      expect([gitProgramOf(repo), gitProgramOf(join(repo, 'libs/part')), gitProgramOf(join(repo, 'libs/part/deep'))]).toEqual([null, null, null]);
    });

    it.each(['2', '3', '4'])('a program of the one inside and of the one inside that, with a list of files of form %s', (version) => {
      const more = Array.from({ length: 300 }, (_, i) => `long-${'x'.repeat(i)}-${i}.txt`.slice(-200));
      for (const name of more) writeFileSync(join(repo, 'libs', name), 'x\n');
      git(repo, 'add', '.');
      if (version === '3') {
        // A mark that only this form knows
        writeFileSync(join(repo, 'a-new.txt'), 'n\n');
        git(repo, 'add', '--intent-to-add', 'a-new.txt');
      } else git(repo, 'update-index', '--index-version', version);
      expect(gitProgramOf(repo)).toBeNull();
      git(join(inner, 'modules/deep'), 'config', 'filter.x.clean', './clean.sh');
      expect([gitProgramOf(repo), gitProgramOf(join(repo, 'libs/part'))]).toEqual(['filter.x.clean', 'filter.x.clean']);
      git(inner, 'config', 'core.fsmonitor', './watch.sh');
      expect(gitProgramOf(repo)).toBe('core.fsmonitor');
    });

    it('where the settings say that the files lie in another place', () => {
      const other = join(base, 'other');
      git(base, 'init', '-q', other);
      git(other, 'config', 'core.worktree', repo);
      cpSync(join(repo, '.git/index'), join(other, '.git/index'));
      expect(gitProgramOf(other)).toBeNull();
      git(inner, 'config', 'core.fsmonitor', './watch.sh');
      expect(gitProgramOf(other)).toBe('core.fsmonitor');
    });

    it('a list of files that is broken, split into two, or has a name that is no text', () => {
      const index = join(repo, '.git/index');
      const whole = readFileSync(index);
      writeFileSync(index, whole.subarray(0, 100));
      expect(gitProgramOf(repo)).toBe('submodule');
      const named = Buffer.from(whole);
      named[named.indexOf('libs/part')] = 0xff;
      writeFileSync(index, named);
      expect(gitProgramOf(repo)).toBe('submodule');
      writeFileSync(index, whole);
      expect(gitProgramOf(repo)).toBeNull();
      git(repo, 'update-index', '--split-index');
      expect(gitProgramOf(repo)).toBe('submodule');
    });
  });

  it('a repository with the longer names of contents (SHA-256)', () => {
    const long = join(base, 'long');
    git(base, 'init', '-q', '--object-format=sha256', long);
    for (const name of ['a', 'bb', 'ccc']) writeFileSync(join(long, name), name);
    git(long, 'add', '.');
    expect(gitProgramOf(long)).toBeNull();
  });

  it('a repository that lies in the middle of the files of another one', () => {
    const inner = join(repo, 'docs/inner');
    git(base, 'init', '-q', '--bare', inner);
    expect(gitProgramOf(inner)).toBeNull();
    appendFileSync(join(inner, 'config'), '[core]\n fsmonitor = ./watch.sh\n');
    expect([gitProgramOf(inner), gitProgramOf(join(inner, 'refs')), gitProgramOf(repo)]).toEqual(['core.fsmonitor', 'core.fsmonitor', null]);
  });

  it('a second working folder, whose settings stand in two places', () => {
    const beside = join(base, 'beside');
    git(repo, 'worktree', 'add', '-q', beside);
    git(repo, 'config', 'extensions.worktreeConfig', 'true');
    git(beside, 'config', '--worktree', 'core.sshCommand', './ssh.sh');
    expect([gitProgramOf(beside), gitProgramOf(repo)]).toEqual(['core.sshcommand', null]);
    git(beside, 'config', '--worktree', '--unset', 'core.sshCommand');
    settings('[core]\n fsmonitor = ./watch.sh');
    expect(gitProgramOf(beside)).toBe('core.fsmonitor');
  });

  it('a setting that comes or goes later is seen', () => {
    expect(gitProgramOf(repo)).toBeNull();
    git(repo, 'config', 'filter.x.clean', './clean.sh');
    expect(gitProgramOf(repo)).toBe('filter.x.clean');
    git(repo, 'config', '--unset', 'filter.x.clean');
    expect(gitProgramOf(repo)).toBeNull();
  });

  it('nothing that a person trusts, and nothing where each Git runs in a box', () => {
    settings('[core]\n fsmonitor = ./watch.sh');
    addTrustedFolder(repo);
    expect(gitProgramOf(repo)).toBeNull();
    removeTrustedFolder(repo);
    expect(gitProgramOf(repo)).toBe('core.fsmonitor');
    setGitIsBoxed(true);
    expect(gitProgramOf(repo)).toBeNull();
  });

  it('a question that the settings and the names of branches answer starts nothing', () => {
    settings('[core]\n fsmonitor = ./watch.sh');
    for (const args of ['config --get remote.origin.url', '-c core.quotePath=false -C /x --no-optional-locks rev-parse --show-toplevel --git-dir', 'rev-parse HEAD', 'rev-parse --verify --quiet refs/heads/a.b', 'rev-parse --abbrev-ref main@{push}', 'symbolic-ref --short HEAD', 'remote', 'remote -v', 'remote get-url origin', 'worktree list --porcelain']) {
      expect([args, gitProgramOf(repo, args.split(' '))]).toEqual([args, null]);
    }
    for (const args of ['status', 'rev-parse HEAD^{commit}', 'rev-parse main~1', 'rev-parse HEAD:a.txt', 'rev-parse abc', 'remote update', 'remote show origin', 'worktree add x', 'ls-files', '-c a=b log', '--no-pager', '-p config', '']) {
      expect([args, gitProgramOf(repo, args.split(' '))]).toEqual([args, 'core.fsmonitor']);
    }
  });

  it.skipIf(process.platform === 'win32')('an answer of Git that is lost is not "nothing", unless there is nothing in the file', () => {
    const path = process.env.PATH;
    writeFileSync(join(base, 'git'), '#!/bin/sh\n', { mode: 0o755 });
    try {
      process.env.PATH = `${base}:${path}`;
      for (const [text, program] of [
        ['[core]\n\tfsmonitor = ./watch.sh\n', join(repo, '.git/config')], ['[core] fsmonitor\n', join(repo, '.git/config')],
        ['', null], ['# a comment\n\n[core]\n  ; another one\n[remote "origin"]\n', null],
      ] as const) {
        writeFileSync(join(repo, '.git/config'), text);
        expect([text, gitProgramOf(repo)]).toEqual([text, program]);
      }
    } finally {
      process.env.PATH = path;
    }
  });

  it('looking starts nothing', () => {
    const ran = join(base, 'ran');
    const program = join(base, 'p.sh');
    writeFileSync(program, `#!/bin/sh\necho ran > "${ran}"\n`, { mode: 0o755 });
    settings(`[core]\n fsmonitor = ${program.replaceAll('\\', '/')}\n pager = ${program.replaceAll('\\', '/')}\n[alias]\n config = !${program.replaceAll('\\', '/')}`);
    expect(gitProgramOf(repo)).toBe('core.fsmonitor');
    expect(existsSync(ran)).toBe(false);
  });
});

/**
 * Files that call Git without asking `gitProgramOf`, and why none of their calls can start a program of a folder that
 * nobody trusts. A new one belongs here only with such a reason.
 */
const WITHOUT_ASKING: Record<string, string> = {
  'packages/shared/src/agent/core/guarded-mode.ts': 'asks for settings and names of branches',
  'packages/shared/src/agent/core/thread-own-cleanup.ts': 'the working folder of a thread, whose folder is trusted',
  'packages/shared/src/config/legacy-config-migration.ts': 'folders that the app made',
  'packages/shared/src/plugins/git.ts': 'copies that the app fetches',
  'packages/shared/src/skills/org-skills.ts': 'copies that the app fetches',
  'packages/server-core/src/chat-moves/git-call.ts': 'git-look.ts asks before it says where a repository is',
  'packages/server-core/src/handlers/rpc/spec-agent-chat.ts': 'asks for the name of a commit',
  'packages/server-core/src/lsp/disk-changes.ts': 'lists names, with the watcher off',
  'packages/server-core/src/lsp/loose-files.ts': 'searches text, with the watcher off',
  'packages/server-core/src/services/code-history/git.ts': 'switches every program off by itself (history.test.ts)',
  'packages/server-core/src/services/git-hooks.ts': 'who calls it asks: source-control/git-exec.ts, and threads work only in a trusted folder',
  'packages/server-core/src/services/project-folder-check.ts': 'asks whether it is a repository',
  'packages/server-core/src/sessions/session-manager/auto-mode-host.ts': 'asks for the addresses of the remotes',
  'packages/server-core/src/threads/github-cli-check.ts': 'asks for the names of the remotes',
  'packages/server-core/src/threads/github.ts': 'threads work only in a trusted folder',
  'packages/server-core/src/threads/pr-template.ts': 'threads work only in a trusted folder',
  'packages/server-core/src/threads/review.ts': 'threads work only in a trusted folder',
  'packages/server-core/src/threads/run-check.ts': 'threads work only in a trusted folder',
  'packages/server-core/src/threads/run-git.ts': 'threads work only in a trusted folder',
  'packages/server-core/src/threads/run-steps.ts': 'threads work only in a trusted folder',
  'packages/server-core/src/threads/try-out.ts': 'threads work only in a trusted folder',
  'packages/server-core/src/threads/verify.ts': 'threads work only in a trusted folder',
  'packages/server-core/src/threads/worktrees.ts': 'threads work only in a trusted folder',
  'packages/server-core/src/work-items/local-targets.ts': 'asks for the address of the remote',
};

it('every file of the app that calls Git asks first, or is known not to need it', () => {
  const root = join(import.meta.dir, '../../../../..');
  const found: string[] = [];
  for (const place of ['packages/shared/src', 'packages/server-core/src', 'packages/session-tools-core/src', 'packages/pi-agent-server/src', 'apps/electron/src']) {
    for (const file of new Bun.Glob('**/*.{ts,tsx}').scanSync(join(root, place))) {
      const path = `${place}/${file.replaceAll('\\', '/')}`;
      if (/\.test\.|\.test-support\.|__tests__|__fixtures__/.test(path)) continue;
      const text = readFileSync(join(root, path), 'utf8');
      if (/\b(?:exec|execFile|execFileSync|spawn|spawnSync|run)\(\s*(?:programOnPath\()?'git'|\bexecSync\(\s*['"`]git /.test(text) && !text.includes('gitProgramOf(')) found.push(path);
    }
  }
  expect(found.sort()).toEqual(Object.keys(WITHOUT_ASKING).sort());
});
