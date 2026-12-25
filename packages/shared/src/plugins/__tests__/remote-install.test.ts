/**
 * Plugin installs from a Git repository, an uploaded file and update checks (#63, KR-122, CW-26).
 * Repositories are local (file paths), so the tests need git but no network.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { execFileSync } from 'child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { zipSync, strToU8 } from 'fflate';
import {
  checkPluginUpdates,
  findPluginRoot,
  getPluginRecord,
  installPluginFromArchive,
  installPluginFromFolder,
  installPluginFromGit,
  loadInstalledPlugin,
  parseGitPluginUrl,
  updatePlugin,
  updatePluginCustomization,
} from '../index.ts';
import { safeArchivePath } from '../archive.ts';
import { gitErrorText, removeGitClone } from '../git.ts';

let tempDir: string;
let workspaceRoot: string;

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content);
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@e', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@e' },
  }).toString().trim();
}

/** A repository holding two plugins under plugins/, committed on `main` */
function makeRepo(): { repo: string; work: string } {
  const work = join(tempDir, 'work');
  write(join(work, 'plugins', 'notes', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'notes', version: '1.0.0', keywords: ['notes'] }));
  write(join(work, 'plugins', 'notes', 'commands', 'add.md'), '---\ndescription: Add a note\n---\nAdd a note: $ARGUMENTS\n');
  write(join(work, 'plugins', 'todo', 'plugin.json'), JSON.stringify({ name: 'todo' }));
  write(join(work, 'plugins', 'todo', 'skills', 'plan', 'SKILL.md'), '---\nname: Plan\ndescription: Plan the day\n---\nPlan.\n');
  git(work, 'init', '-q', '-b', 'main');
  git(work, 'add', '.');
  git(work, 'commit', '-q', '-m', 'first');
  const repo = join(tempDir, 'repo.git');
  git(tempDir, 'clone', '-q', '--bare', work, repo);
  git(work, 'remote', 'add', 'origin', repo);
  return { repo, work };
}

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'plugins-remote-test-'));
  workspaceRoot = join(tempDir, 'workspace');
  mkdirSync(workspaceRoot, { recursive: true });
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('parseGitPluginUrl', () => {
  it('reads GitHub page URLs with a branch and folder', () => {
    expect(parseGitPluginUrl('https://github.com/acme/plugins/tree/main/plugins/notes')).toEqual({
      url: 'https://github.com/acme/plugins.git', ref: 'main', path: 'plugins/notes',
    });
    expect(parseGitPluginUrl('https://github.com/acme/notes')).toEqual({ url: 'https://github.com/acme/notes.git', ref: undefined, path: undefined });
  });

  it('accepts clone URLs, a #ref suffix and explicit overrides', () => {
    expect(parseGitPluginUrl('git@github.com:acme/notes.git#v2')).toEqual({ url: 'git@github.com:acme/notes.git', ref: 'v2', path: undefined });
    expect(parseGitPluginUrl('https://git.acme.com/notes.git', { ref: 'dev', path: '/a/b/' })).toEqual({ url: 'https://git.acme.com/notes.git', ref: 'dev', path: 'a/b' });
  });

  it('rejects unsafe input', () => {
    expect(() => parseGitPluginUrl('ext::sh -c touch% /tmp/x')).toThrow();
    expect(() => parseGitPluginUrl('notes')).toThrow();
    expect(() => parseGitPluginUrl('https://github.com/a/b', { path: '../x' })).toThrow();
    expect(() => parseGitPluginUrl('https://github.com/a/b', { ref: '--upload-pack=x' })).toThrow();
  });
});

describe('install from a Git repository (KR-122)', () => {
  it('clones the folder, records the commit, and finds updates', async () => {
    const { repo, work } = makeRepo();
    const result = await installPluginFromGit(workspaceRoot, { url: repo, path: 'plugins/notes' });
    expect(result.success).toBe(true);
    expect(result.plugin?.name).toBe('notes');
    const record = getPluginRecord(workspaceRoot, 'notes')!;
    expect(record.source).toMatchObject({ type: 'git', url: repo, path: 'plugins/notes' });
    const firstCommit = (record.source as { commit: string }).commit;
    expect(firstCommit).toBe(git(work, 'rev-parse', 'HEAD'));

    expect((await checkPluginUpdates(workspaceRoot))[0]).toMatchObject({ name: 'notes', status: 'up-to-date' });

    // A new commit upstream: the check finds it, the update installs it and keeps the customization
    updatePluginCustomization(workspaceRoot, 'notes', { keywords: ['memo'] });
    write(join(work, 'plugins', 'notes', 'commands', 'list.md'), '---\ndescription: List notes\n---\nList the notes.\n');
    git(work, 'add', '.');
    git(work, 'commit', '-q', '-m', 'second');
    git(work, 'push', '-q', 'origin', 'main');
    const check = (await checkPluginUpdates(workspaceRoot))[0]!;
    expect(check.status).toBe('available');
    expect(check.latest).toBe(git(work, 'rev-parse', 'HEAD'));
    expect(getPluginRecord(workspaceRoot, 'notes')!.update?.status).toBe('available');

    const updated = await updatePlugin(workspaceRoot, 'notes');
    expect(updated.success).toBe(true);
    const plugin = loadInstalledPlugin(workspaceRoot, 'notes')!;
    expect(plugin.commands.map(c => c.name).sort()).toEqual(['add', 'list']);
    expect(plugin.activation.keywords).toEqual(['memo']);
    expect(getPluginRecord(workspaceRoot, 'notes')!.update).toBeUndefined();
    expect((getPluginRecord(workspaceRoot, 'notes')!.source as { commit: string }).commit).toBe(check.latest!);
  });

  it('asks for a folder when the repository holds several plugins', async () => {
    const { repo } = makeRepo();
    const result = await installPluginFromGit(workspaceRoot, repo);
    expect(result.success).toBe(false);
    expect(result.error).toContain('No single plugin');
  });

  it('installs from a local repository path where git may not read folders on its own (a cloud workspace)', async () => {
    const { repo, work } = makeRepo();
    const config = join(tempDir, 'gitconfig');
    write(config, '[protocol]\n\tallow = never\n[protocol "https"]\n\tallow = always\n');
    const before = process.env.GIT_CONFIG_GLOBAL;
    process.env.GIT_CONFIG_GLOBAL = config;
    try {
      const result = await installPluginFromGit(workspaceRoot, { url: repo, path: 'plugins/notes' });
      expect(result.error).toBeUndefined();
      expect(result.success).toBe(true);
      expect((await installPluginFromGit(workspaceRoot, { url: `file://${work}`, path: 'plugins/todo' })).success).toBe(true);
      expect((await checkPluginUpdates(workspaceRoot)).map(check => check.error)).toEqual([undefined, undefined]);
    } finally {
      if (before === undefined) delete process.env.GIT_CONFIG_GLOBAL;
      else process.env.GIT_CONFIG_GLOBAL = before;
    }
  });

  it("says what a credential helper refused, without git's own line about the helper", () => {
    const helper = "fatal: credential helper '/opt/bin/git-credential' told us to quit";
    expect(gitErrorText(`This repository is not connected to this cloud workspace.\n${helper}\n`)).toBe(
      'This repository is not connected to this cloud workspace.',
    );
    expect(gitErrorText(helper)).toBe(helper);
    expect(gitErrorText('a\nb\nc\nd\n')).toBe('b c d');
  });

  it('reports a clone failure', async () => {
    const result = await installPluginFromGit(workspaceRoot, join(tempDir, 'missing.git'));
    expect(result.success).toBe(false);
    expect(result.error).toContain('Could not clone');
  });

  it('refuses a plugin with an unexpected name', async () => {
    const { repo } = makeRepo();
    const result = await installPluginFromGit(workspaceRoot, { url: repo, path: 'plugins/todo' }, { expectedName: 'notes' });
    expect(result.success).toBe(false);
  });
});

describe('removeGitClone', () => {
  it('removes a clone whose object files are read-only, and does nothing when the folder is gone', () => {
    const { repo } = makeRepo();
    const clone = join(tempDir, 'clone');
    git(tempDir, 'clone', '-q', repo, clone);
    // Git makes its objects read-only; on Windows Electron's rmSync refused them with EPERM (DSK-06)
    let readOnly = 0;
    const lock = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) lock(path);
        else { chmodSync(path, 0o444); readOnly++; }
      }
    };
    lock(join(clone, '.git', 'objects'));
    expect(readOnly).toBeGreaterThan(0);
    removeGitClone(clone);
    expect(existsSync(clone)).toBe(false);
    removeGitClone(clone);
  });
});

describe('upload a plugin file (CW-26)', () => {
  const pluginZip = (prefix = 'notes/') => zipSync({
    [`${prefix}.claude-plugin/plugin.json`]: strToU8(JSON.stringify({ name: 'notes', version: '2.0.0' })),
    [`${prefix}commands/add.md`]: strToU8('---\ndescription: Add\n---\nAdd $ARGUMENTS\n'),
    '__MACOSX/._notes': strToU8('junk'),
  });

  it('installs a .plugin file with the plugin in a top folder', async () => {
    const result = await installPluginFromArchive(workspaceRoot, 'notes.plugin', pluginZip());
    expect(result.success).toBe(true);
    expect(result.plugin?.name).toBe('notes');
    expect(getPluginRecord(workspaceRoot, 'notes')!.source).toEqual({ type: 'upload', fileName: 'notes.plugin' });
    expect(existsSync(join(workspaceRoot, 'plugins', 'notes', '__MACOSX'))).toBe(false);
  });

  it('names a plugin without manifest after the file', async () => {
    const zip = zipSync({ 'skills/plan/SKILL.md': strToU8('---\nname: Plan\ndescription: Plan the day\n---\nPlan.\n') });
    const result = await installPluginFromArchive(workspaceRoot, 'Day Planner.zip', zip);
    expect(result.success).toBe(true);
    expect(result.plugin?.name).toBe('day-planner');
  });

  it('rejects other files, broken zips and unsafe paths', async () => {
    expect((await installPluginFromArchive(workspaceRoot, 'notes.tar', pluginZip())).error).toContain('.zip or .plugin');
    expect((await installPluginFromArchive(workspaceRoot, 'notes.zip', strToU8('not a zip'))).error).toContain('not a valid zip');
    expect(safeArchivePath('../../etc/passwd')).toBeNull();
    expect(safeArchivePath('C:/x')).toBeNull();
    expect(safeArchivePath('a//b/./c')).toBe('a/b/c');
    const evil = zipSync({ '../evil.txt': strToU8('x'), 'notes/plugin.json': strToU8('{"name":"notes"}') });
    expect((await installPluginFromArchive(workspaceRoot, 'evil.zip', evil)).error).toContain('Unsafe path');
    expect(existsSync(join(tempDir, 'evil.txt'))).toBe(false);
  });
});

describe('update checks for local folders', () => {
  it('sees changes in the source folder and reinstalls them', async () => {
    const src = join(tempDir, 'notes-src');
    write(join(src, 'plugin.json'), JSON.stringify({ name: 'notes', version: '1.0.0' }));
    write(join(src, 'commands', 'add.md'), 'Add $ARGUMENTS\n');
    expect((await installPluginFromFolder(workspaceRoot, src)).success).toBe(true);
    expect((await checkPluginUpdates(workspaceRoot))[0]!.status).toBe('up-to-date');

    write(join(src, 'commands', 'add.md'), 'Add a note: $ARGUMENTS\n');
    expect((await checkPluginUpdates(workspaceRoot))[0]!.status).toBe('available');
    // A local edit to the installed copy is reported when the update replaces it
    write(join(workspaceRoot, 'plugins', 'notes', 'commands', 'mine.md'), 'mine\n');
    const updated = await updatePlugin(workspaceRoot, 'notes');
    expect(updated.success).toBe(true);
    expect(updated.issues.some(i => i.message.includes('Local edits'))).toBe(true);
    expect(readFileSync(join(workspaceRoot, 'plugins', 'notes', 'commands', 'add.md'), 'utf-8')).toContain('Add a note');
  });

  it('cannot check uploads', async () => {
    const zip = zipSync({ 'plugin.json': strToU8('{"name":"solo"}'), 'commands/a.md': strToU8('A\n') });
    await installPluginFromArchive(workspaceRoot, 'solo.zip', zip);
    expect((await checkPluginUpdates(workspaceRoot))[0]).toMatchObject({ name: 'solo', status: 'unknown' });
    expect((await updatePlugin(workspaceRoot, 'solo')).success).toBe(false);
  });
});

describe('published plugins', () => {
  it('reads agents whose frontmatter is not strict YAML', async () => {
    const src = join(tempDir, 'review-src');
    write(join(src, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'review' }));
    write(join(src, 'agents', 'checker.md'), '---\nname: checker\ndescription: Use this agent when: the code changed. Examples: <example>Context: a PR</example>\nmodel: inherit\n---\nCheck the code.\n');
    write(join(src, 'agents', 'block.md'), '---\nname: block\ndescription: |\n  Use this agent: always.\n  Second line.\n---\nBlock agent.\n');
    const result = await installPluginFromFolder(workspaceRoot, src);
    expect(result.success).toBe(true);
    const agents = loadInstalledPlugin(workspaceRoot, 'review')!.agents;
    expect(agents.find(a => a.name === 'checker')!.description).toContain('Examples: <example>Context: a PR</example>');
    expect(agents.find(a => a.name === 'block')!.description).toBe('Use this agent: always.\nSecond line.');
  });
});

describe('findPluginRoot', () => {
  it('finds the single plugin folder', () => {
    const dir = join(tempDir, 'x');
    write(join(dir, 'outer', 'inner', '.claude-plugin', 'plugin.json'), '{"name":"inner"}');
    expect(findPluginRoot(dir)).toBe(join(dir, 'outer', 'inner'));
    write(join(dir, 'other', 'two', 'plugin.json'), '{"name":"two"}');
    expect(findPluginRoot(dir)).toBeNull();
  });
});
