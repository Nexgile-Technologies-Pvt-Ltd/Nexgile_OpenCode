/**
 * SOU-3: which values, names and rules of a page are other ones than before. Two texts of one document give each of them once, with the
 * sentences in which it changed: "5,000 euros" is "10,000 euros" now, "Finance Lead" is "Head of Finance", REQ-APR-004 is gone. What was only
 * worded otherwise, moved or numbered anew is none of them, and neither is a value that somebody took out without another in its place.
 *
 * Whoever wants to know where else the old one stands gives the `facts` to `value-places.ts` and `name-places.ts`. Pure and browser-safe.
 */
import { splitRuleRef } from './feature-rules.ts';
import { swappedNames } from './name-places.ts';
import { hasPlaceholder } from './placeholders.ts';
import { sourceAnchorsOf } from './source-anchors.ts';
import { changedPieces, likeness, numberOf, refsOf, sentenceAt, stemsIn, swappedValues, textPieces, valueLanguageOf, type TextPiece } from './value-places.ts';
import { termKey } from './terms.ts';
import { valueKey, valuesIn, type ValueLanguage, type WrittenValue } from './written-values.ts';

/** What changed, as it was read: enough to look for it. */
export type ChangeFacts =
  | { kind: 'value'; was: WrittenValue; now: WrittenValue }
  | { kind: 'name'; was: string; now: string; language: ValueLanguage }
  /**
   * `ref`: its number; null when it has none, or one that only counts inside of its page ("2.1"). `now`: what it says since somebody decided it
   * (`decided-rules.ts`); without it the rule is gone. `near`: whether an agent still has to look for sentences that say it in other words.
   * `seen`: keys of the sentences that it has looked at, while there are more than one question holds.
   */
  | { kind: 'rule'; ref: string | null; text: string; now?: string; near?: 'waits' | 'read'; seen?: string[] };

export interface WhatChanged {
  facts: ChangeFacts;
  /** As they are written; of a rule its words. */
  was: string;
  now: string | null;
  /** What was and what is, however they are written: the same change has the same key. */
  key: string;
  /** The number of the criterion in which it changed first, and its sentence before and after. */
  ref: string | null;
  before: string;
  after: string | null;
}

/** More of them in one go were not decided one by one: the page was written anew. */
const CHANGES_MAX = 8;
const RULES_MAX = 5;
const WORDS_CHARS = 400;
const RULE_WORDS = 4;

/** The words of a rule, as short as they are kept. */
export const cutRule = (text: string): string => {
  const signs = [...text];
  return text.length <= WORDS_CHARS ? text : `${signs.slice(0, WORDS_CHARS / 2 - 1).join('')}…`;
};
const cut = cutRule;
/** The words of a rule without the signs between them, short enough for a key that has two of them. */
const ruleKeyOf = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, WORDS_CHARS);
export const changeKeyOf = (facts: ChangeFacts, page = ''): string =>
  facts.kind === 'rule' && facts.now !== undefined ? JSON.stringify(['rule now', ruleKeyOf(facts.text), ruleKeyOf(facts.now)]) : JSON.stringify(facts.kind === 'value' ? ['value', valueKey(facts.was), facts.was.unit === '' ? facts.was.counted.join(' ') : '', valueKey(facts.now)] : facts.kind === 'name' ? ['name', termKey(facts.was), termKey(facts.now)] : ['rule', facts.ref ?? page, facts.ref ? '' : cut(facts.text)]);

/** The other way round: what somebody does who changes it back. A rule that is there again has none. */
export function turnedFacts(facts: ChangeFacts): ChangeFacts | null {
  if (facts.kind !== 'rule') return { ...facts, was: facts.now, now: facts.was } as ChangeFacts;
  return facts.now === undefined || facts.now === facts.text ? null : { ...facts, text: facts.now, now: facts.text };
}

/** The sentence of a piece around what changed in it; the whole piece where it cannot be told. */
function sentenceWith(piece: TextPiece, words: string): string {
  if (piece.kind !== 'text') return cut(piece.text);
  const at = piece.text.indexOf(words);
  if (at === -1) return cut(piece.text);
  const s = sentenceAt(piece.text, at, at + words.length);
  return cut(piece.text.slice(s.from, s.to));
}

/** The sentence without the number of its rule, which is said beside it. */
const said = (piece: TextPiece, written: string): string => splitRuleRef(sentenceWith(piece, written)).rest;

/** The blanks of a template ("WHEN <trigger> THEN …") are no rule of anybody: writing over them takes nothing back, and nobody relies on them. */
const writtenPieces = (markdown: string): TextPiece[] => textPieces(markdown).filter((piece) => !hasPlaceholder(piece.text));

export function whatChanged(before: string, after: string, { kind, known = [], language }: { kind: string; known?: readonly string[]; language?: ValueLanguage | null }): WhatChanged[] {
  if (before === after) return [];
  const [old, next] = [writtenPieces(before), writtenPieces(after)];
  const changed = changedPieces(old, next);
  if (changed.length === 0) return [];
  const [refWas, refNow] = [refsOf(before, kind), refsOf(after, kind)];
  const written = language ?? valueLanguageOf(after.slice(0, 20_000)) ?? 'en';
  const out = new Map<string, WhatChanged>();
  const add = (facts: ChangeFacts, one: Omit<WhatChanged, 'facts' | 'key'>) => {
    const key = changeKeyOf(facts);
    if (!out.has(key)) out.set(key, { facts, key, ...one });
  };
  for (const { before: was, after: now } of changed) {
    if (!was || !now) continue;
    const ref = refNow(now.line) ?? refWas(was.line);
    for (const swap of swappedValues(was.text, now.text)) {
      // the day on which something was written, a number of nothing: a page has another one every day
      if (!swap.now || swap.was.written.trim() === '' || valueKey(swap.was) === valueKey(swap.now)) continue;
      add({ kind: 'value', was: swap.was, now: swap.now }, { was: swap.was.written.trim(), now: swap.now.written.trim(), ref, before: said(was, swap.was.written), after: said(now, swap.now.written) });
    }
    if (was.kind === 'code' || was.kind === 'drawing') continue;
    for (const name of swappedNames(was.text, now.text, { known, language: written })) add({ kind: 'name', ...name, language: written }, { was: name.was, now: name.now, ref, before: said(was, name.was), after: said(now, name.now) });
  }
  // a name that took over a number with it ("Limit 5" to "Limit 6") is the value alone
  const found = [...out.values()].slice(0, CHANGES_MAX);
  return [...found, ...goneRules(before, after, kind, next, changed.flatMap((c) => (c.before && !c.after ? [c.before] : [])))];
}

const withoutValues = (text: string): string => valuesIn(text).reduceRight((left, v) => `${left.slice(0, v.from)}0${left.slice(v.to)}`, text);

/**
 * Whether a page changed in more than what `whatChanged` tells: a rule that is new, or one that says something else beside its values and names.
 * Who has only put the new values into another page has not brought that page in step with these.
 */
export function changedInMore(before: string, after: string, { kind, known = [], language }: { kind: string; known?: readonly string[]; language?: ValueLanguage | null }): boolean {
  if (before === after) return false;
  const [old, next] = [writtenPieces(before), writtenPieces(after)];
  const changed = changedPieces(old, next);
  // so many pieces changed that they are not told apart
  if (changed.length === 0) return old.length !== next.length || old.map((p) => p.text).toSorted().join('\n') !== next.map((p) => p.text).toSorted().join('\n');
  const written = language ?? valueLanguageOf(after.slice(0, 20_000)) ?? 'en';
  const gone = changed.flatMap((c) => (c.before && !c.after ? [c.before] : []));
  if (goneRules(before, after, kind, next, gone).length !== gone.length) return true;
  return changed.some((c) => {
    if (!c.before) return true;
    if (!c.after) return false;
    const [was, now] = [withoutValues(c.before.text), withoutValues(c.after.text)];
    return was !== now && swappedNames(was, now, { known, language: written }).length === 0;
  });
}

export interface ChangedWords {
  /** Null: it is new. */
  was: string | null;
  /** Null: it is gone. */
  now: string | null;
}

/** Every line of a page that is another one than before, whole, in the order of the page; empty when so much changed that nothing is told apart. */
export function changedWords(old: string, next: string): ChangedWords[] {
  const changed = changedPieces(writtenPieces(old), writtenPieces(next));
  const at = (c: (typeof changed)[number]) => (c.after ?? c.before!).line;
  const isAnother = (was: string, now: string) => {
    const [a, b] = [numberOf(was), numberOf(now)];
    return a !== null && b !== null && a !== b;
  };
  return changed.toSorted((a, b) => at(a) - at(b)).flatMap(({ before, after }) => {
    const [was, now] = [before?.text ?? null, after?.text ?? null];
    // two rules are alike in their WHEN and SHALL: by their numbers one is gone and the other is new
    return was !== null && now !== null && isAnother(was, now) ? [{ was, now: null }, { was: null, now }] : [{ was, now }];
  });
}

/** The numbered rules that stand nowhere in the page any more. */
function goneRules(before: string, after: string, kind: string, next: readonly TextPiece[], gone: readonly TextPiece[]): WhatChanged[] {
  const rules = gone.filter((p) => p.kind === 'text');
  if (rules.length === 0) return [];
  const anchorAt = new Map(sourceAnchorsOf(before, kind).flatMap((a) => (a.kind === 'heading' ? [] : [[a.line, a.id.replace(/~\d+$/, '')] as const])));
  const still = new Set(sourceAnchorsOf(after, kind).map((a) => a.id.replace(/~\d+$/, '').toLowerCase()));
  const there = next.map((p) => stemsIn(p.text));
  const out = rules.flatMap((p): WhatChanged[] => {
    const id = anchorAt.get(p.line) ?? splitRuleRef(p.text).ref;
    if (id === null) return [];
    const text = p.text.replace(new RegExp(`^\\W*${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\W*`, 'i'), '').trim();
    const words = stemsIn(text);
    if (words.length < RULE_WORDS || there.some((other) => likeness(words, other) >= 0.8)) return [];
    // the numbers below a requirement are counted anew, and so they name nothing outside of the page
    const ref = /\p{L}/u.test(id) && !still.has(id.toLowerCase()) ? id : null;
    const facts: ChangeFacts = { kind: 'rule', ref, text: cut(text) };
    return [{ facts, key: changeKeyOf(facts, id), was: cut(text), now: null, ref: id, before: cut(text), after: null }];
  });
  return out.length > RULES_MAX ? [] : out;
}
