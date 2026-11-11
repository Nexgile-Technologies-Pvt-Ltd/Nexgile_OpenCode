/**
 * Per-turn plugin plan: what installed plugins change about one user message.
 *
 * - `/plugin:command args` is replaced by the command's prompt.
 * - `/skill args` becomes a `[skill:slug]` mention.
 * - Plugins activated by keyword (or the command's plugin) add a context
 *   block and have their sources enabled for the session.
 */

import { loadAllSkills, loadNestedSkills } from '../skills/storage.ts';
import { buildPluginActivationContext, getPluginSourceSlugs, matchPluginKeywords } from './activation.ts';
import { resolveSlashInvocation } from './invocations.ts';
import { loadEnabledPlugins } from './loader.ts';
import type { PluginKeywordMatch, SlashInvocationResolution } from './types.ts';

export interface PluginTurnPlan {
  /** Message to give the agent instead of the typed one (slash invocations) */
  agentMessage?: string;
  /** The slash invocation the message resolved to */
  invocation?: SlashInvocationResolution;
  /** Plugins active this turn */
  activated: PluginKeywordMatch[];
  /** Workspace sources to enable for the session */
  sourceSlugs: string[];
  /** Skill slugs the agent message mentions (for requiredSources pre-enabling) */
  skillSlugs: string[];
  /**
   * Context blocks for the turn. Call with the sources that are actually
   * enabled after pre-enabling, so the block can name them.
   */
  buildContext(enabledSourceSlugs: string[]): string[];
}

const EMPTY_PLAN: PluginTurnPlan = {
  activated: [],
  sourceSlugs: [],
  skillSlugs: [],
  buildContext: () => [],
};

export function planPluginTurn(
  workspaceRoot: string,
  message: string,
  projectRoot?: string,
  options: {
    isSkillAllowed?: (slug: string) => boolean;
    /** false: a command file (MSH-10) took the `/name`; only keyword activation applies */
    resolveInvocation?: boolean;
  } = {},
): PluginTurnPlan {
  const plugins = loadEnabledPlugins(workspaceRoot);
  const trimmed = message.trim();

  let invocation: SlashInvocationResolution | null = null;
  if (trimmed.startsWith('/') && options.resolveInvocation !== false) {
    // A skill switched off for the session's project (PRJ-08) is not run by `/name`
    // …subfolders' skills (SKL-06) included, run as `/scope:name`
    const skills = [...loadAllSkills(workspaceRoot, projectRoot), ...loadNestedSkills(projectRoot).skills]
      .filter(skill => options.isSkillAllowed?.(skill.slug) ?? true);
    invocation = resolveSlashInvocation(trimmed, plugins, skills);
  }

  if (plugins.length === 0 && !invocation) return EMPTY_PLAN;

  const activated: PluginKeywordMatch[] = [];
  let agentMessage: string | undefined;
  const skillSlugs: string[] = [];
  const sourceSlugs = new Set<string>();

  if (invocation?.kind === 'command') {
    agentMessage = `The user ran the /${invocation.pluginName}:${invocation.commandName} command from the "${invocation.pluginName}" plugin. Follow its instructions:\n\n${invocation.prompt}`;
    activated.push({ pluginName: invocation.pluginName, keyword: '' });
    for (const slug of invocation.sourceSlugs) sourceSlugs.add(slug);
  } else if (invocation?.kind === 'skill') {
    agentMessage = invocation.prompt;
    skillSlugs.push(invocation.skillSlug);
  }

  // Keyword activation looks at what the user typed (arguments included)
  for (const match of matchPluginKeywords(message, plugins)) {
    if (!activated.some(a => a.pluginName === match.pluginName)) activated.push(match);
  }

  for (const match of activated) {
    const plugin = plugins.find(p => p.name === match.pluginName);
    if (plugin) for (const slug of getPluginSourceSlugs(plugin)) sourceSlugs.add(slug);
  }

  return {
    agentMessage,
    invocation: invocation ?? undefined,
    activated,
    sourceSlugs: Array.from(sourceSlugs),
    skillSlugs,
    buildContext(enabledSourceSlugs: string[]) {
      const enabled = new Set(enabledSourceSlugs);
      return activated.flatMap(match => {
        const plugin = plugins.find(p => p.name === match.pluginName);
        if (!plugin) return [];
        const pluginSources = getPluginSourceSlugs(plugin).filter(slug => enabled.has(slug));
        return [buildPluginActivationContext(plugin, match.keyword, pluginSources)];
      });
    },
  };
}
