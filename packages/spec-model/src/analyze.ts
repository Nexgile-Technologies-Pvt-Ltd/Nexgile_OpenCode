/**
 * Analyze Requirements (E5-4, KR-70): reports inconsistencies, ambiguities and
 * missing edge cases in a spec's `requirements.md`.
 *
 * Two layers:
 *  1. `analyzeRequirements` — a deterministic pass that runs instantly and
 *     offline: document structure, EARS form, vague wording, duplicate and
 *     contradicting criteria, and edge cases a requirement's subject usually
 *     needs but its criteria never mention.
 *  2. `buildAnalyzeRequirementsPrompt` — the same review handed to the spec's
 *     agent, with the deterministic findings attached, for the judgement calls
 *     a rule cannot make. The agent reports and proposes fixes; it does not
 *     edit the file until the user agrees.
 * Pure: no filesystem access.
 */
import { EARS_LANGUAGES, EDGE_CASE_MESSAGES, plainWords, unavailableChecksNote, VAGUE_HINTS, vagueWords, withoutAddresses, withoutCitations, type EdgeCaseId, type EdgeCaseWords, type SpecLanguage } from './ears-languages.ts';
import { lintEarsRequirements, parseEarsStatement, parseRequirementsMd, type AcceptanceCriterion, type EarsLintIssue, type ParsedRequirementsMd, type Requirement } from './ears.ts';
import type { QualityTopic } from './quality-catalogue.ts';
import { isQualityTitle, qualityTopicOfVague } from './quality-note.ts';
import { VariantSpan } from './variant-checks.ts';
import { variantKey, type ProjectVariants, type VariantValue } from './variant-marks.ts';
import { hasPlaceholder } from './placeholders.ts';
import { placeholdersIn } from './variant-view.ts';
import { replaceBetween } from './text-ends.ts';

export type FindingCategory = 'inconsistency' | 'ambiguity' | 'missing-edge-case' | 'structure' | 'ears';
export type FindingSeverity = 'error' | 'warning' | 'info';

export interface RequirementsFinding {
  /** Stable id within one report (`F1`, `F2`, …). */
  id: string;
  category: FindingCategory;
  severity: FindingSeverity;
  message: string;
  suggestion?: string;
  requirementId?: string;
  criterionId?: string;
  /** 0-based line in requirements.md. */
  line?: number;
  /** SCP-5: for a vague word that a quality target can put a number to: the topic of the catalogue that asks for it. */
  qualityTopic?: QualityTopic;
}

export interface RequirementsAnalysis {
  requirementCount: number;
  criterionCount: number;
  /** Criteria in EARS form. */
  earsCount: number;
  findings: RequirementsFinding[];
  counts: Record<FindingCategory, number>;
  /** LNG-3: the language the document was checked in; absent: English, as nothing says otherwise. */
  language?: SpecLanguage;
  /** LNG-3: "2 checks are not available for French yet: …"; absent when the language has them all. */
  unavailable?: string;
}

// ---------------------------------------------------------------------------
// Vocabulary (`ears-languages.ts`: vague words, edge cases, units and stop words of each language)
// ---------------------------------------------------------------------------

const STOP = new Map<SpecLanguage, ReadonlySet<string>>();
function stopWords(language: SpecLanguage): ReadonlySet<string> {
  let stop = STOP.get(language);
  if (!stop) STOP.set(language, (stop = new Set(EARS_LANGUAGES[language].stopWords)));
  return stop;
}

/** Writing without spaces between words. */
const UNSPACED = String.raw`\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}`;
const UNSPACED_LETTER = new RegExp(`[${UNSPACED}]`, 'u');
/** A run of letters and digits of any language, or one letter of a writing without spaces. */
const WORD = new RegExp(String.raw`[${UNSPACED}]|(?:(?![${UNSPACED}])[\p{L}\p{M}\p{N}])+`, 'gu');

/**
 * The words of `text` but the stop words, in lower case. A criterion in the English form may say the rest in any
 * language: "WHEN 会员提交订单 THEN THE 商城系统 SHALL …". Read as A to Z only, all of those would be the same.
 */
function words(text: string, language: SpecLanguage): string[] {
  const out: string[] = [];
  const stop = stopWords(language);
  for (const w of plainWords(text).toLowerCase().match(WORD) ?? []) if (!stop.has(w)) out.push(w);
  return out;
}

function jaccard(a: string[], b: string[]): number {
  const A = new Set(a);
  const B = new Set(b);
  if (!A.size && !B.size) return 1;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}

function norm(text: string | undefined, language: SpecLanguage): string {
  return words(text ?? '', language).join(' ');
}

interface QuantityReader {
  re: RegExp;
  units: ReadonlyArray<{ read: RegExp; unit: string; factor: number }>;
  value: (text: string) => number;
}
const QUANTITIES = new Map<SpecLanguage, QuantityReader | null>();

function quantityReader(language: SpecLanguage): QuantityReader | null {
  let reader = QUANTITIES.get(language);
  if (reader !== undefined) return reader;
  const words = EARS_LANGUAGES[language].checks.quantities;
  if (!words) reader = null;
  else {
    const units = words.units.map((u) => u.read).join('|');
    const number =
      language === 'en' ? `\\d{1,3}(?:[${words.thousands}]\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?` : `\\d{1,3}(?:[${words.thousands}]\\d{3})+(?:${words.decimal}\\d+)?|\\d+(?:[${words.decimal}.]\\d+)?`;
    const thousands = words.thousands ? new RegExp(`[${words.thousands}](?=\\d{3}(?!\\d))`, 'g') : null;
    reader = {
      // (`\b` knows only A to Z)
      re: language === 'en' ? new RegExp(`(?<![\\d.,])(${number})\\s*(${units})\\b`, 'gi') : new RegExp(`(?<![\\p{L}\\d.,])(${number})\\s*(${units})(?![\\p{L}\\p{N}])`, 'giu'),
      units: words.units.map((u) => ({ read: new RegExp(`^(?:${u.read})$`, 'iu'), unit: u.unit, factor: u.factor ?? 1 })),
      value: (text) => Number((thousands ? text.replace(thousands, '') : text).replace(words.decimal, '.')),
    };
  }
  QUANTITIES.set(language, reader);
  return reader;
}

/** `within 2 seconds` → [{ value: 2, unit: 'second' }]; `innerhalb von 1,5 Minuten` → [{ value: 90, unit: 'second' }]. */
function quantities(text: string, language: SpecLanguage): Array<{ value: number; unit: string }> {
  const out: Array<{ value: number; unit: string }> = [];
  const reader = quantityReader(language);
  if (!reader) return out;
  for (const m of text.matchAll(reader.re)) {
    const { unit, factor } = reader.units.find((u) => u.read.test(m[2]!))!;
    const value = reader.value(m[1]!);
    out.push({ value: factor < 1 ? value / Math.round(1 / factor) : value * factor, unit });
  }
  return out;
}

/** `jaccard` of two word sets made once per criterion. */
function jaccardOfSets(A: ReadonlySet<string>, B: ReadonlySet<string>): number {
  if (!A.size && !B.size) return 1;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}

/** How alike two conditions must be (Jaccard of their words) for their criteria to be compared. */
const LOOSE_CONDITION = 0.75;

/** What turns a condition round, as `words` reads it (`isn't` is "isn" and "t", `n'est` is "n" and "est"). */
const NEGATIONS: ReadonlySet<string> = new Set([
  ...'not no never none nor cannot without t'.split(' '),
  ...'nicht nie niemals kein keine keinen keinem keiner keines ohne'.split(' '),
  ...'ne n pas jamais aucun aucune sans'.split(' '),
  ...'不没沒未无無非否勿',
]);

/** The words that a condition denies: `stored` of "is in the list and is not stored". */
function deniedWords(found: readonly string[]): ReadonlySet<string> {
  const denied = new Set<string>();
  found.forEach((w, i) => {
    if (NEGATIONS.has(w)) denied.add(found.slice(i + 1).find((next) => !NEGATIONS.has(next)) ?? '');
  });
  return denied;
}

/**
 * Whether two conditions that are much alike are the same one. "Differs in a field" and "equals in every field" are not,
 * nor are "is stored" and "is not stored": there one criterion with SHALL and one with SHALL NOT belong together. One
 * that only says more ("cancels an order", "cancels an order online") is, since both hold then.
 */
function holdTogether(a: PreparedCriterion, b: PreparedCriterion): boolean {
  if (a.denied.size !== b.denied.size || [...a.denied].some((w) => !b.denied.has(w))) return false;
  const saysMore = (x: ReadonlySet<string>, y: ReadonlySet<string>) => [...x].some((w) => !y.has(w));
  return !(saysMore(a.condition, b.condition) && saysMore(b.condition, a.condition));
}

/** Whether a criterion still has a placeholder of its template, such as `<trigger>`. */
const unfilled = (criterion: { text: string }): boolean => hasPlaceholder(criterion.text);

/** What the pair checks read of a criterion, worked out once. */
export interface PreparedCriterion {
  /** The normalised text: equal texts say the same thing. */
  text: string;
  ears: boolean;
  /** SHALL NOT. */
  negative: boolean;
  /** The trigger, condition, state and feature, each normalised: equal keys are the same condition. */
  conditionKey: string;
  condition: Set<string>;
  /** The words of the condition that a "not" stands before. */
  denied: ReadonlySet<string>;
  response: Set<string>;
  quantities: Array<{ value: number; unit: string }>;
}

/** `language` is the document's; a criterion in another one is read in its own. */
export function prepareCriterion(c: AcceptanceCriterion, document: SpecLanguage = 'en'): PreparedCriterion {
  const e = c.ears;
  const language = c.language ?? document;
  const condition = e ? words([e.trigger, e.condition, e.state].join(' '), language) : [];
  return {
    text: norm(c.text, language),
    ears: Boolean(e),
    negative: Boolean(e?.negative),
    conditionKey: e ? [norm(e.trigger, language), norm(e.condition, language), norm(e.state, language), norm(e.feature, language)].join('\u0000') : '',
    condition: new Set(condition),
    denied: deniedWords(condition),
    response: new Set(e ? words(e.response, language) : []),
    quantities: quantities(c.text, language),
  };
}

/** A similarity threshold as a fraction, so the prefix lengths below are worked out without rounding. */
interface Threshold {
  num: number;
  den: number;
}

const ceilDiv = (a: number, b: number) => Math.floor((a + b - 1) / b);

/** The words of `set` rarest first (by `count`, then alphabetically), one order for every set. */
function rarestFirst(set: ReadonlySet<string>, count: ReadonlyMap<string, number>): string[] {
  return [...set].sort((x, y) => count.get(x)! - count.get(y)! || (x < y ? -1 : x > y ? 1 : 0));
}

function wordCounts(sets: ReadonlyArray<ReadonlySet<string>>, members: readonly number[]): Map<string, number> {
  const count = new Map<string, number>();
  for (const k of members) for (const w of sets[k]!) count.set(w, (count.get(w) ?? 0) + 1);
  return count;
}

/**
 * Calls `pair(i, j)` (i < j) for the sets of `members` that may be at least `t` alike (Jaccard), and for others
 * too, never fewer. PPJoin's prefix filter (Xiao et al., 2008): with the words of every set in one order, rarest
 * first, and the sets taken from the smallest, a set's first |A| - ceil(t|A|) + 1 words meet one of the first
 * |B| - ceil(2t/(1+t)|B|) + 1 words of each smaller or equal set B at least `t` alike. Empty sets are alike (1)
 * only to each other.
 */
function similarSets(sets: ReadonlyArray<ReadonlySet<string>>, members: readonly number[], t: Threshold, pair: (i: number, j: number) => void): void {
  if (members.length < 2) return;
  const count = wordCounts(sets, members);
  const empty = members.filter((k) => sets[k]!.size === 0);
  for (let x = 0; x < empty.length; x++) for (let y = x + 1; y < empty.length; y++) pair(empty[x]!, empty[y]!);
  const bySize = members.filter((k) => sets[k]!.size > 0).sort((a, b) => sets[a]!.size - sets[b]!.size || a - b);
  const index = new Map<string, number[]>();
  for (const k of bySize) {
    const words = rarestFirst(sets[k]!, count);
    const size = words.length;
    const probe = size - ceilDiv(t.num * size, t.den) + 1;
    const indexed = size - ceilDiv(2 * t.num * size, t.num + t.den) + 1;
    const met = new Set<number>();
    for (let p = 0; p < probe; p++) {
      for (const other of index.get(words[p]!) ?? []) {
        if (met.has(other)) continue;
        met.add(other);
        pair(Math.min(other, k), Math.max(other, k));
      }
    }
    for (let p = 0; p < indexed; p++) {
      const list = index.get(words[p]!);
      if (list) list.push(k);
      else index.set(words[p]!, [k]);
    }
  }
}

/**
 * {@link similarSets} between two groups: `pair(i, j)` (i < j) for each set of `left` and set of `right` that may be
 * at least `t` alike. Two sets at least `t` alike share at least ceil(t|A|) and ceil(t|B|) words, so their first
 * |A| - ceil(t|A|) + 1 and |B| - ceil(t|B|) + 1 words in one order meet.
 */
function similarAcross(sets: ReadonlyArray<ReadonlySet<string>>, left: readonly number[], right: readonly number[], t: Threshold, pair: (i: number, j: number) => void): void {
  if (left.length === 0 || right.length === 0) return;
  const count = wordCounts(sets, [...left, ...right]);
  const prefix = (k: number) => {
    const words = rarestFirst(sets[k]!, count);
    return words.slice(0, words.length - ceilDiv(t.num * words.length, t.den) + 1);
  };
  const emptyRight = right.filter((k) => sets[k]!.size === 0);
  const index = new Map<string, number[]>();
  for (const k of right) {
    for (const w of prefix(k)) {
      const list = index.get(w);
      if (list) list.push(k);
      else index.set(w, [k]);
    }
  }
  for (const k of left) {
    if (sets[k]!.size === 0) {
      for (const other of emptyRight) pair(Math.min(other, k), Math.max(other, k));
      continue;
    }
    const met = new Set<number>();
    for (const w of prefix(k)) {
      for (const other of index.get(w) ?? []) {
        if (met.has(other)) continue;
        met.add(other);
        pair(Math.min(other, k), Math.max(other, k));
      }
    }
  }
}

/** What two criteria say about each other: the same words, SHALL against SHALL NOT, two limits for one behaviour, or almost the same. */
export type CriteriaRelation = 'same' | 'contradiction' | 'limits' | 'merge';

interface JudgedCriterion {
  criterion: Pick<AcceptanceCriterion, 'text' | 'ears' | 'quality'>;
  prepared: PreparedCriterion;
}

function judgePair(a: JudgedCriterion, b: JudgedCriterion, documentLanguage: SpecLanguage): CriteriaRelation | null {
  const pa = a.prepared;
  const pb = b.prepared;
  if (pa.text && pa.text === pb.text) return 'same';
  if (!pa.ears || !pb.ears) return null;
  const sameCondition = pa.conditionKey === pb.conditionKey;
  const looseCondition = sameCondition || (jaccardOfSets(pa.condition, pb.condition) >= LOOSE_CONDITION && holdTogether(pa, pb));
  if (!looseCondition) return null;
  const overlap = jaccardOfSets(pa.response, pb.response);
  if (pa.negative !== pb.negative && overlap >= 0.6) return 'contradiction';
  const clash = pa.quantities.some((x) => pb.quantities.some((y) => y.unit === x.unit && y.value !== x.value));
  // SCP-5: "95 of 100 within 800 ms" and "99 of 100 within 2 s" are two targets, not two limits for one behaviour
  if (clash && a.criterion.quality && b.criterion.quality && otherNumbers(a.criterion.text, documentLanguage) !== otherNumbers(b.criterion.text, documentLanguage)) return null;
  if (clash && overlap >= 0.4) return 'limits';
  return overlap >= 0.85 && sameCondition ? 'merge' : null;
}

/** So many others a criterion names for each kind of {@link CriteriaRelation}; whoever repairs these sees the next ones. */
const NAMED_MAX = 20;

/** What a criterion says: two with the same key are judged alike against every other, and say the same. */
const sayingOf = ({ criterion, prepared: p }: JudgedCriterion, language: SpecLanguage): string =>
  JSON.stringify([p.text, p.ears, p.negative, p.conditionKey, [...p.condition], [...p.denied], [...p.response], p.quantities, criterion.quality ? otherNumbers(criterion.text, language) : null, unfilled(criterion)]);

/** As `judgePair`, without two lines of the template: they say the same until somebody fills them in, which each of them is told already. */
function judgeTwo(a: JudgedCriterion, b: JudgedCriterion, language: SpecLanguage): CriteriaRelation | null {
  const relation = judgePair(a, b, language);
  return relation === 'same' && unfilled(a.criterion) && unfilled(b.criterion) ? null : relation;
}

/**
 * For each of `sayings` (criteria that all say something else, in the order of the document) those it says something about, by what it says: the first
 * {@link NAMED_MAX} of each kind, in order. `meet`: whether two of them hold in one variant at all.
 * Only the pairs that can give something are looked at, and each kind's are found from what it needs: a contradiction is one SHALL and one SHALL NOT under
 * conditions at least {@link LOOSE_CONDITION} alike (Jaccard; two without condition words are alike, one with and one without never are) with responses at
 * least 60% alike; a clash of limits names a quantity on both sides, with responses at least 40% alike; a merge has the same condition and responses at least
 * 85% alike. So a document of many criteria under one condition costs no more than what is said about them.
 */
function relatedSayings(sayings: readonly JudgedCriterion[], meet: (i: number, j: number) => boolean, language: SpecLanguage): Record<CriteriaRelation, number[][]> {
  const prepared = sayings.map((one) => one.prepared);
  const lists = (): number[][] => sayings.map(() => []);
  const related: Record<CriteriaRelation, number[][]> = { same: lists(), contradiction: lists(), limits: lists(), merge: lists() };
  const pairsOf = (relation: CriteriaRelation) => {
    const named = related[relation];
    const wants = (of: number, other: number) => named[of]!.length < NAMED_MAX || other < named[of]!.at(-1)!;
    const add = (of: number, other: number) => {
      const list = named[of]!;
      if (!wants(of, other) || list.includes(other)) return;
      const at = list.findIndex((one) => one > other);
      list.splice(at < 0 ? list.length : at, 0, other);
      if (list.length > NAMED_MAX) list.pop();
    };
    return (i: number, j: number) => {
      // a long list is full soon, and then nearly every pair ends here
      if (!wants(i, j) && !wants(j, i)) return;
      if (!meet(i, j) || judgeTwo(sayings[i]!, sayings[j]!, language) !== relation) return;
      add(i, j);
      add(j, i);
    };
  };

  const byText = new Map<string, number[]>();
  prepared.forEach((p, k) => {
    if (!p.text) return;
    const list = byText.get(p.text);
    if (list) list.push(k);
    else byText.set(p.text, [k]);
  });
  const same = pairsOf('same');
  for (const list of byText.values()) for (let x = 0; x < list.length; x++) for (let y = x; y < list.length; y++) same(list[x]!, list[y]!);

  const conditions = prepared.map((p) => p.condition);
  const responses = prepared.map((p) => p.response);
  const ears = prepared.flatMap((p, k) => (p.ears ? [k] : []));
  const withWords = ears.filter((k) => conditions[k]!.size > 0);
  const withoutWords = ears.filter((k) => conditions[k]!.size === 0);
  const negative = (k: number) => prepared[k]!.negative;
  const counted = (k: number) => prepared[k]!.quantities.length > 0;

  // Those with condition words are found by their conditions, those without by their responses
  const contradiction = pairsOf('contradiction');
  similarAcross(conditions, withWords.filter(negative), withWords.filter((k) => !negative(k)), { num: 3, den: 4 }, contradiction);
  similarAcross(responses, withoutWords.filter(negative), withoutWords.filter((k) => !negative(k)), { num: 3, den: 5 }, contradiction);
  const limits = pairsOf('limits');
  similarSets(conditions, withWords.filter(counted), { num: 3, den: 4 }, limits);
  similarSets(responses, withoutWords.filter(counted), { num: 2, den: 5 }, limits);
  const byCondition = new Map<string, number[]>();
  for (const k of ears) {
    const list = byCondition.get(prepared[k]!.conditionKey);
    if (list) list.push(k);
    else byCondition.set(prepared[k]!.conditionKey, [k]);
  }
  const merge = pairsOf('merge');
  for (const group of byCondition.values()) similarSets(responses, group, { num: 17, den: 20 }, merge);
  return related;
}

/** The pairs of an analysis: rows of `compared`, the earlier one first, with the variants in which both hold. */
interface NamedPair {
  i: number;
  j: number;
  relation: CriteriaRelation;
  where: number[];
}

/**
 * What the criteria of a document say about each other. Each one says it once for each other thing: where a sentence stands below 30 requirements, the last
 * of them names the first place and not all 29 (#2551). With variants a further place is named when it adds one in which no earlier one holds.
 * `allPairs` judges every pair of them, for the tests: the answer is the same.
 */
function namedPairs(compared: readonly ComparedCriterion[], span: boolean, language: SpecLanguage, allPairs = false): NamedPair[] {
  const judged = compared.map(({ c }): JudgedCriterion => ({ criterion: c, prepared: prepareCriterion(c, language) }));
  const byKey = new Map<string, number[]>();
  const keys = judged.map((one) => sayingOf(one, language));
  keys.forEach((key, k) => {
    const places = byKey.get(key);
    if (places) places.push(k);
    else byKey.set(key, [k]);
  });
  const out: NamedPair[] = [];
  /** `j` names the first of `places` before it, and a later one that adds a variant. */
  const name = (j: number, relation: CriteriaRelation, places: readonly number[]) => {
    const second = compared[j]!;
    const covered = new Set<number>();
    for (const i of places) {
      if (i >= j) return;
      const first = compared[i]!;
      if (first.of === second.of) continue;
      const where = first.where && second.where ? [...first.where].filter((v) => second.where!.has(v)) : [];
      if (span && where.every((v) => covered.has(v))) continue;
      out.push({ i, j, relation, where });
      for (const v of where) covered.add(v);
      if (covered.size === (second.where?.size ?? 0)) return;
    }
  };

  if (allPairs) {
    judged.forEach((second, j) => {
      const found = new Map<CriteriaRelation, Map<string, number[]>>();
      for (let i = 0; i < j; i++) {
        const relation = judgeTwo(judged[i]!, second, language);
        if (!relation) continue;
        const places = found.get(relation) ?? new Map<string, number[]>();
        found.set(relation, places.set(keys[i]!, [...(places.get(keys[i]!) ?? []), i]));
      }
      for (const [relation, places] of found) for (const list of [...places.values()].slice(0, NAMED_MAX)) name(j, relation, list);
    });
  } else {
    const places = [...byKey.values()];
    const wheres = span ? places.map((list) => new Set(list.flatMap((k) => [...(compared[k]!.where ?? [])]))) : [];
    const meet = (i: number, j: number) => !span || [...wheres[i]!].some((v) => wheres[j]!.has(v));
    const related = relatedSayings(places.map((list) => judged[list[0]!]!), meet, language);
    for (const [relation, named] of Object.entries(related) as Array<[CriteriaRelation, number[][]]>) {
      named.forEach((others, k) => {
        for (const other of others) for (const j of places[k]!) name(j, relation, places[other]!);
      });
    }
  }
  return out.sort((x, y) => x.i - y.i || x.j - y.j);
}

/**
 * What two criteria of different documents say about each other (IMP-6), judged as two of one document are; null: neither
 * the same nor a contradiction. Each is read in `language`, or in English when it is no EARS sentence of that language.
 */
export function compareCriteria(a: string, b: string, language: SpecLanguage = 'en'): CriteriaRelation | null {
  const read = (text: string): JudgedCriterion => {
    const own = parseEarsStatement(text, language);
    const english = !own && language !== 'en' ? parseEarsStatement(text) : null;
    const criterion: AcceptanceCriterion = { id: '', text, line: 0, ears: own ?? english, ...(english ? { language: 'en' } : {}) };
    return { criterion, prepared: prepareCriterion(criterion, language) };
  };
  return judgePair(read(a), read(b), language);
}

// ---------------------------------------------------------------------------
// Analysis
// ---------------------------------------------------------------------------

/** The document without what its criteria name as their sources: a file's name is no word of a requirement. */
function withoutCitedFiles(doc: ParsedRequirementsMd): ParsedRequirementsMd {
  const own = (c: AcceptanceCriterion): AcceptanceCriterion => {
    const text = withoutCitations(c.text);
    if (text === c.text) return c;
    return { ...c, text, ...(c.ears ? { ears: { ...c.ears, response: withoutCitations(c.ears.response) } } : {}) };
  };
  return { ...doc, requirements: doc.requirements.map((r) => ({ ...r, criteria: r.criteria.map(own) })) };
}

/**
 * `allPairs` compares every pair of criteria one by one, as before SPC-08 made it pick the pairs that can give a
 * finding; tests use it to check that the pick leaves no finding out. `earsIssues`: `lintEarsRequirements` of this
 * same parsed document, when the caller has it already (SPC-08's checks), so it is not worked out twice.
 * `language` (LNG-3): the project's, for a document given as text that does not show its own.
 * `variants` (SCP-10): the project's. Two criteria are compared only where both hold, each with the values it has there.
 */
export function analyzeRequirements(
  input: string | ParsedRequirementsMd,
  options: { allPairs?: boolean; earsIssues?: readonly EarsLintIssue[]; language?: SpecLanguage; variants?: ProjectVariants } = {},
): RequirementsAnalysis {
  const doc = withoutCitedFiles(typeof input === 'string' ? parseRequirementsMd(input, { language: options.language }) : input);
  // LNG-3: what the checks look for comes from the document's language; the sentences about it are English
  const documentLanguage = doc.language ?? 'en';
  const vocabulary = EARS_LANGUAGES[documentLanguage];
  const findings: Omit<RequirementsFinding, 'id'>[] = [];
  const add = (f: Omit<RequirementsFinding, 'id'>) => findings.push(f);
  const allCriteria: Array<{ req: Requirement; c: AcceptanceCriterion }> = doc.requirements.flatMap((req) => req.criteria.map((c) => ({ req, c })));

  // --- structure ---
  if (doc.requirements.length === 0) {
    add({
      category: 'structure',
      severity: 'error',
      message: 'No requirements found. Add "### Requirement 1: <title>" sections with a user story and acceptance criteria.',
    });
  }
  if (!doc.introduction.trim() || /^<.*>$/.test(doc.introduction.trim())) {
    add({ category: 'structure', severity: 'info', message: 'The introduction is empty: say what the feature is, who it is for and why.' });
  }
  const seenIds = new Map<string, Requirement>();
  for (const req of doc.requirements) {
    if (seenIds.has(req.id)) {
      add({ category: 'inconsistency', severity: 'error', requirementId: req.id, line: req.line, message: `Requirement ${req.id} is numbered twice.` });
    }
    seenIds.set(req.id, req);
    if (!req.userStory) {
      add({
        category: 'structure',
        severity: 'warning',
        requirementId: req.id,
        line: req.line,
        message: `Requirement ${req.id} has no user story.`,
        suggestion: `**${vocabulary.headings.userStory.text}** ${vocabulary.userStory}`,
      });
    } else if (UNSPACED_LETTER.test(req.userStory)) {
      // "作为会员，我想…，以便…": the form is known in the languages of `EARS_LANGUAGES` only
    } else if (vocabulary.checks.userStory && !vocabulary.checks.userStory.test(req.userStory) && !EARS_LANGUAGES.en.checks.userStory!.test(req.userStory)) {
      add({
        category: 'structure',
        severity: 'info',
        requirementId: req.id,
        line: req.line,
        message: `Requirement ${req.id}'s user story is not in the "${documentLanguage === 'en' ? 'As a …, I want …, so that …' : replaceBetween(vocabulary.userStory, [['<', '>']], () => '…')}" form.`,
      });
    }
    // SCP-5: quality targets that were all found not relevant, with the reasons, are an answer too
    if (req.criteria.length === 0 && !(isQualityTitle(req.title) && req.notes.length > 0)) {
      add({ category: 'structure', severity: 'error', requirementId: req.id, line: req.line, message: `Requirement ${req.id} has no acceptance criteria.` });
    }
    for (const c of req.criteria) {
      if (unfilled(c)) {
        add({ category: 'ambiguity', severity: 'error', requirementId: req.id, criterionId: c.id, line: c.line, message: `Criterion ${c.id} still has template placeholders.` });
      }
    }
  }

  // --- EARS form ---
  const requirementOf = new Map<string, Requirement>();
  for (const r of doc.requirements) for (const c of r.criteria) if (!requirementOf.has(c.id)) requirementOf.set(c.id, r);
  for (const issue of options.earsIssues ?? lintEarsRequirements(doc)) {
    const req = requirementOf.get(issue.criterionId);
    add({ category: 'ears', severity: issue.severity, requirementId: req?.id, criterionId: issue.criterionId, line: issue.line, message: issue.message });
  }

  // --- ambiguity ---
  // SCP-10: the name of a value (`{Most items}`) is no wording of the rule: the reader sees the value in its place
  const valueNames = new Set(allCriteria.flatMap(({ req, c }) => [...(req.values ?? []), ...(c.values ?? [])]).map((v) => variantKey(v.name)));
  const withoutNames = (text: string) => (valueNames.size === 0 ? text : text.replace(/\{([^{}\n]{1,200})\}/g, (whole, name: string) => (valueNames.has(variantKey(name)) ? '{}' : whole)));
  for (const { req, c } of allCriteria) {
    if (unfilled(c)) continue;
    const hits = new Set<string>();
    const { checks } = EARS_LANGUAGES[c.language ?? documentLanguage];
    for (const { kind, word } of vagueWords(withoutNames(c.text), c.language ?? documentLanguage)) {
      if (!hits.has(word.toLowerCase())) {
        hits.add(word.toLowerCase());
        const qualityTopic = qualityTopicOfVague(kind, word);
        add({
          category: 'ambiguity',
          severity: 'warning',
          requirementId: req.id,
          criterionId: c.id,
          line: c.line,
          message: `Criterion ${c.id} uses the vague term "${word}".`,
          suggestion: VAGUE_HINTS[kind],
          ...(qualityTopic ? { qualityTopic } : {}),
        });
      }
    }
    const response = c.ears?.response ?? c.text;
    const named = checks.pronoun?.objectFirst && c.ears && (c.ears.trigger ?? c.ears.condition ?? c.ears.state ?? c.ears.feature) !== undefined;
    const pronoun = (named ? null : checks.pronoun?.response.exec(response.trim())) ?? checks.pronoun?.subject.exec((c.ears?.system ?? '').trim());
    if (pronoun) {
      const said = (c.language ?? documentLanguage) === 'en' ? 'it/they/this' : pronoun[0];
      add({ category: 'ambiguity', severity: 'warning', requirementId: req.id, criterionId: c.id, line: c.line, message: `Criterion ${c.id} refers to "${said}" without saying what.` });
    }
    // Two behaviours in one criterion are hard to test separately. "Refuse it and show why" is one, and a third still counts.
    const behaviours = checks.refusal ? c.ears?.response.replace(checks.refusal, '') : c.ears?.response;
    if (behaviours !== undefined && checks.compound?.test(behaviours)) {
      add({
        category: 'ambiguity',
        severity: 'info',
        requirementId: req.id,
        criterionId: c.id,
        line: c.line,
        message: `Criterion ${c.id} describes more than one behaviour; split it so each can be tested on its own.`,
      });
    }
  }

  // --- inconsistencies across criteria ---
  // Only the pairs that can give a finding are looked at: a document of 1,600 criteria took 13 s pair by pair (SPC-08's checks run on every edit).
  const { compared, span } = criteriaByVariant(allCriteria, options.variants, documentLanguage);
  /** SCP-10: the variants in which two criteria say this about each other, for the whole pair. */
  const found = new Map<string, { a: number; b: number; relation: CriteriaRelation; where: Set<number> }>();
  for (const { i, j, relation, where } of namedPairs(compared, Boolean(span), documentLanguage, options.allPairs)) {
    const [first, second] = [compared[i]!, compared[j]!];
    const key = `${first.of} ${second.of} ${relation}`;
    const known = found.get(key);
    if (known) for (const v of where) known.where.add(v);
    else found.set(key, { a: first.of, b: second.of, relation, where: new Set(where) });
  }
  for (const { a: i, b: j, relation, where } of found.values()) {
    const a = allCriteria[i]!.c;
    const b = allCriteria[j]!.c;
    const reqId = allCriteria[i]!.req.id === allCriteria[j]!.req.id ? allCriteria[i]!.req.id : undefined;
    // not where it is so for every variant: then it is as in any document
    const inVariants = span && where.size > 0 && where.size < span.combinations.length ? ` (in ${span.names([...where].sort((x, y) => x - y))})` : '';
    if (relation === 'same') {
      add({ category: 'inconsistency', severity: 'warning', requirementId: reqId, criterionId: b.id, line: b.line, message: `Criteria ${a.id} and ${b.id} say the same thing${inVariants}.` });
    } else if (relation === 'contradiction') {
      const { shall, shallNot } = EARS_LANGUAGES[b.language ?? documentLanguage].keywords;
      add({
        category: 'inconsistency',
        severity: 'error',
        requirementId: reqId,
        criterionId: b.id,
        line: b.line,
        message: `Criteria ${a.id} and ${b.id} contradict each other${inVariants}: under the same condition one says ${shall[0]} and the other ${shallNot} "${b.ears!.response}".`,
      });
    } else if (relation === 'limits') {
      add({
        category: 'inconsistency',
        severity: 'error',
        requirementId: reqId,
        criterionId: b.id,
        line: b.line,
        message: `Criteria ${a.id} and ${b.id} give different limits for the same behaviour${inVariants}.`,
        suggestion: 'keep one value',
      });
    } else if (relation === 'merge') {
      add({ category: 'inconsistency', severity: 'warning', requirementId: reqId, criterionId: b.id, line: b.line, message: `Criteria ${a.id} and ${b.id} overlap almost entirely${inVariants}; merge them.` });
    }
  }

  // Different names for the system across the document.
  const subjects = new Map<string, string>();
  for (const { c } of allCriteria) {
    if (!c.ears) continue;
    // a criterion in another language names the system in that language; a quality target may be the help desk's
    if (c.language || c.quality) continue;
    const s = c.ears.system.toLowerCase().replace(SUBJECT_ARTICLE[documentLanguage], '');
    // a template's `<system>` is no name yet
    if (/^<[^<>]*>$/.test(s.trim())) continue;
    if (!subjects.has(s)) subjects.set(s, c.id);
  }
  if (subjects.size > 1 && subjects.size <= 6) {
    add({
      category: 'inconsistency',
      severity: 'info',
      message: `The criteria name the system in ${subjects.size} different ways (${[...subjects.keys()].map((s) => `"${s}"`).join(', ')}); use one name, or define each in a Glossary.`,
    });
  }

  // --- missing edge cases (per requirement) ---
  const withEdgeCase = new Set<string>();
  for (const req of doc.requirements) {
    // SCP-5: a list of quality targets describes no feature whose errors and empty lists could be missing
    if (req.criteria.length === 0 || req.criteria.every((c) => c.quality)) continue;
    // a template's "<role>" says nothing of the requirement yet; that it is still there is a finding of its own
    const written = (text: string) => withoutAddresses(text).replace(/<[^<>]+>/g, ' ');
    const subject = written([req.title, req.userStory ?? '', ...req.notes, ...req.criteria.map((c) => c.text)].join(' '));
    const criteriaText = written(req.criteria.map((c) => c.text).join(' '));
    for (const [id, ec] of Object.entries(vocabulary.checks.edgeCases ?? {}) as Array<[EdgeCaseId, EdgeCaseWords]>) {
      if (ec.when.test(subject) && !ec.covered.test(criteriaText)) {
        add({
          category: 'missing-edge-case',
          severity: 'warning',
          requirementId: req.id,
          line: req.line,
          message: `Requirement ${req.id} ${EDGE_CASE_MESSAGES[id]}.`,
          suggestion: ec.suggestion,
        });
        withEdgeCase.add(req.id);
      }
    }
    const hasHappyPath = req.criteria.some((c) => c.ears && (c.ears.pattern === 'event' || c.ears.pattern === 'complex'));
    const hasUnwanted = req.criteria.some((c) => c.ears?.condition !== undefined);
    if (hasHappyPath && !hasUnwanted && !withEdgeCase.has(req.id)) {
      add({
        category: 'missing-edge-case',
        severity: 'info',
        requirementId: req.id,
        line: req.line,
        message: `Requirement ${req.id} only describes the expected path; add at least one unwanted-behaviour criterion.`,
        suggestion: documentLanguage === 'en' ? 'IF <something goes wrong> THEN THE system SHALL <response>' : vocabulary.patterns.unwanted.template,
      });
    }
  }

  const severityRank: Record<FindingSeverity, number> = { error: 0, warning: 1, info: 2 };
  findings.sort((x, y) => severityRank[x.severity] - severityRank[y.severity] || (x.line ?? -1) - (y.line ?? -1));
  const numbered: RequirementsFinding[] = findings.map((f, i) => ({ id: `F${i + 1}`, ...f }));
  const counts: Record<FindingCategory, number> = { inconsistency: 0, ambiguity: 0, 'missing-edge-case': 0, structure: 0, ears: 0 };
  for (const f of numbered) counts[f.category]++;
  const unavailable = unavailableChecksNote(documentLanguage);
  return {
    requirementCount: doc.requirements.length,
    criterionCount: allCriteria.length,
    earsCount: allCriteria.filter(({ c }) => c.ears).length,
    findings: numbered,
    counts,
    ...(doc.language ? { language: doc.language } : {}),
    ...(unavailable ? { unavailable } : {}),
  };
}

interface ComparedCriterion {
  /** Its place among the document's criteria. */
  of: number;
  c: AcceptanceCriterion;
  /** The combinations of variants it holds for with this text; absent: all of them. */
  where?: ReadonlySet<number>;
}

/**
 * SCP-10: the criteria as they are compared: each once, or once for each text it has in the project's variants, with
 * the variants that have it. Without variants, or without a mark in the document, each once and for all.
 */
function criteriaByVariant(
  all: ReadonlyArray<{ req: Requirement; c: AcceptanceCriterion }>,
  variants: ProjectVariants | undefined,
  language: SpecLanguage,
): { compared: ComparedCriterion[]; span?: VariantSpan } {
  const marked = variants && variants.length > 0 && all.some(({ req, c }) => req.variants || req.values || c.variants || c.values);
  if (!marked) return { compared: all.map(({ c }, of) => ({ of, c })) };
  const span = new VariantSpan(variants);
  const byName = new Map<string, VariantValue | null>();
  for (const owner of new Set(all.flatMap(({ req, c }) => [req, c]))) for (const v of owner.values ?? []) byName.set(variantKey(v.name), byName.has(variantKey(v.name)) ? null : v);
  const compared = all.flatMap(({ req, c }, of): ComparedCriterion[] => {
    const where = req.variants || c.variants ? span.holding([req.variants, c.variants]) : span.all();
    if (where.length === 0) return [];
    const values = new Map<string, VariantValue>();
    for (const name of placeholdersIn(c.text).map(variantKey)) {
      const value = [...(c.values ?? []), ...(req.values ?? [])].find((v) => variantKey(v.name) === name) ?? byName.get(name);
      if (value) values.set(name, value);
    }
    if (values.size === 0) return [{ of, c, where: new Set(where) }];
    const texts = new Map<string, Set<number>>();
    for (const i of where) {
      const text = c.text.replace(/\{([^{}]+)\}/g, (whole, name: string) => {
        const value = values.get(variantKey(name));
        return value ? (span.value(value, i) ?? whole) : whole;
      });
      texts.set(text, (texts.get(text) ?? new Set()).add(i));
    }
    return [...texts].map(([text, at]) => ({ of, c: { ...c, text, ears: parseEarsStatement(text, c.language ?? language) }, where: at }));
  });
  return { compared, span };
}

/** The numbers of a target that are not amounts with a unit: how many people, how many of 100. */
function otherNumbers(text: string, language: SpecLanguage): string {
  const reader = quantityReader(language);
  return ((reader ? text.replace(reader.re, ' ') : text).match(/\d[\d.,]*/g) ?? []).join(' ');
}

/** The article before the system's name, left out when names are compared. */
const SUBJECT_ARTICLE: Record<SpecLanguage, RegExp> = { en: /^the\s+/, de: /^(?:der|die|das)\s+/, fr: /^(?:(?:le|la|les)\s+|l['’])/ };

const CATEGORY_TITLES: Record<FindingCategory, string> = {
  inconsistency: 'Inconsistencies',
  ambiguity: 'Ambiguities',
  'missing-edge-case': 'Missing edge cases',
  structure: 'Structure',
  ears: 'EARS form',
};

/** Markdown rendering of a report (chat message, clipboard, agent prompt). */
export function formatRequirementsAnalysis(analysis: RequirementsAnalysis): string {
  const lines = [
    `**${analysis.requirementCount}** requirements, **${analysis.criterionCount}** acceptance criteria (${analysis.earsCount} in EARS form), **${analysis.findings.length}** findings.`,
  ];
  if (analysis.unavailable) lines.push('', analysis.unavailable);
  if (analysis.findings.length === 0) {
    lines.push('', 'No problems found.');
    return lines.join('\n');
  }
  for (const cat of ['inconsistency', 'ambiguity', 'missing-edge-case', 'ears', 'structure'] as FindingCategory[]) {
    const fs = analysis.findings.filter((f) => f.category === cat);
    if (!fs.length) continue;
    lines.push('', `### ${CATEGORY_TITLES[cat]} (${fs.length})`);
    for (const f of fs) {
      const where = f.criterionId ? ` [${f.criterionId}]` : f.requirementId ? ` [R${f.requirementId}]` : '';
      lines.push(`- **${f.severity}**${where} ${f.message}${f.suggestion ? ` _Suggestion: ${f.suggestion}_` : ''}`);
    }
  }
  return lines.join('\n');
}

/** Prompt for the spec's agent: a full review building on the deterministic findings. */
export function buildAnalyzeRequirementsPrompt(opts: { specName: string; requirementsPath: string; analysis: RequirementsAnalysis }): string {
  return [
    `Analyze the requirements of the spec "${opts.specName}" (${opts.requirementsPath}).`,
    '',
    'Read the file, then report, grouped under these headings:',
    '1. **Inconsistencies**: criteria that contradict each other, conflicting limits, the same thing named differently, requirements that clash with the introduction.',
    '2. **Ambiguities**: vague or untestable wording, undefined terms, criteria open to more than one reading.',
    '3. **Missing edge cases**: invalid input, failures and timeouts, empty states, limits, permissions, concurrency, and anything else this feature needs.',
    '',
    'For each finding give the criterion id (e.g. 2.3), why it is a problem, and a rewritten EARS criterion that fixes it.',
    'Do not edit requirements.md yet: finish by asking whether to apply the fixes.',
    '',
    'An automatic check already found the following; confirm or dismiss each, then add what it missed:',
    '',
    formatRequirementsAnalysis(opts.analysis),
  ].join('\n');
}
