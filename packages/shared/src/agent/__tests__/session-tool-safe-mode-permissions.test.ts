/**
 * Regression tests for metadata-driven session tool safe-mode classification.
 */
import { describe, it, expect } from 'bun:test';
import { CODING_ONLY_TOOLS, SESSION_TOOL_DEFS } from '@nexgile/session-tools-core';
import { shouldAllowToolInMode } from '../../agent/mode-manager.ts';

describe('session tool safe-mode classification', () => {
  // send_developer_feedback intentionally omitted — it is feature-flagged via
  // FEATURE_FLAGS.developerFeedback (off by default outside dev runtimes), so
  // its safe-mode visibility depends on env state. The dedicated suite at
  // send-developer-feedback-permissions.test.ts owns that flag-aware behavior.
  it('allows read-only session tools in safe mode', () => {
    const allowedTools = [
      'mcp__session__call_llm',
      'mcp__session__browser_tool',
      'mcp__session__script_sandbox',
    ] as const;

    for (const toolName of allowedTools) {
      const result = shouldAllowToolInMode(toolName, {}, 'safe');
      expect(result.allowed).toBe(true);
    }
  });

  // One that is forgotten there asks the person each time in Auto (USE-2: a chat waited for a Yes before each question to the company map)
  it('each tool that says it is safe is, whatever a host has to offer before it is listed', () => {
    const asks = SESSION_TOOL_DEFS.filter((def) => def.safeMode === 'allow' && !shouldAllowToolInMode(`mcp__session__${def.name}`, {}, 'safe').allowed).map((def) => def.name);
    expect(asks.filter((name) => name !== 'send_developer_feedback' && !CODING_ONLY_TOOLS.has(name))).toEqual([]);
  });

  it('blocks mutating/auth session tools in safe mode', () => {
    const blockedTools = [
      'mcp__session__source_oauth_trigger',
      'mcp__session__source_credential_prompt',
      'mcp__session__spawn_session',
      'mcp__session__update_user_preferences',
    ] as const;

    for (const toolName of blockedTools) {
      const result = shouldAllowToolInMode(toolName, {}, 'safe');
      expect(result.allowed).toBe(false);
      if (!result.allowed) {
        expect(result.reason).toContain('Session configuration changes are blocked in');
      }
    }
  });
});
