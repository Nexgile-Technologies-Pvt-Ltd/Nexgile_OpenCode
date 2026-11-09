/**
 * Tool policy of the custom agent selected in a session: which tools it may
 * use (`tools`), which always need no approval (`permissions.allow`) and which
 * are always blocked (`permissions.deny`).
 *
 * The policy is held per session (set by the agent backend when the agent is
 * selected) and read by the centralized PreToolUse pipeline, so the Claude and
 * Pi backends enforce it the same way.
 */

import { isMcpSourceTool, parseMcpToolName, toolMatchesAnyPattern } from '../agent/tool-categories.ts';
import type { CustomAgentDefinition } from './types.ts';

export interface AgentToolPolicy {
  agentId: string;
  agentName: string;
  tools?: string[];
  allow?: string[];
  deny?: string[];
}

const policies = new Map<string, AgentToolPolicy>();

/** Tools the agent loop needs to function; an allow-list never removes them. */
const ALWAYS_AVAILABLE_TOOLS = new Set(['TodoWrite', 'SubmitPlan', 'Skill', 'Task', 'TaskOutput']);

export function toolPolicyFromAgent(agent: CustomAgentDefinition | null | undefined): AgentToolPolicy | null {
  if (!agent) return null;
  const { tools, permissions } = agent;
  if (!tools && !permissions?.allow?.length && !permissions?.deny?.length) return null;
  return {
    agentId: agent.id,
    agentName: agent.name,
    ...(tools ? { tools } : {}),
    ...(permissions?.allow?.length ? { allow: permissions.allow } : {}),
    ...(permissions?.deny?.length ? { deny: permissions.deny } : {}),
  };
}

export function setSessionAgentToolPolicy(sessionId: string, policy: AgentToolPolicy | null): void {
  if (policy) policies.set(sessionId, policy);
  else policies.delete(sessionId);
}

export function getSessionAgentToolPolicy(sessionId: string): AgentToolPolicy | null {
  return policies.get(sessionId) ?? null;
}

export type AgentToolDecision =
  | { type: 'none' }
  | { type: 'block'; reason: string }
  | { type: 'auto_allow' };

/** True for the app's own session tools (spawn_session, call_llm, …), which an allow-list keeps. */
function isAppSessionTool(toolName: string): boolean {
  const mcp = parseMcpToolName(toolName);
  return !!mcp && !isMcpSourceTool(toolName);
}

/** Decide a tool call against a policy. Deny wins over allow; the allow-list is checked before auto-approval. */
export function evaluateAgentToolPolicy(policy: AgentToolPolicy | null, toolName: string): AgentToolDecision {
  if (!policy) return { type: 'none' };

  if (policy.deny && toolMatchesAnyPattern(toolName, policy.deny)) {
    return {
      type: 'block',
      reason: `The "${policy.agentName}" agent may not use ${toolName} (denied by its permissions). Continue without this tool, or ask the user to switch agents.`,
    };
  }

  if (policy.tools && !ALWAYS_AVAILABLE_TOOLS.has(toolName) && !isAppSessionTool(toolName)
    && !toolMatchesAnyPattern(toolName, policy.tools)) {
    return {
      type: 'block',
      reason: `${toolName} is not one of the "${policy.agentName}" agent's tools (${policy.tools.join(', ')}). Continue with the tools it has, or ask the user to switch agents.`,
    };
  }

  if (policy.allow && toolMatchesAnyPattern(toolName, policy.allow)) return { type: 'auto_allow' };
  return { type: 'none' };
}
