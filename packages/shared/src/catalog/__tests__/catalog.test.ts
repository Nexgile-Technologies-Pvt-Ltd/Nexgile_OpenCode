/**
 * Catalog (#63): registries (curated, user, managed), parsing, offline cache,
 * installing plugin and connector entries, and the listing (CW-25, CW-34, KR-120, KR-122).
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { createServer, type Server } from 'http';
import { tmpdir } from 'os';
import { join } from 'path';
import { pathToFileURL } from 'url';
import {
  BUILTIN_REGISTRY_ID,
  MANAGED_CATALOG_ENV,
  addCatalogRegistry,
  buildCatalogListing,
  findCatalogEntry,
  getBuiltinRegistry,
  getCatalogSettingsView,
  installCatalogEntry,
  invalidateCatalogCache,
  loadCatalogRegistries,
  parseRegistryDocument,
  removeCatalogRegistry,
  setCatalogRegistryEnabled,
} from '../index.ts';
import { loadSourceConfig } from '../../sources/storage.ts';
import { getPluginRecord, loadInstalledPlugin } from '../../plugins/index.ts';

let tempDir: string;
let configDir: string;
let workspaceRoot: string;

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content);
}

/** A local plugin folder and a registry JSON listing it, an MCP server and an API */
function makeRegistry(): { registryPath: string; pluginDir: string } {
  const pluginDir = join(tempDir, 'plugins-src', 'standup');
  write(join(pluginDir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'standup', version: '1.0.0' }));
  write(join(pluginDir, 'commands', 'notes.md'), '---\ndescription: Standup notes\n---\nWrite standup notes.\n');
  const registryPath = join(tempDir, 'acme-registry.json');
  write(registryPath, JSON.stringify({
    name: 'Acme',
    entries: [
      { id: 'standup', kind: 'plugin', name: 'Standup', description: 'Standup notes', install: { type: 'local', path: pluginDir } },
      { id: 'acme-docs', kind: 'mcp', name: 'Acme Docs', description: 'Internal docs', icon: '📘', mcp: { type: 'http', url: 'https://mcp.acme.test/mcp', authType: 'oauth' }, setup: 'Sign in with SSO.' },
      { id: 'bad id', kind: 'mcp', name: 'Bad' },
    ],
    apis: [{ id: 'acme-status', name: 'Acme Status', description: 'Service status', api: { baseUrl: 'https://status.acme.test', authType: 'none' } }],
  }));
  return { registryPath, pluginDir };
}

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'catalog-test-'));
  configDir = join(tempDir, 'config');
  workspaceRoot = join(tempDir, 'workspace');
  mkdirSync(configDir, { recursive: true });
  mkdirSync(workspaceRoot, { recursive: true });
  delete process.env[MANAGED_CATALOG_ENV];
  invalidateCatalogCache();
});

afterEach(() => {
  delete process.env[MANAGED_CATALOG_ENV];
  rmSync(tempDir, { recursive: true, force: true });
});

describe('registry parsing', () => {
  it('keeps valid entries and reports bad ones', () => {
    const { document, errors } = parseRegistryDocument({
      entries: [
        { id: 'a', kind: 'mcp', name: 'A', mcp: { command: 'npx', args: ['a'] } },
        { id: 'a', kind: 'mcp', name: 'Again', mcp: { command: 'npx' } },
        { id: 'b', kind: 'api', name: 'B', api: { baseUrl: 'ftp://x' } },
        { id: 'c', kind: 'plugin', name: 'C', install: { url: 'https://github.com/x/y' } },
        { id: 'd', kind: 'thing', name: 'D' },
      ],
    });
    expect(document.entries.map(e => e.id)).toEqual(['a', 'c']);
    expect(document.entries[0]).toMatchObject({ mcp: { type: 'stdio', command: 'npx', args: ['a'] } });
    expect(document.entries[1]).toMatchObject({ install: { type: 'git', url: 'https://github.com/x/y' } });
    expect(errors.length).toBe(3);
    expect(() => parseRegistryDocument({ name: 'empty' })).toThrow();
  });

  it('ships a valid curated registry', () => {
    const builtin = getBuiltinRegistry();
    const { document, errors } = parseRegistryDocument(JSON.parse(JSON.stringify(builtin)));
    expect(errors).toEqual([]);
    expect(document.entries.length).toBe(builtin.entries.length);
    for (const kind of ['plugin', 'mcp', 'api']) expect(builtin.entries.some(e => e.kind === kind)).toBe(true);
  });
});

describe('registries (KR-120)', () => {
  it('lists the curated registry offline and adds a file registry', async () => {
    const { registryPath } = makeRegistry();
    let registries = await loadCatalogRegistries({ configDir });
    // The live MCP registries (MCP-01) list no entries here: the MCP marketplace searches them
    expect(registries.map(r => r.status.id)).toEqual(['mcp-registry', 'smithery', BUILTIN_REGISTRY_ID]);
    expect(registries.filter(r => r.status.kind === 'live').every(r => r.entries.length === 0)).toBe(true);

    const added = addCatalogRegistry('Acme', pathToFileURL(registryPath).href, configDir);
    expect(added.id).toBe('acme');
    registries = await loadCatalogRegistries({ configDir });
    const acme = registries.find(r => r.status.id === 'acme')!;
    expect(acme.entries.map(e => e.id)).toEqual(['standup', 'acme-docs', 'acme-status']);
    // Three of its four entries are there: it did load, and says which one is missing and why
    expect(acme.status.error).toBeUndefined();
    expect(acme.status.entryCount).toBe(3);
    expect(acme.status.skipped).toEqual({ count: 1, reasons: [expect.any(String)] });

    setCatalogRegistryEnabled(BUILTIN_REGISTRY_ID, false, configDir);
    registries = await loadCatalogRegistries({ configDir });
    expect(registries.find(r => r.status.builtin)!.entries).toEqual([]);

    expect(removeCatalogRegistry('acme', configDir)).toBe(true);
    expect((await loadCatalogRegistries({ configDir })).some(r => r.status.id === 'acme')).toBe(false);
  });

  it('fetches an http registry and falls back to the cached copy when offline', async () => {
    const { registryPath } = makeRegistry();
    const body = readFileSync(registryPath, 'utf-8');
    let up = true;
    const server: Server = createServer((_req, res) => {
      if (!up) { res.statusCode = 503; res.end(); return; }
      res.setHeader('content-type', 'application/json');
      res.end(body);
    });
    await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
    try {
      const port = (server.address() as { port: number }).port;
      addCatalogRegistry('Remote', `http://127.0.0.1:${port}/registry.json`, configDir);
      let remote = (await loadCatalogRegistries({ configDir, refresh: true })).find(r => r.status.id === 'remote')!;
      expect(remote.entries.length).toBe(3);
      expect(remote.status.fromCache).toBeUndefined();
      up = false;
      remote = (await loadCatalogRegistries({ configDir, refresh: true })).find(r => r.status.id === 'remote')!;
      expect(remote.entries.length).toBe(3);
      expect(remote.status.fromCache).toBe(true);
      expect(remote.status.error).toContain('503');
    } finally {
      server.close();
    }
  });

  it('takes a registry once, and over plain http only from this computer', () => {
    addCatalogRegistry('Acme', 'https://plugins.acme.test/registry.json', configDir);
    expect(() => addCatalogRegistry('Acme again', ' https://Plugins.acme.test/registry.json/ ', configDir)).toThrow('already, as "Acme"');
    expect(() => addCatalogRegistry('Open', 'http://plugins.acme.test/registry.json', configDir)).toThrow('https://');
    expect(() => addCatalogRegistry('Not here', 'http://localhost.acme.test/registry.json', configDir)).toThrow('https://');
    addCatalogRegistry('Mine', 'http://localhost:4000/registry.json', configDir);
    expect(getCatalogSettingsView(configDir).settings.registries.map(r => r.name)).toEqual(['Acme', 'Mine']);
  });

  it('applies managed settings from an organization', async () => {
    const { registryPath } = makeRegistry();
    const managedPath = join(tempDir, 'managed.json');
    write(managedPath, JSON.stringify({
      registries: [{ id: 'corp', name: 'Corp registry', url: registryPath }],
      includeBuiltin: false,
      allowCustomRegistries: false,
    }));
    process.env[MANAGED_CATALOG_ENV] = managedPath;
    const view = getCatalogSettingsView(configDir);
    expect(view.includeBuiltin).toBe(false);
    expect(view.allowCustomRegistries).toBe(false);
    expect(() => addCatalogRegistry('Mine', registryPath, configDir)).toThrow();
    const registries = await loadCatalogRegistries({ configDir, refresh: true });
    expect(registries.find(r => r.status.id === 'corp')).toMatchObject({ status: { managed: true, entryCount: 3 } });
    expect(registries.find(r => r.status.builtin)!.entries).toEqual([]);
  });
});

describe('installing entries (CW-25, CW-34, KR-122)', () => {
  it('installs a plugin entry and adds connectors as workspace sources', async () => {
    const { registryPath } = makeRegistry();
    addCatalogRegistry('Acme', registryPath, configDir);
    const registries = await loadCatalogRegistries({ configDir });

    let listing = buildCatalogListing(workspaceRoot, registries);
    expect(listing.entries.filter(e => e.registryId === 'acme').every(e => !e.installed)).toBe(true);

    const plugin = (await findCatalogEntry('acme', 'standup', configDir))!;
    const pluginResult = await installCatalogEntry(workspaceRoot, 'acme', plugin.entry);
    expect(pluginResult).toMatchObject({ success: true, kind: 'plugin', pluginName: 'standup' });
    expect(getPluginRecord(workspaceRoot, 'standup')!.catalog).toEqual({ registryId: 'acme', entryId: 'standup' });
    expect(loadInstalledPlugin(workspaceRoot, 'standup')!.commands[0]!.invocationName).toBe('/standup:notes');

    const mcp = (await findCatalogEntry('acme', 'acme-docs', configDir))!;
    const mcpResult = await installCatalogEntry(workspaceRoot, 'acme', mcp.entry);
    expect(mcpResult).toMatchObject({ success: true, kind: 'mcp', sourceSlug: 'acme-docs' });
    expect(loadSourceConfig(workspaceRoot, 'acme-docs')).toMatchObject({
      type: 'mcp', catalog: 'acme/acme-docs', icon: '📘',
      mcp: { transport: 'http', url: 'https://mcp.acme.test/mcp', authType: 'oauth' },
    });
    // Adding again returns the same source
    expect((await installCatalogEntry(workspaceRoot, 'acme', mcp.entry)).sourceSlug).toBe('acme-docs');

    const api = (await findCatalogEntry('acme', 'acme-status', configDir))!;
    expect((await installCatalogEntry(workspaceRoot, 'acme', api.entry)).sourceSlug).toBe('acme-status');
    expect(loadSourceConfig(workspaceRoot, 'acme-status')).toMatchObject({ type: 'api', api: { baseUrl: 'https://status.acme.test', authType: 'none' } });

    listing = buildCatalogListing(workspaceRoot, registries);
    const acme = listing.entries.filter(e => e.registryId === 'acme');
    expect(acme.map(e => [e.entry.id, e.installed, e.installedAs])).toEqual([
      ['standup', true, 'standup'],
      ['acme-docs', true, 'acme-docs'],
      ['acme-status', true, 'acme-status'],
    ]);
  });

  it('turns curated MCP entries into source configs', async () => {
    const registries = await loadCatalogRegistries({ configDir });
    const builtin = registries.find(r => r.status.builtin)!;
    const playwright = builtin.entries.find(e => e.id === 'playwright')!;
    const result = await installCatalogEntry(workspaceRoot, BUILTIN_REGISTRY_ID, playwright);
    expect(result.success).toBe(true);
    expect(loadSourceConfig(workspaceRoot, result.sourceSlug!)).toMatchObject({
      type: 'mcp', mcp: { transport: 'stdio', command: 'npx', args: ['-y', '@playwright/mcp@latest'] },
    });
  });
});
