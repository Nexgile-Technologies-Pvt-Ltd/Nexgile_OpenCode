/**
 * DPH-1: which numbers the requirements in full depth of a feature document still need, so that nobody has to write one:
 *
 * - a requirement without a number gets one: the number it had, when only the heading lost it, else the next that is free;
 * - of two requirements with one number (a copy was pasted) the one that was there first keeps it, and so does the page
 *   that had it first when it came from another feature;
 * - of two criteria with one number (two people wrote one at the same moment) the one that was there first keeps it, and
 *   the other gets the next one that no criterion of its requirement ever had.
 *
 * Only what is new changes. What stood on a page for longer than a day without a number, or with one twice, is left to a
 * person (**Number the rules**), and rules of one line are left alone.
 *
 * It says what to do and changes nothing: platform-api gives the numbers and writes them (`specs/rule-numbers.ts`).
 * Pure and browser-safe.
 */
import { writtenRuleId } from './feature-rule-ids.ts';
import { parseFeatureRules, requirementBlocksOf, ruleKey, type FeatureRule, type FeatureRuleKind, type RequirementBlock } from './feature-rules.ts';
import { criterionIdFor, parseStableCriterionId } from './requirement-ids.ts';
import { countedCriteria, splitCriterionId } from './requirement-form.ts';

/** What is on a page for longer than this is not new any more. */
export const NEW_FOR_MS = 86_400_000;

/** Of two criteria that came within this time, the numbers follow the order of the page: nobody names them yet. */
const AT_ONCE_MS = 60_000;

/** A rule of the page as the platform read it last. */
export interface KnownRule {
  ref: string | null;
  text: string;
  kind: FeatureRuleKind;
  /** When the platform read it first, in milliseconds. */
  since: number;
  /** Its line is not on the page any more. */
  isGone: boolean;
}

export interface NumbersKnown {
  /** In the order of the page. */
  rules: readonly KnownRule[];
  /** The numbers of requirements that another page of the project has too, with when the platform read them there first. */
  elsewhere: ReadonlyMap<string, number>;
  now: number;
}

export interface NewNumbers {
  /** By the line of the heading: the number to write (null: the next one that is free) in the place of `was`, up to the line `end`. */
  requirements: Array<{ line: number; end: number; was: string | null; id: string | null }>;
  /** By the line of a criterion: its number in the list, or in the id that is written there. */
  criteria: Map<number, number>;
}

/** Somebody writes a number there just now (`REQ-ORD-`): it is theirs. */
const HALF_WRITTEN = /^(?:\*\*|__)?(?:REQ|AC)(?:-|$)/i;

const listNumberOf = (line: string): number | null => {
  const m = /^\s*(\d{1,4})[.)]/.exec(line);
  return m ? Number(m[1]) : null;
};

export function numbersToGive(markdown: string, known: NumbersKnown): NewNumbers {
  const out: NewNumbers = { requirements: [], criteria: new Map() };
  const blocks = requirementBlocksOf(markdown);
  if (blocks.length === 0) return out;
  const lines = countedCriteria(markdown).split(/\r?\n/);
  const rules = parseFeatureRules(markdown);
  const criteriaOf = (b: RequirementBlock): FeatureRule[] => rules.filter((r) => r.kind === 'criterion' && r.line > b.line && r.line < b.end);
  const isOldRow = (k: KnownRule) => k.since < known.now - NEW_FOR_MS;
  const oldWords = new Set(known.rules.filter((k) => k.kind !== 'rule' && isOldRow(k)).map((k) => ruleKey(k.text)));
  const isOld = (b: RequirementBlock) => oldWords.has(ruleKey(b.title)) || criteriaOf(b).some((c) => oldWords.has(ruleKey(c.text)));
  const there = known.rules.filter((k) => !k.isGone);
  /**
   * Of several places with one number, the ones that need another: all but the one that was there first. That one has the
   * words of the oldest row; of two with the same words it stands between the same rules as before.
   */
  const others = <P extends { line: number; text: string }>(places: readonly P[], ref: string, before = Infinity): P[] => {
    const rows = there.filter((k) => k.ref === ref && k.since < before).sort((a, b) => a.since - b.since);
    if (rows.filter(isOldRow).length >= places.length) return [];
    let first = places[0];
    for (const row of rows) {
      const same = places.filter((p) => ruleKey(p.text) === ruleKey(row.text));
      if (same.length === 0) continue;
      const around = neighbours(there, there.indexOf(row));
      const fits = (p: P) => neighbours(rules, rules.findIndex((r) => r.line === p.line)).filter((text, side) => text === around[side]).length;
      first = same.reduce((best, p) => (fits(p) > fits(best) ? p : best));
      break;
    }
    return places.filter((p) => p !== first);
  };

  const blockAt = new Map(blocks.map((b) => [b.line, b]));
  /** Every line that has a number of its own. */
  const written = new Map<string, Array<{ line: number; text: string }>>();
  const has = (ref: string, line: number, text: string) => written.set(ref, [...(written.get(ref) ?? []), { line, text }]);
  for (const r of rules) if (writtenRuleId(r) && !blockAt.has(r.line)) has(r.ref!, r.line, r.text);
  for (const b of blocks) if (b.ref) has(b.ref, b.line, b.title);
  for (const list of written.values()) list.sort((a, b) => a.line - b.line);

  const again = new Set<number>();
  for (const [ref, places] of written) {
    // of two pages with one number, the one that had it first; one that nobody read here yet is the newer one
    const here = Math.min(Infinity, ...known.rules.flatMap((k) => (k.ref === ref ? [k.since] : [])));
    const isAnothers = here >= known.now - NEW_FOR_MS && (known.elsewhere.get(ref) ?? Infinity) < here;
    for (const p of isAnothers ? places : places.length > 1 ? others(places, ref) : []) again.add(p.line);
  }
  const givenBack = new Set<string>();
  for (const b of blocks) {
    if (b.ref) {
      if (again.has(b.line)) out.requirements.push({ line: b.line, end: b.end, was: b.ref, id: null });
      continue;
    }
    const words = lines[b.line]!.replace(/^\s*#+\s*/, '');
    if (isOld(b) || HALF_WRITTEN.test(words)) continue;
    const had = known.rules.find((k) => k.kind === 'requirement' && k.ref !== null && ruleKey(k.text) === ruleKey(b.title) && !written.has(k.ref) && !givenBack.has(k.ref) && !known.elsewhere.has(k.ref));
    if (had) givenBack.add(had.ref!);
    out.requirements.push({ line: b.line, end: b.end, was: null, id: had?.ref ?? null });
  }

  const givenTo = new Map(out.requirements.map((r) => [r.line, r]));
  for (const b of blocks) {
    const items = itemsOf(b);
    if (new Set(items.map((i) => i.number)).size === items.length) continue;
    // the rows of a requirement whose number goes to another one say nothing about it
    const ref = givenTo.get(b.line)?.was ? null : (b.ref ?? givenTo.get(b.line)?.id ?? null);
    const ever = ref === null ? [] : known.rules.flatMap((k) => (k.ref ? (parseStableCriterionId(k.ref) ?? []) : [])).filter((c) => c.requirementId === ref);
    let highest = Math.max(...items.map((i) => i.number), ...ever.map((c) => c.item));
    const byNumber = Map.groupBy(items, (i) => i.number);
    const wrong = [...byNumber].flatMap(([number, same]) => (same.length < 2 ? [] : others(same, ref === null ? '' : criterionIdFor(ref, number), known.now - AT_ONCE_MS)));
    for (const { line } of wrong.sort((x, y) => x.line - y.line)) out.criteria.set(line, ++highest);
  }
  return out;

  /** The criteria of a requirement that have a number: that of the list, or the one that is written out. */
  function itemsOf(b: RequirementBlock): Array<{ line: number; number: number; text: string }> {
    return criteriaOf(b).flatMap((c) => {
      const source = lines[c.line]!.replace(/^\s*(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?/, '');
      const id = splitCriterionId(source).id;
      const own = id ? parseStableCriterionId(id) : null;
      if (own) return own.requirementId === b.ref ? [{ line: c.line, number: own.item, text: c.text }] : [];
      const number = writtenRuleId(c) ? null : listNumberOf(lines[c.line]!);
      return number === null ? [] : [{ line: c.line, number, text: c.text }];
    });
  }
}

/** The words of the rule before this one and of the one after it with all its criteria, '' for none. */
function neighbours(rules: ReadonlyArray<{ text: string; kind?: FeatureRuleKind }>, i: number): [before: string, after: string] {
  let next = i + 1;
  if (rules[i]?.kind === 'requirement') while (rules[next]?.kind === 'criterion') next++;
  return [ruleKey(rules[i - 1]?.text ?? ''), ruleKey(rules[next]?.text ?? '')];
}

/** Whether there is anything to do. */
export const hasNumbersToGive = (numbers: NewNumbers): boolean => numbers.requirements.length + numbers.criteria.size > 0;
