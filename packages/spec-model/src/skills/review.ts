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
 * - RVW-1: a thread has a kind (`FINDING_KINDS`), and the rule compares kinds: the one a comment is given, or the one its
 *   label says (`kindOfLabel`). An open thread is of its own kind and of every kind one of its comments has as a label, so a
 *   review does not write anew what a person sorted differently. `placesOfMoved` says where words that are no longer in the
 *   document as they were quoted stand now, moved and slightly changed.
 * - RVW-3: the review skills give the kind in a field of its own, and their text has no label: `withoutLabel` takes away one that
 *   a model writes all the same. A project that changed its copy of a skill of before goes on with labels.
 */
import { wordsOf } from '../source-anchors.ts';

/** The kinds of finding, in the order a review lists them. */
export const REVIEW_LABELS = ['Ambiguity', 'Gap', 'Conflict', 'Duplicate'] as const;
export type ReviewLabel = (typeof REVIEW_LABELS)[number];

/**
 * RVW-1: what is wrong with a passage, the heaviest first: it says the opposite of another place, something is not said, it can
 * be read in two ways, it is written twice, or the code does something else.
 */
export const FINDING_KINDS = ['contradicts', 'missing', 'unclear', 'twice', 'differs'] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];

/** The kind that each label of a review stands for. */
export const KIND_OF_LABEL: Readonly<Record<ReviewLabel, FindingKind>> = { Ambiguity: 'unclear', Gap: 'missing', Conflict: 'contradicts', Duplicate: 'twice' };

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

/** RVW-1: the kind a comment's label says (`Gap: …` is `missing`), or null for a body without one. */
export function kindOfLabel(body: string): FindingKind | null {
  const label = reviewLabelOf(body);
  return label ? KIND_OF_LABEL[label] : null;
}

/** RVW-3: the text of a finding of `kind` without the label that says the same (`**Gap:** nothing says …` is `Nothing says …`); any other text as it is. */
export function withoutLabel(body: string, kind: FindingKind): string {
  if (kindOfLabel(body) !== kind) return body;
  const [label] = LABEL.exec(body)!;
  // the marks that end with the label (`**Gap:** x`), or go on after it (`**Gap: x**`)
  const opened = /^[\s>]*([*_]*)/.exec(label)![1]!;
  const [after] = /^[*_]*/.exec(body.slice(label.length))!;
  const open = after || /[*_]\s*[:\u2013\u2014-]$/.test(label) ? '' : opened;
  const rest = body.slice(label.length + after.length).trimStart();
  return rest.trim() === '' ? body : open + rest.charAt(0).toUpperCase() + rest.slice(1);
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

/** An open thread as the rule reads it: the passage it is on (null: the whole document), its kind and its comments' bodies. */
export interface ReviewThread {
  quote: string | null;
  bodies: readonly string[];
  kind?: FindingKind | null;
}

/** A new comment as the rule reads it: `kind` is the one it is given, otherwise its label says it. */
export interface ReviewComment {
  quote: string | null;
  body: string;
  /** The text of the block (a paragraph, a list item, a heading) the passage is in, when known. */
  block?: string | null;
  kind?: FindingKind | null;
}

/**
 * Whether the thread says the same is wrong as the comment would, wherever the two are. Of two disagreements that name a
 * requirement or criterion the kind and the number decide (SYNC-2.2); otherwise the kind: the thread's own, or the label of
 * one of its comments. On the whole document a disagreement about one criterion is not the same as a finding that names none.
 */
export function saysTheSame(comment: ReviewComment, thread: ReviewThread): boolean {
  const kind = comment.kind ?? kindOfLabel(comment.body);
  const step = inStepFindingOf(comment.body);
  const steps = thread.bodies.flatMap((b) => inStepFindingOf(b) ?? []);
  if (step && steps.length > 0) return steps.some((other) => other.kind === step.kind && other.ref === step.ref);
  if (kind === null || (comment.quote === null && (step !== null || steps.length > 0))) return false;
  return thread.kind === kind || thread.bodies.some((b) => kindOfLabel(b) === kind);
}

/**
 * Whether the open thread `thread` already makes the finding a new comment `body` on `quote` (in `block`, when known)
 * would: it is on the same passage (`samePassage`) and `saysTheSame`.
 */
export function sameFinding(comment: ReviewComment, thread: ReviewThread): boolean {
  return samePassage(comment.quote, thread.quote, comment.block) && saysTheSame(comment, thread);
}

/** The share of a quote's words a block must have for the quote to have moved there, and the fewest words that say anything. */
const MOVED_SHARE = 0.75;
const MOVED_MIN_WORDS = 4;

/**
 * RVW-1: which of the document's `blocks` hold `quote` now, whose words are no longer in the document as they were quoted: the
 * one with the most of its words, at least three quarters of them; of a quote over several blocks, those that have three
 * quarters of their own words from it. None when two blocks fit equally well, or for a quote of fewer than four words: it
 * could be any of them.
 */
export function placesOfMoved(quote: string, blocks: readonly string[]): number[] {
  const wanted = wordsOf(quote);
  if (wanted.length < MOVED_MIN_WORDS) return [];
  const counts = new Map<string, number>();
  for (const w of wanted) counts.set(w, (counts.get(w) ?? 0) + 1);
  const parts: number[] = [];
  let whole: number[] = [];
  let best = MOVED_SHARE;
  blocks.forEach((block, i) => {
    const words = wordsOf(block);
    const fewer = Math.min(words.length, wanted.length);
    if (fewer < MOVED_MIN_WORDS) return;
    const left = new Map(counts);
    let shared = 0;
    for (const w of words) {
      const n = left.get(w) ?? 0;
      if (n === 0) continue;
      left.set(w, n - 1);
      shared++;
    }
    const share = shared / fewer;
    if (share < MOVED_SHARE) return;
    // a block much shorter than the quote is one of the several that were quoted
    if (words.length < wanted.length * MOVED_SHARE) return void parts.push(i);
    if (share < best) return;
    whole = share > best ? [i] : [...whole, i];
    best = share;
  });
  if (whole.length === 1) return whole;
  return whole.length === 0 ? parts : [];
}
