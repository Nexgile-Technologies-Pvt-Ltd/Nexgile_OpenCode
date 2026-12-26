/**
 * SCP-14: the goals of a project, as its product documents write them (docs/specs/goals.md). A goal is a list item, a
 * paragraph or a heading that begins with an ID: `GOAL-3: Clinics can order by phone`. Requirements name the goals they
 * serve by that ID, so it stays when the words change. Pure and browser-safe.
 */

import { headingOf, indentOf, plainText, specLines, type SpecLine } from './grammar/spec/lines.ts';
import { sameAnchorWords } from './source-anchors.ts';

export const GOAL_LIMITS = Object.freeze({
  /** Goals read in one project: those with the lowest numbers. */
  goals: 200,
  /** What is kept of a goal's words. */
  wordsChars: 2_000,
});

export interface WrittenGoal {
  /** `3` of `GOAL-3`. */
  number: number;
  /** Everything that belongs to it, on one line and without the ID: the item with what stands under it, or a heading with its section. */
  words: string;
  /** 1-based, in the document. */
  line: number;
}

const ITEM = /^(\s*)(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)(?:\[[ xX]\][ \t]+)?/;
const QUOTE = /^\s*(?:>[ \t]?)+/;
/** The ID with the marks around it and what stands between it and the words. */
const GOAL = /^(?:\*\*|__|[*_])?GOAL-(\d{1,6})(?!\w|-\d)(?:\*\*|__|[*_])?[ \t]*(?:[:.)]|[-–—](?=\s))?[ \t]*(?:\*\*|__|[*_])?/i;

/** `GOAL-3`. */
export const goalId = (number: number): string => `GOAL-${number}`;

/** The number of an ID as somebody writes it: `GOAL-3`, `goal-3` or `3`; null for anything else. */
export function goalNumberOf(written: string): number | null {
  const match = /^\s*(?:GOAL-)?(\d{1,6})\s*$/i.exec(written);
  const number = match ? Number(match[1]) : 0;
  return number > 0 ? number : null;
}

/** Whether a text can have a goal in it: worth reading its lines. */
export const mayHaveGoals = (markdown: string): boolean => /GOAL-\d/i.test(markdown);

/** Whether two texts of a goal say the same (capitals, spaces and Markdown's marks aside). */
export const sameGoal = (a: string, b: string): boolean => sameAnchorWords(a, b);

interface Start {
  number: number;
  /** The words on the line of the ID. */
  words: string;
  kind: 'item' | 'heading' | 'paragraph';
  /** An item's own indent, a heading's level. */
  depth: number;
}

function startOf(line: SpecLine, isFirstOfParagraph: boolean): Start | null {
  if (line.fenced) return null;
  const heading = headingOf(line);
  const text = heading ? heading.text : line.text.replace(QUOTE, '');
  const item = heading ? null : ITEM.exec(text);
  if (!heading && !item && !isFirstOfParagraph) return null;
  const own = (item ? text.slice(item[0].length) : text).trim();
  const match = GOAL.exec(own);
  const number = Number(match?.[1]);
  if (!match || number === 0) return null;
  return { number, words: plainText(own.slice(match[0].length)), kind: heading ? 'heading' : item ? 'item' : 'paragraph', depth: heading ? heading.level : indentOf(text) };
}

/** Where the front matter ends: the number of its lines. */
function frontMatterLines(lines: readonly SpecLine[]): number {
  if (lines[0]?.text.trim() !== '---') return 0;
  const end = lines.findIndex((l, i) => i > 0 && l.text.trim() === '---');
  return end === -1 ? 0 : end + 1;
}

/** A text longer than `max` characters ends with "…", so nobody takes the rest for missing in the document. */
function shortened(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : text;
}

/** The goals of one document, in its order; an ID that stands there twice comes twice. */
export function goalsOf(markdown: string): WrittenGoal[] {
  if (!mayHaveGoals(markdown)) return [];
  const lines = specLines(markdown);
  const goals: WrittenGoal[] = [];
  const isBlank = (line: SpecLine | undefined) => !line || line.text.replace(QUOTE, '').trim() === '';
  for (let i = frontMatterLines(lines); i < lines.length; i++) {
    const start = startOf(lines[i]!, isBlank(lines[i - 1]) || headingOf(lines[i - 1]!) !== undefined);
    if (!start) continue;
    const words = [start.words];
    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j]!;
      const text = line.text.replace(QUOTE, '');
      if (line.fenced) {
        // code belongs to what it stands under, and is no sentence of it
        if (start.kind === 'paragraph') break;
        continue;
      }
      const heading = headingOf(line);
      if (start.kind === 'heading' ? heading && heading.level <= start.depth : heading) break;
      if (isBlank(line)) {
        if (start.kind === 'paragraph') break;
        if (start.kind === 'item') {
          const next = lines.slice(j + 1).find((l) => !isBlank(l));
          if (!next || indentOf(next.text.replace(QUOTE, '')) <= start.depth) break;
        }
        continue;
      }
      const item = ITEM.exec(text);
      if (start.kind === 'paragraph' && item) break;
      if (start.kind === 'item' && item && indentOf(text) <= start.depth) break;
      if (startOf(line, isBlank(lines[j - 1]))) break;
      words.push(plainText(heading ? heading.text : text.slice(item?.[0].length ?? 0)));
    }
    const all = words.filter(Boolean).join(' ').trim();
    // an ID alone is a goal somebody is about to write
    if (all !== '') goals.push({ number: start.number, words: shortened(all, GOAL_LIMITS.wordsChars), line: i + 1 });
  }
  return goals;
}

export interface GoalDocument {
  id: string;
  /** Its file name in a repository: `problem` holds "Problem and goals". */
  name: string | null;
  markdown: string;
}

export interface ProjectGoal extends WrittenGoal {
  documentId: string;
  /** The ID begins another goal too, here or in another document: the first one counts. */
  isRepeated: boolean;
}

const FIRST = ['problem', 'product'];
const rank = (d: GoalDocument) => {
  const at = FIRST.indexOf(d.name ?? '');
  return at === -1 ? FIRST.length : at;
};

/**
 * The goals of a project, by their number. Where an ID stands twice, "Problem and goals" comes before "Product" and that
 * before every other document, and the first place in a document before the later ones.
 */
export function projectGoals(documents: readonly GoalDocument[]): ProjectGoal[] {
  const found = new Map<number, ProjectGoal>();
  for (const d of [...documents].sort((a, b) => rank(a) - rank(b) || (a.name ?? '').localeCompare(b.name ?? '', 'en') || (a.id < b.id ? -1 : 1))) {
    for (const goal of goalsOf(d.markdown)) {
      const first = found.get(goal.number);
      if (first) first.isRepeated = true;
      else found.set(goal.number, { ...goal, documentId: d.id, isRepeated: false });
    }
  }
  return [...found.values()].sort((a, b) => a.number - b.number).slice(0, GOAL_LIMITS.goals);
}
