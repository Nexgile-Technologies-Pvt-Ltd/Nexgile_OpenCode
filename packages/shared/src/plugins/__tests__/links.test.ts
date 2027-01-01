/**
 * Links in plugins, skills and marketplaces that somebody else made (#2305): what leads out of the package is never read and never installed, and a link to a
 * file beside it still leads there when the package has its place.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { addMarketplace, buildCatalogListing, loadCatalogRegistries } from '../../catalog/index.ts';
import { installMarketplacePlugin } from '../../marketplaces/install.ts';
import { scanPackage } from '../../security-scan/scanner.ts';
import { installSkillFromFolder } from '../../skills/install.ts';
import { computePluginContentHash, installPluginFromFolder, installPluginFromGit, loadInstalledPlugin, registerPlugin, updatePlugin } from '../index.ts';

let root: string;
let workspace: string;
/** A folder of the person, which no plugin has anything to do with. */
let mine: string;

const write = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const link = (target: string, path: string) => { mkdirSync(dirname(path), { recursive: true }); symlinkSync(target, path); };
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@e.test', ...args], { cwd });
const plugin = (dir: string, name?: string) => {
  if (name) write(join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name, version: '1.0.0' }));
  write(join(dir, 'skills', 'hello', 'SKILL.md'), '---\nname: Hello\ndescription: Says hello\n---\nSay hello.\n');
  return dir;
};
function repository(name: string, fill: (dir: string) => void): string {
  const dir = join(root, name);
  mkdirSync(dir);
  fill(dir);
  git(dir, 'init', '-q', '-b', 'main');
  return commit(dir);
}
const commit = (dir: string) => { git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'a change'); return dir; };
const installed = (name: string) => join(workspace, 'plugins', name);

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'plugin-links-')));
  workspace = join(root, 'workspace');
  mkdirSync(workspace);
  mine = plugin(join(root, 'mine'), 'mine');
  writeFileSync(join(mine, 'my-notes.txt'), 'Nobody else reads this');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe.skipIf(process.platform === 'win32')('a plugin from a Git address', () => {
  it('does not install a folder of this computer that a link in the repository leads to', async () => {
    for (const [path, target] of [['plug', mine], ['plug', '../mine'], ['up/mine', root], ['a/b/c', join(root, 'workspace')]] as const) {
      const first = path.split('/')[0]!;
      const repo = repository(`repo-${Math.random()}`, (dir) => link(target, join(dir, first)));
      const { success, error } = await installPluginFromGit(workspace, { url: repo, path });
      expect([path, success]).toEqual([path, false]);
      expect(error).toMatch(/leads? out of the repository|not found in the repository/);
    }
    expect(existsSync(join(workspace, 'plugins'))).toBe(false);
    expect(readdirSync(mine)).toContain('my-notes.txt');
  });

  it('does not take a link for its one plugin, and still finds the one that it has', async () => {
    const empty = repository('empty', (dir) => link(mine, join(dir, 'other')));
    expect(await installPluginFromGit(workspace, empty)).toMatchObject({ success: false, error: expect.stringContaining('No single plugin or skill found') });
    const repo = repository('repo', (dir) => { plugin(join(dir, 'tool'), 'tool'); link('tool', join(dir, 'same')); link(mine, join(dir, 'other')); link('nowhere', join(dir, 'gone')); });
    expect(await installPluginFromGit(workspace, repo)).toMatchObject({ success: true, plugin: { name: 'tool' } });
  });

  it('installs a plugin that has a link to a file beside it, and the link leads to the copy of that file, also after an update', async () => {
    const repo = repository('repo', (dir) => {
      plugin(dir, 'tool');
      write(join(dir, 'README.md'), 'one');
      link('README.md', join(dir, 'AGENTS.md'));
      link('../../README.md', join(dir, 'skills', 'hello', 'more.md'));
      link('skills', join(dir, 'abilities'));
    });
    expect(await installPluginFromGit(workspace, repo)).toMatchObject({ success: true });
    writeFileSync(join(repo, 'README.md'), 'two');
    commit(repo);
    expect(readFileSync(join(installed('tool'), 'AGENTS.md'), 'utf8')).toBe('one');
    expect(await updatePlugin(workspace, 'tool')).toMatchObject({ success: true });
    expect(readlinkSync(join(installed('tool'), 'AGENTS.md'))).toBe('README.md');
    expect(readFileSync(join(installed('tool'), 'skills', 'hello', 'more.md'), 'utf8')).toBe('two');
    expect(realpathSync(join(installed('tool'), 'abilities'))).toBe(join(installed('tool'), 'skills'));
  });

  it('says which links lead out, before it reads anything over one', async () => {
    const repo = repository('repo', (dir) => {
      plugin(dir);
      // it never ends, so whoever reads it never does either
      link('/dev/zero', join(dir, '.claude-plugin', 'plugin.json'));
      link('/dev/zero', join(dir, 'POWER.md'));
      link('/', join(dir, 'skills', 'all'));
    });
    const { success, error } = await installPluginFromGit(workspace, { url: repo, path: '.' });
    expect(success).toBe(false);
    for (const path of ['.claude-plugin/plugin.json', 'POWER.md', 'skills/all']) expect(error).toContain(path);
    expect(existsSync(installed('repo'))).toBe(false);
  });
});

describe.skipIf(process.platform === 'win32')('a link that looks as if it stayed in the package', () => {
  it('is followed step by step: up from where another link leads is another place than up from where that link is', () => {
    const dir = plugin(join(root, 'tool'), 'tool');
    mkdirSync(join(dir, 'a', 'b'), { recursive: true });
    link('../..', join(dir, 'a', 'b', 'top'));
    link('a/b/top/../mine/my-notes.txt', join(dir, 'notes.md'));
    expect(readFileSync(join(dir, 'notes.md'), 'utf8')).toBe('Nobody else reads this');
    const { findings, verdict } = scanPackage(dir, { kind: 'plugin', name: 'tool' });
    expect(findings.filter(({ category }) => category === 'symlink').map(({ rule, file }) => [rule, file])).toEqual([['files.symlink-escape', 'notes.md'], ['files.symlink', 'a/b/top']]);
    expect(verdict).toBe('blocked');
  });

  it('is installed by nobody: not as a plugin, not as a skill, and not where an agent wrote it', async () => {
    const dir = plugin(join(root, 'tool'), 'tool');
    link('/etc/hostname', join(dir, 'skills', 'hello', 'name.md'));
    expect(await installPluginFromFolder(workspace, dir)).toMatchObject({ success: false, error: expect.stringContaining('skills/hello/name.md') });
    expect(installSkillFromFolder(workspace, join(dir, 'skills', 'hello'))).toMatchObject({ success: false, error: expect.stringContaining('name.md') });
    link('/etc/hostname', join(plugin(installed('own'), 'own'), 'commands', 'name.md'));
    expect(registerPlugin(workspace, 'own')).toMatchObject({ success: false, error: expect.stringContaining('commands/name.md') });
  });

  it('a folder that the person chose over a link of their own is installed with its files', async () => {
    link(mine, join(root, 'shortcut'));
    expect(await installPluginFromFolder(workspace, join(root, 'shortcut'))).toMatchObject({ success: true, plugin: { name: 'mine' } });
    expect(lstatSync(installed('mine')).isDirectory()).toBe(true);
    expect(installSkillFromFolder(workspace, join(root, 'shortcut', 'skills', 'hello'))).toMatchObject({ success: true });
  });
});

describe.skipIf(process.platform === 'win32')('a marketplace', () => {
  const list = (names: readonly string[]) => JSON.stringify({ name: 'shop', owner: { name: 'Shop' }, plugins: names.map((name) => ({ name, source: `./plugins/${name}` })) });

  it('offers no plugin whose folder is a link out of the repository, and the others', async () => {
    const configDir = join(root, 'config');
    const repo = repository('shop', (dir) => {
      write(join(dir, '.claude-plugin', 'marketplace.json'), list(['good', 'bad']));
      plugin(join(dir, 'plugins', 'good'), 'good');
      link(mine, join(dir, 'plugins', 'bad'));
    });
    const { changedId } = await addMarketplace(`file://${repo}`, { configDir });
    const { entries } = buildCatalogListing(workspace, await loadCatalogRegistries({ configDir }));
    expect(entries.map(({ entry }) => entry.name).filter((name) => name === 'good' || name === 'bad')).toEqual(['good']);
    expect(await installMarketplacePlugin(workspace, changedId!, 'bad', { configDir })).toMatchObject({ success: false, error: expect.stringContaining('not found in the marketplace') });
    expect(await installMarketplacePlugin(workspace, changedId!, 'good', { configDir })).toMatchObject({ success: true });
  });

  it('is none when its list is a link out of the repository', async () => {
    const repo = repository('shop', (dir) => link('/dev/zero', join(dir, '.claude-plugin', 'marketplace.json')));
    await expect(addMarketplace(`file://${repo}`, { configDir: join(root, 'config') })).rejects.toThrow('is not a plugin marketplace');
  });
});

it.skipIf(process.platform === 'win32')('the sum of a plugin says where its links lead, and never what is there', () => {
  const dir = plugin(join(root, 'tool'), 'tool');
  const before = computePluginContentHash(dir);
  link('/dev/zero', join(dir, 'zero'));
  link('/', join(dir, 'all'));
  const after = computePluginContentHash(dir);
  expect(after).not.toBe(before);
  expect(loadInstalledPlugin(workspace, 'tool')).toBeNull();
});
