/**
 * Built-in agents shown in the agent selector's "Built-in" group: the app's
 * own agents (agents/builtin.ts: Default, Spec), in the custom-agent shape.
 */

import { BUILTIN_AGENTS, RESERVED_AGENT_IDS as BUILTIN_RESERVED_IDS } from '../agents/builtin.ts';
import type { CustomAgentDefinition } from './types.ts';

export function getBuiltinCustomAgents(): CustomAgentDefinition[] {
  return BUILTIN_AGENTS.map(agent => ({
    id: agent.id,
    name: agent.name,
    description: agent.description,
    prompt: '',
    scope: 'builtin' as const,
  }));
}

/**
 * Ids user and workspace agents may not use: the built-in agents', including
 * planned ones (Bug Fix, Quick Spec).
 */
export const RESERVED_AGENT_IDS: ReadonlySet<string> = new Set(BUILTIN_RESERVED_IDS);

export function isReservedAgentId(id: string): boolean {
  return RESERVED_AGENT_IDS.has(id) || getBuiltinCustomAgents().some(agent => agent.id === id);
}
