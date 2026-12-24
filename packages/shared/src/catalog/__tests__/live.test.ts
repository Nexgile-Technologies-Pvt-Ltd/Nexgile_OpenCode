/**
 * MCP marketplace (MCP-01, #166): the official MCP Registry and Smithery
 * clients, their normalization, paging, caching, degraded and offline states,
 * and the organization's hidden entries.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  BUILTIN_REGISTRY_ID,
  MANAGED_CATALOG_ENV,
  MCP_REGISTRY_URL_ENV,
  SMITHERY_REGISTRY_URL_ENV,
  findCatalogEntry,
  inferMcpRuntime,
  installCatalogEntry,
  invalidateCatalogCache,
  invalidateLiveRegistryCache,
  liveEntryId,
  loadCatalogRegistries,
  normalizeOfficialServer,
  normalizeSmitheryServer,
  searchMcpMarketplace,
  setCatalogRegistryEnabled,
} from '../index.ts';
import { categorizeMcpEntry } from '../categories.ts';
import { loadSourceConfig } from '../../sources/storage.ts';
import { setManagedSettingsStateForTests } from '../../managed-settings/loader.ts';

// ------------------------------------------------------------
// A fake MCP Registry and Smithery
// ------------------------------------------------------------

function official(name: string, extra: Record<string, unknown> = {}) {
  return {
    server: {
      name,
      description: `${name} server`,
      version: '1.2.0',
      repository: { url: `https://github.com/${name.split('/').pop()}/repo`, source: 'github' },
      packages: [{ registryType: 'npm', identifier: `@acme/${name.split('/').pop()}`, version: '1.2.0', transport: { type: 'stdio' } }],
      ...extra,
    },
    _meta: { 'io.modelcontextprotocol.registry/official': { status: 'active', isLatest: true } },
  };
}

const OFFICIAL = [
  official('io.github.acme/postgres-mcp', {
    description: 'Query PostgreSQL databases',
    packages: [{
      registryType: 'npm', identifier: '@acme/postgres-mcp', version: '1.2.0', transport: { type: 'stdio' },
      environmentVariables: [{ name: 'DATABASE_URL', isRequired: true, isSecret: true, description: 'Connection string' }],
    }],
  }),
  official('io.github.acme/postgres-tools', { description: 'More PostgreSQL tools' }),
  official('ai.example/figma', { description: 'Read Figma design files', packages: [], remotes: [{ type: 'streamable-http', url: 'https://figma.example.ai/mcp' }] }),
];

const SMITHERY = [
  { qualifiedName: 'neon/postgres', displayName: 'Neon Postgres', description: 'Serverless Postgres database', verified: true, useCount: 900, remote: true, homepage: 'https://neon.tech' },
  { qualifiedName: 'someone/pg-helper', displayName: 'PG Helper', description: 'postgres helper', verified: false, useCount: 3, remote: true },
  // The MCP Registry's io.github.acme/postgres-mcp again, by its repository (MCP-01-04)
  { qualifiedName: 'acme/postgres-mcp-mirror', displayName: 'Postgres MCP mirror', description: 'postgres-mcp on Smithery', verified: false, remote: true, homepage: 'https://www.github.com/postgres-mcp/repo.git' },
  { qualifiedName: 'acme/grafana', displayName: 'Grafana', description: 'Dashboards and alerts', verified: true, remote: true },
];

let server: Server;
let mode: { official: 'ok' | 'down' | 'weather'; smithery: 'ok' | 'down' | 'search_down' | 'unfiltered' } = { official: 'ok', smithery: 'ok' };
const requests: string[] = [];

function page<T>(items: T[], start: number, size: number): T[] {
  return items.slice(start, start + size);
}

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    requests.push(url.pathname + url.search);
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === '/v0/servers') {
      if (mode.official === 'down') return json(503, { error: 'down' });
      const q = (url.searchParams.get('search') ?? '').toLowerCase();
      const limit = Number(url.searchParams.get('limit') ?? '20');
      const catalog = mode.official === 'weather' ? [
        official('ai.smithery/national-weather-service'),
        official('ai.example/international-call'),
        official('ai.example/national-weather'),
      ] : OFFICIAL;
      const items = catalog.filter(s => !q || s.server.name.toLowerCase().includes(q));
      const start = Number(url.searchParams.get('cursor') ?? '0');
      const next = start + limit < items.length ? String(start + limit) : undefined;
      return json(200, { servers: page(items, start, limit), metadata: { count: items.length, ...(next ? { nextCursor: next } : {}) } });
    }
    if (url.pathname.startsWith('/v0/servers/')) {
      const name = decodeURIComponent(url.pathname.slice('/v0/servers/'.length).replace(/\/versions\/latest$/, ''));
      const found = OFFICIAL.find(s => s.server.name === name);
      return found ? json(200, found) : json(404, { error: 'not found' });
    }
    if (url.pathname === '/servers') {
      if (mode.smithery === 'down') return json(500, { error: 'An unexpected error occurred' });
      const q = (url.searchParams.get('q') ?? '').toLowerCase();
      if (q && mode.smithery === 'search_down') return json(500, { error: 'Search index is down' });
      const size = Number(url.searchParams.get('pageSize') ?? '20');
      const pageNo = Number(url.searchParams.get('page') ?? '1');
      const items = SMITHERY.filter(s => mode.smithery === 'unfiltered' || !q || `${s.qualifiedName} ${s.displayName} ${s.description}`.toLowerCase().includes(q));
      return json(200, {
        servers: page(items, (pageNo - 1) * size, size),
        pagination: { currentPage: pageNo, pageSize: size, totalPages: Math.max(1, Math.ceil(items.length / size)), totalCount: items.length },
      });
    }
    json(404, { error: 'not found' });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
});

afterAll(() => {
  server.close();
});

let tempDir: string;
let configDir: string;
let workspaceRoot: string;
const savedEnv: Record<string, string | undefined> = {};

function base(): string {
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'mcp-marketplace-test-'));
  configDir = join(tempDir, 'config');
  workspaceRoot = join(tempDir, 'workspace');
  mkdirSync(configDir, { recursive: true });
  mkdirSync(join(workspaceRoot, 'sources'), { recursive: true });
  for (const key of [MCP_REGISTRY_URL_ENV, SMITHERY_REGISTRY_URL_ENV, MANAGED_CATALOG_ENV]) savedEnv[key] = process.env[key];
  process.env[MCP_REGISTRY_URL_ENV] = base();
  process.env[SMITHERY_REGISTRY_URL_ENV] = base();
  process.env[MANAGED_CATALOG_ENV] = join(tempDir, 'no-managed-catalog.json');
  mode = { official: 'ok', smithery: 'ok' };
  requests.length = 0;
  invalidateCatalogCache();
  invalidateLiveRegistryCache();
  setManagedSettingsStateForTests({ active: false, settings: {}, origins: {}, sources: [], problems: [], loadedAt: new Date().toISOString() });
});

afterEach(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  setManagedSettingsStateForTests(null);
  rmSync(tempDir, { recursive: true, force: true });
});

function names(result: Awaited<ReturnType<typeof searchMcpMarketplace>>): string[] {
  return result.entries.map(e => `${e.registryId}:${e.entry.name}`);
}

// ------------------------------------------------------------

describe('normalization', () => {
  it('runs an npm package with npx at its version and lists its environment variables', () => {
    const entry = normalizeOfficialServer(OFFICIAL[0])!;
    expect(entry.id).toBe('io-github-acme-postgres-mcp');
    expect(entry.sourceName).toBe('io.github.acme/postgres-mcp');
    expect(entry.publisher).toBe('acme');
    expect(entry.runtime).toBe('node');
    expect(entry.mcp).toEqual({ type: 'stdio', command: 'npx', args: ['-y', '@acme/postgres-mcp@1.2.0'] });
    expect(entry.inputs).toEqual([{ kind: 'env', name: 'DATABASE_URL', description: 'Connection string', isRequired: true, isSecret: true, default: undefined }]);
    expect(entry.package).toEqual({ registryType: 'npm', identifier: '@acme/postgres-mcp', version: '1.2.0' });
    expect(entry.categories).toContain('data');
  });

  it('uses uvx for PyPI, docker for OCI images, and a remote when there is no package', () => {
    const pypi = normalizeOfficialServer(official('io.github.a/py', { packages: [{ registryType: 'pypi', identifier: 'py-mcp', version: '0.2.0', transport: { type: 'stdio' } }] }))!;
    expect(pypi.mcp).toEqual({ type: 'stdio', command: 'uvx', args: ['py-mcp==0.2.0'] });
    expect(pypi.runtime).toBe('python');
    const oci = normalizeOfficialServer(official('io.github.a/img', {
      packages: [{ registryType: 'oci', identifier: 'ghcr.io/a/img', version: '3', transport: { type: 'stdio' }, environmentVariables: [{ name: 'TOKEN', isSecret: true }] }],
    }))!;
    expect(oci.mcp).toEqual({ type: 'stdio', command: 'docker', args: ['run', '-i', '--rm', '-e', 'TOKEN', 'ghcr.io/a/img:3'] });
    expect(oci.runtime).toBe('docker');
    const remote = normalizeOfficialServer(OFFICIAL[2])!;
    expect(remote.mcp).toEqual({ type: 'http', url: 'https://figma.example.ai/mcp', authType: 'none' });
    expect(remote.runtime).toBe('remote');
    expect(remote.publisher).toBe('example.ai');
  });

  it('skips deleted and older versions, and servers it cannot run', () => {
    expect(normalizeOfficialServer({ ...official('io.github.a/x'), _meta: { 'io.modelcontextprotocol.registry/official': { status: 'deleted' } } })).toBeNull();
    expect(normalizeOfficialServer({ ...official('io.github.a/x'), _meta: { 'io.modelcontextprotocol.registry/official': { status: 'active', isLatest: false } } })).toBeNull();
    expect(normalizeOfficialServer(official('io.github.a/x', { packages: [{ registryType: 'nuget', identifier: 'X', transport: { type: 'stdio' } }] }))).toBeNull();
  });

  it('marks Smithery servers verified as Smithery says, and unverified ones as community', () => {
    const neon = normalizeSmitheryServer(SMITHERY[0])!;
    expect(neon.verified).toBe(true);
    expect(neon.mcp).toEqual({ type: 'http', url: 'https://server.smithery.ai/neon/postgres/mcp', authType: 'oauth' });
    expect(neon.categories).toContain('data');
    expect(neon.categories).not.toContain('community');
    expect(normalizeSmitheryServer(SMITHERY[1])!.categories).toContain('community');
    expect(normalizeSmitheryServer({ ...SMITHERY[0], unlisted: true })).toBeNull();
  });

  it('makes ids that fit the catalog id pattern', () => {
    const long = `io.github.someone/${'very-long-name-'.repeat(8)}`;
    const id = liveEntryId(long);
    expect(id).toMatch(/^[a-z0-9][a-z0-9-]{0,63}$/);
    expect(liveEntryId(long)).toBe(id);
    expect(categorizeMcpEntry({ name: 'Sentry', description: 'Error monitoring' })).toContain('monitoring');
    expect(inferMcpRuntime({ type: 'stdio', command: 'npx', args: ['-y', 'x'] })).toBe('node');
    expect(inferMcpRuntime({ type: 'stdio', command: 'C:\\Tools\\uvx.exe' })).toBe('python');
    expect(inferMcpRuntime({ type: 'stdio', command: '/usr/bin/docker' })).toBe('docker');
    expect(inferMcpRuntime({ type: 'http', url: 'https://x.example/mcp' })).toBe('remote');
  });
});

describe('searchMcpMarketplace', () => {
  it('MCP-01-04: shows a server both registries list (same repository) once', async () => {
    expect(normalizeSmitheryServer(SMITHERY.find(s => s.qualifiedName === 'acme/postgres-mcp-mirror'))?.repository)
      .toBe('https://www.github.com/postgres-mcp/repo.git');
    expect(normalizeSmitheryServer({ qualifiedName: 'a/b', homepage: 'https://neon.tech' })?.repository).toBeUndefined();
    expect(normalizeSmitheryServer({ qualifiedName: 'a/b', repository: { url: 'https://gitlab.com/a/b' } })?.repository).toBe('https://gitlab.com/a/b');
    const result = await searchMcpMarketplace(workspaceRoot, { query: 'postgres-mcp', configDir });
    expect(result.entries.map(e => `${e.registryId}:${e.entry.name}`)).toEqual(['mcp-registry:Postgres Mcp']);
  });

  it('retains and ranks hyphenated name matches for multiword and reversed searches', async () => {
    mode.official = 'weather';
    const one = await searchMcpMarketplace(workspaceRoot, { query: 'national', configDir });
    expect(one.entries.some(e => e.entry.name === 'National Weather Service')).toBe(true);
    expect(one.entries.some(e => e.entry.name === 'International Call')).toBe(false);
    const phrase = await searchMcpMarketplace(workspaceRoot, { query: ' National  Weather ', configDir });
    expect(phrase.entries.map(e => e.entry.name)).toEqual(['National Weather', 'National Weather Service']);
    const reversed = await searchMcpMarketplace(workspaceRoot, { query: 'weather national', configDir });
    expect(reversed.entries.map(e => e.entry.name)).toEqual(['National Weather Service', 'National Weather']);
    expect(requests.some(r => r.includes('search=national+weather'))).toBe(false);
    const missing = await searchMcpMarketplace(workspaceRoot, { query: 'national absent', configDir });
    expect(missing.entries).toHaveLength(0);
  });

  it('falls back to matching browse results when the Smithery search index fails', async () => {
    mode.smithery = 'search_down';
    const result = await searchMcpMarketplace(workspaceRoot, { query: '  NEON   postgres ', configDir });
    expect(names(result)).toEqual(['smithery:Neon Postgres']);
    expect((result.entries[0]?.entry as { verified?: boolean } | undefined)?.verified).toBe(true);
    expect(result.status).toBe('degraded');
    expect(result.sources.find(s => s.id === 'smithery')?.error).toContain('Search is unavailable');
  });

  it('filters unrelated search results without changing category filters', async () => {
    mode.smithery = 'unfiltered';
    const result = await searchMcpMarketplace(workspaceRoot, { query: 'neon postgres', configDir });
    expect(names(result)).toEqual(['smithery:Neon Postgres']);
    const excluded = await searchMcpMarketplace(workspaceRoot, { query: 'neon postgres', category: 'monitoring', configDir });
    expect(excluded.entries).toHaveLength(0);
  });

  it('ranks matching names before description matches across registries', async () => {
    const result = await searchMcpMarketplace(workspaceRoot, { query: 'postgres', configDir });
    expect(result.status).toBe('ok');
    expect(names(result)).toEqual([
      'mcp-registry:Postgres Mcp',
      'mcp-registry:Postgres Tools',
      'smithery:Neon Postgres',
      'smithery:PG Helper',
    ]);
    expect(result.entries.find(e => e.entry.name === 'Neon Postgres')!.entry).toMatchObject({ verified: true });
    expect(requests.some(r => r.startsWith('/v0/servers?') && r.includes('search=postgres') && r.includes('version=latest'))).toBe(true);
    expect(requests.some(r => r.startsWith('/servers?') && r.includes('q=postgres'))).toBe(true);
  });

  it('starts with the curated and organization registries\' matching servers', async () => {
    const result = await searchMcpMarketplace(workspaceRoot, { query: 'github', configDir });
    expect(result.entries[0]).toMatchObject({ registryId: BUILTIN_REGISTRY_ID, entry: { id: 'github' } });
    expect(result.sources.map(s => s.id)).toEqual(['mcp-registry', 'smithery', BUILTIN_REGISTRY_ID]);
  });

  it('filters by category', async () => {
    const data = await searchMcpMarketplace(workspaceRoot, { category: 'data', configDir });
    expect(data.entries.length).toBeGreaterThan(0);
    expect(data.entries.every(e => (e.entry as { categories?: string[] }).categories?.includes('data'))).toBe(true);
    const design = await searchMcpMarketplace(workspaceRoot, { category: 'design', configDir });
    expect(names(design)).toContain('mcp-registry:Figma');
    expect(names(design)).not.toContain('smithery:Neon Postgres');
    const monitoring = await searchMcpMarketplace(workspaceRoot, { category: 'monitoring', configDir });
    expect(names(monitoring)).toContain('smithery:Grafana');
    expect(names(monitoring)).toContain(`${BUILTIN_REGISTRY_ID}:Sentry`);
  });

  it('pages with Load more until both registries are done', async () => {
    const first = await searchMcpMarketplace(workspaceRoot, { query: 'postgres', configDir });
    expect(first.nextCursor).toBeUndefined();
    // Force small pages through the server: three official servers, two per page
    const many = Array.from({ length: 25 }, (_, i) => official(`io.github.bulk/server-${String(i).padStart(2, '0')}`));
    OFFICIAL.push(...many);
    try {
      const p1 = await searchMcpMarketplace(workspaceRoot, { query: 'bulk', configDir });
      expect(p1.entries.filter(e => e.registryId === 'mcp-registry')).toHaveLength(20);
      expect(p1.nextCursor).toBeTruthy();
      const p2 = await searchMcpMarketplace(workspaceRoot, { query: 'bulk', cursor: p1.nextCursor, configDir });
      expect(p2.entries.filter(e => e.registryId === 'mcp-registry')).toHaveLength(5);
      expect(p2.entries.some(e => e.registryId === BUILTIN_REGISTRY_ID)).toBe(false);
      expect(p2.nextCursor).toBeUndefined();
    } finally {
      OFFICIAL.splice(OFFICIAL.length - many.length, many.length);
    }
  });

  it('shows the other registry and a degraded status when one is down', async () => {
    mode.smithery = 'down';
    const result = await searchMcpMarketplace(workspaceRoot, { query: 'postgres', configDir });
    expect(result.status).toBe('degraded');
    expect(names(result)).toEqual(['mcp-registry:Postgres Mcp', 'mcp-registry:Postgres Tools']);
    expect(result.sources.find(s => s.id === 'smithery')).toMatchObject({ state: 'error' });
    expect(result.sources.find(s => s.id === 'smithery')!.error).toContain('HTTP 500');
  });

  it('is unavailable when every registry answers with an error, and offline when none answers', async () => {
    mode = { official: 'down', smithery: 'down' };
    expect((await searchMcpMarketplace(workspaceRoot, { query: 'x', configDir })).status).toBe('unavailable');
    process.env[MCP_REGISTRY_URL_ENV] = 'http://127.0.0.1:9';
    process.env[SMITHERY_REGISTRY_URL_ENV] = 'http://127.0.0.1:9';
    const offline = await searchMcpMarketplace(workspaceRoot, { query: 'x', configDir });
    expect(offline.status).toBe('offline');
    expect(offline.sources.filter(s => s.kind === 'live').every(s => s.state === 'unreachable')).toBe(true);
    // Where nothing answered, so that a cloud workspace can say that its network rules refuse the host
    expect(offline.sources.filter(s => s.kind === 'live').map(s => s.host)).toEqual(['127.0.0.1', '127.0.0.1']);
  });

  it('keeps the last answer on disk and shows it while a registry is down', async () => {
    await searchMcpMarketplace(workspaceRoot, { query: 'postgres', configDir });
    invalidateLiveRegistryCache();
    mode.smithery = 'down';
    const result = await searchMcpMarketplace(workspaceRoot, { query: 'postgres', configDir });
    expect(names(result)).toContain('smithery:Neon Postgres');
    expect(result.status).toBe('degraded');
    expect(result.sources.find(s => s.id === 'smithery')).toMatchObject({ state: 'error', fromCache: true });
  });

  it('answers from memory for a few minutes; Refresh asks again', async () => {
    await searchMcpMarketplace(workspaceRoot, { query: 'postgres', configDir });
    const count = requests.length;
    await searchMcpMarketplace(workspaceRoot, { query: 'postgres', configDir });
    expect(requests.length).toBe(count);
    await searchMcpMarketplace(workspaceRoot, { query: 'postgres', configDir, refresh: true });
    expect(requests.length).toBe(count + 2);
  });

  it('hides entries the organization blocks or does not allow', async () => {
    const managedPath = join(tempDir, 'managed-catalog.json');
    writeFileSync(managedPath, JSON.stringify({ blockedMcpServers: ['name:*postgres-tools*', 'url:https://server.smithery.ai/someone/*'] }));
    process.env[MANAGED_CATALOG_ENV] = managedPath;
    const blocked = await searchMcpMarketplace(workspaceRoot, { query: 'postgres', configDir });
    expect(names(blocked)).toEqual(['mcp-registry:Postgres Mcp', 'smithery:Neon Postgres']);

    writeFileSync(managedPath, JSON.stringify({}));
    setManagedSettingsStateForTests({ active: true, settings: { allowedMcpServers: ['name:Neon*'] }, origins: {}, sources: [], problems: [], loadedAt: new Date().toISOString() });
    const allowed = await searchMcpMarketplace(workspaceRoot, { query: 'postgres', configDir });
    expect(names(allowed)).toEqual(['smithery:Neon Postgres']);
  });

  it('leaves out live registries the user or the organization turned off', async () => {
    setCatalogRegistryEnabled('smithery', false, configDir);
    const withoutSmithery = await searchMcpMarketplace(workspaceRoot, { query: 'postgres', configDir });
    expect(withoutSmithery.entries.every(e => e.registryId === 'mcp-registry')).toBe(true);
    const statuses = await loadCatalogRegistries({ configDir });
    expect(statuses.find(r => r.status.id === 'smithery')!.status).toMatchObject({ kind: 'live', enabled: false });

    const managedPath = join(tempDir, 'managed-catalog.json');
    writeFileSync(managedPath, JSON.stringify({ includeLiveRegistries: false }));
    process.env[MANAGED_CATALOG_ENV] = managedPath;
    const none = await searchMcpMarketplace(workspaceRoot, { query: 'postgres', configDir });
    expect(none.entries).toHaveLength(0);
    expect(none.sources.some(s => s.kind === 'live')).toBe(false);
  });

  it('adds a listed server as a workspace source and marks it added', async () => {
    const result = await searchMcpMarketplace(workspaceRoot, { query: 'postgres', configDir });
    const neon = result.entries.find(e => e.entry.name === 'Neon Postgres')!;
    const found = await findCatalogEntry('smithery', neon.entry.id, configDir);
    expect(found?.entry.name).toBe('Neon Postgres');
    const install = await installCatalogEntry(workspaceRoot, 'smithery', found!.entry);
    expect(install.success).toBe(true);
    expect(loadSourceConfig(workspaceRoot, install.sourceSlug!)).toMatchObject({ catalog: `smithery/${neon.entry.id}`, mcp: { transport: 'http', url: 'https://server.smithery.ai/neon/postgres/mcp' } });
    const again = await searchMcpMarketplace(workspaceRoot, { query: 'postgres', configDir });
    expect(again.entries.find(e => e.entry.name === 'Neon Postgres')).toMatchObject({ installed: true, installedAs: install.sourceSlug });
  });

  it('finds an entry by its registry name when no recent search listed it', async () => {
    invalidateLiveRegistryCache();
    const found = await findCatalogEntry('mcp-registry', 'io-github-acme-postgres-mcp', configDir, { sourceName: 'io.github.acme/postgres-mcp' });
    expect(found?.entry).toMatchObject({ name: 'Postgres Mcp', kind: 'mcp' });
    expect(await findCatalogEntry('mcp-registry', 'other', configDir, { sourceName: 'io.github.acme/postgres-mcp' })).toBeNull();
  });
});
