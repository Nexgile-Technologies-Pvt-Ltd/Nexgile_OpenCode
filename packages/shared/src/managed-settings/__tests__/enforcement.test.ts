/**
 * Managed settings (issue #79) as the shared modules enforce them: model
 * picking (utility models, Auto routing), MCP sources, team steering and the
 * update channel. Each test sets the managed settings through the runtime
 * provider the loader registers in the app.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { setManagedSettingsProvider } from '../runtime.ts';
import { isProductMcpServer, setProductMcpServer } from '../own-servers.ts';
import type { ManagedSettings } from '../types.ts';
import { getAllowedConnectionModel, getMiniModel, getUtilityModel, type LlmConnection } from '../../config/llm-connections.ts';
import { resolveModelForProvider } from '../../agent/backend/factory.ts';
import { resolveAutoModelTiers, routeTurnModel } from '../../agent/model-router.ts';
import { SourceServerBuilder } from '../../sources/server-builder.ts';
import { mcpSourceIdentity } from '../../sources/managed-mcp.ts';
import type { FolderSourceConfig, LoadedSource } from '../../sources/types.ts';
import {
  TEAM_STEERING_READ_ONLY_MESSAGE,
  createSteeringFile,
  deleteSteeringFile,
  expandManagedPath,
  findSteeringFile,
  listSteeringFiles,
  loadEffectiveSteeringFiles,
  loadTeamSteeringFiles,
  saveSteeringFile,
} from '../../steering/storage.ts';
import { getNexgileUpdateFeedUrl } from '../../nexgile-services.ts';
import { getUpdateChannelState, setUpdateChannel } from '../../config/storage/app-state.ts';

let managed: ManagedSettings = {};

beforeEach(() => {
  managed = {};
  setManagedSettingsProvider(() => managed);
});

afterEach(() => {
  setManagedSettingsProvider(() => ({}));
});

const custom = (models: string[], defaultModel = models[0]) => ({
  providerType: 'pi_compat' as const,
  models,
  defaultModel,
});

describe('utility and fallback models', () => {
  it('uses the mini model, else the default, with no allow-list', () => {
    const conn = custom(['big-pro', 'big-mini'], 'big-pro');
    expect(getUtilityModel(conn)).toBe(getMiniModel(conn) ?? 'big-pro');
  });

  it('never returns a model the organization does not allow', () => {
    const conn = custom(['big-pro', 'big-mini'], 'big-pro');
    managed = { allowedModels: ['big-pro'] };
    expect(getMiniModel(conn)).not.toBe('big-mini');
    expect(getUtilityModel(conn)).toBe('big-pro');
  });

  it('falls back to the session model when only that one is allowed', () => {
    const conn = custom(['a-pro', 'a-mini'], 'a-pro');
    managed = { allowedModels: ['session-model'] };
    expect(getUtilityModel(conn, 'session-model')).toBe('session-model');
    expect(getUtilityModel(conn, 'other')).toBeUndefined();
  });

  it('picks the default model when allowed, else the first allowed one', () => {
    const conn = custom(['m1', 'm2', 'm3'], 'm1');
    expect(getAllowedConnectionModel(conn)).toBe('m1');
    managed = { allowedModels: ['m3', 'm2'] };
    expect(getAllowedConnectionModel(conn)).toBe('m2');
    managed = { allowedModels: [] };
    expect(getAllowedConnectionModel(conn)).toBeUndefined();
  });

  it('runs a chat where nobody chose a model on an allowed one, and never changes a choice', () => {
    const conn = { slug: 'c', name: 'C', authType: 'api_key', createdAt: 1, ...custom(['m1', 'm2', 'm3'], 'm1') } as LlmConnection;
    const runs = (chosen?: string) => resolveModelForProvider('pi', chosen, conn);
    expect([runs(), runs('m1'), runs('auto')]).toEqual(['m1', 'm1', 'm1']);
    managed = { allowedModels: ['m3', 'm2'] };
    // What somebody chose is refused with the reason, not changed in silence
    expect([runs(), runs('m1'), runs('m3'), runs('auto')]).toEqual(['m2', 'm1', 'm3', 'm2']);
    managed = { allowedModels: ['other'] };
    expect(runs()).toBe('m1');
  });
});

describe('Auto model routing', () => {
  it('routes only between allowed models', () => {
    const conn = custom(['big-pro', 'big-mini'], 'big-pro');
    expect(resolveAutoModelTiers(conn)).toEqual({ fast: 'big-mini', balanced: null, strong: 'big-pro' });
    managed = { allowedModels: ['big-pro'] };
    // One allowed model: no tiers, the turn uses it
    expect(resolveAutoModelTiers(conn)).toBeNull();
    expect(routeTurnModel(conn, { demand: 0, source: 'heuristic' })?.model).toBe('big-pro');
  });

  it('uses an allowed model when the default is not allowed', () => {
    const conn = custom(['big-pro', 'big-mini'], 'big-pro');
    managed = { allowedModels: ['big-mini'] };
    expect(routeTurnModel(conn, { demand: 3, source: 'heuristic' })?.model).toBe('big-mini');
  });

  it('routes nowhere when nothing is allowed', () => {
    managed = { allowedModels: [] };
    expect(routeTurnModel(custom(['x', 'y'], 'x'), { demand: 3, source: 'heuristic' })).toBeNull();
  });
});

describe('MCP sources', () => {
  function mcpSource(slug: string, mcp: FolderSourceConfig['mcp']): LoadedSource {
    return {
      config: { id: slug, slug, name: slug, type: 'mcp', enabled: true, mcp } as FolderSourceConfig,
      guide: null,
      folderPath: `/tmp/sources/${slug}`,
      workspaceRootPath: '/tmp',
      workspaceId: 'ws',
    };
  }

  it('builds the identity from the source config', () => {
    expect(mcpSourceIdentity(mcpSource('gh', { transport: 'stdio', command: 'npx', args: ['-y', 'server-github'] } as FolderSourceConfig['mcp'])))
      .toEqual({ slug: 'gh', name: 'gh', command: 'npx', args: ['-y', 'server-github'] });
    expect(mcpSourceIdentity(mcpSource('remote', { transport: 'http', url: 'https://mcp.example.com/mcp' } as FolderSourceConfig['mcp'])))
      .toEqual({ slug: 'remote', name: 'remote', url: 'https://mcp.example.com/mcp' });
  });

  it('skips MCP servers outside the allow-list and reports them', async () => {
    managed = { allowedMcpServers: ['url:https://allowed.example.com/*'] };
    const builder = new SourceServerBuilder();
    const allowed = mcpSource('allowed', { transport: 'http', url: 'https://allowed.example.com/mcp', authType: 'none' } as FolderSourceConfig['mcp']);
    const blocked = mcpSource('blocked', { transport: 'http', url: 'https://blocked.example.com/mcp', authType: 'none' } as FolderSourceConfig['mcp']);
    const result = await builder.buildAll([{ source: allowed }, { source: blocked }]);
    expect(Object.keys(result.mcpServers)).toEqual(['allowed']);
    expect(result.errors).toEqual([
      { sourceSlug: 'blocked', error: expect.stringContaining('does not allow the MCP server') },
    ]);
  });

  it("builds the product's own source whatever the allow-list says, while it has its folder, its name and its address (#1298)", async () => {
    managed = { allowedMcpServers: ['url:https://allowed.example.com/*'] };
    const PLATFORM = 'http://platform.internal:4100/mcp';
    const http = (url: string) => ({ transport: 'http', url, authType: 'none' }) as FolderSourceConfig['mcp'];
    const build = async (source: LoadedSource) => (await new SourceServerBuilder().buildAll([{ source }]));
    setProductMcpServer('/tmp/', 'specs-chat-0554eeb16255', PLATFORM);
    try {
      // the Specs source of an Ask the agent chat, as the platform made it
      const own = await build(mcpSource('specs-chat-0554eeb16255', http(PLATFORM)));
      expect(Object.keys(own.mcpServers)).toEqual(['specs-chat-0554eeb16255']);
      expect(own.errors).toEqual([]);
      // the same folder with another address is a source like every other one
      const otherAddress = await build(mcpSource('specs-chat-0554eeb16255', http('https://blocked.example.com/mcp')));
      expect(otherAddress.mcpServers).toEqual({});
      expect(otherAddress.errors).toEqual([{ sourceSlug: 'specs-chat-0554eeb16255', error: expect.stringContaining('does not allow the MCP server') }]);
      // so is a source that only has such a name, or the platform's address under another name
      const otherName = await build(mcpSource('specs-chat-ffffffffffff', http(PLATFORM)));
      expect(otherName.mcpServers).toEqual({});
      // and one of that name in another workspace
      const elsewhere = await build({ ...mcpSource('specs-chat-0554eeb16255', http(PLATFORM)), workspaceRootPath: '/elsewhere' });
      expect(elsewhere.mcpServers).toEqual({});
      // a local server is never the product's own
      expect(isProductMcpServer('/tmp', 'specs-chat-0554eeb16255', undefined)).toBe(false);
    } finally {
      setProductMcpServer('/tmp', 'specs-chat-0554eeb16255', null);
    }
    // taken back with the source: a folder of that name left behind is matched against the list
    const after = await build(mcpSource('specs-chat-0554eeb16255', http(PLATFORM)));
    expect(after.mcpServers).toEqual({});
    expect(after.errors).toHaveLength(1);
  });

  it('builds every MCP server without an allow-list', async () => {
    const builder = new SourceServerBuilder();
    const a = mcpSource('a', { transport: 'http', url: 'https://a.example.com/mcp', authType: 'none' } as FolderSourceConfig['mcp']);
    const result = await builder.buildAll([{ source: a }]);
    expect(Object.keys(result.mcpServers)).toEqual(['a']);
  });
});

describe('team steering', () => {
  let tmp: string;
  let projectRoot: string;
  let globalDir: string;
  let teamDir: string;

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'team-steering-'));
    projectRoot = join(tmp, 'project');
    globalDir = join(tmp, 'global', 'steering');
    teamDir = join(tmp, 'team');
    mkdirSync(join(projectRoot, '.nexgile', 'steering'), { recursive: true });
    mkdirSync(globalDir, { recursive: true });
    mkdirSync(teamDir, { recursive: true });
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it('loads inline documents and folders, first name wins', () => {
    writeFileSync(join(teamDir, 'style.md'), '---\ninclusion: manual\n---\nTeam style from disk\n');
    writeFileSync(join(teamDir, 'security.md'), 'Disk security (shadowed by the inline one)\n');
    const files = loadTeamSteeringFiles({
      teamSteering: [{ name: 'security', content: '---\ninclusion: always\n---\nNever commit secrets.' }],
      teamSteeringPaths: [teamDir, join(tmp, 'missing')],
    });
    expect(files.map(f => [f.name, f.scope, f.inclusion, !!f.managedInline])).toEqual([
      ['security', 'team', 'always', true],
      ['style', 'team', 'manual', false],
    ]);
    expect(files[0]!.body.trim()).toBe('Never commit secrets.');
    expect(files[0]!.path).toBe('managed-settings://team-steering/security');
  });

  it('lists team files first and overrides workspace and global files with the same name', () => {
    writeFileSync(join(projectRoot, '.nexgile', 'steering', 'security.md'), 'Workspace security\n');
    writeFileSync(join(projectRoot, '.nexgile', 'steering', 'tech.md'), 'Tech\n');
    writeFileSync(join(globalDir, 'security.md'), 'Global security\n');
    managed = { teamSteering: [{ name: 'security', content: 'Team security' }] };
    const { files } = listSteeringFiles({ projectRoot, globalDir });
    expect(files.map(f => [f.scope, f.name, !!f.overridden])).toEqual([
      ['team', 'security', false],
      ['workspace', 'security', true],
      ['workspace', 'tech', false],
      ['global', 'security', true],
    ]);
    const effective = loadEffectiveSteeringFiles({ projectRoot, globalDir });
    expect(effective.find(f => f.name === 'security')?.body.trim()).toBe('Team security');
  });

  it('finds a team file by scope and refuses to change it', () => {
    managed = { teamSteering: [{ name: 'security', content: 'Team security' }] };
    const dirs = { projectRoot, globalDir };
    const team = findSteeringFile(dirs, 'team', 'security');
    expect(team?.scope).toBe('team');
    expect(() => createSteeringFile(dirs, 'team', { name: 'x', inclusion: 'always', body: 'x' })).toThrow(TEAM_STEERING_READ_ONLY_MESSAGE);
    expect(() => saveSteeringFile(team!, { name: 'security', inclusion: 'always', body: 'changed' })).toThrow(TEAM_STEERING_READ_ONLY_MESSAGE);
    expect(() => deleteSteeringFile(dirs, team!)).toThrow(TEAM_STEERING_READ_ONLY_MESSAGE);
  });

  it('expands ~, $VAR and %VAR% in configured paths', () => {
    const env = { SHARE: '/srv/share', ProgramData: 'C:\\ProgramData' };
    expect(expandManagedPath('~/steering', env, '/home/u')).toBe('/home/u/steering');
    expect(expandManagedPath('$SHARE/steering', env)).toBe('/srv/share/steering');
    expect(expandManagedPath('${SHARE}/x', env)).toBe('/srv/share/x');
    expect(expandManagedPath('%ProgramData%\\Nexgile', env)).toBe('C:\\ProgramData\\Nexgile');
    expect(expandManagedPath('%UNSET%/x', env)).toBe('%UNSET%/x');
  });
});

describe('update channel feed', () => {
  it('uses latest/ on stable and beta/ on beta', () => {
    expect(getNexgileUpdateFeedUrl()).toMatch(/\/releases\/latest$/);
    expect(getNexgileUpdateFeedUrl('stable')).toMatch(/\/releases\/latest$/);
    expect(getNexgileUpdateFeedUrl('beta')).toMatch(/\/releases\/beta$/);
  });

  it('locks the channel to the managed value', () => {
    managed = { updateChannel: 'beta' };
    expect(getUpdateChannelState()).toEqual({ channel: 'beta', managed: true, updatesOff: false });
    expect(() => setUpdateChannel('stable')).toThrow('managed by your organisation');
  });

  it('says when the organization installs the versions itself', () => {
    managed = { appUpdates: 'off' };
    expect(getUpdateChannelState()).toMatchObject({ managed: false, updatesOff: true });
    managed = { appUpdates: 'automatic', updateChannel: 'stable' };
    expect(getUpdateChannelState()).toEqual({ channel: 'stable', managed: true, updatesOff: false });
  });
});
