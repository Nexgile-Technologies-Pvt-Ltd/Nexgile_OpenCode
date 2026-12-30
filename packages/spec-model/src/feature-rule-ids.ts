/**
 * RUL-1: the stable ids of a feature document's rules (`REQ-BIL-014: Refunds over 500 need approval.`), at the start of
 * each line of its **Requirements** and **Behaviour and rules** sections (`parseFeatureRules` reads them). A line keeps
 * its id while its words change, so evidence, checks and decisions stay with the rule. An id that was given once is
 * never given again: the numbers come from the platform (`feature_rule_prefixes`), never from here.
 *
 * This module writes ids into text, and settles the ids of a text an agent wrote. Pure and browser-safe.
 */
import type { SpecLanguage } from './ears-languages.ts';
import { isTouchUp, matchFeatureRules, parseFeatureRules, ruleKey, ruleSimilarity, splitRuleRef, type FeatureRule } from './feature-rules.ts';
import { documentIdPrefix, ID_PREFIX_REGEX, idPrefixFromName, parseStableRequirementId } from './requirement-ids.ts';

/** What stands before a rule's words: spaces, a list marker, a checkbox. */
const LINE_START = /^\s*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/;

/** What is written at the start of a rule for its id. */
export const ruleIdText = (id: string): string => `${id}: `;

/** The rules of a feature document that have no id yet, in its order. */
export function rulesWithoutId(markdown: string): FeatureRule[] {
  return parseFeatureRules(markdown).filter((r) => r.ref === null);
}

/**
 * DPH-2: those of them that stand on their own: a user story and the criteria under a heading that has an id belong to
 * the requirement of that heading, and it is this id that evidence and checks name.
 */
export function rulesOnTheirOwn(markdown: string): FeatureRule[] {
  const lines = markdown.split(/\r?\n/);
  const rules = parseFeatureRules(markdown);
  const requirements = rules.flatMap((r) => {
    const level = r.ref ? /^\s{0,3}(#{3,6})[ \t]/.exec(lines[r.line]!)?.[1]!.length : undefined;
    if (level === undefined) return [];
    // up to the next heading that is not below this one
    const end = lines.findIndex((l, i) => i > r.line && (/^\s{0,3}(#{1,6})(?:[ \t]|$)/.exec(l)?.[1]!.length ?? 7) <= level);
    return [{ from: r.line, to: end < 0 ? lines.length : end }];
  });
  return rules.filter((r) => r.ref === null && !requirements.some(({ from, to }) => r.line > from && r.line < to));
}

/** The ids a feature document's rules have, each once, in its order. */
export function ruleIdsOf(markdown: string): string[] {
  return [...new Set(parseFeatureRules(markdown).flatMap((r) => (r.ref ? [r.ref] : [])))];
}

/** The ids that more than one rule of the document has. */
export function repeatedRuleIds(markdown: string): string[] {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const { ref } of parseFeatureRules(markdown)) {
    if (!ref) continue;
    if (seen.has(ref)) twice.add(ref);
    seen.add(ref);
  }
  return [...twice];
}

/** Lines of a text with their endings, so that a change of one leaves the others byte for byte. */
const linesOf = (markdown: string): string[] => markdown.split(/(?<=\n)/);

/** The text with ids written in front of these rules of it (`line`: the rule's, as `parseFeatureRules` gives it). */
export function writeRuleIds(markdown: string, ids: ReadonlyMap<number, string>): string {
  if (ids.size === 0) return markdown;
  const lines = linesOf(markdown);
  for (const [line, id] of ids) {
    const text = lines[line];
    if (text === undefined) continue;
    const start = LINE_START.exec(text)![0];
    lines[line] = `${start}${ruleIdText(id)}${text.slice(start.length)}`;
  }
  return lines.join('');
}

/** An id in a text, and not a part of a longer name, a path or an address. */
const ID_IN_TEXT = /(?<![\w./#-])REQ-[A-Z][A-Z0-9-]*-\d{1,6}(?![\w/-]|\.\w)/gi;

/**
 * The text with ids changed: each key of `ids` becomes its value, at the rule it belongs to and where another line
 * names it. All at once, so two ids may change places.
 */
export function replaceRuleIds(markdown: string, ids: ReadonlyMap<string, string>): string {
  if (ids.size === 0) return markdown;
  return markdown.replace(ID_IN_TEXT, (id) => ids.get(id.toUpperCase()) ?? id);
}

/** The ids that lines of a passage begin with, each once: the rules it would write into a feature document. */
export function idsOfPassage(text: string): string[] {
  const out = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const start = /^\s{0,3}#{1,6}[ \t]+/.exec(line)?.[0] ?? LINE_START.exec(line)![0];
    const { ref } = splitRuleRef(line.slice(start.length));
    if (ref) out.add(ref);
  }
  return [...out];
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
    const start = /^\s{0,3}#{1,6}[ \t]+/.exec(text)?.[0] ?? LINE_START.exec(text)![0];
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
 */
export function settleRuleIds(base: string, reply: string, gone: readonly { ref: string | null; text: string }[] = []): SettledRuleIds {
  const before = parseFeatureRules(base);
  const goneAt = new Set(before.flatMap((r, i) => (gone.some((g) => (g.ref && r.ref ? g.ref === r.ref : ruleKey(g.text) === ruleKey(r.text))) ? [i] : [])));
  const goneText = new Map<string, string>();
  for (const i of goneAt) if (before[i]!.ref) goneText.set(before[i]!.ref!, before[i]!.text);
  const known = new Set(before.flatMap((r) => (r.ref ? [r.ref] : [])));
  let markdown = reply;
  // ids nobody gave, and an id written twice, say nothing about which rule a line is: the words do
  const twice = new Set(repeatedRuleIds(markdown));
  const written = parseFeatureRules(markdown);
  const invented = new Set(written.filter((r) => r.ref !== null && !known.has(r.ref)).map((r) => r.line));
  const reused = (ref: string, text: string) => goneText.has(ref) && !isTouchUp(goneText.get(ref)!, text);
  const wrong = written.filter((r) => r.ref !== null && (invented.has(r.line) || twice.has(r.ref) || reused(r.ref, r.text)));
  if (wrong.length > 0) markdown = withoutIds(markdown, wrong);
  if (known.size === 0) return { markdown, restored: 0, fresh: [] };

  // words before ids: an id the agent put on another rule's words goes back to its own
  const after = parseFeatureRules(markdown);
  const words = new Map<string, number>();
  before.forEach((r, i) => {
    if (r.ref && !words.has(ruleKey(r.text))) words.set(ruleKey(r.text), i);
  });
  const swapped = after.filter((r) => {
    const own = r.ref ? words.get(ruleKey(r.text)) : undefined;
    return own !== undefined && before[own]!.ref !== r.ref;
  });
  if (swapped.length > 0) markdown = withoutIds(markdown, swapped);

  const now = swapped.length > 0 ? parseFeatureRules(markdown) : after;
  const matched = matchFeatureRules(before, now, goneAt);
  const back = new Map<number, string>();
  const fresh: number[] = [];
  now.forEach((r, i) => {
    if (r.ref) return;
    const like = matched[i]! >= 0 ? before[matched[i]!]! : null;
    const own = like && invented.has(r.line) && ruleSimilarity(like.text, r.text) < NEARLY_SAME ? null : like;
    if (own?.ref) back.set(r.line, own.ref);
    else if (!own) fresh.push(r.line);
  });
  return { markdown: writeRuleIds(markdown, back), restored: back.size, fresh };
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
