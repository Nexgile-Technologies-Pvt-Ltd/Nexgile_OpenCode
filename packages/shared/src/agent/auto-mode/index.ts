/**
 * Auto mode's reviewer, ported from the Nexgile Coding Agent
 * (`src/core/auto-mode/`): the never-auto list, the two tightenings of
 * approvals, the reviewer's prompt and input, one check on a model the caller
 * reaches, and the block counters that pause it.
 *
 * Pure logic only; nothing here is wired into the app yet. Doc comments keep
 * the source's reasoning and issue numbers, which say what each rule is for,
 * not code in this repository.
 */

export { NEVER_AUTO_CATEGORIES, NEVER_AUTO_CATEGORY_WORDS, installsSoftware, neverAutoCategory } from './never-auto.ts';
export type { NeverAutoAction, NeverAutoCategory, NeverAutoContext } from './never-auto.ts';

export { isArbitraryExecutionPrefix, isArbitraryExecutionShellRule, isCriticalPathRemoval } from './grants.ts';

export {
  AUTO_MODE_REPLY_INSTRUCTION,
  AUTO_MODE_RETRY_PROMPT,
  AUTO_MODE_SYSTEM_PROMPT,
  parseAutoModeVerdict,
  redactReason,
  SCREEN_DEFECTS,
} from './classifier-prompt.ts';

export {
  AUTO_MODE_ACTION_MAX_CHARS,
  AUTO_MODE_CHANGE_MAX_CHARS,
  AUTO_MODE_TOOL_CALL_MAX_CHARS,
  AUTO_MODE_TOOL_CALLS_MAX,
  AUTO_MODE_TURN_MAX_CHARS,
  AUTO_MODE_USER_TEXT_MAX_CHARS,
  buildReviewInput,
  changeLines,
  defang,
  NO_LINES_CHANGED,
  priorToolCalls,
  renderUserTurns,
  TURN_FROM,
  userTurns,
} from './transcript.ts';
export type {
  PriorToolCall,
  ReviewAction,
  ReviewFacts,
  ReviewInput,
  ReviewTurn,
  TurnFrom,
  UserTurn,
} from './transcript.ts';

export { classifyWithModel } from './classifier.ts';
export type { AutoModeAsk, AutoModeClassification } from './classifier.ts';

export { AutoModeController } from './controller.ts';
export type { AutoModeTaskState } from './controller.ts';

export {
  AUTO_MODE_BLOCK_CATEGORIES,
  AUTO_MODE_DEFAULT_TIMEOUT_MS,
  AUTO_MODE_ENVIRONMENT_NOTES_MAX_CHARS,
  AUTO_MODE_MAX_CONSECUTIVE_DENIALS,
  AUTO_MODE_MAX_TOTAL_DENIALS,
  AUTO_MODE_REASON_MAX_CHARS,
  AUTO_MODE_TIMEOUT_MAX_MS,
  AUTO_MODE_TIMEOUT_MIN_MS,
  autoModeBlockCategorySchema,
  autoModeVerdictSchema,
  resolveAutoModeEnvironmentNotes,
  resolveAutoModeTimeoutMs,
} from './types.ts';
export type { AutoModeBlockCategory, AutoModePause, AutoModeVerdict } from './types.ts';
