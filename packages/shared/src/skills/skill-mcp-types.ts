/**
 * Servers started by skills (MCP-11), as Settings and the review dialog show them. Pure types:
 * safe to import from the renderer. The service is skill-mcp.ts.
 */

/** Where a skill's server runs and what the person sees of it. */
export type SkillMcpServerState =
  /** Waiting for the person to approve its exact definition (a notification asks). */
  | 'pending-approval'
  /** Approved and starting in the session that loaded the skill. */
  | 'connecting'
  /** Running in the session that loaded the skill. */
  | 'connected'
  /** The person declined it: not started. */
  | 'declined'
  /** It could not start (`error` says why). */
  | 'failed'
  /** It ran and stopped (the session ended, or MCP was turned off). */
  | 'disconnected';

/** One server a skill brings, in one session that loaded the skill. */
export interface SkillMcpServerEntry {
  /** Unique per session and server. */
  id: string;
  sessionId: string;
  /** The skill's slug and name. */
  skill: string;
  skillName: string;
  /** The server's name in the skill's mcp.json. */
  server: string;
  /** `folder` for a skill of the working folder (approved per folder), else `global` (per machine). */
  scope: 'global' | 'folder';
  /** The folder a `folder` skill's approval is for. */
  folder?: string;
  /** What the approval is recorded under: the scope and the definition's sha256. */
  key: string;
  /** What it runs: the command and its arguments, or its URL. */
  commandLine: string;
  /** The environment variables it is given (names only, never values). */
  env: string[];
  state: SkillMcpServerState;
  /** The names of the tools it offers, once running. */
  tools: string[];
  error?: string;
}

/** The answer of a review: approve (start it, and remember) or decline. */
export interface SkillMcpDecision {
  key: string;
  approve: boolean;
}

/** Which state a server shows when sessions differ: the liveliest first. */
export const SKILL_MCP_STATE_ORDER: readonly SkillMcpServerState[] = ['connected', 'connecting', 'pending-approval', 'failed', 'declined', 'disconnected'];

/** What Settings → Skills shows of a skill's mcp.json. */
export interface SkillMcpSummary {
  /** The server names its mcp.json declares. */
  servers: string[];
  /** running: a session runs one; stopped: one ran and stopped; idle: none has started. */
  state: 'running' | 'stopped' | 'idle' | 'policyOff';
  /** The state of each server that a session has started or offered for approval, by its name; not when the skills policy turns this off. */
  states?: Record<string, SkillMcpServerState>;
  /** Why the file could not be used in full. */
  problem?: string;
  /**
   * Configured servers its front matter `mcp-servers` claims (MCP-11): whether each is a
   * configured MCP server of the workspace. Not when the skills policy turns this off.
   */
  existing?: Array<{ name: string; configured: boolean }>;
}
