/**
 * Keyword activation (Kiro Powers style): a plugin whose keyword appears in
 * the user's message is activated for that turn. Activation enables the
 * plugin's sources for the session and adds a short context block telling the
 * model which skills, commands and sub-agents the plugin brings.
 */

import type { LoadedPlugin, PluginKeywordMatch } from './types.ts';

/** Longest POWER.md body added to a turn */
const MAX_INSTRUCTIONS_CHARS = 6000;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** True when `keyword` appears in `message` as a whole word or phrase (case-insensitive) */
export function messageHasKeyword(message: string, keyword: string): boolean {
  const k = keyword.trim();
  if (!k) return false;
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(k)}(?![\\p{L}\\p{N}_])`, 'iu');
  return pattern.test(message);
}

/**
 * Plugins activated by a message: enabled plugins in 'always' mode, and
 * 'keyword' plugins with a keyword in the message (first matching keyword).
 */
export function matchPluginKeywords(message: string, plugins: LoadedPlugin[]): PluginKeywordMatch[] {
  const matches: PluginKeywordMatch[] = [];
  for (const plugin of plugins) {
    if (!plugin.enabled) continue;
    if (plugin.activation.mode === 'always') {
      matches.push({ pluginName: plugin.name, keyword: '' });
      continue;
    }
    if (plugin.activation.mode !== 'keyword') continue;
    const keyword = plugin.activation.keywords.find(k => messageHasKeyword(message, k));
    if (keyword) matches.push({ pluginName: plugin.name, keyword });
  }
  return matches;
}

/** Workspace source slugs a plugin bundles */
export function getPluginSourceSlugs(plugin: LoadedPlugin): string[] {
  return plugin.sources.filter(s => s.installed && s.workspaceSlug).map(s => s.workspaceSlug!);
}

/**
 * The context block added to a turn when a plugin activates. Lists what the
 * plugin brings with the file to read for each, so any backend can use it.
 */
export function buildPluginActivationContext(plugin: LoadedPlugin, keyword: string, enabledSourceSlugs: string[] = []): string {
  const title = plugin.manifest.displayName ?? plugin.name;
  const reason = keyword ? `the message mentions "${keyword}"` : 'it is set to always activate';
  const lines: string[] = [
    `<plugin_activation plugin="${plugin.name}">`,
    `The "${title}" plugin is active for this turn because ${reason}.${plugin.manifest.description ? ` ${plugin.manifest.description}` : ''}`,
  ];

  const skills = plugin.skills.filter(s => s.enabled);
  if (skills.length > 0) {
    lines.push('', 'Skills (read the SKILL.md file before following a skill):');
    for (const s of skills) lines.push(`- ${s.name} (${s.invocationName}): ${s.description} — ${s.path}`);
  }

  const commands = plugin.commands.filter(c => c.enabled);
  if (commands.length > 0) {
    lines.push('', 'Commands the user can run:');
    for (const c of commands) lines.push(`- ${c.invocationName}${c.argumentHint ? ` ${c.argumentHint}` : ''}${c.description ? `: ${c.description}` : ''}`);
  }

  const agents = plugin.agents.filter(a => a.enabled);
  if (agents.length > 0) {
    lines.push('', 'Sub-agents (delegate with the Task tool using the agent id when it is available; otherwise read the agent file and follow it as that role):');
    for (const a of agents) lines.push(`- ${a.invocationName}: ${a.description} — ${a.path}`);
  }

  if (enabledSourceSlugs.length > 0) {
    lines.push('', `Sources enabled for this session by the plugin: ${enabledSourceSlugs.join(', ')}`);
  }

  if (plugin.instructions) {
    const text = plugin.instructions.length > MAX_INSTRUCTIONS_CHARS
      ? `${plugin.instructions.slice(0, MAX_INSTRUCTIONS_CHARS)}\n…`
      : plugin.instructions;
    lines.push('', 'Plugin instructions:', text);
  }

  lines.push('</plugin_activation>');
  return lines.join('\n');
}
