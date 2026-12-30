/**
 * The rules of a feature document (IMP-3): each line of its **Requirements** and **Behaviour and rules** sections, and
 * where each stands: live, changing with an open spec, or retired. The platform keeps a row for every rule
 * (`feature_rules`) so that a rule stays the same rule while its words change; this module reads the lines, matches
 * two readings of a document, and works out a spec's progress and what a change's landing means. Later stories hang
 * evidence, checks and decisions on the same rows (RUL-1 onwards).
 *
 * Pure and browser-safe: the web app and platform-api share it.
 */
import { plainWords, translatedHeadingSource } from './ears-languages.ts';
import { hasTemplatePlaceholder } from './placeholders.ts';
import { STABLE_REQUIREMENT_ID_SOURCE } from './requirement-ids.ts';
import { specFinished, type FinishItemStatus, type FinishWorkflow } from './spec-finish.ts';
import { linksAsWords, replaceCodeSpans, replaceBetween, withoutEnd, withoutMarks } from './text-ends.ts';
import { isVariantLine, LINE_BREAK } from './variant-marks.ts';

/** The two sections of a feature document whose lines are rules. */
export const FEATURE_RULE_SECTIONS = ['requirements', 'behaviour'] as const;
export type FeatureRuleSection = (typeof FEATURE_RULE_SECTIONS)[number];

/** The heading, at any level, for the rules of code that no customer goes through (`feature-flags.ts`): none of them is a rule of today. */
export const NOT_LIVE_HEADING = 'Not live';
export const isNotLiveHeading = (name: string): boolean => name.toLowerCase() === NOT_LIVE_HEADING.toLowerCase();

/** Most rules read of one feature document; the lines after them are not rules (a document of 256 KB holds fewer). */
export const MAX_FEATURE_RULES = 2_000;
/** The longest text kept of a rule. */
export const FEATURE_RULE_MAX_CHARS = 4_000;

/** One rule as a document has it. */
export interface FeatureRule {
  /** Its stable id when the line begins with one (`REQ-BIL-014`), else null. */
  ref: string | null;
  /** The line's words as they read: without the list marker, the id and Markdown marks, on one line. */
  text: string;
  section: FeatureRuleSection;
  /** The heading below the section it is under (`Refunds`), or null directly under the section. */
  heading: string | null;
  /** 0-based first line in the Markdown, and the line after its last. */
  line: number;
  endLine: number;
}

const SECTION_OF: ReadonlyArray<[FeatureRuleSection, RegExp]> = [
  ['requirements', /^requirements$/i],
  ['behaviour', /^(?:(?:feature\s+)?behaviou?rs?\s+(?:and|&)\s+)?rules$/i],
];
// DPH-2: the template of a feature calls the second section `Rules` (`Regeln`, `Règles`)
/** `Anforderungen` and `Verhalten und Regeln`, and the French ones: whole headings, as the English ones above. */
const TRANSLATED_SECTION_OF: ReadonlyArray<[FeatureRuleSection, RegExp]> = [
  ['requirements', new RegExp(`^(?:${translatedHeadingSource('requirements')})$`, 'iu')],
  ['behaviour', new RegExp(`^(?:${translatedHeadingSource('behaviourRules')}|regeln|r[èe]gles)$`, 'iu')],
];

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const HEADING = /^\s{0,3}(#{1,6})[ \t]+(?![ \t])(|.*?(?![ \t]).)(?:[ \t]+#+)?[ \t]*$/;
const ITEM = /^(\s*)(?:[-*+]|\d{1,9}[.)])[ \t]+(?![ \t])(?:\[[ xX]\][ \t]+(?![ \t]))?(.*)$/;
const LEADING_ID = new RegExp(`^(?:\\*\\*|__)?(${STABLE_REQUIREMENT_ID_SOURCE})(?![\\w-])(?:\\*\\*|__)?[ \\t]*[:.)\\u2013\\u2014-]?(?:\\*\\*|__)?[ \\t]*`, 'i');

/** The section that a heading's words name, in English, German or French. */
const sectionNamed = (name: string): FeatureRuleSection | null =>
  (SECTION_OF.find(([, re]) => re.test(name)) ?? TRANSLATED_SECTION_OF.find(([, re]) => re.test(plainWords(name))))?.[0] ?? null;

/** The section of rules a heading line opens (`## Requirements`, `## Anforderungen`), or null for any other line. */
export function featureRuleSectionOf(line: string): FeatureRuleSection | null {
  const h = HEADING.exec(line);
  if (!h || h[1]!.length > 2) return null;
  return sectionNamed(plainRuleText(h[2]!));
}

const ESCAPED = /\\([\\`*_{}[\]()#+\-.!|~<>])/g;
const HELD = /\ue010(\d+)\ue011/g;

/** The words of a Markdown line as they read: links and images as their text, no marks, one line. Code and escaped signs keep theirs. */
export function plainRuleText(markdown: string): string {
  // code and escaped signs are not read as marks, so they are taken out first: `__init__` is a name and no bold word
  const held: string[] = [];
  const hold = (text: string): string => `\ue010${held.push(text) - 1}\ue011`;
  const words = replaceCodeSpans(replaceBetween(markdown, [['<!--', '-->']], () => ' '), hold, 'first', true).replace(ESCAPED, (_whole, sign: string) => hold(sign));
  return withoutMarks(withoutMarks(linksAsWords(linksAsWords(words, 'only'), 'no'), ['**', '__']), ['~~'])
    .replace(/(^|[^\p{L}\p{N}*])\*(?=\S)([^*]*?\S)\*(?![\p{L}\p{N}*])/gu, '$1$2')
    .replace(/(^|[^\p{L}\p{N}_])_(?=\S)([^_]*?\S)_(?![\p{L}\p{N}_])/gu, '$1$2')
    .replace(HELD, (_whole, n: string) => held[Number(n)]!)
    .replace(/\s+/g, ' ')
    .trim();
}

/** What two wordings of the same rule share when only spaces and case differ. */
export function ruleKey(text: string): string {
  return text.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** A whole line in italics: a section's guidance, or the note the agent left for a removed requirement (DOC-1.2). */
export const isItalicNote = (line: string): boolean => /^_[^_](?:.*[^_])?_\.?$/s.test(line) || /^\*[^*](?:.*[^*])?\*\.?$/s.test(line);

/**
 * `REQ-BIL-014: Refunds …` as its id and the rest, with what stands before the rest (`lead`). Of `**REQ-BIL-014: Refunds.**
 * They …` the rest is bold up to where it was, and the lead is bold on its own.
 */
export function splitRuleRef(source: string): { ref: string | null; lead: string; rest: string } {
  const m = LEADING_ID.exec(source);
  if (!m) return { ref: null, lead: '', rest: source };
  const ref = m[1]!.toUpperCase();
  const [lead, rest] = [m[0], source.slice(m[0].length)];
  const bold = /^(?:\*\*|__)/.exec(source)?.[0];
  if (bold === undefined || lead.slice(bold.length).includes(bold) || !rest.includes(bold)) return { ref, lead, rest };
  return { ref, lead: `${lead.trimEnd()}${bold} `, rest: bold + rest };
}

/**
 * The rules of a feature document, in its order: every list item (a nested one is a rule of its own) and every
 * paragraph of the two sections, and a heading that begins with a stable id. Not rules: a line of guidance or a note
 * in italics, a line with a part of our templates that nobody filled in (`<trigger>`), a paragraph that only introduces
 * the list after it (it ends with a colon), other headings, tables, code, quotes and pictures, and what stands under a
 * heading **Not live**.
 */
export function parseFeatureRules(markdown: string): FeatureRule[] {
  const lines = markdown.split(/\r?\n/);
  const out: FeatureRule[] = [];
  let section: FeatureRuleSection | null = null;
  let heading: string | null = null;
  /** The level of the heading **Not live** we are under, or null. */
  let notLive: number | null = null;
  let fence: string | null = null;
  let start = 0;
  if (/^\ufeff?---[ \t]*$/.test(lines[0] ?? '')) {
    const end = lines.findIndex((l, i) => i > 0 && /^---[ \t]*$/.test(l));
    if (end > 0) start = end + 1;
  }

  const push = (source: string, line: number, endLine: number, kind: 'item' | 'paragraph' | 'heading') => {
    if (!section || notLive !== null || out.length >= MAX_FEATURE_RULES) return;
    const whole = source.replace(/\s+/g, ' ').trim();
    // DPH-2: a line of a template that nobody filled in (`WHEN <trigger> THEN …`) says nothing yet
    if (hasTemplatePlaceholder(whole)) return;
    const { ref, rest } = splitRuleRef(whole);
    if (!ref && isItalicNote(whole)) return;
    if (kind === 'paragraph' && !ref && withoutEnd(whole, '*_').endsWith(':')) return;
    if (/^!\[[^\]]*\]\([^)]*\)$/.test(whole)) return;
    const text = plainRuleText(rest).slice(0, FEATURE_RULE_MAX_CHARS).trim();
    if (!text && !ref) return;
    out.push({ ref, text, section, heading, line, endLine });
  };

  for (let i = start; i < lines.length; ) {
    const line = lines[i]!;
    const f = FENCE.exec(line);
    if (fence) {
      if (f && f[1]![0] === fence[0] && f[1]!.length >= fence.length && line.trim() === f[1]) fence = null;
      i++;
      continue;
    }
    if (f) {
      fence = f[1]!;
      i++;
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      const level = h[1]!.length;
      const name = plainRuleText(h[2]!);
      if (notLive !== null && level <= notLive) notLive = null;
      if (level > 2 && notLive === null && isNotLiveHeading(name)) notLive = level;
      if (level <= 2) {
        section = sectionNamed(name);
        heading = null;
      } else if (section) {
        if (splitRuleRef(h[2]!.trim()).ref) push(h[2]!, i, i + 1, 'heading');
        heading = name.slice(0, 200) || null;
      }
      i++;
      continue;
    }
    if (!section || !line.trim()) {
      i++;
      continue;
    }
    if (/^\s*(?:>|\||<!--|<\/?[a-z])/i.test(line) || /^\s{0,3}(?:[-*_][ \t]*){3,}$/.test(line)) {
      i++;
      continue;
    }
    // a list item or a paragraph, with the lines that go on with it
    const item = ITEM.exec(line);
    if (!item && (isItalicNote(line.trim()) || isVariantLine(line))) {
      i++;
      continue;
    }
    const parts = [item ? item[2]! : line.trim()];
    let j = i + 1;
    while (j < lines.length) {
      const next = lines[j]!;
      if (isVariantLine(next)) {
        parts.push(parts.pop()!.replace(LINE_BREAK, '$1'));
        break;
      }
      if (!next.trim() || HEADING.test(next) || FENCE.test(next) || ITEM.test(next) || /^\s*(?:>|\|)/.test(next) || isItalicNote(next.trim())) break;
      // the editor writes a line break inside a rule as a backslash at the end of the line
      parts.push(parts.pop()!.replace(LINE_BREAK, '$1'), next.trim());
      j++;
    }
    push(parts.join(' '), i, j, item ? 'item' : 'paragraph');
    i = j;
  }
  return out;
}

// ── two wordings ───────────────────────────────────────────────────────────

const words = (text: string): string[] => ruleKey(text).match(/[\p{L}\p{N}]+/gu) ?? [];

function dice(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const left = new Map<string, number>();
  for (const w of a) left.set(w, (left.get(w) ?? 0) + 1);
  let shared = 0;
  for (const w of b) {
    const n = left.get(w) ?? 0;
    if (n === 0) continue;
    left.set(w, n - 1);
    shared++;
  }
  return (2 * shared) / (a.length + b.length);
}

function pairsOf(text: string): string[] {
  const chars = [...words(text).join(' ')];
  const out: string[] = [];
  for (let i = 0; i + 1 < chars.length; i++) out.push(chars[i]! + chars[i + 1]!);
  return out;
}

/** How alike two wordings are, 0 to 1: the words they share, or the pairs of letters (scripts written without spaces). */
export function ruleSimilarity(a: string, b: string): number {
  if (ruleKey(a) === ruleKey(b)) return 1;
  return Math.max(dice(words(a), words(b)), 0.9 * dice(pairsOf(a), pairsOf(b)));
}

const numbersOf = (text: string): string => (text.match(/\p{N}+(?:[.,]\p{N}+)*/gu) ?? []).join(' ');

/** Whether an edit only touched up the words: the same numbers, and nearly the same words (a typing error, a comma). */
export function isTouchUp(before: string, after: string): boolean {
  return numbersOf(before) === numbersOf(after) && ruleSimilarity(before, after) >= 0.85;
}

/** Two readings that share this much are the same rule in other words. */
const SAME_RULE = 0.5;
/** The one rule left between the same two neighbours is the same rule, when it shares at least this much. */
const SAME_PLACE = 0.2;
/** Most unmatched rules of each side compared word by word. */
const COMPARE_MAX = 300;

export interface RuleMatchInput {
  ref: string | null;
  text: string;
  section: FeatureRuleSection;
}

/**
 * Which rule of `before` each rule of `after` is: its index, or -1 for a new one. By stable id, then by the same words
 * (in order, so two equal lines keep their places), then by likeness: the most alike pairs first, never two rules with
 * different ids, and none of `gone` (rules a finished spec removes or replaces: what now stands there is another rule).
 */
export function matchFeatureRules(before: readonly RuleMatchInput[], after: readonly RuleMatchInput[], gone: ReadonlySet<number> = new Set()): number[] {
  const out = after.map(() => -1);
  const taken = new Set<number>();
  const take = (a: number, b: number) => {
    out[a] = b;
    taken.add(b);
  };
  const byRef = new Map<string, number>();
  before.forEach((r, i) => {
    if (r.ref && !byRef.has(r.ref)) byRef.set(r.ref, i);
  });
  after.forEach((r, a) => {
    const b = r.ref ? byRef.get(r.ref) : undefined;
    if (b !== undefined && !taken.has(b)) take(a, b);
  });
  const mayPair = (a: number, b: number) => !(after[a]!.ref && before[b]!.ref && after[a]!.ref !== before[b]!.ref);
  // the same words: in the same section first, then anywhere (a rule moved to the other section)
  for (const sameSection of [true, false]) {
    const byKey = new Map<string, number[]>();
    before.forEach((r, i) => {
      if (taken.has(i)) return;
      const key = `${sameSection ? r.section : ''}\u0000${ruleKey(r.text)}`;
      const list = byKey.get(key);
      if (list) list.push(i);
      else byKey.set(key, [i]);
    });
    after.forEach((r, a) => {
      if (out[a] !== -1) return;
      const list = byKey.get(`${sameSection ? r.section : ''}\u0000${ruleKey(r.text)}`);
      const at = list?.findIndex((b) => !taken.has(b) && mayPair(a, b)) ?? -1;
      if (at >= 0) take(a, list![at]!);
    });
  }
  // the rest by likeness
  const newOnes = after.map((_, a) => a).filter((a) => out[a] === -1).slice(0, COMPARE_MAX);
  const oldOnes = before.map((_, b) => b).filter((b) => !taken.has(b) && !gone.has(b)).slice(0, COMPARE_MAX);
  const pairs: Array<{ a: number; b: number; s: number }> = [];
  for (const a of newOnes) {
    for (const b of oldOnes) {
      if (!mayPair(a, b)) continue;
      const s = ruleSimilarity(before[b]!.text, after[a]!.text);
      if (s >= SAME_RULE) pairs.push({ a, b, s });
    }
  }
  pairs.sort((x, y) => y.s - x.s || Math.abs(x.a - x.b) - Math.abs(y.a - y.b) || x.a - y.a || x.b - y.b);
  for (const { a, b } of pairs) if (out[a] === -1 && !taken.has(b)) take(a, b);
  // alone between the same neighbours: rewritten in place
  for (const a of newOnes) {
    if (out[a] !== -1) continue;
    const prev = a === 0 ? -1 : out[a - 1]!;
    const next = a === after.length - 1 ? before.length : out[a + 1]!;
    if ((a > 0 && prev === -1) || next === -1 || next - prev !== 2) continue;
    const b = prev + 1;
    if (taken.has(b) || gone.has(b) || !mayPair(a, b) || before[b]!.section !== after[a]!.section) continue;
    if (ruleSimilarity(before[b]!.text, after[a]!.text) >= SAME_PLACE) take(a, b);
  }
  return out;
}

// ── where a change stands ──────────────────────────────────────────────────

/** What a spec's criterion does to a rule of a feature: new words, another rule in its place, or nothing any more. */
export const RULE_CHANGE_ACTIONS = ['change', 'replace', 'remove'] as const;
export type RuleChangeAction = (typeof RULE_CHANGE_ACTIONS)[number];

/** Where a spec's rules stand: `planned` (open), `in_work` (its work items started), `finished`, `canceled`. */
export const SPEC_RULE_STATES = ['planned', 'in_work', 'finished', 'canceled'] as const;
export type SpecRuleState = (typeof SPEC_RULE_STATES)[number];

const STARTED: ReadonlySet<FinishItemStatus> = new Set(['in_progress', 'in_review', 'done']);

/**
 * Where the rules of a spec stand, from its workflow and work items, never typed: finished as {@link specFinished};
 * canceled when it was deleted, or when it has work items and all of them are Canceled; in work once one of them was
 * started, or when it was finished before and opened again; else planned. `items` may hold each status once.
 */
export function specRuleState(spec: { workflow: FinishWorkflow; items: readonly { status: FinishItemStatus }[]; deleted: boolean; finishCount?: number }): SpecRuleState {
  if (spec.deleted) return 'canceled';
  if (specFinished(spec.workflow, spec.items)) return 'finished';
  if (spec.items.length > 0 && spec.items.every((i) => i.status === 'canceled')) return 'canceled';
  if ((spec.finishCount ?? 0) > 0 || spec.items.some((i) => STARTED.has(i.status))) return 'in_work';
  return 'planned';
}

/**
 * Whether new words of a rule are the words a finished spec asked for, not a typing error put right while the spec's
 * suggestion still waits: another number, other words, or closer to the criterion than before.
 */
export function wordingLanded(input: { before: string; after: string; wording: string | null }): boolean {
  if (ruleKey(input.before) === ruleKey(input.after)) return false;
  if (!isTouchUp(input.before, input.after)) return true;
  return input.wording !== null && ruleSimilarity(input.after, input.wording) > ruleSimilarity(input.before, input.wording);
}

/** Whether a rule already says what a criterion asks (someone wrote it before the spec was finished). */
export function saysWording(text: string, wording: string | null): boolean {
  return wording !== null && isTouchUp(wording, text);
}

// ── the agent ──────────────────────────────────────────────────────────────

/** One line of a feature a finished spec changes, as the feature update's prompt names it. */
export interface FeatureUpdateRule {
  ref: string | null;
  text: string;
  action: RuleChangeAction;
  criterionId: string;
  reason: string | null;
}

/**
 * A feature update's answer without the changes of rules nobody linked (IMP-3 step 5): when a person said which rules a
 * spec changes, every other rule of the feature comes back word for word. A rule the agent reworded gets its own lines
 * again and one it dropped is put back after the rule before it; rules it added, and everything outside the two
 * sections, stay as it answered. `linked` holds the texts of the rules the spec may change.
 */
export function keepUnlinkedRules(base: string, reply: string, linked: readonly { ref: string | null; text: string }[]): { markdown: string; kept: number } {
  const before = parseFeatureRules(base);
  const may = before.map((r) => linked.some((l) => (l.ref && r.ref ? l.ref === r.ref : ruleKey(l.text) === ruleKey(r.text))));
  const baseLines = base.replace(/\r\n?/g, '\n').split('\n');
  const lines = reply.replace(/\r\n?/g, '\n').split('\n');
  const after = parseFeatureRules(lines.join('\n'));
  const matched = matchFeatureRules(before, after);
  const at = new Map<number, number>();
  matched.forEach((b, a) => {
    if (b >= 0) at.set(b, a);
  });
  /** What to do at a line of the answer: `remove` lines from there, then `insert` these. */
  const edits: Array<{ line: number; remove: number; insert: string[]; order: number }> = [];
  let kept = 0;
  before.forEach((rule, b) => {
    if (may[b]) return;
    const own = baseLines.slice(rule.line, rule.endLine);
    const a = at.get(b);
    if (a !== undefined) {
      const now = after[a]!;
      if (now.text === rule.text && now.ref === rule.ref) return;
      edits.push({ line: now.line, remove: now.endLine - now.line, insert: own, order: b });
      kept++;
      return;
    }
    // dropped: back after the nearest rule before it that is still there, else before the nearest one after it
    let place: number | null = null;
    for (let p = b - 1; p >= 0 && place === null; p--) if (before[p]!.section === rule.section && at.has(p)) place = after[at.get(p)!]!.endLine;
    for (let n = b + 1; n < before.length && place === null; n++) if (before[n]!.section === rule.section && at.has(n)) place = after[at.get(n)!]!.line;
    if (place === null) {
      const heading = lines.findIndex((l) => {
        const h = HEADING.exec(l);
        return h !== null && h[1]!.length <= 2 && SECTION_OF.some(([id, re]) => id === rule.section && re.test(plainRuleText(h[2]!)));
      });
      if (heading < 0) return;
      place = heading + 1;
      own.unshift('');
    }
    // a paragraph stands alone; a list item joins the list
    const insert = ITEM.test(own.find((l) => l.trim()) ?? '') ? own : ['', ...own.filter((l, i) => i > 0 || l.trim()), ''];
    edits.push({ line: place, remove: 0, insert, order: b });
    kept++;
  });
  edits.sort((x, y) => y.line - x.line || y.order - x.order);
  for (const e of edits) lines.splice(e.line, e.remove, ...e.insert);
  return { markdown: lines.join('\n'), kept };
}

/**
 * What a prompt calls each rule it lists, and what the agent answers with: the rule's own id where no other listed rule
 * has it, else `#` and its place. An id ends with a number of its own (REQ-LIF-009), so a list that numbered its rules
 * as well got back 9 for the rule in place 23: the change went to another rule.
 */
export function ruleNames(rules: ReadonlyArray<{ ref?: string | null }>): string[] {
  const times = new Map<string, number>();
  for (const { ref } of rules) if (ref) times.set(ref.toUpperCase(), (times.get(ref.toUpperCase()) ?? 0) + 1);
  return rules.map(({ ref }, i) => (ref && times.get(ref.toUpperCase()) === 1 ? ref : `#${i + 1}`));
}

/** A rule as a prompt lists it: its name, and its id where the name does not say it. */
export const namedRuleLine = (name: string, ref: string | null | undefined, text: string): string => `${name}: ${ref && ref !== name ? `${ref}: ` : ''}${text}`;

/** What every such prompt says of the names. */
export const RULE_NAMES_PROMPT = 'Each rule starts with its name: its id, or # and a number. Name a rule by exactly that, never by its place in the list.';

/**
 * The place of the rule an answer names, or null when it names none of them. A number alone is the end of an id or a
 * place without one, and counts only when it can be one rule.
 */
export function ruleNamed(names: readonly string[], said: unknown): number | null {
  const at = (is: (name: string) => boolean): number | null => {
    const found = names.flatMap((name, i) => (is(name) ? [i] : []));
    return found.length === 1 ? found[0]! : null;
  };
  const words = typeof said === 'number' ? String(said) : typeof said === 'string' ? said.trim().replace(/[:.]$/, '') : '';
  if (!words) return null;
  const exact = at((name) => name.toUpperCase() === words.toUpperCase());
  if (exact !== null || !/^\d{1,6}$/.test(words)) return exact;
  return at((name) => Number(/(?<!\d)\d+$/.exec(name)?.[0] ?? Number.NaN) === Number(words));
}

/** Most rules a drafting prompt lists for the agent to name (the others have no name, so none can be proposed). */
export const RULE_CHANGES_PROMPT_RULES = 200;
/** Most changes one draft may propose. */
export const RULE_CHANGES_MAX = 50;
/** The tag of the fenced block they are in. */
export const RULE_CHANGES_LANGUAGE = 'rule-changes';

/** What a drafting answer says a criterion does to the rule at that place in the prompt's list. */
export interface DraftedRuleChange {
  criterion: string;
  /** Its place in the prompt's list, the first is 1. */
  rule: number;
  action: RuleChangeAction;
  reason: string | null;
}

/**
 * The changes of rules in an answer: the last fenced block tagged `rule-changes`, one JSON object a line. Lines that are
 * not such an object, a rule the prompt did not list, a removal without a reason and the same pair again are left out.
 * `names`: what the prompt called its rules (`ruleNames`).
 */
export function parseRuleChanges(body: string | null, names: readonly string[]): DraftedRuleChange[] {
  if (body === null) return [];
  const out: DraftedRuleChange[] = [];
  const seen = new Set<string>();
  for (const line of body.split('\n')) {
    if (out.length >= RULE_CHANGES_MAX) break;
    const l = line.trim().replace(/,$/, '');
    if (!l.startsWith('{')) continue;
    let item: Record<string, unknown>;
    try {
      item = JSON.parse(l) as Record<string, unknown>;
    } catch {
      continue;
    }
    const { criterion, action, reason } = item;
    const rule = (ruleNamed(names, item.rule) ?? -1) + 1;
    if (typeof criterion !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,31}$/.test(criterion)) continue;
    if (rule === 0) continue;
    if (typeof action !== 'string' || !(RULE_CHANGE_ACTIONS as readonly string[]).includes(action)) continue;
    const why = typeof reason === 'string' ? reason.replace(/\s+/g, ' ').trim().slice(0, 1_000) : '';
    if (action === 'remove' && !why) continue;
    const key = `${criterion}\u0000${rule}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ criterion, rule, action: action as RuleChangeAction, reason: why || null });
  }
  return out;
}
