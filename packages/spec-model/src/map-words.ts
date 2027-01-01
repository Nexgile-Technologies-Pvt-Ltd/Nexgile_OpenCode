/**
 * The words, things and numbers of the company map in the documents of a project (USE-5, docs/specs/terms.md): found by the finder of the project's own terms (`terms.ts`), so that a word of the map
 * has the same endings, and stands in the same places, as a term has.
 *
 * - The project's own terms go first: a word that it defines itself means that there, whatever the map says. What the two say about each other stands in the list of terms.
 * - A word of the map is looked for in its own language and in that of the project's documents: "Kunden" is found for the other word "Kunde" of an entry that is written in English.
 * - Unlike a term, it is never marked inside a name: nobody in the project put the word on a list, so "Order Street" has to be right without anybody looking at it.
 *
 * Pure and browser-safe.
 */
import { entryOfTerm, mapTermId, termKey, termLanguageOf, type Term, type TermLanguage } from './terms.ts';

/** What of an entry is needed to find it. */
export interface MapWord {
  /** `word/active-customer` */
  entry: string;
  title: string;
  also: readonly string[];
  /** Words that the map says are not to be used for it. */
  avoid: readonly string[];
  meaning: string;
  /** How it is worked out, where its sentence does not say it. */
  worked?: string | null;
}

export { entryOfTerm, mapTermId };

const UNSPACED = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]/u;
/** One letter alone stands in too many places ("A", "x"), but for a script in which it is a word. */
const canBeFound = (word: string): boolean => /[\p{L}\p{N}].*[\p{L}\p{N}]/su.test(word) || UNSPACED.test(word);

/**
 * A German phrase whose adjectives have lost their ending, so that the finder takes every one of them: "aktiver Kunde" and "Aktiver Kunde" are looked for as "aktiv Kunde", which "aktive Kunden" and
 * "aktivem Kunden" are forms of. An adjective is a small word before another one, or the first word of a title before a noun.
 */
function withoutAdjectiveEndings(phrase: string): string {
  const words = phrase.split(' ');
  return words.map((word, at) => {
    const next = words[at + 1];
    if (next === undefined || !(/^\p{Ll}+$/u.test(word) || (at === 0 && /^\p{Lu}\p{Ll}+$/u.test(word) && /^\p{Lu}/u.test(next)))) return word;
    const stem = word.replace(/(?<=\p{L}{3})(?:e[rsnm]?)$/u, '');
    return stem === word ? word : stem.toLowerCase();
  }).join(' ');
}

/**
 * The entries as terms, without the words that the project has on its own list. Of an entry that is looked for in two languages there are two, with the same id. `project`: the language its documents
 * are written in.
 */
export function termsOfMap(words: readonly MapWord[], own: readonly Pick<Term, 'term' | 'allowed' | 'avoid'>[], project: TermLanguage): Term[] {
  const taken = new Set(own.flatMap(({ term, allowed, avoid }) => [term, ...allowed, ...avoid].map(termKey)));
  // each place has one mark. Of a number and a word of the same name it is the number, which says what it means too, and has a value
  const names = new Set<string>();
  return [...words].sort((a, b) => rank(a.entry) - rank(b.entry)).flatMap(({ entry, title, also, avoid, meaning, worked }) => {
    const left = [title, ...also].filter((word) => { const key = termKey(word); return canBeFound(key) && !taken.has(key) && !names.has(key); });
    if (left.length === 0) return [];
    for (const word of left) names.add(termKey(word));
    const wrong = avoid.filter((word) => !taken.has(termKey(word)) && canBeFound(word));
    return [...new Set([termLanguageOf(meaning, project), project])].map((language): Term => {
      const [term, ...allowed] = (language === 'de' ? left.map(withoutAdjectiveEndings) : left) as [string, ...string[]];
      return { id: mapTermId(entry), term, meaning, allowed, avoid: wrong, exceptions: [], codeName: null, language, notInNames: true, ...(term !== left[0] && { shown: left[0] }), ...(worked && { worked }) };
    });
  });
}
const KINDS = ['number', 'word', 'thing'];
const rank = (entry: string): number => { const at = KINDS.indexOf(entry.slice(0, entry.indexOf('/'))); return at < 0 ? KINDS.length : at; };
