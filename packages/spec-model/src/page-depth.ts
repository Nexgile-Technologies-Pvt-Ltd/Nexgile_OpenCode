/**
 * How complete a page is, in numbers (DPH-6, EAS-1, docs/specs/features.md#how-complete-a-page-is): its requirements, its criteria, and how
 * its requirements stand with the cases that each of them goes through (`requirement-cases.ts`).
 *
 * - **What is counted** is kept beside the page as {@link CaseCounts}: how often each case is settled, asked and missing. The project's list
 *   says which of the cases are on, so that switching one off changes the numbers without reading a page again.
 * - **Open** are the cases that somebody or an agent looked for and found no answer to, and those that are a question. A case that nobody
 *   looked at is not open: it is not known, and said as that.
 * - **A feature with sub-features** stands for all of them ({@link treeDepths}): most have no requirement of their own.
 *
 * The list of features, the line on a page, the home, the approval, the API and the agent's tool all count with these functions. Pure and
 * browser-safe.
 */
import { headingOf, plainText, specLines } from './grammar/spec/lines.ts';
import { hasPlaceholder } from './placeholders.ts';
import { linksAsWords, replaceBetween } from './text-ends.ts';

/** For each case that somebody looked at: how many requirements have an answer to it or do not need it, ask about it, and miss it. */
export type CaseCounts = Readonly<Record<string, readonly [settled: number, asked: number, missing: number]>>;

export interface PageCounts {
  requirements: number;
  criteria: number;
  cases: CaseCounts;
}

export interface PageDepth {
  requirements: number;
  criteria: number;
  /** Cases without an answer: missing, or a question. */
  open: number;
  /** Cases that nobody looked at yet. */
  unchecked: number;
}

/**
 * `empty`: no requirement yet. `open`: cases without an answer. `unchecked`: none is known to be open, and some were not looked at. `partly`:
 * what is there is complete, and a sub-feature has no requirement yet. `complete`: every case of every requirement is settled.
 */
export const DEPTH_STATES = ['empty', 'open', 'unchecked', 'partly', 'complete'] as const;
export type DepthState = (typeof DEPTH_STATES)[number];

const NOTHING: PageDepth = { requirements: 0, criteria: 0, open: 0, unchecked: 0 };

/** The numbers of a page, with the cases that are on. */
export function depthOf({ requirements, criteria, cases }: PageCounts, caseIds: Iterable<string>): PageDepth {
  let open = 0;
  let unchecked = 0;
  for (const id of caseIds instanceof Set ? caseIds : new Set(caseIds)) {
    const [settled, asked, missing] = (Object.hasOwn(cases, id) && cases[id]) || [0, 0, 0];
    open += asked + missing;
    unchecked += Math.max(0, requirements - settled - asked - missing);
  }
  return { requirements, criteria, open, unchecked };
}

export const depthState = ({ requirements, open, unchecked }: PageDepth): Exclude<DepthState, 'partly'> => (requirements === 0 ? 'empty' : open > 0 ? 'open' : unchecked > 0 ? 'unchecked' : 'complete');

export const addDepths = (depths: Iterable<PageDepth>): PageDepth => {
  const sum = { ...NOTHING };
  for (const d of depths) {
    sum.requirements += d.requirements;
    sum.criteria += d.criteria;
    sum.open += d.open;
    sum.unchecked += d.unchecked;
  }
  return sum;
};

export interface TreeDepth extends PageDepth {
  state: DepthState;
}

/**
 * Each feature with everything below it. One whose own page has no requirement is as complete as its sub-features; a sub-feature without any
 * keeps it from being complete. `parentId` of a feature that is not among them counts as none, and a circle is walked once.
 */
export function treeDepths(features: ReadonlyArray<{ id: string; parentId: string | null; depth: PageDepth }>): Map<string, TreeDepth> {
  const byId = new Map(features.map((f) => [f.id, f]));
  const below = Map.groupBy(
    features.filter((f) => f.parentId !== null && f.parentId !== f.id && byId.has(f.parentId)),
    (f) => f.parentId!,
  );
  const out = new Map<string, TreeDepth>();
  const walking = new Set<string>();
  const visit = (id: string, own: PageDepth): TreeDepth => {
    const known = out.get(id);
    if (known) return known;
    walking.add(id);
    const subs = (below.get(id) ?? []).flatMap((f) => (walking.has(f.id) ? [] : [visit(f.id, f.depth)]));
    walking.delete(id);
    const sum = addDepths([own, ...subs]);
    const state = depthState(sum);
    const all: TreeDepth = { ...sum, state: state === 'complete' && subs.some((s) => s.state === 'empty' || s.state === 'partly') ? 'partly' : state };
    out.set(id, all);
    return all;
  };
  for (const f of features) visit(f.id, f.depth);
  return out;
}

const SENTENCE_CHARS = 200;
/** So much of the first paragraph is read for its first sentence: a document has lines of half a million signs. */
const PARAGRAPH_CHARS = 10_000;
/** What begins no sentence about the page: lists, tables, quotes, pictures, tags, rules, numbered lines, and a line of guidance (`_…_`, `<…>`). */
const NO_PROSE = /^(?:[-*+]\s|[|>]|!\[|<|\d+[.)]\s|_[^_].*[^_]_$|(?:-{3,}|\*{3,}|_{3,})$|\*\*[^*]+\*\*:?$)/;

/**
 * What a page is about, in its first sentence: the first line of prose under its title that is no guidance of the template, without the marks
 * of Markdown and links, at most {@link SENTENCE_CHARS} characters. Null for a page that begins with its requirements. `until`: the line of
 * the first requirement, where the introduction ends.
 */
export function openingSentence(markdown: string, until: number = Infinity): string | null {
  const block: string[] = [];
  // their lines stay, empty: `until` counts them
  const emptied = (part: string) => part.replace(/[^\r\n]/g, '');
  const shown = replaceBetween(markdown.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*(?=\r?\n|$)/, emptied), [['<!--', '-->']], emptied);
  for (const line of specLines(shown)) {
    if (line.number >= until) break;
    const text = line.text.trim();
    const isProse = text !== '' && !line.fenced && !headingOf(line) && !NO_PROSE.test(text) && !hasPlaceholder(text);
    if (isProse) block.push(text);
    else if (block.length > 0) break;
  }
  const paragraph = block.join(' ').slice(0, PARAGRAPH_CHARS).replace(/!\[[^[\]]*\]\([^)]*(?:\)|$)/g, '');
  // what is longer than a sentence may be is cut below, however long it is
  const words = plainText(linksAsWords(paragraph, 'no')).slice(0, SENTENCE_CHARS * 5);
  let first = '';
  // "z. B." and "a. m." end no sentence
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(words)) {
    first += segment;
    if (!/(?:^|[\s(.])\p{L}\.\s*$/u.test(first)) break;
  }
  first = first.trim();
  if (!/[\p{L}\p{N}]/u.test(first)) return null;
  const chars = Array.from(first);
  if (chars.length <= SENTENCE_CHARS) return first;
  return `${chars.slice(0, SENTENCE_CHARS - 1).join('').replace(/\s+\S*$/, '').trimEnd()}…`;
}
