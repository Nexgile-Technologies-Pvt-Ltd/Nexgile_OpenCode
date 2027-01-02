/**
 * PRV-2 (#2477): the language in which somebody asks, and what follows from it for an answer. People ask in their own language over a map and tables that are written in another one, and
 * the model mixes them: below a question in Japanese stood "Oktober bis November 2026". The days on a card are a matter of a program, which knows the months of every language.
 * Browser-safe: no Node imports.
 */
import { detectLanguage } from '@nexgile/spec-model/text-language';
import { plainDigits } from './given-numbers.ts';

/** Languages with letters of their own, of which `detectLanguage` knows nothing. Persian and Urdu write with Arabic letters and have other months, and their own letters tell them apart. */
const BY_LETTERS: ReadonlyArray<readonly [RegExp, string]> = [[/\p{Script=Devanagari}/gu, 'hi'], [/\p{Script=Arabic}/gu, 'ar']];
const NOT_ARABIC = /[پچژگکیںھہےڈٹڑ]/u;
/** The language of a question (ISO 639-1). Null: it is too short to say, or it is none that we know. */
export function languageOf(question: string): string | null {
  const letters = question.match(/\p{L}/gu)?.length ?? 0;
  const own = BY_LETTERS.find(([script]) => (question.match(script)?.length ?? 0) > letters / 3)?.[1];
  return own === 'ar' && NOT_ARABIC.test(question) ? null : (own ?? detectLanguage(question));
}

const LATIN = /\p{Script=Latin}/gu;
/** Whether a text is surely in another language than a question, so that no word of the question can stand in it. One that is too short to say its language still shows its letters. */
export function isInOtherLanguage(text: string, question: string): boolean {
  const [own, theirs] = [languageOf(text), languageOf(question)];
  // a few signs of a Japanese text can all be Chinese ones
  const [a, b] = [own, theirs].map((one) => (one === 'zh' ? 'ja' : one));
  if (a !== null && b !== null) return a !== b;
  const isLatin = (words: string): boolean => (words.match(LATIN)?.length ?? 0) > (words.match(/\p{L}/gu)?.length ?? 0) / 2;
  return /\p{L}/u.test(text) && /\p{L}/u.test(question) && isLatin(text) !== isLatin(question);
}

const LANGUAGES = ['en', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'hi', 'ar'] as const;
const written = (language: string, question: string, parts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat =>
  // the digits are those of the question
  new Intl.DateTimeFormat(`${language === 'en' ? 'en-GB' : language}-u-ca-gregory-nu-${/[٠-٩]/u.test(question) ? 'arab' : /[०-९]/u.test(question) ? 'deva' : 'latn'}`, { ...parts, timeZone: 'UTC' });
/** The names of the months in the languages in which people ask, the number of each, and who writes it so. */
const MONTH_OF: ReadonlyMap<string, { at: number; languages: readonly string[] }> = (() => {
  const all = new Map<string, { at: number; languages: string[] }>();
  for (const language of LANGUAGES) for (let at = 0; at < 12; at += 1) {
    const name = written(language, '', { month: 'long' }).format(new Date(Date.UTC(2026, at, 15))).toLowerCase();
    all.set(name, { at, languages: [...(all.get(name)?.languages ?? []), language] });
  }
  return all;
})();

interface Day { y: number; m: number; d: number | null; /** Who writes the month so. Null: it is written with digits alone. */ languages: readonly string[] | null }
const NAME = String.raw`\p{L}[\p{L}\p{M}]+`;
const DAYS: ReadonlyArray<readonly [RegExp, (found: RegExpExecArray) => Day | null]> = [
  [/^(\d{4})-(\d\d)(?:-(\d\d))?(?!\d)/u, ([, y, m, d]) => ({ y: Number(y), m: Number(m) - 1, d: d === undefined ? null : Number(d), languages: null })],
  [/^(\d{4})\s?[年년]\s?(\d{1,2})\s?[月월](?:\s?(\d{1,2})\s?[日일])?/u, ([, y, m, d]) => ({ y: Number(y), m: Number(m) - 1, d: d === undefined ? null : Number(d), languages: ['ja', 'zh', 'ko'] })],
  [new RegExp(String.raw`^(?:(\d{1,2})(?:\.|st|nd|rd|th|er)?\s+(?:de\s+|of\s+)?)?(${NAME})\.?,?\s+(?:de\s+)?(\d{4})(?!\d)`, 'iu'), ([, d, name, y]) => { const month = MONTH_OF.get(name!.toLowerCase()); return month ? { y: Number(y), m: month.at, d: d === undefined ? null : Number(d), languages: month.languages } : null; }],
  [new RegExp(String.raw`^(${NAME})\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})(?!\d)`, 'iu'), ([, name, d, y]) => { const month = MONTH_OF.get(name!.toLowerCase()); return month ? { y: Number(y), m: month.at, d: Number(d), languages: month.languages } : null; }],
];
/** "October to November 2026": the first one has the year of the second. */
const MONTH_ALONE = new RegExp(String.raw`^(${NAME})`, 'iu');
const UNTIL = /^\s*(?:-|–|—|~|〜|～|to|until|till|through|bis|à|au|jusqu['’]à|a|al|hasta|até|tot|से|إلى|حتى)(?![\p{L}\p{M}])\s*/iu;
function dayAt(text: string): { day: Day; rest: string } | null {
  for (const [pattern, read] of DAYS) {
    const found = pattern.exec(text);
    const day = found && read(found);
    if (day && day.m >= 0 && day.m < 12 && (day.d === null || (day.d > 0 && day.d < 32))) return { day, rest: text.slice(found[0].length) };
  }
  return null;
}
function spanOf(line: string): [Day, Day] | null {
  const alone = MONTH_ALONE.exec(line);
  const month = alone && MONTH_OF.get(alone[1]!.toLowerCase());
  const begins = month && UNTIL.test(line.slice(alone[0].length)) ? { day: { y: Number.NaN, m: month.at, d: null, languages: month.languages }, rest: line.slice(alone[0].length) } : dayAt(line);
  const ends = begins && UNTIL.test(begins.rest) ? dayAt(begins.rest.replace(UNTIL, '')) : null;
  if (!begins || !ends || ends.rest !== '') return null;
  const first = Number.isNaN(begins.day.y) ? { ...begins.day, y: ends.day.y } : begins.day;
  return (first.d === null) === (ends.day.d === null) && Date.UTC(first.y, first.m, first.d ?? 1) < Date.UTC(ends.day.y, ends.day.m, ends.day.d ?? 1) ? [first, ends.day] : null;
}
/** "As of 31 December 2026" is that day. */
const AS_OF = /^(?:as of|as at|per|by|stand|am|zum|au|le|al|el|op|on|a partir de)(?=\s+\d)\s+/iu;
const AND = /^\s*(?:(?:,\s*)?(?:and|und|et|y|e|en|और|と|vs\.?|versus|against|compared (?:to|with)|gegen|gegenüber|im vergleich (?:zu|mit)|verglichen mit|par rapport à|comparé à|frente a|की तुलना में|مقارنة ب|مقابل)(?![\p{L}\p{M}])|[,、،&+/]|و)\s*/iu;
/** "November 2026 and October 2026", "October and November 2026": up to four of them, in the order in which they stand there. */
function someOf(line: string): Day[] | null {
  const days: Day[] = [];
  let rest = line;
  for (;;) {
    const alone = MONTH_ALONE.exec(rest);
    const month = alone && MONTH_OF.get(alone[1]!.toLowerCase());
    const one = month && AND.test(rest.slice(alone[0].length)) ? { day: { y: Number.NaN, m: month.at, d: null, languages: month.languages }, rest: rest.slice(alone[0].length) } : dayAt(rest);
    if (!one || days.length === 4) return null;
    days.push(one.day);
    if (one.rest === '') break;
    if (!AND.test(one.rest)) return null;
    rest = one.rest.replace(AND, '');
  }
  // a month without a year has the one behind it
  return days.map((day, at) => (Number.isNaN(day.y) ? { ...day, y: days.slice(at).find(({ y }) => !Number.isNaN(y))!.y } : day));
}
/** What says that a number is about now. The card says when it was asked, so it needs no word more, least of all one of another language. */
const NOW = /^(?:as of |stand )?(?:now|today|currently|current|right now|at the moment|jetzt|heute|aktuell|zurzeit|zur zeit|derzeit|momentan|aujourd['’]hui|maintenant|actuellement|ahora|hoy|actualmente|adesso|oggi|attualmente|agora|hoje|atualmente|nu|vandaag|現在|今|今日|本日|目前|现在|今天|当前|지금|현재|오늘|अभी|आज|वर्तमान|الآن|اليوم|حاليا|حاليًا)$/iu;

/**
 * The time that a model says, in the language of the question: a month, a day, some of them, or from one to another. Null: it only says that it is about now. Everything else stays as it is, such as "last
 * week" and "Q4 2026". A small model writes "Dezember 2026" below an English question, because the papers of the company are German, and "2026-12-31" below each.
 */
export function timeAsAsked(line: string, question: string): string | null {
  if (NOW.test(line)) return null;
  const plain = plainDigits(line).replace(AS_OF, '');
  const span = spanOf(plain);
  const days = span ?? someOf(plain);
  if (!days) return line;
  const language = languageOf(question) ?? monthIn(question, days[0]!);
  if (language === null || days.every(({ languages }) => languages?.includes(language))) return line;
  const formOf = ({ d }: Day) => written(language, question, { year: 'numeric', month: 'long', ...(d !== null && { day: 'numeric' }) });
  const dates = days.map(({ y, m, d }) => new Date(Date.UTC(y, m, d ?? 15)));
  const each = dates.map((date, at) => formOf(days[at]!).format(date));
  // Japanese has no range with the month as a word
  const said = !span ? new Intl.ListFormat(language, { type: 'conjunction' }).format(each) : language === 'ja' ? each.join('～') : formOf(span[0]).formatRange(dates[0]!, dates[1]!);
  return `${said[0]!.toUpperCase()}${said.slice(1)}`;
}
/** Of a question that is too short to say its language: the language of the month that it names, when it is this one. */
function monthIn(question: string, { y, m }: Day): string | null {
  const named = [...plainDigits(question).matchAll(new RegExp(String.raw`(${NAME})\s+(?:de\s+|of\s+)?(\d{4})(?!\d)`, 'gu'))].findLast(([, name, year]) => Number(year) === y && MONTH_OF.get(name!.toLowerCase())?.at === m)?.[1];
  return named === undefined ? null : MONTH_OF.get(named.toLowerCase())!.languages[0]!;
}

// ── words for a time that goes by today ─────────────────────────────────────

const any = (...parts: readonly string[]): string => `(?:${parts.join('|')})`;
/** A whole word, in letters that have spaces between words. */
const word = (pattern: string): string => String.raw`(?<![\p{L}\p{M}])${pattern}(?![\p{L}\p{M}])`;
const N = String.raw`(?:\d+\s+)?`;
/** "This year" in every language of the app, and in Hindi, Arabic and Dutch. */
const THIS_YEAR = any(
  word('this year'), word('diese[nmrs]? Jahr(?:e?s)?'), word('cette année'), word('este año'), word(`quest['’]anno`), word('(?:n?este) ano'), word('dit jaar'), '今年', '本年', '올해', word('इस (?:साल|वर्ष)'), word('هذا العام'), word('هذه السنة'),
);
const THIS_MONTH = any(
  word('this month'), word('diese[nmrs]? Monat(?:e?s)?'), word('ce mois'), word('este mes'), word('questo mese'), word('(?:n?este) mês'), word('deze maand'), '今月', '本月', '这个?月', String.raw`이번\s?달`, word('इस (?:महीने|माह)'), word('هذا الشهر'),
);
const THIS_ONE = new RegExp(`(${THIS_YEAR})|${THIS_MONTH}`, 'iu');
/** "This year" or "this month" in a question, and the year or the month of today (`2027-01-01`). Null: the question names none. */
export function thisOneIn(question: string, today: string): { said: string; is: string } | null {
  const found = THIS_ONE.exec(question.replace(/\s+/g, ' '));
  return found && { said: found[0], is: today.slice(0, found[1] ? 4 : 7) };
}

const A_TIME = new RegExp(any(
  String.raw`(?<!\d)(?:19|20)\d\d(?!\d)`, THIS_YEAR, THIS_MONTH,
  word(`(?:last|this|past|previous) ${N}(?:day|week|month|quarter|year|season)s?`), word('yesterday'),
  word(`(?:letzte|diese|vorige|vergangene)[nmrs]? ${N}(?:Tage?|Wochen?|Monate?|Quartale?|Jahre?)[ns]?`), word('gestern'),
  word(`(?:derni(?:er|ère)s?|ce|cette|ces) ${N}(?:jours?|semaines?|mois|trimestres?|années?|ans?)`), word('(?:jour|semaine|mois|trimestre|année|an)s? (?:derni(?:er|ère)s?|passée?s?|précédente?s?)'), word('hier'),
  word(`(?:últim[oa]s?|pasad[oa]s?|est[ea]|passad[oa]s?|n?est[ea]) ${N}(?:días?|dias?|semanas?|mes(?:es)?|mês|trimestres?|años?|anos?)`), word('(?:día|dia|semana|mes|mês|trimestre|año|ano)s? (?:pasad[oa]s?|passad[oa]s?|anterior(?:es)?)'), word('ayer|ontem'),
  word(`(?:ultim[oiae]|scors[oiae]|quest[oiae]|passat[oiae]) ${N}(?:giorn[oi]|settiman[ae]|mes[ei]|trimestr[ei]|ann[oi])`), word('(?:giorno|settimana|mese|trimestre|anno) (?:scors[oa]|passat[oa]|precedente)'), word('ieri'),
  word(`(?:afgelopen|vorige?|laatste|deze|dit) ${N}(?:dag(?:en)?|week|weken|maand(?:en)?|kwartaal|kwartalen|jaar|jaren)`), word('gisteren'),
  '昨年|去年|先月|先週|今週|昨日|(?:前|今)四半期|(?:過去|直近)[の ]?\\d+ ?(?:日|週|か月|ヶ月|カ月|年)', '上个?月|上周|本周|这周|昨天|(?:上个?|本)季度|(?:过去|最近) ?\\d+ ?(?:天|周|个月|年)',
  String.raw`작년|지난해|지난\s?(?:\d+\s?)?(?:달|주|분기|일|개월|년)|이번\s?(?:주|분기)|어제`,
  word(`(?:पिछल[ेीा]|बीते|इस) ${N}(?:दिन|दिनों|सप्ताह|हफ़्ते|हफ्ते|महीने|महीनों|तिमाही|साल|वर्ष|सालों)`),
  word('(?:العام|السنة|الشهر|الأسبوع|الربع) (?:الماضي|الماضية|السابق|السابقة|الحالي|الحالية)'), word(`آخر ${N}(?:يوم|يومًا|أيام|أسابيع|أشهر|شهر|شهرًا|سنوات)`), word('هذا (?:الأسبوع|الربع)'), word('أمس'),
), 'iu');
/** The times that somebody names in a question, one after the other: years, "last quarter". */
export const timesIn = (question: string): string[] => plainDigits(question).replace(/\s+/g, ' ').match(new RegExp(A_TIME, 'giu')) ?? [];
/** "1 October to …", "October until …": the day behind it ends a span. "Au 31 décembre 2026" alone is that day. */
function endsSpan(before: string): boolean {
  const found = new RegExp(String.raw`(?<![\p{L}\p{M}\p{N}])([\p{L}\p{M}\p{N}]+)\.?\s*(?:${UNTIL.source.slice(1)})$`, 'iu').exec(before);
  return found !== null && (/^\d+(?:st|nd|rd|th|er)?$/iu.test(found[1]!) || MONTH_OF.has(found[1]!.toLowerCase()));
}
/** "31.12.2026" and "12/31/2026", when it is this day: with digits alone nobody knows which one is the month of any other. */
function inDigits(text: string, today: string): { day: Day; rest: string } | null {
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  const found = new RegExp(String.raw`^(?:0?${d}([./-])0?${m}\1|0?${m}/0?${d}/)${y}(?!\d)`, 'u').exec(text);
  return found && { day: { y, m: m - 1, d, languages: null }, rest: text.slice(found[0].length) };
}
/** "How much is overdue on 31 December 2026?", asked on this day, is about now: the day as it was said. Null: the question names another time too, or none that is the day of today (`2026-12-31`). */
export function saidAsToday(question: string, today: string): string | null {
  const plain = plainDigits(question).replace(/\s+/g, ' ');
  for (const { index } of plain.matchAll(/(?<![\p{L}\p{M}\p{N}.-])[\p{L}\p{N}]/gu)) {
    const text = plain.slice(index);
    const found = dayAt(text) ?? inDigits(text, today);
    if (found === null || found.day.d === null || new Date(Date.UTC(found.day.y, found.day.m, found.day.d)).toISOString().slice(0, 10) !== today) continue;
    const before = plain.slice(0, index);
    return endsSpan(before) || timesIn(`${before} ${found.rest}`).length > 0 ? null : text.slice(0, text.length - found.rest.length);
  }
  return null;
}
/** The first one. Null: none that can be told from other words. */
export const timeIn = (question: string): string | null => timesIn(question)[0] ?? null;

// ── months by their names ───────────────────────────────────────────────────

/** How people shorten them. What is a word of its own as well is left out: "may", "mag", "ago" and "set". */
const SHORT: ReadonlyArray<readonly string[]> = [
  ['jan', 'janv', 'ene', 'gen', 'jänner'], ['feb', 'febr', 'févr', 'fév', 'fev'], ['mar', 'mär', 'mrz', 'mrt'], ['apr', 'avr', 'abr'], [], ['jun', 'giu'], ['jul', 'juil', 'lug'], ['aug'], ['sep', 'sept'], ['oct', 'okt', 'ott'], ['nov'], ['dec', 'dez', 'déc', 'dic'],
];
/** Names that are words too: a month only behind "in" or before a year. */
const ALSO_WORDS = new Set(['may', 'march', 'mars', 'marzo', 'mai', 'mei', 'mar', 'sept', 'gen', 'jan', 'set']);
const BEFORE_MONTH = /(?:^|[\s(,])(?:in|of|since|until|till|by|from|to|and|during|for|through|im|seit|bis|ab|von|vom|und|en|de|du|depuis|et|au|desde|hasta|y|a|di|da|a|à|e|em|até|van|tot|sinds|this|last|next)\s+$/iu;
/** "After February" and "before March" begin and end beside the month, and not in it. */
const BESIDE_MONTH = /(?:^|[\s(,])(?:after|before|nach|vor|après|avant|después de|antes de|dopo|prima di|depois de|na|voor|nach dem|vor dem)\s+(?:the (?:end|beginning) of\s+)?$/iu;
const YEAR_BEHIND = /^\.?,?\s*(?:de\s+|of\s+|['’]\d\d(?!\d)|(?:19|20)\d\d(?!\d))/iu;
/** "3月" and "3월" are months, and "3か月" and "3개월" are how many. */
const BY_NUMBER = /(?<!\d)(1[0-2]|0?[1-9])\s?[月월](?!\p{N})/gu;
/** The months that somebody asks about, also shortened: 1 is January. */
export function monthsIn(question: string): Array<{ said: string; month: number }> {
  const text = plainDigits(question).replace(/\s+/g, ' ');
  const named = [...text.matchAll(/(?<![\p{L}\p{M}\p{N}])[\p{L}\p{M}]{3,}(?![\p{L}\p{M}])/gu)].flatMap(({ 0: said, index }) => {
    const word = said.toLowerCase();
    const short = SHORT.findIndex((all) => all.includes(word));
    const at = MONTH_OF.get(word)?.at ?? (short < 0 ? undefined : short);
    const isOne = at !== undefined && !BESIDE_MONTH.test(text.slice(0, index)) && (!ALSO_WORDS.has(word) || BEFORE_MONTH.test(text.slice(0, index)) || YEAR_BEHIND.test(text.slice(index + said.length)));
    return isOne ? [{ said, month: at + 1 }] : [];
  });
  return [...named, ...[...text.matchAll(BY_NUMBER)].map(([said, month]) => ({ said, month: Number(month) }))];
}

const ORDINALS: ReadonlyArray<readonly string[]> = [
  ['first', 'erste[nsr]?', 'premier', 'primer', 'primo', 'primeiro', 'eerste'], ['second', 'zweite[nsr]?', 'deuxième', 'second', 'segundo', 'secondo', 'tweede'],
  ['third', 'dritte[nsr]?', 'troisième', 'tercer', 'terzo', 'terceiro', 'derde'], ['fourth', 'vierte[nsr]?', 'quatrième', 'cuarto', 'quarto', 'vierde'],
];
const QUARTER = '(?:quarter|quartals?|trimestre|kwartaal)';
const IN_WORDS = ORDINALS.map((words) => new RegExp(word(`(?:${words.join('|')}) ${QUARTER}`), 'iu'));
const IN_FIGURES = /(?<![\p{L}\p{M}\p{N}])(?:q([1-4])(?![\p{L}\p{N}])|([1-4])(?:\.|st|nd|rd|th|er|e|ème|º|°)? ?(?:quarter|quartals?|trimestre|kwartaal)(?![\p{L}\p{M}])|第?([1-4一二三四])(?:四半期|季度)|([1-4])분기)/iu;
/** The quarter that somebody asks about, such as "4. Quartal": 1 begins in January. Null: none, or more than one of them. */
export function quarterIn(question: string): { said: string; quarter: number } | null {
  const text = plainDigits(question).replace(/\s+/g, ' ');
  const figures = IN_FIGURES.exec(text);
  const all = [
    ...(figures ? [{ said: figures[0], quarter: Number((figures[1] ?? figures[2] ?? figures[3] ?? figures[4])!.replace(/[一二三四]/, (sign) => String('一二三四'.indexOf(sign) + 1))) }] : []),
    ...IN_WORDS.flatMap((words, at) => { const found = words.exec(text); return found ? [{ said: found[0], quarter: at + 1 }] : []; }),
  ];
  const isMore = figures !== null && IN_FIGURES.test(text.slice(figures.index + figures[0].length));
  return all.length === 1 && !isMore ? all[0]! : null;
}

const anyOf = (...all: string[]): string => word(`(?:${all.join('|')})`);
/**
 * Words by which somebody judges, in the languages of the product and two more: whoever asks for the best customers, the large ones or the important ones has a picture of them, and no column says it. Not the
 * largest: the number behind it says that. Not "how large is our share", "best sellers", the "bon de commande" and "grands comptes", the French name for key accounts.
 */
const JUDGED = new RegExp([
  String.raw`(?<!\bhow\s)${anyOf('large', 'big', 'small')}`,
  anyOf(String.raw`(?:best|worst)(?![ -]sell)`, 'good', 'bad', 'important', 'loyal', 'valuable'),
  String.raw`(?<!\b(?:wie|am)\s)${anyOf('beste[nrs]?', 'gute[nrs]?', 'schlechte(?:ste)?[nrs]?', 'gro(?:ß|ss)e[nrs]?', 'kleine[nrs]?', 'wichtige[nrs]?', 'treue[nr]?')}`,
  String.raw`(?<!\b(?:plus|moins|m[áa]s|menos|pi[ùu]|meno|mais)\s)${anyOf(String.raw`grande?s(?!\s+(?:comptes|cuentas|contas))`, 'gros(?:ses)?', 'petite?s', 'importante?s', 'mauvais(?:es)?', 'fid[èe]les', 'peque[ñn][oa]s', 'leales', 'fieles', 'grandi', 'piccol[ie]', 'importanti', 'fedeli', 'pequen[oa]s', 'fi[ée]is')}`,
  anyOf(String.raw`meilleure?s?(?!\s+ventes?)`, 'mejor(?:es)?', 'buen[oa]s', 'miglior[ei]?', 'melhor(?:es)?', 'boas'),
  '大口|小口|優良|良い|重要な|大きな|大客户|最好的?|优质|重要|최고의|우수한?|좋은|중요한',
  String.raw`(?<!सबसे\s)${anyOf('बड़े', 'बड़ी', 'छोटे')}`,
  anyOf(String.raw`(?:सबसे\s+)?अच्छे`, 'बेहतरीन', 'महत्वपूर्ण', '(?:ال)?كبار', 'الكبيرة', 'أفضل', 'المهم(?:ين|ة)', 'الجيد(?:ين|ة)', 'الصغار'),
].map((one) => `(?:${one})`).join('|'), 'iu');
/** "Our best customers by turnover": by what, the question says itself. */
const BY_WHAT = new RegExp(`^.{0,40}?${anyOf('by', 'nach', 'par', 'por', 'per', 'selon', 'seg[úu]n', 'secondo', 'segundo', 'gemessen', 'measured')}`, 'iu');
/** The word by which a question judges somebody or something, as it was said, such as "best" or "gros". Null: there is none, or the question says by what. */
export function judgedIn(question: string): string | null {
  const found = JUDGED.exec(question.normalize('NFC'));
  return found === null || BY_WHAT.test(question.normalize('NFC').slice(found.index + found[0].length)) ? null : found[0];
}
