/**
 * SOU-3: a name that is another one now, and a rule that was taken back. "The Finance Lead approves" became "The Head of Finance
 * approves": which other places still say Finance Lead? And where does a page still name `REQ-APR-004`, or say its sentence, once the
 * rule is gone?
 *
 * A name is what is written like one (capitals inside of a sentence, a quotation), who does something ("As a finance lead, …", "the
 * finance lead shall …"), or a word that the project keeps a list of. Any other word that somebody exchanged is only another wording.
 * The words are found and exchanged as OLD-6 does it (`word-changes.ts`), in the endings of their language. Pure and browser-safe.
 */
import { marker, placeIn, sentenceAt, stemsIn, likeness, type Place, type TextPiece } from './value-places.ts';
import { valuesIn, type ValueLanguage } from './written-values.ts';
import { wordExchange, wordHunks } from './word-changes.ts';
import { termKey } from './terms.ts';
import { OF_A_WORD } from './word-edges.ts';

export interface NameSwap {
  was: string;
  now: string;
}

const NAME_WORDS = 6;
const NAME_CHARS = 80;
/** Who does something in nearly every sentence: another word there is another wording of all of them, and no name. */
const ANYBODY = /^(?:the )?(?:systems?|products?|app|apps|application|service|software|platform|users?|person|people|it|they|system|produkt|anwendung|dienst|benutzer|nutzer|person|personen|système|produit|application|utilisateur|utilisatrice|personne)$/iu;
const AS_A = /(?:^|[\s"“„«(])(?:as an?|as the|als|als eine?|en tant que|en tant qu['’])\s*$/iu;
const WHO = /(?:^|\s)(?:the|an?|every|each|any|der|die|das|dem|den|jede[rs]?|eine?|einem|einer|le|la|les|une?|chaque)\s+$|(?:^|\s)l['’]$/iu;
/** What is said of who does it, and not of what is done: "the invoice can be deleted" is about a thing. */
const DOES = /^\s+(?:shall|must|may|can|will|should|has to|have to)(?!\p{L})(?!\s+(?:not\s+)?be\s)|^\s+(?:soll(?:en)?|muss|müssen|darf|dürfen|kann|können)(?!\p{L})(?![^.;]*\swerden\b)|^\s+(?:doit|doivent|peut|peuvent)(?!\p{L})(?!\s+(?:pas\s+)?être\s)/iu;
const ARTICLE = /^(?:the|an?|der|die|das|dem|den|des|eine?[nmrs]?|le|la|les|une?|du)\s+(?=\S)/iu;
const OPENS = /["“„«‚‘']$/u;
const CLOSES = /^["”“»‘’']/u;
const LINKS = new Set('of and for the to in & und für von der des die im zur de la le du des et pour'.split(' '));

const wordsOf = (text: string): string[] => text.split(/\s+/).filter((w) => w !== '');
const isCapital = (word: string): boolean => /^\p{Lu}/u.test(word);
/** Written as a name: each word that says something has a capital. */
const isNamed = (text: string): boolean => {
  const words = wordsOf(text);
  return words.some(isCapital) && words.every((w) => isCapital(w) || LINKS.has(w.toLowerCase()) || /^\p{N}+$/u.test(w));
};

/** The names that a sentence has others for; empty when it was only worded otherwise. `known` are words that the project keeps a list of. */
export function swappedNames(was: string, now: string, { known = [], language = 'en' }: { known?: readonly string[]; language?: ValueLanguage } = {}): NameSwap[] {
  if (was === now || likeness(stemsIn(was), stemsIn(now)) < 0.5) return [];
  // the pieces that differ, with those between two of them that are only a word apart
  const groups: Array<{ from: number; to: number; at: number; until: number }> = [];
  let shift = 0;
  for (const h of wordHunks(was, now)) {
    const at = h.from + shift;
    const last = groups.at(-1);
    const next = { from: h.from, to: h.to, at, until: at + h.text.length };
    const between = last ? was.slice(last.to, h.from) : '';
    if (last && wordsOf(between).length <= 2 && !/[.,;:!?()]/.test(between)) Object.assign(last, { to: next.to, until: next.until });
    else groups.push(next);
    shift += h.text.length - (h.to - h.from);
  }
  const names = new Set(known.map(termKey));
  const out: NameSwap[] = [];
  for (const g of groups) {
    const found = nameAround(was, now, g, names, language);
    if (!found) return [];
    if (!out.some((n) => n.was === found.was)) out.push(found);
  }
  return out.length <= 3 ? out : [];
}

function nameAround(was: string, now: string, group: { from: number; to: number; at: number; until: number }, known: ReadonlySet<string>, language: ValueLanguage): NameSwap | null {
  let { from, to, at, until } = group;
  const trim = () => {
    while (from < to && /\s/.test(was[from]!) && at < until && /\s/.test(now[at]!)) [from, at] = [from + 1, at + 1];
    while (to > from && /\s/.test(was[to - 1]!) && until > at && /\s/.test(now[until - 1]!)) [to, until] = [to - 1, until - 1];
  };
  trim();
  // "Der Buchhalter" and "Die Finanzleitung": the article goes with the name, and is no part of it
  const [a, b] = [ARTICLE.exec(was.slice(from, to)), ARTICLE.exec(now.slice(at, until))];
  if (a && b) [from, at] = [from + a[0].length, at + b[0].length];
  const wordBefore = () => /(?:^|[\s"“„«(])([\p{L}\p{N}&'’-]+)(\s+)$/u.exec(was.slice(0, from));
  const wordBehind = () => /^(\s+)([\p{L}\p{N}&'’-]+)/u.exec(was.slice(to));
  const left = (n: number) => ([from, at] = [from - n, at - n]);
  const right = (n: number) => ([to, until] = [to + n, until + n]);
  const starts = (index: number) => /(?:^|[.!?:]\s+)$/.test(was.slice(0, index));

  // who does it: from "the" or "as a" to "shall" or the comma
  const actor = ((): { left: number; right: number } | null => {
    for (let n = 0, a = from; n <= 4; n++) {
      const head = was.slice(0, a);
      const isAs = AS_A.test(head);
      if (isAs || WHO.test(head)) {
        for (let m = 0, b = to; m <= 4; m++) {
          const tail = was.slice(b);
          if (isAs ? /^\s*(?:,|$)|^\s+(?:i|ich|je)\s/iu.test(tail) || DOES.test(tail) : DOES.test(tail)) return { left: from - a, right: b - to };
          const next = /^\s+[\p{L}\p{N}&'’-]+/u.exec(tail);
          if (!next || /[,.;:]/.test(next[0])) break;
          b += next[0].length;
        }
        return null;
      }
      const previous = /(?:^|\s)([\p{L}\p{N}&'’-]+\s*)$/u.exec(head);
      if (!previous) return null;
      a -= previous[1]!.length;
    }
    return null;
  })();
  if (actor) {
    left(actor.left);
    right(actor.right);
  } else {
    for (let word = wordBefore(); word && isCapital(word[1]!) && !starts(from - word[1]!.length - word[2]!.length) && language !== 'de'; word = wordBefore()) left(word[1]!.length + word[2]!.length);
    for (let word = wordBehind(); word && isCapital(word[2]!) && language !== 'de'; word = wordBehind()) right(word[0].length);
  }
  trim();
  const [old, next] = [was.slice(from, to), now.slice(at, until)];
  if (old.trim() !== old || next.trim() !== next || old === '' || next === '' || old.length > NAME_CHARS || next.length > NAME_CHARS) return null;
  if (wordsOf(old).length > NAME_WORDS || wordsOf(next).length > NAME_WORDS || /[.,;:!?()[\]{}|]/.test(old + next) || !/\p{L}{2}/u.test(old) || !/\p{L}{2}/u.test(next)) return null;
  if (valuesIn(old).length > 0 || valuesIn(next).length > 0 || ANYBODY.test(old) || termKey(old) === termKey(next)) return null;
  // the same words in another number or case are the same name
  if (stemsIn(old).join(' ') === stemsIn(next).join(' ')) return null;
  const isQuoted = OPENS.test(was.slice(0, from)) && CLOSES.test(was.slice(to));
  const isWritten = language !== 'de' && language !== 'cjk' && isNamed(old) && isNamed(next) && !(starts(from) && wordsOf(old).length === 1);
  return known.has(termKey(old)) || isQuoted || isWritten || actor ? { was: old, now: next } : null;
}

export interface NamePlace extends Place {
  /** What stands there with the new name. */
  text: string;
}

/** Every place of a text that says a name, with the new one in its case and ending. */
export function placesOfName(pieces: readonly TextPiece[], name: NameSwap, language: ValueLanguage = 'en'): NamePlace[] {
  const exchange = wordExchange([{ from: name.was, to: name.now, meaning: '', language: language === 'cjk' ? 'en' : language }]);
  const markOf = marker();
  const out: NamePlace[] = [];
  const first = termKey(name.was).split(' ')[0] ?? '';
  for (const piece of pieces) {
    if (first !== '' && !termKey(piece.text).includes(first.slice(0, 4))) continue;
    const places = piece.kind === 'code' || piece.kind === 'drawing' ? exactPlaces(piece.text, name) : [...exchange(piece.text).places, ...quotedPlaces(piece.text, name)].toSorted((a, b) => a.from - b.from);
    let end = 0;
    for (const { from, to, text } of places) {
      if (from < end) continue;
      end = to;
      out.push({ ...placeIn(piece, from, to), mark: markOf(piece, from, to), text });
    }
  }
  return out;
}
const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const exactPlaces = (text: string, { was, now }: NameSwap) => [...text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}_])${escaped(was)}(?![\\p{L}\\p{N}_])`, 'gu'))].map((m) => ({ from: m.index, to: m.index + m[0].length, text: now }));
/** The label of a button or a state is written in quotation marks, and is its name. */
const quotedPlaces = (text: string, { was, now }: NameSwap) => [...text.matchAll(new RegExp(`(?<=["“„«‚‘'])${escaped(was)}(?=["”“»‘’'])`, 'gu'))].map((m) => ({ from: m.index, to: m.index + m[0].length, text: now }));

// ── a rule that is gone ─────────────────────────────────────────────────────

export interface GoneRule {
  /** Its number, as other texts name it: `REQ-APR-004`, `002.3`; null for a rule without one. */
  ref: string | null;
  text: string;
}
export interface RulePlace extends Place {
  /** It names the rule by its number, or says its sentence again. */
  how: 'names' | 'says';
}
const SAYS = 0.7;
const RULE_WORDS = 5;

/** Every place of a text that names a rule that is gone, or says the same sentence. */
export function placesOfRule(pieces: readonly TextPiece[], rule: GoneRule): RulePlace[] {
  const markOf = marker();
  const out: RulePlace[] = [];
  const id = rule.ref === null ? null : new RegExp(`(?<!${OF_A_WORD}|[_.-])${escaped(rule.ref)}(?!${OF_A_WORD}|_|[.-]\\d)`, 'giu');
  const words = stemsIn(rule.text);
  for (const piece of pieces) {
    if (id) for (const m of piece.text.matchAll(id)) out.push({ ...placeIn(piece, m.index, m.index + m[0].length), mark: markOf(piece, m.index, m.index + m[0].length), how: 'names' });
    if (words.length < RULE_WORDS || piece.kind === 'code' || piece.kind === 'drawing') continue;
    for (let at = 0; at < piece.text.length; ) {
      const s = sentenceAt(piece.text, at, at + 1);
      if (likeness(words, stemsIn(piece.text.slice(s.from, s.to))) >= SAYS) out.push({ piece, from: s.from, to: s.to, written: piece.text.slice(s.from, s.to), sentence: piece.text.slice(s.from, s.to), at: 0, mark: markOf(piece, s.from, s.to), how: 'says' });
      at = Math.max(s.to, at + 1);
      while (at < piece.text.length && /\s/.test(piece.text[at]!)) at++;
    }
  }
  return out;
}
