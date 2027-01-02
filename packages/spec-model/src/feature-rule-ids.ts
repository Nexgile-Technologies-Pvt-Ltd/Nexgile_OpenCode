/**
 * RUL-1: the stable ids of a feature document's rules (`REQ-BIL-014: Refunds over 500 need approval.`), at the start of
 * each line of its **Requirements** and **Behaviour and rules** sections (`parseFeatureRules` reads them). A line keeps
 * its id while its words change, so evidence, checks and decisions stay with the rule. An id that was given once is
 * never given again: the numbers come from the platform (`feature_rule_prefixes`), never from here.
 *
 * DPH-1: a requirement in full depth has its id in its heading (`### REQ-BIL-014: Refunds`), and its criteria are counted
 * below it: the number of the list is the criterion's (`AC-BIL-014.2`), so a criterion has no id written, and none is given
 * by the platform. One that was a rule of its own before keeps the id it had (`2. REQ-BIL-009: …`).
 *
 * This module writes ids into text, and settles the ids and numbers of a text an agent wrote. Pure and browser-safe.
 */
import type { SpecLanguage } from './ears-languages.ts';
import { featureRuleSectionOf, isTouchUp, matchFeatureRules, parseFeatureRules, plainRuleText, ruleKey, ruleSimilarity, splitRuleRef, type FeatureRule } from './feature-rules.ts';
import { headingOf, specLines } from './grammar/spec/lines.ts';
import { requirementHeadingOf, splitCriterionId } from './requirement-form.ts';
import { criterionIdFor, documentIdPrefix, ID_PREFIX_REGEX, idPrefixFromName, isStableRequirementId, parseStableCriterionId, parseStableRequirementId } from './requirement-ids.ts';

/** What stands before a rule's words: spaces, a list marker, a checkbox. */
const LINE_START = /^\s*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/;

/** What is written at the start of a rule for its id. */
export const ruleIdText = (id: string): string => `${id}: `;

/** The id that is written at a rule (`REQ-BIL-014`), or null: the number of a criterion is counted, not written. */
export const writtenRuleId = (rule: Pick<FeatureRule, 'ref'>): string | null => (rule.ref !== null && isStableRequirementId(rule.ref) ? rule.ref : null);

/** The rules of a feature document that wait for an id, in its order. A criterion waits for none: it gets its number from its list. */
export function rulesWithoutId(markdown: string): FeatureRule[] {
  return parseFeatureRules(markdown).filter((r) => r.ref === null && r.kind !== 'criterion');
}

/** The ids a feature document's rules have, each once, in its order. */
export function ruleIdsOf(markdown: string): string[] {
  return [...new Set(parseFeatureRules(markdown).flatMap((r) => writtenRuleId(r) ?? []))];
}

/** The ids that more than one rule of the document has. */
export function repeatedRuleIds(markdown: string): string[] {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const rule of parseFeatureRules(markdown)) {
    const ref = writtenRuleId(rule);
    if (!ref) continue;
    if (seen.has(ref)) twice.add(ref);
    seen.add(ref);
  }
  return [...twice];
}

/** Lines of a text with their endings, so that a change of one leaves the others byte for byte. */
const linesOf = (markdown: string): string[] => markdown.split(/(?<=\n)/);

const HEADING_START = /^\s{0,3}#{1,6}[ \t]+/;

/** The text with ids written in front of these rules of it (`line`: the rule's, as `parseFeatureRules` gives it). */
export function writeRuleIds(markdown: string, ids: ReadonlyMap<number, string>): string {
  if (ids.size === 0) return markdown;
  const lines = linesOf(markdown);
  for (const [line, id] of ids) {
    const text = lines[line];
    if (text === undefined) continue;
    const heading = HEADING_START.exec(text)?.[0];
    const start = heading ?? LINE_START.exec(text)![0];
    lines[line] = `${start}${ruleIdText(id)}${heading === undefined ? text.slice(start.length) : withoutNumber(text.slice(start.length))}`;
  }
  return lines.join('');
}

/** A heading's words without the number of a requirement of a change (`Requirement 3: Refunds`): on the page of a feature the id takes its place. */
export function withoutNumber(heading: string): string {
  const named = requirementHeadingOf(heading.trimEnd());
  return named && named.title && !isStableRequirementId(named.id) ? `${named.title}${heading.slice(heading.trimEnd().length)}` : heading;
}

/** An id of a rule or of a criterion in a text, and not a part of a longer name, a path or an address. */
const ID_IN_TEXT = /(?<![\w./#-])(?:REQ-[A-Z][A-Z0-9-]*-\d{1,6}|AC-[A-Z][A-Z0-9-]*-\d{1,6}\.\d{1,4})(?![\w/-]|\.\w)/gi;

/**
 * The id that a rule has once these changed (`ids`: old to new); a criterion goes with its requirement. Any other text is
 * answered as it is.
 */
export function changedRuleId(id: string, ids: ReadonlyMap<string, string>): string {
  const criterion = parseStableCriterionId(id);
  const now = ids.get(criterion ? criterion.requirementId : id.trim().toUpperCase());
  return now === undefined ? id : criterion ? criterionIdFor(now, criterion.item) : now;
}

/**
 * The text with ids changed: each key of `ids` becomes its value, at the rule it belongs to and where another line
 * names it or one of its criteria. All at once, so two ids may change places.
 */
export function replaceRuleIds(markdown: string, ids: ReadonlyMap<string, string>): string {
  if (ids.size === 0) return markdown;
  return markdown.replace(ID_IN_TEXT, (id) => changedRuleId(id, ids));
}

/**
 * Whether `now` is the line `was` with nothing but the numbers that the platform gives by itself (`numbersToGive`): an id at a requirement's
 * heading that had none or had one twice, the same id further down, and the number of a criterion. The rest is what somebody wrote.
 * `given` holds the ids that changed above this line, and gets the one of this heading.
 */
export function isLineButNumbers(was: string, now: string, isHeading: boolean, given: Map<string, string>): boolean {
  if (was === now) return true;
  if (isHeading) {
    const [before, after] = [requirementHeadingOf(was.trimEnd()), requirementHeadingOf(now.trimEnd())];
    if (!after || !isStableRequirementId(after.id) || (before?.title ?? was.trim()) !== after.title) return false;
    if (before) given.set(before.id, after.id);
    return true;
  }
  const [before, after] = [splitCriterionId(was), splitCriterionId(now)];
  return replaceRuleIds(was, given) === now || (before.id !== null && after.id !== null && before.rest === after.rest);
}

/** The same of a whole Markdown text; an item of a numbered list may have another number. */
export function isTextButNumbers(was: string, now: string): boolean {
  if (was === now) return true;
  const [before, after] = [was.split(/\r?\n/), now.split(/\r?\n/)];
  const given = new Map<string, string>();
  return (
    before.length === after.length &&
    before.every((line, i) => {
      const [a, b] = [line, after[i]!].map((l) => HEADING_START.exec(l)?.[0]);
      if (a !== undefined || b !== undefined) return a === b && isLineButNumbers(line.slice(a!.length), after[i]!.slice(a!.length), true, given);
      const [x, y] = [line, after[i]!].map((l) => LINE_START.exec(l)![0]);
      return x!.replace(/\d+/, '') === y!.replace(/\d+/, '') && isLineButNumbers(line.slice(x!.length), after[i]!.slice(y!.length), false, given);
    })
  );
}

/** The ids that lines of a passage begin with, each once: the rules it would write into a feature document. */
export function idsOfPassage(text: string): string[] {
  const out = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const start = HEADING_START.exec(line)?.[0] ?? LINE_START.exec(line)![0];
    const { ref } = splitRuleRef(line.slice(start.length));
    if (ref) out.add(ref);
  }
  return [...out];
}

/**
 * DPH-7: the headings of requirements (`REQ-BSK-001: Find the basket again`, `Requirement 1: …`) of `after` that stand in none of the two
 * sections of rules, and that `before` did not have there: they look like requirements, and nothing counts, tests or builds them.
 */
export function misplacedRequirements(before: string, after: string): string[] {
  const had = new Set(requirementHeadingsOutside(before));
  return requirementHeadingsOutside(after).filter((heading) => !had.has(heading));
}

function requirementHeadingsOutside(markdown: string): string[] {
  const out: string[] = [];
  let isIn = false;
  for (const line of specLines(markdown)) {
    const heading = headingOf(line);
    if (!heading) continue;
    if (heading.level <= 2) isIn = featureRuleSectionOf(line.text) !== null;
    if (isIn) continue;
    const { ref } = splitRuleRef(heading.text);
    if ((ref && isStableRequirementId(ref)) || requirementHeadingOf(plainRuleText(heading.text))) out.push(plainRuleText(heading.text));
  }
  return out;
}

/** The ids of rules that a new text of a document left out, although the rule itself is still there. */
export function droppedRuleIds(before: string, after: string): string[] {
  if (repeatedRuleIds(before).length > 0) return [];
  const now = new Set(ruleIdsOf(after));
  const back = new Set(ruleIdsOf(settleRuleIds(before, after).markdown));
  return ruleIdsOf(before).filter((id) => !now.has(id) && back.has(id));
}

/** The text with the ids of these rules taken out (`line` as above). */
function withoutIds(markdown: string, rules: readonly FeatureRule[]): string {
  const lines = linesOf(markdown);
  for (const rule of rules) {
    const text = lines[rule.line]!;
    const start = HEADING_START.exec(text)?.[0] ?? LINE_START.exec(text)![0];
    lines[rule.line] = `${start}${splitRuleRef(text.slice(start.length)).rest}`;
  }
  return lines.join('');
}

/** Words this alike are the same rule although the agent gave the line an id of its own. */
const NEARLY_SAME = 0.75;

export interface SettledRuleIds {
  markdown: string;
  /** Rules that got the id back that the answer left out or changed. */
  restored: number;
  /** The lines of rules that are new and wait for an id, in order: given only where the document uses ids. */
  fresh: number[];
}

/**
 * The ids of an agent's new text of a feature document (`base`: the text it was given). A rule that is the same one
 * (`matchFeatureRules`: by its words, or nearly) has the id it had, whether the agent dropped it, changed it or
 * gave it to another line. An id that `base` does not have is the agent's own invention and is taken out; it still says
 * that the agent took the line for a new rule, so only nearly the same words make it the old one. Rules that are new are
 * listed in `fresh` when the document's rules have ids, so that the platform gives them the next numbers. A document
 * whose rules have none is answered as it is, except for invented ids.
 *
 * `gone`: the rules a finished spec replaces or removes. What stands in their place is another rule, with a new id.
 *
 * DPH-1: a requirement in full depth always waits for an id, because its criteria are numbered after it, and the numbers of
 * criteria are settled in the same way (`settleCriterionNumbers`).
 */
export function settleRuleIds(base: string, reply: string, gone: readonly { ref: string | null; text: string }[] = []): SettledRuleIds {
  const before = parseFeatureRules(base);
  const goneAt = new Set(before.flatMap((r, i) => (gone.some((g) => (g.ref && r.ref ? g.ref === r.ref : ruleKey(g.text) === ruleKey(r.text))) ? [i] : [])));
  const goneText = new Map<string, string>();
  for (const i of goneAt) if (before[i]!.ref) goneText.set(before[i]!.ref!, before[i]!.text);
  const known = new Set(before.flatMap((r) => writtenRuleId(r) ?? []));
  let markdown = settleCriterionNumbers(base, reply, goneAt);
  // ids nobody gave, and an id written twice, say nothing about which rule a line is: the words do
  const twice = new Set(repeatedRuleIds(markdown));
  const written = parseFeatureRules(markdown).filter((r) => writtenRuleId(r) !== null);
  const invented = new Set(written.filter((r) => !known.has(r.ref!)).map((r) => r.line));
  const reused = (ref: string, text: string) => goneText.has(ref) && !isTouchUp(goneText.get(ref)!, text);
  const wrong = written.filter((r) => invented.has(r.line) || twice.has(r.ref!) || reused(r.ref!, r.text));
  if (wrong.length > 0) markdown = withoutIds(markdown, wrong);
  const isWaiting = (r: FeatureRule) => r.ref === null && r.kind !== 'criterion';
  if (known.size === 0) return { markdown, restored: 0, fresh: parseFeatureRules(markdown).flatMap((r) => (isWaiting(r) && r.kind === 'requirement' ? [r.line] : [])) };

  // words before ids: an id the agent put on another rule's words goes back to its own
  const after = parseFeatureRules(markdown);
  const words = new Map<string, number>();
  before.forEach((r, i) => {
    if (writtenRuleId(r) && !words.has(ruleKey(r.text))) words.set(ruleKey(r.text), i);
  });
  const swapped = after.filter((r) => {
    const own = writtenRuleId(r) ? words.get(ruleKey(r.text)) : undefined;
    return own !== undefined && before[own]!.ref !== r.ref;
  });
  if (swapped.length > 0) markdown = withoutIds(markdown, swapped);

  const now = swapped.length > 0 ? parseFeatureRules(markdown) : after;
  const matched = matchFeatureRules(before, now, goneAt);
  const back = new Map<number, string>();
  const fresh: number[] = [];
  const there = new Set(now.flatMap((r) => writtenRuleId(r) ?? []));
  now.forEach((r, i) => {
    if (writtenRuleId(r)) return;
    const like = matched[i]! >= 0 ? before[matched[i]!]! : null;
    const own = like && invented.has(r.line) && ruleSimilarity(like.text, r.text) < NEARLY_SAME ? null : like;
    const id = own ? writtenRuleId(own) : null;
    // a rule of its own that became a criterion keeps its id, unless its requirement has it now
    if (id && (r.kind !== 'criterion' || !there.has(id))) back.set(r.line, id);
    else if (!own && isWaiting(r)) fresh.push(r.line);
  });
  return { markdown: writeRuleIds(markdown, back), restored: back.size, fresh };
}

/** The number of a criterion below its requirement (`2` of `AC-MAT-001.2`), or null. */
const itemOf = (rule: FeatureRule): number | null => (rule.ref === null ? null : (parseStableCriterionId(rule.ref)?.item ?? null));

const LIST_NUMBER = /^(\s*)(\d{1,9})(?=[.)])/;

/**
 * The text with other numbers for these criteria (`line` as above): only the number of the list, and the lines below the
 * item move with it when it gets a digit more or less.
 */
export function writeCriterionNumbers(markdown: string, numbers: ReadonlyMap<number, number>): string {
  if (numbers.size === 0) return markdown;
  const lines = linesOf(markdown);
  for (const rule of parseFeatureRules(markdown)) {
    const number = numbers.get(rule.line);
    const m = number === undefined ? null : LIST_NUMBER.exec(lines[rule.line]!);
    if (!m || Number(m[2]) === number) continue;
    lines[rule.line] = `${m[1]}${number}${lines[rule.line]!.slice(m[0].length)}`;
    const more = String(number).length - m[2]!.length;
    for (let i = rule.line + 1; more !== 0 && i < (rule.blockEnd ?? rule.endLine); i++) {
      const text = lines[i]!;
      if (/^\s*$/.test(text) || !/^ {2}/.test(text)) continue;
      lines[i] = more > 0 ? ' '.repeat(more) + text : text.replace(new RegExp(`^ {1,${-more}}`), '');
    }
  }
  return lines.join('');
}

/**
 * The numbers of the criteria of an agent's new text (`base`: the text it was given). A list is easily numbered anew when
 * something is put in the middle, but the number of a criterion lasts: one that was there keeps the number it had, and a
 * new one gets the next that is free, wherever it stands.
 */
export function settleCriterionNumbers(base: string, reply: string, gone: ReadonlySet<number> = new Set()): string {
  const before = parseFeatureRules(base);
  if (!before.some((r) => r.kind === 'criterion')) return reply;
  const after = parseFeatureRules(reply);
  const matched = matchFeatureRules(before, after, gone);
  const numbers = new Map<number, number>();
  after.forEach((title, t) => {
    if (title.kind !== 'requirement' || !title.ref) return;
    const own = after.flatMap((r, i) => (r.of === t && itemOf(r) !== null && r.ref === criterionIdFor(title.ref!, itemOf(r)!) ? [i] : []));
    const ofIt = (r: FeatureRule) => r.ref !== null && parseStableCriterionId(r.ref)?.requirementId === title.ref;
    const taken = new Set<number>();
    const waiting: number[] = [];
    for (const i of own) {
      const was = matched[i]! >= 0 ? before[matched[i]!]! : null;
      const item = was && ofIt(was) ? itemOf(was) : null;
      if (item === null || taken.has(item)) waiting.push(i);
      else {
        taken.add(item);
        numbers.set(after[i]!.line, item);
      }
    }
    let highest = Math.max(0, ...taken, ...before.filter(ofIt).map((r) => itemOf(r)!));
    for (const i of waiting) {
      const item = itemOf(after[i]!)!;
      highest = item > highest ? item : highest + 1;
      numbers.set(after[i]!.line, highest);
    }
  });
  return writeCriterionNumbers(reply, numbers);
}

/**
 * The prefix for the ids of a feature: the one most of its rules use, else one made from its title (`Password reset`
 * gives `PR`), with a number behind it while another feature has it (`PR2`).
 */
export function rulePrefixFor(input: { title: string; ids: readonly string[]; taken: (prefix: string) => boolean; language?: SpecLanguage }): string {
  const own = documentIdPrefix(input.ids);
  if (own) return own;
  const base = idPrefixFromName(input.title, input.language).slice(0, 7);
  for (let n = 1; ; n++) {
    const prefix = n === 1 ? base : `${base}${n}`;
    if (ID_PREFIX_REGEX.test(prefix) && !input.taken(prefix)) return prefix;
  }
}

/** The highest number of each prefix among `ids`. */
export function highestNumbers(ids: readonly string[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const id of ids) {
    const stable = parseStableRequirementId(id);
    if (stable) out.set(stable.prefix, Math.max(out.get(stable.prefix) ?? 0, stable.number));
  }
  return out;
}
