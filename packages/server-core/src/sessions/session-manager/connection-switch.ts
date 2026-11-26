/**
 * Moving a chat that already started to another connection (another provider's model), in place.
 *
 * A chat is locked to its connection on its first message (agent-factory). Between two Pi
 * connections it can still move: the Pi engine keeps the chat's conversation in the chat's folder
 * (`.pi-sessions`) and reloads it when its next process starts, and Pi converts a conversation for
 * another provider (thinking as text, tool-call ids normalised), so the new model gets the whole
 * history, tool calls and results included. The Claude SDK engine (a direct Anthropic API
 * connection) keeps its own conversation that no other engine can take, so a chat never moves to
 * or from it: such a model starts a new chat.
 *
 * Pure: the session code passes in what it knows.
 */

import { isPiProvider, type LlmConnection, type LlmProviderType } from '@nexgile/shared/config'

/** Why a chat cannot move to `target` now, in the person's words; null when it can. */
export function connectionSwitchRefusal(args: {
  current: Pick<LlmConnection, 'providerType' | 'name'> | null
  target: Pick<LlmConnection, 'providerType' | 'name'>
  /** A reply is running. */
  processing: boolean
  /** The chat's context now, in tokens; undefined when not known. */
  usedTokens?: number
  /** The new model's context window, in tokens; undefined when not known. */
  targetWindow?: number
}): string | null {
  const { current, target } = args
  if (!current || !sameEngine(current.providerType, target.providerType)) {
    return `${target.name} runs on another engine than this chat, so it cannot take this conversation over: start a new chat to use it.`
  }
  if (args.processing) return 'Stop the reply, then switch the model.'
  if (args.usedTokens !== undefined && args.targetWindow !== undefined && args.usedTokens > args.targetWindow) {
    return `This conversation (${formatTokens(args.usedTokens)} tokens) is larger than the new model's context window (${formatTokens(args.targetWindow)}). Run /compact first, then switch.`
  }
  return null
}

/** Whether a chat can move between connections of these two provider types (both on Pi). */
export function sameEngine(a: LlmProviderType, b: LlmProviderType): boolean {
  return isPiProvider(a) && isPiProvider(b)
}

/** A connection model's context window, when the connection lists it. */
export function connectionModelWindow(connection: Pick<LlmConnection, 'models'>, modelId: string): number | undefined {
  for (const model of connection.models ?? []) {
    if (typeof model !== 'string' && model.id === modelId && model.contextWindow) return model.contextWindow
  }
  return undefined
}

function formatTokens(n: number): string {
  return n >= 1000 ? `${Math.round(n / 1000)}k` : String(n)
}
