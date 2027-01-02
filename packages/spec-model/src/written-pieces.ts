/**
 * TIM-1: a page that an agent writes in pieces: how a new piece joins what is there (`joinPieces`), and which of the titles that the agent
 * planned are written (`writtenTitles`, `sameTitle`). Pure and browser-safe.
 */
import { casedRequirementsOf } from './cased-requirements.ts';
import { EARS_LANGUAGES } from './ears-languages.ts';
import { isItalicNote } from './feature-rules.ts';
import { featurePageSectionOf, isOptionalSection, unwrittenSections } from './feature-template.ts';
import type { FeaturePageSection } from './starter-texts.ts';
import { linksAsWords, SPACES, withoutEnd } from './text-ends.ts';

interface Piece {
  /** 0 for what stands before the first heading. */
  level: number;
  title: string;
  lines: string[];
}

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const HEADING = /^\s{0,3}(#{1,6})[ \t]+(\S|\S.*?\S)(?:\s+#+)?\s*$/;

/** The text cut at its ATX headings, each piece with its heading's line first. */
function piecesOf(markdown: string): Piece[] {
  const out: Piece[] = [{ level: 0, title: '', lines: [] }];
  let fence: string | null = null;
  for (const line of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    const mark = FENCE.exec(line)?.[1];
    if (mark && fence === null) fence = mark;
    else if (mark && fence !== null && mark[0] === fence[0] && mark.length >= fence.length) fence = null;
    const heading = fence === null && !mark ? HEADING.exec(line) : null;
    if (heading) out.push({ level: heading[1]!.length, title: heading[2]!, lines: [line] });
    else out[out.length - 1]!.lines.push(line);
  }
  return out;
}

const REQUIREMENT_WORDS = [...new Set(Object.values(EARS_LANGUAGES).map((l) => l.headings.requirement.text.toLowerCase()))].sort((a, b) => b.length - a.length);
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** `Requirement 3: `, `Anforderung 3 – `, `REQ-CHK-003: `, `3.2 `, `4) ` before a title. */
const BEFORE_TITLE = new RegExp(`^(?:(?:${REQUIREMENT_WORDS.map(escaped).join('|')})\\s*\\d+(?:\\.\\d+)*|(?:req|ac)-[a-z0-9-]+\\d(?:\\.\\d+)?|\\d+(?:\\.\\d+)*[.):]?(?=\\s))\\s*[:.)–—-]?\\s*`, 'iu');

/** An agent that plans a page often writes its titles as the page has them: `### REQ-CHK-003: Pay by card`. */
const withoutMarks = (title: string) => title.replace(/^\s*#{1,6}(?=\s)/, '').trim();

/** A title as it is compared: without its number, marks and case. */
export function titleKeyOf(title: string): string {
  const plain = linksAsWords(withoutMarks(title).replace(/[*_`~]/g, ''), 'no', true).trim();
  const bare = plain.replace(BEFORE_TITLE, '');
  return (bare.trim() || plain)
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
export const sameTitle = (a: string, b: string): boolean => titleKeyOf(a) === titleKeyOf(b);

const trimmed = (text: string) => text.replace(/^(?:[ \t]*\n)+/, '').trimEnd();
/** What stands under a heading, without the heading's own line. */
const bodyOf = (lines: readonly string[]) => trimmed(lines.slice(1).join('\n'));

/** A heading with what stands under it, and the headings below it. */
interface Part {
  level: number;
  title: string;
  heading: string;
  body: string;
  parts: Part[];
}

/** `# Requirement 3: …` or `# REQ-CHK-003: …`: a whole that is written at once. */
const IS_REQUIREMENT = new RegExp(`^(?:(?:${REQUIREMENT_WORDS.map(escaped).join('|')})\\s*\\d+|req-[a-z0-9-]+\\d)`, 'iu');
const isRequirement = (part: Pick<Part, 'title'>) => IS_REQUIREMENT.test(part.title.replace(/[*_`]/g, '').trim());

function treeOf(markdown: string): Part {
  const [lead, ...headings] = piecesOf(markdown);
  const root: Part = { level: 0, title: '', heading: '', body: trimmed(lead!.lines.join('\n')), parts: [] };
  const open = [root];
  for (const piece of headings) {
    while (open[open.length - 1]!.level >= piece.level) open.pop();
    const part: Part = { level: piece.level, title: piece.title, heading: piece.lines[0]!.trim(), body: bodyOf(piece.lines), parts: [] };
    open[open.length - 1]!.parts.push(part);
    open.push(part);
  }
  return root;
}

const flat = (part: Part): string[] => [part.heading, part.body, ...part.parts.flatMap(flat)].filter(Boolean);

/** Only the guidance of a template, in italics: nobody wrote there yet. */
const isGuidance = (body: string) => body !== '' && body.split('\n').every((line) => line.trim() === '' || isItalicNote(line.trim()));

/** Both texts, each once. */
function joinText(before: string, more: string): string {
  if (!more || before.includes(more)) return before;
  if (isGuidance(before)) return more;
  return !before || more.includes(before) ? more : `${before}\n\n${more}`;
}

const LIST_LINE = /^(?:[-*+]|\d{1,4}[.)])\s+\S/;
/** The entries of a text that is nothing but a list, each with the lines that go on under it; null for any other text. */
function entriesOf(body: string): string[] | null {
  const entries: string[] = [];
  for (const line of body.split('\n')) {
    if (LIST_LINE.test(line)) entries.push(line);
    else if (line.trim() === '') continue;
    else if (entries.length > 0 && /^\s/.test(line)) entries[entries.length - 1] += `\n${line}`;
    else return null;
  }
  return entries.length > 0 ? entries : null;
}
const plainEntry = (entry: string) => entry.replace(LIST_LINE, (mark) => mark.slice(-1)).replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
/** `- **Loan**: a tool …`: the word that an entry explains. */
const termOf = (entry: string) => {
  const term = /^(?:[-*+]|\d{1,4}[.)])\s+(?:\*\*|__)(.+?)(?:\*\*|__)/.exec(entry)?.[1];
  return term === undefined ? null : withoutEnd(term, `${SPACES}:`).toLowerCase();
};

/** Two lists: an entry that is there already is not written twice, and a word that is explained again has its new explanation. */
function joinLists(before: readonly string[], more: readonly string[]): string {
  const out = [...before];
  for (const entry of more) {
    if (out.some((e) => plainEntry(e) === plainEntry(entry))) continue;
    const term = termOf(entry);
    const at = term === null ? -1 : out.findIndex((e) => termOf(e) === term);
    if (at >= 0) out[at] = entry;
    else out.push(entry);
  }
  return out.join('\n');
}

/** What a text says, cut where a clause ends: two texts with one of these in common say the same thing twice. */
const clausesOf = (body: string) => body.split(/(?<![.;!?\n])[.;!?\n]+(?=\s|$)/).map((clause) => titleKeyOf(clause.replace(/^\s*[-*+]\s+/, ''))).filter((clause) => clause.split(' ').length > 2);
/** The sections of a page that are one statement about all of it. */
const IS_ONE_STATEMENT: readonly FeaturePageSection[] = ['overview', 'outside'];

/**
 * What stands under a heading that comes again. A model that goes on with a page often writes its overview and what is not part of it anew, for the
 * page as it is by then: the old words beside the new ones would say that the page leaves out what it asks for a line above.
 */
function joinBody(before: string, more: string, title: string, isWholeAgain: boolean): string {
  if (!more || isGuidance(more)) return before || more;
  if (isWholeAgain) return more;
  if (before.includes(more)) return before;
  const section = featurePageSectionOf(title);
  const lists = [entriesOf(before), entriesOf(more)];
  if (section !== null && IS_ONE_STATEMENT.includes(section) && !(lists[0] && lists[1])) {
    const there = new Set(clausesOf(before));
    if (clausesOf(more).some((clause) => there.has(clause))) return more;
  }
  return lists[0] && lists[1] ? joinLists(lists[0], lists[1]) : joinText(before, more);
}

/** The last part in `under` that is a requirement, with the one that holds it. */
function lastRequirement(under: Part): { holder: Part; at: number } | null {
  for (let at = under.parts.length - 1; at >= 0; at--) {
    if (isRequirement(under.parts[at]!)) return { holder: under, at };
    const deeper = lastRequirement(under.parts[at]!);
    if (deeper) return deeper;
  }
  return null;
}

const find = (under: Part, same: (part: Part) => boolean): { holder: Part; at: number } | null => {
  const at = under.parts.findIndex(same);
  if (at >= 0) return { holder: under, at };
  for (const part of under.parts) {
    const deeper = find(part, same);
    if (deeper) return deeper;
  }
  return null;
};

/** The part of a page where its requirements go. */
const holdsRequirements = (part: Part) => part.level > 0 && featurePageSectionOf(part.title) === 'requirements';

/** Puts a part at the end of one; its line of guidance goes. */
function putUnder(under: Part, part: Part): void {
  if (isGuidance(under.body)) under.body = '';
  under.parts.push(part);
}

function joinParts(page: Part, holder: Part, added: readonly Part[], kind: string, isWholeAgain: boolean): void {
  for (const part of added) {
    // a feature's page has the headings of its project's template by now, whichever words the piece has for them
    const section = kind === 'feature' && part.level === 2 ? featurePageSectionOf(part.title) : null;
    const isSame = (p: Part) => p.level === part.level && isRequirement(p) === isRequirement(part) && (sameTitle(p.title, part.title) || (section !== null && featurePageSectionOf(p.title) === section));
    // a requirement is looked for in the whole page: a piece need not say under which heading it goes
    const there = isRequirement(part) || holder === page ? find(page, isSame) : find({ ...holder, parts: holder.parts }, isSame);
    if (there) {
      const is = there.holder.parts[there.at]!;
      if (isRequirement(part)) {
        if (part.body || part.parts.length > 0) there.holder.parts[there.at] = part;
        continue;
      }
      is.body = joinBody(is.body, part.body, is.title, isWholeAgain);
      joinParts(page, is, part.parts, kind, isWholeAgain);
      continue;
    }
    if (holder === page && isRequirement(part)) {
      const last = lastRequirement(page);
      if (last) {
        last.holder.parts.splice(last.at + 1, 0, part);
        continue;
      }
      const place = find(page, holdsRequirements);
      const its = place?.holder.parts[place.at];
      if (its && its.level < part.level) {
        putUnder(its, part);
        continue;
      }
    }
    // the last heading above it that is higher holds it
    let under = holder;
    while (under.parts.length > 0 && under.parts[under.parts.length - 1]!.level < part.level) under = under.parts[under.parts.length - 1]!;
    putUnder(under, part);
  }
}

const allParts = (part: Part): Part[] => part.parts.flatMap((p) => [p, ...allParts(p)]);
/** Whether the piece has all requirements of the page again, and every section in which somebody wrote: it is the whole page, not only the next piece. */
function hasAllOf(page: Part, piece: Part): boolean {
  const [there, again] = [allParts(page), allParts(piece)];
  const requirements = there.filter(isRequirement);
  const written = there.filter((p) => p.level === 2 && !isRequirement(p) && ((p.body !== '' && !isGuidance(p.body)) || p.parts.length > 0));
  const isSame = (a: Part, b: Part) => {
    const section = featurePageSectionOf(a.title);
    return isRequirement(a) === isRequirement(b) && (sameTitle(a.title, b.title) || (!isRequirement(a) && section !== null && section === featurePageSectionOf(b.title)));
  };
  return requirements.length > 0 && [...requirements, ...written].every((part) => again.some((other) => isSame(part, other) && (other.body !== '' || other.parts.length > 0)));
}
/** Whether a piece that goes on with a page is all of the page again: what it says about the page then holds for all of it. */
export const isWholePageAgain = (before: string, piece: string): boolean => hasAllOf(treeOf(before), treeOf(piece));

/**
 * `before` with `piece` after it. A heading of the piece that the page has already is not written twice: what stands under it goes under the one
 * that is there. A requirement goes after the last one, and takes the place of one with its title. So a piece that comes a second time changes
 * nothing. `kind`: of the document (`feature`, `requirements`, …).
 */
export function joinPieces(before: string, piece: string, kind = ''): string {
  const page = treeOf(before);
  const added = treeOf(piece);
  if (added.body) {
    // words without a heading go to the end
    let last = page;
    while (last.parts.length > 0) last = last.parts[last.parts.length - 1]!;
    if (!flat(page).some((text) => text.includes(added.body))) last.body = joinText(last.body, added.body);
  }
  joinParts(page, page, added.parts, kind, hasAllOf(page, added));
  return `${flat(page).join('\n\n')}\n`;
}

/** A line as it is compared, without the marks of its form. */
const plainLine = (line: string) => line.replace(/[*_`~#>\\]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * The line of the heading that `quote` stands under in a page, or that it is; the one of its last line when it goes over several. Empty where
 * nothing or more than one place has these words, and above the first heading.
 */
export function headingOver(markdown: string, quote: string): string {
  const last = quote.split(/\r?\n/).map(plainLine).filter(Boolean).at(-1);
  if (!last) return '';
  const there = piecesOf(markdown).filter((piece) => piece.lines.some((line) => plainLine(line).includes(last)));
  return there.length === 1 && there[0]!.level > 0 ? there[0]!.lines[0]!.trim() : '';
}

export interface WrittenTitles {
  /** What is counted: numbered requirements when the page has some, else its parts. */
  unit: 'requirements' | 'parts';
  titles: string[];
  /** Of a page whose requirements are counted: its other parts that are one of `planned`, such as its overview and its open questions. */
  parts: string[];
}

const OPEN_QUESTIONS = new Set(['open questions', 'open points', 'offene fragen', 'offene punkte', 'questions ouvertes', 'points ouverts']);
/** Whether a title that was planned names a part of a page and no requirement: "Overview", "Open questions". */
export const isPartOfPage = (title: string): boolean => OPEN_QUESTIONS.has(titleKeyOf(title)) || featurePageSectionOf(withoutMarks(title)) !== null;

/**
 * The sections of a text that a page may do without and under which nothing stands, or only a line in italics ("_None._"): whoever wrote it had
 * nothing to say there.
 */
export const sectionsWithNothing = (markdown: string): string[] => unwrittenSections(markdown).filter((heading) => OPEN_QUESTIONS.has(titleKeyOf(heading)) || isOptionalSection(heading));

/**
 * The titles that stand in a text: of its requirements when it has some, else of its parts (the highest headings of which there is more than one), and any other heading that is
 * one of `planned`. A section of a feature's page that was planned in other words ("Out of scope") is there under the project's own heading.
 */
export function writtenTitles(markdown: string, kind: string, planned: readonly string[] = []): WrittenTitles {
  const requirements = casedRequirementsOf(markdown, kind === 'spec' ? 'requirements' : kind).map((r) => r.title || r.anchor);
  const counted = new Set(requirements.map(titleKeyOf));
  if (counted.size > 0 && planned.every((title) => counted.has(titleKeyOf(title)))) return { unit: 'requirements', titles: requirements, parts: [] };
  const headings = piecesOf(markdown).filter((p) => p.level > 0);
  const top = [1, 2, 3].find((level) => headings.filter((h) => h.level === level).length > (level === 1 ? 1 : 0)) ?? 1;
  const keys = new Set(planned.map(titleKeyOf));
  const there = new Set(headings.map((h) => titleKeyOf(h.title)));
  const sections = new Map(kind === 'feature' ? planned.filter((title) => !there.has(titleKeyOf(title))).map((title) => [featurePageSectionOf(withoutMarks(title)), title] as const) : []);
  const titles = new Map<string, string>();
  // a heading with nothing under it, or only the guidance of a template, is not written yet
  const isWritten = (body: string) => body !== '' && !isGuidance(body);
  headings.forEach((h, i) => {
    const own = titleKeyOf(h.title);
    const section = keys.has(own) ? null : featurePageSectionOf(h.title);
    const title = (section !== null && sections.get(section)) || h.title;
    const key = titleKeyOf(title);
    let end = i + 1;
    while (end < headings.length && headings[end]!.level > h.level) end++;
    if ((keys.has(key) || (h.level === top && counted.size === 0)) && !counted.has(key) && !titles.has(key) && headings.slice(i, end).some((p) => isWritten(bodyOf(p.lines)))) titles.set(key, title);
  });
  return counted.size > 0 ? { unit: 'requirements', titles: requirements, parts: [...titles.values()] } : { unit: 'parts', titles: [...titles.values()], parts: [] };
}
