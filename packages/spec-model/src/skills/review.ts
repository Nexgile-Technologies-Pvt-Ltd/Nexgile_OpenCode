/**
 * GRN-4.1: what the built-in review skills (**Review requirements**, `builtin/review-requirements`, and GRN-4.2's
 * **Review design**, `builtin/review-design`) and the platform agree on about a review comment.
 *
 * - A finding is a comment thread whose body starts with its kind's label: `Ambiguity:`, `Gap:`, `Conflict:` or
 *   `Duplicate:` (`reviewLabelOf` also reads it in bold, `**Gap:**`, or followed by a dash).
 * - **The no-duplicate rule**: a finding that an open thread of the document already makes is not written again
 *   (`sameFinding`). The thread is on the same passage (the quoted texts, spaces folded, are equal, or the shorter, of
 *   at least `REVIEW_PASSAGE_MIN_CHARS`, lies in the longer; or the thread's quote, of at least that many characters,
 *   lies in the block of the document the new passage is in: the same criterion, paragraph or heading; both on the
 *   whole document counts too), and one of its
 *   comments starts with the new comment's label. A comment without a label is never held back: the rule is the
 *   review's, not a filter of every comment. `comment_on_document` applies it and answers with that thread
 *   (`existing: true`); the skill harness applies the same function.
 * - A review with nothing to report says `REVIEW_NOTHING_BLOCKS`.
 * - SYNC-2.2: the same rule holds the disagreements of **Requirements and design in step**
 *   (`builtin/requirements-and-design-in-step`), whose automation runs again on every edit: a body that starts with
 *   its kind and the requirement or criterion it concerns (`**Contradicts criterion 1.2:**`, `**Not designed:
 *   requirement 3**`, `**Goes beyond requirement 1:**`, `inStepFindingOf`) is the same finding as an open thread on the
 *   same passage with a comment of the same kind about the same number. Two requirements that are not designed are two
 *   findings on the whole design; a comment of another kind or number is written.
 */

/** The kinds of finding, in the order a review lists them. */
export const REVIEW_LABELS = ['Ambiguity', 'Gap', 'Conflict', 'Duplicate'] as const;
export type ReviewLabel = (typeof REVIEW_LABELS)[number];

/** What a review with no finding says, word for word. */
export const REVIEW_NOTHING_BLOCKS = 'Nothing that blocks building';

/** A quote shorter than this lying in a longer one is not the same passage (a word such as "order" is in many). */
export const REVIEW_PASSAGE_MIN_CHARS = 12;

const LABEL = new RegExp(`^[\\s>*_]*(${REVIEW_LABELS.join('|')})[*_]*\\s*(?::|[-\u2013\u2014](?=\\s))`, 'i');

/** The review label a comment's body starts with (`Conflict: …`, `**Gap:** …`, `Ambiguity — …`), or null. */
export function reviewLabelOf(body: string): ReviewLabel | null {
  const m = LABEL.exec(body);
  if (!m) return null;
  const word = m[1]!.toLowerCase();
  return REVIEW_LABELS.find((l) => l.toLowerCase() === word) ?? null;
}

/** SYNC-2.2: the kinds of disagreement of Requirements and design in step, in the order its skill lists them. */
export const IN_STEP_KINDS = ['Contradicts', 'Not designed', 'Goes beyond'] as const;
export type InStepKind = (typeof IN_STEP_KINDS)[number];

const IN_STEP = new RegExp(
  `^[\\s>*_]*(${IN_STEP_KINDS.join('|')})[*_]*\\s*(?:[:\u2013\u2014-]\\s*)?[*_]*\\s*(requirement|criterion)\\s+([0-9]{1,3}(?:\\.[0-9]{1,3})*)(?![0-9.]*[0-9])`,
  'i',
);

/**
 * The disagreement a comment's body starts with: its kind and the requirement or criterion it names by number
 * (`**Contradicts criterion 1.2:** …` is `{ kind: 'Contradicts', ref: 'criterion 1.2' }`), or null.
 */
export function inStepFindingOf(body: string): { kind: InStepKind; ref: string } | null {
  const m = IN_STEP.exec(body);
  if (!m) return null;
  const word = m[1]!.toLowerCase();
  const kind = IN_STEP_KINDS.find((k) => k.toLowerCase() === word);
  return kind ? { kind, ref: `${m[2]!.toLowerCase()} ${m[3]!}` } : null;
}

/** Whether a body is one the no-duplicate rule holds back when an open thread makes it: a review finding or a disagreement. */
export const isFindingBody = (body: string): boolean => reviewLabelOf(body) !== null || inStepFindingOf(body) !== null;

/** Spaces of any kind folded to one, trimmed. */
export const foldSpaces = (text: string): string => text.replace(/\s+/g, ' ').trim();

/**
 * Whether two quoted passages are the same for the no-duplicate rule; null is the whole document. `block`, when known,
 * is the text of the block (a paragraph, a list item, a heading) passage `a` is in: `b` lying in it is the same passage
 * too (another phrase of the same criterion).
 */
export function samePassage(a: string | null, b: string | null, block?: string | null): boolean {
  if (a === null || b === null) return a === b;
  const x = foldSpaces(a);
  const y = foldSpaces(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  if (short.length >= REVIEW_PASSAGE_MIN_CHARS && long.includes(short)) return true;
  return y.length >= REVIEW_PASSAGE_MIN_CHARS && typeof block === 'string' && foldSpaces(block).includes(y) && foldSpaces(block).includes(x);
}

/** An open thread as the rule reads it: the passage it is on (null: the whole document) and its comments' bodies. */
export interface ReviewThread {
  quote: string | null;
  bodies: readonly string[];
}

/**
 * Whether the open thread `thread` already makes the finding a new comment `body` on `quote` (in `block`, when known)
 * would: the body starts with a review label, the thread is on the same passage, and one of its comments starts with
 * the same label; or (SYNC-2.2) the body starts with a disagreement's kind and number, and one of the thread's comments
 * starts with the same kind and number, on the same passage.
 */
export function sameFinding(comment: { quote: string | null; body: string; block?: string | null }, thread: ReviewThread): boolean {
  const label = reviewLabelOf(comment.body);
  if (label !== null) return samePassage(comment.quote, thread.quote, comment.block) && thread.bodies.some((b) => reviewLabelOf(b) === label);
  // SYNC-2.2: a disagreement of Requirements and design in step, by its kind and number
  const step = inStepFindingOf(comment.body);
  if (step === null || !samePassage(comment.quote, thread.quote, comment.block)) return false;
  return thread.bodies.some((b) => {
    const other = inStepFindingOf(b);
    return other !== null && other.kind === step.kind && other.ref === step.ref;
  });
}
