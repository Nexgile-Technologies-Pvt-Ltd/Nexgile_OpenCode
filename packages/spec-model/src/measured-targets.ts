/**
 * IMP-8: requirements from measurements of today's system (docs/specs/measurements.md): what to measure for each kind of system,
 * and the sentence of a target with its limit: what was measured, with a margin that a person chose. The sentences stand in
 * the same section and go through the same checks as the ones of the catalogue (SCP-5, `quality-catalogue.ts`).
 *
 * - **The limit comes from the worst day**, or from the place of 100 that an answer time is held at, never from the average.
 *   A margin of 0 says "as today", and one below 0 "better than today".
 * - **The sentence says what is measured today**: the days, the average, and the worst day with its date. Whoever reads the
 *   requirement in a year sees where its number is from.
 * - Names from the file are data: one line, without the marks of a placeholder.
 *
 * Pure and browser-safe.
 */
import { SPEC_LANGUAGES, type SpecLanguage } from './ears-languages.ts';
import { lastDayOfMonth, readUnit, readValue, type MeasuredDimension, type MeasuredPeriod } from './measurement-values.ts';
import { MEASURED_SHARES, MINUTES_A_DAY, valueAt, type MeasuredChange, type MeasuredSeries, type MeasuredShare } from './measurements.ts';
import type { QualitySystem } from './quality-catalogue.ts';
import { calledInSentence, readQualityNumber, sentenceProblems, writeQualityNumber } from './quality-entries.ts';

// ── what a measurement is ───────────────────────────────────────────────────

/** `run_start` and `records` also say in the sentence of the run's end what it starts with. Null: no target can be made of it. */
export type MeasuredKind = 'answer_time' | 'run_time' | 'run_start' | 'run_end' | 'calls' | 'records' | 'size';

/** The last part of `Nightly run: end`, and what it is about. */
export function partsOfName(name: string): { subject: string; measure: string } {
  const at = name.lastIndexOf(':');
  const [subject, measure] = at > 0 ? [name.slice(0, at).trim(), name.slice(at + 1).trim()] : [name.trim(), ''];
  return subject && measure ? { subject, measure } : { subject: name.replace(/:\s*$/, '').trim(), measure: '' };
}
/** Measurements of the same thing: `Nightly run: start` and `Nightly run: end`. */
export const subjectKey = (name: string): string => partsOfName(name).subject.normalize('NFC').toLowerCase();

const START = /\b(?:start|starts|begin|begins|beginn|anfang|début|debut)/iu;
const ANSWER = /answer|response|respond|latency|wait|page|call|request|antwort|aufruf|anfrage|réponse|appel|requête/iu;
const RUN = /\brun|batch|\bjob|duration|nightly|\blauf|laufzeit|dauer|stapel|nächtlich|traitement|durée|\bnuit/iu;

export function kindOfMeasurement(s: Pick<MeasuredSeries, 'name' | 'dimension' | 'p50'>): MeasuredKind | null {
  const { measure } = partsOfName(s.name);
  switch (s.dimension) {
    case 'clock':
      return START.test(measure || s.name) ? 'run_start' : 'run_end';
    case 'duration':
      if (ANSWER.test(measure)) return 'answer_time';
      if (RUN.test(measure)) return 'run_time';
      if (ANSWER.test(s.name) !== RUN.test(s.name)) return ANSWER.test(s.name) ? 'answer_time' : 'run_time';
      return s.p50 >= 60_000 ? 'run_time' : 'answer_time';
    case 'rate':
      return 'calls';
    case 'count':
      return 'records';
    case 'size':
      return 'size';
    default:
      return null;
  }
}
/** Whether a target can be made of it. */
export const hasTarget = (kind: MeasuredKind | null): kind is Exclude<MeasuredKind, 'run_start'> => kind !== null && kind !== 'run_start';

// ── how values are written ──────────────────────────────────────────────────

const two = (n: number) => String(n).padStart(2, '0');
/** `05:25`; seconds are rounded. */
export function clockText(minutes: number): string {
  const m = ((Math.round(minutes) % MINUTES_A_DAY) + MINUTES_A_DAY) % MINUTES_A_DAY;
  return `${two(Math.floor(m / 60))}:${two(m % 60)}`;
}

const UNITS: Readonly<Record<SpecLanguage, { seconds: string; minutes: string; sizes: readonly string[]; hourly: string }>> = {
  en: { seconds: 'seconds', minutes: 'minutes', sizes: ['bytes', 'KB', 'MB', 'GB', 'TB', 'PB'], hourly: 'an hour' },
  de: { seconds: 'Sekunden', minutes: 'Minuten', sizes: ['Byte', 'KB', 'MB', 'GB', 'TB', 'PB'], hourly: 'pro Stunde' },
  fr: { seconds: 'secondes', minutes: 'minutes', sizes: ['octets', 'Ko', 'Mo', 'Go', 'To', 'Po'], hourly: 'par heure' },
};
const digits = (value: number, places: number) => Number(value.toPrecision(places));
/** Three digits; of 99.99 percent what is missing to 100 is what counts, so that says two digits: it is not "100". */
function shareDigits(value: number): number {
  const missing = 100 - value;
  return missing > 0 && missing < 1 ? Number(value.toFixed(Math.min(6, Math.ceil(-Math.log10(missing)) + 1))) : digits(value, 3);
}

/** A value in the words of a language: `640 ms`, `90 seconds`, `450 minutes`, `04:50`, `1,200,000`, `310 GB`. */
export function measuredText(value: number, dimension: MeasuredDimension, language: SpecLanguage): string {
  const u = UNITS[language];
  const write = (n: number) => writeQualityNumber(n, language);
  switch (dimension) {
    case 'clock':
      return clockText(value);
    case 'duration':
      if (value < 10_000) return `${write(value < 100 ? digits(value, 3) : Math.round(value))} ms`;
      return value < 600_000 ? `${write(digits(value / 1000, 3))} ${u.seconds}` : `${write(Math.round(value / 60_000))} ${u.minutes}`;
    case 'size': {
      const at = value < 1 ? 0 : Math.min(u.sizes.length - 1, Math.floor(Math.log10(value) / 3 + 1e-9));
      return `${write(digits(value / 1000 ** at, 3))} ${u.sizes[at]}`;
    }
    case 'rate':
      return `${write(value < 100 ? digits(value, 3) : Math.round(value))} ${u.hourly}`;
    case 'share':
      return `${write(shareDigits(value))}${language === 'en' ? '' : ' '}%`;
    default:
      return write(value < 100 ? digits(value, 3) : Math.round(value));
  }
}

const LOCALES: Readonly<Record<SpecLanguage, string>> = { en: 'en-GB', de: 'de-DE', fr: 'fr-FR' };
const part = (day: string, language: SpecLanguage, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(LOCALES[language], { ...options, timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
const monthOf = (day: string, language: SpecLanguage) => part(day, language, { month: 'long' });
/** `30 November 2026`, `30. November 2026`, `30 novembre 2026`. */
export function dayText(day: string, language: SpecLanguage): string {
  const number = Number(day.slice(8));
  return `${number}${language === 'de' ? '.' : language === 'fr' && number === 1 ? 'er' : ''} ${monthOf(day, language)} ${day.slice(0, 4)}`;
}
/** `1 to 30 November 2026`, `28 October to 30 November 2026`; one day alone, and a whole month as `November 2026`. */
export function periodText({ from, to }: MeasuredPeriod, language: SpecLanguage): string {
  if (from === to) return dayText(from, language);
  if (from.endsWith('-01') && to === lastDayOfMonth(from)) return `${monthOf(from, language)} ${from.slice(0, 4)}`;
  const last = dayText(to, language);
  const whole = dayText(from, language);
  const first = from.slice(0, 7) === to.slice(0, 7) ? whole.split(' ')[0]! : from.slice(0, 4) === to.slice(0, 4) ? whole.slice(0, -5) : whole;
  return language === 'en' ? `${first} to ${last}` : language === 'de' ? `${first} bis ${last}` : `${first} au ${last}`;
}

// ── the sentence ────────────────────────────────────────────────────────────

/** Percent more than today; for a time of day minutes later. */
export const MARGIN_LIMITS = { percent: { min: -90, max: 1000 }, minutes: { min: -720, max: 720 } } as const;
export const marginUnitOf = (dimension: MeasuredDimension): 'percent' | 'minutes' => (dimension === 'clock' ? 'minutes' : 'percent');

/** Up to three digits that say something: a limit of 768 ms stays, one of 1,204,332 records is 1,210,000. */
function roundUp(value: number): number {
  if (value <= 0) return 0;
  const step = 10 ** (Math.floor(Math.log10(value)) - 2);
  return digits(Math.ceil(digits(value / step, 9)) * step, 9);
}

/** The limit of a target in the base unit. A time of day goes up to the next five minutes, and a duration to a whole unit of its sentence. */
export function limitOf(s: MeasuredSeries, share: MeasuredShare | null, margin: number): number {
  const value = valueAt(s, share);
  if (s.dimension === 'clock') return ((Math.ceil((value + margin) / 5 - 1e-9) * 5) % MINUTES_A_DAY + MINUTES_A_DAY) % MINUTES_A_DAY;
  const limit = value * (1 + margin / 100);
  if (s.dimension === 'duration' && limit >= 600_000) return Math.ceil(limit / 60_000 - 1e-9) * 60_000;
  if (s.dimension === 'duration' && limit >= 1) return roundUp(Math.ceil(limit - 1e-9));
  return s.dimension === 'count' || s.dimension === 'rate' ? roundUp(Math.ceil(limit - 1e-9)) : roundUp(limit);
}

/** What the sentences call the system while nobody gives it a name. */
export const SYSTEM_WORDS: Readonly<Record<SpecLanguage, string>> = { en: 'the system', de: 'das System', fr: 'le système' };

export interface MeasuredTargetInput {
  language: SpecLanguage;
  /** What the sentences call the system; in German and French with its article. */
  called: string;
  series: MeasuredSeries;
  /** The other measurements of the same thing: when a run starts, on how many records, how many calls arrive. */
  around: readonly MeasuredSeries[];
  /** `MARGIN_LIMITS`. */
  margin: number;
  /** What the sentence calls what was measured (`the nightly run`); absent: as the file names it. */
  what?: string | undefined;
}
export interface MeasuredTargetText {
  /** What the target is about, for the note under it. */
  name: string;
  text: string;
  limit: number;
  share: MeasuredShare | null;
}

const NAMES: Readonly<Record<Exclude<MeasuredKind, 'run_start'>, Readonly<Record<SpecLanguage, string>>>> = {
  answer_time: { en: 'Answer time', de: 'Antwortzeit', fr: 'Temps de réponse' },
  run_time: { en: 'Time of a run', de: 'Dauer eines Laufs', fr: "Durée d'un traitement" },
  run_end: { en: 'End of a run', de: 'Ende eines Laufs', fr: "Fin d'un traitement" },
  calls: { en: 'Busiest hour', de: 'Stärkste Stunde', fr: 'Heure de pointe' },
  records: { en: 'Busiest day', de: 'Stärkster Tag', fr: 'Journée de pointe' },
  size: { en: 'Growth', de: 'Wachstum', fr: 'Croissance' },
};

interface Said {
  what: string;
  /** What arrives in a day: `records of the nightly run`, or the name alone when it is what was counted (`orders`). */
  many: string;
  system: string;
  start: string | null;
  records: string | null;
  calls: string | null;
  limit: string;
  share: string;
}
const RECORDS_OF: Readonly<Record<SpecLanguage, string>> = { en: 'records of', de: 'Datensätze von', fr: 'enregistrements de' };
type Sentence = (s: Said) => string;
const SENTENCES: Readonly<Record<SpecLanguage, Readonly<Record<Exclude<MeasuredKind, 'run_start'>, Sentence>>>> = {
  en: {
    run_end: (s) => `WHEN ${s.what} starts${s.start ? ` at ${s.start}` : ''}${s.records ? ` with ${s.records} records` : ''} THEN THE ${s.system} SHALL finish by ${s.limit}`,
    run_time: (s) => `WHEN ${s.what} starts${s.records ? ` with ${s.records} records` : ''} THEN THE ${s.system} SHALL finish within ${s.limit}`,
    answer_time: (s) => (s.calls ? `WHEN ${s.calls} calls of ${s.what} arrive in an hour THEN THE ${s.system} SHALL answer ${s.share} of 100 within ${s.limit}` : `WHEN ${s.what} is called THEN THE ${s.system} SHALL answer ${s.share} of 100 calls within ${s.limit}`),
    calls: (s) => `WHILE ${s.limit} calls of ${s.what} arrive in an hour THE ${s.system} SHALL keep every time limit of this list`,
    records: (s) => `WHEN ${s.limit} ${s.many} arrive on one day THEN THE ${s.system} SHALL process them on the same day`,
    size: (s) => `WHILE ${s.what} holds ${s.limit} THE ${s.system} SHALL keep every time limit of this list`,
  },
  de: {
    run_end: (s) => `WENN ${s.what}${s.start ? ` um ${s.start} Uhr` : ''}${s.records ? ` mit ${s.records} Datensätzen` : ''} ${s.start ? 'beginnt' : 'läuft'}, MUSS ${s.system} bis ${s.limit} Uhr fertig sein`,
    run_time: (s) => `WENN ${s.what}${s.records ? ` mit ${s.records} Datensätzen` : ''} läuft, MUSS ${s.system} innerhalb von ${s.limit} fertig sein`,
    answer_time: (s) => (s.calls ? `WENN ${s.calls} Aufrufe von ${s.what} in einer Stunde eintreffen, MUSS ${s.system} ${s.share} von 100 innerhalb von ${s.limit} beantworten` : `WENN ${s.what} aufgerufen wird, MUSS ${s.system} ${s.share} von 100 Aufrufen innerhalb von ${s.limit} beantworten`),
    calls: (s) => `SOLANGE ${s.limit} Aufrufe von ${s.what} in einer Stunde eintreffen, MUSS ${s.system} jede Zeitvorgabe dieser Liste einhalten`,
    records: (s) => `WENN ${s.limit} ${s.many} an einem Tag eintreffen, MUSS ${s.system} alle davon am selben Tag verarbeiten`,
    size: (s) => `SOLANGE ${s.what} ${s.limit} enthält, MUSS ${s.system} jede Zeitvorgabe dieser Liste einhalten`,
  },
  fr: {
    run_end: (s) => `QUAND ${s.what} ${s.start ? `commence à ${s.start}` : "s'exécute"}${s.records ? ` avec ${s.records} enregistrements` : ''}, ${s.system} DOIT terminer avant ${s.limit}`,
    run_time: (s) => `QUAND ${s.what} s'exécute${s.records ? ` avec ${s.records} enregistrements` : ''}, ${s.system} DOIT terminer en moins de ${s.limit}`,
    answer_time: (s) => (s.calls ? `QUAND ${s.calls} appels de ${s.what} arrivent en une heure, ${s.system} DOIT répondre à ${s.share} sur 100 en moins de ${s.limit}` : `QUAND ${s.what} est appelé, ${s.system} DOIT répondre à ${s.share} appels sur 100 en moins de ${s.limit}`),
    calls: (s) => `TANT QUE ${s.limit} appels de ${s.what} arrivent en une heure, ${s.system} DOIT respecter chaque limite de temps de cette liste`,
    records: (s) => `QUAND ${s.limit} ${s.many} arrivent en un jour, ${s.system} DOIT les traiter le même jour`,
    size: (s) => `TANT QUE ${s.what} contient ${s.limit}, ${s.system} DOIT respecter chaque limite de temps de cette liste`,
  },
};

/** What the largest value is of: a time that somebody waited, how much there was to do, a size. */
type Peak = 'wait' | 'load' | 'size';
const peakOf = (d: MeasuredDimension): Peak => (d === 'duration' || d === 'clock' ? 'wait' : d === 'size' ? 'size' : 'load');

interface TodayWords {
  /** Before what was measured, with the days. */
  today: (period: string) => string;
  average: (v: string) => string;
  place: (v: string, share: number) => string;
  /** The worst value and its day. */
  day: Readonly<Record<Peak, (v: string, day: string) => string>>;
  /** The same of a longer period. */
  span: Readonly<Record<Peak, (v: string, period: string) => string>>;
}
const TODAY: Readonly<Record<SpecLanguage, TodayWords>> = {
  en: {
    today: (p) => `today, ${p}: `,
    average: (v) => `${v} on average`,
    place: (v, n) => `${v} for ${n} of 100`,
    day: { wait: (v, d) => `${v} on the worst day, ${d}`, load: (v, d) => `${v} on the busiest day, ${d}`, size: (v, d) => `${v} at most, on ${d}` },
    span: { wait: (v, p) => `${v} at worst, in ${p}`, load: (v, p) => `${v} at most, in ${p}`, size: (v, p) => `${v} at most, in ${p}` },
  },
  de: {
    today: (p) => `heute, ${p}: `,
    average: (v) => `${v} im Durchschnitt`,
    place: (v, n) => `${v} bei ${n} von 100`,
    day: { wait: (v, d) => `${v} am schlechtesten Tag, dem ${d}`, load: (v, d) => `${v} am stärksten Tag, dem ${d}`, size: (v, d) => `höchstens ${v}, am ${d}` },
    span: { wait: (v, p) => `schlechtestens ${v}, ${p}`, load: (v, p) => `höchstens ${v}, ${p}`, size: (v, p) => `höchstens ${v}, ${p}` },
  },
  fr: {
    today: (p) => `aujourd'hui, ${p}\u00a0: `,
    average: (v) => `${v} en moyenne`,
    place: (v, n) => `${v} pour ${n} sur 100`,
    day: { wait: (v, d) => `${v} le pire jour, le ${d}`, load: (v, d) => `${v} le jour le plus chargé, le ${d}`, size: (v, d) => `${v} au maximum, le ${d}` },
    span: { wait: (v, p) => `${v} au pire, ${p}`, load: (v, p) => `${v} au maximum, ${p}`, size: (v, p) => `${v} au maximum, ${p}` },
  },
};

/** What was measured, as the sentence and the source of a target say it: `today, 1 to 30 November 2026: 04:50 on average, 05:25 on the worst day, 30 November 2026`. */
export function todayText(s: MeasuredSeries, share: MeasuredShare | null, language: SpecLanguage): string {
  const w = TODAY[language];
  const say = (v: number) => measuredText(v, s.dimension, language);
  const today = w.today(periodText(s, language));
  if (s.values === 1) return today + say(s.worst);
  const worst = w[s.worstAt.from === s.worstAt.to ? 'day' : 'span'][peakOf(s.dimension)](say(s.worst), periodText(s.worstAt, language));
  const place = share !== null && s.share === null && (share === 95 ? s.p95 : share === 99 ? s.p99 : null) !== null ? [w.place(say(valueAt(s, share)), share)] : [];
  return today + [w.average(say(s.average)), ...place, worst].join(', ');
}

const inSentence = (text: string) => text.replace(/[{}<>]/g, '').replace(/\s+/g, ' ').replace(/(?<![.;,:])[.;,:]+$/, '').trim();
/** `Nightly run` as `the nightly run`, and `Orders` as `orders`; a name with other capitals (`PAYRUN`, `Order API`) stays as it is, and so does what is called (`Search`). */
function named(name: { subject: string; measure: string }, kind: MeasuredKind, language: SpecLanguage): string {
  const text = inSentence(name.subject);
  if (language !== 'en' || kind === 'answer_time' || kind === 'calls' || !/^\p{Lu}[^\p{Lu}\d]*$/u.test(text)) return text;
  const small = text.charAt(0).toLowerCase() + text.slice(1);
  return kind === 'records' && !name.measure ? small : `the ${small}`;
}

/** The place of 100 that an answer time is held at: the one its values are at already, else the 95th. */
export const shareOfTarget = (kind: MeasuredKind, s: Pick<MeasuredSeries, 'share' | 'p95'>): MeasuredShare | null => (kind === 'answer_time' ? (s.share ?? 95) : null);

/** A target made of a measurement, or null when it is of a kind that has none. */
export function measuredTarget(input: MeasuredTargetInput): MeasuredTargetText | null {
  const { language, series } = input;
  const kind = kindOfMeasurement(series);
  if (!hasTarget(kind)) return null;
  const { subject, measure } = partsOfName(series.name);
  const near = (of: MeasuredKind) => input.around.find((o) => o.key !== series.key && kindOfMeasurement(o) === of && subjectKey(o.name) === subjectKey(series.name));
  const [start, records, calls] = [near('run_start'), near('records'), near('calls')];
  const share = shareOfTarget(kind, series);
  const limit = limitOf(series, share, input.margin);
  const said = measuredText(limit, series.dimension, language);
  const what = inSentence(input.what ?? '') || named({ subject, measure }, kind, language);
  const sentence = SENTENCES[language][kind]({
    what,
    many: measure ? `${RECORDS_OF[language]} ${what}` : what,
    system: calledInSentence(input.called, language),
    // the time it usually starts, and as much as on its busiest day
    start: start ? clockText(Math.round(start.p50 / 5) * 5) : null,
    records: records ? writeQualityNumber(roundUp(records.worst), language) : null,
    calls: calls ? writeQualityNumber(roundUp(calls.worst), language) : null,
    limit: kind === 'calls' ? writeQualityNumber(limit, language) : said,
    share: String(share ?? 95),
  });
  return { name: NAMES[kind][language], text: `${sentence} (${todayText(series, share, language)})`, limit, share };
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Stand in a sentence for its limit, for a number, for the place of 100, for what was measured and for the system; no name can have them. */
const [LIMIT, NUMBER, SHARE, WHAT, CALLED] = ['\u0001', '\u0002', '\u0003', '\u0004', '\u0005'];

type Sentenced = Pick<MeasuredSeries, 'name' | 'dimension' | 'p50'>;
type SaidParts = Record<'what' | 'called' | 'limit', string> & Partial<Record<'unit' | 'share', string>>;

/** The parts of a target's sentence as it stands in a document; null when somebody wrote it in other words. */
function partsOfTarget(text: string, series: Sentenced, language: SpecLanguage): SaidParts | null {
  const kind = kindOfMeasurement(series);
  if (!hasTarget(kind)) return null;
  const many = partsOfName(series.name).measure ? `${RECORDS_OF[language]} ${WHAT}` : WHAT;
  const numbers = '[\\d.,:\\u00a0\\u202f]+';
  const hasUnit = series.dimension === 'duration' || series.dimension === 'size';
  // when it starts, on how many records and how many calls arrive are said only where they were measured too; the sentence that
  // says most of it comes first, so that none of it is taken for a part of the name
  for (let said = 7; said >= 0; said--) {
    const [start, records, calls] = [1, 2, 4].map((bit) => (said & bit ? NUMBER : null)) as [string | null, string | null, string | null];
    const sentence = escaped(SENTENCES[language][kind]({ what: WHAT, many, system: CALLED, start, records, calls, limit: LIMIT, share: SHARE }))
      .replaceAll(NUMBER, numbers)
      .replace(SHARE, `(?<share>${numbers})`)
      .replace(LIMIT, `(?<limit>${numbers})${hasUnit ? ' (?<unit>\\p{L}+)' : ''}`)
      .replace(WHAT, '(?<what>.+?)')
      .replace(CALLED, '(?<called>.+?)');
    const parts = new RegExp(`^${sentence}\\s*(?:\\(.*\\))?\\s*\\.?$`, 'su').exec(text.trim())?.groups as SaidParts | undefined;
    if (parts && (!hasUnit || readUnit(parts.unit!)?.dimension === series.dimension)) return parts;
  }
  return null;
}

/**
 * What a target that is there already calls the thing and the system, so that the one with the new values in its place does
 * too; null when somebody wrote the sentence in other words.
 */
export function wordsOfTarget(text: string, series: Sentenced, language: SpecLanguage): { what: string; called: string } | null {
  const parts = partsOfTarget(text, series, language);
  return parts && { what: parts.what, called: parts.called };
}

/**
 * The limit that a target's sentence says now, in the base unit, and its place of 100: whoever changes the sentence changes
 * the target. Null when it is in other words, or its limit is no value of what was measured.
 */
export function limitOfTarget(text: string, series: Sentenced): { limit: number; share: MeasuredShare | null } | null {
  for (const language of SPEC_LANGUAGES) {
    const parts = partsOfTarget(text, series, language);
    if (!parts) continue;
    const share = parts.share === undefined ? null : MEASURED_SHARES.find((s) => String(s) === parts.share);
    const limit = limitSaid(parts, series.dimension, language);
    if (limit !== null && share !== undefined) return { limit, share };
  }
  return null;
}
function limitSaid({ limit, unit }: SaidParts, dimension: MeasuredDimension, language: SpecLanguage): number | null {
  if (dimension === 'clock') return readValue(limit, { dimension, factor: 1 }, 'point');
  const number = readQualityNumber(limit, language);
  // 0.3 s are 300 ms, without what floating point adds
  return number === null ? null : digits(number * (unit === undefined ? 1 : readUnit(unit)!.factor), 12);
}

/** What the checks of a requirement say about a target's sentence; empty: nothing. */
export const measuredTargetProblems = (text: string, language: SpecLanguage): string[] => sentenceProblems(text, language).map((p) => ('word' in p ? p.word : 'message' in p ? p.message : p.code));

/** `slower by 18%`, `40 minutes later`: a change in English, for the agent and the exports; the web app has its own strings. */
export function changeWords(change: MeasuredChange, dimension: MeasuredDimension): string {
  if ('minutes' in change) return change.minutes === 0 ? 'at the same time' : `${Math.abs(change.minutes)} minutes ${change.minutes > 0 ? 'later' : 'earlier'}`;
  if (change.percent === 0) return 'the same';
  const [more, less] = dimension === 'duration' ? ['slower', 'faster'] : ['more', 'less'];
  return `${change.percent > 0 ? more : less} by ${Math.abs(change.percent)}%`;
}

// ── what to measure ─────────────────────────────────────────────────────────

export interface ToMeasure {
  id: string;
  /** As the file names it. */
  name: string;
  unit: string;
  /** A value and a period of the file that people start from. */
  example: readonly [value: string, period: string];
  /** What to write down, and for how long. */
  what: string;
  systems: readonly QualitySystem[];
}

const PEOPLE: readonly QualitySystem[] = ['web_shop', 'internal_tool', 'mobile_app'];
/** The questions of the catalogue that today's system can answer, as the lines of a file. */
export const TO_MEASURE: readonly ToMeasure[] = [
  { id: 'answers', name: 'Search: answer time', unit: 'ms', example: ['640', '2026-11-30'], what: 'How long each answer took, or the 50th, 95th and 99th of 100 for each day as “Search: answer time p95”. One name for each thing people wait for.', systems: [...PEOPLE, 'api', 'data_platform'] },
  { id: 'calls', name: 'Search: calls', unit: 'calls/h', example: ['41000', '2026-11-30 10:00'], what: 'Calls in each hour of the month: the busiest hour is what the new system has to stand.', systems: [...PEOPLE, 'api'] },
  { id: 'run-start', name: 'Nightly run: start', unit: 'time', example: ['22:00', '2026-11-30'], what: 'When the run starts, each night of a whole month.', systems: ['batch', 'data_platform'] },
  { id: 'run-end', name: 'Nightly run: end', unit: 'time', example: ['05:25', '2026-11-30'], what: 'When it ends, for the same nights. The end of the month is often the slowest.', systems: ['batch', 'data_platform'] },
  { id: 'run-records', name: 'Nightly run: records', unit: 'records', example: ['1200000', '2026-11-30'], what: 'How many records it works through, for the same nights.', systems: ['batch', 'data_platform'] },
  { id: 'a-day', name: 'Orders', unit: 'orders', example: ['5800', '2026-11-30'], what: 'How much arrives each day. Take the busiest day of the year too, even if it was months ago.', systems: ['web_shop', 'internal_tool', 'api', 'batch', 'data_platform'] },
  { id: 'size', name: 'Database', unit: 'GB', example: ['310', '2026-11-30'], what: 'The size of the data now and a year ago, or once for each month: this shows how much a year adds.', systems: ['web_shop', 'internal_tool', 'api', 'batch', 'mobile_app', 'data_platform'] },
  { id: 'cycle', name: 'Control cycle: answer time', unit: 'ms', example: ['8.4', '2026-11-30'], what: 'How long each control cycle took, over 24 hours with every sensor connected.', systems: ['machine_control'] },
];
export const MEASUREMENT_COLUMNS = ['name', 'value', 'unit', 'period', 'source'] as const;
export type MeasurementColumn = (typeof MEASUREMENT_COLUMNS)[number];

/** A file to start from: the columns, and one line for each thing to measure. */
export function measurementTemplate(system: QualitySystem): string {
  const lines = TO_MEASURE.filter((m) => m.systems.includes(system)).map((m) => [m.name, m.example[0], m.unit, m.example[1], ''].join(','));
  return `${[MEASUREMENT_COLUMNS.join(','), ...lines].join('\r\n')}\r\n`;
}
