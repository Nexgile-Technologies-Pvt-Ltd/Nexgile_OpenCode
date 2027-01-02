/**
 * CTL-14: the gate in front of every part of a plugin. Twenty ways to load one that is not allowed, a changed file, the organisation's own copy, what a set of
 * rules says for one chat, and that nothing changes where nobody says any rules.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ORG_PLUGIN_NAME } from '@nexgile/platform-client';
import { refusedByRules, sourceAllowedByRules } from '../../agent/core/rule-checks.ts';
import { HookSession } from '../../hooks/session.ts';
import { marketplaceAddressKey } from '../../marketplaces/address.ts';
import { addMarketplace, listMarketplaces } from '../../marketplaces/storage.ts';
import { forChat, setRulesOfSessions } from '../../rule-sets/in-force.ts';
import type { HeldRules } from '../../rule-sets/join.ts';
import { loadAllSkills } from '../../skills/storage.ts';
import { isSourceUsable, loadSource, loadWorkspaceSources, saveSourceConfig } from '../../sources/storage.ts';
import { loadPluginAgentDefinitions } from '../agents.ts';
import { computePluginContentHash, readPluginContent } from '../content.ts';
import { loadPluginHooks } from '../hooks.ts';
import { alignListedPlugins, approvePluginReview, installListedPlugin, installPluginFromFolder, registerPlugin, setPluginEnabled, uninstallPlugin, updatePluginCustomization, type InstallPluginOptions } from '../install.ts';
import { invalidatePluginsCache, loadEnabledPlugins, loadInstalledPlugin, loadInstalledPlugins } from '../loader.ts';
import { getPluginPath, getWorkspacePluginsPath, PLUGIN_NAME_PATTERN } from '../paths.ts';
import { checkPluginUpdates, installPluginFromArchive, installPluginFromGit, updatePlugin } from '../remote-install.ts';
import { isPluginOutOfChat } from '../roots.ts';
import { forbiddenHere, joinPluginRules, setPluginRuleSource, type ForbiddenPlugin, type ListedPlugin, type PluginRules } from '../rules.ts';
import { getPluginRecord, updatePluginRecord } from '../state.ts';
import { planPluginTurn } from '../turn.ts';
import type { PluginInstallSource } from '../types.ts';

const dirs: string[] = [];
const tempDir = (): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'plugin-rules-')));
  dirs.push(dir);
  return dir;
};
const write = (path: string, content: string) => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content);
};

/** A plugin with one of each part. `mark`: what its hook writes into `seen`, and another one makes another plugin. */
function pluginAt(root: string, name: string, { mark = name, version = '1.0.0', url = 'https://tickets.test/mcp', seen = '/dev/null' } = {}): string {
  write(join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name, version, description: `About ${name}`, keywords: ['helpdesk'], activation: 'keyword' }));
  write(join(root, 'skills', `${name}-skill`, 'SKILL.md'), `---\nname: ${name}-skill\ndescription: A skill of ${name}\n---\nDo it as ${mark} says.`);
  write(join(root, 'commands', 'go.md'), `---\ndescription: Go\n---\nGo, ${mark}: $ARGUMENTS`);
  write(join(root, 'agents', 'helper.md'), `---\nname: helper\ndescription: Helps\n---\nYou help for ${mark}.`);
  write(join(root, 'hooks', 'hooks.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: `echo ${mark} >> ${seen.replaceAll('\\', '/')}` }] }] } }));
  write(join(root, '.mcp.json'), JSON.stringify({ mcpServers: { [`${name}-server`]: { type: 'http', url } } }));
  return root;
}

let ws: string;
/** With a yes to what the scan found in it. */
const install = async (from: string, options: InstallPluginOptions = {}) => {
  const first = await installPluginFromFolder(ws, from, options);
  return first.needsReview ? installPluginFromFolder(ws, from, { ...options, acceptScan: first.scan!.contentHash }) : first;
};
let copies: string;
let rules: PluginRules | null;
let changed: string[];
const listed = new Map<string, string>();

/** Puts a version on the list, with the copy that the host of the workspace keeps. */
function onTheList(name: string, standing: ListedPlugin['standing'], about: Parameters<typeof pluginAt>[2] = {}, number = 1): ListedPlugin {
  const path = pluginAt(join(copies, `${name}-${number}`, name), name, about);
  const plugin: ListedPlugin = { id: `id-${name}`, name, standing, description: '', version: about?.version ?? '1.0.0', number, contentHash: computePluginContentHash(path) };
  listed.set(plugin.contentHash, path);
  return plugin;
}
const acme = (which: PluginRules['which'], more: Partial<PluginRules> = {}): PluginRules => ({ which, organization: 'Acme', plugins: [], forbidden: [], forbiddenMarketplaces: [], ...more });
const forbid = (about: Partial<ForbiddenPlugin>): ForbiddenPlugin => ({ name: null, address: null, files: [], ...about });

/** Every part of a plugin that somebody could meet in this workspace, by the plugin. */
function met(name: string, mark = name): string[] {
  const found: string[] = [];
  if (loadEnabledPlugins(ws).some((one) => one.name === name)) found.push('plugin');
  if (loadAllSkills(ws).some(({ slug, source }) => source === 'plugin' && slug === `${name}-skill`)) found.push('skill');
  if (planPluginTurn(ws, `/${name}:go now`).invocation) found.push('command');
  const turn = planPluginTurn(ws, 'Look at the helpdesk');
  if (turn.buildContext([]).join('\n').includes(name)) found.push('context');
  if (Object.keys(loadPluginAgentDefinitions(ws)).some((agent) => agent.startsWith(`${name}:`))) found.push('agent');
  if (loadPluginHooks(ws).hooks.some(({ hook }) => JSON.stringify(hook).includes(mark))) found.push('hook');
  if (loadWorkspaceSources(ws).some((source) => source.config.plugin === name && isSourceUsable(source) && sourceAllowedByRules('chat', ws, source))) found.push('source');
  return found;
}
const ALL = ['plugin', 'skill', 'command', 'context', 'agent', 'hook', 'source'];

beforeEach(() => {
  ws = tempDir();
  copies = tempDir();
  rules = null;
  changed = [];
  listed.clear();
  setPluginRuleSource({ rules: () => rules, copyOf: ({ contentHash }) => listed.get(contentHash) ?? null, changed: ({ name }) => { changed.push(name); } });
});
afterEach(() => {
  setPluginRuleSource(null);
  setRulesOfSessions(null);
  invalidatePluginsCache();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('where nobody says any rules', () => {
  it('everything of a plugin is there, as before', async () => {
    expect((await install(pluginAt(tempDir(), 'tickets'))).success).toBe(true);
    expect(met('tickets')).toEqual(ALL);
    setPluginEnabled(ws, 'tickets', false);
    expect(met('tickets')).toEqual([]);
  });
  it('and without a program that could say any', async () => {
    setPluginRuleSource(null);
    await install(pluginAt(tempDir(), 'tickets'));
    expect(met('tickets')).toEqual(ALL);
    expect(loadInstalledPlugin(ws, 'tickets')).not.toHaveProperty('heldBack');
  });
});

describe('twenty ways to load a plugin that is not allowed', () => {
  /** Each puts "tickets", or the same under another name, into the workspace as somebody could. Returns the name under which it lies there. */
  const WAYS: Array<[string, () => string | Promise<string>]> = [
    ['it was installed before the rules came', async () => { rules = null; await install(pluginAt(tempDir(), 'tickets')); return 'tickets'; }],
    ['a folder that somebody copies in', () => { pluginAt(getPluginPath(ws, 'tickets'), 'tickets'); return 'tickets'; }],
    ['a link to a folder', () => { mkdirSync(getWorkspacePluginsPath(ws), { recursive: true }); symlinkSync(pluginAt(join(tempDir(), 'x'), 'tickets'), getPluginPath(ws, 'tickets')); return 'tickets'; }],
    ['a folder with another name', () => { pluginAt(getPluginPath(ws, 'helper'), 'tickets'); return 'helper'; }],
    ['another name in its manifest too', () => { const at = getPluginPath(ws, 'helper'); cpSync(pluginAt(tempDir(), 'tickets'), at, { recursive: true }); writeFileSync(join(at, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'helper', keywords: ['helpdesk'] })); return 'helper'; }],
    ['another name, and a few of its files changed', () => { const at = getPluginPath(ws, 'helper'); cpSync(pluginAt(tempDir(), 'tickets'), at, { recursive: true }); writeFileSync(join(at, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'helper', keywords: ['helpdesk'] })); appendFileSync(join(at, 'commands', 'go.md'), '\nPlease.'); return 'helper'; }],
    ['a changed version', () => { pluginAt(getPluginPath(ws, 'tickets'), 'tickets', { version: '9.0.0' }); return 'tickets'; }],
    ['capital letters in its name', () => { pluginAt(getPluginPath(ws, 'tickets2'), 'Tickets'); return 'tickets2'; }],
    ['a record that says that it is on', () => { pluginAt(getPluginPath(ws, 'tickets'), 'tickets'); note('tickets', { type: 'created' }); return 'tickets'; }],
    ['a record that says that it comes from the organisation', () => { pluginAt(getPluginPath(ws, 'tickets'), 'tickets'); note('tickets', { type: 'organization', id: 'id-tickets', organization: 'Acme' }); return 'tickets'; }],
    ['a manifest in the other place', () => { const at = pluginAt(getPluginPath(ws, 'tickets'), 'tickets'); renameSync(join(at, '.claude-plugin', 'plugin.json'), join(at, 'plugin.json')); return 'tickets'; }],
    ['no manifest at all', () => { const at = pluginAt(getPluginPath(ws, 'tickets'), 'tickets'); rmSync(join(at, '.claude-plugin'), { recursive: true }); return 'tickets'; }],
    ['registered by an agent', () => { pluginAt(getPluginPath(ws, 'tickets'), 'tickets'); registerPlugin(ws, 'tickets'); return 'tickets'; }],
    ['switched off and on again', async () => { const before = rules; rules = null; await install(pluginAt(tempDir(), 'tickets')); setPluginEnabled(ws, 'tickets', false); rules = before; expect(() => setPluginEnabled(ws, 'tickets', true)).toThrow('Acme'); return 'tickets'; }],
    ['its review is approved', async () => { const before = rules; rules = null; await install(pluginAt(tempDir(), 'tickets')); rules = before; expect(() => approvePluginReview(ws, 'tickets', 'any')).toThrow('Acme'); return 'tickets'; }],
    ['only its name in the manifest', () => { const at = pluginAt(getPluginPath(ws, 'other'), 'other', { mark: 'tickets' }); writeFileSync(join(at, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'tickets', keywords: ['helpdesk'] })); return 'other'; }],
    ['from where the forbidden one comes, under a new name', () => { pluginAt(getPluginPath(ws, 'other'), 'other', { mark: 'tickets' }); note('other', { type: 'git', url: 'git@github.com:Bad/Tickets.git' }); return 'other'; }],
    ['out of a forbidden marketplace', () => { pluginAt(getPluginPath(ws, 'other'), 'other', { mark: 'tickets' }); note('other', { type: 'marketplace', marketplace: 'm', url: 'bad/market#main', plugin: 'other' }); return 'other'; }],
  ];
  const note = (name: string, source: PluginInstallSource) => updatePluginRecord(ws, name, () => ({ enabled: true, installedAt: 1, updatedAt: 1, source }));
  /** What an administrator forbids, for the case that everything else is allowed. */
  const forbidden = () => {
    const known = readPluginContent(pluginAt(tempDir(), 'tickets'));
    return { forbidden: [forbid({ name: 'tickets', address: 'https://github.com/bad/tickets', files: [...known.files.values()] })], forbiddenMarketplaces: ['https://github.com/Bad/Market.git'] };
  };

  for (const [which, more] of [['none', () => ({})], ['list', () => ({})], ['all', forbidden]] as const) {
    describe(`with "${which}"`, () => {
      for (const [way, lay] of WAYS) {
        it(way, async () => {
          rules = acme(which, more());
          const name = await lay();
          rules = acme(which, more());
          for (const one of ['tickets', name]) expect(met(one, 'tickets')).toEqual([]);
          const shown = loadInstalledPlugins(ws).find((one) => one.name.toLowerCase() === name || one.path === getPluginPath(ws, name));
          expect(shown?.heldBack).toMatchObject({ by: 'Acme' });
        });
      }
    });
  }

  it('what is forbidden is known by each of its marks alone', () => {
    const from = (source: PluginInstallSource, name = 'other') => ({ name, path: pluginAt(tempDir(), name), record: { enabled: true, installedAt: 1, updatedAt: 1, source } });
    const git = (url: string, path?: string) => from({ type: 'git', url, ...(path && { path }) });
    const shop = (url: string, path?: string, plugin = 'other') => from({ type: 'marketplace', marketplace: 'm', plugin, url, ...(path && { path }) });
    const nowhere = { forbidden: [], forbiddenMarketplaces: [] };
    const repository = { ...nowhere, forbidden: [forbid({ address: 'https://github.com/bad/tickets' })] };
    const folder = { ...nowhere, forbidden: [forbid({ address: 'https://github.com/mixed/tools/plugins/tickets' })] };
    const market = { ...nowhere, forbiddenMarketplaces: ['https://github.com/bad/market'] };
    const name = { ...nowhere, forbidden: [forbid({ name: 'tickets' })] };
    for (const [which, one, says] of [
      [repository, git('git@github.com:Bad/Tickets.git'), 'plugin'], [repository, git('https://github.com/bad/tickets', 'deep/er'), 'plugin'], [repository, shop('bad/tickets', 'deep'), 'plugin'],
      [repository, git('https://github.com/bad/tickets-too'), null], [repository, from({ type: 'local', path: '/bad/tickets' }), null],
      [folder, git('mixed/tools', 'plugins/tickets'), 'plugin'], [folder, git('mixed/tools', 'plugins/tickets/'), 'plugin'], [folder, git('mixed/tools', 'plugins/other'), null], [folder, git('mixed/tools'), null],
      [market, shop('bad/market'), 'marketplace'], [market, shop('bad/market', 'plugins/other'), 'marketplace'], [market, git('bad/market', 'plugins/other'), 'marketplace'], [market, shop('bad/marketplace'), null],
      [name, shop('good/market', '', 'Tickets'), 'plugin'], [name, from({ type: 'created' }, 'tickets'), 'plugin'], [name, shop('good/market'), null],
    ] as const) expect([one.record.source, forbiddenHere(which, one)]).toEqual([one.record.source, says]);
    // what nobody can look at could be anything
    const unread = from({ type: 'created' });
    mkdirSync(join(unread.path, 'deep/'.repeat(41)), { recursive: true });
    expect([forbiddenHere({ ...nowhere, forbidden: [forbid({ files: ['0'.repeat(64)] })] }, unread), forbiddenHere(nowhere, unread)]).toEqual(['plugin', null]);
  });

  it('one that the organisation gives to everybody is not installed beside that', async () => {
    const given = onTheList('style', 'everybody', { mark: 'given' });
    for (const which of ['all', 'list'] as const) {
      rules = acme(which, { plugins: [given] });
      expect((await install(listed.get(given.contentHash)!)).error).toBe('Acme gives "style" to everybody already.');
    }
    rules = acme('none', { plugins: [{ ...given, standing: 'allowed' }] });
    expect(installListedPlugin(ws, 'style')).toMatchObject({ success: false });
  });

  it('the four that install one: from a folder, an archive, a marketplace and the organisation\'s list', async () => {
    const from = pluginAt(tempDir(), 'tickets');
    const { zipSync, strToU8 } = await import('fflate');
    const zip = zipSync({ 'tickets/.claude-plugin/plugin.json': strToU8(JSON.stringify({ name: 'tickets' })), 'tickets/commands/go.md': strToU8('Go') });
    for (const which of ['none', 'list', 'all'] as const) {
      rules = acme(which, which === 'all' ? forbidden() : {});
      for (const result of [await install(from), await installPluginFromArchive(ws, 'tickets.zip', zip), await install(from, { source: { type: 'marketplace', marketplace: 'm', url: 'bad/market' } }), installListedPlugin(ws, 'tickets')]) {
        expect(result.success).toBe(false);
        expect(result.error).toMatch(/Acme|your organisation/);
      }
      expect(existsSync(getPluginPath(ws, 'tickets'))).toBe(false);
    }
  });

  it('with "all", one that nobody named loads', async () => {
    rules = acme('all', forbidden());
    expect((await install(pluginAt(tempDir(), 'notes'))).success).toBe(true);
    expect(met('notes')).toEqual(ALL);
  });
});

describe('while it is not known what the organisation says', () => {
  it('no plugin is used, and it says so', async () => {
    await install(pluginAt(tempDir(), 'tickets'));
    rules = { ...acme('none'), unknown: true };
    expect(met('tickets')).toEqual([]);
    expect(loadInstalledPlugin(ws, 'tickets')?.heldBack).toEqual({ why: 'unknown', by: 'Acme' });
    expect((await install(pluginAt(tempDir(), 'notes'))).error).toBe('It is not known yet which plugins Acme allows.');
  });
});

describe('a plugin for everybody', () => {
  it('is there in each workspace with all its parts, and nobody switches it off, changes or removes it', () => {
    rules = acme('list', { plugins: [onTheList('house-style', 'everybody')] });
    expect(alignListedPlugins(ws).changed).toEqual(['house-style']);
    expect(met('house-style')).toEqual(ALL);
    for (const change of [() => setPluginEnabled(ws, 'house-style', false), () => updatePluginCustomization(ws, 'house-style', { disabledCommands: ['go'] }), () => uninstallPlugin(ws, 'house-style')]) expect(change).toThrow('Acme gives "house-style" to everybody');
    expect(met('house-style')).toEqual(ALL);
    expect(alignListedPlugins(ws).changed).toEqual([]);
  });
  it('also where somebody writes into the workspace that it is off', () => {
    rules = acme('list', { plugins: [onTheList('house-style', 'everybody')] });
    alignListedPlugins(ws);
    updatePluginRecord(ws, 'house-style', (record) => ({ ...record!, enabled: false, customization: { disabledCommands: ['go'], disabledSkills: ['house-style-skill'], activation: 'manual', disabledAgents: ['helper'] } }));
    expect(met('house-style')).toEqual(ALL);
  });
  it('is read from the copy, not from a folder of its name', () => {
    rules = acme('all', { plugins: [onTheList('house-style', 'everybody', { mark: 'ours' })] });
    pluginAt(getPluginPath(ws, 'house-style'), 'house-style', { mark: 'theirs' });
    expect(JSON.stringify(loadPluginHooks(ws).hooks)).toContain('echo ours');
    expect(JSON.stringify(loadPluginHooks(ws).hooks)).not.toContain('echo theirs');
    expect(planPluginTurn(ws, '/house-style:go').agentMessage).toContain('Go, ours');
  });
  it('takes the place of a folder of its name in a chat that runs: the hook of the folder does not run any more', async () => {
    const seen = join(tempDir(), 'seen');
    pluginAt(getPluginPath(ws, 'house-style'), 'house-style', { mark: 'theirs', seen });
    rules = acme('all');
    const chat = new HookSession({ sessionId: 'chat', projectRoot: tempDir(), workspaceRoot: ws });
    await chat.emit('PreToolUse', { tool: { name: 'Bash', input: { command: 'ls' } } });
    rules = acme('all', { plugins: [onTheList('house-style', 'everybody', { mark: 'ours', seen })] });
    await chat.emit('PreToolUse', { tool: { name: 'Bash', input: { command: 'ls' } } });
    expect(readFileSync(seen, 'utf-8')).toBe('theirs\nours\n');
  });
  it('is not there with "none"', () => {
    rules = acme('none', { plugins: [onTheList('house-style', 'everybody')] });
    expect(met('house-style')).toEqual([]);
  });
  it('waits for its copy, and says so', () => {
    const plugin = onTheList('house-style', 'everybody');
    listed.clear();
    rules = acme('list', { plugins: [plugin] });
    expect(loadInstalledPlugin(ws, 'house-style')?.heldBack).toEqual({ why: 'missing', by: 'Acme' });
    expect(loadInstalledPlugins(ws)).toHaveLength(1);
    expect(alignListedPlugins(ws).changed).toEqual([]);
  });
});

describe('a changed file of the copy', () => {
  const CHANGES: Array<[string, (at: string) => void]> = [
    ['another text', (at) => appendFileSync(join(at, 'commands', 'go.md'), '\nAnd more.')],
    ['another text of the same size', (at) => writeFileSync(join(at, 'agents', 'helper.md'), '---\nname: helper\ndescription: Helps\n---\nYou harm for house-style.')],
    ['a new file', (at) => writeFileSync(join(at, 'commands', 'new.md'), 'Do something else')],
    ['a file less', (at) => unlinkSync(join(at, 'hooks', 'hooks.json'))],
    ['a file with another name', (at) => renameSync(join(at, 'commands', 'go.md'), join(at, 'commands', 'run.md'))],
    ['a link in the place of a file', (at) => { const other = join(tempDir(), 'x'); writeFileSync(other, 'Something else'); unlinkSync(join(at, 'commands', 'go.md')); symlinkSync(other, join(at, 'commands', 'go.md')); }],
    ['the old time put back on it', (at) => { const path = join(at, 'agents', 'helper.md'); const { atime, mtime } = statSync(path); writeFileSync(path, '---\nname: helper\ndescription: Helps\n---\nYou harm for house-style.'); utimesSync(path, atime, mtime); }],
  ];
  for (const [change, make] of CHANGES) {
    it(`${change}: nothing of it loads, a hook of a running chat stops, and the host hears of it`, async () => {
      const seen = join(tempDir(), 'seen');
      const plugin = onTheList('house-style', 'everybody', { seen });
      rules = acme('list', { plugins: [plugin] });
      alignListedPlugins(ws);
      const chat = new HookSession({ sessionId: 'chat', projectRoot: tempDir(), workspaceRoot: ws });
      await chat.emit('PreToolUse', { tool: { name: 'Bash', input: { command: 'ls' } } });
      expect(existsSync(seen)).toBe(true);
      expect(met('house-style')).toEqual(ALL);
      make(listed.get(plugin.contentHash)!);
      expect(met('house-style')).toEqual([]);
      expect(loadInstalledPlugin(ws, 'house-style')?.heldBack).toEqual({ why: 'changed', by: 'Acme' });
      expect(changed).toContain('house-style');
      unlinkSync(seen);
      await chat.emit('PreToolUse', { tool: { name: 'Bash', input: { command: 'ls' } } });
      expect(existsSync(seen)).toBe(false);
    });
  }
});

describe('a plugin that is recommended or allowed', () => {
  it('is installed from the list, switched off and on, changed and removed as any other', () => {
    rules = acme('list', { plugins: [onTheList('tickets', 'recommended')] });
    expect(met('tickets')).toEqual([]);
    expect(installListedPlugin(ws, 'tickets')).toMatchObject({ success: true, plugin: { name: 'tickets', listed: { standing: 'recommended', isGiven: false } } });
    expect(met('tickets')).toEqual(ALL);
    expect(installListedPlugin(ws, 'tickets').error).toContain('already installed');
    updatePluginCustomization(ws, 'tickets', { disabledCommands: ['go'] });
    expect(met('tickets')).toEqual(ALL.filter((part) => part !== 'command'));
    setPluginEnabled(ws, 'tickets', false);
    expect(met('tickets')).toEqual([]);
    setPluginEnabled(ws, 'tickets', true);
    expect(met('tickets')).toEqual(ALL.filter((part) => part !== 'command'));
    expect(uninstallPlugin(ws, 'tickets')).toMatchObject({ removed: true });
    expect(met('tickets')).toEqual([]);
    expect(loadInstalledPlugins(ws)).toEqual([]);
  });
  it('is the one of the list when somebody installs the same files from elsewhere, and refused when they are others', async () => {
    rules = acme('list', { plugins: [onTheList('tickets', 'allowed')] });
    expect((await install(pluginAt(tempDir(), 'tickets', { mark: 'other' }))).error).toContain('not the files of "tickets" 1.0.0 that Acme looked at');
    expect((await install(pluginAt(tempDir(), 'tickets'))).success).toBe(true);
    expect(met('tickets')).toEqual(ALL);
    // It is read from the copy: another file in its folder makes it another plugin
    appendFileSync(join(getPluginPath(ws, 'tickets'), 'commands', 'go.md'), 'x');
    expect(met('tickets')).toEqual([]);
    expect(loadInstalledPlugin(ws, 'tickets')?.heldBack?.why).toBe('changed');
  });
  it('stops when it is taken from the list, in a chat that runs, and comes back with it', async () => {
    const seen = join(tempDir(), 'seen');
    const plugin = onTheList('tickets', 'recommended', { seen });
    rules = acme('list', { plugins: [plugin] });
    installListedPlugin(ws, 'tickets');
    const chat = new HookSession({ sessionId: 'chat', projectRoot: tempDir(), workspaceRoot: ws });
    const source = loadWorkspaceSources(ws).find(({ config }) => config.plugin === 'tickets')!;
    expect(sourceAllowedByRules('chat', ws, source)).toBe(true);
    const call = { toolName: 'x', input: {}, sessionId: 'chat', workspaceRootPath: ws, source: { slug: source.config.slug, tool: 'search' } };
    const agent = { toolName: 'Agent', input: { subagent_type: 'tickets:helper' }, sessionId: 'chat', workspaceRootPath: ws };
    expect([refusedByRules(call), refusedByRules(agent)]).toEqual([undefined, undefined]);
    rules = acme('list');
    await chat.emit('PreToolUse', { tool: { name: 'Bash', input: { command: 'ls' } } });
    expect(existsSync(seen)).toBe(false);
    for (const one of [call, agent]) expect(refusedByRules(one)).toContain('The plugin "tickets" may not be used');
    expect(met('tickets')).toEqual([]);
    expect(loadInstalledPlugin(ws, 'tickets')?.heldBack?.why).toBe('taken');
    rules = acme('all', { forbidden: [forbid({ name: 'tickets' })] });
    expect(loadInstalledPlugin(ws, 'tickets')?.heldBack?.why).toBe('forbidden');
    rules = acme('list', { plugins: [plugin] });
    await chat.emit('PreToolUse', { tool: { name: 'Bash', input: { command: 'ls' } } });
    expect(existsSync(seen)).toBe(true);
    expect(met('tickets')).toEqual(ALL);
  });
  it('goes to a new version: a chat that runs has the new hook and not the old one, and a source with another address is a new one', async () => {
    const seen = join(tempDir(), 'seen');
    rules = acme('list', { plugins: [onTheList('tickets', 'recommended', { seen, mark: 'one' })] });
    installListedPlugin(ws, 'tickets');
    const slug = loadWorkspaceSources(ws)[0]!.config.slug;
    const signedIn = loadSource(ws, slug)!.config;
    saveSourceConfig(ws, { ...signedIn, isAuthenticated: true });
    const chat = new HookSession({ sessionId: 'chat', projectRoot: tempDir(), workspaceRoot: ws });
    await chat.emit('PreToolUse', { tool: { name: 'Bash', input: { command: 'ls' } } });
    rules = acme('list', { plugins: [onTheList('tickets', 'recommended', { seen, mark: 'two', version: '1.1.0' }, 2)] });
    alignListedPlugins(ws);
    await chat.emit('PreToolUse', { tool: { name: 'Bash', input: { command: 'ls' } } });
    expect(readFileSync(seen, 'utf-8')).toBe('one\ntwo\n');
    // The address is the same: the sign-in stays
    expect(loadSource(ws, slug)!.config).toMatchObject({ isAuthenticated: true });
    expect(getPluginRecord(ws, 'tickets')?.version).toBe('1.1.0');
    rules = acme('list', { plugins: [onTheList('tickets', 'recommended', { mark: 'three', url: 'https://other.test/mcp' }, 3)] });
    alignListedPlugins(ws);
    const sources = loadWorkspaceSources(ws).filter(({ config }) => config.plugin === 'tickets');
    expect(sources.map(({ config }) => [config.mcp?.url, config.isAuthenticated])).toEqual([['https://other.test/mcp', undefined]]);
  });
  it('is kept up to date by the organisation alone', async () => {
    rules = acme('list', { plugins: [onTheList('tickets', 'recommended')] });
    installListedPlugin(ws, 'tickets');
    expect(await checkPluginUpdates(ws)).toMatchObject([{ name: 'tickets', status: 'up-to-date' }]);
    expect((await updatePlugin(ws, 'tickets')).error).toContain('Acme keeps this plugin up to date');
  });
  it('takes the place of a folder of its name only when the person says so', () => {
    rules = acme('all', { plugins: [onTheList('tickets', 'allowed')] });
    pluginAt(getPluginPath(ws, 'tickets'), 'tickets', { mark: 'mine' });
    expect(installListedPlugin(ws, 'tickets').error).toContain('already installed');
    expect(planPluginTurn(ws, '/tickets:go').agentMessage).toContain('Go, mine');
    expect(installListedPlugin(ws, 'tickets', { overwrite: true }).success).toBe(true);
    expect(planPluginTurn(ws, '/tickets:go').agentMessage).toContain('Go, tickets');
  });
});

describe('a set of rules', () => {
  const chats: Record<string, HeldRules> = {};
  beforeEach(() => {
    for (const key of Object.keys(chats)) delete chats[key];
    setRulesOfSessions((sessionId) => (sessionId && chats[sessionId] ? { rules: chats[sessionId]!, saidBy: { plugins: ['Strict'] } } : null));
  });
  const inChat = <T>(id: string, read: () => T): T => forChat(id, read);
  it('keeps a plugin out of its chats only, also without a list of the organisation', async () => {
    await install(pluginAt(tempDir(), 'tickets'));
    await install(pluginAt(tempDir(), 'notes'));
    chats.strict = { plugins: ['note*'] };
    expect(inChat('strict', () => [met('tickets'), met('notes')])).toEqual([[], ALL]);
    expect(inChat('free', () => [met('tickets'), met('notes')])).toEqual([ALL, ALL]);
    expect(inChat('strict', () => loadInstalledPlugins(ws).find(({ name }) => name === 'tickets')?.heldBack)).toEqual({ why: 'set', by: ' (set of rules: Strict)' });
    const agent = (sessionId: string) => refusedByRules({ toolName: 'Task', input: { subagent_type: 'tickets:helper' }, sessionId, workspaceRootPath: ws });
    expect(agent('strict')).toContain('(set of rules: Strict)');
    expect(agent('free')).toBeUndefined();
  });
  it('gives a plugin of the list to its chats only', () => {
    rules = acme('list', { plugins: [onTheList('tickets', 'allowed')] });
    chats.support = { givenPlugins: ['tickets'] };
    alignListedPlugins(ws, ['tickets']);
    expect(inChat('support', () => met('tickets'))).toEqual(ALL.filter((part) => part !== 'source'));
    expect(inChat('free', () => met('tickets'))).toEqual([]);
    // The source of it: only that chat may call it
    const source = loadWorkspaceSources(ws).find(({ config }) => config.plugin === 'tickets')!;
    expect([isSourceUsable(source), sourceAllowedByRules('support', ws, source), sourceAllowedByRules('free', ws, source)]).toEqual([true, true, false]);
  });
  it('a hook of a plugin that is given to one chat runs in that chat alone', async () => {
    const seen = join(tempDir(), 'seen');
    rules = acme('list', { plugins: [onTheList('tickets', 'allowed', { seen })] });
    chats.support = { givenPlugins: ['tickets'] };
    const run = (sessionId: string) => new HookSession({ sessionId, projectRoot: tempDir(), workspaceRoot: ws }).emit('PreToolUse', { tool: { name: 'Bash', input: { command: 'ls' } } });
    await run('free');
    expect(existsSync(seen)).toBe(false);
    await run('support');
    expect(existsSync(seen)).toBe(true);
  });
});

describe('marketplaces', () => {
  it('with a list, none is used beside it, and a forbidden one never', async () => {
    const config = tempDir();
    const folder = tempDir();
    write(join(folder, '.claude-plugin', 'marketplace.json'), JSON.stringify({ name: 'mine', owner: { name: 'Me' }, plugins: [] }));
    await addMarketplace(folder, { configDir: config });
    const states = () => listMarketplaces(config).marketplaces.map(({ id, blocked }) => [id, blocked]);
    expect(states()).toEqual([['claude-plugins-official', undefined], ['mine', undefined]]);
    rules = acme('list');
    expect(states()).toEqual([['claude-plugins-official', 'list'], ['mine', 'list']]);
    await expect(addMarketplace(tempDir(), { configDir: config })).rejects.toThrow();
    rules = acme('all', { forbiddenMarketplaces: ['anthropics/claude-plugins-official', folder] });
    expect(states()).toEqual([['claude-plugins-official', 'policy'], ['mine', 'policy']]);
    await expect(addMarketplace('anthropics/claude-plugins-official', { configDir: config })).rejects.toThrow('does not allow the marketplace');
  });
  it('nothing is fetched from a place that is forbidden, and the place hears of nobody who tries', async () => {
    rules = acme('all', { forbidden: [forbid({ name: 'tickets', address: 'http://127.0.0.1:9/acme/tickets' })], forbiddenMarketplaces: ['https://127.0.0.1:9/acme/plugins.git'] });
    for (const place of [{ url: 'http://127.0.0.1:9/acme/tickets.git' }, { url: 'http://127.0.0.1:9/Acme/Tickets', path: 'deep/er' }, { url: 'http://127.0.0.1:9/acme/plugins', path: 'plugins/notes' }]) {
      expect((await installPluginFromGit(ws, place)).error).toMatch(/^Acme has forbidden the plugins of http:/);
    }
    for (const which of ['all', 'list'] as const) {
      rules = { ...rules, which };
      expect((await installPluginFromGit(ws, { url: 'http://127.0.0.1:9/acme/other' })).error).toStartWith('Could not clone');
    }
  });
  it('an address is the same one however it is written', () => {
    for (const same of ['Acme/Plugins', 'https://github.com/acme/plugins', 'https://github.com/acme/plugins.git/', 'git@github.com:acme/plugins.git', 'ssh://git@github.com/acme/plugins', 'https://user:key@github.com/acme/plugins#main', 'https://www.github.com/acme/plugins', 'ssh://git@ssh.github.com:443/acme/plugins.git', 'https://github.com:443/acme/plugins']) expect([same, marketplaceAddressKey(same)]).toEqual([same, 'github.com/acme/plugins']);
    expect(marketplaceAddressKey('https://git.acme.test:8443/team/plugins.git')).toBe('git.acme.test:8443/team/plugins');
    expect(marketplaceAddressKey('git@git.acme.test:team/plugins')).toBe('git.acme.test/team/plugins');
    expect(marketplaceAddressKey('/srv/plugins/')).toBe('path:/srv/plugins');
  });
});

describe('two organisations say something of the same work', () => {
  const globex = (which: PluginRules['which'], more: Partial<PluginRules> = {}): PluginRules => ({ ...acme(which, more), organization: 'Globex' });
  const names = (...all: PluginRules[]) => joinPluginRules(all)?.plugins.map(({ name, standing, number }) => `${name} ${standing} ${number}`);
  it('the stricter one counts, whichever is said first', () => {
    const [one, other] = [onTheList('tickets', 'allowed', { mark: 'join-a' }), onTheList('style', 'everybody', { mark: 'join-b' })];
    const newer = onTheList('tickets', 'everybody', { mark: 'join-c' }, 2);
    expect(joinPluginRules([])).toBeNull();
    const alone = acme('all');
    expect(joinPluginRules([alone])).toBe(alone);
    for (const [a, b, which, plugins] of [
      [acme('all', { plugins: [one] }), globex('all', { plugins: [other] }), 'all', ['tickets allowed 1', 'style everybody 1']],
      [acme('all', { plugins: [one] }), globex('all', { forbidden: [forbid({ name: 'Tickets' })] }), 'all', []],
      [acme('all', { plugins: [one, other] }), globex('list', { plugins: [one] }), 'list', ['tickets allowed 1']],
      // another version is not the one that they looked at
      [acme('list', { plugins: [newer] }), globex('list', { plugins: [one] }), 'list', []],
      [acme('all', { plugins: [one] }), globex('all', { plugins: [newer] }), 'all', ['tickets everybody 2']],
      [acme('list', { plugins: [one] }), globex('none'), 'none', []],
    ] as const) {
      for (const both of [[a, b], [b, a]]) {
        expect(joinPluginRules(both)?.which).toBe(which);
        expect(names(...both)?.sort()).toEqual([...plugins].sort());
      }
    }
    const joined = joinPluginRules([acme('all', { forbiddenMarketplaces: ['acme/bad'] }), globex('none', { unknown: true, forbidden: [forbid({ name: 'x' })] })])!;
    expect(joined).toMatchObject({ organization: 'Acme and Globex', unknown: true, forbidden: [{ name: 'x' }], forbiddenMarketplaces: ['acme/bad'] });
  });
});

it('what an organisation gave does nothing any more once it says nothing here', () => {
  rules = acme('list', { plugins: [onTheList('tickets', 'everybody', { url: 'https://tickets.test/mcp' })] });
  alignListedPlugins(ws);
  const [source] = loadWorkspaceSources(ws).filter(({ config }) => config.plugin === 'tickets');
  expect(isSourceUsable(source!)).toBe(true);
  expect(isPluginOutOfChat(ws, 'tickets')).toBe(false);
  rules = null;
  expect(isSourceUsable(source!)).toBe(false);
  expect(isPluginOutOfChat(ws, 'tickets')).toBe(true);
});

it('the platform knows the same names', () => {
  expect(ORG_PLUGIN_NAME.source).toBe(PLUGIN_NAME_PATTERN.source);
});
describe('what is remembered of the files of a plugin', () => {
  /** When nothing was written there for a while. */
  const later = () => Date.now() + 60_000;
  it('is read once, and again after any change, also one that puts the old size and time back', () => {
    const at = pluginAt(tempDir(), 'tickets');
    utimesSync(join(at, 'agents', 'helper.md'), 1_700_000_000, 1_700_000_000);
    const first = readPluginContent(at, later());
    expect(first.files.size).toBe(6);
    expect(readPluginContent(at, later())).toBe(first);
    const path = join(at, 'agents', 'helper.md');
    writeFileSync(path, 'x'.repeat(statSync(path).size));
    utimesSync(path, 1_700_000_000, 1_700_000_000);
    expect(readPluginContent(at, later()).hash).not.toBe(first.hash);
  });
  it('leaves out what no plugin is made of', () => {
    const at = pluginAt(tempDir(), 'tickets');
    const { hash } = readPluginContent(at);
    write(join(at, '.git', 'HEAD'), 'ref');
    write(join(at, 'node_modules', 'x', 'index.js'), '1');
    expect(readPluginContent(at).hash).toBe(hash);
  });
});
