/**
 * SSK-2.2: what a team wrote below the text that a skill came with. A project's copy of a skill Nexgile ships starts
 * with the shipped text, and its Editors add house rules under it (docs/specs/skills.md). A Draft or Refine prompt says
 * these lines a second time right before the answer, because a model went on with the forms of the long shipped text
 * and its examples (`buildSpecAgentJobPrompt`).
 */

/** The most characters of a skill's house rules that a prompt repeats; the skill itself holds them all. */
export const HOUSE_RULES_MAX_CHARS = 4_000;

/** A line as it is compared: its letters and digits only, because the editor writes other escapes, list marks and spaces. */
const compared = (line: string): string => line.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** Whether two texts say the same: what the editor alone writes differently does not count. */
export const isSameText = (a: string, b: string): boolean => compared(a) === compared(b);

/** The last line of a copy that the shipped text has too, counted from 0; -1 when it keeps none. */
export function lastSharedLine(copy: string, shipped: string): number {
  const theirs = new Set(shipped.split(/\r?\n/).map(compared).filter((line) => line !== ''));
  return copy.split(/\r?\n/).findLastIndex((line) => theirs.has(compared(line)));
}

/**
 * The lines of a copy below its last line that the shipped text has too, without the headings that hold nothing, or
 * null: nothing was added there, or the copy keeps no line of the shipped text (then all of it is the team's own).
 */
export function houseRulesOf(copy: string, shipped: string): string | null {
  const lines = copy.split(/\r?\n/);
  const last = lastSharedLine(copy, shipped);
  if (last < 0) return null;
  const added = lines.slice(last + 1);
  if (!added.some((line) => compared(line) !== '' && !/^\s{0,3}#{1,6}\s/.test(line))) return null;
  const text = added.join('\n').trim();
  if (text.length <= HOUSE_RULES_MAX_CHARS) return text;
  // whole lines only: half a rule may say the opposite
  const end = text.lastIndexOf('\n', HOUSE_RULES_MAX_CHARS);
  return end > 0 ? `${text.slice(0, end).trimEnd()}\n[… the rest stands in the skill above]` : null;
}
