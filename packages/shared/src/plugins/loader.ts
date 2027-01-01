/**
 * Plugin loader: reads plugin folders into LoadedPlugin objects (parts,
 * effective activation, install state, validation issues).
 */

import { existsSync, readFileSync, readdirSync, statSync } from '../utils/guarded-fs.ts';
import { join, relative } from 'path';
import { loadSkillsFromDir } from '../skills/storage.ts';
import { loadSourceConfig, sourceExists } from '../sources/storage.ts';
import {
  asStringList,
  getPluginSkillRoots,
  listPluginAgentFiles,
  listPluginCommandFiles,
  listPluginSourceFolders,
  readPluginManifest,
  readPluginMarkdownFile,
  readPluginMcpServers,
} from './manifest.ts';
import { loadPluginFolderHooks } from './hooks.ts';
import { isValidPluginName } from './paths.ts';
import { findPluginFolder, listPluginFolders, type PluginFolder } from './roots.ts';
import { hasPluginRules } from './rules.ts';
import { folderSourceKey, mcpSourceKey } from './sources.ts';
import { hasCustomization } from './state.ts';
import type {
  LoadedPlugin,
  PluginActivationMode,
  PluginAgentInfo,
  PluginCommandInfo,
  PluginInstallRecord,
  PluginIssue,
  PluginSkillInfo,
  PluginSourceInfo,
  PluginValidationResult,
} from './types.ts';

/** Command and agent names: letters, digits, hyphens and underscores */
const PART_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;

function rel(root: string, path: string): string {
  return relative(root, path).split('\\').join('/');
}

/**
 * Load one plugin folder.
 * @param record - install record; omit to load the folder as found (validation)
 * @param workspaceRoot - used to resolve the plugin's workspace sources
 */
export function loadPluginFromDir(
  pluginRoot: string,
  record?: PluginInstallRecord,
  workspaceRoot?: string,
): LoadedPlugin {
  const { manifest, manifestFile, instructions, issues } = readPluginManifest(pluginRoot);
  const name = manifest.name;
  const customization = record?.customization;
  const enabled = record?.enabled ?? true;

  // ── Skills ────────────────────────────────────────────────
  const skills: PluginSkillInfo[] = [];
  const seenSkills = new Set<string>();
  for (const skillsDir of getPluginSkillRoots(pluginRoot, manifest)) {
    const loaded = loadSkillsFromDir(skillsDir, 'plugin');
    // Folders that look like skills but did not load (bad frontmatter)
    try {
      for (const entry of readdirSync(skillsDir)) {
        if (entry.startsWith('.')) continue;
        const entryPath = join(skillsDir, entry);
        if (!statSync(entryPath).isDirectory()) continue;
        if (!loaded.some(s => s.slug === entry)) {
          const skillFile = join(entryPath, 'SKILL.md');
          issues.push({
            severity: 'error',
            file: rel(pluginRoot, skillFile),
            message: existsSync(skillFile)
              ? 'SKILL.md needs YAML frontmatter with "name" and "description"'
              : 'Skill folder has no SKILL.md',
          });
        }
      }
    } catch {
      // unreadable folder: nothing to report beyond what loaded
    }
    for (const skill of loaded) {
      if (seenSkills.has(skill.slug)) {
        issues.push({ severity: 'warning', file: rel(pluginRoot, skill.path), message: `Duplicate skill "${skill.slug}" is ignored` });
        continue;
      }
      seenSkills.add(skill.slug);
      skills.push({
        slug: skill.slug,
        name: skill.metadata.name,
        description: skill.metadata.description,
        path: join(skill.path, 'SKILL.md'),
        enabled: !(customization?.disabledSkills ?? []).includes(skill.slug),
        invocationName: `/${skill.slug}`,
      });
    }
  }

  // ── Commands ──────────────────────────────────────────────
  const commands: PluginCommandInfo[] = [];
  for (const file of listPluginCommandFiles(pluginRoot, manifest)) {
    const parsed = readPluginMarkdownFile(file);
    const relFile = rel(pluginRoot, file);
    if (!parsed) {
      issues.push({ severity: 'error', file: relFile, message: 'Could not read the command file' });
      continue;
    }
    if (!PART_NAME_PATTERN.test(parsed.name)) {
      issues.push({ severity: 'error', file: relFile, message: `Invalid command name "${parsed.name}"` });
      continue;
    }
    if (!parsed.body) {
      issues.push({ severity: 'warning', file: relFile, message: 'Command has no prompt text' });
    }
    if (commands.some(c => c.name === parsed.name)) continue;
    const fm = parsed.frontmatter;
    commands.push({
      name: parsed.name,
      description: typeof fm.description === 'string' ? fm.description : undefined,
      argumentHint: typeof fm['argument-hint'] === 'string' ? fm['argument-hint'] : undefined,
      allowedTools: asStringList(fm['allowed-tools']),
      model: typeof fm.model === 'string' ? fm.model : undefined,
      path: file,
      enabled: !(customization?.disabledCommands ?? []).includes(parsed.name),
      invocationName: `/${name}:${parsed.name}`,
    });
  }

  // ── Agents ────────────────────────────────────────────────
  const agents: PluginAgentInfo[] = [];
  for (const file of listPluginAgentFiles(pluginRoot, manifest)) {
    const parsed = readPluginMarkdownFile(file);
    const relFile = rel(pluginRoot, file);
    if (!parsed) {
      issues.push({ severity: 'error', file: relFile, message: 'Could not read the agent file' });
      continue;
    }
    const fm = parsed.frontmatter;
    const agentName = typeof fm.name === 'string' && fm.name.trim() ? fm.name.trim() : parsed.name;
    if (!PART_NAME_PATTERN.test(agentName)) {
      issues.push({ severity: 'error', file: relFile, message: `Invalid agent name "${agentName}"` });
      continue;
    }
    const description = typeof fm.description === 'string' ? fm.description.trim() : '';
    if (!description) {
      issues.push({ severity: 'error', file: relFile, message: 'Agent needs a "description" in its frontmatter' });
      continue;
    }
    if (!parsed.body) {
      issues.push({ severity: 'warning', file: relFile, message: 'Agent has no system prompt text' });
    }
    if (agents.some(a => a.name === agentName)) continue;
    agents.push({
      name: agentName,
      description,
      tools: asStringList(fm.tools),
      model: typeof fm.model === 'string' ? fm.model : undefined,
      path: file,
      enabled: !(customization?.disabledAgents ?? []).includes(agentName),
      invocationName: `${name}:${agentName}`,
    });
  }

  // ── Sources ───────────────────────────────────────────────
  const sources: PluginSourceInfo[] = [];
  const workspaceSlugFor = (key: string): { workspaceSlug?: string; installed: boolean } => {
    const slug = record?.sourceSlugs?.[key];
    const installed = !!(slug && workspaceRoot && sourceExists(workspaceRoot, slug) && loadSourceConfig(workspaceRoot, slug)?.plugin === name);
    return { workspaceSlug: slug, installed };
  };
  const mcp = readPluginMcpServers(pluginRoot, manifest);
  issues.push(...mcp.issues);
  for (const serverName of Object.keys(mcp.servers)) {
    const key = mcpSourceKey(serverName);
    sources.push({ key, name: serverName, type: 'mcp', origin: 'mcp.json', ...workspaceSlugFor(key) });
  }
  for (const folder of listPluginSourceFolders(pluginRoot)) {
    const key = folderSourceKey(folder);
    let type: PluginSourceInfo['type'] = 'api';
    let displayName = folder;
    try {
      const raw = JSON.parse(readFileSync(join(pluginRoot, 'sources', folder, 'config.json'), 'utf-8'));
      if (raw?.type === 'mcp' || raw?.type === 'api' || raw?.type === 'local') type = raw.type;
      else issues.push({ severity: 'error', file: `sources/${folder}/config.json`, message: 'Source "type" must be mcp, api or local' });
      if (typeof raw?.name === 'string' && raw.name.trim()) displayName = raw.name.trim();
    } catch {
      issues.push({ severity: 'error', file: `sources/${folder}/config.json`, message: 'Invalid JSON' });
    }
    sources.push({ key, name: displayName, type, origin: 'sources', ...workspaceSlugFor(key) });
  }

  // ── Hooks ─────────────────────────────────────────────────
  // They are a part like the others: many of Claude Code's plugins hold nothing else
  const hooks = loadPluginFolderHooks(workspaceRoot ?? '', name, pluginRoot);
  issues.push(...hooks.issues.map(issue => ({ severity: 'warning' as const, file: rel(pluginRoot, issue.filePath), message: issue.message })));

  if (skills.length + commands.length + agents.length + sources.length + hooks.hooks.length === 0 && !instructions) {
    issues.push({ severity: 'error', file: manifestFile ?? '.claude-plugin/plugin.json', message: 'Plugin has no skills, commands, agents, sources, hooks or POWER.md instructions' });
  }

  const keywords = customization?.keywords ?? manifest.keywords ?? [];
  const mode: PluginActivationMode = customization?.activation ?? manifest.activation ?? 'keyword';

  return {
    name,
    manifest,
    path: pluginRoot,
    manifestFile,
    enabled,
    install: record,
    activation: { mode, keywords },
    instructions,
    skills,
    commands,
    agents,
    sources,
    hookCount: hooks.hooks.length,
    customized: hasCustomization(customization),
    issues,
  };
}

// ── Cache ─────────────────────────────────────────────────────
// Plugin loading reads several files per plugin; the turn path (keyword
// activation, command resolution) runs on every message, so cache per workspace.

const pluginsCache = new Map<string, { plugins: LoadedPlugin[]; ts: number; rules: string }>();
const PLUGINS_CACHE_TTL = 60_000;

/** Drop cached plugin lists (call after installing, removing or editing a plugin) */
export function invalidatePluginsCache(workspaceRoot?: string): void {
  if (workspaceRoot) pluginsCache.delete(workspaceRoot);
  else pluginsCache.clear();
}

/** Load every plugin in a workspace (enabled or not), sorted by name */
export function loadInstalledPlugins(workspaceRoot: string): LoadedPlugin[] {
  // What an organisation says, and a file that changed in its copy, counts at once (CTL-14)
  const ruled = hasPluginRules(workspaceRoot) ? listPluginFolders(workspaceRoot) : null;
  const rules = ruled ? JSON.stringify(ruled.map(({ name, path, enabled, heldBack, listed }) => [name, path, enabled, heldBack ?? null, listed ?? null])) : '';
  const cached = pluginsCache.get(workspaceRoot);
  if (cached && cached.rules === rules && Date.now() - cached.ts < PLUGINS_CACHE_TTL) return cached.plugins;
  const plugins = (ruled ?? listPluginFolders(workspaceRoot)).map(folder => loadJudged(folder, workspaceRoot));
  pluginsCache.set(workspaceRoot, { plugins, ts: Date.now(), rules });
  return plugins;
}

/** A plugin with what the rules of an organisation say about it: one that is kept out is shown, and never on */
function loadJudged({ name, path, record, enabled, heldBack, listed }: PluginFolder, workspaceRoot: string): LoadedPlugin {
  const about = { ...(heldBack && { heldBack }), ...(listed && { listed }) };
  // Its files are not here: what is known of it is its name
  if (!path) {
    return {
      name, manifest: { name, ...(listed?.version && { version: listed.version }) }, path, enabled: false, install: record, activation: { mode: 'keyword', keywords: [] },
      skills: [], commands: [], agents: [], sources: [], customized: false, issues: [], ...about,
    };
  }
  return { ...loadPluginFromDir(path, record, workspaceRoot), enabled, ...about };
}

/** Load one installed plugin by name */
export function loadInstalledPlugin(workspaceRoot: string, name: string): LoadedPlugin | null {
  if (!isValidPluginName(name)) return null;
  const folder = findPluginFolder(workspaceRoot, name);
  return folder ? loadJudged(folder, workspaceRoot) : null;
}

/** Enabled plugins only */
export function loadEnabledPlugins(workspaceRoot: string): LoadedPlugin[] {
  return loadInstalledPlugins(workspaceRoot).filter(p => p.enabled);
}

/** Validate a plugin folder (installed or not) */
export function validatePluginDir(pluginRoot: string): PluginValidationResult {
  if (!existsSync(pluginRoot) || !statSync(pluginRoot).isDirectory()) {
    return { valid: false, issues: [{ severity: 'error', file: '.', message: `Not a folder: ${pluginRoot}` }] };
  }
  const plugin = loadPluginFromDir(pluginRoot);
  const issues: PluginIssue[] = plugin.issues;
  return { valid: !issues.some(i => i.severity === 'error'), name: plugin.name, issues };
}
