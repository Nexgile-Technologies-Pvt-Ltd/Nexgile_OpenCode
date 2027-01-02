/**
 * A number of the company map as the target of a requirement (USE-5, docs/specs/measurements.md#a-number-of-the-company-map-as-a-target): "… and the number returns paid on time SHALL stay above
 * 95 %". The sentence is the one place where the target stands: nothing is kept beside it, so it can be written, reviewed and approved as every other sentence, and another tool reads the same.
 *
 * Read are English, German and French. What is not plain is no target, and nobody is told that a target was reached which the sentence does not say:
 *
 * - a second number in the sentence, a range, or a unit that the value does not have;
 * - a condition: "WHEN open claims are more than 50 THEN THE SYSTEM SHALL warn" wants nothing of the open claims;
 * - something else than the whole number: "the revenue growth", "open claims of a customer", "at most 3 per customer", "customers with a revenue above 1,000 EUR".
 *
 * So between the name and the side stand only words of being, staying and moving, and behind the amount nothing that makes another number of it. "a year" and "per month" are read: in which days the
 * target counts (`periodOfTarget`).
 *
 * Pure and browser-safe.
 */
import { withoutEnd } from './text-ends.ts';

export const NUMBER_TARGET_SIDES = ['above', 'at_least', 'below', 'at_most'] as const;
export type NumberTargetSide = (typeof NUMBER_TARGET_SIDES)[number];
export interface NumberTarget {
  is: NumberTargetSide;
  value: number;
  /** As it is written: `%`, `days`, `EUR`. Null: none. */
  unit: string | null;
  /** The words of the sentence: `above 95 %`, `above 1,000,000 EUR a year`. */
  text: string;
}
export const TARGET_PERIODS = ['day', 'week', 'month', 'quarter', 'year'] as const;
export type TargetPeriod = (typeof TARGET_PERIODS)[number];

const before = '(?<![\\p{L}\\p{N}])';
const after = '(?![\\p{L}\\p{N}])';
/** What turns a side round comes first: "not below" is "at least". */
const SIDES: ReadonlyArray<readonly [NumberTargetSide, RegExp]> = (
  [
    ['at_least', 'at least|(?:not|never|no) (?:(?:be|drop|fall|go|sink) )?(?:below|under|less than|lower than|fewer than)|a minimum of|mindestens|wenigstens|(?:nicht|nie(?:mals)?) (?:unter|weniger als)|au moins|au minimum|≥|>='],
    ['at_most', 'at most|(?:not|never|no) (?:(?:be|rise|go|get|grow) )?(?:above|over|more than|higher than|longer than|exceed(?:ing)?)|a maximum of|up to|höchstens|maximal|(?:nicht|nie(?:mals)?) (?:über|mehr als|länger als)|bis zu|au plus|au maximum|≤|<='],
    ['above', 'above|over|more than|greater than|higher than|exceeds?|über|mehr als|höher als|größer als|oberhalb von|au-dessus de|plus de|supérieure? à|>'],
    ['below', 'below|under|less than|fewer than|lower than|shorter than|unter|weniger als|kleiner als|kürzer als|unterhalb von|en dessous de|au-dessous de|moins de|inférieure? à|<'],
  ] as const
).map(([side, words]) => [side, new RegExp(`(?:${words.split('|').map((word) => (/^\p{L}|^\(/u.test(word) ? `${before}${word}${after}` : word)).join('|')})`, 'iu')]);
/** French splits its negation around the verb: "ne dépasse pas", "ne doit pas dépasser". */
const FRENCH_NOT = /(?<!\p{L})n(?:e |['’])[^.;]{0,40}?(?:dépasse\p{L}*\s+(?:pas|jamais)|(?:pas|jamais)\s+dépasser)(?!\p{L})/iu;

const AMOUNT = /^\s*(?:(€|\$|£|EUR|USD|GBP|CHF)\s?)?([-−]?\d+(?:[  .,'’]\d{3})*(?:[.,]\d+)?|[-−]?\d+(?:[.,]\d+)?)(?:\s?(million(?:s|en)?|mio\.?|millions? d['’]|thousand|tausend|tsd\.?|k)(?![\p{L}]))?(?:\s?(%|‰|€|\$|£)|\s?(?:de )?(\p{L}[\p{L}.]{0,19}))?/iu;
const MANY: ReadonlyArray<readonly [RegExp, number]> = [[/^(?:mi|millions? d)/iu, 1_000_000], [/^(?:k|t)/iu, 1_000]];

/** What the words around a name say. In one list for the three languages: a word of one of them means nothing else in another. */
const list = (words: string): string => `${before}(?:${words})${after}`;
const WISH = 'shall|must|should|will|has to|have to|needs? to|muss|müssen|soll|sollen|sollte|sollten|darf|dürfen|doit|doivent|devra|devront';
const WISHED = new RegExp(list(`${WISH}|then|dann|alors`), 'giu');
const IF = new RegExp(list("when|whenever|while|if|where|once|until|unless|whether|whose|as soon as|as long as|in case|wenn|falls|sobald|solange|während|sofern|ob|bis|deren|dessen|si|s['’]il|quand|lorsque|dès que|tant que|dont"), 'giu');
/** What may stand between the name and the side. */
const STAYS = 'be|is|are|being|stays?|remains?|keeps?|kept|holds?|held|lies?|falls?|drops?|sinks?|rises?|grows?|gets?|goes|go|comes?|increases?|decreases?|ist|sind|sein|bleibt|bleiben|liegt|liegen|beträgt|betragen|sinkt|sinken|fällt|fallen|steigt|steigen|hält|halten|gehalten|werden|est|sont|être|reste|restent|rester|demeurer?|tomber?|descendre?|passer?|dépasser';
const PLAIN_MIDDLE = new RegExp(`^[\\s:|]*(?:(?:${WISH}|${STAYS}|not|never|always|at all times|to|on average|nicht|nie|niemals|immer|stets|dauerhaft|auf|zu|im Schnitt|durchschnittlich|ne|n['’]|pas|jamais|toujours|en moyenne)(?![\\p{L}\\p{N}])[\\s,]*)*$`, 'iu');
const STAYING = new RegExp(list(STAYS), 'iu');
const KEEPS = new RegExp(list('keep|hold|bring|get|push|lower|raise|reduce|increase|grow|maintain|halten|bringen|senken|steigern|maintenir|garder|ramener|porter'), 'iu');
const MAKES_SURE = new RegExp(list('sure|ensures?|guarantees?|sicherstellen|sicher|gewährleisten|sorgen|assurer|garantir|veiller'), 'iu');
const ARTICLES = "(?:(?:the|our|all|a|an|number|count|amount|value|total|sum|of|die|der|das|den|dem|unsere?[nmrs]?|alle[rn]?|zahl|anzahl|summe|wert|höhe|von|le|la|les|l['’]|de|des|du|d['’]|nos|notre|nombre|montant|valeur|total)(?![\\p{L}\\p{N}])\\s*)*$";
const ALONE = new RegExp(`(?:^|[:|,]|${list('and|und|et|that|dass|que')})[^\\p{L}\\p{N}]*${ARTICLES}`, 'iu');
const THAT = new RegExp(`${list('that|dass|que')}\\s*${ARTICLES}`, 'iu');
/** Of or in something, or only a share of it, or what it is for one of many. */
const OF_ANOTHER = new RegExp(`(?:(?<!${list('number|count|amount|value|total|sum')}\\s)${before}(?:of|in|with|about|for|from|without|per|between|by|mit|ohne|für|aus|bei|über|avec|sans|pour|sur)|(?<!${before}(?:company|shop|business|firm|organi[sz]ation))['’]s|${before}(?:average|mean|median|highest|lowest|largest|smallest|durchschnittlich\\p{L}*|mittlere\\p{L}*|höchste\\p{L}*|niedrigste\\p{L}*)|(?!${before}(?:zahl|anzahl|summe|wert|höhe|muss|soll|darf|dann|dass|wenn)\\s)${before}\\p{L}{4,}\\s+(?:der|des|von|vom)|(?!${before}(?:nombre|montant|valeur|total|somme)\\s)${before}\\p{L}{3,}\\s+(?:de|du|des|d['’]))\\s*(?:(?:the|our|all|a|an|our|le|la|les|l['’]|nos|notre|den|dem|der|die|das)(?![\\p{L}])\\s*)*$`, 'iu');
const END_OF_IT = new RegExp(`^\\s*(?:$|[,:)|»”"]|(?:and|but|und|aber|sondern|et|mais|at all times|at any time|always|now|on average|jederzeit|immer|en permanence|toujours|${STAYS}|${WISH}|(?:by|until|bis|bis zum|d['’]ici|avant) (?:the )?(?:end of |ende |la fin de |fin )?(?:\\p{L}+ )?20\\d\\d)${after})`, 'iu');

const UNITS: ReadonlyArray<readonly [TargetPeriod, string]> = [['day', 'day|tage?s?|jour'], ['week', 'week|wochen?|semaine'], ['month', 'month|monate?s?|mois'], ['quarter', 'quarter|quartals?|trimestre'], ['year', 'year|jahre?s?|an|année']];
const EACH = "in (?:a|any|each|every|one)|a|an|per|each|every|pro|je|jede[mnrs]?|im|am|in (?:der|jedem|jeder|einem|einer)|par|chaque|l['’]";
const PERIODS = UNITS.map(([per, unit]) => [per, new RegExp(`${before}(?:${EACH})\\s?(?:${unit})${after}`, 'iu')] as const);
const EVERY: ReadonlyArray<readonly [TargetPeriod, RegExp]> = [
  ['day', /(?<!\p{L})(?:daily|täglich\p{L}*|quotidien\p{L}*)(?!\p{L})/iu], ['week', /(?<!\p{L})(?:weekly|wöchentlich\p{L}*|hebdomadaire)(?!\p{L})/iu], ['month', /(?<!\p{L})(?:monthly|monatlich\p{L}*|mensuel\p{L}*)(?!\p{L})/iu],
  ['quarter', /(?<!\p{L})(?:quarterly|vierteljährlich\p{L}*|quartalsweise|trimestriel\p{L}*)(?!\p{L})/iu], ['year', /(?<!\p{L})(?:yearly|annual(?:ly)?|(?<!viertel)jährlich\p{L}*|annuel\p{L}*)(?!\p{L})/iu],
];
/** The first period that a text names, with its words. */
function periodIn(text: string): { per: TargetPeriod; at: number; words: string } | null {
  const found = [...PERIODS, ...EVERY].flatMap(([per, is]) => { const match = is.exec(text); return match ? [{ per, at: match.index, words: match[0] }] : []; });
  return found.sort((a, b) => a.at - b.at || b.words.length - a.words.length)[0] ?? null;
}
/** In which days the target counts: "above 1,000,000 EUR a year". Null: the sentence does not say. */
export const periodOfTarget = ({ text }: Pick<NumberTarget, 'text'>): TargetPeriod | null => periodIn(text)?.per ?? null;
const NO_UNIT = /^(?:and|or|at|in|on|of|for|to|by|from|when|while|then|und|oder|am|im|in|an|auf|für|bis|von|wenn|dann|et|ou|en|à|au|pour|de|par|per|pro|each|every|always|now|je|jede[mnrs]?|a|an|but|aber|mais|chaque|daily|weekly|monthly|quarterly|yearly|annually|jederzeit|immer|täglich|wöchentlich|monatlich|jährlich|toujours)$/iu;
const IS_VERB = new RegExp(`^(?:${STAYS}|${WISH})$`, 'iu');
const PERCENT = /^(?:%|percent|per cent|prozent|pourcent|pour cent)$/iu;

/** Words of a language that writes 90.000 for ninety thousand. */
const DOTS = /^(?:mindestens|wenigstens|nicht|nie|höchstens|maximal|bis|über|mehr|höher|größer|oberhalb|unter|weniger|kleiner|kürzer|au|plus|sup|ne?(?:\s|['’])|en|moins|inf)/iu;
/** `95`, `1,200,000`, `1.234,5`, `0,5`. `dots`: in a language that writes 90.000 for ninety thousand. Null: nobody can say which of the marks is which. */
export function amountOf(written: string, dots = false): number | null {
  const text = written.replace(/[  '’]/g, '').replace('−', '-');
  const [, whole, mark, part] = /^(-?\d+(?:[.,]\d{3})*)(?:([.,])(\d+))?$/.exec(text) ?? [];
  if (whole === undefined) return null;
  const groups = /[.,]/.exec(whole)?.[0];
  // "1.200" alone is twelve hundred in one language and one and a bit in the other
  if (groups !== undefined && mark === undefined && whole.split(groups).length === 2) return /^-?0/.test(whole) ? Number(whole.replace(',', '.')) : (groups === ',') !== dots ? Number(whole.replace(groups, '')) : null;
  if (groups !== undefined && mark === groups) return null;
  const value = Number(`${whole.replace(/[.,]/g, '')}${part === undefined ? '' : `.${part}`}`);
  return Number.isFinite(value) ? value : null;
}

/** Where the sentence around a place begins and ends. A point inside a number ends none, and that of "1,5 Mio." neither. */
function sentenceAround(text: string, from: number, to: number): [start: number, end: number] {
  let start = 0;
  for (const match of text.slice(0, from).matchAll(/(?<!\d\s?(?:Mio|Tsd))[.!?;](?=\s)|[。！？；]/gu)) start = match.index + match[0].length;
  const end = /(?<!\d\s?(?:Mio|Tsd))[.!?;](?=\s|$)|[。！？；]/u.exec(text.slice(to));
  return [start, end ? to + end.index : text.length];
}

const last = (words: RegExp, text: string): number => [...text.matchAll(words)].at(-1)?.index ?? -1;

/** Whether the sentence wants something of the number itself. `lead`: what stands before its name, `middle`: between the name and the side, `tail`: behind the amount. */
function isOfTheNumber(lead: string, middle: string, tail: string): boolean {
  if (!PLAIN_MIDDLE.test(middle) || OF_ANOTHER.test(lead)) return false;
  const [wished, condition] = [last(WISHED, `${lead} ${middle}`), last(IF, lead)];
  if (condition > wished) return false;
  if (middle.search(WISHED) >= 0) return true;
  const isWished = wished >= 0;
  const clause = lead.slice(Math.max(0, wished));
  // "… so early that returns paid on time stays above 95 %", and not "… shows that open claims are above 50"
  if (STAYING.test(middle)) return ALONE.test(lead) && (!isWished || !THAT.test(lead) || MAKES_SURE.test(clause) || !/^(?:is|are|ist|sind|est|sont)(?!\p{L})/iu.test(middle));
  // "SHALL keep open claims below 50", "MUSS der Umsatz über 1.000 EUR bleiben", and not "Open claims above 50 SHALL be red"
  if (isWished) return KEEPS.test(clause) || STAYING.test(tail);
  return ALONE.test(lead) && tail.search(WISHED) < 0;
}

/** What the sentence wants of the number whose name stands from `from` to `to`. Null: nothing that a program could compare. */
export function numberTargetAt(text: string, from: number, to: number): NumberTarget | null {
  const [start, end] = sentenceAround(text, from, to);
  const rest = text.slice(to, end).replace(/[*_`]/gu, '');
  const found = [...SIDES.flatMap(([is, words]) => { const match = words.exec(rest); return match ? [{ is, at: match.index, words: match[0] }] : []; })];
  const french = FRENCH_NOT.exec(rest);
  if (french) found.push({ is: 'at_most', at: french.index, words: french[0] });
  // the first one, and of two at one place the longer one
  const [side, ...others] = found.sort((a, b) => a.at - b.at || b.words.length - a.words.length);
  if (!side) return null;
  const tail = rest.slice(side.at + side.words.length);
  const amount = AMOUNT.exec(tail);
  const value = amount === null ? null : amountOf(amount[2]!, DOTS.test(side.words));
  if (amount === null || value === null) return null;
  // "between 90 and 95", "above 95 % and below 99 %": two conditions are not one
  if (others.some((one) => one.at > side.at + side.words.length)) return null;
  const many = MANY.find(([words]) => amount[3] !== undefined && words.test(amount[3]))?.[1] ?? 1;
  const isUnit = amount[5] !== undefined && !NO_UNIT.test(amount[5]) && !IS_VERB.test(amount[5]);
  const unit = amount[1] ?? amount[4] ?? (isUnit ? withoutEnd(amount[5]!, '.') : null);
  const length = isUnit || amount[5] === undefined ? amount[0].length : amount[0].length - amount[5].length;
  const written = tail.slice(0, length).trimEnd();
  let behind = tail.slice(length).replace(/^\s?\/\s?/u, ' per ');
  const marks = (words: string): string => words.replace(/\([^()]*\)/gu, ' ').replace(/[*_`"“”„«»[\]]/gu, ' ').replace(/\s+/gu, ' ');
  let [lead, middle] = [marks(text.slice(start, from)), marks(rest.slice(0, side.at))];
  // "… EUR a year", "EUR/year", and then "the monthly revenue", "revenue per year"
  const after = periodIn(behind);
  let period = '';
  if (after && after.at <= 1) {
    period = after.words;
    behind = behind.slice(after.at + after.words.length);
  } else {
    const between = periodIn(middle);
    if (between) [period, middle] = [between.words, middle.replace(between.words, ' ')];
    const ahead = /(?:^[^\p{L}]*|(?<=[,;] ))(?:[^,]*), (?:the |der |die |das |le |la )?(?:number )?$|\S+\s*$/iu.exec(lead.slice(-400));
    const first = between || !ahead ? null : periodIn(ahead[0]);
    if (first) [period, lead] = [first.words, lead.replace(first.words, ' ')];
  }
  // "in 2027", "in the last 12 months": other days than any that are asked for here
  if (!END_OF_IT.test(behind) || !isOfTheNumber(lead.trimStart(), middle.replace(/\s+/gu, ' ').trim(), behind.replace(/\s+/gu, ' ').trim())) return null;
  return { is: side.is, value: Number((value * many).toPrecision(15)), unit: unit ?? null, text: `${side.words}${written}${period && ` ${period[0]!.toLowerCase()}${period.slice(1)}`}`.replace(/\s+/gu, ' ').trim() };
}

/** Whether both mean the same unit: "percent" and "%". A target without a unit means the one of the number. */
export function isSameUnit(target: string | null, number: string | null): boolean {
  if (target === null) return true;
  if (number === null) return false;
  if (PERCENT.test(target) || PERCENT.test(number)) return PERCENT.test(target) && PERCENT.test(number);
  const plain = (unit: string): string => ({ '€': 'eur', euro: 'eur', euros: 'eur', $: 'usd', dollars: 'usd', '£': 'gbp' })[unit.toLowerCase()] ?? unit.toLowerCase().replace(/(?<=\p{L}{2})(?:s|en|e)$/u, '');
  return plain(target) === plain(number);
}

/** Whether a value, as the company map gives it, is what the sentence wants. Null: the two cannot be compared. */
export function isReached({ is, value, unit }: Pick<NumberTarget, 'is' | 'value' | 'unit'>, now: string | null, unitOfNumber: string | null): boolean | null {
  if (now === null || now.trim() === '' || !isSameUnit(unit, unitOfNumber)) return null;
  const given = Number(now);
  if (!Number.isFinite(given)) return null;
  return is === 'above' ? given > value : is === 'at_least' ? given >= value : is === 'below' ? given < value : given <= value;
}
