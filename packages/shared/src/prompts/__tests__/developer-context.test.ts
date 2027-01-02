import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import * as fs from 'node:fs';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  askGitAhead,
  branchOfStatus,
  collectGitDeveloperContext,
  formatStableGitDeveloperContext,
  formatVolatileGitDeveloperContext,
} from '../developer-context.ts';
import { getProjectContextFilesPrompt } from '../system.ts';
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    removeTrustedFolder(dir);
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('git developer context', () => {
  it('returns null outside git repositories', () => {
    const dir = mkdtempSync(join(tmpdir(), 'craft-prompt-non-git-'));
    tempDirs.push(dir);

    expect(collectGitDeveloperContext(dir)).toBeNull();
    expect(formatStableGitDeveloperContext(dir)).toBeNull();
    expect(formatVolatileGitDeveloperContext(dir)).toBeNull();
  });

  it('emits stable repo metadata with sibling worktree guidance', () => {
    const { root, packageDir } = createGitFixture();

    const block = formatStableGitDeveloperContext(packageDir);

    expect(block).not.toBeNull();
    expect(block!).toContain('<developer_context kind="git_repository" scope="stable">');
    expect(block!).toContain(`repoRoot: ${root}`);
    expect(block!).toContain('repoParent:');
    expect(block!).toContain('selectedPathWithinRepo: packages/shared');
    expect(block!).toContain('create it as a sibling of repoRoot inside repoParent');
  });

  it('emits bounded volatile git status', () => {
    const { packageDir } = createGitFixture();
    writeFileSync(join(packageDir, 'changed.txt'), 'dirty');

    const block = formatVolatileGitDeveloperContext(packageDir);

    expect(block).not.toBeNull();
    expect(block!).toContain('<developer_context kind="git_repository" scope="volatile">');
    expect(block!).toContain('worktreeState: dirty');
    expect(block!).toContain('changedFilesSample:');
    expect(block!).toContain('packages/shared/changed.txt');
  });

  it('says that the local default branch is old, and what to compare a branch with (#1733)', () => {
    const git = (cwd: string, ...args: string[]) => {
      const run = spawnSync('git', ['-c', 'user.name=Ana', '-c', 'user.email=ana@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
      if (run.status !== 0) throw new Error(`git ${args[0]} failed: ${run.stderr}`);
    };
    const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'craft-prompt-behind-')));
    tempDirs.push(dir);
    const remote = join(dir, 'remote');
    const checkout = join(dir, 'checkout');
    mkdirSync(remote);
    git(remote, 'init', '--initial-branch=trunk');
    git(remote, 'commit', '--allow-empty', '-m', 'one');
    git(dir, 'clone', remote, checkout);

    // as fresh as the remote: nothing to say about it
    expect(formatVolatileGitDeveloperContext(checkout)!).not.toContain('localDefaultBranch');
    expect(formatStableGitDeveloperContext(checkout)!).toContain('compare with `origin/trunk`');

    git(remote, 'commit', '--allow-empty', '-m', 'two');
    git(remote, 'commit', '--allow-empty', '-m', 'three');
    git(checkout, 'fetch');
    // also on another branch, which is not behind anything itself
    git(checkout, 'checkout', '-b', 'feature', 'origin/trunk');
    expect(formatVolatileGitDeveloperContext(checkout)!).toContain('localDefaultBranch: trunk is 2 commits behind origin/trunk');

    // a branch that is not here at all cannot be old
    git(checkout, 'branch', '-D', 'trunk');
    expect(formatVolatileGitDeveloperContext(checkout)!).not.toContain('localDefaultBranch');
  });

  it('says the same when Git was asked ahead, and does not ask it again', async () => {
    const git = (cwd: string, ...args: string[]) => {
      const run = spawnSync('git', ['-c', 'user.name=Ana', '-c', 'user.email=ana@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
      if (run.status !== 0) throw new Error(`git ${args[0]} failed: ${run.stderr}`);
    };
    const both = (folder: string, answers?: Awaited<ReturnType<typeof askGitAhead>>) =>
      [formatStableGitDeveloperContext(folder, answers), formatVolatileGitDeveloperContext(folder, undefined, answers)];
    const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'craft-prompt-ahead-')));
    tempDirs.push(dir);
    const remote = join(dir, 'remote');
    const checkout = join(dir, 'checkout');
    const inside = join(checkout, 'packages', 'shared');
    mkdirSync(remote);
    git(remote, 'init', '--initial-branch=trunk');
    git(remote, 'commit', '--allow-empty', '-m', 'one');
    git(dir, 'clone', remote, checkout);
    git(remote, 'commit', '--allow-empty', '-m', 'two');
    git(checkout, 'fetch');
    git(checkout, 'checkout', '-b', 'feature', 'origin/trunk');
    mkdirSync(inside, { recursive: true });
    writeFileSync(join(inside, 'changed.txt'), 'dirty');

    const now = both(inside);
    expect(now.join('\n')).toContain('trunk is 1 commit behind origin/trunk');
    const answers = await askGitAhead(inside);
    expect(both(inside, answers)).toEqual(now);
    // a question asked again would hear of this
    git(checkout, 'checkout', '--detach');
    writeFileSync(join(inside, 'later.txt'), 'dirty');
    expect(both(inside, answers)).toEqual(now);

    // no branch, and no `origin` at all
    git(checkout, 'remote', 'remove', 'origin');
    const detached = both(inside);
    expect(detached.join('\n')).toContain('branch: detached@');
    expect(both(inside, await askGitAhead(inside))).toEqual(detached);

    // no repository, no folder
    expect([...await askGitAhead(dir), ...await askGitAhead(undefined), ...await askGitAhead(join(dir, 'gone'))]).toEqual([]);
  });

  it('reads the branch and its upstream from the status, as Git names them itself', () => {
    const run = (cwd: string, ...args: string[]) => spawnSync('git', ['-c', 'user.name=Ana', '-c', 'user.email=ana@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
    const git = (cwd: string, ...args: string[]) => {
      const { status, stdout, stderr } = run(cwd, ...args);
      if (status !== 0) throw new Error(`git ${args[0]} failed: ${stderr}`);
      return stdout.trim();
    };
    const same = (cwd: string) => {
      const upstream = run(cwd, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}');
      const known = { branch: git(cwd, 'branch', '--show-current') || undefined, upstream: (upstream.status === 0 && upstream.stdout.trim()) || undefined };
      expect(branchOfStatus(git(cwd, 'status', '--porcelain=v1', '--branch'))).toEqual(known);
      return known;
    };
    const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'craft-prompt-branch-')));
    tempDirs.push(dir);
    const remote = join(dir, 'remote');
    const checkout = join(dir, 'checkout');
    mkdirSync(remote);
    git(remote, 'init', '--initial-branch=trunk');
    expect(same(remote)).toEqual({ branch: 'trunk', upstream: undefined }); // no commit yet
    git(remote, 'commit', '--allow-empty', '-m', 'one');
    git(dir, 'clone', remote, checkout);
    expect(same(checkout)).toEqual({ branch: 'trunk', upstream: 'origin/trunk' });
    git(checkout, 'commit', '--allow-empty', '-m', 'two');
    expect(same(checkout)).toEqual({ branch: 'trunk', upstream: 'origin/trunk' }); // ahead 1
    git(checkout, 'checkout', '-b', 'fix/1.2-für.alle', '--no-track');
    expect(same(checkout)).toEqual({ branch: 'fix/1.2-für.alle', upstream: undefined });
    git(remote, 'branch', 'short-lived');
    git(checkout, 'fetch');
    git(checkout, 'checkout', 'short-lived');
    git(remote, 'branch', '-D', 'short-lived');
    git(checkout, 'fetch', '--prune');
    expect(same(checkout)).toEqual({ branch: 'short-lived', upstream: undefined }); // gone at the remote
    git(checkout, 'checkout', '--detach');
    expect(same(checkout)).toEqual({ branch: undefined, upstream: undefined });
  });

  it('names a changed file in any script as it is called', () => {
    const { packageDir } = createGitFixture();
    writeFileSync(join(packageDir, '订单说明.md'), 'dirty');

    expect(formatVolatileGitDeveloperContext(packageDir)!).toContain('packages/shared/订单说明.md');
  });

  it('leaves files the agent ignore files exclude out of the changed-files sample', () => {
    const { root, packageDir } = createGitFixture();
    mkdirSync(join(root, 'secret'), { recursive: true });
    writeFileSync(join(root, 'secret', 'key.txt'), 'QA-SECRET');
    writeFileSync(join(packageDir, 'changed.txt'), 'dirty');

    const block = formatVolatileGitDeveloperContext(packageDir, (path) => path.startsWith(join(root, 'secret')));

    expect(block!).toContain('packages/shared/changed.txt');
    expect(block!).not.toContain('secret/key.txt');
    expect(block!).toContain('untrackedFiles: 4'); // counts stay
  });

  it('lists root and selected-path context files relative to git context_root', () => {
    const { root, packageDir } = createGitFixture();
    addTrustedFolder(root); // context files load only from trusted folders (#15)

    const block = getProjectContextFilesPrompt(packageDir);

    expect(block).toContain(`context_root="${root}"`);
    expect(block).toContain('- CLAUDE.md (root)');
    expect(block).toContain('- packages/shared/CLAUDE.md');
  });

  // OSS #1140: the whole git root was globbed and capped to the 30 shallowest
  // files before filtering, so a big unrelated tree hid the selected path's files.
  it('keeps ancestor and subtree context files when unrelated trees fill the cap', () => {
    const { root, packageDir } = createGitFixture();
    addTrustedFolder(root); // context files load only from trusted folders (#15)
    for (let i = 0; i < 40; i++) {
      const dir = join(root, 'other', `p${String(i).padStart(2, '0')}`);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'CLAUDE.md'), '# Unrelated\n');
    }
    writeFileSync(join(root, 'packages', 'AGENTS.md'), '# Packages\n');
    mkdirSync(join(packageDir, 'src', 'deep'), { recursive: true });
    writeFileSync(join(packageDir, 'src', 'deep', 'claude.md'), '# Deep\n');

    const block = getProjectContextFilesPrompt(packageDir);

    expect(block).toContain('- CLAUDE.md (root)\n- packages/AGENTS.md\n- packages/shared/CLAUDE.md\n- packages/shared/src/deep/claude.md');
    expect(block).not.toContain('other/');
  });

  it('lists nothing when only folders beside the working folder have context files', () => {
    const { root, packageDir } = createGitFixture();
    addTrustedFolder(root); // context files load only from trusted folders (#15)
    rmSync(join(root, 'CLAUDE.md'));
    rmSync(join(packageDir, 'CLAUDE.md'));
    mkdirSync(join(root, 'other'));
    writeFileSync(join(root, 'other', 'CLAUDE.md'), '# Unrelated\n');

    expect(getProjectContextFilesPrompt(packageDir)).toBe('');
  });

  it('reads the git root and each folder above the working folder once, and nothing beside it', () => {
    const { root, packageDir } = createGitFixture();
    addTrustedFolder(root); // context files load only from trusted folders (#15)
    mkdirSync(join(root, 'other', 'deep'), { recursive: true });
    mkdirSync(join(root, 'packages', 'neighbour', 'src'), { recursive: true });
    mkdirSync(join(packageDir, 'src'), { recursive: true });
    const readdir = spyOn(fs, 'readdirSync');

    try {
      getProjectContextFilesPrompt(packageDir);

      const read = readdir.mock.calls.map(([dir]) => String(dir));
      const outside = read.filter((dir) => dir !== packageDir && !dir.startsWith(packageDir + sep));
      expect(outside).toEqual([root, join(root, 'packages')]);
      expect(read).toContain(join(packageDir, 'src'));
    } finally {
      readdir.mockRestore();
    }
  });

  it('counts the files also when a program changed thousands of them', async () => {
    const { root } = createGitFixture();
    const folder = join(root, 'packages', 'a-folder-with-a-rather-long-name', 'generated');
    mkdirSync(folder, { recursive: true });
    for (let i = 0; i < 2_500; i++) writeFileSync(join(folder, `part-${i}.generated.ts`), '');
    const block = formatVolatileGitDeveloperContext(root, undefined, await askGitAhead(root));
    expect(block).toContain('worktreeState: dirty');
    expect(block).toContain('untrackedFiles: 2502');
    expect(formatVolatileGitDeveloperContext(root)).toBe(block);
  });

  it.skipIf(process.platform === 'win32')('does without the status where it took too long twice, and says that it is unknown, not that there are no changes', async () => {
    const { root } = createGitFixture();
    const bin = mkdtempSync(join(tmpdir(), 'craft-prompt-slow-git-'));
    tempDirs.push(bin);
    const git = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
    const asked = join(bin, 'asked');
    writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase "$*" in *" status "*) echo x >> '${asked}'; exec sleep 20;; esac\nexec '${git}' "$@"\n`, { mode: 0o755 });
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path}`;
    try {
      for (let message = 0; message < 3; message++) {
        const before = Date.now();
        const block = formatVolatileGitDeveloperContext(root, undefined, await askGitAhead(root));
        expect(block).toMatch(/^branch: \w+$/m);
        expect(block).toContain('worktreeState: unknown');
        expect(block).not.toContain('Files: 0');
        // The third message does not wait for it any more
        expect(Date.now() - before < 1_400).toBe(message === 2);
      }
      expect(readFileSync(asked, 'utf8')).toBe('x\nx\n');
    } finally {
      process.env.PATH = path;
    }
    // Another folder is asked as always
    const other = createGitFixture().root;
    expect(formatVolatileGitDeveloperContext(other, undefined, await askGitAhead(other))).toContain('worktreeState: dirty');
  }, 20_000);

  it('never takes the index lock: a commit that runs at the same moment does not fail, and a status that is stopped leaves no lock', () => {
    const { root } = createGitFixture();
    const git = (...args: string[]) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8' });
    git('add', '-A');
    git('commit', '-q', '-m', 'one');
    // The same text written again: a plain `git status` takes index.lock to note the file's new time
    utimesSync(join(root, 'CLAUDE.md'), new Date(2020, 0, 1), new Date(2020, 0, 1));
    const index = join(root, '.git', 'index');
    const before = readFileSync(index);
    expect(collectGitDeveloperContext(root)?.worktreeState).toBe('clean');
    expect(readFileSync(index).equals(before)).toBe(true);
    git('status');
    expect(readFileSync(index).equals(before)).toBe(false);
  });
});

function createGitFixture(): { root: string; packageDir: string } {
  const root = mkdtempSync(join(tmpdir(), 'craft-prompt-git-'));
  tempDirs.push(root);
  const packageDir = join(root, 'packages', 'shared');
  mkdirSync(packageDir, { recursive: true });
  writeFileSync(join(root, 'CLAUDE.md'), '# Root instructions\n');
  writeFileSync(join(packageDir, 'CLAUDE.md'), '# Package instructions\n');

  const init = spawnSync('git', ['init'], { cwd: root, encoding: 'utf8' });
  if (init.status !== 0) {
    throw new Error(`git init failed: ${init.stderr}`);
  }

  return { root: realpathSync.native(root), packageDir: realpathSync.native(packageDir) };
}
