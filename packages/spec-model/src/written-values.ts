/**
 * SOU-3: the values of a text (a limit, a time, a day, a share), each with where it stands and how it is written. "5,000 euros",
 * "EUR 5.000", "five thousand euros" and "EUR 5k" are one value, and so are "two weeks" and "14 days"; "5,000 rows" is another.
 * `written-as.ts` writes one value in the way of another, and `value-places.ts` finds a value in a whole document.
 *
 * - An amount is kept in the smallest unit of what it measures (seconds, kilobytes), with its unit's kind: `key` is both.
 * - Without a unit an amount has the words behind it (`counted`: what is counted), by their stems.
 * - A unit stands once in a list or a range ("14, 28 or 60 days", "EUR 5,000 to 10,000"): each of its numbers has it.
 * - What only looks like a value is none: the id of a requirement or an item, a version, an address, a heading's number, a phase.
 *
 * Every position is in UTF-16 code units of the text as it was given. Pure and browser-safe.
 */
import { spelledNumbers } from './spelled-numbers.ts';
import { cjkNumbers } from './written-numbers.ts';

export type ValueLanguage = 'en' | 'de' | 'fr' | 'cjk';

/** How the digits of a number are written. */
export interface DigitsForm {
  as: 'digits';
  /** Between the thousands; '' for none ("5000"); null when the number is too small to show it. */
  thousands: string | null;
  /** Before the decimals; null when there are none. */
  decimal: '.' | ',' | null;
  decimals: number;
  /** The word or letter of a multiplier behind it, with the space before it: "k", " Mio."; '' without one. */
  scale: string;
  times: number;
  /** Two digits between the thousands, as in India: 1,00,000. */
  lakh?: true;
}
export interface WordsForm {
  as: 'words';
  language: 'en' | 'de' | 'fr' | 'cjk';
}
export interface DateForm {
  as: 'date';
  how: 'iso' | 'dots' | 'day_month' | 'month_day' | 'cjk';
  language: ValueLanguage;
  hasYear: boolean;
  written: string;
}
export interface ClockForm {
  as: 'clock';
  how: '24' | 'ampm' | 'uhr';
  written: string;
}

export interface WrittenValue {
  /** The whole value with its currency or unit. */
  from: number;
  to: number;
  written: string;
  /** Its number alone. */
  number: { from: number; to: number };
  /** In the smallest unit of its kind; a day as yyyymmdd (without a year as mmdd), a time of the clock in minutes. */
  amount: number;
  /** What it measures: a currency, `s`, `months`, `workdays`, `%`, `KB`, `date`, `day`, `clock`; '' for a plain number. */
  unit: string;
  /** How many of the smallest unit the unit that is written has ("weeks": 604800). */
  times: number;
  /** The unit stands with another number of the list. */
  shared: boolean;
  /** Without a unit: the stems of the words behind it. */
  counted: string[];
  /** It stands alone, as in a cell of a table or behind "=". */
  alone: boolean;
  form: DigitsForm | WordsForm | DateForm | ClockForm;
}

/** What two values are compared by. */
export const valueKey = (v: Pick<WrittenValue, 'amount' | 'unit'>): string => `${Number(v.amount.toPrecision(12))} ${v.unit}`;

// ── units ───────────────────────────────────────────────────────────────────

export interface Unit {
  kind: string;
  times: number;
}
const units = (kind: string, times: number, names: string): Array<[string, Unit]> => names.split('|').map((n) => [n, { kind, times }]);
export const DAY = 86_400;
const BEHIND: ReadonlyMap<string, Unit> = new Map([
  ...units('s', 0.001, 'ms|millisecond|milliseconds|millisekunde|millisekunden|milliseconde|millisecondes'),
  ...units('s', 1, 's|sec|secs|sec.|second|seconds|sek|sek.|sekunde|sekunden|seconde|secondes|秒|秒間'),
  ...units('s', 60, 'min|mins|min.|minute|minutes|minuten|分|分間|分钟|分鐘'),
  ...units('s', 3600, 'h|hr|hrs|hour|hours|std|std.|stunde|stunden|heure|heures|時間|小时|小時'),
  ...units('s', DAY, 'day|days|calendar day|calendar days|tag|tage|tagen|tages|kalendertag|kalendertage|kalendertagen|jour|jours|日|日間|天'),
  ...units('s', 7 * DAY, 'week|weeks|woche|wochen|semaine|semaines|週間|周|週'),
  ...units('workdays', 1, 'working day|working days|business day|business days|work day|work days|workday|workdays|arbeitstag|arbeitstage|arbeitstagen|werktag|werktage|werktagen|jour ouvré|jours ouvrés|jour ouvrable|jours ouvrables|営業日|工作日'),
  ...units('months', 1, 'month|months|monat|monate|monaten|monats|mois|ヶ月|か月|カ月|個月|个月'),
  ...units('months', 12, 'year|years|jahr|jahre|jahren|jahres|an|ans|année|années|年間|年'),
  ...units('KB', 1, 'kb|kib'),
  ...units('KB', 1024, 'mb|mib'),
  ...units('KB', 1024 ** 2, 'gb|gib'),
  ...units('KB', 1024 ** 3, 'tb|tib'),
  ...units('%', 1, '%|％|percent|per cent|prozent|pour cent|v. h.|v.h.|パーセント|百分比'),
  ...units('mm', 1, 'mm'),
  ...units('mm', 10, 'cm'),
  ...units('mm', 1000, 'm|metre|metres|meter|meters|metern|mètre|mètres'),
  ...units('mm', 1_000_000, 'km|kilometre|kilometres|kilometer|kilometers|kilomètre|kilomètres'),
  ...units('g', 1, 'g|gram|grams|gramm'),
  ...units('g', 1000, 'kg|kilo|kilos|kilogram|kilograms|kilogramm'),
  ...units('°C', 1, '°c|°'),
  ...units('°F', 1, '°f'),
  ...units('px', 1, 'px|pixel|pixels'),
  ...units('kWh', 1, 'kwh'),
  ...units('EUR', 1, '€|eur|euro|euros|ユーロ|欧元'),
  ...units('USD', 1, '$|us$|usd|us dollar|us dollars|dollar|dollars|ドル|美元'),
  ...units('GBP', 1, '£|gbp|pounds|pound|pfund'),
  ...units('CHF', 1, 'chf|franken|sfr|sfr.'),
  ...units('JPY', 1, '¥|jpy|yen|円'),
  ...units('CNY', 1, 'cny|rmb|yuan|元'),
  ...units('INR', 1, '₹|inr|rs|rs.|rupee|rupees|rupien'),
  ...units('PLN', 1, 'zł|pln|zloty'),
  // SEK, and not the "sek" of seconds, is told apart by its capitals
  ...units('NOK', 1, 'nok'),
  ...units('DKK', 1, 'dkk'),
  ...units('CZK', 1, 'czk|kč'),
  ...units('AUD', 1, 'aud'),
  ...units('CAD', 1, 'cad'),
]);
/** The words and signs of a unit behind a number, with how many of its smallest unit each has: "week" 604800. */
export const unitNames = (kind: string): Array<{ name: string; times: number }> => [...BEHIND].filter(([, u]) => u.kind === kind).map(([name, u]) => ({ name, times: u.times }));
const CURRENCIES: ReadonlySet<string> = new Set(['EUR', 'USD', 'GBP', 'CHF', 'JPY', 'CNY', 'INR', 'PLN', 'SEK', 'NOK', 'DKK', 'CZK', 'AUD', 'CAD']);
export const isMoney = (unit: string): boolean => CURRENCIES.has(unit);

const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const byLength = (names: Iterable<string>) => [...names].sort((a, b) => b.length - a.length).map((n) => escaped(n).replace(/ /g, '[ \\u00a0\\u202f-]')).join('|');
const isUnspaced = (name: string) => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(name);
const SPACE = '[ \\t\\u00a0\\u202f\\u2009]';
/** A unit right behind a number: "14 days", "14-day", "14-tägig" is the day of a German ending. */
const UNIT_BEHIND = new RegExp(`^(${SPACE}?[-\\u2010\\u2011]?)(?:(${byLength([...BEHIND.keys()].filter(isUnspaced))})|(${byLength([...BEHIND.keys()].filter((n) => !isUnspaced(n)))})(?![\\p{L}\\p{N}_]))`, 'iu');
const GERMAN_ENDING = new RegExp(`^${SPACE}?-?(sekündig|minütig|stündig|tägig|wöchig|monatig|jährig|prozentig)(?:e[nmrs]?)?(?!\\p{L})`, 'iu');
const ENDINGS: Readonly<Record<string, Unit>> = {
  sekündig: { kind: 's', times: 1 }, minütig: { kind: 's', times: 60 }, stündig: { kind: 's', times: 3600 }, tägig: { kind: 's', times: DAY }, wöchig: { kind: 's', times: 7 * DAY },
  monatig: { kind: 'months', times: 1 }, jährig: { kind: 'months', times: 12 }, prozentig: { kind: '%', times: 1 },
};
const MONEY_BEFORE = new RegExp(`(?:(€|us\\$|\\$|£|¥|₹)${SPACE}?|(?<![\\p{L}\\p{N}_])(EUR|USD|GBP|CHF|JPY|CNY|RMB|INR|PLN|SEK|NOK|DKK|CZK|AUD|CAD|Rs\\.?|euros?)${SPACE}?)$`, 'iu');

// ── numbers ─────────────────────────────────────────────────────────────────

const G = '[,.\\u0027\\u2019\\u00a0\\u202f\\u2009 _]';
const DIGITS = new RegExp(`(?:(?<![\\p{L}\\p{N}_])|(?<=(?<![\\p{L}\\p{N}_])(?:EUR|USD|GBP|CHF)))(?<![\\p{L}_][-\\u2010\\u2011])(?<!\\d[.,])(?:(\\d{1,2}(?:,\\d{2})+,\\d{3})|(\\d{1,3})(${G})(\\d{3})((?:\\3\\d{3})*)|(\\d+))(?:([.,])(\\d+))?(?![\\d])`, 'gu');
/** A multiplier behind a number. A single letter only right behind it, or with a currency beside it. */
const SCALE = new RegExp(`^(${SPACE}?)(hundred|hundert|thousand|tausend|tsd\\.|tsd|mille|millions?|millionen|mio\\.|mio|mn|billions?|milliarden?|milliards?|mrd\\.|mrd|bn|lakhs?|crores?|k(?![\\p{L}\\p{N}]))(?![\\p{L}])`, 'iu');
const TIMES: ReadonlyArray<readonly [RegExp, number]> = [
  [/^hund/i, 100],
  [/^(?:thousand|tausend|tsd|mille|k)/i, 1e3],
  [/^(?:millio|mio|mn)/i, 1e6],
  [/^(?:billion|milliard|mrd|bn)/i, 1e9],
  [/^lakh/i, 1e5],
  [/^crore/i, 1e7],
];

type SmallNumber = { value: number; language: 'en' | 'de' | 'fr' };
const small = (language: SmallNumber['language'], from: number, words: string) => words.split(' ').map((w, i): [string, SmallNumber] => [w, { value: from + i, language }]);
const SMALL: ReadonlyMap<string, SmallNumber> = new Map([
  // "six" is a French word, too: the last one here counts, and their values are the same
  ...small('fr', 2, 'deux trois quatre cinq six sept huit neuf dix onze douze'),
  ...small('de', 2, 'zwei drei vier fünf sechs sieben acht neun zehn elf zwölf'),
  ...small('en', 1, 'one two three four five six seven eight nine ten eleven twelve'),
]);
const SMALL_WORD = new RegExp(`(?<![\\p{L}\\p{N}_])(?<![\\p{L}]-)(${[...SMALL.keys()].join('|')})(?![\\p{L}\\p{N}_])`, 'giu');
/** An article is a number only right before a time: "one day", "einem Tag", "un mois". */
const ARTICLE = /(?<![\p{L}\p{N}_])(ein(?:e[nmrs]?)?|une?)(?=\s(?:sekunde|minute|stunde|tag|woche|monat|jahr|arbeitstag|werktag|seconde|heure|jour|semaine|mois|an(?!\p{L})|année|million|milliarde?))/giu;
/** A hundred in French stands alone; in English it is money. */
const FRENCH_HUNDRED = /(?<![\p{L}\p{N}_])(?<!\p{N}\s)cent(?=\s(?:secondes|minutes|heures|jours|semaines|mois|ans|années|euros|personnes|lignes|fois)(?!\p{L}))/giu;
/** German words made of a number and a time: zweiwöchig, dreitägig, fünfjährig. */
const GERMAN_JOINED = /(?<![\p{L}\p{N}_-])(ein|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|elf|zwölf)(?=(?:sekündig|minütig|stündig|tägig|wöchig|monatig|jährig|prozentig)(?:e[nmrs]?)?(?!\p{L}))/giu;

// ── days and times ──────────────────────────────────────────────────────────

const MONTHS: ReadonlyArray<{ en: string; de: string; fr: string; short: string }> = [
  { en: 'January', de: 'Januar', fr: 'janvier', short: 'jan|jänner|janv' },
  { en: 'February', de: 'Februar', fr: 'février', short: 'feb|févr|fevrier' },
  { en: 'March', de: 'März', fr: 'mars', short: 'mar|mär|maerz' },
  { en: 'April', de: 'April', fr: 'avril', short: 'apr|avr' },
  { en: 'May', de: 'Mai', fr: 'mai', short: 'may' },
  { en: 'June', de: 'Juni', fr: 'juin', short: 'jun' },
  { en: 'July', de: 'Juli', fr: 'juillet', short: 'jul|juil' },
  { en: 'August', de: 'August', fr: 'août', short: 'aug|aout' },
  { en: 'September', de: 'September', fr: 'septembre', short: 'sept|sep' },
  { en: 'October', de: 'Oktober', fr: 'octobre', short: 'oct|okt' },
  { en: 'November', de: 'November', fr: 'novembre', short: 'nov' },
  { en: 'December', de: 'Dezember', fr: 'décembre', short: 'dec|dez|déc|decembre' },
];
const monthNames = MONTHS.map((m) => [...new Set([m.en, m.de, m.fr, ...m.short.split('|')].map((n) => n.toLowerCase()))].sort((a, b) => b.length - a.length));
const MONTH = [...monthNames.flat()].sort((a, b) => b.length - a.length).join('|');
const monthOf = (name: string): number => monthNames.findIndex((names) => names.includes(name.toLowerCase())) + 1;
const languageOfMonth = (name: string): ValueLanguage => {
  const m = MONTHS[monthOf(name) - 1]!;
  const low = name.toLowerCase();
  if (low === m.en.toLowerCase()) return 'en';
  if (low === m.de.toLowerCase() || /^(?:mär|dez|okt|jänner|maerz)/.test(low)) return 'de';
  if (low === m.fr.toLowerCase() || /^(?:janv|févr|fevr|avr|juil|déc|aout)/.test(low)) return 'fr';
  return 'en';
};
export const monthNameIn = (month: number, language: ValueLanguage): string => MONTHS[month - 1]![language === 'cjk' ? 'en' : language];
const DATES: ReadonlyArray<{ how: DateForm['how']; find: RegExp }> = [
  { how: 'iso', find: /(?<![\p{L}\p{N}_-])(?<y>\d{4})-(?<m>\d{2})-(?<d>\d{2})(?![\d-])/gu },
  { how: 'cjk', find: /(?:(?<y>\d{4})\s?年\s?)?(?<!\d)(?<m>\d{1,2})\s?月\s?(?<d>\d{1,2})\s?[日号號]/gu },
  { how: 'dots', find: /(?<![\p{L}\p{N}_.])(?<d>\d{1,2})\.\s?(?<m>\d{1,2})\.(?:\s?(?<y>\d{4}))?(?![\d.])/gu },
  { how: 'day_month', find: new RegExp(`(?<![\\p{L}\\p{N}_])(?<d>\\d{1,2})(?:st|nd|rd|th|er|\\.)?(?:\\sof)?\\s(?<n>${MONTH})(?!\\p{L})\\.?(?:,?\\s(?<y>\\d{4})(?!\\d))?`, 'giu') },
  { how: 'month_day', find: new RegExp(`(?<![\\p{L}\\p{N}_])(?<n>${MONTH})(?!\\p{L})\\.?\\s(?<d>\\d{1,2})(?:st|nd|rd|th)?(?![\\d:])(?:,?\\s(?<y>\\d{4})(?!\\d))?`, 'giu') },
];
const CLOCKS: ReadonlyArray<{ how: ClockForm['how']; find: RegExp }> = [
  { how: 'ampm', find: /(?<![\p{L}\p{N}_:.,])(?<h>\d{1,2})(?:[:.](?<m>[0-5]\d))?\s?(?<half>[ap])\.?\s?m(?![\p{L}\p{N}])\.?/giu },
  { how: '24', find: /(?<![\p{L}\p{N}_:.,-])(?<h>[01]?\d|2[0-4]):(?<m>[0-5]\d)(?::00)?(?:\s(?:Uhr|h)(?!\p{L}))?(?![\d:])/giu },
  { how: 'uhr', find: /(?<![\p{L}\p{N}_:.,-])(?<h>[01]?\d|2[0-4])(?:\s?Uhr(?!\p{L})(?:\s(?<m>[0-5]\d)(?!\d))?|\s?h\s?(?<n>[0-5]\d)(?!\d))/giu },
];

// ── what is no value ────────────────────────────────────────────────────────

const NO_VALUES: readonly RegExp[] = [
  /\bhttps?:\/\/[^\s)>\]]+/giu,
  /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu,
  // the id of a requirement, a test, an item: REQ-CART-003.2, INV-31, APR-T-12
  /(?<![\p{L}\p{N}_-])[A-Z][A-Z0-9]*(?:-[A-Z0-9]+){0,9}-\d+(?:\.\d+)*(?![\p{L}\p{N}_])/gu,
  /(?<![\p{L}\p{N}_])(?:ISO|IEC|DIN|EN|RFC|IEEE)[ -]\d+(?:[-:]\d+)*(?![\p{L}\p{N}_])/gu,
  // the number of a criterion or a section: 002.1, 3.1.4
  /(?<![\p{L}\p{N}_.,:])(?<!\d\s?h\s)(?<!\d[\s\u00a0\u202f\u2009'’])0\d+(?:\.\d+)?(?![\p{L}\p{N}_:]|[.,]\d)/gu,
  /(?<![\p{L}\p{N}_.,])(?!\d{1,3}(?:\.\d{3}){2,}(?!\d)|\d{1,2}\.\d{1,2}\.\d{4}(?!\d))\d+(?:\.\d+){2,}(?![\p{L}\p{N}_])/gu,
  /(?<![\p{L}\p{N}_])v\d+(?:\.\d+)*(?![\p{L}\p{N}_])/giu,
  /#\d+(?![\p{L}\p{N}_])/gu,
  /\b24\/7\b/gu,
  // half a million is no million
  /\b(?:half|quarter of) an? (?:hundred|thousand|million|billion|day|hour|year)\b/giu,
  /\+\d{1,3}[\d\s/()-]{6,}\d/gu,
  /(?<![\p{L}\p{N}])[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?![\p{L}\p{N}])/giu,
];
/** A word that a number names, and does not count: Phase 2, Table 14, Release 12, since 2026. */
const LABEL = /(?<![\p{L}\p{N}])(?:phase|step|stage|sprint|release|version|section|chapter|paragraph|clause|article|figure|fig\.|table|page|appendix|annex|line|row|level|tier|part|no\.|nr\.|number|port|error|http|status|code|schritt|kapitel|abschnitt|absatz|artikel|abbildung|abb\.|tabelle|seite|anhang|zeile|stufe|teil|nummer|étape|chapitre|figure|tableau|annexe|ligne|niveau|partie|numéro|n°)\s$/iu;
/** The same where nothing is counted behind the number: open point 3, but "at this point 3 members wait". */
const LABEL_ALONE = /(?<![\p{L}\p{N}_-])(?:point|question|decision|requirement|criterion|criteria|decisions|(?:open|offenen?|offener?) (?:points|questions|punkten?|fragen?)|punkt|frage|entscheidung(?:en)?|anforderung|kriterium|kriterien|(?:points?|questions?) ouverte?s?|décisions?|exigence|critères?)\s$/iu;
const BEFORE_YEAR = /(?<![\p{L}\p{N}])(?:in|since|from|until|till|by|of|year|im|seit|ab|bis|von|jahr|en|depuis|de|année|©|\(c\))\s$/iu;
/** Between two numbers of one list or range: the unit of the one is the unit of the other. */
const JOINS = /^\s?(?:,|;|[-–—/~〜～]|(?:,\s)?(?:and|or|to|up to|but|und|oder|bis|bis zu|et|ou|à|jusqu['’]à|から|または|和|至|到)(?:\s(?:up to|below|above|under|over|at most|bis zu|unter|über|höchstens|jusqu['’]à))?)\s?$/iu;

const FILLER = '\u0000';

/** The units that words name without a number: "Limit (EUR)", "payment term in days". A sign or a single letter alone names none but of money and percent. */
export function unitsNamed(text: string): Unit[] {
  const out = new Map<string, Unit>();
  const words = text.toLowerCase().match(/[€$£¥₹%]|[\p{L}°][\p{L}\p{M}.]*(?: (?:days?|ouvrés?|ouvrables?|cent))?/gu) ?? [];
  for (const said of words) {
    for (const word of [said, ...said.split(' ')]) {
      const unit = BEHIND.get(word) ?? BEHIND.get(word.replace(/\.$/, ''));
      if (!unit || (word.length < 3 && !isMoney(unit.kind) && unit.kind !== '%') || (word === 'sec' || word === 'mio')) continue;
      out.set(`${unit.kind} ${unit.times}`, unit);
      break;
    }
  }
  return [...out.values()];
}

// ── words behind a number ───────────────────────────────────────────────────

const NO_NOUN = new Set('above below under over only exactly bis unter über ab höchstens mindestens jusqu jusqu\'à à a an and are as at be been before by can each every for from if in is it may more most must no not of off on once one or per shall than that the then they this times to until up when which will with within und oder der die das den dem des ein eine einen im in je mit nach nicht ohne pro sind soll sollen ist mal muss müssen kann vor von wenn wird zu und et ou le la les un une des du de par est sont doit peut dans fois au aux'.split(' '));
/** The stem of a word, so that "attempts" and "attempt", "Versuche" and "Versuchen" are one. */
export const stemOf = (word: string): string => {
  const w = word.normalize('NFC').toLowerCase();
  if (w.length <= 3) return w;
  return w.replace(/ies$/, 'y').replace(/(?:es|en|ern|er|s|e|n)$/, (end) => (w.length - end.length >= 3 ? '' : end));
};
function countedBehind(rest: string): string[] {
  const out: string[] = [];
  const words = /^[ \t\u00a0\u202f\u2009-]?((?:[\p{L}][\p{L}\p{M}'’]*[ \t\u00a0-]?){1,4})/u.exec(rest)?.[1] ?? '';
  // "sign-in" is one word
  for (const word of words.split(/[^\p{L}\p{M}'’-]+|(?<!\p{L})-|-(?!\p{L})/u)) {
    if (word === '') continue;
    if (NO_NOUN.has(word.toLowerCase())) break;
    out.push(stemOf(word));
    if (out.length === 3) break;
  }
  return out;
}

// ── finding ─────────────────────────────────────────────────────────────────

/** The digits, the thousands and the decimals of a number as it is written. */
function readDigits(m: RegExpExecArray | RegExpMatchArray): { value: number; form: DigitsForm; length: number } {
  const [, lakh, first, separator, group, more, plain, mark, behind] = m;
  if (lakh !== undefined) return { value: Number(`${lakh.replaceAll(',', '')}${behind ? `.${behind}` : ''}`), form: { as: 'digits', thousands: ',', decimal: behind ? '.' : null, decimals: behind?.length ?? 0, scale: '', times: 1, lakh: true }, length: m[0].length };
  const digits = (value: number, thousands: string | null, decimal: '.' | ',' | null, decimals: number): { value: number; form: DigitsForm; length: number } => ({ value, form: { as: 'digits', thousands, decimal, decimals, scale: '', times: 1 }, length: m[0].length });
  if (separator !== undefined) {
    const whole = `${first}${group}${more!.replace(/\D/g, '')}`;
    // 0.125 is a part of one, and 1.500 is fifteen hundred: as rule-numbers.ts reads them
    if (first === '0' && (separator === '.' || separator === ',') && more === '') return digits(Number(`0.${group}`), null, separator, 3);
    if (behind !== undefined && mark === separator) return digits(Number(whole + behind), '', null, 0);
    return digits(Number(`${whole}${behind ? `.${behind}` : ''}`), separator, behind ? (mark as '.' | ',') : null, behind?.length ?? 0);
  }
  const value = Number(`${plain}${behind ? `.${behind}` : ''}`);
  return digits(value, plain!.length > 3 ? '' : null, behind ? (mark as '.' | ',') : null, behind?.length ?? 0);
}

type Bare = Omit<WrittenValue, 'written' | 'counted' | 'alone' | 'shared'>;

/** The values of a text in its order. */
export function valuesIn(given: string): WrittenValue[] {
  if (!/[\p{N}一二三四五六七八九十百千万]|\p{L}{3}/u.test(given)) return [];
  // the wide digits and signs of a Chinese or Japanese keyboard, sign for sign
  let text = given.replace(/[０-９．，％：]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  /** Takes what stands there out of the text, all of one search at once: a line of a megabyte is not written again for each. In order, and none over another. */
  const hide = (taken: ReadonlyArray<{ from: number; to: number }>) => {
    if (taken.length === 0) return;
    let rest = 0;
    const pieces: string[] = [];
    for (const { from, to } of taken) {
      pieces.push(text.slice(rest, from), FILLER.repeat(to - from));
      rest = to;
    }
    text = pieces.join('') + text.slice(rest);
  };
  for (const none of NO_VALUES) hide(Array.from(text.matchAll(none), (m) => ({ from: m.index, to: m.index + m[0].length })));
  const found: Bare[] = [];

  for (const { how, find } of DATES) {
    const taken: Array<{ from: number; to: number }> = [];
    for (const m of text.matchAll(find)) {
      const g = m.groups!;
      const [month, day] = [g.n === undefined ? Number(g.m) : monthOf(g.n), Number(g.d)];
      if (month < 1 || month > 12 || day < 1 || day > 31) continue;
      const year = g.y === undefined ? null : Number(g.y);
      const at = { from: m.index, to: m.index + m[0].length };
      found.push({ ...at, number: at, amount: (year ?? 0) * 10_000 + month * 100 + day, unit: year === null ? 'day' : 'date', times: 1, form: { as: 'date', how, language: g.n ? languageOfMonth(g.n) : how === 'cjk' ? 'cjk' : how === 'dots' ? 'de' : 'en', hasYear: year !== null, written: m[0] } });
      taken.push(at);
    }
    hide(taken);
  }
  for (const { how, find } of CLOCKS) {
    const taken: Array<{ from: number; to: number }> = [];
    for (const m of text.matchAll(find)) {
      const g = m.groups!;
      const [said, minutes] = [Number(g.h), Number(g.m ?? g.n ?? 0)];
      if (how === 'ampm' && (said < 1 || said > 12)) continue;
      const hour = how === 'ampm' ? (said % 12) + (g.half!.toLowerCase() === 'p' ? 12 : 0) : said;
      const at = { from: m.index, to: m.index + m[0].length };
      found.push({ ...at, number: at, amount: hour * 60 + minutes, unit: 'clock', times: 1, form: { as: 'clock', how, written: m[0] } });
      taken.push(at);
    }
    hide(taken);
  }

  interface Amount {
    from: number;
    to: number;
    value: number;
    form: DigitsForm | WordsForm;
  }
  const amounts: Amount[] = [];
  /** 1 where a number stands already. */
  const places = new Uint8Array(text.length);
  const add = (amount: Amount) => {
    if (places.subarray(amount.from, amount.to).includes(1)) return;
    places.fill(1, amount.from, amount.to);
    amounts.push(amount);
  };
  const words = (from: number, to: number, value: number, language: WordsForm['language']) => add({ from, to, value, form: { as: 'words', language } });
  for (const n of cjkNumbers(text)) words(n.from, n.to, n.value, 'cjk');
  for (const m of text.matchAll(DIGITS)) {
    const { value, form, length } = readDigits(m);
    add({ from: m.index, to: m.index + length, value, form });
  }
  for (const n of spelledNumbers(text)) words(n.from, n.to, n.value, n.language);
  for (const m of text.matchAll(SMALL_WORD)) {
    const { value, language } = SMALL.get(m[1]!.toLowerCase())!;
    words(m.index, m.index + m[0].length, value, language);
  }
  for (const m of text.matchAll(ARTICLE)) words(m.index, m.index + m[0].length, 1, /^u/i.test(m[0]) ? 'fr' : 'de');
  for (const m of text.matchAll(FRENCH_HUNDRED)) words(m.index, m.index + m[0].length, 100, 'fr');
  for (const m of text.matchAll(GERMAN_JOINED)) words(m.index, m.index + m[0].length, SMALL.get(m[1]!.toLowerCase())?.value ?? 1, 'de');

  /** The end of the last number that is a name: "open points 1, 2 and 3" names three of them. */
  let named = -1;
  for (const a of amounts.toSorted((x, y) => x.from - y.from)) {
    let { from, to, value, form } = a;
    const before = MONEY_BEFORE.exec(text.slice(Math.max(0, from - 8), from));
    const scale = SCALE.exec(text.slice(to, to + 14));
    if (scale && (scale[2]!.length > 1 || (form.as === 'digits' && (scale[1] === '' || before)))) {
      const times = TIMES.find(([find]) => find.test(scale[2]!))![1];
      value = Number((value * times).toPrecision(12));
      if (form.as === 'digits') form = { ...form, scale: scale[0], times };
      to += scale[0].length;
    }
    // 5.000,- Euro
    const none = form.as === 'digits' && form.decimal === null && form.scale === '' ? /^[.,][-–—]{1,2}(?=\s|$)/.exec(text.slice(to, to + 4)) : null;
    if (none && form.as === 'digits') {
      form = { ...form, scale: none[0] };
      to += none[0].length;
    }
    const rest = text.slice(to, to + 80);
    const behind = UNIT_BEHIND.exec(rest);
    const ending = GERMAN_ENDING.exec(rest);
    let unit = ending ? ENDINGS[ending[1]!.toLowerCase()]! : behind ? BEHIND.get((behind[2] ?? behind[3])!.toLowerCase().replace(/[\u00a0\u202f-]/g, ' '))! : null;
    // SEK 500 and 30 sek; "5 an" is no year, and "14 S" no second
    if (behind?.[3] && /^(?:an|h|s|rs|m|g)$/i.test(behind[3]) && behind[3] !== behind[3].toLowerCase()) unit = null;
    if (behind?.[3] === 'SEK') unit = { kind: 'SEK', times: 1 };
    let start = from;
    let end = to;
    if (before) {
      unit = BEHIND.get((before[1] ?? before[2])!.toLowerCase())!;
      if (/^sek$/i.test(before[2] ?? '')) unit = { kind: 'SEK', times: 1 };
      start = from - before[0].length;
    } else if (unit) end = to + (ending ?? behind)![0].length;
    // "3D", "5x5": a letter that is stuck to the digits and is no unit makes a name of it
    if (!unit && form.as === 'digits' && /^[\p{L}_]/u.test(rest) && !/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(rest)) continue;
    if (!unit) {
      const head = text.slice(Math.max(0, from - 14), from);
      if (LABEL.test(head) || (countedBehind(rest).length === 0 && (LABEL_ALONE.test(text.slice(Math.max(0, from - 24), from)) || (named !== -1 && JOINS.test(text.slice(named, from)))))) {
        named = to;
        continue;
      }
      if (form.as === 'digits' && form.thousands === '' && value >= 1900 && value < 2100 && (BEFORE_YEAR.test(head) || countedBehind(rest).length === 0) && !/[=:|]\s?$/.test(head)) continue;
    }
    // a minus sign, not the dash of a range
    const minus = /(?:^|(?<!\p{N})\s|[(=:|])([-−–])$/u.exec(text.slice(Math.max(0, start - 3), start));
    if (minus) start -= 1;
    found.push({ from: start, to: end, number: { from, to }, amount: Number(((minus ? -1 : 1) * value * (unit?.times ?? 1)).toPrecision(12)), unit: unit?.kind ?? '', times: unit?.times ?? 1, form });
  }

  const out = found
    .toSorted((a, b) => a.from - b.from)
    .map((v): WrittenValue => ({ ...v, written: given.slice(v.from, v.to), shared: false, counted: v.unit === '' ? countedBehind(text.slice(v.to, v.to + 80)) : [], alone: standsAlone(text, v) }));
  shareUnits(text, out);
  return out;
}

/** In a cell of a table, behind "=" or ":", or with nothing around it: nothing says what is counted. */
const standsAlone = (text: string, v: { from: number; to: number }): boolean => /(?:^|[=:|(["'])\s*$/.test(text.slice(Math.max(0, v.from - 4), v.from)) && /^\s*(?:$|[|),;.\]"'}])/.test(text.slice(v.to, v.to + 4));

/** "14, 28 or 60 days", "EUR 5,000 to 10,000", "between 3 and 5 attempts". */
function shareUnits(text: string, values: WrittenValue[]): void {
  const isPlain = (v: WrittenValue) => v.unit === '' && v.form.as !== 'date' && v.form.as !== 'clock';
  const joined = (a: WrittenValue, b: WrittenValue) => JOINS.test(text.slice(a.to, b.from));
  const give = (to: WrittenValue, from: WrittenValue) => {
    to.unit = from.unit;
    to.times = from.times;
    to.amount = Number((to.amount * from.times).toPrecision(12));
    to.shared = true;
  };
  for (let i = values.length - 2; i >= 0; i--) {
    const [a, b] = [values[i]!, values[i + 1]!];
    if (!isPlain(a) || a.counted.length > 0 || !joined(a, b)) continue;
    if (b.unit !== '' && b.form.as !== 'date' && b.form.as !== 'clock') give(a, b);
    else if (isPlain(b)) a.counted = [...b.counted];
  }
  for (let i = 1; i < values.length; i++) {
    const [a, b] = [values[i - 1]!, values[i]!];
    if (isPlain(b) && b.counted.length === 0 && isMoney(a.unit) && joined(a, b)) give(b, a);
  }
}
