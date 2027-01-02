/**
 * What the check of depth writes into a page that is no document yet (DPH-5, docs/specs/checks.md#is-it-complete): criteria more at the end of a
 * requirement, a criterion in other words, one that goes. Everything else of the text stays letter by letter.
 *
 * A new criterion is written as the ones before it: the same mark or the next number, with an ID when they have one. In a list with numbers the
 * number is the name of a criterion, so those behind one that goes are numbered again, as an editor does it.
 *
 * Pure and browser-safe.
 */
import { casedRequirementsOf } from './cased-requirements.ts';
import { EARS_LANGUAGES, type SpecLanguage } from './ears-languages.ts';
import { headingOf, specLines } from './grammar/spec/lines.ts';
import { splitCriterionId } from './requirement-form.ts';
import { sourceAnchorsOf } from './source-anchors.ts';

export interface CriteriaEdit {
  /** The requirement, as `casedRequirementsOf` names it. */
  requirement: string;
  add: readonly string[];
  /** By the criterion's anchor; null takes it out. */
  change?: ReadonlyMap<string, string | null>;
}

const ITEM = /^(\s*(?:>\s?)*)(?:(\d{1,6})([.)])|([-*+]))(\s+)(.*)$/s;

interface ItemForm {
  indent: string;
  number: number | null;
  mark: string;
  space: string;
  /** `**AC-PAY-001.2:** `: what stands before the words. */
  lead: string;
  id: string | null;
}

function formOf(line: string): ItemForm | null {
  const m = ITEM.exec(line);
  if (!m) return null;
  const { id, lead } = splitCriterionId(m[6]!);
  return { indent: m[1]!, number: m[2] ? Number(m[2]) : null, mark: m[3] ?? m[4]!, space: m[5]!, lead, id };
}

const NTH = /(\d+)$/;
const nextId = (id: string, by: number) => id.replace(NTH, (n) => String(Number(n) + by).padStart(n.length, '0'));

/** An item of the list as `form`, so many places behind it. */
function itemLike(form: ItemForm, by: number, text: string): string {
  const number = form.number === null ? form.mark : `${form.number + by}${form.mark}`;
  const lead = form.id ? form.lead.replace(new RegExp(form.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), nextId(form.id, by)) : '';
  return `${form.indent}${number}${form.space}${lead}${text}`;
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * How further criteria of a requirement are written, for a document in which they are suggested: the lines, and the words of the criterion that they
 * follow. Without one, `after` is null and the lines begin with the heading of the criteria. Null: the page has no such requirement.
 */
export function furtherCriteria(markdown: string, kind: string, requirement: string, add: readonly string[], language: SpecLanguage): { after: string | null; lines: string[] } | null {
  const anchors = sourceAnchorsOf(markdown, kind);
  const r = casedRequirementsOf(markdown, kind, anchors).find((one) => one.anchor === requirement);
  const texts = add.map(oneLine).filter(Boolean);
  if (!r || texts.length === 0) return null;
  const last = r.criteria.at(-1);
  const line = last && anchors.find((a) => a.id === last.anchor)!.line;
  const lines = markdown.split(/\r?\n/);
  const form = line === undefined ? null : formOf(lines[line - 1]!);
  if (last && form) return { after: last.text, lines: texts.map((text, i) => itemLike({ ...form, indent: '' }, i + 1, text)) };
  const level = /^\s*(#+)/.exec(lines[r.line - 1]!)?.[1]!.length;
  return last || level === undefined ? null : { after: null, lines: [criteriaHeading(level, language), '', ...texts.map((text, i) => `${i + 1}. ${text}`)] };
}

const criteriaHeading = (level: number, language: SpecLanguage) => `${'#'.repeat(Math.min(6, level + 1))} ${EARS_LANGUAGES[language].headings.criteria.text}`;

/** The page with these edits; a requirement or a criterion that is not there is passed over. */
export function withCriteria(markdown: string, kind: string, edits: readonly CriteriaEdit[], language: SpecLanguage): string {
  const eol = markdown.includes('\r\n') ? '\r\n' : '\n';
  const lines = markdown.split(/\r?\n/);
  const anchors = sourceAnchorsOf(markdown, kind);
  const byId = new Map(anchors.map((a) => [a.id, a]));
  const requirements = new Map(casedRequirementsOf(markdown, kind, anchors).map((r) => [r.anchor, r]));
  const headings = specLines(markdown).flatMap((line) => {
    const heading = headingOf(line);
    return heading ? [{ line: line.number, level: heading.level }] : [];
  });
  const splices: Array<{ at: number; remove: number; insert: string[] }> = [];
  for (const { requirement, add, change } of edits) {
    const r = requirements.get(requirement);
    if (!r) continue;
    const own = r.criteria.map((c) => byId.get(c.anchor)!);
    const last = own.at(-1);
    const texts = add.map(oneLine).filter(Boolean);
    const isLoose = own.length > 1 && !lines[last!.line - 2]?.trim();
    let gone = 0;
    for (const c of own) {
      const at = c.line - 1;
      const form = formOf(lines[at]!);
      const now = change?.get(c.id);
      if (now === null) {
        gone++;
        // the empty line behind it goes along, so that none is left over
        const blank = isLoose && !lines[c.endLine]?.trim() ? 1 : 0;
        splices.push({ at, remove: c.endLine - at + blank, insert: [] });
      } else if (now !== undefined && form) splices.push({ at, remove: c.endLine - at, insert: [itemLike(form, -gone, oneLine(now))] });
      else if (gone > 0 && form && (form.number !== null || form.id)) splices.push({ at, remove: 1, insert: [itemLike(form, -gone, splitCriterionId(ITEM.exec(lines[at]!)![6]!).rest)] });
    }
    if (texts.length === 0) continue;
    const form = last && formOf(lines[last.line - 1]!);
    if (form) splices.push({ at: last.endLine, remove: 0, insert: texts.flatMap((text, i) => [...(isLoose ? [''] : []), itemLike(form, i + 1 - gone, text)]) });
    else if (!last) {
      const level = headings.find((h) => h.line === r.line)?.level ?? 3;
      let end = (headings.find((h) => h.line > r.line && h.level <= level)?.line ?? lines.length + 1) - 1;
      while (end > r.line && !lines[end - 1]!.trim()) end--;
      splices.push({ at: end, remove: 0, insert: ['', criteriaHeading(level, language), '', ...texts.map((text, i) => `${i + 1}. ${text}`)] });
    }
  }
  // from the end, so that the lines before stay where they are; of two at one line the one that was found later goes first
  splices.map((s, order) => ({ ...s, order })).sort((a, b) => b.at - a.at || b.order - a.order).forEach((s) => lines.splice(s.at, s.remove, ...s.insert));
  return lines.join(eol);
}
