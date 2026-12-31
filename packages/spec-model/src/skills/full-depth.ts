/**
 * DPH-4: the part of a skill that holds where a project writes its requirements in full depth (the switch `specs.full_depth`): the section
 * headed "In full depth" of a skill that Nexgile ships, such as the writing rules for requirements. It stands in the text of the skill, so that
 * a team reads and edits it like the rest, and an agent gets it only while the switch is on ({@link skillTextInForce}):
 *
 * - off: the skill without that part, which is the text that it had before there was one;
 * - on: the skill as the project has it. A copy that is older than the part gets the shipped one at the place where the shipped text has it, or,
 *   when the heading that follows there is gone, below the shipped text that it keeps; in both cases above what the team wrote under it, since a
 *   later rule wins. So a project does not have to take over the newer version first. The place matters: a prompt holds the beginning of a long
 *   skill only, and what the agent is to read before it writes has to be in it.
 *
 * Pure and browser-safe.
 */
import { isSameText, lastSharedLine } from './house-rules.ts';

export const FULL_DEPTH_HEADING = 'In full depth';

const HEADING = /^ {0,3}(#{1,6})[ \t](.*)$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** Whether this is the title of the part, also with the marks that may close a heading (`## In full depth ##`). */
const isPart = (title: string): boolean => {
  const words = title.trim().toLowerCase();
  const name = FULL_DEPTH_HEADING.toLowerCase();
  return words.startsWith(name) && /^(?:[ \t]+#*)?$/.test(words.slice(name.length));
};

interface Part {
  /** The first line of the part and the one after its last. */
  from: number;
  to: number;
}

function partIn(lines: readonly string[]): Part | null {
  let fence: string | null = null;
  let found: { from: number; level: number } | null = null;
  for (const [i, line] of lines.entries()) {
    const mark = FENCE.exec(line)?.[1];
    if (fence) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = null;
      continue;
    }
    if (mark) {
      fence = mark;
      continue;
    }
    const heading = HEADING.exec(line);
    if (!heading) continue;
    if (found && heading[1]!.length <= found.level) return { from: found.from, to: i };
    if (!found && isPart(heading[2]!)) found = { from: i, level: heading[1]!.length };
  }
  return found && { from: found.from, to: lines.length };
}

const linesOf = (text: string): string[] => text.split(/\r?\n/);
const joined = (...blocks: ReadonlyArray<readonly string[]>): string =>
  blocks
    .map((block) => block.join('\n').replace(/^(?:[ \t]*\n)+/, '').trimEnd())
    .filter((block) => block !== '')
    .join('\n\n');

/** The part with its heading, or null for a text without one. */
export function fullDepthPartOf(text: string): string | null {
  const lines = linesOf(text);
  const part = partIn(lines);
  return part && lines.slice(part.from, part.to).join('\n').trimEnd();
}

/** The text without the part. One that has none comes back as it is. */
export function withoutFullDepthPart(text: string): string {
  const lines = linesOf(text);
  const part = partIn(lines);
  if (!part) return text;
  const rest = joined(lines.slice(0, part.from), lines.slice(part.to));
  return rest !== '' && /\n\s*$/.test(text) ? `${rest}\n` : rest;
}

/** Where a copy without the part gets it: before the heading that follows the part in the shipped text, else after the last line that both have. */
function placeOf(lines: readonly string[], text: string, shipped: string): number {
  const theirs = linesOf(shipped);
  const next = theirs[partIn(theirs)!.to];
  let fence = false;
  const at = lines.findIndex((line) => {
    if (FENCE.test(line)) fence = !fence;
    return next !== undefined && !fence && HEADING.test(line) && isSameText(line, next);
  });
  return at < 0 ? lastSharedLine(text, shipped) + 1 : at;
}

/** What an agent reads of a skill. `text`: the project's own copy; `shipped`: the one that it came from, null for a skill of the team, which is read as it is. */
export function skillTextInForce(text: string, shipped: string | null, isOn: boolean): string {
  const part = shipped === null ? null : fullDepthPartOf(shipped);
  if (shipped === null || part === null) return text;
  if (!isOn) return withoutFullDepthPart(text);
  if (fullDepthPartOf(text) !== null) return text;
  const lines = linesOf(text);
  const at = placeOf(lines, text, shipped);
  return `${joined(lines.slice(0, at), linesOf(part), lines.slice(at))}\n`;
}
