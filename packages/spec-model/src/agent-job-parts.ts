/**
 * DPH-4: the answer of a drafting job that comes in parts, and what stands in its blocks (`agent-job-depth.ts` asks for both).
 *
 * The runner asks `goOnWith` after each part: what is whole of the answer so far, and the message that asks for the next part in the same
 * session, or null when nothing is left. `joinParts` puts the next part behind it. So a limit of the model never cuts a document in the
 * middle: the agent closes each part itself, and what was cut all the same is asked for again from the heading where it was cut.
 *
 * An answer in parts reads as one that came at once: the plan, the blocks of all parts, and the document last. Pure.
 */
import { SPEC_AGENT_CASES_LANGUAGE, SPEC_AGENT_PARTS_HEADING, SPEC_AGENT_PLAN_LANGUAGE, SPEC_AGENT_PLAN_MAX, SPEC_AGENT_QUESTION_ANSWERS_MAX, SPEC_AGENT_QUESTIONS_LANGUAGE, SPEC_AGENT_QUESTIONS_MAX, SPEC_AGENT_REQUIREMENTS_AT_ONCE } from './agent-job-depth.ts';
import { isDocumentTag, jsonItems, lastFencedBlock, replyBlocks, SPEC_AGENT_REPLY_LANGUAGE } from './agent-jobs.ts';
import { headingOf, specLines } from './grammar/spec/lines.ts';
import { requirementPlacesOf } from './source-coverage.ts';
import { withoutEnd } from './text-ends.ts';

/** Parts of one answer at most; a plan of `SPEC_AGENT_PLAN_MAX` requirements fits. */
export const SPEC_AGENT_PARTS_MAX = 20;
/** Headings above the parts of a requirement: `#### Acceptance Criteria` is no place to go on at. */
const SECTION_LEVEL = 3;

/** Whether the prompt tells its agent that the answer may come in parts. */
export const writesInParts = (prompt: string): boolean => prompt.includes(`\n${SPEC_AGENT_PARTS_HEADING}\n`);

interface Read {
  plan: string[];
  /** The other blocks, those with the same tag as one. */
  blocks: Map<string, string[]>;
  document: string | null;
  /** The document is not closed: the answer ended in the middle of it. */
  isCut: boolean;
}

function read(reply: string): Read {
  const { blocks, unclosed, rest } = replyBlocks(reply);
  const out: Read = { plan: [], blocks: new Map(), document: null, isCut: false };
  const add = (tag: string, body: string) => {
    if (isDocumentTag(tag)) out.document = body;
    else if (tag.toLowerCase() === SPEC_AGENT_PLAN_LANGUAGE) out.plan = planOf(body);
    else if (tag) out.blocks.set(tag.toLowerCase(), [...(out.blocks.get(tag.toLowerCase()) ?? []), ...linesOf(body)]);
  };
  for (const { tag, body } of blocks) add(tag, body);
  // of another block that was cut, its whole lines count
  if (unclosed !== undefined && rest !== undefined) {
    add(unclosed, rest);
    out.isCut = isDocumentTag(unclosed);
  }
  return out;
}

const planOf = (body: string): string[] =>
  body
    .split('\n')
    .map((line) => line.replace(/^\s*(?:[-*]\s+|\d+[.):]\s+|#+\s+)/, '').trim())
    .filter(Boolean)
    .slice(0, SPEC_AGENT_PLAN_MAX);

/** One JSON object a line; a body that holds none stays as it is. */
function linesOf(body: string): string[] {
  const items = jsonItems(body);
  return items.length > 0 ? items.map((item) => JSON.stringify(item)) : body.trim() ? [body] : [];
}

function write({ plan, blocks, document, isCut }: Read): string {
  const out: string[] = [];
  const block = (tag: string, body: string) => {
    const longest = Math.max(3, ...[...body.matchAll(/^[^\S\n\r\u2028\u2029]*(`{3,})/gm)].map((m) => m[1]!.length + 1));
    return ['`'.repeat(longest) + tag, body, '`'.repeat(longest)];
  };
  if (plan.length > 0) out.push(...block(SPEC_AGENT_PLAN_LANGUAGE, plan.join('\n')), '');
  for (const [tag, lines] of blocks) out.push(...block(tag, lines.join('\n')), '');
  if (document !== null) out.push(...block(SPEC_AGENT_REPLY_LANGUAGE, withoutEnd(document, '\n')).slice(0, isCut ? 2 : 3));
  return `${out.join('\n')}${isCut ? '' : '\n'}`;
}

interface Section {
  /** 0-based line of its heading. */
  at: number;
  level: number;
  text: string;
}
const sectionsOf = (markdown: string): Section[] =>
  specLines(markdown).flatMap((line) => {
    const heading = headingOf(line);
    return heading && heading.level <= SECTION_LEVEL ? [{ at: line.number - 1, level: heading.level, text: heading.text.trim() }] : [];
  });
const sameHeading = (a: string, b: string) => a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase();

export interface NextPart {
  /** The answer so far without the section that was cut, closed: it can be used as it is. */
  whole: string;
  /** Where the next part belongs: at the end, where it was cut, or behind the last requirement. */
  goes: 'at_the_end' | 'behind_requirements';
  /** What asks for the next part. */
  ask: string;
}

/** What is still to be written, or null: the answer is whole, or there is no place to go on at. */
export function goOnWith(reply: string): NextPart | null {
  const so = read(reply);
  if (so.document === null) return null;
  if (so.isCut) {
    // the last line is not whole: `###` can be the begin of `#### Acceptance Criteria`
    const cutIn = sectionsOf(so.document.slice(0, Math.max(0, so.document.lastIndexOf('\n')))).at(-1);
    // a document that was cut in its first section has nothing that is whole
    if (!cutIn || cutIn.at === 0) return null;
    const document = so.document.split('\n').slice(0, cutIn.at).join('\n').trimEnd();
    if (!document) return null;
    return { whole: write({ ...so, document, isCut: false }), goes: 'at_the_end', ask: askFromHeading(cutIn, so.plan.length > 0) };
  }
  const left = planLeft(so);
  if (left.length === 0) return null;
  return { whole: write(so), goes: 'behind_requirements', ask: askForRequirements(left.slice(0, SPEC_AGENT_REQUIREMENTS_AT_ONCE), left.length) };
}

/** They are written in the order of the plan, so their number says which are missing, whatever became of a title. */
function planLeft({ plan, document }: Read): string[] {
  const written = requirementPlacesOf(document ?? '').length;
  return written === 0 ? [] : plan.slice(written);
}

/** The requirements of an answer's plan that its document does not have. */
export const missingOfPlan = (reply: string): string[] => {
  const so = read(reply);
  return so.document === null || so.isCut ? [] : planLeft(so);
};

const LIKE_BEFORE = 'Answer in the form of your first answer';
const askFromHeading = (cutIn: Section, plan: boolean) =>
  `Your answer was cut in the section "${'#'.repeat(cutIn.level)} ${cutIn.text}". What stands before it is kept. ${LIKE_BEFORE}: one fenced code block tagged \`${SPEC_AGENT_REPLY_LANGUAGE}\` that begins with this heading, has this section whole, and ${plan ? 'goes on until its part is written' : 'then the rest of the document'}, and after it the blocks for all that you wrote since your last blocks. Repeat nothing that stands before this heading.`;
const askForRequirements = (titles: readonly string[], left: number) =>
  [
    `Go on with the next ${titles.length === 1 ? 'requirement' : `${titles.length} requirements`} of your plan:`,
    ...titles.map((title) => `- ${title}`),
    '',
    `${LIKE_BEFORE}: one fenced code block tagged \`${SPEC_AGENT_REPLY_LANGUAGE}\` that holds only ${titles.length === 1 ? 'this requirement' : 'these requirements'}, numbered on from the last one, each one whole and taken through every case of the list, and after it the blocks for ${titles.length === 1 ? 'it' : 'them'}. Repeat nothing that you wrote already.${left > titles.length ? ` ${left - titles.length} more ${left - titles.length === 1 ? 'follows' : 'follow'} after that.` : ' Then the document is finished: what comes after the requirements goes behind the last one.'}`,
  ].join('\n');

/** The answer with its next part, or null when that brought nothing new. The part may be cut again; `goOnWith` says so then. */
export function joinParts({ whole, goes }: Pick<NextPart, 'whole' | 'goes'>, next: string): string | null {
  const so = read(whole);
  const more = read(next);
  if (so.document === null || more.document === null) return null;
  const there = sectionsOf(so.document);
  const lines = more.document.split('\n');
  const sections = sectionsOf(more.document);
  // the sections that the document has already are not taken a second time: a model repeats the title, or the last requirement
  const kept: string[] = [];
  for (const [i, s] of sections.entries()) {
    if (there.some((t) => t.level === s.level && sameHeading(t.text, s.text))) continue;
    kept.push(...lines.slice(s.at, sections[i + 1]?.at ?? lines.length));
  }
  const text = kept.join('\n').trim();
  if (!text) return null;
  const blocks = new Map(so.blocks);
  for (const [tag, items] of more.blocks) blocks.set(tag, [...new Set([...(blocks.get(tag) ?? []), ...items])]);
  const document = goes === 'at_the_end' ? `${so.document.trimEnd()}\n\n${text}` : behindRequirements(so.document, text);
  return write({ plan: so.plan.length > 0 ? so.plan : more.plan, blocks, document, isCut: more.isCut });
}

/** The text behind the last requirement: a page can have sections after them. */
function behindRequirements(document: string, text: string): string {
  const lines = document.split('\n');
  const at = (requirementPlacesOf(document).at(-1)?.line ?? 0) - 1;
  const sections = sectionsOf(document);
  const own = sections.find((s) => s.at === at);
  const end = own && sections.find((s) => s.at > at && s.level < own.level)?.at;
  if (end === undefined) return `${document.trimEnd()}\n\n${text}`;
  return [lines.slice(0, end).join('\n').trimEnd(), text, lines.slice(end).join('\n')].join('\n\n');
}

/** A question that no source answers, as the agent asked it: nothing in it is checked yet. */
export interface SpecAgentOpenQuestion {
  /** The ID of its requirement, or of a criterion of it. */
  requirement: string;
  /** The case of the list that it is about. */
  case: string | null;
  question: string;
  why: string;
  answers: Array<{ title: string; criterion: string }>;
  /** 0-based. */
  recommended: number | null;
}

const words = (value: unknown): string => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');
/** An ID that a model wrote as a number: 3, and never 1.10, which would read as 1.1. "Requirement 3" is 3. */
const idOf = (value: unknown): string => (typeof value === 'number' && Number.isInteger(value) ? String(value) : words(value).replace(/^requirement (?=\d)/i, ''));

/** The questions of an answer: one without its requirement or its words is left out, one with a single answer has none to choose from. */
export function parseSpecAgentOpenQuestions(reply: string): SpecAgentOpenQuestion[] {
  const out: SpecAgentOpenQuestion[] = [];
  for (const item of itemsOf(reply, SPEC_AGENT_QUESTIONS_LANGUAGE)) {
    if (out.length >= SPEC_AGENT_QUESTIONS_MAX) break;
    const [requirement, question] = [idOf(item.requirement), words(item.question)];
    if (!requirement || !question || out.some((q) => q.requirement === requirement && q.question === question)) continue;
    const given = (Array.isArray(item.answers) ? item.answers : []).slice(0, SPEC_AGENT_QUESTION_ANSWERS_MAX).map((a: unknown) => (a && typeof a === 'object' ? { title: words((a as Record<string, unknown>).title), criterion: words((a as Record<string, unknown>).criterion) } : { title: '', criterion: '' }));
    const isChoice = given.length >= 2 && given.every((a) => a.title && a.criterion);
    const recommended = typeof item.recommended === 'number' && isChoice && Number.isInteger(item.recommended) && item.recommended >= 1 && item.recommended <= given.length ? item.recommended - 1 : null;
    out.push({ requirement, case: words(item.case) || null, question, why: words(item.why), answers: isChoice ? given : [], recommended });
  }
  return out;
}

/** What the agent says of a case of a requirement: `criteria` that answer it, or why it is not needed. */
export type SpecAgentNamedCase = { requirement: string; case: string } & ({ state: 'answered'; criteria: string[] } | { state: 'not_needed'; reason: string });

export function parseSpecAgentCases(reply: string): SpecAgentNamedCase[] {
  const out = new Map<string, SpecAgentNamedCase>();
  for (const item of itemsOf(reply, SPEC_AGENT_CASES_LANGUAGE)) {
    const requirement = idOf(item.requirement);
    if (!requirement) continue;
    const put = (id: string, one: SpecAgentNamedCase) => void out.set(`${requirement}\u0000${id}`, one);
    for (const [id, reason] of pairsOf(item.notNeeded)) if (words(reason)) put(id, { requirement, case: id, state: 'not_needed', reason: words(reason) });
    for (const [id, named] of pairsOf(item.answered)) {
      const criteria = (Array.isArray(named) ? named : [named]).map(words).filter(Boolean);
      if (criteria.length > 0) put(id, { requirement, case: id, state: 'answered', criteria });
    }
  }
  return [...out.values()];
}

const pairsOf = (value: unknown): Array<[string, unknown]> => (value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value) : []);
function itemsOf(reply: string, tag: string): Array<Record<string, unknown>> {
  const body = lastFencedBlock(reply, (info) => info.toLowerCase() === tag);
  return body === null ? [] : jsonItems(body).filter((item): item is Record<string, unknown> => item !== null && typeof item === 'object' && !Array.isArray(item));
}
