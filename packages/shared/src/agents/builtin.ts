/**
 * Built-in agents a session can run as (stored on the session as `agentId`).
 *
 * `default` is the normal assistant (no extra prompt). `spec` is the Spec agent
 * (E5): spec-driven development in `.nexgile/specs/`. Its system-prompt section
 * comes from ./prompt.ts. Custom agents (#68) extend this list with entries of
 * the same shape.
 *
 * Pure data: safe to import from the renderer (the composer's agent picker).
 */

export const DEFAULT_AGENT_ID = 'default';
export const SPEC_AGENT_ID = 'spec';
/** Bug Fix agent (E5-5): bugfix specs (current, expected, unchanged behaviour, root cause), then the fix. */
export const BUGFIX_AGENT_ID = 'bugfix';
/** Quick Spec agent (E5-6): requirements, design and tasks in one pass, without approval gates. */
export const QUICK_SPEC_AGENT_ID = 'quick-spec';

/**
 * Ids reserved for built-in agents (present or planned). Any other `agentId` names a custom agent,
 * resolved by the custom-agents code; an id nothing resolves behaves like the default agent.
 */
export const RESERVED_AGENT_IDS: readonly string[] = [DEFAULT_AGENT_ID, SPEC_AGENT_ID, BUGFIX_AGENT_ID, QUICK_SPEC_AGENT_ID];

export type BuiltinAgentId = typeof DEFAULT_AGENT_ID | typeof SPEC_AGENT_ID | typeof BUGFIX_AGENT_ID | typeof QUICK_SPEC_AGENT_ID;

export interface AgentDefinition {
  /** Stable id, stored on sessions (`agentId`) */
  id: string;
  /** English display name (the renderer shows `agents.<id>.name` when translated) */
  name: string;
  /** English one-line description (renderer: `agents.<id>.description`) */
  description: string;
  /** Icon hint: a lucide icon name in kebab-case */
  icon: string;
  /** True for agents that ship with the app */
  builtin: boolean;
  /**
   * Picker group (the composer's agent picker lists entries by group: built-in first, then user
   * agents from ~/.nexgile-opencode/agents, then workspace agents from .nexgile/agents)
   */
  group?: 'builtin' | 'custom' | 'user' | 'workspace';
  /** Emoji shown instead of the icon (custom agents' `icon`) */
  emoji?: string;
}

export const BUILTIN_AGENTS: readonly AgentDefinition[] = [
  {
    id: DEFAULT_AGENT_ID,
    name: 'Default',
    description: 'The general assistant: chat, research and changes.',
    icon: 'bot',
    builtin: true,
    group: 'builtin',
  },
  {
    id: SPEC_AGENT_ID,
    name: 'Spec',
    description: 'Plans a feature or bug fix as a spec: requirements or bug analysis, design, then tasks.',
    icon: 'clipboard-list',
    builtin: true,
    group: 'builtin',
  },
  {
    id: BUGFIX_AGENT_ID,
    name: 'Bug Fix',
    description: 'Fixes a bug through a bugfix spec: current, expected and unchanged behaviour, root cause, then the fix.',
    icon: 'bug',
    builtin: true,
    group: 'builtin',
  },
  {
    id: QUICK_SPEC_AGENT_ID,
    name: 'Quick Spec',
    description: 'Writes a whole feature spec in one pass: requirements, design and tasks, without approval steps.',
    icon: 'zap',
    builtin: true,
    group: 'builtin',
  },
];

/** Agents whose sessions write specs: their first message starts a new spec. */
export function isSpecWritingAgentId(id: string | null | undefined): boolean {
  return id === SPEC_AGENT_ID || id === BUGFIX_AGENT_ID || id === QUICK_SPEC_AGENT_ID;
}

export function getBuiltinAgent(id: string | null | undefined): AgentDefinition | undefined {
  return BUILTIN_AGENTS.find(agent => agent.id === id);
}

export function isBuiltinAgentId(id: unknown): id is BuiltinAgentId {
  return typeof id === 'string' && BUILTIN_AGENTS.some(agent => agent.id === id);
}

/**
 * The agent id to store on a session: `default` (and empty) is stored as
 * undefined, so sessions that never pick an agent keep an unchanged header.
 */
export function normalizeAgentId(id: string | null | undefined): string | undefined {
  const trimmed = typeof id === 'string' ? id.trim() : '';
  return trimmed && trimmed !== DEFAULT_AGENT_ID ? trimmed : undefined;
}
