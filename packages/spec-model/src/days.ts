/**
 * SCP-2: the days a text names ("by 31 March 2027", "31.03.2027"), as a contract gives them for what is delivered. Read by
 * rules in the five writing languages and in Chinese: a day counts only with its day, month and year, so "within 30 days" and "in March
 * 2027" name none. Pure and browser-safe.
 */

/** A day a text names. */
export interface NamedDay {
  /** `2027-03-31` */
  day: string;
  /** False when the text can mean another day too: `03/04/2027` is in March or in April. */
  isSure: boolean;
}

/** The months in English, German, French, Spanish and Portuguese, with their short forms. */
const MONTHS: readonly string[] = [
  'january|jan|januar|jänner|janvier|janv|enero|ene|janeiro',
  'february|feb|februar|février|févr|fév|febrero|fevereiro|fev',
  'march|mar|märz|mrz|mars|marzo|março',
  'april|apr|avril|avr|abril|abr',
  'may|mai|mayo|maio',
  'june|jun|juni|juin|junio|junho',
  'july|jul|juli|juillet|juil|julio|julho',
  'august|aug|août|agosto|ago',
  'september|sept|sep|septembre|septiembre|setembro|set',
  'october|oct|oktober|okt|octobre|octubre|outubro|out',
  'november|nov|novembre|noviembre|novembro',
  'december|dec|dezember|dez|décembre|déc|diciembre|dic|dezembro',
];
const MONTH = MONTHS.join('|');
const monthOf = (name: string) => MONTHS.findIndex((names) => names.split('|').includes(name.toLowerCase())) + 1;

const [START, END] = ['(?<![\\p{L}\\p{N}])', '(?![\\p{L}\\p{N}])'];
const YEAR = '((?:19|20|21)\\d{2})';
/** `31 March 2027`, `31st of March, 2027`, `31. März 2027`, `1er mars 2027`, `31 de marzo de 2027` */
const DAY_FIRST = new RegExp(`${START}(\\d{1,2})(?:st|nd|rd|th|er|º|\\.)?\\s+(?:of\\s+|de\\s+)?(${MONTH})\\.?,?\\s+(?:de\\s+|del\\s+)?${YEAR}${END}`, 'giu');
/** `March 31, 2027` */
const MONTH_FIRST = new RegExp(`${START}(${MONTH})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+${YEAR}${END}`, 'giu');
/** `2027-03-31`, `2027/3/31`, `2027.3.31`, and `2027年3月31日`, which stands between other characters without a space */
const YEAR_FIRST = new RegExp(`(?<![\\p{N}./-])${YEAR}(?:([-/.])(\\d{1,2})\\2(\\d{1,2})(?![\\p{N}/-]|\\.\\d)|\\s?年\\s?(\\d{1,2})\\s?月\\s?(\\d{1,2})\\s?[日号號])`, 'gu');
/** `31.03.2027`, `31/03/2027`, `3/31/2027`, `31-03-2027` */
const NUMBERS = new RegExp(`${START}(\\d{1,2})([./-])(\\d{1,2})\\2${YEAR}${END}`, 'gu');

function dayOf(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  return month >= 1 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : null;
}

/** A day where it stands in a text. */
export interface PlacedDay extends NamedDay {
  at: number;
  length: number;
}

/** Every day of a text with its place, in the order of the text; both readings of one that can mean two. */
export function placedDaysIn(text: string): PlacedDay[] {
  const found: PlacedDay[] = [];
  const add = ({ index: at, 0: { length } }: RegExpExecArray, days: ReadonlyArray<string | null>) => {
    const known = days.filter((d) => d !== null);
    for (const day of new Set(known)) found.push({ at, length, day, isSure: new Set(known).size === 1 });
  };
  for (const m of text.matchAll(DAY_FIRST)) add(m, [dayOf(Number(m[3]), monthOf(m[2]!), Number(m[1]))]);
  for (const m of text.matchAll(MONTH_FIRST)) add(m, [dayOf(Number(m[3]), monthOf(m[1]!), Number(m[2]))]);
  for (const m of text.matchAll(YEAR_FIRST)) add(m, [dayOf(Number(m[1]), Number(m[3] ?? m[5]), Number(m[4] ?? m[6]))]);
  for (const m of text.matchAll(NUMBERS)) {
    const [a, b, year] = [Number(m[1]), Number(m[3]), Number(m[4])];
    // only with a slash does anybody write the month first
    add(m, m[2] === '/' ? [dayOf(year, b, a), dayOf(year, a, b)] : [dayOf(year, b, a)]);
  }
  return found.sort((x, y) => x.at - y.at);
}

/** Every day a text names, each once, in the order of the text; both readings of one that can mean two. */
export function daysIn(text: string): NamedDay[] {
  const out = new Map<string, NamedDay>();
  for (const { day, isSure } of placedDaysIn(text)) out.set(day, { day, isSure: isSure || out.get(day)?.isSure === true });
  return [...out.values()];
}

/** The day a text names, when it names one alone and leaves no doubt which. */
export function onlyDayIn(text: string): string | null {
  const days = daysIn(text);
  return days.length === 1 && days[0]!.isSure ? days[0]!.day : null;
}
