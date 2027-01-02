/**
 * A page as the check of depth goes through it (DPH-5, docs/specs/checks.md#is-it-complete): its requirements, each with its story and criteria,
 * the open questions that it lists itself, and the rest of its text. A rule of one line is no requirement that has cases: it is read with the rest.
 *
 * Pure and browser-safe.
 */
import { casedRequirementsOf, type CasedRequirement } from './cased-requirements.ts';
import { cut } from './depth-shown.ts';
import { headingOf, specLines } from './grammar/spec/lines.ts';
import { sourceAnchorsOf } from './source-anchors.ts';
import { titleKeyOf, isPartOfPage } from './written-pieces.ts';
import { featurePageSectionOf, isOutsideHeading } from './feature-template.ts';

/** How much of the rest of a page the agents read. */
export const DEPTH_REST_CHARS = 12_000;
const QUESTIONS_MAX = 60;

export interface DepthPageParts {
  requirements: CasedRequirement[];
  rest: string;
  questions: string[];
  /** What the page says that it leaves out ("Not part of this"): another page is about it. */
  leavesOut: string[];
}

const LEAVES_OUT_MAX = 12;

/** Of a line without the spaces around it. */
const ITEM = /^(?:[-*+]|\d{1,4}[.)])\s+(?:\[[ xX]\]\s+)?(\S.*)$/s;
const OPEN_MARK = /\[open:([^\][\n]+)\]/gi;
/** `Open questions`, and no other part of a page. */
const isQuestions = (title: string): boolean => titleKeyOf(title) !== '' && isPartOfPage(title) && featurePageSectionOf(title) === null;

export function depthPageParts(markdown: string, kind: string): DepthPageParts {
  const anchors = sourceAnchorsOf(markdown, kind);
  const oneLiners = new Set(anchors.filter((a) => a.isLine).map((a) => a.id));
  const requirements = casedRequirementsOf(markdown, kind, anchors).filter((r) => !oneLiners.has(r.anchor));
  const byId = new Map(anchors.map((a) => [a.id, a]));
  const lines = specLines(markdown);
  const headings = lines.flatMap((line) => {
    const heading = headingOf(line);
    return heading ? [{ line: line.number, level: heading.level, title: heading.text }] : [];
  });
  const headingAt = new Map(headings.map((h, i) => [h.line, i]));
  const taken = new Set<number>();
  const starts = requirements.map((r) => r.line);
  let below = 0;
  for (const [i, r] of requirements.entries()) {
    const own = headings[headingAt.get(r.line) ?? -1];
    while (below < headings.length && headings[below]!.line <= r.line) below++;
    const nextStart = starts[i + 1] ?? Infinity;
    let end = below;
    while (own && end < headings.length && headings[end]!.level > own.level && headings[end]!.line < nextStart) end++;
    const next = Math.min(nextStart, headings[end]?.line ?? Infinity);
    const last = Math.max(...r.criteria.map((c) => byId.get(c.anchor)!.endLine), byId.get(r.anchor)!.endLine);
    for (let line = r.line; line < (own ? next : last + 1) && line <= lines.length; line++) taken.add(line);
  }
  const questions: string[] = [];
  const rest: string[] = [];
  const leavesOut: string[] = [];
  let questionsAt: number | null = null;
  let leavesOutAt: number | null = null;
  /** The level of the part that a line stands in, while it goes on. */
  const inPart = (heading: { level: number; title: string }, isPart: (title: string) => boolean, at: number | null) => (isPart(heading.title) ? heading.level : at !== null && heading.level > at ? at : null);
  for (const line of lines) {
    if (taken.has(line.number)) continue;
    const heading = headings[headingAt.get(line.number) ?? -1];
    if (heading) {
      questionsAt = inPart(heading, isQuestions, questionsAt);
      leavesOutAt = inPart(heading, isOutsideHeading, leavesOutAt);
    }
    const entry = (questionsAt !== null || leavesOutAt !== null) && !heading ? ITEM.exec(line.text.trim())?.[1] : undefined;
    const item = questionsAt !== null ? entry : undefined;
    const out = leavesOutAt !== null ? entry : undefined;
    if (out) leavesOut.push(cut(out, 200));
    if (item) questions.push(item);
    else rest.push(line.text);
    if (!item) for (const m of line.text.matchAll(OPEN_MARK)) if (m[1]!.trim()) questions.push(m[1]!.trim());
  }
  return {
    requirements,
    rest: cut(rest.join('\n').replace(/\n{3,}/g, '\n\n').trim(), DEPTH_REST_CHARS),
    questions: [...new Set(questions)].slice(0, QUESTIONS_MAX),
    leavesOut: leavesOut.slice(0, LEAVES_OUT_MAX),
  };
}
