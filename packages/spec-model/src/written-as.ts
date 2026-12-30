/**
 * SOU-3: one value written in the way of another. Where a page says "EUR 5.000", "five thousand euros", "5k" or "two weeks", the new
 * value goes in as "EUR 10.000", "ten thousand euros", "10k" and "three weeks", so that nothing changes but the value. Pure and browser-safe.
 */
import { DAY, isMoney, monthNameIn, type DateForm, type DigitsForm, type ValueLanguage, type WrittenValue } from './written-values.ts';

// ── numbers in words ────────────────────────────────────────────────────────

const EN = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const EN_TENS = '- - twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const DE = 'null eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf dreizehn vierzehn fünfzehn sechzehn siebzehn achtzehn neunzehn'.split(' ');
const DE_TENS = '- - zwanzig dreißig vierzig fünfzig sechzig siebzig achtzig neunzig'.split(' ');
const FR = 'zéro un deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize dix-sept dix-huit dix-neuf'.split(' ');
const FR_TENS = '- - vingt trente quarante cinquante soixante soixante quatre-vingt quatre-vingt'.split(' ');

function english(n: number): string {
  if (n < 20) return EN[n]!;
  if (n < 100) return EN_TENS[Math.floor(n / 10)]! + (n % 10 ? `-${EN[n % 10]}` : '');
  if (n < 1000) return `${EN[Math.floor(n / 100)]} hundred${n % 100 ? ` and ${english(n % 100)}` : ''}`;
  const rest = n % 1000;
  return `${english(Math.floor(n / 1000))} thousand${rest ? `${rest < 100 ? ' and' : ''} ${english(rest)}` : ''}`;
}
function german(n: number, isInside = false): string {
  if (n < 20) return n === 1 && isInside ? 'ein' : DE[n]!;
  if (n < 100) return (n % 10 ? `${german(n % 10, true)}und` : '') + DE_TENS[Math.floor(n / 10)]!;
  if (n < 1000) return `${german(Math.floor(n / 100), true)}hundert${n % 100 ? german(n % 100) : ''}`;
  return `${german(Math.floor(n / 1000), true)}tausend${n % 1000 ? german(n % 1000) : ''}`;
}
function french(n: number, isLast = true): string {
  if (n < 20) return FR[n]!;
  if (n < 100) {
    const ten = Math.floor(n / 10);
    const rest = ten === 7 || ten === 9 ? n - (ten - 1) * 10 : n % 10;
    if (n === 80) return isLast ? 'quatre-vingts' : 'quatre-vingt';
    if (rest === 0) return FR_TENS[ten]!;
    return `${FR_TENS[ten]}${(rest === 1 || rest === 11) && ten < 8 ? ' et ' : '-'}${FR[rest]}`;
  }
  if (n < 1000) {
    const hundreds = Math.floor(n / 100);
    return `${hundreds === 1 ? '' : `${FR[hundreds]} `}cent${hundreds > 1 && n % 100 === 0 && isLast ? 's' : ''}${n % 100 ? ` ${french(n % 100)}` : ''}`;
  }
  const thousands = Math.floor(n / 1000);
  return `${thousands === 1 ? '' : `${french(thousands, false)} `}mille${n % 1000 ? ` ${french(n % 1000)}` : ''}`;
}

/** A whole number below a million in words; null for any other. */
export function numberInWords(n: number, language: 'en' | 'de' | 'fr'): string | null {
  if (!Number.isInteger(n) || n < 0 || n >= 1_000_000) return null;
  return language === 'en' ? english(n) : language === 'de' ? german(n) : french(n);
}

// ── numbers in digits ───────────────────────────────────────────────────────

const decimalsOf = (n: number): number => (Number.isInteger(n) ? 0 : (String(Number(n.toFixed(6))).split('.')[1]?.length ?? 0));

/** `n` with the separators of `like`; what a small number does not show ("500") is taken from `other`, and else from the language of the text. */
export function digitsLike(n: number, like: DigitsForm, other: DigitsForm | null, language: ValueLanguage | null = null): string {
  const scaled = Number((n / like.times).toPrecision(12));
  if (like.scale !== '' && (decimalsOf(scaled) > 2 || (like.times === 1 && decimalsOf(scaled) > 0))) return digitsLike(n, { ...like, scale: '', times: 1, decimals: 0, decimal: null, thousands: like.thousands ?? null }, other, language);
  const decimals = Math.max(like.decimals, decimalsOf(scaled));
  // what the language of the text does comes before how the new value was typed somewhere else
  const byLanguage = language === 'de' ? '.' : language === 'fr' ? '\u00a0' : language ? ',' : null;
  const separator = like.lakh ? ',' : (like.thousands ?? (like.decimal === ',' ? '.' : like.decimal === '.' ? ',' : (byLanguage ?? other?.thousands ?? ',')));
  const mark = like.decimal ?? (separator === '.' ? ',' : separator === ',' || separator === '_' ? '.' : (language ? (language === 'en' || language === 'cjk' ? '.' : ',') : (other?.decimal ?? '.')));
  const [whole, behind] = Math.abs(scaled).toFixed(decimals).split('.') as [string, string?];
  const grouped = like.lakh ? whole.replace(/\B(?=(?:\d{2})+\d{3}$)|\B(?=\d{3}$)/g, ',') : separator === '' ? whole : whole.replace(/\B(?=(?:\d{3})+$)/g, separator);
  return `${scaled < 0 ? '-' : ''}${grouped}${behind ? mark + behind : ''}${like.scale}`;
}

// ── units ───────────────────────────────────────────────────────────────────

const ONE_AND_MORE: ReadonlyArray<readonly [string, string]> = [
  ['second', 'seconds'], ['minute', 'minutes'], ['hour', 'hours'], ['day', 'days'], ['week', 'weeks'], ['month', 'months'], ['year', 'years'], ['percent', 'percent'],
  ['Sekunde', 'Sekunden'], ['Minute', 'Minuten'], ['Stunde', 'Stunden'], ['Tag', 'Tage'], ['Woche', 'Wochen'], ['Monat', 'Monate'], ['Jahr', 'Jahre'], ['Arbeitstag', 'Arbeitstage'], ['Werktag', 'Werktage'], ['Kalendertag', 'Kalendertage'],
  ['seconde', 'secondes'], ['heure', 'heures'], ['jour', 'jours'], ['semaine', 'semaines'], ['mois', 'mois'], ['an', 'ans'], ['année', 'années'],
  ['euro', 'euros'], ['dollar', 'dollars'], ['pound', 'pounds'], ['franc', 'francs'], ['rupee', 'rupees'], ['pixel', 'pixels'], ['metre', 'metres'], ['meter', 'meters'],
];
/** The word of a unit for one or for many, as it is written there: "1 day" and "3 days", "14 Tagen" stays. */
function unitFor(written: string, had: number, has: number): string {
  const [one, many] = [Math.abs(had) === 1, Math.abs(has) === 1];
  if (one === many) return written;
  const pair = ONE_AND_MORE.find((p) => (many ? new RegExp(`(?<!\\p{L})${p[1]}n?$`, 'u') : new RegExp(`(?<!\\p{L})${p[0]}$`, 'u')).test(written) && p[0] !== p[1]);
  if (!pair) return written;
  return many ? written.replace(new RegExp(`${pair[1]}n?$`, 'u'), pair[0]) : written.replace(new RegExp(`${pair[0]}$`, 'u'), pair[1]);
}

const TIME_WORDS: Readonly<Record<'en' | 'de' | 'fr', Readonly<Record<string, readonly [string, string]>>>> = {
  en: { 's:1': ['second', 'seconds'], 's:60': ['minute', 'minutes'], 's:3600': ['hour', 'hours'], [`s:${DAY}`]: ['day', 'days'], [`s:${7 * DAY}`]: ['week', 'weeks'], 'months:1': ['month', 'months'], 'months:12': ['year', 'years'], 'workdays:1': ['working day', 'working days'] },
  de: { 's:1': ['Sekunde', 'Sekunden'], 's:60': ['Minute', 'Minuten'], 's:3600': ['Stunde', 'Stunden'], [`s:${DAY}`]: ['Tag', 'Tage'], [`s:${7 * DAY}`]: ['Woche', 'Wochen'], 'months:1': ['Monat', 'Monate'], 'months:12': ['Jahr', 'Jahre'], 'workdays:1': ['Arbeitstag', 'Arbeitstage'] },
  fr: { 's:1': ['seconde', 'secondes'], 's:60': ['minute', 'minutes'], 's:3600': ['heure', 'heures'], [`s:${DAY}`]: ['jour', 'jours'], [`s:${7 * DAY}`]: ['semaine', 'semaines'], 'months:1': ['mois', 'mois'], 'months:12': ['an', 'ans'], 'workdays:1': ['jour ouvré', 'jours ouvrés'] },
};

// ── days and times ──────────────────────────────────────────────────────────

const two = (n: number) => String(n).padStart(2, '0');

function dayLike(form: DateForm, now: WrittenValue): string | null {
  if (now.form.as !== 'date') return null;
  const [year, month, day] = [Math.floor(now.amount / 10_000), Math.floor((now.amount % 10_000) / 100), now.amount % 100];
  const withYear = form.hasYear && year > 0;
  if (form.hasYear && year === 0) return null;
  const pad = (n: number, like: RegExp) => (like.test(form.written) ? two(n) : String(n));
  switch (form.how) {
    case 'iso':
      return withYear ? `${year}-${two(month)}-${two(day)}` : null;
    case 'cjk':
      return `${withYear ? `${year}年` : ''}${month}月${day}日`;
    case 'dots': {
      const space = /\.\s/.test(form.written) ? ' ' : '';
      const like = /^0|\.\s?0/;
      return `${pad(day, like)}.${space}${pad(month, like)}.${withYear ? `${space}${year}` : ''}`;
    }
    case 'day_month': {
      const [, dot, of] = /^\d{1,2}(\.)?((?:st|nd|rd|th|er)?(?:\sof)?)\s/iu.exec(form.written) ?? [];
      return `${day}${dot ?? ''}${/of/i.test(of ?? '') ? `${ordinal(day)} of` : /st|nd|rd|th/i.test(of ?? '') ? ordinal(day) : ''} ${monthNameIn(month, form.language)}${withYear ? ` ${year}` : ''}`;
    }
    case 'month_day':
      return `${monthNameIn(month, form.language)} ${day}${/\d(?:st|nd|rd|th)/i.test(form.written) ? ordinal(day) : ''}${withYear ? `${form.written.includes(',') ? ',' : ''} ${year}` : ''}`;
  }
}
const ordinal = (n: number): string => (n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'));

function clockLike(place: WrittenValue, now: WrittenValue): string | null {
  if (now.unit !== 'clock' || place.form.as !== 'clock') return null;
  const [hour, minutes] = [Math.floor(now.amount / 60), now.amount % 60];
  const { how, written } = place.form;
  if (how === 'ampm') {
    const half = /p/i.test(written.replace(/m\.?$/i, '')) ? written.match(/\s?p\.?\s?m\.?$/i)![0] : written.match(/\s?a\.?\s?m\.?$/i)![0];
    const said = hour >= 12 && hour < 24 ? half.replace(/[ap]/i, (c) => (c === c.toUpperCase() ? 'P' : 'p')) : half.replace(/[ap]/i, (c) => (c === c.toUpperCase() ? 'A' : 'a'));
    return `${hour % 12 || 12}${minutes || /\d[:.]\d/.test(written) ? `:${two(minutes)}` : ''}${said}`;
  }
  if (how === 'uhr' && /uhr/i.test(written)) return `${hour} Uhr${minutes ? ` ${two(minutes)}` : ''}`;
  if (how === 'uhr') return `${hour}${/\sh/i.test(written) ? ' h ' : ' h'}${two(minutes)}`.replace(' h', /\sh/i.test(written) ? ' h' : 'h');
  return written.replace(/^\d{1,2}:\d{2}(?::00)?/, (t) => `${/^0/.test(t) || hour > 9 ? two(hour) : String(hour)}:${two(minutes)}${t.length > 5 && t.split(':').length === 3 ? ':00' : ''}`);
}

// ── one value as another ────────────────────────────────────────────────────

export interface WrittenAs {
  /** What stands in the place of `[from, to)` of the value that was there. */
  text: string;
  /** One became many, or many one, or the unit is another word: the words around it may have to follow ("one approval is enough"). */
  grammar: boolean;
}

const capital = (like: string, text: string) => (/^\p{Lu}/u.test(like) && !/^\p{Lu}{2}/u.test(like) ? text.charAt(0).toUpperCase() + text.slice(1) : text);
const isTime = (unit: string) => unit === 's' || unit === 'months' || unit === 'workdays';
const languageOf = (v: WrittenValue): 'en' | 'de' | 'fr' | null =>
  v.form.as === 'words' && v.form.language !== 'cjk' ? v.form.language : /(?:tag|woche|monat|jahr|stunde|sekunde|minuten|tägig|wöchig|jährig|monatig|stündig|prozent)/i.test(v.written) ? 'de' : /(?:jour|semaine|mois|\dans?$|\sans?$|année|heure|seconde|pour cent)/i.test(v.written) ? 'fr' : /(?:day|week|month|year|hour|second|minute|percent)/i.test(v.written) ? 'en' : null;

/**
 * `now` as `place` writes its value. `was` is the value that `now` came for: a plain "14" in a table of days is one of its days.
 * Null when it cannot be: the unit is another one, and the place says none.
 */
export function writtenAs(place: WrittenValue, now: WrittenValue, was: WrittenValue, textLanguage: ValueLanguage | null = null): WrittenAs | null {
  const language = languageOf(place) ?? textLanguage;
  if (place.form.as === 'date') {
    const text = dayLike(place.form, now);
    return text === null ? null : { text, grammar: false };
  }
  if (place.form.as === 'clock') {
    const text = clockLike(place, now);
    return text === null ? null : { text, grammar: false };
  }
  if (now.form.as === 'date' || now.form.as === 'clock') return place.unit === was.unit && !place.shared ? { text: now.written, grammar: false } : null;
  const other = now.form.as === 'digits' ? now.form : null;
  const say = (n: number): string => {
    if (place.form.as === 'words') {
      // "ein Tag", "einem Tag", "une semaine": which one it is, only the sentence says
      if (n === 1 && place.form.language !== 'en') return '1';
      const words = place.form.language === 'cjk' ? null : numberInWords(n, place.form.language);
      const joined = place.form.language === 'en' && /\p{L}-\p{L}/u.test(place.written.slice(place.number.from - place.from, place.number.to - place.from)) && /-/.test(place.written.slice(place.number.to - place.from)) ? words?.replaceAll(' ', '-') : words;
      if (joined) return capital(place.written.slice(place.number.from - place.from), joined);
      return digitsLike(n, { as: 'digits', thousands: null, decimal: null, decimals: 0, scale: '', times: 1 }, other, place.form.language === 'cjk' ? 'en' : place.form.language);
    }
    return digitsLike(n, place.form as DigitsForm, other, language);
  };
  const [head, tail] = [place.written.slice(0, place.number.from - place.from), place.written.slice(place.number.to - place.from)];
  const had = place.amount / place.times;
  // the unit stands elsewhere, or nowhere: only the number can follow
  if (place.unit === '' || place.shared) {
    const times = place.unit === '' ? was.times : place.times;
    const kind = place.unit === '' ? was.unit : place.unit;
    if (now.unit !== kind) return null;
    const n = Number((now.amount / times).toPrecision(12));
    if (isTime(now.unit) && !Number.isInteger(n)) return null;
    return { text: head.replace(/^[-−–]$/, '') + say(n), grammar: place.unit === '' && place.counted.length > 0 && (Math.abs(had) === 1) !== (Math.abs(n) === 1) };
  }
  const n = Number((now.amount / place.times).toPrecision(12));
  const fits = now.unit === place.unit && (isTime(now.unit) ? Number.isInteger(n) : decimalsOf(n) <= 3);
  // a German ending or "a five-day week": the word that is joined to it has no plural
  const isJoined = /^[-\u2010\u2011]/.test(tail) || /ig(?:e[nmrs]?)?$/i.test(tail);
  if (fits) {
    // "einem Tag", "un mois": an article is no number that is written on its own
    const isArticle = place.form.as === 'words' && had === 1 && /^(?:ein|un)/i.test(place.written);
    return { text: head.replace(/^[-−–](?=$|[^\d])/, '') + say(n) + (isJoined ? tail : unitFor(tail, had, n)), grammar: isArticle || (language === 'de' && (Math.abs(had) === 1) !== (Math.abs(n) === 1)) };
  }
  if (isJoined) return null;
  // another unit: as the new value is written, in the language of the place
  const own = Number((now.amount / now.times).toPrecision(12));
  const number = place.form.as === 'digits' ? digitsLike(own, { ...place.form, scale: '', times: 1, decimals: isMoney(now.unit) ? place.form.decimals : 0, decimal: isMoney(now.unit) ? place.form.decimal : null }, other, language) : say(own);
  const here = languageOf(place);
  const word = here && TIME_WORDS[here][`${now.unit}:${now.times}`];
  // "nach zwei Wochen" and "nach zehn Tagen": the case of the new word follows the sentence
  if (word) return { text: `${number} ${own === 1 ? word[0] : word[1]}`, grammar: here === 'de' };
  if (isMoney(now.unit) && isMoney(place.unit)) {
    // EUR 5,000 and 5,000 € get the code of the other currency, 5,000 euros its word
    const word = /\p{Ll}{4}/u.test(tail) ? now.written.slice(now.number.to - now.from).trim() : '';
    return { text: head.trim() !== '' ? `${now.unit} ${number}` : `${number} ${/\p{L}{4}/u.test(word) ? word : now.unit}`, grammar: false };
  }
  return { text: now.written, grammar: false };
}
