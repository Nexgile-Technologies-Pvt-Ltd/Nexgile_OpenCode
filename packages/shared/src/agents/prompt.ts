/**
 * System-prompt sections of agents (see ./builtin.ts). Appended to the system
 * prompt by prompts/system.ts for both backends; also used for the one-time
 * notice when a session switches agent after its conversation started.
 */

import { getProjectSpecsDir, resolveNexgileProjectRoot } from '../nexgile-project/paths.ts';
import { getBugfixAgentPrompt, getQuickSpecAgentPrompt, getSpecAgentPrompt } from '@nexgile/spec-model/spec-agent-prompt';
import { BUGFIX_AGENT_ID, getBuiltinAgent, normalizeAgentId, QUICK_SPEC_AGENT_ID, SPEC_AGENT_ID } from './builtin.ts';

export interface AgentPromptContext {
  /** Workspace folder */
  workspaceRootPath?: string;
  /** Session working directory, when there is one */
  workingDirectory?: string;
}

/** The project root the agent works in (where `.nexgile/` lives). */
function projectRootFor(ctx: AgentPromptContext): string | undefined {
  if (ctx.workspaceRootPath) {
    return resolveNexgileProjectRoot({ workspaceRootPath: ctx.workspaceRootPath, workingDirectory: ctx.workingDirectory });
  }
  return ctx.workingDirectory;
}

/**
 * The system-prompt section of an agent, or '' for the default agent and
 * unknown ids.
 */
export function getAgentPromptSection(agentId: string | null | undefined, ctx: AgentPromptContext): string {
  const id = normalizeAgentId(agentId);
  if (id === SPEC_AGENT_ID) {
    const projectRoot = projectRootFor(ctx);
    if (!projectRoot) return '';
    return getSpecAgentPrompt({ specsDir: getProjectSpecsDir(projectRoot) });
  }
  if (id === BUGFIX_AGENT_ID) {
    const projectRoot = projectRootFor(ctx);
    if (!projectRoot) return '';
    return getBugfixAgentPrompt({ specsDir: getProjectSpecsDir(projectRoot) });
  }
  if (id === QUICK_SPEC_AGENT_ID) {
    const projectRoot = projectRootFor(ctx);
    if (!projectRoot) return '';
    return getQuickSpecAgentPrompt({ specsDir: getProjectSpecsDir(projectRoot) });
  }
  return '';
}

/**
 * Notice for the first turn after the session's agent changed mid-conversation.
 * The system prompt is pinned per session (Claude records it once per SDK
 * session), so the new agent's instructions travel with the next message instead.
 */
export function getAgentSwitchNotice(agentId: string | null | undefined, ctx: AgentPromptContext): string {
  const id = normalizeAgentId(agentId);
  const section = getAgentPromptSection(id, ctx).trim();
  if (id && section) {
    const name = getBuiltinAgent(id)?.name ?? id;
    return `<agent_switch agent="${id}">\nThe user switched this session to the ${name} agent. From now on, follow these instructions (they take precedence over earlier agent instructions):\n${section}\n</agent_switch>`;
  }
  if (id) {
    return `<agent_switch agent="${id.replace(/[^\w.-]/g, '')}">\nThe user switched this session to another agent. Earlier agent-specific instructions (for example the Spec agent's workflow) no longer apply.\n</agent_switch>`;
  }
  return `<agent_switch agent="default">\nThe user switched this session back to the Default agent. Earlier agent-specific instructions (for example the Spec agent's workflow) no longer apply; act as the general assistant.\n</agent_switch>`;
}
