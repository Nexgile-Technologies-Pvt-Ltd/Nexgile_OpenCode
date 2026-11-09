/**
 * Plugin sub-agents for backends with native sub-agent support (the Claude
 * Agent SDK `agents` option). Other backends get the agents through the
 * activation context (agent file paths) instead.
 */

import { readPluginMarkdownFile } from './manifest.ts';
import { loadEnabledPlugins } from './loader.ts';

/** Shape of the SDK's AgentDefinition fields we set */
export interface PluginAgentDefinition {
  description: string;
  prompt: string;
  tools?: string[];
}

/**
 * Agent definitions of every enabled plugin, keyed `{plugin}:{agent}`.
 * The agent's `model` is not passed on: sub-agents inherit the session's
 * model, which works with every provider connection.
 */
export function loadPluginAgentDefinitions(workspaceRoot: string): Record<string, PluginAgentDefinition> {
  const out: Record<string, PluginAgentDefinition> = {};
  for (const plugin of loadEnabledPlugins(workspaceRoot)) {
    for (const agent of plugin.agents) {
      if (!agent.enabled) continue;
      const parsed = readPluginMarkdownFile(agent.path);
      if (!parsed?.body) continue;
      out[agent.invocationName] = {
        description: `${agent.description} (from the ${plugin.name} plugin)`,
        prompt: parsed.body,
        ...(agent.tools ? { tools: agent.tools } : {}),
      };
    }
  }
  return out;
}
