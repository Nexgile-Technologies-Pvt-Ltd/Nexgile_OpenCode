/**
 * Thinking Level Configuration
 *
 * Seven-tier thinking system for extended reasoning:
 * - OFF: No extended thinking (disabled), labelled "None" like the reference app (PRV-04)
 * - Minimal: the least reasoning, offered only for models that accept `minimal`
 *   (GPT-5 / -mini / -nano, Gemini Flash; see supportsMinimalReasoning)
 * - Low: Light reasoning, faster responses
 * - Medium: Balanced speed and reasoning (default)
 * - High: Deep reasoning for complex tasks
 * - XHigh: Extra-high reasoning — Anthropic's recommended level for Opus agentic/coding work
 * - Max: Maximum effort reasoning
 *
 * Session-level setting with workspace defaults.
 *
 * Provider mappings:
 * - Anthropic: adaptive thinking + effort levels (current Opus models). On models that
 *   don't accept `xhigh`, the Anthropic SDK silently falls back to `high`.
 * - Pi/OpenAI: reasoning_effort via Pi SDK levels, passed through 1:1 up to `max`.
 *   Pi clamps per model internally, so models without native `max` support
 *   (everything except GPT-5.6, GPT-6 and adaptive Claude) degrade to their own ceiling.
 */

/**
 * Ordered list of valid thinking level IDs. Single source of truth — the
 * `ThinkingLevel` type, `THINKING_LEVELS` metadata, the Zod schema in
 * `validators.ts`, and runtime validation/error messages all derive from this.
 *
 * Order is significant: it determines UI ordering (low → max).
 */
export const THINKING_LEVEL_IDS = [
  'off',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
] as const;

export type ThinkingLevel = (typeof THINKING_LEVEL_IDS)[number];

export interface ThinkingLevelDefinition {
  id: ThinkingLevel;
  /** Translation key for the display name (resolve with t() at render site) */
  nameKey: string;
  /** Translation key for the description (resolve with t() at render site) */
  descriptionKey: string;
}

/**
 * Available thinking levels with display metadata.
 * Used in UI dropdowns and for validation.
 *
 * Labels use translation keys — resolve with t(level.nameKey) in components.
 */
export const THINKING_LEVELS: readonly ThinkingLevelDefinition[] = [
  { id: 'off', nameKey: 'thinking.off', descriptionKey: 'thinking.offDesc' },
  { id: 'minimal', nameKey: 'thinking.minimal', descriptionKey: 'thinking.minimalDesc' },
  { id: 'low', nameKey: 'thinking.low', descriptionKey: 'thinking.lowDesc' },
  { id: 'medium', nameKey: 'thinking.medium', descriptionKey: 'thinking.mediumDesc' },
  { id: 'high', nameKey: 'thinking.high', descriptionKey: 'thinking.highDesc' },
  { id: 'xhigh', nameKey: 'thinking.xhigh', descriptionKey: 'thinking.xhighDesc' },
  { id: 'max', nameKey: 'thinking.max', descriptionKey: 'thinking.maxDesc' },
] as const;

/** Default thinking level for new sessions when workspace has no default */
export const DEFAULT_THINKING_LEVEL: ThinkingLevel = 'medium';

/**
 * Map ThinkingLevel to Anthropic SDK effort parameter.
 * Used with adaptive thinking (thinking: { type: 'adaptive' }).
 * Returns null for 'off' (thinking should be disabled entirely).
 */
export const THINKING_TO_EFFORT: Record<ThinkingLevel, 'low' | 'medium' | 'high' | 'xhigh' | 'max' | null> = {
  off: null,
  // Claude has no minimal effort: the lowest it takes
  minimal: 'low',
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: 'xhigh',
  max: 'max',
};

/**
 * Token budgets per model family.
 * Used as fallback for models that don't support adaptive thinking
 * (e.g., non-Claude models via OpenRouter/Ollama).
 *
 * Haiku max is 8k per Anthropic docs.
 * Sonnet/Opus can use up to 128k, but Anthropic recommends ≤32k for real-time use
 * (above 32k, batch processing is suggested to avoid timeouts).
 */
const TOKEN_BUDGETS = {
  haiku: {
    off: 0,
    minimal: 1_024,
    low: 2_000,
    medium: 4_000,
    high: 6_000,
    xhigh: 7_000,
    max: 8_000,
  },
  default: {
    off: 0,
    minimal: 1_024,
    low: 4_000,
    medium: 10_000,
    high: 20_000,
    xhigh: 26_000,
    max: 32_000,
  },
} as const;

/**
 * Get the thinking token budget for a given level and model.
 * Used as fallback for models that don't support adaptive thinking.
 *
 * @param level - The thinking level
 * @param modelId - The model ID (e.g., 'claude-haiku-4-5-20251001')
 * @returns Number of thinking tokens to allocate
 */
export function getThinkingTokens(level: ThinkingLevel, modelId: string): number {
  const isHaiku = modelId.toLowerCase().includes('haiku');
  const budgets = isHaiku ? TOKEN_BUDGETS.haiku : TOKEN_BUDGETS.default;
  return budgets[level];
}

/**
 * Get the translation key for a thinking level's display name.
 * Resolve with t() or i18n.t() at the call site.
 */
export function getThinkingLevelNameKey(level: ThinkingLevel): string {
  const def = THINKING_LEVELS.find((l) => l.id === level);
  return def?.nameKey ?? `thinking.${level}`;
}

/**
 * Validate that a value is a valid ThinkingLevel.
 */
export function isValidThinkingLevel(value: unknown): value is ThinkingLevel {
  return typeof value === 'string' && (THINKING_LEVEL_IDS as readonly string[]).includes(value);
}

/**
 * Normalize a persisted thinking level value, handling legacy values.
 * Maps the old 'think' value to 'medium' for backward compatibility.
 *
 * TODO: Remove the legacy 'think' compatibility path after old persisted session
 * and workspace data has realistically aged out across upgrades.
 *
 * @returns The normalized ThinkingLevel, or undefined if the value is invalid
 */
export function normalizeThinkingLevel(value: unknown): ThinkingLevel | undefined {
  if (value === 'think') return 'medium';
  if (isValidThinkingLevel(value)) return value;
  return undefined;
}

/**
 * The effort remembered for a model, as Claude Code keeps one per model (`modelSettings`): the one
 * last picked with that model, else the one last picked at all (its `effortLevel` default).
 */
export function rememberedEffortFor(
  remembered: { efforts?: Record<string, ThinkingLevel>; thinkingLevel?: ThinkingLevel } | null | undefined,
  model: string | undefined,
): ThinkingLevel | undefined {
  if (!remembered) return undefined;
  return (model ? remembered.efforts?.[model] : undefined) ?? remembered.thinkingLevel;
}

// ============================================================
// Minimal reasoning (PRV-04)
// ============================================================

/**
 * Model ids that take `minimal` as their reasoning effort when the catalog entry
 * does not say (connection models saved as plain ids or before the flag existed).
 * Matches the Pi catalog: GPT-5 / -mini / -nano (not 5.1 and later, which dropped
 * it), Gemini Flash up to 3.6 (3.7 and later dropped it), Flash-Lite and Helium. Provider prefixes (`pi/`, `openai/`, …) are ignored.
 */
const MINIMAL_REASONING_PATTERNS: readonly RegExp[] = [
  /^gpt-5(?:-mini|-nano)?(?:-\d{4}-\d{2}-\d{2})?(?::batch)?$/,
  /^gemini-(?:3(?:\.[0-6])?-flash(?:-lite)?|flash-lite|helium)(?:-[a-z0-9.-]+)?(?::batch)?$/,
]

/**
 * Whether a model accepts the `minimal` reasoning effort (sent as `minimal`). Uses
 * the catalog's `supportsMinimalReasoning` when the model carries it, else the
 * known model ids.
 */
export function supportsMinimalReasoning(
  model: string | { id: string; supportsMinimalReasoning?: boolean; supportsThinking?: boolean } | null | undefined,
): boolean {
  if (!model) return false
  if (typeof model !== 'string') {
    if (typeof model.supportsMinimalReasoning === 'boolean') return model.supportsMinimalReasoning
    if (model.supportsThinking === false) return false
  }
  const id = (typeof model === 'string' ? model : model.id).toLowerCase()
  const bare = id.split('/').pop() ?? id
  return MINIMAL_REASONING_PATTERNS.some(pattern => pattern.test(bare))
}

/** The thinking levels the pickers offer for a model: Minimal only where it is accepted. */
export function thinkingLevelsForModel(
  model: Parameters<typeof supportsMinimalReasoning>[0],
): readonly ThinkingLevelDefinition[] {
  return supportsMinimalReasoning(model) ? THINKING_LEVELS : THINKING_LEVELS.filter(level => level.id !== 'minimal')
}

/**
 * Opus 4.7, 4.8 and 5: Anthropic recommends `xhigh` for agentic work on them. Not on Opus 5.5 and
 * 5.6, where the effort levels were recalibrated and Anthropic says to start with `medium`.
 */
const XHIGH_RECOMMENDED_PATTERN = /claude-opus-(?:4[-.][7-9]|5)(?![0-9])(?![-.]\d{1,2}(?!\d))/

/**
 * The level the effort control marks "Default" for a model (COW-04): `xhigh` on Opus 4.7,
 * 4.8 and 5, where Anthropic recommends it for agentic and coding work, else the app's default level.
 */
export function recommendedThinkingLevel(
  model: string | { id: string } | null | undefined,
): ThinkingLevel {
  if (!model) return DEFAULT_THINKING_LEVEL
  const id = (typeof model === 'string' ? model : model.id).toLowerCase().replace(/\[1m\]$/, '')
  const bare = id.split('/').pop() ?? id
  return XHIGH_RECOMMENDED_PATTERN.test(bare) ? 'xhigh' : DEFAULT_THINKING_LEVEL
}
