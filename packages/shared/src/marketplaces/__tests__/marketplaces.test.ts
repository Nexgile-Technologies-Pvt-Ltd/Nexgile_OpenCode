/**
 * Plugin marketplaces (#64, CW-29): the Claude Code marketplace.json format,
 * adding a marketplace from GitHub shorthand, a Git URL or a local folder,
 * curated and managed marketplaces, the catalog, installs, refresh, update
 * checks and removal. Repositories are local, so the tests need git but no network.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { execFileSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  CURATED_MARKETPLACES,
  MANAGED_CATALOG_ENV,
  addMarketplace,
  buildCatalogListing,
  findCatalogEntry,
  installCatalogEntry,
  invalidateCatalogCache,
  listMarketplaces,
  loadCatalogRegistries,
  marketplaceCloneDir,
  marketplaceSourceKey,
  parseMarketplaceInput,
  parseMarketplaceManifest,
  refreshMarketplaces,
  removeMarketplace,
  setMarketplaceEnabled,
} from '../../catalog/index.ts';
import { checkPluginUpdates, getPluginRecord, loadInstalledPlugin, uninstallPlugin, updatePlugin } from '../../plugins/index.ts';

let tempDir: string;
let configDir: string;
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

/** Commit everything in a working copy and push it to its bare repository */
function commitAndPush(work: string, message: string): void {
  git(work, 'add', '.');
  git(work, 'commit', '-q', '-m', message);
  git(work, 'push', '-q', 'origin', 'main');
}

function initBare(work: string, bare: string): void {
  git(work, 'init', '-q', '-b', 'main');
  git(work, 'add', '.');
  git(work, 'commit', '-q', '-m', 'first');
  git(tempDir, 'clone', '-q', '--bare', work, bare);
  git(work, 'remote', 'add', 'origin', bare);
}

/**
 * A marketplace repository (bare) listing:
 * - alpha: ./plugins/alpha with a plugin.json
 * - gamma: ./plugins/gamma without one (strict: false, the entry is the manifest)
 * - beta: a separate Git repository (url source)
 * - a npm source the app does not support (skipped)
 */
function makeMarketplace(): { bare: string; work: string; betaBare: string; betaWork: string } {
  const betaWork = join(tempDir, 'beta-work');
  write(join(betaWork, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'beta', version: '1.0.0' }));
  write(join(betaWork, 'commands', 'hello.md'), '---\ndescription: Say hello\n---\nSay hello.\n');
  const betaBare = join(tempDir, 'beta.git');
  initBare(betaWork, betaBare);

  const work = join(tempDir, 'market-work');
  write(join(work, '.claude-plugin', 'marketplace.json'), JSON.stringify({
    name: 'team-tools',
    owner: { name: 'Team' },
    metadata: { description: 'Tools for the team', version: '1.0.0' },
    plugins: [
      { name: 'alpha', source: './plugins/alpha', description: 'Alpha helper', version: '1.0.0', keywords: ['alpha'] },
      { name: 'gamma', source: './plugins/gamma', description: 'Gamma helper', version: '0.1.0', strict: false, author: { name: 'Gina' } },
      { name: 'beta', source: { source: 'url', url: betaBare }, description: 'Beta from its own repository' },
      { name: 'npm-thing', source: { source: 'npm', package: 'npm-thing' } },
    ],
  }));
  write(join(work, 'plugins', 'alpha', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'alpha', version: '1.0.0' }));
  write(join(work, 'plugins', 'alpha', 'commands', 'run.md'), '---\ndescription: Run alpha\n---\nRun alpha.\n');
  write(join(work, 'plugins', 'gamma', 'commands', 'go.md'), '---\ndescription: Go gamma\n---\nGo gamma.\n');
  const bare = join(tempDir, 'market.git');
  initBare(work, bare);
  return { bare, work, betaBare, betaWork };
}

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'marketplaces-test-'));
  configDir = join(tempDir, 'config');
  workspaceRoot = join(tempDir, 'workspace');
  mkdirSync(configDir, { recursive: true });
  mkdirSync(workspaceRoot, { recursive: true });
  // No managed file unless a test writes one
  process.env[MANAGED_CATALOG_ENV] = join(tempDir, 'managed-catalog.json');
  invalidateCatalogCache();
});

afterEach(() => {
  delete process.env[MANAGED_CATALOG_ENV];
  invalidateCatalogCache();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('parseMarketplaceManifest', () => {
  it('reads relative, github, url and git-subdir sources and skips the rest', () => {
    const manifest = parseMarketplaceManifest({
      name: 'acme',
      owner: { name: 'Acme' },
      metadata: { pluginRoot: './plugins', description: 'Acme plugins' },
      plugins: [
        { name: 'formatter', source: 'formatter' },
        { name: 'linter', source: './tools/linter' },
        { name: 'reviewer', source: { source: 'github', repo: 'acme/reviewer', ref: 'v2' } },
        { name: 'docs', source: { source: 'git-subdir', url: 'https://git.acme.com/mono.git', path: 'tools/docs' } },
        { name: 'pinned', source: { source: 'url', url: 'https://git.acme.com/pinned.git', sha: 'a'.repeat(40) } },
        { name: 'escape', source: '../outside' },
        { name: 'pip-thing', source: { source: 'pip', package: 'x' } },
        { name: 'formatter', source: './again' },
        { source: './nameless' },
      ],
    });
    expect(manifest.name).toBe('acme');
    expect(manifest.owner).toBe('Acme');
    expect(manifest.description).toBe('Acme plugins');
    expect(manifest.plugins.map(p => [p.name, p.source])).toEqual([
      ['formatter', { type: 'relative', path: 'plugins/formatter' }],
      ['linter', { type: 'relative', path: 'tools/linter' }],
      ['reviewer', { type: 'git', url: 'https://github.com/acme/reviewer.git', ref: 'v2', path: undefined }],
      ['docs', { type: 'git', url: 'https://git.acme.com/mono.git', ref: undefined, path: 'tools/docs' }],
      ['pinned', { type: 'git', url: 'https://git.acme.com/pinned.git', ref: 'a'.repeat(40), path: undefined }],
    ]);
    expect(manifest.warnings).toHaveLength(4);
    expect(manifest.warnings.join('\n')).toContain('"escape": the source folder must stay inside the marketplace');
    expect(manifest.warnings.join('\n')).toContain('pip sources are not supported');
    expect(manifest.warnings.join('\n')).toContain('"formatter" is listed twice');
    expect(manifest.warnings.join('\n')).toContain('has no name');
  });

  it('rejects files that are not a marketplace', () => {
    expect(() => parseMarketplaceManifest([])).toThrow('not a JSON object');
    expect(() => parseMarketplaceManifest({ plugins: [] })).toThrow('no "name"');
    expect(() => parseMarketplaceManifest({ name: 'x' })).toThrow('no "plugins" list');
  });
});

describe('parseMarketplaceInput', () => {
  it('reads GitHub shorthand, Git URLs and local folders', () => {
    expect(parseMarketplaceInput('acme/plugins')).toEqual({ type: 'git', url: 'https://github.com/acme/plugins.git' });
    expect(parseMarketplaceInput('acme/plugins#stable')).toEqual({ type: 'git', url: 'https://github.com/acme/plugins.git', ref: 'stable' });
    expect(parseMarketplaceInput('https://github.com/acme/plugins')).toEqual({ type: 'git', url: 'https://github.com/acme/plugins.git' });
    expect(parseMarketplaceInput('git@git.acme.com:team/plugins.git', 'dev')).toEqual({ type: 'git', url: 'git@git.acme.com:team/plugins.git', ref: 'dev' });

    const folder = join(tempDir, 'local-market');
    write(join(folder, '.claude-plugin', 'marketplace.json'), JSON.stringify({ name: 'local', plugins: [] }));
    expect(parseMarketplaceInput(folder)).toEqual({ type: 'local', path: folder });
    expect(parseMarketplaceInput(join(folder, '.claude-plugin', 'marketplace.json'))).toEqual({ type: 'local', path: folder });
    // A folder without a marketplace.json is a repository to clone
    mkdirSync(join(tempDir, 'some.git'));
    expect(parseMarketplaceInput(join(tempDir, 'some.git'))).toEqual({ type: 'git', url: join(tempDir, 'some.git') });
  });

  it('explains what it accepts', () => {
    expect(() => parseMarketplaceInput('  ')).toThrow('owner/repo');
    expect(() => parseMarketplaceInput('not a repo')).toThrow('owner/repo');
    expect(() => parseMarketplaceInput(join(tempDir, 'missing'))).toThrow('Folder not found');
    // A folder that is there but holds neither a marketplace nor a Git repository
    const plain = join(tempDir, 'plain');
    mkdirSync(plain, { recursive: true });
    expect(() => parseMarketplaceInput(plain)).toThrow('This folder has no .claude-plugin/marketplace.json');
    expect(() => parseMarketplaceInput('https://example.com/marketplace.json')).toThrow('not a link to its marketplace.json');
  });

  it('spots the same repository written differently', () => {
    const key = marketplaceSourceKey({ type: 'git', url: 'https://github.com/Acme/Plugins.git' });
    expect(marketplaceSourceKey(parseMarketplaceInput('acme/plugins'))).toBe(key);
    expect(marketplaceSourceKey({ type: 'git', url: 'git@github.com:acme/plugins.git' })).toBe(key);
  });
});

describe('marketplaces', () => {
  it('adds a marketplace from a Git repository and lists its plugins in the catalog', async () => {
    const { bare } = makeMarketplace();
    const view = await addMarketplace(bare, { configDir });
    expect(view.changedId).toBe('team-tools');
    const added = view.marketplaces.find(m => m.id === 'team-tools')!;
    expect(added).toMatchObject({ name: 'team-tools', origin: 'user', enabled: true, locked: false, cloned: true, pluginCount: 3, owner: 'Team' });
    expect(added.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(added.warnings?.join('\n')).toContain('npm sources are not supported');
    expect(existsSync(join(marketplaceCloneDir('team-tools', configDir), '.claude-plugin', 'marketplace.json'))).toBe(true);

    const registries = await loadCatalogRegistries({ configDir });
    const registry = registries.find(r => r.status.id === 'marketplace:team-tools')!;
    expect(registry.status).toMatchObject({ kind: 'marketplace', name: 'team-tools', entryCount: 3, enabled: true, managed: false });
    expect(registry.status.error).toContain('1 plugins skipped');
    const byName = Object.fromEntries(registry.entries.map(e => [e.name, e]));
    expect(byName.alpha).toMatchObject({ kind: 'plugin', publisher: 'Team', install: { type: 'marketplace', marketplace: 'team-tools', plugin: 'alpha', path: 'plugins/alpha' } });
    expect(byName.gamma).toMatchObject({ publisher: 'Gina', pluginName: 'gamma' });
    expect(byName.beta).toMatchObject({ install: { type: 'git', url: bare.replace('market.git', 'beta.git') } });
    // The curated marketplace is listed but off: it adds nothing (and needs no network)
    expect(registries.some(r => r.status.id === `marketplace:${CURATED_MARKETPLACES[0]!.id}`)).toBe(false);
  });

  it('installs, updates and keeps plugins after the marketplace is removed', async () => {
    const { bare, work, betaWork } = makeMarketplace();
    await addMarketplace(bare, { configDir });

    for (const id of ['alpha', 'gamma', 'beta']) {
      const found = (await findCatalogEntry('marketplace:team-tools', id, configDir))!;
      const result = await installCatalogEntry(workspaceRoot, found.registry.id, found.entry, { configDir });
      expect(result).toMatchObject({ success: true, pluginName: id });
    }
    const alpha = getPluginRecord(workspaceRoot, 'alpha')!;
    expect(alpha.source).toMatchObject({ type: 'marketplace', marketplace: 'team-tools', marketplaceName: 'team-tools', plugin: 'alpha', path: 'plugins/alpha' });
    expect(alpha.catalog).toEqual({ registryId: 'marketplace:team-tools', entryId: 'alpha' });
    expect(alpha.scan?.verdict).toBe('clean');
    // strict: false: the entry became the plugin's manifest
    const gamma = loadInstalledPlugin(workspaceRoot, 'gamma')!;
    expect(gamma.manifest).toMatchObject({ name: 'gamma', description: 'Gamma helper', version: '0.1.0' });
    expect(gamma.commands.map(c => c.name)).toEqual(['go']);
    expect(getPluginRecord(workspaceRoot, 'beta')!.source.type).toBe('git');
    const listing = buildCatalogListing(workspaceRoot, await loadCatalogRegistries({ configDir }));
    expect(listing.entries.filter(e => e.registryId === 'marketplace:team-tools' && e.installed).map(e => e.installedAs).sort()).toEqual(['alpha', 'beta', 'gamma']);

    // Nothing changed yet
    let checks = await checkPluginUpdates(workspaceRoot, undefined, { configDir });
    expect(Object.fromEntries(checks.map(c => [c.name, c.status]))).toEqual({ alpha: 'up-to-date', beta: 'up-to-date', gamma: 'up-to-date' });

    // New commits in the marketplace (alpha) and in beta's own repository
    write(join(work, 'plugins', 'alpha', 'commands', 'stop.md'), '---\ndescription: Stop alpha\n---\nStop alpha.\n');
    commitAndPush(work, 'alpha: stop');
    write(join(betaWork, 'commands', 'bye.md'), '---\ndescription: Say bye\n---\nSay bye.\n');
    commitAndPush(betaWork, 'beta: bye');
    checks = await checkPluginUpdates(workspaceRoot, undefined, { configDir });
    expect(Object.fromEntries(checks.map(c => [c.name, c.status]))).toEqual({ alpha: 'available', beta: 'available', gamma: 'up-to-date' });
    expect(listMarketplaces(configDir).marketplaces.find(m => m.id === 'team-tools')!.commit).toBe(git(work, 'rev-parse', 'HEAD'));

    expect(await updatePlugin(workspaceRoot, 'alpha', { configDir })).toMatchObject({ success: true });
    expect(loadInstalledPlugin(workspaceRoot, 'alpha')!.commands.map(c => c.name).sort()).toEqual(['run', 'stop']);
    expect(await updatePlugin(workspaceRoot, 'beta', { configDir })).toMatchObject({ success: true });
    expect(loadInstalledPlugin(workspaceRoot, 'beta')!.commands.map(c => c.name).sort()).toEqual(['bye', 'hello']);
    checks = await checkPluginUpdates(workspaceRoot, ['alpha'], { configDir });
    expect(checks[0]!.status).toBe('up-to-date');

    // Removing the marketplace keeps its plugins; updates then explain why they stopped
    const afterRemove = removeMarketplace('team-tools', configDir);
    expect(afterRemove.marketplaces.some(m => m.id === 'team-tools')).toBe(false);
    expect(existsSync(marketplaceCloneDir('team-tools', configDir))).toBe(false);
    expect(loadInstalledPlugin(workspaceRoot, 'alpha')).not.toBeNull();
    expect((await loadCatalogRegistries({ configDir })).some(r => r.status.id === 'marketplace:team-tools')).toBe(false);
    checks = await checkPluginUpdates(workspaceRoot, ['alpha'], { configDir });
    expect(checks[0]).toMatchObject({ status: 'error' });
    expect(checks[0]!.error).toContain('The marketplace "team-tools" was removed');
    const update = await updatePlugin(workspaceRoot, 'alpha', { configDir });
    expect(update.success).toBe(false);
    expect(update.error).toContain('was removed');
    // Uninstall works as for any plugin
    expect(uninstallPlugin(workspaceRoot, 'alpha').removed).toBe(true);
  });

  it('refreshes (pulls) a marketplace and shows new plugins', async () => {
    const { bare, work } = makeMarketplace();
    await addMarketplace(bare, { configDir });
    const manifestPath = join(work, '.claude-plugin', 'marketplace.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8'));
    manifest.plugins.push({ name: 'delta', source: './plugins/delta', description: 'Delta' });
    writeFileSync(manifestPath, JSON.stringify(manifest));
    write(join(work, 'plugins', 'delta', 'commands', 'd.md'), '---\ndescription: D\n---\nD.\n');
    commitAndPush(work, 'delta');

    const view = await refreshMarketplaces('team-tools', configDir);
    const status = view.marketplaces.find(m => m.id === 'team-tools')!;
    expect(status.commit).toBe(git(work, 'rev-parse', 'HEAD'));
    expect(status.pluginCount).toBe(4);
    expect(status.error).toBeUndefined();
    const registry = (await loadCatalogRegistries({ configDir })).find(r => r.status.id === 'marketplace:team-tools')!;
    expect(registry.entries.map(e => e.name)).toContain('delta');

    // A refresh that fails keeps the last copy and says why
    rmSync(bare, { recursive: true, force: true });
    const failed = (await refreshMarketplaces('team-tools', configDir)).marketplaces.find(m => m.id === 'team-tools')!;
    expect(failed.error).toContain('Could not refresh');
    expect(failed.pluginCount).toBe(4);
  });

  it('turns a marketplace off and on', async () => {
    const { bare } = makeMarketplace();
    await addMarketplace(bare, { configDir });
    await setMarketplaceEnabled('team-tools', false, configDir);
    expect((await loadCatalogRegistries({ configDir })).some(r => r.status.id === 'marketplace:team-tools')).toBe(false);
    await setMarketplaceEnabled('team-tools', true, configDir);
    expect((await loadCatalogRegistries({ configDir })).some(r => r.status.id === 'marketplace:team-tools')).toBe(true);
  });

  it('reads a local folder marketplace in place', async () => {
    const folder = join(tempDir, 'folder-market');
    write(join(folder, '.claude-plugin', 'marketplace.json'), JSON.stringify({ name: 'Folder Market', plugins: [{ name: 'local-one', source: './one' }] }));
    write(join(folder, 'one', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'local-one' }));
    write(join(folder, 'one', 'commands', 'x.md'), '---\ndescription: X\n---\nX.\n');
    const view = await addMarketplace(folder, { configDir });
    expect(view.marketplaces.find(m => m.id === 'folder-market')).toMatchObject({ source: { type: 'local', path: folder }, pluginCount: 1 });
    const found = (await findCatalogEntry('marketplace:folder-market', 'local-one', configDir))!;
    expect(await installCatalogEntry(workspaceRoot, found.registry.id, found.entry, { configDir })).toMatchObject({ success: true });
  });

  it('gives clear errors', async () => {
    const { bare, work } = makeMarketplace();
    await addMarketplace(bare, { configDir });
    await expect(addMarketplace(bare, { configDir })).rejects.toThrow('already added as "team-tools"');
    await expect(addMarketplace(join(tempDir, 'nope.git'), { configDir })).rejects.toThrow('Folder not found');
    // A repository without a marketplace.json
    await expect(addMarketplace(join(tempDir, 'beta.git'), { configDir })).rejects.toThrow('is not a plugin marketplace: No .claude-plugin/marketplace.json found');
    // A marketplace.json that is not JSON
    const other = join(tempDir, 'broken');
    git(tempDir, 'clone', '-q', work, other);
    writeFileSync(join(other, '.claude-plugin', 'marketplace.json'), '{ nope');
    git(other, 'add', '.');
    git(other, 'commit', '-q', '-m', 'broken');
    await expect(addMarketplace(`file://${other}`, { configDir })).rejects.toThrow('marketplace.json is not valid JSON');
    expect(() => removeMarketplace('missing', configDir)).toThrow('not found');
  });

  it('lists curated marketplaces off by default; removing one turns it off', () => {
    const curated = listMarketplaces(configDir).marketplaces.find(m => m.origin === 'curated')!;
    expect(curated).toMatchObject({ id: 'claude-plugins-official', enabled: false, locked: false, cloned: false });
    expect(curated.label).toBe('anthropics/claude-plugins-official');
    removeMarketplace(curated.id, configDir);
    expect(listMarketplaces(configDir).marketplaces.find(m => m.id === curated.id)!.enabled).toBe(false);
  });
});

describe('managed marketplaces', () => {
  it('adds and locks marketplaces, hides curated ones and stops custom ones', async () => {
    const { bare } = makeMarketplace();
    const folder = join(tempDir, 'user-market');
    write(join(folder, '.claude-plugin', 'marketplace.json'), JSON.stringify({ name: 'mine', plugins: [] }));
    await addMarketplace(folder, { configDir });

    writeFileSync(process.env[MANAGED_CATALOG_ENV]!, JSON.stringify({
      marketplaces: [{ id: 'company', name: 'Company plugins', url: bare }],
      allowCustomMarketplaces: false,
      includeCuratedMarketplaces: false,
    }));
    const view = listMarketplaces(configDir);
    expect(view.allowCustom).toBe(false);
    expect(view.managedPath).toBe(process.env[MANAGED_CATALOG_ENV]);
    expect(view.marketplaces.map(m => [m.id, m.origin, m.blocked ?? null])).toEqual([
      ['company', 'managed', null],
      ['mine', 'user', 'custom'],
    ]);
    // Managed marketplaces download on first use and cannot be turned off or removed
    const registries = await loadCatalogRegistries({ configDir });
    expect(registries.find(r => r.status.id === 'marketplace:company')!.status).toMatchObject({ name: 'Company plugins', managed: true, entryCount: 3 });
    expect(registries.some(r => r.status.id === 'marketplace:mine')).toBe(false);
    expect(() => removeMarketplace('company', configDir)).toThrow('managed by your organization');
    await expect(setMarketplaceEnabled('company', false, configDir)).rejects.toThrow('managed by your organization');
    await expect(addMarketplace(join(tempDir, 'beta.git'), { configDir })).rejects.toThrow('does not allow adding marketplaces');
    await expect(setMarketplaceEnabled('mine', true, configDir)).rejects.toThrow('does not allow adding marketplaces');
  });

  it('forbids blocked marketplaces', async () => {
    const { bare } = makeMarketplace();
    await addMarketplace(bare, { configDir });
    writeFileSync(process.env[MANAGED_CATALOG_ENV]!, JSON.stringify({ blockedMarketplaces: [bare, 'anthropics/*'] }));
    const view = listMarketplaces(configDir);
    expect(view.marketplaces.find(m => m.id === 'team-tools')!.blocked).toBe('policy');
    expect(view.marketplaces.find(m => m.origin === 'curated')!.blocked).toBe('policy');
    expect((await loadCatalogRegistries({ configDir })).some(r => r.status.id === 'marketplace:team-tools')).toBe(false);
    removeMarketplace('team-tools', configDir);
    await expect(addMarketplace(bare, { configDir })).rejects.toThrow('does not allow the marketplace');
    await expect(setMarketplaceEnabled('claude-plugins-official', true, configDir)).rejects.toThrow('does not allow the marketplace');
  });
});
