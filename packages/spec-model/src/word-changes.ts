/**
 * OLD-6: one word instead of another in the rules of a product ("policy" becomes "contract"). `wordExchange` finds the
 * words as the list of terms does (`terms.ts`): whole words in the endings of their language, and never in code, in an
 * address, in a quotation or as a part of a name. Several pairs are read side by side, each on the text as it was, so two
 * words can be exchanged for each other.
 *
 * The rest of a sentence stays as it is, but for the English "a" and "an" before a word that changed. What else has to
 * change with a word (the German "die Police", "der Vertrag") an agent says (`word-changes-prompt.ts`); `onlySmallWords`
 * tells whether it changed no more than that.
 *
 * Pure and browser-safe.
 */
import { parseFeatureRules, plainRuleText, ruleKey, splitRuleRef, type FeatureRule } from './feature-rules.ts';
import { headingOf, specLines } from './grammar/spec/lines.ts';
import { rulesWithValues } from './rule-values.ts';
import { englishPlural, findTermUses, hasWords, termKey, type Term, type TermLanguage } from './terms.ts';

export interface WordPair {
  from: string;
  to: string;
  /** What the new word means here; may be empty. */
  meaning: string;
  language: TermLanguage;
}

/** One word that changes. */
export interface WordPlace {
  /** In the text before, UTF-16 code units. */
  from: number;
  to: number;
  found: string;
  text: string;
  /** Which pair it is of. */
  pair: number;
}

export interface Exchanged {
  text: string;
  places: WordPlace[];
  /** The text says the new word of one of these places already: afterwards nobody can tell the two apart. */
  isBoth: boolean;
  /** Uses that stay, for they stand in a quotation, in code or in a name. */
  left: number;
}

/** Why two pairs, or one, cannot be exchanged. */
export type WordPairProblem = 'no_words' | 'same' | 'twice';

/** The first pair that says nothing, exchanges a word for itself, or a word that another pair exchanges already; null when all are fine. */
export function pairProblem(pairs: readonly Pick<WordPair, 'from' | 'to'>[]): { index: number; problem: WordPairProblem } | null {
  const seen = new Set<string>();
  for (const [index, { from, to }] of pairs.entries()) {
    if (!hasWords(from) || !hasWords(to)) return { index, problem: 'no_words' };
    // two wordings of a rule that differ only in capitals count as one everywhere, so capitals alone cannot be exchanged
    if (ruleKey(from) === ruleKey(to)) return { index, problem: 'same' };
    const key = termKey(from);
    if (seen.has(key)) return { index, problem: 'twice' };
    seen.add(key);
  }
  return null;
}

const plainTerm = (id: string, more: Partial<Term> & Pick<Term, 'term' | 'language'>): Term => ({ id, meaning: '', allowed: [], avoid: [], exceptions: [], codeName: null, ...more });

/** What only looks like words: the id of a rule or an order (`REQ-POLICY-001`), and the name of a value that differs between products (`{Policy limit}`). */
const NO_WORDS = /\{[^{}\n]*\}|(?<![\p{L}\p{N}_-])[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-\d+(?:\.\d+)?(?![\p{L}\p{N}_-])/gu;

/** Marks that make the words between them a quotation, and those of code. */
const SETS_APART = /["“”„«»‚‘「」『』《》`]/g;

/** An English word that is spoken with a vowel first, as far as its letters tell. */
const startsWithVowel = (word: string): boolean => {
  if (/^(?:hour|honest|honou?r|heir)/i.test(word)) return true;
  if (/^(?:uni(?!n|m)|use|usu|uti|eu|ewe|one\b|once\b)/i.test(word)) return false;
  // spelled letter by letter: an SMS, a URL
  if (/^[A-Z]{2,}\b/.test(word)) return /^[AEFHILMNORSX]/.test(word);
  return /^[aeiou]/i.test(word);
};

/** Signs of bold and italic that a place takes in, and that belong to words around it: they stay, before and after the new word. */
interface Emphasis {
  opens: string;
  closes: string;
}

/**
 * Of two words that become one, one alone can be bold: "the **insurance** policy". Null when the new word cannot stand there: code or a tag
 * between the two is no part of them, and a word that begins what another one ends would be neither.
 */
function emphasisIn(raw: string, found: string): Emphasis | null {
  const words = (s: string) => s.replace(/[*\s]+/g, ' ');
  if (words(raw) !== words(found)) return null;
  const open: string[] = [];
  let closes = '';
  for (const { 0: sign, index } of raw.matchAll(/\*+/g)) {
    if (/\s/.test(raw[index - 1]!)) open.push(sign);
    else if (open.at(-1) === sign) open.pop();
    else closes += sign;
  }
  const opens = open.join('');
  return opens !== '' && closes !== '' ? null : { opens, closes };
}

const bareLetters = (text: string) => text.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase();

const hasCapital = (word: string) => /^\p{Lu}/u.test(word);
/** Where a sentence begins: at the start of a line, after its list sign and its id, or after a full stop. */
const SENTENCE_START = /(?:^|\n)[ \t]*(?:(?:[-*+>]|\d{1,9}[.)])[ \t]*)?[*_]*(?:[A-Z][A-Z0-9]*(?:-[A-Z0-9]+){0,9}-\d+(?:[*_]*[ \t]*[:.)–—-])?[*_]*[ \t]*)?$|[.!?][ \t]+[*_]*$/;

const asCase = (like: string, text: string) => (hasCapital(like) ? (like.length > 1 && like === like.toUpperCase() ? text.toUpperCase() : text.charAt(0).toUpperCase() + text.slice(1)) : text);

/**
 * Exchanges the words of `pairs` in a text of one or more lines of Markdown. `known` is the project's list of terms: a
 * longer phrase of it ("policy year") is a word of its own and stays, unless a pair names it.
 */
export function wordExchange(pairs: readonly WordPair[], known: readonly Term[] = []): (text: string) => Exchanged {
  const from = new Set(pairs.map((p) => termKey(p.from)));
  const asked = (words: readonly string[]) => words.filter((w) => !from.has(termKey(w)));
  const others = known.flatMap((t): Term[] => {
    const [term, ...allowed] = asked([t.term, ...t.allowed, ...t.exceptions]);
    return term === undefined ? [] : [plainTerm(`known-${t.id}`, { term, language: t.language, allowed })];
  });
  /** The two old words are one word in two forms: "policy" and "policies". */
  const isForm = (p: WordPair, q: WordPair) => findTermUses(q.from.trim(), [plainTerm('form', { term: '\u0000form', avoid: [p.from], language: p.language })]).some((u) => u.length === q.from.trim().length);
  // each pair alone: the new word of one may be the old one of another
  const lists = pairs.map((p, i) => {
    const phrases = pairs.filter((q, n) => n !== i && !isForm(p, q) && !isForm(q, p)).map((q, n) => plainTerm(`pair-${n}`, { term: q.from, language: q.language }));
    return [plainTerm(String(i), { term: p.to, avoid: [p.from], language: p.language }), ...phrases, ...others];
  });
  const asOld = pairs.map((p) => (from.has(termKey(p.to)) ? null : [plainTerm('new', { term: '\u0000new', avoid: [p.to], language: p.language })]));
  /** All uses, also those that stay. Names are told by their capitals, which say nothing in German. */
  const everyUse = (text: string) => {
    const bare = text.replace(SETS_APART, ' ');
    return new Set(lists.flatMap((terms, pair) => findTermUses(pairs[pair]!.language === 'de' ? bare : bare.toLowerCase(), terms).filter((u) => u.termId === String(pair)).map((u) => `${u.line}:${u.column}`))).size;
  };
  const usesOf = (text: string) => lists.flatMap((terms, pair) => findTermUses(text, terms).filter((u) => u.termId === String(pair)).map((u) => ({ ...u, pair })));

  const isFrom = (place: Pick<WordPlace, 'pair' | 'found'>) => termKey(pairs[place.pair]!.from) === termKey(place.found);

  // most rules use none of the words: how a word begins tells it, whatever its ending ("Vertrag", "Verträge")
  const beginnings = pairs.flatMap((p) => [p.from, ...(p.language === 'en' ? [englishPlural(p.from.trim())] : [])].map((word) => bareLetters(word).match(/[\p{L}\p{N}]+/u)?.[0].slice(0, 3) ?? ''));
  return (text) => {
    const bare = bareLetters(text);
    if (!beginnings.some((b) => bare.includes(b))) return { text, places: [], isBoth: false, left: 0 };
    const starts: number[] = [0];
    for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) starts.push(at + 1);
    const found = usesOf(text)
      .map((u) => ({ pair: u.pair, from: starts[u.line - 1]! + u.column - 1, to: starts[u.line - 1]! + u.column - 1 + u.length, found: u.found, text: written(pairs[u.pair]!, u.replacement, () => text.slice(0, starts[u.line - 1]! + u.column - 1)) }))
      // of two pairs with forms of one word the one that has it as it stands there
      .sort((a, b) => a.from - b.from || b.to - a.to || Number(isFrom(b)) - Number(isFrom(a)));
    const places: Array<WordPlace & Emphasis> = [];
    const fixed = [...text.matchAll(NO_WORDS)].map((m) => ({ from: m.index, to: m.index + m[0].length }));
    for (const place of found) {
      if (fixed.some((f) => place.from < f.to && place.to > f.from)) continue;
      const emphasis = emphasisIn(text.slice(place.from, place.to), place.found);
      if (emphasis && (places.length === 0 || place.from >= places.at(-1)!.to)) places.push({ ...place, ...emphasis });
    }
    if (places.length === 0) return { text, places, isBoth: false, left: everyUse(text) };

    let out = '';
    let at = 0;
    for (const place of places) {
      let before = text.slice(at, place.from);
      if (pairs[place.pair]!.language === 'en') {
        // "a policy", "an agreement"
        before = before.replace(/(^|[^\p{L}\p{N}])(an?)([ \t*_]+)$/iu, (whole, lead: string, article: string, space: string) =>
          startsWithVowel(place.found) === startsWithVowel(place.text) ? whole : `${lead}${asCase(article, startsWithVowel(place.text) ? 'an' : 'a')}${space}`);
      }
      out += before + place.opens + place.text + place.closes;
      at = place.to;
    }
    return {
      text: out + text.slice(at),
      places,
      isBoth: [...new Set(places.map((p) => p.pair))].some((pair) => asOld[pair] !== null && findTermUses(text, asOld[pair]!).length > 0),
      left: Math.max(0, everyUse(text) - places.length),
    };
  };
}

/** A word that is always written with a capital ("VIN") gives none to the one that takes its place ("serial number") but where a sentence begins. */
const written = (pair: WordPair, replacement: string, before: () => string): string =>
  hasCapital(pair.from) && !hasCapital(pair.to) && hasCapital(replacement) && !(replacement.length > 1 && replacement === replacement.toUpperCase()) && !SENTENCE_START.test(before()) ? replacement.charAt(0).toLowerCase() + replacement.slice(1) : replacement;

/** A rule, or a heading, of a document with other words. */
export interface ExchangedPart {
  /** What it says now and afterwards, as plain text on one line. */
  before: string;
  after: string;
  isBoth: boolean;
  left: number;
  /** Words that change; 0: only words that stay were found. */
  words: number;
}

/**
 * What an exchange makes of the rules of a feature document that use one of the words, by their place among its rules. The words are
 * looked for in the Markdown, where code and links can be told from words, and the new text is what the document's rules are
 * afterwards. `after` is null when the document would have other rules then: nobody can say what this rule became.
 */
export function exchangeInRules(markdown: string, exchange: (text: string) => Exchanged): Map<number, { rule: FeatureRule } & Omit<ExchangedPart, 'after'> & { after: string | null }> {
  const rules = rulesWithValues(markdown);
  const lines = markdown.split('\n');
  const found = new Map<number, Omit<ExchangedPart, 'before' | 'after'>>();
  const next = [...lines];
  rules.forEach((rule, i) => {
    // on one line: two words that belong together may stand on two. A line break that somebody made stays
    const raw = lines.slice(rule.line, rule.endLine).join('\n').replace(/(?<!\\)\r?\n[ \t]*/g, ' ');
    const made = exchange(raw);
    if (made.places.length === 0 && made.left === 0) return;
    found.set(i, { isBoth: made.isBoth, left: made.left, words: made.places.length });
    // the rules after it keep their lines
    if (made.places.length > 0) {
      const own = made.text.split('\n');
      for (let n = rule.line; n < rule.endLine; n++) next[n] = own[n - rule.line] ?? '';
    }
  });
  if (found.size === 0) return new Map();
  const after = rulesWithValues(next.join('\n'));
  const isSame = after.length === rules.length && after.every((r, i) => r.line === rules[i]!.line && (found.get(i)?.words ? true : r.text === rules[i]!.text));
  return new Map([...found].map(([i, of]) => [i, { rule: rules[i]!, before: rules[i]!.text, after: of.words === 0 ? rules[i]!.text : isSame ? after[i]!.text : null, ...of }]));
}

/** The headings of a feature document that are no rules: one with an id is, and the title of a requirement that waits for one. */
function headingsWithoutRule(markdown: string): string[] {
  const titles = new Set(parseFeatureRules(markdown).flatMap((r) => (r.kind === 'requirement' ? [r.line + 1] : [])));
  return specLines(markdown).flatMap((line) => {
    const heading = headingOf(line);
    return heading && !titles.has(line.number) && splitRuleRef(heading.text).ref === null ? [heading.text] : [];
  });
}

/** What the headings of a feature document say, as plain text; those that are rules are none of them. */
export const headingTexts = (markdown: string): string[] => headingsWithoutRule(markdown).map(plainRuleText);

/** The headings of a feature document that use one of the words, each once by its text; those that are rules are none of them. */
export function exchangeInHeadings(markdown: string, exchange: (text: string) => Exchanged): ExchangedPart[] {
  const out = new Map<string, ExchangedPart>();
  for (const text of headingsWithoutRule(markdown)) {
    const before = plainRuleText(text);
    if (before === '' || out.has(before)) continue;
    const made = exchange(text);
    if (made.places.length > 0) out.set(before, { before, after: plainRuleText(made.text), isBoth: made.isBoth, left: made.left, words: made.places.length });
  }
  return [...out.values()];
}

/** A part of a text that others take the place of. */
export interface Hunk {
  from: number;
  to: number;
  text: string;
}

const piecesOf = (text: string): string[] => text.match(/\s+|[\p{L}\p{M}\p{N}_]+|[^\s\p{L}\p{M}\p{N}_]/gu) ?? [];
const isSpace = (piece: string) => /^\s/.test(piece);
/** More words than this are compared as a whole. */
const MAX_PIECES = 2_500;

/**
 * What changes between two wordings, word by word and in order: a word that another one takes the place of is one hunk, so
 * that all the rest keeps its marks. Spaces are alike.
 */
export function wordHunks(before: string, after: string): Hunk[] {
  const a = piecesOf(before);
  const b = piecesOf(after);
  const same = (x: string, y: string) => x === y || (isSpace(x) && isSpace(y));
  let start = 0;
  while (start < a.length && start < b.length && same(a[start]!, b[start]!)) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && same(a[a.length - 1 - end]!, b[b.length - 1 - end]!)) end++;
  const [n, m] = [a.length - start - end, b.length - start - end];
  const offset = a.slice(0, start).join('').length;
  if (n === 0 && m === 0) return [];
  if (n * m > MAX_PIECES * MAX_PIECES || n === 0 || m === 0) return [{ from: offset, to: offset + a.slice(start, start + n).join('').length, text: b.slice(start, start + m).join('') }];
  // the fewest pieces that go, come or are exchanged; a word is never exchanged for a space
  const width = m + 1;
  const cost = new Uint32Array((n + 1) * width);
  for (let i = n; i >= 0; i--) {
    for (let j = m; j >= 0; j--) {
      if (i === n || j === m) {
        cost[i * width + j] = n - i + (m - j);
        continue;
      }
      const [x, y] = [a[start + i]!, b[start + j]!];
      const next = cost[(i + 1) * width + j + 1]! + (same(x, y) ? 0 : isSpace(x) || isSpace(y) ? 2 : 1);
      cost[i * width + j] = Math.min(next, 1 + Math.min(cost[(i + 1) * width + j]!, cost[i * width + j + 1]!));
    }
  }
  const out: Hunk[] = [];
  const put = (from: number, to: number, text: string) => {
    const last = out.at(-1);
    if (last && last.to === from) Object.assign(last, { to, text: last.text + text });
    else out.push({ from, to, text });
  };
  let at = offset;
  for (let i = 0, j = 0; i < n || j < m; ) {
    const here = cost[i * width + j]!;
    const x = a[start + i];
    const y = b[start + j];
    if (i < n && j < m && here === cost[(i + 1) * width + j + 1]! + (same(x!, y!) ? 0 : isSpace(x!) || isSpace(y!) ? 2 : 1)) {
      if (!same(x!, y!)) put(at, at + x!.length, y!);
      at += x!.length;
      i++;
      j++;
    } else if (i < n && here === 1 + cost[(i + 1) * width + j]!) {
      put(at, at + x!.length, '');
      at += x!.length;
      i++;
    } else {
      put(at, at, y!);
      j++;
    }
  }
  return out;
}

const partsOf = (text: string): string[] => ruleKey(text).match(/\p{N}+(?:[.,]\p{N}+)*\s*%?|[\p{L}\p{M}_]+/gu) ?? [];

/** Articles, pronouns and small verbs that go with a noun, in the languages that rules are written in: these may be others beside another noun. */
const GO_WITH_A_NOUN = new Set(
  (
    'a an the this that these those it its he him his she her they them their who whom whose which is are was were be been has have had do does one ' +
    'der die das den dem des ein eine einer eines einem einen er ihn ihm sie es ihr ihre ihren ihrem ihrer ihres sein seine seinen seinem seiner seines dieser diese dieses diesen diesem jener jene jenes jenen jenem jeder jede jedes jeden jedem ' +
    'welcher welche welches welchen welchem deren dessen denen zur zum zu beim bei vom von im in am an ins ans ist sind war waren wird werden wurde wurden hat haben hatte hatten ' +
    'le la les l un une des du de d au aux à ce cet cette ces il elle ils elles son sa ses leur leurs qui lequel laquelle lesquels lesquelles est sont était étaient a ont'
  ).split(' '),
);

/** The longest beginning that two words share, in letters. */
const sharedStart = (a: string, b: string): number => {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
};

/** The same word with another ending: `ends` and `end`, `cancelled` and `cancel`. */
const isSameWord = (a: string, b: string): boolean => {
  const shorter = Math.min(a.length, b.length);
  return !/\p{N}/u.test(a + b) && sharedStart(a, b) >= (shorter < 6 ? Math.max(2, shorter - 1) : shorter - 3) && Math.max(a.length, b.length) - shorter <= 3;
};

/**
 * Whether `right` is `text` with nothing but its grammar put in order: another article or pronoun, another ending. A number, a
 * "not" or any other word that came, went or is another one says something else, and then a person looks at it.
 */
export function onlySmallWords(text: string, right: string): boolean {
  const a = partsOf(text);
  const b = partsOf(right);
  return wordHunks(a.join(' '), b.join(' ')).every((h) => {
    // the hunks are cut at whole words
    const others = (words: string) => words.split(' ').filter((w) => w !== '' && !GO_WITH_A_NOUN.has(w));
    const [gone, come] = [others(a.join(' ').slice(h.from, h.to)), others(h.text)];
    return gone.length === come.length && gone.every((w, i) => isSameWord(w, come[i]!));
  });
}

/** Whether a sentence whose grammar an agent put in order still has every new word that the exchange gave it. */
export function keepsNewWords(exchanged: string, right: string, pairs: readonly Pick<WordPair, 'to'>[]): boolean {
  const count = (text: string, word: string) => bareLetters(text).split(word).length - 1;
  return pairs.every(({ to }) => {
    const words = bareLetters(to).match(/[\p{L}\p{N}]+/gu) ?? [];
    // its ending may be another one
    return words.every((w) => count(right, w.length > 4 ? w.slice(0, -1) : w) >= count(exchanged, w.length > 4 ? w.slice(0, -1) : w));
  });
}
