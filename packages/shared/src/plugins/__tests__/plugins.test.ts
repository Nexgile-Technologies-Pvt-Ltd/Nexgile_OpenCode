/**
 * Plugin package format (#62): manifest, install, sources, skills, keywords,
 * customization, slash invocations.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  buildPluginActivationContext,
  expandCommandArguments,
  installPluginFromFolder,
  invalidatePluginsCache,
  listSlashInvocations,
  loadInstalledPlugin,
  loadInstalledPlugins,
  matchPluginKeywords,
  messageHasKeyword,
  planPluginTurn,
  readPluginManifest,
  registerPlugin,
  resolveSlashInvocation,
  setPluginEnabled,
  uninstallPlugin,
  updatePluginCustomization,
  validatePluginDir,
} from '../index.ts';
import { invalidateSkillsCache, loadAllSkills, loadSkillBySlug } from '../../skills/storage.ts';
import { loadSourceConfig, sourceExists, saveSourceConfig } from '../../sources/storage.ts';

let tempDir: string;
let workspaceRoot: string;

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content);
}

/** A Claude Code style plugin: .claude-plugin/plugin.json, skills, commands, agents, .mcp.json, an API source */
function makeClaudeCodePlugin(root: string, name = 'github-tools'): string {
  const dir = join(root, `${name}-src`);
  write(join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({
    name,
    version: '1.2.0',
    description: 'GitHub helpers',
    author: { name: 'Nexgile' },
    keywords: ['github', 'pull request'],
  }));
  write(join(dir, 'skills', 'review-pr', 'SKILL.md'), '---\nname: Review PR\ndescription: Review a pull request\n---\nRead the diff and review it.\n');
  write(join(dir, 'commands', 'review.md'), '---\ndescription: Review a PR by number\nargument-hint: "[number]"\nallowed-tools: Bash, Read\n---\nReview pull request #$1 and summarize: $ARGUMENTS\n');
  write(join(dir, 'commands', 'status.md'), '---\ndescription: Repo status\n---\nShow the repository status.\n');
  write(join(dir, 'agents', 'triager.md'), '---\nname: triager\ndescription: Triages new issues\ntools: Read, Grep\nmodel: fast\n---\nYou triage GitHub issues.\n');
  write(join(dir, '.mcp.json'), JSON.stringify({
    mcpServers: {
      'gh-local': { command: '${CLAUDE_PLUGIN_ROOT}/bin/server', args: ['--root', '${CLAUDE_PLUGIN_ROOT}'] },
      'gh-remote': { type: 'http', url: 'https://example.com/mcp' },
    },
  }));
  write(join(dir, 'sources', 'gh-api', 'config.json'), JSON.stringify({
    id: 'x', name: 'GitHub API', slug: 'gh-api', enabled: true, provider: 'github', type: 'api',
    api: { baseUrl: 'https://api.github.com', authType: 'bearer' },
  }));
  write(join(dir, 'sources', 'gh-api', 'guide.md'), '# GitHub API\n');
  mkdirSync(join(dir, '.git'), { recursive: true });
  writeFileSync(join(dir, '.git', 'HEAD'), 'ref: refs/heads/main');
  return dir;
}

/** A Kiro Powers style plugin: root plugin.json + mcp.json + POWER.md */
function makeKiroPlugin(root: string): string {
  const dir = join(root, 'kiro-src');
  write(join(dir, 'plugin.json'), JSON.stringify({ name: 'stripe-power', displayName: 'Stripe', keywords: ['stripe', 'payments'] }));
  write(join(dir, 'mcp.json'), JSON.stringify({ mcpServers: { stripe: { url: 'https://mcp.stripe.com', authType: 'oauth' } } }));
  write(join(dir, 'POWER.md'), '---\ndescription: Stripe payments\n---\nAlways use test mode keys.\n');
  return dir;
}

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'plugins-test-'));
  workspaceRoot = join(tempDir, 'workspace');
  mkdirSync(workspaceRoot, { recursive: true });
  invalidatePluginsCache();
  invalidateSkillsCache();
});

afterEach(() => {
  invalidatePluginsCache();
  invalidateSkillsCache();
  rmSync(tempDir, { recursive: true, force: true });
});

describe('manifest', () => {
  it('reads a Claude Code manifest', () => {
    const dir = makeClaudeCodePlugin(tempDir);
    const { manifest, manifestFile, declaredName } = readPluginManifest(dir);
    expect(manifestFile).toBe('.claude-plugin/plugin.json');
    expect(declaredName).toBe('github-tools');
    expect(manifest.version).toBe('1.2.0');
    expect(manifest.author).toEqual({ name: 'Nexgile', email: undefined, url: undefined });
    expect(manifest.keywords).toEqual(['github', 'pull request']);
  });

  it('reads a Kiro power: root plugin.json, POWER.md frontmatter and body', () => {
    const dir = makeKiroPlugin(tempDir);
    const { manifest, manifestFile, instructions } = readPluginManifest(dir);
    expect(manifestFile).toBe('plugin.json');
    expect(manifest.displayName).toBe('Stripe');
    expect(manifest.description).toBe('Stripe payments');
    expect(instructions).toBe('Always use test mode keys.');
  });

  it('rejects paths that leave the plugin folder and agents without a description', () => {
    const dir = join(tempDir, 'bad');
    write(join(dir, 'plugin.json'), JSON.stringify({ name: 'bad', commands: ['../../etc'] }));
    write(join(dir, 'agents', 'helper.md'), '---\nname: helper\n---\nHelp.\n');
    const result = validatePluginDir(dir);
    expect(result.valid).toBe(false);
    expect(result.issues.map(i => i.message).join('\n')).toContain('must stay inside the plugin folder');
    expect(result.issues.map(i => i.message).join('\n')).toContain('needs a "description"');
  });

  it('rejects an invalid plugin name', () => {
    const dir = join(tempDir, 'Bad Name');
    write(join(dir, 'plugin.json'), JSON.stringify({ name: 'Bad Name' }));
    write(join(dir, 'skills', 'a', 'SKILL.md'), '---\nname: A\ndescription: a\n---\nA\n');
    expect(validatePluginDir(dir).valid).toBe(false);
  });

  it('takes a plugin that holds only hooks, and says which hooks file it could not read', async () => {
    const dir = join(tempDir, 'only-hooks');
    write(join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'only-hooks', version: '0.1.0', description: 'Says hello' }));
    const hooksFile = join(dir, 'hooks', 'hooks.json');
    write(hooksFile, JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'echo hello' }] }] } }));
    expect(validatePluginDir(dir)).toEqual({ valid: true, name: 'only-hooks', issues: [] });
    // The person sees the hook before it is installed, as with any plugin that brings one
    const held = await installPluginFromFolder(workspaceRoot, dir);
    expect([held.needsReview, held.scan?.findings.map(finding => finding.excerpt)]).toEqual([true, ['SessionStart: echo hello']]);
    const installed = await installPluginFromFolder(workspaceRoot, dir, { acceptScan: held.scan?.contentHash });
    expect([installed.success, installed.plugin?.hookCount]).toEqual([true, 1]);

    write(hooksFile, '{ "hooks": ');
    const broken = validatePluginDir(dir);
    expect(broken.valid).toBe(false);
    expect(broken.issues.map(issue => [issue.severity, issue.file])).toEqual([['warning', 'hooks/hooks.json'], ['error', '.claude-plugin/plugin.json']]);
  });
});

describe('install', () => {
  it('installs a plugin with skills, commands, agents and MCP + API sources', async () => {
    const src = makeClaudeCodePlugin(tempDir);
    const result = await installPluginFromFolder(workspaceRoot, src);
    expect(result.error).toBeUndefined();
    expect(result.success).toBe(true);

    const pluginDir = join(workspaceRoot, 'plugins', 'github-tools');
    expect(existsSync(join(pluginDir, '.claude-plugin', 'plugin.json'))).toBe(true);
    expect(existsSync(join(pluginDir, '.git'))).toBe(false);

    const plugin = result.plugin!;
    expect(plugin.skills.map(s => s.invocationName)).toEqual(['/review-pr']);
    expect(plugin.commands.map(c => c.invocationName)).toEqual(['/github-tools:review', '/github-tools:status']);
    expect(plugin.commands[0]!.allowedTools).toEqual(['Bash', 'Read']);
    expect(plugin.agents.map(a => a.invocationName)).toEqual(['github-tools:triager']);
    expect(plugin.sources.map(s => [s.key, s.type, s.installed])).toEqual([
      ['mcp:gh-local', 'mcp', true],
      ['mcp:gh-remote', 'mcp', true],
      ['sources:gh-api', 'api', true],
    ]);

    // Sources became workspace sources owned by the plugin, with the plugin root expanded
    const local = loadSourceConfig(workspaceRoot, 'gh-local')!;
    expect(local.plugin).toBe('github-tools');
    expect(local.mcp?.transport).toBe('stdio');
    // `${CLAUDE_PLUGIN_ROOT}` is replaced as text (as Claude Code does): the rest stays as the plugin wrote it
    expect(local.mcp?.command).toBe(`${pluginDir}/bin/server`);
    expect(local.mcp?.args).toEqual(['--root', pluginDir]);
    // The file does not say how one signs in, so nobody claims that it needs none: the server tells
    expect(loadSourceConfig(workspaceRoot, 'gh-remote')?.mcp).toEqual({ transport: 'http', url: 'https://example.com/mcp' });
    const api = loadSourceConfig(workspaceRoot, 'gh-api')!;
    expect(api.type).toBe('api');
    expect(api.plugin).toBe('github-tools');
    expect(existsSync(join(workspaceRoot, 'sources', 'gh-api', 'guide.md'))).toBe(true);

    // The install record
    const state = JSON.parse(readFileSync(join(workspaceRoot, 'plugins', '.installed.json'), 'utf-8'));
    expect(state.plugins['github-tools']).toMatchObject({ enabled: true, version: '1.2.0', source: { type: 'local', path: src } });
    expect(typeof state.plugins['github-tools'].contentHash).toBe('string');
  });

  it('refuses a second install of the same name unless overwriting, and keeps customization on overwrite', async () => {
    const src = makeClaudeCodePlugin(tempDir);
    await installPluginFromFolder(workspaceRoot, src);
    const again = await installPluginFromFolder(workspaceRoot, src);
    expect(again.success).toBe(false);

    updatePluginCustomization(workspaceRoot, 'github-tools', { keywords: ['octocat'] });
    const updated = await installPluginFromFolder(workspaceRoot, src, { overwrite: true });
    expect(updated.success).toBe(true);
    expect(updated.plugin?.activation.keywords).toEqual(['octocat']);
  });

  it('does not take a source slug a user source already uses', async () => {
    saveSourceConfig(workspaceRoot, {
      id: 'mine', name: 'Mine', slug: 'gh-remote', enabled: true, provider: 'me', type: 'mcp',
      mcp: { transport: 'http', url: 'https://mine.example.com', authType: 'none' },
    });
    const result = await installPluginFromFolder(workspaceRoot, makeClaudeCodePlugin(tempDir));
    const remote = result.plugin!.sources.find(s => s.key === 'mcp:gh-remote')!;
    expect(remote.workspaceSlug).toBe('github-tools-gh-remote');
    expect(loadSourceConfig(workspaceRoot, 'gh-remote')?.plugin).toBeUndefined();
  });

  it('blocks the install when the scan says so and leaves nothing behind', async () => {
    const result = await installPluginFromFolder(workspaceRoot, makeClaudeCodePlugin(tempDir), {
      scan: () => ({ allowed: false, findings: [{ severity: 'error', file: '.mcp.json', message: 'suspicious command' }] }),
    });
    expect(result.success).toBe(false);
    expect(result.issues[0]?.message).toBe('suspicious command');
    expect(existsSync(join(workspaceRoot, 'plugins', 'github-tools'))).toBe(false);
    expect(sourceExists(workspaceRoot, 'gh-local')).toBe(false);
  });

  it('installs a Kiro power', async () => {
    const result = await installPluginFromFolder(workspaceRoot, makeKiroPlugin(tempDir));
    expect(result.success).toBe(true);
    expect(result.plugin?.instructions).toBe('Always use test mode keys.');
    expect(loadSourceConfig(workspaceRoot, 'stripe')?.mcp?.authType).toBe('oauth');
  });

  it('uninstall removes the folder, the record and the sources the plugin created', async () => {
    await installPluginFromFolder(workspaceRoot, makeClaudeCodePlugin(tempDir));
    const { removed, removedSources } = uninstallPlugin(workspaceRoot, 'github-tools');
    expect(removed).toBe(true);
    expect(removedSources.sort()).toEqual(['gh-api', 'gh-local', 'gh-remote']);
    expect(existsSync(join(workspaceRoot, 'plugins', 'github-tools'))).toBe(false);
    expect(loadInstalledPlugins(workspaceRoot)).toEqual([]);
  });

  it('registers a plugin the agent wrote in place', () => {
    const dir = join(workspaceRoot, 'plugins', 'notes');
    write(join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'notes', keywords: ['notes'] }));
    write(join(dir, 'commands', 'jot.md'), 'Write down: $ARGUMENTS\n');
    write(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { notes: { command: 'notes-mcp' } } }));
    const result = registerPlugin(workspaceRoot, 'notes');
    expect(result.success).toBe(true);
    expect(result.plugin?.install?.source).toEqual({ type: 'created' });
    expect(loadSourceConfig(workspaceRoot, 'notes')?.plugin).toBe('notes');
  });
});

describe('skills from plugins', () => {
  it('lists plugin skills (lowest priority) that also require the plugin sources', async () => {
    await installPluginFromFolder(workspaceRoot, makeClaudeCodePlugin(tempDir));
    const skill = loadAllSkills(workspaceRoot).find(s => s.slug === 'review-pr')!;
    expect(skill.source).toBe('plugin');
    expect(skill.pluginName).toBe('github-tools');
    expect(skill.metadata.requiredSources?.sort()).toEqual(['gh-api', 'gh-local', 'gh-remote']);
    expect(loadSkillBySlug(workspaceRoot, 'review-pr')?.pluginName).toBe('github-tools');

    // A workspace skill with the same slug wins
    write(join(workspaceRoot, 'skills', 'review-pr', 'SKILL.md'), '---\nname: Mine\ndescription: mine\n---\nMine\n');
    invalidateSkillsCache();
    expect(loadAllSkills(workspaceRoot).find(s => s.slug === 'review-pr')?.source).toBe('workspace');
  });

  it('drops skills of disabled plugins and skills turned off by customization', async () => {
    await installPluginFromFolder(workspaceRoot, makeClaudeCodePlugin(tempDir));
    updatePluginCustomization(workspaceRoot, 'github-tools', { disabledSkills: ['review-pr'] });
    expect(loadAllSkills(workspaceRoot).some(s => s.slug === 'review-pr')).toBe(false);
    updatePluginCustomization(workspaceRoot, 'github-tools', { disabledSkills: null });
    expect(loadAllSkills(workspaceRoot).some(s => s.slug === 'review-pr')).toBe(true);

    setPluginEnabled(workspaceRoot, 'github-tools', false);
    expect(loadAllSkills(workspaceRoot).some(s => s.slug === 'review-pr')).toBe(false);
    expect(loadSourceConfig(workspaceRoot, 'gh-local')?.enabled).toBe(false);
    setPluginEnabled(workspaceRoot, 'github-tools', true);
    expect(loadSourceConfig(workspaceRoot, 'gh-local')?.enabled).toBe(true);
  });
});

describe('keyword activation', () => {
  it('matches whole words and phrases, case-insensitively', () => {
    expect(messageHasKeyword('Open a Pull Request please', 'pull request')).toBe(true);
    expect(messageHasKeyword('check GitHub.', 'github')).toBe(true);
    expect(messageHasKeyword('githubber', 'github')).toBe(false);
  });

  it('activates by keyword, by customized keyword, always, never when manual or disabled', async () => {
    await installPluginFromFolder(workspaceRoot, makeClaudeCodePlugin(tempDir));
    let plugins = loadInstalledPlugins(workspaceRoot);
    expect(matchPluginKeywords('review my github repo', plugins)).toEqual([{ pluginName: 'github-tools', keyword: 'github' }]);
    expect(matchPluginKeywords('hello', plugins)).toEqual([]);

    plugins = [loadInstalledPlugin(workspaceRoot, updatePluginCustomization(workspaceRoot, 'github-tools', { keywords: ['octocat'] })!.name)!];
    expect(matchPluginKeywords('github', plugins)).toEqual([]);
    expect(matchPluginKeywords('ask octocat', plugins)).toEqual([{ pluginName: 'github-tools', keyword: 'octocat' }]);

    plugins = [updatePluginCustomization(workspaceRoot, 'github-tools', { activation: 'always' })!];
    expect(matchPluginKeywords('hello', plugins)).toEqual([{ pluginName: 'github-tools', keyword: '' }]);
    plugins = [updatePluginCustomization(workspaceRoot, 'github-tools', { activation: 'manual' })!];
    expect(matchPluginKeywords('octocat', plugins)).toEqual([]);
  });

  it('builds a context block naming skills, commands, agents and sources', async () => {
    const { plugin } = await installPluginFromFolder(workspaceRoot, makeClaudeCodePlugin(tempDir));
    const text = buildPluginActivationContext(plugin!, 'github', ['gh-local']);
    expect(text).toContain('<plugin_activation plugin="github-tools">');
    expect(text).toContain('mentions "github"');
    expect(text).toContain('/review-pr');
    expect(text).toContain('/github-tools:review [number]');
    expect(text).toContain('github-tools:triager: Triages new issues');
    expect(text).toContain('gh-local');
  });
});

describe('slash invocations', () => {
  it('expands $ARGUMENTS and positional arguments, or appends arguments', () => {
    expect(expandCommandArguments('Fix #$1 ($ARGUMENTS)', '42 "with care"')).toBe('Fix #42 (42 "with care")');
    expect(expandCommandArguments('Do it', 'now')).toBe('Do it\n\nARGUMENTS: now');
    expect(expandCommandArguments('Do it', '')).toBe('Do it');
  });

  it('lists and resolves plugin commands and skills', async () => {
    await installPluginFromFolder(workspaceRoot, makeClaudeCodePlugin(tempDir));
    const plugins = loadInstalledPlugins(workspaceRoot);
    const skills = loadAllSkills(workspaceRoot);
    const items = listSlashInvocations(plugins, skills);
    expect(items.filter(i => i.kind === 'command').map(i => i.name)).toEqual(['github-tools:review', 'github-tools:status']);
    expect(items.find(i => i.kind === 'skill' && i.name === 'review-pr')?.pluginName).toBe('github-tools');

    const command = resolveSlashInvocation('/github-tools:review 42 quickly', plugins, skills);
    expect(command).toMatchObject({ kind: 'command', pluginName: 'github-tools', commandName: 'review', arguments: '42 quickly' });
    expect(command?.kind === 'command' && command.prompt).toBe('Review pull request #42 and summarize: 42 quickly');
    expect(command?.kind === 'command' && command.sourceSlugs.sort()).toEqual(['gh-api', 'gh-local', 'gh-remote']);

    expect(resolveSlashInvocation('/review-pr now', plugins, skills)).toMatchObject({ kind: 'skill', skillSlug: 'review-pr', prompt: '[skill:review-pr] now' });
    expect(resolveSlashInvocation('/github-tools:review-pr', plugins, skills)).toMatchObject({ kind: 'skill', skillSlug: 'review-pr' });
    expect(resolveSlashInvocation('/github-tools:nope', plugins, skills)).toBeNull();
    expect(resolveSlashInvocation('/compact', plugins, skills)).toBeNull();

    updatePluginCustomization(workspaceRoot, 'github-tools', { disabledCommands: ['review'] });
    expect(resolveSlashInvocation('/github-tools:review 1', loadInstalledPlugins(workspaceRoot), skills)).toBeNull();
  });

  it('plans a turn: command prompt, keyword activation and sources', async () => {
    await installPluginFromFolder(workspaceRoot, makeClaudeCodePlugin(tempDir));
    const commandPlan = planPluginTurn(workspaceRoot, '/github-tools:status');
    expect(commandPlan.agentMessage).toContain('Show the repository status.');
    expect(commandPlan.activated).toEqual([{ pluginName: 'github-tools', keyword: '' }]);
    expect(commandPlan.sourceSlugs.sort()).toEqual(['gh-api', 'gh-local', 'gh-remote']);

    const keywordPlan = planPluginTurn(workspaceRoot, 'any news on github?');
    expect(keywordPlan.agentMessage).toBeUndefined();
    expect(keywordPlan.activated).toEqual([{ pluginName: 'github-tools', keyword: 'github' }]);
    expect(keywordPlan.buildContext(['gh-local'])[0]).toContain('Sources enabled for this session by the plugin: gh-local');

    const quiet = planPluginTurn(workspaceRoot, 'hello there');
    expect(quiet.activated).toEqual([]);
    expect(quiet.buildContext([])).toEqual([]);
  });

  it('does not run `/skill` for a skill switched off for the session\'s project (PRJ-08)', async () => {
    await installPluginFromFolder(workspaceRoot, makeClaudeCodePlugin(tempDir));
    expect(planPluginTurn(workspaceRoot, '/review-pr now').skillSlugs).toEqual(['review-pr']);
    const off = planPluginTurn(workspaceRoot, '/review-pr now', undefined, { isSkillAllowed: slug => slug !== 'review-pr' });
    expect(off.skillSlugs).toEqual([]);
    expect(off.invocation).toBeUndefined();
    expect(off.agentMessage).toBeUndefined();
  });
});
