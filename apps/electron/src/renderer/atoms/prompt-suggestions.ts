/**
 * Suggest next message (Settings → Input), as Claude Code does: after a reply the empty message
 * box shows a grey guess at what the person will type next. Tab puts it in the box; Enter on the
 * empty box sends it; typing anything else hides it.
 *
 * Kept here per chat (not in the message box) because the guess arrives from the server
 * (`prompt_suggestion`) whether or not the chat's box is mounted. A message in the chat
 * (`user_message`, App) or a send from the box takes it away.
 */
import { atom } from 'jotai'

export interface PromptSuggestion {
  text: string
  /** The reply it follows */
  messageId: string
}

/** The current guess per session */
export const promptSuggestionsAtom = atom<Record<string, PromptSuggestion>>({})

/** The state with the session's guess set (replacing an older one) */
export function withPromptSuggestion(state: Record<string, PromptSuggestion>, sessionId: string, suggestion: PromptSuggestion): Record<string, PromptSuggestion> {
  return { ...state, [sessionId]: suggestion }
}

/** The state without the session's guess (unchanged when it has none) */
export function withoutPromptSuggestion(state: Record<string, PromptSuggestion>, sessionId: string): Record<string, PromptSuggestion> {
  if (!(sessionId in state)) return state
  const next = { ...state }
  delete next[sessionId]
  return next
}

/**
 * The guess the box shows now, or undefined: only while the box is empty and the chat is not
 * working (a typed character, an attachment or a running turn hides it).
 */
export function visiblePromptSuggestion(
  suggestion: PromptSuggestion | undefined,
  box: { input: string; hasAttachments: boolean; isProcessing: boolean; disabled: boolean },
): string | undefined {
  if (!suggestion || box.isProcessing || box.disabled || box.hasAttachments) return undefined
  if (box.input.length > 0) return undefined
  return suggestion.text
}
