/**
 * Answers to a plan `plan_exit` showed, as the Nexgile Coding Agent reads them (PlanExitTool.ts,
 * tools/planReview.ts, shared/planReview.ts):
 *
 * - Proceed (`implement`, the agent's `implementReview`): the chat switches to Code and implements
 *   the plan; comments waiting on the plan go with it.
 * - Review (`refine`, the agent's `keepPlanning`): overall feedback and comments on selected plan
 *   text; the agent revises the plan file and calls `plan_exit` again.
 * - Start a new session (`fresh`, the agent's `newSession`): a new Code chat reads the plan file.
 * - A reply typed in the chat while the plan waits: keep planning, with guidance.
 *
 * After keep planning, `plan_exit` refuses an unchanged plan file (session-tools-core
 * `UNCHANGED_PLAN_RESULT`). The texts the model reads are the agent's.
 *
 * Browser-safe: the chat builds the new session's first message with it too.
 */

/** One comment on a selected excerpt of the plan (Coding Agent `PlanReviewComment`). */
export interface PlanReviewComment {
  /** The full selected plan text, with whitespace normalized. */
  quote: string;
  comment: string;
}

export interface PlanReview {
  feedback: string;
  comments: PlanReviewComment[];
}

/** Longest excerpt kept from a selection (Coding Agent `MAX_EXCERPT_LENGTH`). The comment is never cut. */
const MAX_EXCERPT_LENGTH = 280;

/** After a reply typed in the chat instead of a choice (Coding Agent `FREE_TEXT_GUIDANCE`). */
export const FREE_TEXT_GUIDANCE =
  'The user answered in their own words instead of choosing an option. Act on what they said: '
  + 'if they asked for changes, make them in the plan file, then call plan_exit again; '
  + 'if they want to review the plan themselves or to stop for now, end with attempt_completion, name the plan file, and do not call plan_exit again; '
  + 'if they want it implemented now, use switch_mode to switch to Code.';

/** The user's words as the agent reads them (Coding Agent `formatUserMessage`). */
function userWords(text: string): string {
  return `<user_message>\n${text}\n</user_message>`;
}

/** A selection reduced to one line, capped (Coding Agent `normalizePlanExcerpt`). */
export function normalizePlanExcerpt(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > MAX_EXCERPT_LENGTH ? `${flat.slice(0, MAX_EXCERPT_LENGTH - 1).trimEnd()}…` : flat;
}

/** Well-formed comments only, each excerpt normalised (Coding Agent `cleanPlanReviewComments`). */
export function cleanPlanReviewComments(comments: unknown): PlanReviewComment[] {
  const cleaned: PlanReviewComment[] = [];
  for (const entry of Array.isArray(comments) ? comments : []) {
    const candidate = entry as Partial<PlanReviewComment> | null;
    const comment = typeof candidate?.comment === 'string' ? candidate.comment.trim() : '';
    // Keep the entire selection for the agent. A display-length excerpt can point at only
    // the start of a paragraph and lose the scope of the requested change.
    const quote = typeof candidate?.quote === 'string' ? candidate.quote.replace(/\s+/g, ' ').trim() : '';
    // An excerpt alone is kept: highlighting a line and sending it is a way of pointing at it
    if (comment || quote) cleaned.push({ quote, comment });
  }
  return cleaned;
}

/** A review as it arrives from the chat: trimmed feedback, cleaned comments. */
export function cleanPlanReview(review: unknown): PlanReview {
  const value = (review ?? {}) as { feedback?: unknown; comments?: unknown };
  return {
    feedback: typeof value.feedback === 'string' ? value.feedback.trim() : '',
    comments: cleanPlanReviewComments(value.comments),
  };
}

/** The comments as the model reads them, each under its excerpt (Coding Agent `formatPlanCommentsForModel`). */
export function formatPlanCommentsForModel(comments: PlanReviewComment[], wrap: (comment: string) => string = userWords): string {
  if (comments.length === 0) return '';
  const parts: string[] = ['<plan_comments>\n'];
  comments.forEach((entry, index) => {
    parts.push(`${index > 0 ? '\n\n' : ''}${index + 1}. `);
    parts.push(entry.quote ? `On "${entry.quote}":` : 'On the plan:');
    if (entry.comment) parts.push('\n', wrap(entry.comment));
  });
  parts.push('\n</plan_comments>');
  return parts.join('');
}

/** The user's words from a review, for the chat (Coding Agent `formatPlanFeedbackEcho`). */
export function formatPlanFeedbackEcho(review: PlanReview): string {
  const entries: string[] = review.feedback ? [review.feedback] : [];
  for (const entry of review.comments) {
    const quote = entry.quote ? `> ${entry.quote}` : '';
    entries.push([quote, entry.comment].filter(Boolean).join('\n'));
  }
  return entries.join('\n\n');
}

/** A result with the user's words from the review after it (Coding Agent `withUserWords`). */
function withUserWords(result: string, review: PlanReview): string {
  const parts = [result];
  if (review.feedback) parts.push(userWords(review.feedback));
  const comments = formatPlanCommentsForModel(review.comments);
  if (comments) parts.push(comments);
  return parts.join('\n\n');
}

/** What the agent reads after Proceed (Coding Agent `implementReview`). */
export function planImplementText(displayPath: string, review: PlanReview): string {
  return withUserWords(`Plan saved at ${displayPath}. You are now in Code mode. Implement the plan in that file.`, review);
}

/** What the agent reads after Review, or a bare "keep planning" (Coding Agent `keepPlanning`). */
export function planKeepPlanningText(displayPath: string, review: PlanReview): string {
  const told = !!review.feedback || review.comments.length > 0;
  const selectionGuidance = review.comments.some(entry => entry.quote && entry.comment)
    ? ' Each comment under "On" applies only to its quoted passage. For example, "make it shorter" means shorten that passage, not the whole plan. Preserve all unrelated sections and their detail. Wider changes require overall feedback or a comment on the whole plan without a quote. If a quoted passage cannot be located unambiguously, ask for clarification instead of rewriting the plan.'
    : '';
  return withUserWords(
    told
      ? `Plan saved at ${displayPath}. Revise that file as the user asks below. Do not implement yet. When the revised plan is saved, call plan_exit again.${selectionGuidance}`
      : `Plan saved at ${displayPath}. The user chose to keep planning but did not say what to change. Ask them what to change with ask_followup_question; do not guess. Do not implement yet, and do not call plan_exit again until the plan file has changed.`,
    review,
  );
}

/** Said with a reply the user typed while the plan waited (Coding Agent free-text answer). */
export function planFreeTextGuidance(displayPath: string): string {
  return `Plan saved at ${displayPath}. ${FREE_TEXT_GUIDANCE}`;
}

/** The new session's first message: a reference to the plan, then the review (Coding Agent `newSessionMessage`). */
export function planNewSessionMessage(displayPath: string, review: PlanReview = { feedback: '', comments: [] }): string {
  let text = `Plan file: ${displayPath}\nRead this file first and treat it as the source of truth for implementation.`;
  if (review.feedback) text += `\n\n${review.feedback}`;
  const comments = formatPlanCommentsForModel(review.comments, comment => comment);
  if (comments) text += `\n\n${comments}`;
  return text;
}
