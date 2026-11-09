/**
 * Constants and local types used by ClaudeAgent, and the ClaudeAgentConfig type.
 *
 * Split out of claude-agent.ts (issue #90); claude-agent.ts re-exports the public names.
 */

import type { BackendConfig } from '../backend/types.ts'
import { buildWindowsSkillsDirError as buildWindowsSkillsDirErrorFn } from '../backend/claude/event-adapter.ts'

// Local type for SDK user message content blocks (text, image, document)
// Replaces import from @anthropic-ai/sdk/resources — keeps SDK as agent-only dependency
export type ContentBlockParam =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } }
  | { type: 'document'; source: { type: 'base64'; media_type: string; data: string } };

/** Image extensions that may need size-guard in PreToolUse (matches Read tool's image detection) */
export const IMAGE_READ_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tiff']);

/** Session tools that hand the turn to the UI from inside their handler (plan card, auth prompt). */
export const HANDOFF_TOOL_NAMES = new Set([
  'mcp__session__SubmitPlan',
  'mcp__session__source_oauth_trigger',
  'mcp__session__source_google_oauth_trigger',
  'mcp__session__source_microsoft_oauth_trigger',
  'mcp__session__source_slack_oauth_trigger',
  'mcp__session__source_credential_prompt',
]);

/** How long a handoff interrupt waits for the handing-off tool's result before interrupting anyway. */
export const HANDOFF_RESULT_WAIT_MS = 3_000;

/** A stopped turn the CLI has not ended (with its `result`) by then is hard-stopped after all. */
export const STOPPED_TURN_RESULT_WAIT_MS = 10_000;

/** File extensions that can be converted to readable text by CLI tools. */
export const CONVERTIBLE_FILE_HINTS: Record<string, string> = {
  pdf: 'markitdown or pdf-tool extract',
  docx: 'markitdown', xlsx: 'markitdown or xlsx-tool read', pptx: 'markitdown or pptx-tool extract',
  doc: 'markitdown', xls: 'markitdown', ppt: 'markitdown',
  msg: 'markitdown', eml: 'markitdown', rtf: 'markitdown',
  ics: 'ical-tool read',
};

/** Bound for applying the model or thinking to a live query before a turn: the turn never waits longer. */
export const LIVE_THINKING_UPDATE_TIMEOUT_MS = 2_000;

/** Bound for setting a turn's MCP servers on a live query and their connecting (in-process: milliseconds). */
export const LIVE_MCP_UPDATE_TIMEOUT_MS = 5_000;

/** How long a turn waits for a server it would remove to finish its calls in flight before leaving it for later. */
export const LIVE_MCP_IDLE_WAIT_MS = 1_000;

/**
 * ClaudeAgent's config is the backend config (the provider is implied). The constructor passes it to
 * BaseAgent whole, so every BackendConfig field reaches `this.config`: a hand-copied field list here
 * once dropped each field added later (agentProfile, enable1MContext, autoCompactWindow, onImageResize).
 */
export type ClaudeAgentConfig = Omit<BackendConfig, 'provider'>;

// buildWindowsSkillsDirError is now in backend/claude/event-adapter.ts (exported)
export const buildWindowsSkillsDirError = buildWindowsSkillsDirErrorFn;
