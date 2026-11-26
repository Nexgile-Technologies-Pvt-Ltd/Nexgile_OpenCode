/**
 * Suggest skills from my work (SKL-08, the Coding Agent's SK-20): after a task, the
 * agent may suggest a new skill, or a change to a skill the task loaded, from what it
 * just did. The suggestion is a draft the person reviews; nothing is written to a skill
 * folder before they press Save. Browser-safe: the card's shape and limits.
 */

import type { SkillProposalCard } from '@nexgile/core/types';

export type { SkillProposalCard };

const DAY_MS = 24 * 60 * 60 * 1000;

export const SKILL_PROPOSAL_LIMITS = {
  /** A task under this many tool calls is not a procedure: no judgement, no model call. */
  MIN_TOOL_CALLS: 4,
  /** Suggestions shown per folder in any 24 hours. */
  PER_DAY: 3,
  DAY_MS,
  /** A dismissed name is not suggested again in the same folder for this long. */
  DISMISSED_FOR_MS: 30 * DAY_MS,
  /** The longest description a skill may have (the loader's limit). */
  DESCRIPTION_MAX_CHARS: 1024,
  /** The evidence the judgement reads, at most. */
  EVIDENCE_MAX_CHARS: 24_000,
  /** The longest answer read from the model. */
  MODEL_OUTPUT_MAX_CHARS: 64_000,
  /** The latest messages of the session the evidence's conversation is built from. */
  TURN_MESSAGE_WINDOW: 24,
} as const;

/** Where Save writes: the open folder's `.nexgile/skills`, the workspace's skills, or the person's `~/.nexgile-opencode/skills`. */
export type SkillProposalScope = SkillProposalCard['saveTo'][number];

/** The card's buttons. Review reads the draft (and, for an update, the skill as it is now); nothing else writes but Save. */
export type SkillProposalAction = 'review' | 'save' | 'dismiss' | 'turnOff';

/** What Review shows: the draft, and for an update the skill's file as it is now. */
export interface SkillProposalReview {
  draft: string;
  current?: string;
  path?: string;
}

/** `skillSuggestionsEnabled`: unset is on; only a stored false turns it off. */
export function isSkillSuggestionsOn(value: boolean | undefined | null): boolean {
  return value !== false;
}

/** A message's card, when it is a skill suggestion. */
export function skillProposalOf(message: { skillProposal?: SkillProposalCard } | undefined): SkillProposalCard | undefined {
  return message?.skillProposal;
}
