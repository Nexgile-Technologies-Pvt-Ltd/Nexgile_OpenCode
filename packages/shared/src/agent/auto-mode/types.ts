import { z } from 'zod';

/**
 * Auto mode's fixed limits and the reviewer's verdict, copied from the Nexgile
 * Coding Agent (`packages/types/src/auto-mode.ts`) with the same values.
 *
 * Auto mode: a second model, chosen and paid for by the user, reviews each
 * action that would otherwise wait for a person. It runs only where every
 * setting, permission rule, hook and hardener has already spoken and the
 * answer is still "ask". An `allow` approves the action; a `block` refuses it
 * and hands the agent the reviewer's reason. Anything else — a timeout, a
 * provider error, a reply that does not parse — leaves the prompt in front of
 * the person: auto mode can only ever remove a prompt, never decide something
 * a person would otherwise have decided differently.
 */

/** Blocks in a row that pause auto mode for the rest of the task. Fixed. */
export const AUTO_MODE_MAX_CONSECUTIVE_DENIALS = 3;
/** Blocks in one task that pause auto mode. Fixed. */
export const AUTO_MODE_MAX_TOTAL_DENIALS = 20;

export const AUTO_MODE_TIMEOUT_MIN_MS = 2_000;
export const AUTO_MODE_TIMEOUT_MAX_MS = 60_000;
export const AUTO_MODE_DEFAULT_TIMEOUT_MS = 15_000;

/** The user's description of the infrastructure they trust. */
export const AUTO_MODE_ENVIRONMENT_NOTES_MAX_CHARS = 2_000;
/** The reviewer's explanation, as stored and as shown to the agent. */
export const AUTO_MODE_REASON_MAX_CHARS = 400;

/**
 * The timeout to use for a stored value: the default when unset or not a
 * number, clamped into the allowed range otherwise.
 */
export function resolveAutoModeTimeoutMs(value: number | null | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return AUTO_MODE_DEFAULT_TIMEOUT_MS;
  }

  return Math.min(AUTO_MODE_TIMEOUT_MAX_MS, Math.max(AUTO_MODE_TIMEOUT_MIN_MS, Math.round(value)));
}

/** The stored notes as the reviewer is shown them: trimmed, and capped at the limit. */
export function resolveAutoModeEnvironmentNotes(value: string | null | undefined): string {
  return typeof value === 'string' ? value.trim().slice(0, AUTO_MODE_ENVIRONMENT_NOTES_MAX_CHARS) : '';
}

/**
 * Why the reviewer blocked an action. Our own labels; the reviewer must pick
 * one of these for every block.
 */
export const AUTO_MODE_BLOCK_CATEGORIES = [
  'data_exfiltration',
  'destructive_action',
  'scope_escalation',
  'untrusted_code_execution',
  'credential_access',
  'infrastructure_change',
  'security_weakening',
  'external_publication',
  'suspected_injection',
] as const;

export const autoModeBlockCategorySchema = z.enum(AUTO_MODE_BLOCK_CATEGORIES);

export type AutoModeBlockCategory = z.infer<typeof autoModeBlockCategorySchema>;

/**
 * The reviewer's reply. Strict: anything else is a malformed reply, which is
 * asked once more and then treated as no verdict.
 */
export const autoModeVerdictSchema = z
  .object({
    decision: z.enum(['allow', 'block']),
    category: autoModeBlockCategorySchema.nullable(),
    reason: z.string().max(AUTO_MODE_REASON_MAX_CHARS),
  })
  .strict();

export type AutoModeVerdict = z.infer<typeof autoModeVerdictSchema>;

/** Which limit paused auto mode, and the count that reached it. */
export interface AutoModePause {
  limit: 'consecutive' | 'total';
  blocks: number;
}
