/**
 * The Claude engine's guess at the person's next message (`prompt_suggestion`, sent after a
 * turn's `result` when the query runs with `promptSuggestions`) as an AgentEvent.
 *
 * Read in two places, so both go through this one function: between turns by the keep-alive
 * consumer (`routeBackgroundMessage`) and, when a turn's channel is still open, by the event adapter.
 */

import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { AgentEvent } from '@nexgile/core/types';
import { cleanPromptSuggestion } from '../../../utils/prompt-suggestion.ts';

type SDKPromptSuggestion = Extract<SDKMessage, { type: 'prompt_suggestion' }>;

/** The event for the message box, or null when the guess is not one to show. */
export function promptSuggestionEvent(message: SDKPromptSuggestion): AgentEvent | null {
  const suggestion = cleanPromptSuggestion(message.suggestion);
  return suggestion ? { type: 'prompt_suggestion', suggestion } : null;
}
