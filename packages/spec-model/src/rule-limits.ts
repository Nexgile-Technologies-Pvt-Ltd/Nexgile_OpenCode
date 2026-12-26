/**
 * RUL-8: the limits a rule of a feature document sets ("at most 5 pieces", "from 50 EUR", "zwischen 10 und 20 kg"), and
 * which of them have a test case below, at and above (docs/specs/tests.md, "Cases for the rules of a feature").
 *
 * A limit is a number (`ruleNumbers`) with a word of comparison beside it. That finds the usual ones in English and
 * German and never a plain amount ("a discount of 7 %"); a limit put in another way is for whoever drafts the cases. A
 * case names the limit it tests as the rule writes it, so `50 EUR`, `EUR 50` and `50.00 €` are the same limit.
 *
 * Pure and browser-safe.
 */
import { ruleNumbers, type RuleNumber } from './rule-numbers.ts';
import { ruleWords, valuesOfRule } from './rule-values.ts';

export const LIMIT_SIDES = ['below', 'at', 'above'] as const;
export type LimitSide = (typeof LIMIT_SIDES)[number];

/** Words that make the number after them a limit; a few words may stand between ("more than the allowed 5"). */
const BEFORE = new RegExp(
  String.raw`(?:\b(?:at (?:most|least)|(?:not |no )?(?:more|less|fewer|later|earlier|older|younger|longer|shorter|greater|higher|lower|bigger|smaller|larger) than|up to|until|within|over|under|above|below|exceeds?|exceeding|exceeded|reach(?:es|ed|ing)?|max(?:imum|imal)?|min(?:imum|imal)?|limit(?:ed)?|from|between|after|before)\b` +
    String.raw`|(?<!\p{L})(?:höchstens|mindestens|(?:nicht )?(?:mehr|weniger|länger|kürzer|älter|jünger|größer|kleiner|höher|niedriger|später|früher) als|bis(?: zu)?|ab|über|unter|innerhalb(?: von)?|überschreite[nt]?|erreich(?:t|en)|grenze|zwischen|nach|vor)(?!\p{L})` +
    String.raw`|[<>≤≥]=?)(?<gap>[^.;:!?\d]{0,24})$`,
  'iu',
);
/** Words that make the number before them one. */
const AFTER = /^[^.;:!?\d]{0,24}?(?:\b(?:or|and) (?:more|less|fewer|over|under|above|below|later|earlier|older|younger|longer|higher|lower)\b|\bat (?:most|least)\b|\b(?:max(?:imum)?|min(?:imum)?)\b|(?<!\p{L})(?:und|oder) (?:mehr|weniger|länger|kürzer|älter|jünger|höher|niedriger)(?!\p{L})|(?<!\p{L})(?:höchstens|mindestens)(?!\p{L}))/iu;
/** "between 5 and 10": what follows the first number of a range is its second one. */
const RANGE = /(?:\b(?:between|from)\b|(?<!\p{L})(?:zwischen|von)(?!\p{L}))[^.;:!?]{0,40}\d[^.;:!?]{0,24}?(?:\band\b|\bto\b|\bund\b|\bbis\b|[-–])[^.;:!?\d]{0,12}$/iu;

/**
 * What a rule says to a reader who knows its values (`rulesWithValues`): "from {Events} events on (Events: 500; BANK: 250)" is
 * "from 500 events on", and "from 250 events on" for the bank. Of a rule without values its own text.
 */
export function ruleReadings(text: string): string[] {
  const values = valuesOfRule(text);
  if (values.size === 0) return [text];
  const saidOf = (value: string) => value.replace(/^[^:]*: /, '');
  const put = (words: string, name: string, value: string) => words.replaceAll(`{${name}}`, value);
  const words = ruleWords(text);
  const readings = [...values].flatMap(([name, said]) =>
    said.map((value) => {
      let reading = put(words, name, saidOf(value));
      for (const [other, [first]] of values) reading = put(reading, other, saidOf(first ?? ''));
      return reading;
    }),
  );
  return [...new Set(readings)];
}

/** The limits of a rule in the order of its text, each once; those of a value that differs between variants too. */
export function ruleLimits(text: string): RuleNumber[] {
  const out = new Map<string, RuleNumber>();
  for (const reading of ruleReadings(text)) for (const n of limitsIn(reading)) if (!out.has(n.key)) out.set(n.key, n);
  return [...out.values()];
}

function limitsIn(text: string): RuleNumber[] {
  const plain = text.normalize('NFC');
  const out: RuleNumber[] = [];
  let from = 0;
  for (const n of ruleNumbers(plain)) {
    if (n.article) continue;
    let at = plain.indexOf(n.written, from);
    if (at < 0) at = plain.indexOf(n.written);
    if (at < 0) continue;
    from = at;
    const before = plain.slice(Math.max(0, at - 80), at);
    const after = plain.slice(at + n.written.length, at + n.written.length + 60);
    if (BEFORE.test(before) || AFTER.test(after) || RANGE.test(before)) out.push(n);
  }
  return out;
}

/** What two writings of one limit share, or null for a text that holds no number. */
export const limitKey = (written: string): string | null => ruleNumbers(written)[0]?.key ?? null;

/** Whether the rule has this number, as a case names its limit. */
export function rulesNumber(text: string, written: string): boolean {
  const key = limitKey(written);
  // "50" for a rule's "50 EUR": the amount without its unit, as people write it
  return key !== null && ruleReadings(text).some((reading) => ruleNumbers(reading).some((n) => !n.article && (n.key === key || bare(n.written) === key)));
}

export interface RuleToTest {
  id: string;
  text: string;
}
/** A case's link to a rule: which one, and on which side of which of its limits it is. */
export interface CaseOfRule {
  ruleId: string;
  limit?: string | null | undefined;
  side?: LimitSide | null | undefined;
}
export interface CasesMissing {
  /** Rules that no case tests. */
  rules: string[];
  /** Limits with a side no case is on. */
  limits: Array<{ ruleId: string; limit: string; sides: LimitSide[] }>;
}

/** What the rules still need: each at least one case, and each limit a case below, at and above it. */
export function casesMissing(rules: readonly RuleToTest[], links: readonly CaseOfRule[]): CasesMissing {
  const out: CasesMissing = { rules: [], limits: [] };
  for (const rule of rules) {
    const mine = links.filter((l) => l.ruleId === rule.id);
    if (mine.length === 0) out.rules.push(rule.id);
    // what the cases call a limit is one too, however the rule puts it
    const named = mine.flatMap((l) => (l.limit && rulesNumber(rule.text, l.limit) ? [l.limit] : []));
    const limits = ruleLimits(rule.text).map((n) => n.written);
    for (const n of named) if (!limits.some((l) => sameLimit(l, n))) limits.push(n);
    for (const limit of limits) {
      const has = new Set(mine.flatMap((l) => (l.limit && l.side && sameLimit(limit, l.limit) ? [l.side] : [])));
      const sides = LIMIT_SIDES.filter((s) => !has.has(s));
      if (sides.length > 0) out.limits.push({ ruleId: rule.id, limit, sides });
    }
  }
  return out;
}

/** A limit by its number alone, without its unit. */
const bare = (written: string) => limitKey(written.replace(/^minus\s/iu, '-').replace(/[^\d.,\s\u00a0\u202f−–-]/gu, ''));
/** The same number with the same unit, or one of them without any. */
function sameLimit(a: string, b: string): boolean {
  const [x, y] = [limitKey(a), limitKey(b)];
  if (x === null || y === null) return false;
  if (x === y) return true;
  const plain = (key: string) => /^[\d.e+-]+$/.test(key);
  return (plain(x) || plain(y)) && bare(a) !== null && bare(a) === bare(b);
}
