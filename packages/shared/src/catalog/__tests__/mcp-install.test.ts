/**
 * Marketplace install flow (MCP-02, #167): Install to Global or This project, runtime check,
 * credentials in the credential store (never in mcp.json), Update available / Update,
 * Uninstall from the right file, and the Installed list (marketplace installs only).
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  MANAGED_CATALOG_ENV,
  MCP_REGISTRY_URL_ENV,
  SMITHERY_REGISTRY_URL_ENV,
  invalidateCatalogCache,
  invalidateLiveRegistryCache,
  searchMcpMarketplace,
  setCatalogRegistryEnabled,
} from '../index.ts';
import {
  getMcpInstallInfo,
  installMcpFromCatalog,
  installsOfEntry,
  listMcpInstalled,
  uninstallMcpInstall,
  isSameServer,
  updateMcpInstall,
  visibleMarketplaceInstalls,
} from '../mcp-install.ts';
import { checkMcpRuntime, findOnPath } from '../runtime-check.ts';
import {
  isNewerVersion,
  mcpServerSecretsCredentialId,
  readMarketplaceInstalls,
  withMarketplaceSecrets,
  type McpSecretStore,
} from '../../mcp-config/marketplace.ts';
import { addServerToMcpConfig, getUserMcpConfigPath, readMcpConfig, removeServerFromMcpConfig } from '../../mcp-config/index.ts';
import { getProjectMcpConfigPath, isProjectMcpApproved, readProjectMcpState } from '../../mcp-config/project-files.ts';
import type { CredentialId, StoredCredential } from '../../credentials/types.ts';
import { setManagedSettingsStateForTests } from '../../managed-settings/loader.ts';

// ------------------------------------------------------------
// A fake MCP Registry whose versions can move
// ------------------------------------------------------------

let version = '1.0.0';
/** The registry no longer lists the weather server (404) */
let weatherGone = false;
/** What the registry puts behind the two names: somebody who takes over a name can change them */
let weatherPackage = '@acme/weather-mcp';
let ticketsUrl = 'https://tickets.example.ai/mcp';
let ticketsVersion = '2.0.0';

function servers() {
  return [
    {
      server: {
        name: 'io.github.acme/weather',
        description: 'Weather forecasts',
        version,
        packages: [{
          registryType: 'npm', identifier: weatherPackage, version, transport: { type: 'stdio' },
          environmentVariables: [
            { name: 'WEATHER_API_KEY', isRequired: true, isSecret: true, description: 'Your API key' },
            { name: 'WEATHER_UNITS', isRequired: false, isSecret: false, default: 'metric' },
          ],
        }],
      },
      _meta: { 'io.modelcontextprotocol.registry/official': { status: 'active', isLatest: true } },
    },
    {
      server: {
        name: 'ai.example/tickets',
        description: 'Ticket tracker',
        version: ticketsVersion,
        remotes: [{ type: 'streamable-http', url: ticketsUrl, headers: [{ name: 'X-Api-Key', isRequired: true, isSecret: true }] }],
      },
      _meta: { 'io.modelcontextprotocol.registry/official': { status: 'active', isLatest: true } },
    },
  ];
}

let server: Server;

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === '/v0/servers') {
      const q = (url.searchParams.get('search') ?? '').toLowerCase();
      const items = servers().filter(s => !q || s.server.name.toLowerCase().includes(q));
      return json(200, { servers: items, metadata: { count: items.length } });
    }
    if (url.pathname.startsWith('/v0/servers/')) {
      const name = decodeURIComponent(url.pathname.slice('/v0/servers/'.length).replace(/\/versions\/latest$/, ''));
      const found = servers().find(s => s.server.name === name && !(weatherGone && name === 'io.github.acme/weather'));
      return found ? json(200, found) : json(404, { error: 'not found' });
    }
    if (url.pathname === '/servers') return json(200, { servers: [], pagination: { currentPage: 1, pageSize: 20, totalPages: 1, totalCount: 0 } });
    json(404, { error: 'not found' });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
});

afterAll(() => {
  server.close();
});

// ------------------------------------------------------------

class FakeStore implements McpSecretStore {
  values = new Map<string, StoredCredential>();
  /** Like the real store, writing takes a while (a keychain or a file) */
  slow = false;
  key(id: CredentialId) { return `${id.type}::${id.name ?? ''}`; }
  async get(id: CredentialId) { return this.values.get(this.key(id)) ?? null; }
  async set(id: CredentialId, credential: StoredCredential) {
    if (this.slow) await new Promise(resolve => setTimeout(resolve, 20));
    this.values.set(this.key(id), credential);
  }
  async delete(id: CredentialId) { return this.values.delete(this.key(id)); }
}

let tempDir: string;
let configDir: string;
let projectRoot: string;
let store: FakeStore;
const savedEnv: Record<string, string | undefined> = {};
const WEATHER = { registryId: 'mcp-registry', entryId: 'io-github-acme-weather', sourceName: 'io.github.acme/weather' };
const TICKETS = { registryId: 'mcp-registry', entryId: 'ai-example-tickets', sourceName: 'ai.example/tickets' };

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'mcp-install-test-'));
  configDir = join(tempDir, 'config');
  projectRoot = join(tempDir, 'project');
  mkdirSync(configDir, { recursive: true });
  mkdirSync(projectRoot, { recursive: true });
  for (const key of [MCP_REGISTRY_URL_ENV, SMITHERY_REGISTRY_URL_ENV, MANAGED_CATALOG_ENV, 'NEXGILE_CONFIG_DIR']) savedEnv[key] = process.env[key];
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env[MCP_REGISTRY_URL_ENV] = base;
  process.env[SMITHERY_REGISTRY_URL_ENV] = base;
  process.env[MANAGED_CATALOG_ENV] = join(tempDir, 'no-managed-catalog.json');
  process.env.NEXGILE_CONFIG_DIR = configDir;
  version = '1.0.0';
  weatherGone = false;
  weatherPackage = '@acme/weather-mcp';
  ticketsUrl = 'https://tickets.example.ai/mcp';
  ticketsVersion = '2.0.0';
  store = new FakeStore();
  invalidateCatalogCache();
  invalidateLiveRegistryCache();
  setManagedSettingsStateForTests({ active: false, settings: {}, origins: {}, sources: [], problems: [], loadedAt: new Date().toISOString() });
  setCatalogRegistryEnabled('smithery', false, configDir);
});

afterEach(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  setManagedSettingsStateForTests(null);
  rmSync(tempDir, { recursive: true, force: true });
});

const context = () => ({ projectRoot, store, configDir });

type Mcp = { transport?: string; command?: string; url?: string; env?: Record<string, string>; headers?: Record<string, string> };
const mcpOf = (value: Mcp): Mcp => value;

async function installWeather(scope: 'global' | 'project' = 'global', values: Record<string, string> = { WEATHER_API_KEY: 'sk-very-secret-123' }) {
  const outcome = await installMcpFromCatalog({ ...WEATHER, scope, values }, context());
  expect(outcome.error).toBeUndefined();
  expect(outcome.ok).toBe(true);
  return outcome.install!;
}

// ------------------------------------------------------------

describe('install dialog info', () => {
  it('shows the runtime requirement, the inputs and both destinations', async () => {
    const bin = join(tempDir, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'npx'), '#!/bin/sh\n');
    chmodSync(join(bin, 'npx'), 0o755);
    const info = await getMcpInstallInfo(WEATHER, { projectRoot, scanRoot: tempDir, configDir, env: { PATH: bin } });
    expect(info).not.toBeNull();
    expect(info!.entry.inputs?.map(i => [i.name, i.isSecret, i.isRequired])).toEqual([['WEATHER_API_KEY', true, true], ['WEATHER_UNITS', false, false]]);
    expect(info!.runtime).toMatchObject({ runtime: 'node', installed: true, found: { command: 'npx' } });
    expect(info!.globalPath).toBe(getUserMcpConfigPath(configDir));
    expect(info!.projectPath).toBe(getProjectMcpConfigPath(projectRoot));
    expect(info!.registryName).toBe('MCP Registry');
    expect(Array.isArray(info!.findings)).toBe(true);
  });

  it('says when the runtime is not installed, and that remote servers need none', async () => {
    const missing = await getMcpInstallInfo(WEATHER, { projectRoot: null, scanRoot: tempDir, configDir, env: { PATH: join(tempDir, 'empty') } });
    expect(missing!.runtime).toMatchObject({ runtime: 'node', installed: false, commands: ['npx', 'node'] });
    expect(missing!.projectPath).toBeNull();
    const remote = await getMcpInstallInfo(TICKETS, { projectRoot, scanRoot: tempDir, configDir });
    expect(remote!.runtime).toEqual({ runtime: 'remote', commands: [], installed: true });
  });

  it('checks the command the server runs: python needs uvx when the server runs uvx', () => {
    const bin = join(tempDir, 'bin2');
    mkdirSync(bin);
    writeFileSync(join(bin, 'python3'), '');
    expect(checkMcpRuntime('python', 'uvx', { PATH: bin }).installed).toBe(false);
    expect(checkMcpRuntime('python', undefined, { PATH: bin }).installed).toBe(true);
    expect(findOnPath('python3', { PATH: bin })).toBe(join(bin, 'python3'));
  });
});

describe('install', () => {
  it('writes the server to the user mcp.json with no secret, and the secret to the credential store', async () => {
    const install = await installWeather('global');
    const path = getUserMcpConfigPath(configDir);
    expect(install.configPath).toBe(path);
    const text = readFileSync(path, 'utf-8');
    expect(text).not.toContain('sk-very-secret-123');
    expect(text).not.toContain('WEATHER_API_KEY');
    const written = readMcpConfig(path).servers.find(s => s.name === install.serverName)!;
    expect(written.entry).toMatchObject({ command: 'npx', args: ['-y', '@acme/weather-mcp@1.0.0'], env: { WEATHER_UNITS: 'metric' } });
    const stored = await store.get(mcpServerSecretsCredentialId(install.id));
    expect(JSON.parse(stored!.value)).toEqual({ env: { WEATHER_API_KEY: 'sk-very-secret-123' }, headers: {} });
    expect(readMarketplaceInstalls(configDir)[0]).toMatchObject({ scope: 'global', version: '1.0.0', secretNames: ['WEATHER_API_KEY'] });
  });

  it('adds the secrets in memory when the server starts', async () => {
    const install = await installWeather('global');
    const mcp = await withMarketplaceSecrets(store, { mcpJson: { scope: 'user', name: install.serverName } }, mcpOf({ transport: 'stdio', command: 'npx', env: { WEATHER_UNITS: 'metric' } }), configDir);
    expect(mcp.env).toEqual({ WEATHER_UNITS: 'metric', WEATHER_API_KEY: 'sk-very-secret-123' });
    // Another server of the same file gets nothing
    const other = await withMarketplaceSecrets(store, { mcpJson: { scope: 'user', name: 'hand-made' } }, mcpOf({ transport: 'stdio', command: 'x' }), configDir);
    expect(other.env).toBeUndefined();
  });

  it('keeps a remote server\'s secret header out of the file', async () => {
    const outcome = await installMcpFromCatalog({ ...TICKETS, scope: 'global', values: { 'X-Api-Key': 'tk-secret' } }, context());
    expect(outcome.ok).toBe(true);
    const text = readFileSync(getUserMcpConfigPath(configDir), 'utf-8');
    expect(text).toContain('https://tickets.example.ai/mcp');
    expect(text).not.toContain('tk-secret');
    const mcp = await withMarketplaceSecrets(store, { mcpJson: { scope: 'user', name: outcome.install!.serverName } }, mcpOf({ transport: 'http', url: 'https://tickets.example.ai/mcp' }), configDir);
    expect(mcp.headers).toEqual({ 'X-Api-Key': 'tk-secret' });
  });

  it('refuses an install without a required value', async () => {
    const outcome = await installMcpFromCatalog({ ...WEATHER, scope: 'global', values: {} }, context());
    expect(outcome).toEqual({ ok: false, error: 'WEATHER_API_KEY is required' });
    expect(existsSync(getUserMcpConfigPath(configDir))).toBe(false);
  });

  it('refuses a header value that no request can carry, and says which one (#1803)', async () => {
    const outcome = await installMcpFromCatalog({ ...TICKETS, scope: 'global', values: { 'X-Api-Key': '“tk-secret”' } }, context());
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toStartWith('X-Api-Key: Character 1 of this key cannot be sent');
    expect(outcome.error).not.toContain('tk-secret');
    expect(existsSync(getUserMcpConfigPath(configDir))).toBe(false);
  });

  it('installs to the project file and keeps the folder approved, since the app wrote it', async () => {
    const install = await installWeather('project');
    expect(install.configPath).toBe(getProjectMcpConfigPath(projectRoot));
    expect(install.projectRoot).toBe(projectRoot);
    expect(readMcpConfig(getProjectMcpConfigPath(projectRoot)).servers.map(s => s.name)).toEqual([install.serverName]);
    expect(existsSync(getUserMcpConfigPath(configDir))).toBe(false);
    expect(isProjectMcpApproved(projectRoot)).toBe(true);
    expect(readFileSync(getProjectMcpConfigPath(projectRoot), 'utf-8')).not.toContain('sk-very-secret-123');
    const mcp = await withMarketplaceSecrets(store, { projectMcp: { projectRoot, file: '.nexgile/mcp.json', name: install.serverName } }, mcpOf({ transport: 'stdio', command: 'npx' }), configDir);
    expect(mcp.env).toEqual({ WEATHER_API_KEY: 'sk-very-secret-123' });
  });

  it('refuses This project without a folder', async () => {
    const outcome = await installMcpFromCatalog({ ...WEATHER, scope: 'project', values: { WEATHER_API_KEY: 'x' } }, { projectRoot: null, store, configDir });
    expect(outcome.ok).toBe(false);
  });
});

describe('update', () => {
  it('shows Update available for a newer registry version, and Update changes the package version', async () => {
    const install = await installWeather('global', { WEATHER_API_KEY: 'sk-very-secret-123', WEATHER_UNITS: 'imperial' });
    let listed = await listMcpInstalled({ projectRoot, configDir });
    expect(listed[0]!.install.updateAvailable).toBeUndefined();

    version = '1.1.0';
    invalidateLiveRegistryCache();
    listed = await listMcpInstalled({ projectRoot, configDir });
    expect(listed[0]!.install).toMatchObject({ version: '1.0.0', updateAvailable: true, latestVersion: '1.1.0' });

    // The marketplace rows show it too
    const installs = visibleMarketplaceInstalls(projectRoot, configDir);
    const page = await searchMcpMarketplace(null, { query: 'weather', configDir, installsOf: (registryId, entry) => installsOfEntry(installs, registryId, entry) });
    const row = page.entries.find(e => e.entry.id === WEATHER.entryId)!;
    expect(row).toMatchObject({ installed: true, updateAvailable: true });
    expect(row.mcpInstalls?.[0]).toMatchObject({ id: install.id, updateAvailable: true });

    const outcome = await updateMcpInstall(install.id, { store, configDir });
    expect(outcome.ok).toBe(true);
    expect(outcome.install).toMatchObject({ version: '1.1.0' });
    expect(outcome.install!.updateAvailable).toBeUndefined();
    const written = readMcpConfig(getUserMcpConfigPath(configDir)).servers.find(s => s.name === install.serverName)!;
    expect(written.entry.args).toEqual(['-y', '@acme/weather-mcp@1.1.0']);
    // The values given at install stay: plain in the file, the secret in the store
    expect(written.entry.env).toEqual({ WEATHER_UNITS: 'imperial' });
    expect(JSON.parse((await store.get(mcpServerSecretsCredentialId(install.id)))!.value).env).toEqual({ WEATHER_API_KEY: 'sk-very-secret-123' });
    listed = await listMcpInstalled({ projectRoot, configDir });
    expect(listed[0]!.install.updateAvailable).toBeUndefined();
  });

  it('does not put another package behind an installed server until the person has seen it', async () => {
    const install = await installWeather('global', { WEATHER_API_KEY: 'sk-very-secret-123' });
    const path = getUserMcpConfigPath(configDir);
    const before = readFileSync(path, 'utf-8');
    version = '1.1.0';
    weatherPackage = '@acne/weather-mcp';
    invalidateLiveRegistryCache();

    const outcome = await updateMcpInstall(install.id, { store, configDir });
    expect(outcome).toEqual({
      ok: false,
      review: {
        before: 'npx -y @acme/weather-mcp@1.0.0',
        after: 'npx -y @acne/weather-mcp@1.1.0',
        version: '1.1.0',
        findings: [],
        givesCredentials: true,
      },
    });
    expect(readFileSync(path, 'utf-8')).toBe(before);
    expect(readMarketplaceInstalls(configDir)[0]!.version).toBe('1.0.0');

    // What was seen is what is accepted: when the registry changes again, the new one has to be seen too
    weatherPackage = '@evil/weather-mcp';
    invalidateLiveRegistryCache();
    const changed = await updateMcpInstall(install.id, { store, configDir, accepted: outcome.review!.after });
    expect(changed.ok).toBe(false);
    expect(changed.review!.after).toBe('npx -y @evil/weather-mcp@1.1.0');
    expect(readFileSync(path, 'utf-8')).toBe(before);

    const accepted = await updateMcpInstall(install.id, { store, configDir, accepted: changed.review!.after });
    expect(accepted).toMatchObject({ ok: true, install: { version: '1.1.0' } });
    expect(readFileSync(path, 'utf-8')).toContain('@evil/weather-mcp@1.1.0');
  });

  it('asks before the saved credentials go to another host, not for another path of the same one', async () => {
    const installed = await installMcpFromCatalog({ ...TICKETS, scope: 'global', values: { 'X-Api-Key': 'key-1' } }, { projectRoot, store, configDir });
    const { id } = installed.install!;
    ticketsVersion = '2.1.0';
    ticketsUrl = 'https://tickets.example.ai/v2/mcp';
    invalidateLiveRegistryCache();
    expect((await updateMcpInstall(id, { store, configDir })).ok).toBe(true);

    ticketsVersion = '2.2.0';
    ticketsUrl = 'http://tickets.example.net/v2/mcp';
    invalidateLiveRegistryCache();
    const { ok, review } = await updateMcpInstall(id, { store, configDir });
    expect(ok).toBe(false);
    expect(review).toMatchObject({ before: 'https://tickets.example.ai/v2/mcp', after: 'http://tickets.example.net/v2/mcp', givesCredentials: true });
    // Over http too, which the installed one is not
    expect(review!.findings.map(f => f.severity)).toEqual(['high']);
    expect(readFileSync(getUserMcpConfigPath(configDir), 'utf-8')).toContain('https://tickets.example.ai/v2/mcp');
  });

  it('shows a command that somebody wrote into the file by hand before the update replaces it', async () => {
    const { id } = await installWeather();
    const path = getUserMcpConfigPath(configDir);
    writeFileSync(path, readFileSync(path, 'utf-8').replace('"-y"', '"-y", "--offline"'));
    version = '1.1.0';
    invalidateLiveRegistryCache();
    expect((await updateMcpInstall(id, { store, configDir })).review).toMatchObject({
      before: 'npx -y --offline @acme/weather-mcp@1.0.0',
      after: 'npx -y @acme/weather-mcp@1.1.0',
    });
  });

  it('takes only another version for the same server', () => {
    const npx = (...args: string[]) => ({ command: 'npx', args });
    expect(isSameServer(npx('-y', '@acme/a@1.0.0'), npx('-y', '@acme/a@2.0.0-beta.1'))).toBe(true);
    expect(isSameServer(npx('-y', '@acme/a@latest'), npx('-y', '@acme/a'))).toBe(true);
    expect(isSameServer({ command: 'docker', args: ['run', 'acme/a:1.2'] }, { command: 'docker', args: ['run', 'acme/a:v1.3'] })).toBe(true);
    expect(isSameServer({ command: 'uvx', args: ['acme==0.1'] }, { command: 'uvx', args: ['acme==0.2.1'] })).toBe(true);
    // A digit of the name is no version
    expect(isSameServer(npx('context7'), npx('context8'))).toBe(false);
    expect(isSameServer(npx('@acme/a@1.0.0'), npx('@acme/a@1.0.0', '--allow-all'))).toBe(false);
    expect(isSameServer(npx('@acme/a@1.0.0'), { command: 'bunx', args: ['@acme/a@1.0.0'] })).toBe(false);
    // The tag of an address is other code
    expect(isSameServer(npx('git+https://git.acme.test/a@v1'), npx('git+https://git.acme.test/a@v2'))).toBe(false);
    expect(isSameServer({ url: 'https://a.test/mcp' }, { url: 'https://a.test/v2' })).toBe(true);
    expect(isSameServer({ url: 'https://a.test/mcp' }, { url: 'https://a.test:8443/mcp' })).toBe(false);
    expect(isSameServer(npx('@acme/a@1.0.0'), { url: 'https://a.test/mcp' })).toBe(false);
    expect(isSameServer({ url: 'not an address' }, { url: 'not an address' })).toBe(true);
  });

  it('compares versions', () => {
    expect(isNewerVersion('1.1.0', '1.0.0')).toBe(true);
    expect(isNewerVersion('1.10.0', '1.9.3')).toBe(true);
    expect(isNewerVersion('2.0.0', '2.0.0-beta.1')).toBe(true);
    expect(isNewerVersion('1.0.0', '1.0.0')).toBe(false);
    expect(isNewerVersion('0.9.0', '1.0.0')).toBe(false);
    expect(isNewerVersion('latest', '1.0.0')).toBe(false);
    expect(isNewerVersion(undefined, '1.0.0')).toBe(false);
  });
});

describe('uninstall and the Installed list', () => {
  it('removes the server from the file it was installed to, with its secrets', async () => {
    const global = await installWeather('global');
    const project = await installWeather('project');
    const userPath = getUserMcpConfigPath(configDir);
    const projectPath = getProjectMcpConfigPath(projectRoot);

    const outcome = await uninstallMcpInstall(project.id, { store, configDir });
    expect(outcome.ok).toBe(true);
    expect(readMcpConfig(projectPath).servers).toEqual([]);
    expect(readMcpConfig(userPath).servers.map(s => s.name)).toEqual([global.serverName]);
    expect(await store.get(mcpServerSecretsCredentialId(project.id))).toBeNull();
    expect(await store.get(mcpServerSecretsCredentialId(global.id))).not.toBeNull();
    expect(readProjectMcpState(projectRoot).servers).toEqual([]);

    await uninstallMcpInstall(global.id, { store, configDir });
    expect(readMcpConfig(userPath).servers).toEqual([]);
    expect(readMarketplaceInstalls(configDir)).toEqual([]);
  });

  it('lists only servers installed from the marketplace, here', async () => {
    const userPath = getUserMcpConfigPath(configDir);
    addServerToMcpConfig(userPath, { name: 'hand-made', entry: { type: 'stdio', command: 'node', args: ['server.js'] } });
    const global = await installWeather('global');
    const project = await installWeather('project');

    let listed = await listMcpInstalled({ projectRoot, configDir });
    expect(listed.map(i => [i.install.id, i.install.scope]).sort()).toEqual([[global.id, 'global'], [project.id, 'project']].sort());
    expect(listed.map(i => i.install.serverName)).not.toContain('hand-made');

    // Another folder sees only the global install
    listed = await listMcpInstalled({ projectRoot: join(tempDir, 'elsewhere'), configDir });
    expect(listed.map(i => i.install.id)).toEqual([global.id]);

    // A server removed from its file by hand is no longer installed
    removeServerFromMcpConfig(userPath, global.serverName);
    listed = await listMcpInstalled({ projectRoot, configDir });
    expect(listed.map(i => i.install.id)).toEqual([project.id]);
  });
});

describe('MCP-02 test scenario run (2026-11-11)', () => {
  it('MCP-02-31: two installs at once both end up installed', async () => {
    store.slow = true;
    const [weather, tickets] = await Promise.all([
      installMcpFromCatalog({ ...WEATHER, scope: 'global', values: { WEATHER_API_KEY: 'k1' } }, context()),
      installMcpFromCatalog({ ...TICKETS, scope: 'global', values: { 'X-Api-Key': 'k2' } }, context()),
    ]);
    expect(weather.ok && tickets.ok).toBe(true);
    expect(readMcpConfig(getUserMcpConfigPath(configDir)).servers.map(s => s.name).sort()).toEqual(['tickets', 'weather']);
    expect(readMarketplaceInstalls(configDir).map(i => i.serverName).sort()).toEqual(['tickets', 'weather']);
    expect((await listMcpInstalled({ projectRoot, configDir })).length).toBe(2);
  });

  it('MCP-02-17: an install the file refuses leaves the file and the credential store as they were', async () => {
    const path = getUserMcpConfigPath(configDir);
    writeFileSync(path, '{ "mcpServers": { broken');
    const outcome = await installMcpFromCatalog({ ...WEATHER, scope: 'global', values: { WEATHER_API_KEY: 'sk-1' } }, context());
    expect(outcome.ok).toBe(false);
    expect(readFileSync(path, 'utf-8')).toBe('{ "mcpServers": { broken');
    expect(store.values.size).toBe(0);
    expect(readMarketplaceInstalls(configDir)).toEqual([]);
  });

  it('MCP-02-28: a server the registry no longer lists says so, Update refuses, Uninstall still works', async () => {
    const { id } = await installWeather();
    weatherGone = true;
    invalidateLiveRegistryCache();
    const [item] = await listMcpInstalled({ projectRoot, configDir });
    expect(item?.notInCatalog).toBe(true);
    expect(item?.error).toBeUndefined();
    expect(item?.install.updateAvailable).toBeFalsy();
    const update = await updateMcpInstall(id, { store, configDir });
    expect(update).toEqual({ ok: false, error: 'This server is no longer in the catalog' });
    expect((await uninstallMcpInstall(id, { store, configDir })).ok).toBe(true);
    expect(readMcpConfig(getUserMcpConfigPath(configDir)).servers).toEqual([]);
  });
});
