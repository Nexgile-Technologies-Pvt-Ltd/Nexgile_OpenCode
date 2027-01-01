/**
 * SOU-4: a rule that a meeting decided anew, and the sentences that may still tell the old one (docs/specs/value-changes.md#a-rule-that-a-meeting-decided-anew).
 *
 * "Each night all approved invoices go to the ledger in one file" became "after its last approval an invoice goes to the ledger at once". No
 * value and no name was exchanged, and the goal "a nightly ledger file", the journey with "the next morning" and the introduction of another
 * page say the old rule in words of their own. A program cannot tell which ones do. It finds the sentences that speak of the same things, the
 * ones that share its rarest words first (`nearRule`), and an agent reads those (`rule-meaning.ts`).
 *
 * `decidedRules` says which decisions are about more than their own sentence: not a value or a name alone, for these are found by the program
 * (`what-changed.ts`), and not one that only adds to what the sentence said. Pure and browser-safe.
 */
import { splitRuleRef } from './feature-rules.ts';
import { isOutsideHeading } from './feature-template.ts';
import { swappedNames } from './name-places.ts';
import { likeness, marker, placeIn, refsOf, sentenceAt, stemsIn, swappedValues, textPieces, type Place, type TextPiece } from './value-places.ts';
import { changeKeyOf, cutRule, type ChangeFacts, type WhatChanged } from './what-changed.ts';
import { stemOf, type ValueLanguage } from './written-values.ts';

// ── the words of a rule ─────────────────────────────────────────────────────

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
/** Words that stand in every rule and say nothing of what it is about. */
const COMMON = new Set(
  `the and for shall when then that than this these those with from must will would should can could may might has have had are was were been its their them they his her who whom which what there here into onto while where also such all each every any one some both not part
  der die das den dem des ein eine einen einem einer eines und oder wenn dann soll sollen muss müssen darf dürfen kann können wird werden ist sind mit von vom für auf aus bei als auch sich dass wer wem wen welche welcher welches alle allen jede jeder jedes jeden
  les des une aux que qui quand lorsque alors doit doivent peut peuvent est sont avec pour dans sur par ses leur leurs cette ces tout tous toute toutes chaque`
    .split(/\s+/)
    .map(stemOf),
);
/** A note is a thing, and its stem is the one of "not". */
const NOTE = /^note[ns]?$/;
/** Without them a sentence says the opposite. */
const NEGATION = /(?<!\p{L})(?:not|no|never|none|without|cannot|n['’]t|nicht|nie|niemals|kein\p{L}*|ohne|pas|jamais|aucune?|sans)(?!\p{L})/giu;

/** The frame of a criterion: every one has it. */
const FRAME = /(?<!\p{L})(?:the system (?:shall|must|should|will)|das system (?:soll|muss|wird)|(?:soll|muss|wird) das system|le syst[eè]me doit)(?!\p{L})/giu;

/** What a text speaks of, each word once: its stems, and of a language without spaces every two signs. */
export function wordsOfRule(text: string): string[] {
  const out = new Set<string>();
  for (const [run] of text.normalize('NFKC').replace(FRAME, ' ').toLowerCase().matchAll(/\p{L}[\p{L}\p{M}]*/gu)) {
    if (CJK.test(run)) {
      const signs = [...run];
      for (let i = 0; i + 1 < signs.length; i++) out.add(signs[i]! + signs[i + 1]!);
      continue;
    }
    const stem = stemOf(run);
    if (run.length > 2 && (!COMMON.has(stem) || NOTE.test(run))) out.add(stem);
  }
  return [...out];
}

/** "Night" and "nightly", "approval" and "approved": one is the other with an ending. */
const isKin = (a: string, b: string): boolean => {
  if (a === b) return true;
  const least = Math.min(a.length, b.length);
  if (least < 4) return false;
  let same = 0;
  while (same < least && a[same] === b[same]) same++;
  return same === least || (same >= 5 && Math.max(a.length, b.length) - same <= 3);
};
const has = (words: readonly string[], word: string): boolean => words.some((w) => isKin(w, word));

// ── what was decided ────────────────────────────────────────────────────────

/** A decision that stands in a page now. `add`: something new, which had no words before. */
export interface DecidedText {
  what: 'add' | 'change' | 'remove';
  was: string | null;
  /** Empty for what was taken out. */
  now: string;
}

const RULE_WORDS = 3;
const SAME = 0.8;

/** Whether the new words say something else than a value, a name or one thing more. */
function saysElse(was: string, now: string, known: readonly string[], language: ValueLanguage): boolean {
  const [had, says] = [stemsIn(was), stemsIn(now)];
  // "…; holidays count, not those of finance": the whole sentence of before, and one thing more
  if (had.length > 0 && had.every((w, i) => says[i] === w)) return false;
  if ((was.match(NEGATION)?.length ?? 0) !== (now.match(NEGATION)?.length ?? 0)) return true;
  if (likeness(had, says) >= SAME && (swappedValues(was, now).length > 0 || swappedNames(was, now, { known, language }).length > 0)) return false;
  const words = wordsOfRule(now);
  return wordsOfRule(was).some((w) => !has(words, w));
}

/**
 * The decisions that other sentences may contradict, of those that stand in the page now: a rule that says something else, one that is gone,
 * and what is not part of the product any more, or not yet.
 */
export function decidedRules(markdown: string, kind: string, decided: readonly DecidedText[], { known = [], language = 'en' }: { known?: readonly string[]; language?: ValueLanguage } = {}): WhatChanged[] {
  if (decided.length === 0) return [];
  const pieces = textPieces(markdown).map((piece) => ({ piece, stems: stemsIn(splitRuleRef(piece.text).rest) }));
  const refOf = refsOf(markdown, kind);
  const nearest = (text: string, among = pieces): TextPiece | null => {
    const words = stemsIn(text);
    let best: { piece: TextPiece; share: number } | null = null;
    for (const { piece, stems } of among) {
      const share = likeness(words, stems);
      if (share >= SAME && share > (best?.share ?? 0)) best = { piece, share };
    }
    return best?.piece ?? null;
  };
  const out = new Map<string, WhatChanged>();
  const add = (was: string, now: string | null, ref: string | null) => {
    const facts: ChangeFacts = { kind: 'rule', ref: null, text: was, ...(now === null ? {} : { now }), near: 'waits' };
    out.set(changeKeyOf(facts), { facts, key: changeKeyOf(facts), was, now, ref, before: was, after: now });
  };
  for (const { what, was, now } of decided) {
    if (what === 'add') {
      // what is not part of it has no words from before: other pages may say that it is
      const outside = nearest(now, pieces.filter((p) => p.piece.headings.some(isOutsideHeading)))?.headings.find(isOutsideHeading);
      const text = cutRule(`${outside}: ${now}`);
      if (outside !== undefined && wordsOfRule(now).length > 0) add(text, text, null);
      continue;
    }
    if (was === null || wordsOfRule(was).length < RULE_WORDS) continue;
    const there = nearest(what === 'remove' ? was : now);
    // it moved, or somebody wrote it again
    if (what === 'remove' && !there) add(cutRule(was), null, null);
    if (what === 'change' && there && saysElse(was, now, known, language)) add(cutRule(was), cutRule(now), refOf(there.line));
  }
  return [...out.values()];
}

// ── the sentences that speak of the same ────────────────────────────────────

export interface NearRule {
  /** Every sentence, heading, cell and line of a diagram that shares two words with the rule, or one that few others have so far; and the sentence that goes on after one that says the rule itself. */
  find(pieces: readonly TextPiece[]): Place[];
  /** Whether a text shares enough with the rule: two words, or one that few sentences have. To be asked once everything was read. */
  isNear(text: string): boolean;
  /** Whether a sentence goes on after one that says the rule itself, as it was or as it is: what it says may rest on the rule of before, in words of its own ("Only the next person sees the new amount."). */
  goesOn(place: { before?: string | undefined }): boolean;
  /** How much a text has of the rule: a word that few sentences have counts more, and so does one that the rule has no longer. To be asked once everything was read. */
  weigh(text: string): number;
  /** Whether a text says already what was decided. */
  saysNew(text: string): boolean;
  /**
   * The words of a near text that only the rule of before has, as they stand there: it may still tell it. Of what is not part of the product, the
   * words that name it. `before`: what the text said before the same meeting wrote it, null when it is new; a word that the meeting put there is no
   * old one. To be asked once everything was read.
   */
  oldWords(text: string, before?: string | null): string[];
}

/** A word of the rule tells enough by itself while at most so many sentences have it, or one of so many. */
const FEW_SENTENCES = 12;
const FEW_OF = 200;
/** An old word that so many sentences have, or one of so many, is said of anything: "next", "only". One page can be full of a word that matters. */
const OLD_SENTENCES = 40;
const OLD_OF = 40;
/** So much of its words a sentence shares with a rule that it says itself, in words of its own. */
const SAYS_RULE = 0.5;

/** Whether a quotation begins in it and does not end. */
function isOpenQuote(text: string): boolean {
  const count = (sign: string) => text.split(sign).length - 1;
  // a German quotation ends with the sign that begins an English one
  const isGerman = count('„') > 0;
  const [opens, closes] = isGerman ? [count('„'), count('“') + count('”')] : [count('“'), count('”')];
  return count('"') % 2 === 1 || opens > closes || count('«') > count('»');
}

/**
 * What a decision about the outside of the product names, by its words: "Not part of this: Credit notes, not in the first version" is about credit
 * notes. The first words that stand side by side; what comes after a comma or a small word says when, why or where.
 */
function namedOutside(text: string): string[] {
  const said = text.slice(text.indexOf(': ') + 1).replace(NEGATION, ' ');
  const out: string[] = [];
  for (const part of said.normalize('NFKC').match(/\p{L}[\p{L}\p{M}]*|[^\p{L}\p{M}\s]+|\s+/gu) ?? []) {
    if (/^\s+$/.test(part)) continue;
    const words = /^\p{L}/u.test(part) ? wordsOfRule(part) : [];
    if (words.length > 0) out.push(...words);
    else if (out.length > 0) break;
  }
  return out;
}

/** `also`: what else was decided. A word that it brings is no old one. */
export function nearRule(rule: { text: string; now?: string | undefined }, { also = [] }: { also?: readonly string[] } = {}): NearRule {
  const words = wordsOfRule(rule.text);
  const kept = rule.now === undefined || rule.now === rule.text ? words : wordsOfRule(rule.now);
  const count = words.map(() => 0);
  const now = rule.now === undefined ? null : stemsIn(rule.now);
  const alsoSaid = wordsOfRule(also.join('\n'));
  // of a rule that is gone every word would be an old one
  const isOld = words.map((w) => rule.now !== undefined && !has(kept, w) && !has(alsoSaid, w));
  const outside = rule.now === rule.text ? namedOutside(rule.text) : [];
  let sentences = 0;
  const sharedBy = (text: string): number[] => {
    const own = wordsOfRule(text);
    return words.flatMap((w, i) => (has(own, w) ? [i] : []));
  };
  const isFew = (i: number) => count[i]! <= Math.max(FEW_SENTENCES, sentences / FEW_OF);
  const isEnough = (shared: readonly number[]) => shared.length >= Math.min(2, words.length) || shared.some(isFew);
  const saysNew = (text: string) => now !== null && likeness(now, stemsIn(splitRuleRef(text).rest)) >= 0.95;
  const was = stemsIn(rule.text);
  const goesOn = ({ before }: { before?: string | undefined }) => before !== undefined && (saysNew(before) || likeness(was, stemsIn(splitRuleRef(before).rest)) >= SAYS_RULE);
  return {
    isNear: (text) => isEnough(sharedBy(text)),
    goesOn,
    find(pieces) {
      const markOf = marker();
      const out: Place[] = [];
      const read = (piece: TextPiece, from: number, to: number, before?: string) => {
        const written = piece.text.slice(from, to);
        const shared = sharedBy(written);
        sentences++;
        for (const i of shared) count[i]!++;
        if (!isEnough(shared) && !goesOn({ before })) return;
        out.push(piece.kind === 'cell' ? { ...placeIn(piece, from, to), mark: markOf(piece, from, to) } : { piece, from, to, written, sentence: written, at: 0, mark: markOf(piece, from, to), ...(before === undefined ? {} : { before }) });
      };
      for (const piece of pieces) {
        if (piece.kind === 'code') continue;
        if (piece.kind !== 'text') {
          // of a diagram each line, without the space before it: what stands on its boxes and arrows
          read(piece, piece.kind === 'drawing' ? piece.text.search(/\S|$/) : 0, piece.text.trimEnd().length);
          continue;
        }
        let before: string | undefined;
        for (let at = 0; at < piece.text.length; ) {
          const s = sentenceAt(piece.text, at, at + 1);
          // a message in quotation marks has sentences of its own: they are no sentences of the page
          while (s.to < piece.text.length && isOpenQuote(piece.text.slice(s.from, s.to))) s.to = Math.max(s.to + 1, sentenceAt(piece.text, s.to + 1, s.to + 2).to);
          if (s.to > s.from) {
            read(piece, s.from, s.to, before);
            before = piece.text.slice(s.from, s.to);
          }
          at = Math.max(s.to, at + 1);
          while (at < piece.text.length && /\s/.test(piece.text[at]!)) at++;
        }
      }
      return out;
    },
    weigh: (text) => sharedBy(text).reduce((sum, i) => sum + Math.log((sentences + 1) / (count[i]! + 0.5) + 1) * (has(kept, words[i]!) ? 1 : 2), 0),
    saysNew,
    oldWords(text, before) {
      if (!isEnough(sharedBy(text))) return [];
      const isTelling = (i: number) => i >= 0 && count[i]! <= Math.max(OLD_SENTENCES, sentences / OLD_OF);
      const had = before === undefined ? null : wordsOfRule(before ?? '');
      const wasThere = (w: string) => had === null || has(had, w);
      if (outside.length > 0) {
        const own = wordsOfRule(text);
        return outside.every((w) => has(own, w) && wasThere(w)) && outside.some((w) => isTelling(words.indexOf(w))) ? saidIn(text, outside) : [];
      }
      const old = words.filter((w, i) => isOld[i] && isTelling(i) && wasThere(w));
      return old.length === 0 ? [] : saidIn(text, old);
    },
  };
}

/** The words of a text that are one of these stems, as they stand there, each once. */
function saidIn(text: string, stems: readonly string[]): string[] {
  const out = new Set<string>();
  for (const [run] of text.normalize('NFKC').toLowerCase().matchAll(/\p{L}[\p{L}\p{M}]*/gu)) for (const word of wordsOfRule(run)) if (has(stems, word)) out.add(CJK.test(run) ? word : run);
  return [...out];
}

/** What each of several rules has nearest, in turn: a rule with many sentences leaves room for the others. Each thing once. */
export function inTurn<T>(near: ReadonlyArray<readonly T[]>, keyOf: (one: T) => string, max: number): T[] {
  const out = new Map<string, T>();
  const most = Math.max(0, ...near.map((n) => n.length));
  for (let i = 0; i < most; i++) {
    for (const list of near) {
      if (out.size >= max) return [...out.values()];
      const one = list[i];
      if (one !== undefined && !out.has(keyOf(one))) out.set(keyOf(one), one);
    }
  }
  return [...out.values()];
}

/** What the database is asked for: the words that tell most, those first that the rule has no longer. */
export function tellingWords(rule: { text: string; now?: string | undefined }, max = 8): string[] {
  const kept = rule.now === undefined ? [] : wordsOfRule(rule.now);
  return wordsOfRule(rule.text)
    .map((word, i) => ({ word, i, isGone: !has(kept, word) }))
    .sort((a, b) => Number(b.isGone) - Number(a.isGone) || b.word.length - a.word.length || a.i - b.i)
    .slice(0, max)
    .map((w) => startOf(w.word));
}
/** The words that only the old rule has: a text with one of them may still tell it. */
export function goneWords(rule: { text: string; now?: string | undefined }, max = 4): string[] {
  if (rule.now === undefined) return [];
  const kept = wordsOfRule(rule.now);
  return wordsOfRule(rule.text).filter((word) => !has(kept, word)).sort((a, b) => b.length - a.length).slice(0, max).map(startOf);
}
const startOf = (word: string): string => (CJK.test(word) ? word : word.slice(0, 6));
