/**
 * Two-way sync with Claude Code (#65, CW-32): discovery of Claude Code content,
 * the mapping to workspace skills/plugins/sources, conflict and deletion rules,
 * and the watcher-driven service. HOME points at a temp folder.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  ClaudeCodeSyncService,
  buildClaudeCodeSyncStatus,
  discoverClaudeMcpServers,
  discoverClaudePlugins,
  discoverClaudeSkills,
  expandWatchRoots,
  getClaudeConfigDir,
  normalizeSkillMarkdown,
  planEntry,
  readClaudeInstalledPlugins,
  readSyncState,
  resolveClaudeCodeSyncConflict,
  runClaudeCodeSync,
  updateSyncSettings,
  type ClaudeCodeSyncRecord,
  type SyncEntry,
} from '../index.ts';
import { loadInstalledPlugin } from '../../plugins/index.ts';
import { loadSourceConfig } from '../../sources/storage.ts';

let tempDir: string;
let home: string;
let claudeDir: string;
let workspaceRoot: string;
const savedEnv: Record<string, string | undefined> = {};

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content);
}

function skillMd(name: string, description: string, body = 'Do the thing.'): string {
  return `---\nname: ${name}\ndescription: ${description}\n---\n${body}\n`;
}

/** Make a file look older so "last modified wins" is deterministic */
function age(path: string, secondsAgo: number): void {
  const t = new Date(Date.now() - secondsAgo * 1000);
  utimesSync(path, t, t);
}

function seedMarketplacePlugin(name = 'release-helper'): string {
  const installPath = join(claudeDir, 'plugins', 'cache', 'team-market', name, '1.0.0');
  write(join(installPath, '.claude-plugin', 'plugin.json'), JSON.stringify({ name, version: '1.0.0', description: 'Release notes' }));
  // Claude Code allows a skill without frontmatter name: the import fills it in
  write(join(installPath, 'skills', 'draft-notes', 'SKILL.md'), '---\ndescription: Draft release notes\n---\nGroup merged changes.\n');
  write(join(installPath, 'commands', 'notes.md'), '---\ndescription: Notes\n---\nDraft notes for $1.\n');
  write(join(claudeDir, 'plugins', 'installed_plugins.json'), JSON.stringify({
    version: 2,
    plugins: { [`${name}@team-market`]: [{ scope: 'user', installPath, version: '1.0.0', installedAt: '2026-01-01T00:00:00Z' }] },
  }));
  return installPath;
}

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'claude-code-sync-test-'));
  home = join(tempDir, 'home');
  claudeDir = join(home, '.claude');
  workspaceRoot = join(tempDir, 'workspace');
  mkdirSync(home, { recursive: true });
  mkdirSync(workspaceRoot, { recursive: true });
  for (const key of ['HOME', 'USERPROFILE', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_PLUGIN_CACHE_DIR']) savedEnv[key] = process.env[key];
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  delete process.env.CLAUDE_CONFIG_DIR;
  delete process.env.CLAUDE_CODE_PLUGIN_CACHE_DIR;
  // Never touch the real ~/.claude
  if (getClaudeConfigDir() !== claudeDir) throw new Error(`Claude Code folder is not the test one: ${getClaudeConfigDir()}`);
});

afterEach(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(tempDir, { recursive: true, force: true });
});

// ============================================================
// Discovery
// ============================================================

describe('discovery', () => {
  it('finds nothing and does not throw when Claude Code is not installed', () => {
    expect(discoverClaudeSkills(join(claudeDir, 'skills'))).toEqual([]);
    expect(discoverClaudePlugins()).toEqual([]);
    expect(discoverClaudeMcpServers()).toEqual([]);
    expect(readClaudeInstalledPlugins()).toEqual([]);
  });

  it('lists user skills and leaves plugin folders out', () => {
    write(join(claudeDir, 'skills', 'commit', 'SKILL.md'), skillMd('Commit', 'Write commit messages'));
    write(join(claudeDir, 'skills', 'bare', 'SKILL.md'), 'No frontmatter here.\n');
    write(join(claudeDir, 'skills', 'my-plugin', '.claude-plugin', 'plugin.json'), '{"name":"my-plugin"}');
    write(join(claudeDir, 'skills', 'my-plugin', 'SKILL.md'), skillMd('x', 'y'));
    mkdirSync(join(claudeDir, 'skills', 'empty'), { recursive: true });
    const skills = discoverClaudeSkills(join(claudeDir, 'skills'));
    expect(skills.map(s => [s.slug, s.name, s.description])).toEqual([
      ['bare', 'bare', undefined],
      ['commit', 'Commit', 'Write commit messages'],
    ]);
  });

  it('reads installed_plugins.json v1 and v2, settings, skills-dir and synced plugins', () => {
    const v2Path = seedMarketplacePlugin('alpha');
    const v1Path = join(claudeDir, 'plugins', 'cache', 'old', 'beta', 'abc');
    write(join(v1Path, '.claude-plugin', 'plugin.json'), '{"name":"beta"}');
    const raw = JSON.parse(readFileSync(join(claudeDir, 'plugins', 'installed_plugins.json'), 'utf-8'));
    // Mix a version-1 style record (one object per id) and a missing folder
    raw.plugins['beta@old'] = { installPath: v1Path, version: 'abc' };
    raw.plugins['gone@old'] = [{ scope: 'user', installPath: join(tempDir, 'missing') }];
    raw.plugins['proj@old'] = [{ scope: 'project', installPath: v1Path, projectPath: '/x' }];
    write(join(claudeDir, 'plugins', 'installed_plugins.json'), JSON.stringify(raw));
    write(join(claudeDir, 'settings.json'), JSON.stringify({ enabledPlugins: { 'beta@old': false } }));
    write(join(claudeDir, 'skills', 'gamma', '.claude-plugin', 'plugin.json'), '{"name":"gamma"}');
    write(join(claudeDir, 'plugins', 'synced', 'bucket', 'delta', '.claude-plugin', 'plugin.json'), '{"name":"delta"}');

    expect(readClaudeInstalledPlugins().map(e => e.id).sort()).toEqual(['alpha@team-market', 'beta@old', 'gone@old', 'proj@old']);
    const plugins = discoverClaudePlugins();
    expect(plugins.map(p => [p.id, p.origin, p.enabled])).toEqual([
      ['alpha@team-market', 'marketplace', true],
      ['beta@old', 'marketplace', false],
      ['delta@synced', 'synced', true],
      ['gamma@skills-dir', 'skills-dir', true],
    ]);
    expect(plugins[0]!.path).toBe(v2Path);
  });

  it('honours CLAUDE_CONFIG_DIR', () => {
    const custom = join(tempDir, 'custom-claude');
    process.env.CLAUDE_CONFIG_DIR = custom;
    write(join(custom, 'skills', 'one', 'SKILL.md'), skillMd('One', 'First'));
    write(join(custom, '.claude.json'), JSON.stringify({ mcpServers: { fs: { command: 'npx', args: ['fs-server'] } } }));
    expect(buildClaudeCodeSyncStatus(workspaceRoot).claudeDir).toBe(custom);
    expect(discoverClaudeMcpServers().map(s => s.name)).toEqual(['fs']);
  });

  it('reads user MCP servers from ~/.claude.json and skips unusable entries', () => {
    write(join(home, '.claude.json'), JSON.stringify({
      mcpServers: {
        github: { type: 'http', url: 'https://api.example.com/mcp', headers: { Authorization: 'Bearer x' } },
        local: { command: 'node', args: ['server.js'], env: { A: '1' } },
        broken: { type: 'stdio' },
      },
      projects: {},
    }));
    expect(discoverClaudeMcpServers()).toEqual([
      { name: 'github', entry: { type: 'http', url: 'https://api.example.com/mcp', headers: { Authorization: 'Bearer x' } } },
      { name: 'local', entry: { command: 'node', args: ['server.js'], env: { A: '1' } } },
    ]);
  });
});

describe('normalizeSkillMarkdown', () => {
  it('keeps a complete file', () => {
    expect(normalizeSkillMarkdown(skillMd('A', 'B'), 'a')).toBeNull();
  });

  it('fills the name from the folder and the description from the first paragraph', () => {
    const out = normalizeSkillMarkdown('---\nallowed-tools: Bash\n---\n# Review code\n\nLook for bugs.\n', 'review')!;
    expect(out).toContain('name: review');
    expect(out).toContain('description: Review code');
    expect(out).toContain('allowed-tools: Bash');
    expect(out).toContain('Look for bugs.');
  });
});

// ============================================================
// Planner
// ============================================================

describe('planEntry', () => {
  const side = (hash: string, mtimeMs = 1) => ({ path: `/p/${hash}`, hash, mtimeMs });
  const entry = (patch: Partial<SyncEntry>): SyncEntry => ({
    key: 'skill:a', kind: 'skill', name: 'a', claudeTarget: '/c/a', nexgileTarget: '/n/a', canImport: true, canExport: true, ...patch,
  });
  const record = (patch: Partial<ClaudeCodeSyncRecord>): ClaudeCodeSyncRecord => ({
    key: 'skill:a', kind: 'skill', name: 'a', origin: 'claude', claudePath: '/c/a', nexgilePath: '/n/a', claudeHash: 'c1', nexgileHash: 'n1', syncedAt: 0, ...patch,
  });

  it('copies new items in the allowed direction only', () => {
    expect(planEntry(entry({ claude: side('c1') }), undefined)).toEqual({ type: 'import', key: 'skill:a' });
    expect(planEntry(entry({ nexgile: side('n1') }), undefined)).toEqual({ type: 'export', key: 'skill:a' });
    expect(planEntry(entry({ nexgile: side('n1'), canExport: false }), undefined)).toBeNull();
    expect(planEntry(entry({ claude: side('c1'), canImport: false }), undefined)).toBeNull();
  });

  it('adopts identical copies and flags different never-synced copies as a conflict', () => {
    expect(planEntry(entry({ claude: side('x'), nexgile: side('x') }), undefined)).toEqual({ type: 'adopt', key: 'skill:a', origin: 'claude' });
    expect(planEntry(entry({ claude: side('x'), nexgile: side('y') }), undefined)).toEqual({ type: 'conflict', key: 'skill:a' });
  });

  it('copies one-sided changes', () => {
    expect(planEntry(entry({ claude: side('c2'), nexgile: side('n1') }), record({}))).toEqual({ type: 'import', key: 'skill:a' });
    expect(planEntry(entry({ claude: side('c1'), nexgile: side('n2') }), record({}))).toEqual({ type: 'export', key: 'skill:a' });
    expect(planEntry(entry({ claude: side('c1'), nexgile: side('n1') }), record({}))).toBeNull();
  });

  it('lets the newer side win when both changed, or the only allowed direction', () => {
    expect(planEntry(entry({ claude: side('c2', 5), nexgile: side('n2', 9) }), record({}))).toEqual({ type: 'export', key: 'skill:a', conflict: true });
    expect(planEntry(entry({ claude: side('c2', 9), nexgile: side('n2', 5) }), record({}))).toEqual({ type: 'import', key: 'skill:a', conflict: true });
    expect(planEntry(entry({ claude: side('c2', 5), nexgile: side('n2', 9), canExport: false }), record({}))).toEqual({ type: 'import', key: 'skill:a', conflict: true });
  });

  it('propagates removals only of copies the sync created and nobody changed', () => {
    // Imported from Claude Code, then removed there: the workspace copy goes too
    expect(planEntry(entry({ nexgile: side('n1') }), record({ origin: 'claude' }))).toEqual({ type: 'delete', key: 'skill:a', side: 'nexgile' });
    // ... unless it was edited in the workspace since
    expect(planEntry(entry({ nexgile: side('n2') }), record({ origin: 'claude' }))).toEqual({ type: 'forget', key: 'skill:a' });
    // Imported, then removed in the workspace: Claude Code's original is never deleted
    expect(planEntry(entry({ claude: side('c1') }), record({ origin: 'claude' }))).toEqual({ type: 'mark-removed', key: 'skill:a', side: 'nexgile' });
    // Exported, then removed in the workspace: our Claude Code copy goes
    expect(planEntry(entry({ claude: side('c1') }), record({ origin: 'nexgile' }))).toEqual({ type: 'delete', key: 'skill:a', side: 'claude' });
    // Exported, then removed in Claude Code: the workspace original stays and is not exported again
    expect(planEntry(entry({ nexgile: side('n1') }), record({ origin: 'nexgile' }))).toEqual({ type: 'mark-removed', key: 'skill:a', side: 'claude' });
    // Gone on both sides
    expect(planEntry(entry({}), record({}))).toEqual({ type: 'forget', key: 'skill:a' });
  });

  it('does not copy a removed item back until its original changes', () => {
    expect(planEntry(entry({ nexgile: side('n1') }), record({ origin: 'nexgile', removedOn: 'claude' }))).toBeNull();
    expect(planEntry(entry({ nexgile: side('n2') }), record({ origin: 'nexgile', removedOn: 'claude' }))).toEqual({ type: 'export', key: 'skill:a' });
    expect(planEntry(entry({ claude: side('c1') }), record({ removedOn: 'nexgile' }))).toBeNull();
    expect(planEntry(entry({ claude: side('c2') }), record({ removedOn: 'nexgile' }))).toEqual({ type: 'import', key: 'skill:a' });
  });
});

// ============================================================
// Engine
// ============================================================

describe('runClaudeCodeSync', () => {
  const nexSkill = (slug: string) => join(workspaceRoot, 'skills', slug, 'SKILL.md');
  const claudeSkill = (slug: string) => join(claudeDir, 'skills', slug, 'SKILL.md');

  it('imports skills and plugins, maps them, and writes workspace edits back', async () => {
    updateSyncSettings(workspaceRoot, { enabled: true, direction: 'both' });
    write(claudeSkill('commit'), skillMd('Commit', 'Write commit messages'));
    const installPath = seedMarketplacePlugin();

    const first = await runClaudeCodeSync({ workspaceRoot });
    expect(first.errors).toEqual([]);
    expect(first.counts.imported).toBe(2);
    expect(readFileSync(nexSkill('commit'), 'utf-8')).toContain('Write commit messages');
    const plugin = loadInstalledPlugin(workspaceRoot, 'release-helper');
    expect(plugin?.install?.source).toEqual({ type: 'claude-code', id: 'release-helper@team-market', path: installPath });
    expect(plugin?.skills.map(s => s.slug)).toEqual(['draft-notes']);
    expect(plugin?.commands.map(c => c.invocationName)).toEqual(['/release-helper:notes']);

    // Second pass with no change does nothing
    const idle = await runClaudeCodeSync({ workspaceRoot });
    expect(idle.counts).toEqual({ imported: 0, exported: 0, removed: 0 });

    // Edit in the workspace -> written back to Claude Code
    write(nexSkill('commit'), skillMd('Commit', 'Write conventional commit messages'));
    const back = await runClaudeCodeSync({ workspaceRoot });
    expect(back.counts.exported).toBe(1);
    expect(readFileSync(claudeSkill('commit'), 'utf-8')).toContain('conventional');

    // Edit a plugin command in the workspace -> written back to where Claude Code loads it
    write(join(workspaceRoot, 'plugins', 'release-helper', 'commands', 'notes.md'), '---\ndescription: Notes\n---\nDraft short notes for $1.\n');
    await runClaudeCodeSync({ workspaceRoot });
    expect(readFileSync(join(installPath, 'commands', 'notes.md'), 'utf-8')).toContain('short notes');

    const status = buildClaudeCodeSyncStatus(workspaceRoot);
    expect(status.counts.skill).toBe(1);
    expect(status.counts.plugin).toBe(1);
    expect(status.lastSyncAt).toBeGreaterThan(0);
  });

  it('writes an edit back into the same folders, never deleting and making them again', async () => {
    // On Windows a folder the service watches cannot be deleted and made again (EPERM) while the
    // watcher holds it: a pass changes skill and plugin folders in place.
    updateSyncSettings(workspaceRoot, { enabled: true, direction: 'both' });
    write(claudeSkill('commit'), skillMd('Commit', 'Write commit messages'));
    write(join(claudeDir, 'skills', 'commit', 'scripts', 'old.sh'), 'echo old\n');
    const installPath = seedMarketplacePlugin();
    expect((await runClaudeCodeSync({ workspaceRoot })).counts.imported).toBe(2);
    const folders = [join(claudeDir, 'skills', 'commit'), join(claudeDir, 'skills', 'commit', 'scripts'), installPath, join(installPath, 'commands')];
    const before = folders.map(dir => statSync(dir).ino);

    write(nexSkill('commit'), skillMd('Commit', 'Write conventional commit messages'));
    rmSync(join(workspaceRoot, 'skills', 'commit', 'scripts', 'old.sh'));
    write(join(workspaceRoot, 'skills', 'commit', 'scripts', 'new.sh'), 'echo new\n');
    write(join(workspaceRoot, 'plugins', 'release-helper', 'commands', 'notes.md'), '---\ndescription: Notes\n---\nDraft short notes for $1.\n');
    const back = await runClaudeCodeSync({ workspaceRoot });
    expect(back.errors).toEqual([]);
    expect(back.counts.exported).toBe(2);
    expect(readFileSync(claudeSkill('commit'), 'utf-8')).toContain('conventional');
    expect(readdirSync(join(claudeDir, 'skills', 'commit', 'scripts'))).toEqual(['new.sh']);
    expect(readFileSync(join(installPath, 'commands', 'notes.md'), 'utf-8')).toContain('short notes');
    // Windows reports no inode number (0): only the contents are compared there
    if (before.every(Boolean)) expect(folders.map(dir => statSync(dir).ino)).toEqual(before);
  });

  it('exports workspace skills and plugins in Claude Code\'s layout', async () => {
    updateSyncSettings(workspaceRoot, { enabled: true });
    write(nexSkill('summarize'), skillMd('Summarize', 'Summarize text'));
    write(join(workspaceRoot, 'plugins', 'kiro-power', 'POWER.md'), '---\nname: kiro-power\ndescription: A power\nkeywords: [deploy]\n---\nDeploy carefully.\n');
    write(join(workspaceRoot, 'plugins', 'kiro-power', 'skills', 'ship', 'SKILL.md'), skillMd('Ship', 'Ship it'));

    const result = await runClaudeCodeSync({ workspaceRoot });
    expect(result.errors).toEqual([]);
    expect(result.counts.exported).toBe(2);
    expect(readFileSync(claudeSkill('summarize'), 'utf-8')).toContain('Summarize text');
    // A skills-directory plugin needs .claude-plugin/plugin.json
    const manifest = JSON.parse(readFileSync(join(claudeDir, 'skills', 'kiro-power', '.claude-plugin', 'plugin.json'), 'utf-8'));
    expect(manifest).toMatchObject({ name: 'kiro-power', description: 'A power', keywords: ['deploy'] });
    expect(discoverClaudePlugins().map(p => p.id)).toEqual(['kiro-power@skills-dir']);
    // ... and is not mistaken for a skill on the next pass
    const again = await runClaudeCodeSync({ workspaceRoot });
    expect(again.counts).toEqual({ imported: 0, exported: 0, removed: 0 });
    expect(existsSync(nexSkill('kiro-power'))).toBe(false);
  });

  it('follows the direction setting', async () => {
    updateSyncSettings(workspaceRoot, { enabled: true, direction: 'import' });
    write(nexSkill('mine'), skillMd('Mine', 'Workspace only'));
    write(claudeSkill('theirs'), skillMd('Theirs', 'Claude only'));
    await runClaudeCodeSync({ workspaceRoot });
    expect(existsSync(nexSkill('theirs'))).toBe(true);
    expect(existsSync(claudeSkill('mine'))).toBe(false);

    updateSyncSettings(workspaceRoot, { direction: 'export' });
    write(claudeSkill('later'), skillMd('Later', 'Claude only'));
    await runClaudeCodeSync({ workspaceRoot });
    expect(existsSync(claudeSkill('mine'))).toBe(true);
    expect(existsSync(nexSkill('later'))).toBe(false);
  });

  it('resolves edits on both sides by last modified, keeping a backup', async () => {
    updateSyncSettings(workspaceRoot, { enabled: true });
    write(claudeSkill('notes'), skillMd('Notes', 'v1'));
    await runClaudeCodeSync({ workspaceRoot });

    write(claudeSkill('notes'), skillMd('Notes', 'claude edit'));
    age(claudeSkill('notes'), 60);
    write(nexSkill('notes'), skillMd('Notes', 'workspace edit'));
    const result = await runClaudeCodeSync({ workspaceRoot });
    expect(result.counts.exported).toBe(1);
    expect(readFileSync(claudeSkill('notes'), 'utf-8')).toContain('workspace edit');
    const resolved = readSyncState(workspaceRoot).resolved[0]!;
    expect(resolved).toMatchObject({ key: 'skill:notes', winner: 'nexgile' });
    expect(readFileSync(join(resolved.backupPath!, 'SKILL.md'), 'utf-8')).toContain('claude edit');
  });

  it('reports different never-synced copies as a conflict until the user picks a side', async () => {
    updateSyncSettings(workspaceRoot, { enabled: true });
    write(claudeSkill('dup'), skillMd('Dup', 'claude copy'));
    write(nexSkill('dup'), skillMd('Dup', 'workspace copy'));
    write(claudeSkill('same'), skillMd('Same', 'same'));
    write(nexSkill('same'), skillMd('Same', 'same'));
    await runClaudeCodeSync({ workspaceRoot });
    const state = readSyncState(workspaceRoot);
    expect(state.conflicts.map(c => c.key)).toEqual(['skill:dup']);
    expect(state.records['skill:same']).toBeDefined();
    // Nothing was overwritten
    expect(readFileSync(claudeSkill('dup'), 'utf-8')).toContain('claude copy');
    expect(readFileSync(nexSkill('dup'), 'utf-8')).toContain('workspace copy');

    const resolved = await resolveClaudeCodeSyncConflict({ workspaceRoot }, 'skill:dup', 'claude');
    expect(resolved.errors).toEqual([]);
    expect(readFileSync(nexSkill('dup'), 'utf-8')).toContain('claude copy');
    expect(readSyncState(workspaceRoot).conflicts).toEqual([]);
    const backup = readSyncState(workspaceRoot).resolved[0]!.backupPath!;
    expect(readFileSync(join(backup, 'SKILL.md'), 'utf-8')).toContain('workspace copy');
  });

  it('propagates deletions conservatively', async () => {
    updateSyncSettings(workspaceRoot, { enabled: true });
    write(claudeSkill('imported'), skillMd('Imported', 'from claude'));
    write(nexSkill('exported'), skillMd('Exported', 'from workspace'));
    seedMarketplacePlugin();
    await runClaudeCodeSync({ workspaceRoot });
    expect(existsSync(claudeSkill('exported'))).toBe(true);
    expect(existsSync(nexSkill('imported'))).toBe(true);

    // The user removes an imported skill in the workspace: Claude Code's original stays
    rmSync(join(workspaceRoot, 'skills', 'imported'), { recursive: true });
    // The user removes the workspace original of an exported skill: our copy in Claude Code goes
    rmSync(join(workspaceRoot, 'skills', 'exported'), { recursive: true });
    // The plugin is uninstalled in Claude Code: the imported copy goes
    write(join(claudeDir, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: {} }));
    const result = await runClaudeCodeSync({ workspaceRoot });
    expect(result.errors).toEqual([]);
    expect(existsSync(claudeSkill('imported'))).toBe(true);
    expect(existsSync(claudeSkill('exported'))).toBe(false);
    expect(loadInstalledPlugin(workspaceRoot, 'release-helper')).toBeNull();
    expect(result.counts.removed).toBe(2);
    // Removed copies were backed up first
    const backups = readdirSync(join(workspaceRoot, '.claude-code-sync', 'backups'));
    expect(backups.length).toBeGreaterThan(0);

    // ... and the removed skill is not imported again until Claude Code's copy changes
    await runClaudeCodeSync({ workspaceRoot });
    expect(existsSync(nexSkill('imported'))).toBe(false);
    write(claudeSkill('imported'), skillMd('Imported', 'changed in claude'));
    await runClaudeCodeSync({ workspaceRoot });
    expect(readFileSync(nexSkill('imported'), 'utf-8')).toContain('changed in claude');
  });

  it('never overwrites an unrelated Claude Code folder of the same name', async () => {
    updateSyncSettings(workspaceRoot, { enabled: true });
    write(join(claudeDir, 'skills', 'tools', '.claude-plugin', 'plugin.json'), '{"name":"other-plugin"}');
    write(nexSkill('tools'), skillMd('Tools', 'workspace skill'));
    const result = await runClaudeCodeSync({ workspaceRoot });
    expect(result.errors.map(e => e.key)).toContain('skill:tools');
    expect(existsSync(join(claudeDir, 'skills', 'tools', 'SKILL.md'))).toBe(false);
  });

  it('imports Claude Code MCP servers as workspace sources and follows their changes', async () => {
    updateSyncSettings(workspaceRoot, { enabled: true });
    write(join(home, '.claude.json'), JSON.stringify({ mcpServers: { docs: { type: 'http', url: 'https://one.example.com/mcp' } } }));
    await runClaudeCodeSync({ workspaceRoot });
    const slug = readdirSync(join(workspaceRoot, 'sources'))[0]!;
    expect(loadSourceConfig(workspaceRoot, slug)).toMatchObject({ type: 'mcp', claudeCode: 'docs', mcp: { url: 'https://one.example.com/mcp' } });

    write(join(home, '.claude.json'), JSON.stringify({ mcpServers: { docs: { type: 'http', url: 'https://two.example.com/mcp' } } }));
    await runClaudeCodeSync({ workspaceRoot });
    expect(loadSourceConfig(workspaceRoot, slug)?.mcp?.url).toBe('https://two.example.com/mcp');
    expect(readdirSync(join(workspaceRoot, 'sources'))).toEqual([slug]);

    write(join(home, '.claude.json'), JSON.stringify({ mcpServers: {} }));
    await runClaudeCodeSync({ workspaceRoot });
    expect(loadSourceConfig(workspaceRoot, slug)).toBeNull();
  });

  it('syncs project skills between .claude/skills and .agents/skills', async () => {
    updateSyncSettings(workspaceRoot, { enabled: true });
    const project = join(tempDir, 'repo');
    write(join(project, '.claude', 'skills', 'lint', 'SKILL.md'), skillMd('Lint', 'Run the linter'));
    write(join(project, '.agents', 'skills', 'deploy', 'SKILL.md'), skillMd('Deploy', 'Deploy the app'));
    await runClaudeCodeSync({ workspaceRoot, projectDirs: [project] });
    expect(existsSync(join(project, '.agents', 'skills', 'lint', 'SKILL.md'))).toBe(true);
    expect(existsSync(join(project, '.claude', 'skills', 'deploy', 'SKILL.md'))).toBe(true);
    expect(buildClaudeCodeSyncStatus(workspaceRoot).counts['project-skill']).toBe(2);
  });
});

// ============================================================
// Service
// ============================================================

describe('ClaudeCodeSyncService', () => {
  it('watches for new folders that do not exist yet', () => {
    const specs = expandWatchRoots([{ path: join(home, '.claude', 'skills'), depth: 3 }]);
    expect(specs).toEqual([{ dir: home, names: new Set(['.claude']) }]);
  });

  it('picks up a new Claude Code skill without a restart', async () => {
    updateSyncSettings(workspaceRoot, { enabled: true });
    mkdirSync(join(claudeDir, 'skills'), { recursive: true });
    const service = new ClaudeCodeSyncService(() => ({ workspaceRoot }), { debounceMs: 50, pollMs: 60_000 });
    try {
      service.start();
      await service.syncNow();
      expect(service.isWatching).toBe(true);
      write(claudeSkill('fresh'), skillMd('Fresh', 'Appeared while running'));
      const deadline = Date.now() + 5000;
      while (!existsSync(nexSkill('fresh')) && Date.now() < deadline) await new Promise(r => setTimeout(r, 50));
      expect(existsSync(nexSkill('fresh'))).toBe(true);
    } finally {
      service.stop();
    }
  });

  it('writes an edit inside a workspace plugin back without waiting for the timer', async () => {
    updateSyncSettings(workspaceRoot, { enabled: true, direction: 'both' });
    const installPath = seedMarketplacePlugin();
    const service = new ClaudeCodeSyncService(() => ({ workspaceRoot }), { debounceMs: 50, pollMs: 60_000 });
    try {
      service.start();
      await service.syncNow();
      const command = join(workspaceRoot, 'plugins', 'release-helper', 'commands', 'notes.md');
      expect(existsSync(command)).toBe(true);
      // Let the watchers of the folders the import made settle, then edit a file two levels down
      await new Promise(r => setTimeout(r, 300));
      write(command, '---\ndescription: Notes\n---\nDraft short notes for $1.\n');
      const target = join(installPath, 'commands', 'notes.md');
      const deadline = Date.now() + 5000;
      while (!readFileSync(target, 'utf-8').includes('short notes') && Date.now() < deadline) await new Promise(r => setTimeout(r, 50));
      expect(readFileSync(target, 'utf-8')).toContain('short notes');
    } finally {
      service.stop();
    }
  });

  it('waits for changes to settle, but a steady stream of them does not hold a pass off', async () => {
    updateSyncSettings(workspaceRoot, { enabled: true });
    const service = new ClaudeCodeSyncService(() => ({ workspaceRoot }), { debounceMs: 60, maxWaitMs: 250, pollMs: 60_000 });
    try {
      service.start();
      await service.syncNow();
      const passes: number[] = [];
      const started = Date.now();
      (service as unknown as { syncNow: () => Promise<unknown> }).syncNow = async () => { passes.push(Date.now() - started); return {}; };
      // A change every 20 ms for 600 ms: no quiet window, so only the cap starts passes
      while (Date.now() - started < 600) {
        service.trigger();
        await new Promise(r => setTimeout(r, 20));
      }
      expect(passes.length).toBeGreaterThanOrEqual(1);
      expect(passes[0]!).toBeLessThan(450);
      // Once they stop, one more pass after the quiet window
      const before = passes.length;
      await new Promise(r => setTimeout(r, 200));
      expect(passes.length).toBe(before + 1);
    } finally {
      service.stop();
    }
  });

  it('stays idle while sync is off', async () => {
    const service = new ClaudeCodeSyncService(() => ({ workspaceRoot }));
    service.start();
    expect(service.isWatching).toBe(false);
    const status = await service.updateSettings({ enabled: true, direction: 'import' });
    expect(status.settings).toMatchObject({ enabled: true, direction: 'import' });
    expect(status.watching).toBe(true);
    const off = await service.updateSettings({ enabled: false });
    expect(off.watching).toBe(false);
  });

  function claudeSkill(slug: string) {
    return join(claudeDir, 'skills', slug, 'SKILL.md');
  }
  function nexSkill(slug: string) {
    return join(workspaceRoot, 'skills', slug, 'SKILL.md');
  }
});
