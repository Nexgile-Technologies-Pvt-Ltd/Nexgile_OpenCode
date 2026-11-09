/**
 * Mapping of thinking levels to Claude Agent SDK thinking options.
 *
 * Split out of claude-agent.ts (issue #90); claude-agent.ts re-exports the public names.
 */

import type { Options } from '@anthropic-ai/claude-agent-sdk'
import type { BackendConfig } from '../backend/types.ts'
import { isClaudeModel, isAdaptiveThinkingAlwaysOnModel } from '../../config/models.ts'
import { type ThinkingLevel, THINKING_TO_EFFORT, getThinkingTokens } from '../thinking-levels.ts'

export function resolveClaudeThinkingOptions(args: {
  thinkingLevel: ThinkingLevel;
  model: string;
  providerType?: BackendConfig['providerType'];
  minimizeThinking: boolean;
}): Partial<Options> {
  const { thinkingLevel, model, providerType, minimizeThinking } = args;
  const isClaude = isClaudeModel(model);
  const effort = THINKING_TO_EFFORT[thinkingLevel];
  const isHaiku = model.toLowerCase().includes('haiku');
  // Always-on adaptive thinking models (Fable/Mythos, the 5.5 family) reject
  // `thinking: { type: 'disabled' }`. There's no way to turn thinking off;
  // the lowest we can go is adaptive + 'low' effort.
  const adaptiveAlwaysOn = isAdaptiveThinkingAlwaysOnModel(model);
  // Haiku before 5.5 has budget-based thinking only; Haiku 5.5 is adaptive-only.
  const supportsAdaptiveThinking = isClaude && (!isHaiku || adaptiveAlwaysOn);

  if (minimizeThinking || !isClaude || !effort) {
    if (adaptiveAlwaysOn) {
      return { thinking: { type: 'adaptive' as const }, effort: 'low' as const };
    }
    return supportsAdaptiveThinking
      ? { thinking: { type: 'disabled' as const } }
      : { maxThinkingTokens: 0 };
  }

  if (supportsAdaptiveThinking) {
    return {
      thinking: { type: 'adaptive' as const },
      effort,
    };
  }

  return {
    maxThinkingTokens: getThinkingTokens(thinkingLevel, model),
  };
}

/** Identity of a thinking configuration, to tell whether a live query needs updating. */
export function claudeThinkingKey(thinking: Partial<Options>): string {
  return JSON.stringify({
    effort: thinking.effort ?? null,
    tokens: thinking.maxThinkingTokens ?? null,
    disabled: thinking.thinking?.type === 'disabled',
  });
}
