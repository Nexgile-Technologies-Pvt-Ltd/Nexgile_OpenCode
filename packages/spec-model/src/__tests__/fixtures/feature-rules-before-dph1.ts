/**
 * How a feature document was read before a requirement could stand there in full depth (DPH-1): `parseFeatureRules` and
 * `matchFeatureRules` as they were on 30 December 2026 (ec4a3b7b), not a line changed. `requirement-form.test.ts` reads
 * pages of that time with them and with the code of today: both must say the same.
 */
import { plainWords, translatedHeadingSource } from '../../ears-languages.ts';
import { STABLE_REQUIREMENT_ID_SOURCE } from '../../requirement-ids.ts';
import { linksAsWords, replaceCodeSpans, replaceBetween, withoutEnd, withoutMarks } from '../../text-ends.ts';
import { isVariantLine, LINE_BREAK } from '../../variant-marks.ts';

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
  ['behaviour', /^(?:feature\s+)?behaviou?rs?\s+(?:and|&)\s+rules$/i],
];
/** `Anforderungen` and `Verhalten und Regeln`, and the French ones: whole headings, as the English ones above. */
const TRANSLATED_SECTION_OF: ReadonlyArray<[FeatureRuleSection, RegExp]> = [
  ['requirements', new RegExp(`^(?:${translatedHeadingSource('requirements')})$`, 'iu')],
  ['behaviour', new RegExp(`^(?:${translatedHeadingSource('behaviourRules')})$`, 'iu')],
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
const isItalicNote = (line: string): boolean => /^_[^_](?:.*[^_])?_\.?$/s.test(line) || /^\*[^*](?:.*[^*])?\*\.?$/s.test(line);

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
 * in italics, a paragraph that only introduces the list after it (it ends with a colon), other headings, tables, code,
 * quotes and pictures, and what stands under a heading **Not live**.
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
