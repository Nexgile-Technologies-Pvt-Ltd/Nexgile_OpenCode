/**
 * Mapping SDK and API errors to typed agent errors, and inactive-source tool errors.
 *
 * Part of ClaudeAgent, split out of claude-agent.ts (issue #90). Functions that take
 * `this: ClaudeAgent` are the bodies of ClaudeAgent methods; the class delegates to them.
 */

import type { SDKAssistantMessageError } from '@anthropic-ai/claude-agent-sdk'
import { createAgentError, type AgentError } from '../errors.ts'
import { mapClaudeSdkAssistantError, type ClaudeSdkApiError } from '../claude-sdk-error-mapper.ts'
import { getSessionPath } from '../../sessions/storage.ts'
import { getLastApiError } from '../../interceptor-common.ts'
import type { AgentEvent } from '@nexgile/core/types'
import { ToolIndex } from '../tool-matching.ts'
import type { ClaudeAgent } from '../claude-agent.ts'

/**
 * Parse actual API error from SDK debug log file.
 * The SDK logs errors like: [ERROR] Error in non-streaming fallback: 400 {"type":"error","error":{"type":"invalid_request_error","message":"Could not process image"},"request_id":"req_..."}
 * These go to ~/.claude/debug/{sessionId}.txt, NOT to stderr.
 *
 * Uses async retries with non-blocking delays to handle race condition where
 * SDK may still be writing to the debug file when the error event is received.
 */
export async function parseApiErrorFromDebugLog(this: ClaudeAgent): Promise<ClaudeSdkApiError | null> {
  if (!this.sessionId) return null;

  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const debugFilePath = path.join(os.homedir(), '.claude', 'debug', `${this.sessionId}.txt`);

  // Helper for non-blocking delay
  const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

  // Retry up to 3 times with 50ms delays to handle race condition
  // where SDK emits error event before finishing debug file write
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      if (!fs.existsSync(debugFilePath)) {
        // File doesn't exist yet, wait and retry
        if (attempt < 2) {
          await delay(50);
          continue;
        }
        return null;
      }

      // Read the file and get last 50 lines to find recent errors
      const content = fs.readFileSync(debugFilePath, 'utf-8');
      const lines = content.split('\n').slice(-50);

      // Search backwards for the most recent [ERROR] line with JSON
      for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i];
        // Match [ERROR] lines containing JSON with error details
        const errorMatch = line.match(/\[ERROR\].*?(\{.*\})/);
        if (errorMatch && errorMatch[1]) {
          try {
            const parsed = JSON.parse(errorMatch[1]);
            if (parsed?.error?.message) {
              return {
                errorType: parsed.error.type || 'error',
                message: parsed.error.message,
                requestId: parsed.request_id,
              };
            }
          } catch {
            // Not valid JSON, continue searching
          }
        }
      }

      // File exists but no error found yet, wait and retry
      if (attempt < 2) {
        await delay(50);
      }
    } catch {
      // File read error, wait and retry
      if (attempt < 2) {
        await delay(50);
      }
    }
  }
  return null;
}

/**
 * Pop a recent captured API error, preferring the session-scoped file.
 * Falls back to the legacy global file for backward compatibility.
 */
export function getCapturedApiErrorForSession(this: ClaudeAgent) {
  const sessionId = this.config.session?.id;
  if (!sessionId) {
    return getLastApiError();
  }

  const sessionDir = getSessionPath(this.workspaceRootPath, sessionId);
  return getLastApiError(sessionDir) ?? getLastApiError();
}

/**
 * Map SDK assistant message error codes to typed error events with user-friendly messages.
 * Merges SDK code with parsed debug errors and interceptor-captured API statuses.
 */
export async function mapSDKErrorToTypedError(
  this: ClaudeAgent,
  errorCode: SDKAssistantMessageError,
): Promise<{ type: 'typed_error'; error: AgentError }> {
  // RUN-23: the cloud runner's key proxy refused this turn's request because the provider refused the connection's
  // credential (an expired client secret). The CLI reports an authentication failure with its own advice (refresh the
  // credential and retry), which would also start the session's sign-in retry; neither can help: name the runner's
  // reason, with no retry.
  const refusal = this.keyGrant?.grant.refusal?.();
  if (refusal) {
    return { type: 'typed_error', error: { ...createAgentError('invalid_credentials', refusal), message: refusal, canRetry: false } };
  }
  const actualError = await this.parseApiErrorFromDebugLog();
  const capturedApiError = this.getCapturedApiErrorForSession();

  const error = mapClaudeSdkAssistantError(errorCode, {
    actualError,
    capturedApiError,
    userTurnHadAttachments: this.lastTurnHadAttachments,
  });

  return {
    type: 'typed_error',
    error,
  };
}

/**
 * Check if a tool result error indicates a "tool not found" for an inactive source.
 * This is used to detect when Claude tries to call a tool from a source that exists
 * but isn't currently active, so we can auto-activate and retry.
 *
 * @returns The source slug, tool name, and input if this is an inactive source error, null otherwise
 */
export function detectInactiveSourceToolError(
  this: ClaudeAgent,
  event: AgentEvent,
  toolIndex: ToolIndex,
): { sourceSlug: string; toolName: string; input: unknown } | null {
  if (event.type !== 'tool_result' || !event.isError) return null;

  const resultStr = typeof event.result === 'string' ? event.result : '';

  // Try to extract tool name from error message patterns:
  // - "No such tool available: mcp__slack__api_slack"
  // - "Error: Tool 'mcp__slack__api_slack' not found"
  let toolName: string | null = null;

  // Pattern 1: "No such tool available: {toolName}" or "No tool available: {toolName}"
  // Note: SDK wraps in XML tags like "</tool_use_error>", so we stop at '<' to avoid capturing the tag
  const noSuchToolMatch = resultStr.match(/No (?:such )?tool available:\s*([^\s<]+)/i);
  if (noSuchToolMatch?.[1]) {
    toolName = noSuchToolMatch[1];
  }

  // Pattern 2: "Tool '{toolName}' not found" or "Tool `{toolName}` not found"
  if (!toolName) {
    const toolNotFoundMatch = resultStr.match(/Tool\s+['"`]([^'"`]+)['"`]\s+not found/i);
    if (toolNotFoundMatch?.[1]) {
      toolName = toolNotFoundMatch[1];
    }
  }

  // Fallback: try toolIndex if we couldn't extract from error
  if (!toolName) {
    const name = toolIndex.getName(event.toolUseId);
    if (name) {
      toolName = name;
    }
  }

  if (!toolName) return null;

  // Check if it's an MCP tool (mcp__{slug}__{toolname})
  if (!toolName.startsWith('mcp__')) return null;

  const parts = toolName.split('__');
  if (parts.length < 3) return null;

  // parts[1] is guaranteed to exist since we checked parts.length >= 3
  const sourceSlug = parts[1]!;

  // Check if source exists but is inactive
  const sourceExists = this.sourceManager.getAllSources().some((s) => s.config.slug === sourceSlug);
  const isActive = this.sourceManager.isSourceActive(sourceSlug);

  if (sourceExists && !isActive) {
    // Get input from toolIndex
    const input = toolIndex.getInput(event.toolUseId);
    return { sourceSlug, toolName, input: input ?? {} };
  }

  return null;
}
