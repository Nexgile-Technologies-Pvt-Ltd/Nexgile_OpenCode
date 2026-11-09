/**
 * Building the SDK user message from text and attachments.
 *
 * Part of ClaudeAgent, split out of claude-agent.ts (issue #90). Functions that take
 * `this: ClaudeAgent` are the bodies of ClaudeAgent methods; the class delegates to them.
 */

import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { largePdfNote, shouldInlinePdf } from '../pdf-inline.ts'
import type { FileAttachment } from '../../utils/files.ts'
import { getPermissionModeDiagnostics } from '../mode-manager.ts'
import { getSessionPlansPath } from '../../sessions/storage.ts'
import type { ContentBlockParam } from './constants.ts'
import type { ClaudeAgent } from '../claude-agent.ts'

// formatSourceState() and getAuthToolName() are now delegated to this.sourceManager

/**
 * Volatile per-turn context: the source state plus, when the memory settings changed since the
 * system prompt was pinned, the memory policy update (it must ride the user-message tail).
 */
function withMemoryNotice(sourceState: string, memoryNotice: string | null): string {
  return [sourceState, memoryNotice].filter(Boolean).join('\n\n');
}

// buildRecoveryContext() is now inherited from BaseAgent
// formatWorkspaceCapabilities() is now in PromptBuilder

/**
 * Build a simple text prompt with embedded text file contents (for text-only messages)
 * Prepends date/time context for prompt caching optimization (keeps system prompt static)
 * Injects session state (including mode state) for every message
 */
export function buildTextPrompt(this: ClaudeAgent, text: string, attachments?: FileAttachment[]): string {
  const parts: string[] = [];

  // Add context parts using centralized PromptBuilder
  // This includes: date/time, session state (with plansFolderPath),
  // workspace capabilities, and working directory context
  const textPromptDiagnostics = getPermissionModeDiagnostics(this.modeSessionId)
  this.debug(
    `[ModeSnapshot] sessionId=${this.modeSessionId} buildTextPrompt mode=${textPromptDiagnostics.permissionMode} ` +
    `modeVersion=${textPromptDiagnostics.modeVersion} changedBy=${textPromptDiagnostics.lastChangedBy} changedAt=${textPromptDiagnostics.lastChangedAt}`
  )
  const contextParts = this.promptBuilder.buildContextParts(
    { plansFolderPath: getSessionPlansPath(this.workspaceRootPath, this.modeSessionId) },
    withMemoryNotice(this.sourceManager.formatSourceState({ activeOnly: this._agentProfile === 'coding' }), this.memoryPolicyNotice())
  );

  parts.push(...contextParts);

  // Add file attachments with stored path info (agent uses Read tool to access content)
  // Text files are NOT embedded inline to prevent context overflow from large files
  if (attachments) {
    for (const attachment of attachments) {
      if (attachment.storedPath) {
        let pathInfo = `[Attached file: ${attachment.name}]`;
        pathInfo += `\n[Stored at: ${attachment.storedPath}]`;
        if (attachment.markdownPath) {
          pathInfo += `\n[Markdown version: ${attachment.markdownPath}]`;
        }
        parts.push(pathInfo);
      }
    }
  }

  // Add user's message
  if (text) {
    parts.push(text);
  }

  return parts.join('\n\n');
}

/**
 * Build an SDK user message with proper content blocks for binary attachments
 * Prepends date/time context for prompt caching optimization (keeps system prompt static)
 * Injects session state (including mode state) for every message
 */
export function buildSDKUserMessage(this: ClaudeAgent, text: string, attachments?: FileAttachment[]): SDKUserMessage {
  const contentBlocks: ContentBlockParam[] = [];

  // Add context parts using centralized PromptBuilder
  // This includes: date/time, session state (with plansFolderPath),
  // workspace capabilities, and working directory context
  const sdkPromptDiagnostics = getPermissionModeDiagnostics(this.modeSessionId)
  this.debug(
    `[ModeSnapshot] sessionId=${this.modeSessionId} buildSDKUserMessage mode=${sdkPromptDiagnostics.permissionMode} ` +
    `modeVersion=${sdkPromptDiagnostics.modeVersion} changedBy=${sdkPromptDiagnostics.lastChangedBy} changedAt=${sdkPromptDiagnostics.lastChangedAt}`
  )
  const contextParts = this.promptBuilder.buildContextParts(
    { plansFolderPath: getSessionPlansPath(this.workspaceRootPath, this.modeSessionId) },
    withMemoryNotice(this.sourceManager.formatSourceState({ activeOnly: this._agentProfile === 'coding' }), this.memoryPolicyNotice())
  );

  for (const part of contextParts) {
    contentBlocks.push({ type: 'text', text: part });
  }

  // Add attachments - images/PDFs are uploaded inline, text files are path-only
  // Text files are NOT embedded to prevent context overflow; agent uses Read tool
  if (attachments) {
    for (const attachment of attachments) {
      // Add path info text block so the agent knows where the file is stored
      // This enables the agent to use the Read tool to access text/office files
      if (attachment.storedPath) {
        let pathInfo = `[Attached file: ${attachment.name}]\n[Stored at: ${attachment.storedPath}]`;
        if (attachment.markdownPath) {
          pathInfo += `\n[Markdown version: ${attachment.markdownPath}]`;
        }
        contentBlocks.push({
          type: 'text',
          text: pathInfo,
        });
      }

      // Only images and PDFs are uploaded inline (agent cannot read these with Read tool)
      if (attachment.type === 'image' && attachment.base64) {
        const mediaType = this.mapImageMediaType(attachment.mimeType);
        if (mediaType) {
          contentBlocks.push({
            type: 'image',
            source: {
              type: 'base64',
              media_type: mediaType,
              data: attachment.base64,
            },
          });
        }
      } else if (attachment.type === 'pdf' && attachment.base64) {
        if (attachment.storedPath && !shouldInlinePdf(attachment)) {
          // Too big for the request (32 MB API limit, re-sent every turn): read from disk
          contentBlocks.push({ type: 'text', text: largePdfNote(attachment) });
        } else {
          contentBlocks.push({
            type: 'document',
            source: {
              type: 'base64',
              media_type: 'application/pdf',
              data: attachment.base64,
            },
          });
        }
      }
      // Text files: path info already added above, agent uses Read tool to access content
    }
  }

  // Add user's text message
  if (text.trim()) {
    contentBlocks.push({ type: 'text', text });
  }

  return {
    type: 'user',
    message: {
      role: 'user',
      content: contentBlocks,
    },
    parent_tool_use_id: null,
    // Session resumption is handled by options.resume, not here
    // Setting session_id here with resume option causes SDK to return empty response
    session_id: '',
  } as SDKUserMessage;
}

/**
 * Map file MIME types to SDK-supported image types
 */
export function mapImageMediaType(this: ClaudeAgent, mimeType?: string): 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp' | null {
  if (!mimeType) return null;
  const supported: Record<string, 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp'> = {
    'image/jpeg': 'image/jpeg',
    'image/png': 'image/png',
    'image/gif': 'image/gif',
    'image/webp': 'image/webp',
  };
  return supported[mimeType] || null;
}
