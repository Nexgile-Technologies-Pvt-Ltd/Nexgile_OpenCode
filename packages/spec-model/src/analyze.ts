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
import { lintEarsRequirements, parseRequirementsMd, type AcceptanceCriterion, type EarsLintIssue, type ParsedRequirementsMd, type Requirement } from './ears.ts';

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
}

export interface RequirementsAnalysis {
  requirementCount: number;
  criterionCount: number;
  /** Criteria in EARS form. */
  earsCount: number;
  findings: RequirementsFinding[];
  counts: Record<FindingCategory, number>;
}

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

/** Words that make a criterion untestable unless quantified. */
const VAGUE_TERMS: Array<{ re: RegExp; hint: string }> = [
  { re: /\b(fast|quick(ly)?|rapid(ly)?|slow(ly)?|responsive|real[- ]time|instant(ly)?|immediately|promptly)\b/i, hint: 'give a time limit, e.g. "within 200 ms"' },
  { re: /\b(user[- ]friendly|easy|easily|simple|simply|intuitive(ly)?|seamless(ly)?|clean|nice|modern)\b/i, hint: 'state the observable behaviour instead' },
  { re: /\b(appropriate(ly)?|adequate(ly)?|reasonable|reasonably|suitable|sufficient(ly)?|proper(ly)?|correct(ly)?|as needed|as required|if necessary|where possible|if possible)\b/i, hint: 'say exactly what is appropriate or required' },
  { re: /\b(robust|flexible|scalable|efficient(ly)?|reliable|secure(ly)?|optimal|optimi[sz]ed?|best)\b/i, hint: 'give a measurable target' },
  { re: /\b(some|several|many|few|various|numerous|most|a lot of|large|small|big|huge|minimal|maximal)\b/i, hint: 'give a number or a limit' },
  { re: /\b(often|usually|normally|typically|generally|sometimes|frequently|rarely|periodically)\b/i, hint: 'give the exact condition or interval' },
  { re: /\b(etc\.?|and so on|and\/or|TBD|TBC|to be (?:decided|defined|confirmed))\b/i, hint: 'list every case explicitly' },
  // A TODO placeholder is written in capitals: "a todo with a title" (a todo-list app) is a word, not a gap
  { re: /\b(TODO|FIXME)\b/, hint: 'list every case explicitly' },
  { re: /\b(supports?|handles?|manages?)\b/i, hint: 'describe the concrete response instead of "support/handle/manage"' },
];

/** A subject that usually needs an edge case, keyed by what the criteria should mention. */
const EDGE_CASES: Array<{ id: string; when: RegExp; covered: RegExp; message: string; suggestion: string }> = [
  {
    id: 'invalid-input',
    when: /\b(input|enter|enters|type|types|form|field|submit|upload|import|paste|email|password|name|value)s?\b/i,
    covered: /\b(invalid|malformed|wrong|incorrect|empty|blank|missing|too long|too short|exceeds?|format|valid(ate|ation)?)\b/i,
    message: 'takes user input but no criterion says what happens with invalid, empty or oversized input',
    suggestion: 'IF the <input> is empty or invalid THEN THE system SHALL <reject it with a message>',
  },
  {
    id: 'failure',
    when: /\b(save|saves|sync|send|sends|request|api|server|network|download|upload|fetch|load|loads|connect|payment|email|notification|database|store|stores)\b/i,
    covered: /\b(fail(s|ed|ure)?|error|errors|timeout|times out|unavailable|offline|retry|retries|lost|cannot|can't|unable)\b/i,
    message: 'depends on I/O (network, storage or another service) but no criterion covers a failure or timeout',
    suggestion: 'IF the <operation> fails or times out THEN THE system SHALL <keep the data and show a retry option>',
  },
  {
    id: 'empty-state',
    when: /\b(list|lists|search|results?|table|feed|history|items?|records?|dashboard|inbox|catalog(ue)?)\b/i,
    covered: /\b(empty|no (results?|items?|records?|matches)|none|zero|nothing)\b/i,
    message: 'shows a collection but no criterion covers the empty state',
    suggestion: 'WHEN there are no <items> THEN THE system SHALL show <an empty-state message>',
  },
  {
    id: 'limits',
    when: /\b(limit|limits|maximum|minimum|max|min|size|length|quota|up to|at most|at least|no more than)\b/i,
    covered: /\b(exceed(s|ed)?|over|above|below|more than|less than|greater than|fewer than|reach(es)?|at the limit|boundary|too (large|many|long))\b/i,
    message: 'names a limit or quantity but no criterion says what happens at or beyond it',
    suggestion: 'IF the <quantity> exceeds <limit> THEN THE system SHALL <response>',
  },
  {
    id: 'permissions',
    when: /\b(admin|administrator|role|roles|permission|permissions|owner|authori[sz]ed|signed[- ]in|logged[- ]in|account|private|access)\b/i,
    covered: /\b(unauthori[sz]ed|not (signed|logged) in|without (permission|access)|forbidden|denied|deny|not allowed|lacks?|anonymous|guest)\b/i,
    message: 'involves access rights but no criterion covers a user without permission',
    suggestion: 'IF a user without <permission> attempts <action> THEN THE system SHALL <deny it and explain why>',
  },
  {
    id: 'concurrency',
    when: /\b(concurrent(ly)?|simultaneous(ly)?|at the same time|multiple users|shared|collaborat\w*|real[- ]time|lock(s|ed)?)\b/i,
    covered: /\b(conflict(s|ing)?|concurrent(ly)?|simultaneous(ly)?|at the same time|merge|lock(s|ed)?|last write|overwrite)\b/i,
    message: 'is shared or concurrent but no criterion covers two changes at the same time',
    suggestion: 'IF two users change the same <item> at the same time THEN THE system SHALL <resolve or report the conflict>',
  },
];

const STOP = new Set('a an the to of and or in on for with by is are be when then if while where shall system user users it its that this as at from into'.split(' '));

/** The words of `text` but the stop words: each run of letters a to z and digits, in lower case. */
function words(text: string): string[] {
  const out: string[] = [];
  for (const w of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) if (!STOP.has(w)) out.push(w);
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

function norm(text?: string): string {
  return words(text ?? '').join(' ');
}

/** `within 2 seconds` → [{ value: 2, unit: 'second' }]. */
function quantities(text: string): Array<{ value: number; unit: string }> {
  const out: Array<{ value: number; unit: string }> = [];
  const re = /(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|secs?|seconds?|min|minutes?|h|hours?|days?|kb|mb|gb|characters?|chars?|items?|attempts?|times|retries|%|percent)\b/gi;
  for (const m of text.matchAll(re)) {
    let unit = m[2]!.toLowerCase();
    let value = Number(m[1]);
    if (/^(s|secs?|seconds?)$/.test(unit)) unit = 'second';
    else if (/^(ms|milliseconds?)$/.test(unit)) {
      unit = 'second';
      value /= 1000;
    } else if (/^(min|minutes?)$/.test(unit)) {
      unit = 'second';
      value *= 60;
    } else if (/^(h|hours?)$/.test(unit)) {
      unit = 'second';
      value *= 3600;
    } else if (/^chars?$/.test(unit)) unit = 'characters';
    else unit = unit.replace(/s$/, '');
    out.push({ value, unit });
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
  response: Set<string>;
  quantities: Array<{ value: number; unit: string }>;
}

export function prepareCriterion(c: AcceptanceCriterion): PreparedCriterion {
  const e = c.ears;
  return {
    text: norm(c.text),
    ears: Boolean(e),
    negative: Boolean(e?.negative),
    conditionKey: e ? [norm(e.trigger), norm(e.condition), norm(e.state), norm(e.feature)].join('\u0000') : '',
    condition: new Set(e ? words([e.trigger, e.condition, e.state].join(' ')) : []),
    response: new Set(e ? words(e.response) : []),
    quantities: quantities(c.text),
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

/**
 * The pairs (i < j, in the order the pair loop of `analyzeRequirements` meets them) that can give an inconsistency,
 * and maybe others. A pair gives one only when the two criteria have the same normalised text, or are both EARS
 * with conditions at least {@link LOOSE_CONDITION} alike (Jaccard; two without condition words are alike, one with
 * and one without never are) and, besides:
 * - a contradiction: one SHALL and one SHALL NOT, responses at least 60% alike;
 * - a clash of limits: both name a quantity, responses at least 40% alike;
 * - a merge: the same condition, responses at least 85% alike.
 * Each kind's pairs are found from what it needs, so a document of many criteria under one condition costs no more
 * than its findings. Every other pair gives no finding, so leaving it out changes nothing; the loop still judges
 * each pair it is given in full.
 */
export function inconsistencyPairs(prepared: readonly PreparedCriterion[], options: { exhaustive?: boolean } = {}): Array<[number, number]> {
  const n = prepared.length;
  if (options.exhaustive) {
    const all: Array<[number, number]> = [];
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) all.push([i, j]);
    return all;
  }
  const partners = new Map<number, Set<number>>();
  const pair = (i: number, j: number) => {
    const set = partners.get(i);
    if (set) set.add(j);
    else partners.set(i, new Set([j]));
  };
  const sameText = new Map<string, number[]>();
  prepared.forEach((p, k) => {
    if (!p.text) return;
    const list = sameText.get(p.text);
    if (list) list.push(k);
    else sameText.set(p.text, [k]);
  });
  for (const list of sameText.values()) for (let x = 0; x < list.length; x++) for (let y = x + 1; y < list.length; y++) pair(list[x]!, list[y]!);

  const conditions = prepared.map((p) => p.condition);
  const responses = prepared.map((p) => p.response);
  const ears = prepared.flatMap((p, k) => (p.ears ? [k] : []));
  const withWords = ears.filter((k) => conditions[k]!.size > 0);
  const withoutWords = ears.filter((k) => conditions[k]!.size === 0);
  /** Pairs found by their conditions, kept when their responses are alike enough too. */
  const ifResponses = (min: number) => (i: number, j: number) => {
    if (jaccardOfSets(responses[i]!, responses[j]!) >= min) pair(i, j);
  };
  const negative = (k: number) => prepared[k]!.negative;
  const counted = (k: number) => prepared[k]!.quantities.length > 0;

  // A contradiction: SHALL against SHALL NOT. Those with condition words by their conditions, those without by their
  // responses; then the other half of the test.
  similarAcross(conditions, withWords.filter(negative), withWords.filter((k) => !negative(k)), { num: 3, den: 4 }, ifResponses(0.6));
  similarAcross(responses, withoutWords.filter(negative), withoutWords.filter((k) => !negative(k)), { num: 3, den: 5 }, pair);
  // A clash of limits: both name a quantity
  similarSets(conditions, withWords.filter(counted), { num: 3, den: 4 }, ifResponses(0.4));
  similarSets(responses, withoutWords.filter(counted), { num: 2, den: 5 }, pair);
  // A merge: the same condition, responses at least 85% alike
  const byCondition = new Map<string, number[]>();
  for (const k of ears) {
    const list = byCondition.get(prepared[k]!.conditionKey);
    if (list) list.push(k);
    else byCondition.set(prepared[k]!.conditionKey, [k]);
  }
  for (const group of byCondition.values()) similarSets(responses, group, { num: 17, den: 20 }, pair);

  const out: Array<[number, number]> = [];
  for (const i of [...partners.keys()].sort((x, y) => x - y)) for (const j of [...partners.get(i)!].sort((x, y) => x - y)) out.push([i, j]);
  return out;
}

// ---------------------------------------------------------------------------
// Analysis
// ---------------------------------------------------------------------------

/**
 * `allPairs` compares every pair of criteria one by one, as before SPC-08 made it pick the pairs that can give a
 * finding; tests use it to check that the pick leaves no finding out. `earsIssues`: `lintEarsRequirements` of this
 * same parsed document, when the caller has it already (SPC-08's checks), so it is not worked out twice.
 */
export function analyzeRequirements(input: string | ParsedRequirementsMd, options: { allPairs?: boolean; earsIssues?: readonly EarsLintIssue[] } = {}): RequirementsAnalysis {
  const doc = typeof input === 'string' ? parseRequirementsMd(input) : input;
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
        suggestion: '**User Story:** As a <role>, I want <capability>, so that <benefit>',
      });
    } else if (!/\bas an?\b.*\bi want\b.*\bso that\b/i.test(req.userStory)) {
      add({
        category: 'structure',
        severity: 'info',
        requirementId: req.id,
        line: req.line,
        message: `Requirement ${req.id}'s user story is not in the "As a …, I want …, so that …" form.`,
      });
    }
    if (req.criteria.length === 0) {
      add({ category: 'structure', severity: 'error', requirementId: req.id, line: req.line, message: `Requirement ${req.id} has no acceptance criteria.` });
    }
    for (const c of req.criteria) {
      if (/<[^>]+>/.test(c.text)) {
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
  for (const { req, c } of allCriteria) {
    if (/<[^>]+>/.test(c.text)) continue;
    const hits = new Set<string>();
    for (const v of VAGUE_TERMS) {
      const m = v.re.exec(c.text);
      if (m && !hits.has(m[0].toLowerCase())) {
        hits.add(m[0].toLowerCase());
        add({
          category: 'ambiguity',
          severity: 'warning',
          requirementId: req.id,
          criterionId: c.id,
          line: c.line,
          message: `Criterion ${c.id} uses the vague term "${m[0]}".`,
          suggestion: v.hint,
        });
      }
    }
    const response = c.ears?.response ?? c.text;
    if (/^(it|they|this|that|these|those)\b/i.test(response.trim()) || /^(it|they|this)\b/i.test((c.ears?.system ?? '').trim())) {
      add({ category: 'ambiguity', severity: 'warning', requirementId: req.id, criterionId: c.id, line: c.line, message: `Criterion ${c.id} refers to "it/they/this" without saying what.` });
    }
    // Two behaviours in one criterion are hard to test separately.
    if (c.ears && /\b(and|also)\s+(?:then\s+)?(?:shall\s+)?(show|display|send|save|store|create|delete|update|notify|redirect|log|return|open|close|start|stop)\b/i.test(c.ears.response)) {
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
  // Each pair of criteria is still judged as below, but only the pairs that can give a finding are looked at
  // (`inconsistencyPairs`): a document of 1,600 criteria took 13 s pair by pair (SPC-08's checks run on every edit).
  const prepared = allCriteria.map(({ c }) => prepareCriterion(c));
  for (const [i, j] of inconsistencyPairs(prepared, { exhaustive: options.allPairs })) {
    const a = allCriteria[i]!.c;
    const b = allCriteria[j]!.c;
    const pa = prepared[i]!;
    const pb = prepared[j]!;
    const reqId = allCriteria[i]!.req.id === allCriteria[j]!.req.id ? allCriteria[i]!.req.id : undefined;
    if (pa.text && pa.text === pb.text) {
      add({ category: 'inconsistency', severity: 'warning', requirementId: reqId, criterionId: b.id, line: b.line, message: `Criteria ${a.id} and ${b.id} say the same thing.` });
      continue;
    }
    if (!a.ears || !b.ears) continue;
    const sameCondition = pa.conditionKey === pb.conditionKey;
    const looseCondition = sameCondition || jaccardOfSets(pa.condition, pb.condition) >= LOOSE_CONDITION;
    if (!looseCondition) continue;
    const overlap = jaccardOfSets(pa.response, pb.response);
    if (a.ears.negative !== b.ears.negative && overlap >= 0.6) {
      add({
        category: 'inconsistency',
        severity: 'error',
        requirementId: reqId,
        criterionId: b.id,
        line: b.line,
        message: `Criteria ${a.id} and ${b.id} contradict each other: under the same condition one says SHALL and the other SHALL NOT "${b.ears.response}".`,
      });
      continue;
    }
    const qa = pa.quantities;
    const qb = pb.quantities;
    const clash = qa.find((x) => qb.some((y) => y.unit === x.unit && y.value !== x.value));
    if (clash && overlap >= 0.4) {
      add({
        category: 'inconsistency',
        severity: 'error',
        requirementId: reqId,
        criterionId: b.id,
        line: b.line,
        message: `Criteria ${a.id} and ${b.id} give different limits for the same behaviour.`,
        suggestion: 'keep one value',
      });
      continue;
    }
    if (overlap >= 0.85 && sameCondition) {
      add({ category: 'inconsistency', severity: 'warning', requirementId: reqId, criterionId: b.id, line: b.line, message: `Criteria ${a.id} and ${b.id} overlap almost entirely; merge them.` });
    }
  }

  // Different names for the system across the document.
  const subjects = new Map<string, string>();
  for (const { c } of allCriteria) {
    if (!c.ears) continue;
    const s = c.ears.system.toLowerCase().replace(/^the\s+/, '');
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
    if (req.criteria.length === 0) continue;
    const subject = [req.title, req.userStory ?? '', ...req.notes, ...req.criteria.map((c) => c.text)].join(' ');
    const criteriaText = req.criteria.map((c) => c.text).join(' ');
    for (const ec of EDGE_CASES) {
      if (ec.when.test(subject) && !ec.covered.test(criteriaText)) {
        add({
          category: 'missing-edge-case',
          severity: 'warning',
          requirementId: req.id,
          line: req.line,
          message: `Requirement ${req.id} ${ec.message}.`,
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
        suggestion: 'IF <something goes wrong> THEN THE system SHALL <response>',
      });
    }
  }

  const severityRank: Record<FindingSeverity, number> = { error: 0, warning: 1, info: 2 };
  findings.sort((x, y) => severityRank[x.severity] - severityRank[y.severity] || (x.line ?? -1) - (y.line ?? -1));
  const numbered: RequirementsFinding[] = findings.map((f, i) => ({ id: `F${i + 1}`, ...f }));
  const counts: Record<FindingCategory, number> = { inconsistency: 0, ambiguity: 0, 'missing-edge-case': 0, structure: 0, ears: 0 };
  for (const f of numbered) counts[f.category]++;
  return {
    requirementCount: doc.requirements.length,
    criterionCount: allCriteria.length,
    earsCount: allCriteria.filter(({ c }) => c.ears).length,
    findings: numbered,
    counts,
  };
}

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
