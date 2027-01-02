/**
 * Numbers from 13 on that a person says or writes in words, in digits: "twenty-one days", "a hundred and fifty", "einundzwanzig",
 * "zweihundertfünfzig", "quatre-vingt-dix". In a meeting nobody says "21". The words up to twelve stay as they are: "one", "un" and
 * "ein" are articles as often as numbers, and whoever compares texts knows them (`NUMBER_WORDS` of rule-comparison.ts).
 * Pure and browser-safe.
 */
const FROM = 13;

interface Piece {
  from: number;
  to: number;
  value: number;
}
interface Token {
  word: string;
  from: number;
  to: number;
}

const numbered = (words: string, first: number, step = 1): Array<[string, number]> => words.split(' ').map((w, i) => [w, first + i * step]);

// ---- English and French: words beside each other ----

interface Grammar {
  /** Finds words that may be one number. */
  run: RegExp;
  units: ReadonlyMap<string, number>;
  /** 10 to 19, or to 16 in French. */
  teens: ReadonlyMap<string, number>;
  tens: ReadonlyMap<string, number>;
  hundred: RegExp;
  scales: ReadonlyMap<string, number>;
  /** "and", "et": joins only what `joins` allows. */
  and: string;
}

const grammar = (g: Omit<Grammar, 'run'>, before: string, after: string): Grammar => {
  const words = [...g.units.keys(), ...g.teens.keys(), ...g.tens.keys(), g.hundred.source.replace(/^\^|\$$/g, ''), ...g.scales.keys()].sort((a, b) => b.length - a.length).join('|');
  return { ...g, run: new RegExp(`(?<!\\p{L})${before}(?:${words})(?:(?:[-\\s]${g.and})?[-\\s](?:${words}))*(?!\\p{L})${after}`, 'giu') };
};

const ENGLISH = grammar(
  {
    units: new Map(numbered('one two three four five six seven eight nine', 1)),
    teens: new Map(numbered('ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen', 10)),
    tens: new Map(numbered('twenty thirty forty fifty sixty seventy eighty ninety', 20, 10)),
    hundred: /^hundred$/,
    scales: new Map([['thousand', 1000], ['million', 1e6]]),
    and: 'and',
  },
  '(?:a\\s(?=hundred|thousand|million))?',
  // the twenty-first is a day
  '(?!-(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)(?!\\p{L}))',
);
const FRENCH = grammar(
  {
    units: new Map(numbered('un deux trois quatre cinq six sept huit neuf', 1)),
    teens: new Map(numbered('dix onze douze treize quatorze quinze seize', 10)),
    tens: new Map([...numbered('vingt trente quarante cinquante soixante', 20, 10), ['vingts', 20]]),
    hundred: /^cents?$/,
    scales: new Map([['mille', 1000]]),
    and: 'et',
  },
  '',
  '',
);

/** What the number ends with so far. */
type Last = 'none' | 'unit' | 'teen' | 'tens' | 'hundred' | 'scale';

/** The numbers of one run of words: "twenty and thirty" are two, "a hundred and thirty" is one. */
function piecesOf(tokens: readonly Token[], g: Grammar): Piece[] {
  const isFrench = g === FRENCH;
  const pieces: Piece[] = [];
  let start = -1;
  let end = 0;
  /** What stands before the last "thousand", and the number below it. */
  let large = 0;
  let small = 0;
  let last = 'none' as Last;
  const flush = () => {
    if (start !== -1 && large + small > 0) pieces.push({ from: tokens[start]!.from, to: tokens[end]!.to, value: large + small });
    [start, large, small, last] = [-1, 0, 0, 'none'];
  };
  const add = (i: number, value: number, as: Last) => {
    if (start === -1) start = i;
    small += value;
    [end, last] = [i, as];
  };
  /** Whether so many hundred begin here: "one hundred, two hundred". */
  const beginsHundreds = (i: number): boolean => {
    let at = i;
    while (at < tokens.length && (g.units.has(tokens[at]!.word) || g.teens.has(tokens[at]!.word) || g.tens.has(tokens[at]!.word))) at++;
    return at > i && at < tokens.length && g.hundred.test(tokens[at]!.word);
  };
  for (const [i, { word }] of tokens.entries()) {
    const [unit, teen, ten, scale] = [g.units.get(word), g.teens.get(word), g.tens.get(word), g.scales.get(word)];
    if (word === g.and) {
      const joins = isFrench ? last === 'tens' && /^(?:un|onze)$/.test(tokens[i + 1]?.word ?? '') : last === 'hundred' || last === 'scale';
      if (!joins) flush();
    } else if (word === 'a') {
      flush();
      add(i, 1, 'unit');
    } else if (unit !== undefined) {
      const fits = last === 'none' || last === 'scale' || (last === 'hundred' && !beginsHundreds(i)) || last === 'tens' || (isFrench && last === 'teen' && small % 20 === 10 && unit > 6);
      if (!fits) flush();
      add(i, unit, 'unit');
    } else if (teen !== undefined) {
      // soixante-dix, quatre-vingt-quinze
      const fits = last === 'none' || last === 'scale' || (last === 'hundred' && !beginsHundreds(i)) || (isFrench && last === 'tens' && (small % 100 === 60 || small % 100 === 80));
      if (!fits) flush();
      add(i, teen, 'teen');
    } else if (ten !== undefined) {
      if (isFrench && last === 'unit' && small % 100 === 4 && ten === 20) add(i, 76, 'tens');
      else {
        if (!(last === 'none' || last === 'scale' || (last === 'hundred' && !beginsHundreds(i)))) flush();
        add(i, ten, 'tens');
      }
    } else if (scale !== undefined) {
      if (small === 0 && !(isFrench && large === 0)) flush();
      else {
        const times = small || 1;
        if (start === -1) start = i;
        [large, small, end, last] = [large + times * scale, 0, i, 'scale'];
      }
    } else if (small > 0 && small < 100 && last !== 'hundred') {
      [small, end, last] = [small * 100, i, 'hundred'];
    } else if (isFrench && word === 'cent' && last === 'scale') {
      // deux mille cent
      add(i, 100, 'hundred');
    } else {
      // "a few hundred" and one cent are no numbers; cent vingt is one
      flush();
      const next = tokens[i + 1]?.word ?? '';
      // cent mille is one, too
      if (isFrench && word === 'cent' && (g.units.has(next) || g.teens.has(next) || g.tens.has(next) || g.scales.has(next))) add(i, 100, 'hundred');
    }
  }
  flush();
  // "six cents" is money in English
  return pieces.filter((p) => p.value >= FROM && !(isFrench && p.value === 600));
}

const TOKEN = /\p{L}+/gu;
const piecesOfRun = (run: string, g: Grammar): Piece[] =>
  piecesOf([...run.matchAll(TOKEN)].map((m): Token => ({ word: m[0].toLowerCase(), from: m.index, to: m.index + m[0].length })), g);
const inDigits = (text: string, g: Grammar): string =>
  text.replace(g.run, (run) => {
    const pieces = piecesOfRun(run, g);
    return pieces.map((p, i) => `${run.slice(pieces[i - 1]?.to ?? 0, p.from)}${p.value}`).join('') + run.slice(pieces.at(-1)?.to ?? 0);
  });

// ---- German: one word ----

const GERMAN: ReadonlyMap<string, number> = new Map([
  ...numbered('ein zwei drei vier fünf sechs sieben acht neun zehn elf zwölf dreizehn vierzehn fünfzehn sechzehn siebzehn achtzehn neunzehn', 1),
  ...numbered('zwanzig dreißig vierzig fünfzig sechzig siebzig achtzig neunzig', 20, 10),
  ['eins', 1],
  ['dreissig', 30],
]);
const G_UNIT = 'ein|zwei|drei|vier|fünf|sechs|sieben|acht|neun';
const G_TENS = 'zwanzig|drei(?:ß|ss)ig|vierzig|fünfzig|sechzig|siebzig|achtzig|neunzig';
const G_SMALL = 'eins|elf|zwölf|(?:drei|vier|fünf|sech|sieb|acht|neun)?zehn';
const below100 = (n: number) => `(?:(?:(?<one${n}>${G_UNIT})und)?(?<ten${n}>${G_TENS})|(?<small${n}>${G_SMALL}|${G_UNIT}))`;
const below1000 = (n: number) => `(?:(?<hundreds${n}>(?:${G_UNIT})?hundert)(?:und)?${below100(n)}?|${below100(n + 1)})`;
/** Also at the start of a word: dreißigtägig, zwanzigmal. In "3 Tausend" the word belongs to the digits. */
const G_NUMBER = new RegExp(`(?<!\\p{L})(?<!\\d[\\s\\u00a0\\u202f-]?(?=hundert|tausend))(?:(?<thousands>(?:${below1000(1)})?tausend)(?:und)?)?(?:${below1000(3)})?(?=(?<end>mal|fach|malig|stündig|tägig|wöchig|monatig|prozentig)?(?<rest>\\p{L}*))`, 'giu');

/** What a German number word says, and whether an ending is stuck to it (zwanzigmal); null for a word that is no number from 13 on. */
function germanValue(all: string, g: Record<string, string | undefined>): number | null {
  if (all === '' || (g.end === undefined ? g.rest !== '' : g.rest!.length > 3)) return null;
  const of = (word: string | undefined): number => (word === undefined ? 0 : (GERMAN.get(word.toLowerCase()) ?? 0));
  const hundreds = (word: string | undefined): number => (word === undefined ? 0 : (of(word.slice(0, -'hundert'.length)) || 1) * 100);
  const part = (n: number): number => hundreds(g[`hundreds${n}`]) + [n, n + 1].reduce((sum, i) => sum + of(g[`one${i}`]) + of(g[`ten${i}`]) + of(g[`small${i}`]), 0);
  const value = (g.thousands === undefined ? 0 : (part(1) || 1) * 1000) + part(3);
  return value < FROM ? null : value;
}

function germanInDigits(text: string): string {
  return text.replace(G_NUMBER, (all: string, ...rest: unknown[]) => {
    const g = rest.at(-1) as Record<string, string | undefined>;
    const value = germanValue(all, g);
    return value === null ? all : `${value}${g.end === undefined ? '' : ' '}`;
  });
}

/** A number in words, and where it stands in its text. */
export interface SpelledNumber extends Piece {
  language: 'en' | 'fr' | 'de';
}

/** The numbers from 13 on that a text says in words, in its order. */
export function spelledNumbers(text: string): SpelledNumber[] {
  const beside = ([[ENGLISH, 'en'], [FRENCH, 'fr']] as const).flatMap(([g, language]) =>
    [...text.matchAll(g.run)].flatMap((run) => piecesOfRun(run[0], g).map((p) => ({ from: run.index + p.from, to: run.index + p.to, value: p.value, language }))),
  );
  const german = [...text.matchAll(G_NUMBER)].flatMap((m): SpelledNumber[] => {
    const value = germanValue(m[0], m.groups ?? {});
    return value === null ? [] : [{ from: m.index, to: m.index + m[0].length, value, language: 'de' }];
  });
  // "six" and "dix" are words of two languages: what stands at a place already is not said twice
  let end = 0;
  return [...beside, ...german]
    .toSorted((a, b) => a.from - b.from || b.to - a.to)
    .filter((p) => {
      const isFree = p.from >= end;
      end = Math.max(end, p.to);
      return isFree;
    });
}

/** The text with its numbers from 13 on in digits. Everything else stays as it is. */
export const spelledInDigits = (text: string): string => germanInDigits(inDigits(inDigits(text, ENGLISH), FRENCH));
