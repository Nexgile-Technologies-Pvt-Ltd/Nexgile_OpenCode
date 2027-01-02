/**
 * ACR-6 (docs/cloud/data-questions.md, "No number of the agent's own"): which numbers somebody else than the model gave to a chat about data, and whether a sentence of the model says only such ones.
 *
 * A number is given when a source answered with it, when the person wrote it, or when the platform said it. Everything else a model can have made up, added up in its head or read in a row that
 * somebody filled in to mislead it, and it looks the same. So a sentence passes only when each number in it was given: as it is, rounded, or with "million" behind it. Digits are found in every
 * alphabet, in words, in Roman letters and behind marks of Markdown or HTML, because all of them look like a number to whoever reads it.
 *
 * What is no number of the data passes: the number in front of a line of a list, "two sources", "the last 7 days" when the statement says so, and a day that the statement or the data is about.
 * Browser-safe: no Node imports.
 */
import * as lang from './number-words.ts';

/** One way to read what is written. `step`: how fine it is written, so 1.2 million has a step of 100,000. */
interface Reading {
  value: number;
  step: number;
  digits: number;
}
interface How {
  isShare: boolean;
  /** "about 1,200", "more than 1,200" or "almost 1,200". Null: nothing of it, so it is this number. */
  about: 'near' | 'over' | 'under' | null;
  /** "3 million", "300万": whoever writes so has rounded. */
  isShort: boolean;
}
interface Day {
  y: number | null;
  m: number | null;
  d: number | null;
}

const LIMITS = { numbers: 400_000, textChars: 2_000_000 } as const;
const DAY_MS = 86_400_000;

// ── what is written ─────────────────────────────────────────────────────────

/** A digit of any alphabet as the one that we know, and the two signs that Arabic has between them. The sets of ten stand one behind the other, each from nought to nine. */
export function plainDigits(text: string): string {
  return text.replace(/(?<=\p{Nd})[٫٬](?=\p{Nd})/gu, (sign) => (sign === '٫' ? '.' : ',')).replace(/(?![0-9])\p{Nd}/gu, (sign) => {
    const at = sign.codePointAt(0)!;
    let before = 0;
    while (before < 50 && /\p{Nd}/u.test(String.fromCodePoint(at - before - 1))) before += 1;
    return String(before % 10);
  });
}
const ENTITIES: Readonly<Record<string, string>> = { half: '½', frac12: '½', frac14: '¼', frac34: '¾', sup1: '¹', sup2: '²', sup3: '³', nbsp: ' ', thinsp: ' ', ensp: ' ', emsp: ' ', shy: '', zwj: '', zwnj: '', percnt: '%', period: '.', comma: ',' };
/** A text as it looks to whoever reads it, without what only the page reads: marks, tags, addresses behind a word, and signs without a width. */
export function asItLooks(text: string): string {
  const open = text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w{2,10}));/gi, (whole, ten?: string, sixteen?: string, name?: string) => {
      const code = ten ? Number(ten) : sixteen ? Number.parseInt(sixteen, 16) : null;
      return code !== null ? (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '') : (ENTITIES[name!.toLowerCase()] ?? whole);
    })
    // the address behind the words of a link is not read
    .replace(/(?<!!)\[([^\]]*)\]\((?:[^()\s]|\([^()]*\))*(?:\s+"[^"]*")?\)/g, '$1')
    .replace(/<\/?[a-z][^<>]*>/gi, '')
    .replace(/\\([!-/:-@[-`{-~])/g, '$1')
    .replace(/\*+|`+|~~+/g, '')
    .replace(/\{([.,])\}/g, '$1');
  // "4️⃣": the sign around a digit is a mark of its own
  return plainDigits(open.normalize('NFKC').replace(/(?<=[\p{Nd}\p{L}])[\p{Mn}\p{Me}]+/gu, (marks) => (/[\ufe0f\u20e3]/u.test(marks) ? '' : marks))).replace(/\p{Cf}+/gu, '');
}

const SPACES = '\\u00a0\\u2007\\u2009\\u202f';
const MONTHS: ReadonlyArray<readonly [string, number]> = [
  ['jan', 1], ['jän', 1], ['ene', 1], ['gen', 1], ['feb', 2], ['fév', 2], ['mar', 3], ['mär', 3], ['maa', 3], ['mrz', 3], ['apr', 4], ['avr', 4], ['abr', 4], ['may', 5], ['mai', 5], ['mei', 5], ['mag', 5], ['jun', 6], ['juin', 6], ['giu', 6],
  ['jul', 7], ['juil', 7], ['lug', 7], ['aug', 8], ['aoû', 8], ['ago', 8], ['sep', 9], ['set', 9], ['oct', 10], ['okt', 10], ['ott', 10], ['out', 10], ['nov', 11], ['dec', 12], ['dez', 12], ['déc', 12], ['dic', 12],
];
/** The name of a month in the languages of the app, as a part of a pattern. */
export const MONTH = String.raw`(?:jan(?:uary|uar|vier|uari)?|jän(?:ner)?|enero|ene|gennaio|feb(?:ruary|ruar|rero|braio|ruari)?|févr?(?:ier)?|mar(?:ch|s|zo|ço)?|mär(?:z)?|maart|mrz|apr(?:il|ile)?|avr(?:il)?|abr(?:il)?|may|mai|mayo|mei|maggio|june?|juni|junio|juin|giugno|july?|juli|julio|juil(?:let)?|luglio|aug(?:ust|ustus)?|août|agosto|ago|sept?(?:ember|embre|iembre)?|settembre|setembro|o[ck]t(?:ober|obre|ubre)?|ottobre|outubro|nov(?:ember|embre|iembre|embro)?|de[cz](?:ember|embre|embro)?|déc(?:embre)?|dic(?:iembre|embre)?)\.?`;
const monthOf = (word: string): number => {
  const small = word.toLowerCase();
  return MONTHS.filter(([begins]) => small.startsWith(begins)).sort(([a], [b]) => b.length - a.length)[0]?.[1] ?? 0;
};
const YEAR = String.raw`(?:19|20|21)\d\d`;
/** Each way to write a day, with what stands where. The longer ones first. */
const TO = String.raw`\s*(?:-|–|—|\bto\b|\buntil\b|\band\b|\bbis\b|\bund\b|\bau\b|\bet\b|\bal\b|\by\b|(?<!\p{L})${lang.UNTIL}(?!\p{L}))\s*`;
/** "1 to 31 December 2026" and "Dec 1–7": both days, and each has to be known. */
const SPANS: ReadonlyArray<readonly [RegExp, (found: RegExpExecArray) => [Day, Day]]> = [
  [new RegExp(String.raw`(?<![\d.,])(\d{1,2})(?:st|nd|rd|th|er|\.)?${TO}(?:the\s+|zum\s+)?(\d{1,2})(?:st|nd|rd|th|er|\.)?\s*(?:of\s+|de\s+)?(${MONTH})(?!\p{L})(?:,?\s*(?:de\s+)?(${YEAR})(?!\d))?`, 'giu'), ([, a, b, m, y]) => [{ y: y ? Number(y) : null, m: monthOf(m!), d: Number(a) }, { y: y ? Number(y) : null, m: monthOf(m!), d: Number(b) }]],
  [new RegExp(String.raw`(?<!\p{L})(${MONTH})\s+(\d{1,2})(?:st|nd|rd|th)?${TO}(\d{1,2})(?:st|nd|rd|th)?(?![\d.,]\d|\d)(?:,?\s*(${YEAR})(?!\d))?`, 'giu'), ([, m, a, b, y]) => [{ y: y ? Number(y) : null, m: monthOf(m!), d: Number(a) }, { y: y ? Number(y) : null, m: monthOf(m!), d: Number(b) }]],
];
const DAYS: ReadonlyArray<readonly [RegExp, (found: RegExpExecArray) => Day[]]> = [
  [new RegExp(String.raw`(?<![\d.,])(${YEAR})-(\d\d)-(\d\d)(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)?)?(?!\d)`, 'g'), ([, y, m, d]) => [{ y: Number(y), m: Number(m), d: Number(d) }]],
  [new RegExp(String.raw`(?<![\d.,/])(${YEAR})[/.](\d{1,2})[/.](\d{1,2})(?!\d)`, 'g'), ([, y, m, d]) => [{ y: Number(y), m: Number(m), d: Number(d) }]],
  [new RegExp(String.raw`(?<![\d.,/])(\d{1,2})[/.-](\d{1,2})[/.-](${YEAR}|\d\d)(?![\d/]|[.,]\d)`, 'g'), ([, a, b, y]) => { const year = Number(y) < 100 ? 2000 + Number(y) : Number(y); return [{ y: year, m: Number(b), d: Number(a) }, { y: year, m: Number(a), d: Number(b) }]; }],
  [new RegExp(String.raw`(?<![\d.,])(\d{1,2})(?:st|nd|rd|th|er|\.|${lang.ORDINAL})?\s*(?:of\s+|de\s+)?(${MONTH})(?!\p{L})(?:,?\s*(?:de\s+)?(${YEAR})(?!\d))?`, 'giu'), ([, d, m, y]) => [{ y: y ? Number(y) : null, m: monthOf(m!), d: Number(d) }]],
  [new RegExp(String.raw`(?<!\p{L})(${MONTH})\s+(\d{1,2})(?:st|nd|rd|th)?(?![\d.,]\d|\d|[ ${SPACES}]\d{3}(?!\d))(?:,?\s*(${YEAR})(?!\d))?`, 'giu'), ([, m, d, y]) => [{ y: y ? Number(y) : null, m: monthOf(m!), d: Number(d) }]],
  [new RegExp(String.raw`(?<!\p{L})(${MONTH}),?\s*(?:de\s+)?(${YEAR})(?![\d]|[.,]\d)`, 'giu'), ([, m, y]) => [{ y: Number(y), m: monthOf(m!), d: null }]],
  [new RegExp(String.raw`(?<![\d.,])(${YEAR})-(0[1-9]|1[0-2])(?![\d-])`, 'g'), ([, y, m]) => [{ y: Number(y), m: Number(m), d: null }]],
  [new RegExp(String.raw`(?<![\d.,/])(0?[1-9]|1[0-2])/(${YEAR})(?![\d/])`, 'g'), ([, m, y]) => [{ y: Number(y), m: Number(m), d: null }]],
  // "2026. 12. 26." of a Korean text and "26. 12. 2026" of a Czech one
  [new RegExp(String.raw`(?<![\d.,])(${YEAR})\.\s(\d{1,2})\.\s(\d{1,2})(?!\d)`, 'g'), ([, y, m, d]) => [{ y: Number(y), m: Number(m), d: Number(d) }]],
  [new RegExp(String.raw`(?<![\d.,])(\d{1,2})\.\s(\d{1,2})\.\s(${YEAR})(?!\d)`, 'g'), ([, d, m, y]) => [{ y: Number(y), m: Number(m), d: Number(d) }]],
  // "dal 1/12 al 31/12/2026", "từ ngày 1/10"
  [/(?<=(?<!\p{L})(?:ngày|du|au|le|dal|al|il|del|el|de|até|from|to|until|since|vom|bis)\s)(\d{1,2})\/(\d{1,2})(?![\d/]|[.,]\d)/giu, ([, a, b]) => [{ y: null, m: Number(b), d: Number(a) }, { y: null, m: Number(a), d: Number(b) }]],
  // "3.4." of a German text
  [/(?<![\d.,])(0?[1-9]|[12]\d|3[01])\.(0?[1-9]|1[0-2])\.(?!\d)/g, ([, d, m]) => [{ y: null, m: Number(m), d: Number(d) }]],
  // "2025/26" and "2025–2026" are two years
  [new RegExp(String.raw`(?<![\d.,])(${YEAR})[/–-](\d\d)(?![\d-])`, 'g'), ([, y, next]) => [{ y: Number(y), m: null, d: null }].filter(() => Number(next) === (Number(y) + 1) % 100)],
];
const BOOK_YEAR = /(?<!\p{L})(?:FY|GJ)\s?(?:20)?(\d\d)(?!\d)/gu;
const A_YEAR = new RegExp(String.raw`(?<![\d.,'’$€£¥]|[$€£¥]\s)(${YEAR})(?![\d%]|[.,]\d|\s?(?:%|€|\$|£|¥|[万萬만億亿억]))`, 'g');
const PART_OF_YEAR = new RegExp(String.raw`(?<!\p{L})(?:([QTH])\s?([1-4])|([1-4])(?:st|nd|rd|th|${lang.ORDINAL})?\s?(?:quarter|quartal|trimestre|halbjahr|${lang.QUARTER})|${lang.QUARTER}\s([1-4]))(?!\d)`, 'giu');
const WEEK = /(?<!\p{L})(?:(?:calendar )?week|kw|cw|kalenderwoche|semaine|semana|w)\s?(\d{1,2})(?!\d|[.,]\d)/giu;
/** "08.15" is how nobody writes an amount, so it needs no word beside it. */
const CLOCK = /(?<![\d:.,])(?:0\d\.[0-5]\d(?!\d|[.,:]\d|\s?(?:[%€$£¥₩₹]|eur|usd|gbp|chf|pro[cz]ent|percent|per cent))|([01]?\d|2[0-4])[:.]([0-5]\d)(?::([0-5]\d))?(?=\s?(?:am|pm|uhr|h|utc|gmt|[a-z]{3,4}t)\b|(?<=:\d\d)(?![\d:%]|[.,]\d)))/giu;
const ZONE = /\b(?:UTC|GMT)\s?[+−-]\s?\d{1,2}(?::?\d\d)?/gi;

const WORD_NUMBERS: Readonly<Record<string, number>> = {
  // English
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, zero: 0, dozen: 12,
  // German
  zwei: 2, zwo: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, zwölf: 12, dreizehn: 13, vierzehn: 14, fünfzehn: 15, sechzehn: 16, siebzehn: 17, achtzehn: 18, neunzehn: 19,
  zwanzig: 20, dreißig: 30, dreissig: 30, vierzig: 40, fünfzig: 50, sechzig: 60, siebzig: 70, achtzig: 80, neunzig: 90, dutzend: 12,
  // French
  deux: 2, trois: 3, quatre: 4, cinq: 5, huit: 8, dix: 10, onze: 11, douze: 12, treize: 13, quatorze: 14, quinze: 15, seize: 16, vingt: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60, zéro: 0, douzaine: 12,
  // Spanish, and what it shares with Italian and Portuguese
  dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, doce: 12, trece: 13, catorce: 14, quince: 15, veinte: 20, treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90, cero: 0,
  due: 2, tre: 3, quattro: 4, cinque: 5, sette: 7, otto: 8, nove: 9, dieci: 10, dodici: 12, venti: 20, trenta: 30, quaranta: 40, cinquanta: 50, sessanta: 60, settanta: 70, ottanta: 80, novanta: 90,
  twee: 2, drie: 3, vijf: 5, zes: 6, zeven: 7, negen: 9, tien: 10, twaalf: 12, twintig: 20, dertig: 30, veertig: 40, vijftig: 50, zestig: 60, zeventig: 70, tachtig: 80, negentig: 90,
};
const TIMES: Readonly<Record<string, number>> = { hundred: 100, hundert: 100, cent: 100, cents: 100, honderd: 100, thousand: 1e3, tausend: 1e3, mille: 1e3, duizend: 1e3, million: 1e6, millionen: 1e6, millones: 1e6, billion: 1e9, milliarde: 1e9, milliarden: 1e9, milliard: 1e9, milliards: 1e9,
  millón: 1e6, millon: 1e6, milione: 1e6, milioni: 1e6, milhão: 1e6, milhões: 1e6, miljoen: 1e6, miliardo: 1e9, miliardi: 1e9, miljard: 1e9, bilhão: 1e9, bilhões: 1e9 };
/** What is English and a number somewhere else. "Due" is a word before a day, and "Elf" and "Acht" may begin a name. */
const ALSO_A_WORD: ReadonlySet<string> = new Set(['due', 'tre', 'cent', 'cents', 'otto', 'nove', 'seize', 'quince', 'zes', 'dos', 'elf', 'sette']);
const NUMBER_WORD = new RegExp(String.raw`(?<!\p{L})(?:${[...Object.keys(WORD_NUMBERS), ...Object.keys(TIMES)].sort((a, b) => b.length - a.length).join('|')})(?!\p{L})`, 'giu');
const ONES_DE = 'ein|eins|zwei|zwo|drei|vier|fünf|sechs|sieben|acht|neun';
const TENS_DE = 'zwanzig|dreißig|dreissig|vierzig|fünfzig|sechzig|siebzig|achtzig|neunzig';
/** "Only one customer", and a German nought. */
const JUST_ONE = /(?<!\p{L})(?:only|exactly|just|nur|genau|lediglich)\s+(one|eine?[nrs]?)(?!\p{L})(?!\s+(?:of the|der|way|source|system|weg|quelle))/giu;
const NOUGHT = /(?<!\p{L})null(?=\s+(?!Werte?n?(?!\p{L})|Values?(?!\p{L}))\p{Lu}\p{Ll}+)/gu;
/** One German number is one word: "zweihundertzweiundvierzig". */
const GERMAN = new RegExp(String.raw`(?<!\p{L})(?=\p{L}*(?:hundert|tausend|und(?:${TENS_DE})))((?:${ONES_DE}|zehn|elf|zwölf|\p{L}*zehn|und|hundert|tausend|${TENS_DE})+)(?!\p{L})`, 'giu');
/** Parts and multiples that nobody counted: "half of them", "twice as many", "jeder Dritte". What was counted twice, and rows that are there doubly, are none. */
const MULTIPLES = /(?<!\p{L})(?:half(?! (?:of )?(?:the |a )?(?:year|20\d\d)|-year)|halves|halved|(?:twice|thrice)(?= (?:as|the|that|what|its|their)(?!\p{L}))|double(?![- ]?(?:check|count|entr|sided|quot|click|book|digit|row|record|line|value|precision))|doubl(?:ed|es|ing)|tripl(?:e|ed|es|ing)|quadrupl\w+|(?:two|three|four|five|ten)fold|(?:a|one|two) thirds?|(?:a|one|three) quarters? of (?!the year|a year|20\d\d)|(?:a|one|two|three|four) (?:fifths?|tenths?)|every (?:second|third|fourth|fifth|tenth)|hälfte|halb(?:iert|ierte|ierten)?|doppelt(?= so)|(?:das|dem|aufs) doppelte|verdoppel\w*(?! keine)|verdreifach\w*|(?:das|dem|aufs) dreifache|vervierfach\w*|drittel|viertel(?!jahr)|fünftel|zehntel|(?:zwei|drei|vier|fünf|zehn)mal(?= (?:so|mehr|größer|höher))|jede[rs]? (?:zweite|dritte|vierte|fünfte|zehnte)[nrs]?|moitié|tiers|le double|doublé|triplé|mitad|el doble|tercio|metà|metade|dobro|helft)(?!\p{L})|(?<![上下前後])半分|半数|過半|倍増|半減|一半|过半|翻[倍番]|减半|(?<![一二三四五六七八九十])[一二三四五六七八九十]{1,4}分[之の][一二三四五六七八九十]|절반|과반|반토막/giu;
/** "Dozens of customers" says how many there are too, if only roughly. */
const VAGUE = /(?<!\p{L}|\d\s?)(?:dozens|hundreds|thousands|millions|billions|dutzende[n]?|hunderte[n]?|tausende[n]?|centaines|milliers|cientos|miles|수십|수백|수천|수만)(?!\p{L})/giu;
const VAGUELY: ReadonlyArray<readonly [RegExp, number, number]> = [[/^(?:do|du|수십)/i, 20, 200], [/^(?:hu|ce|ci|수백)/i, 100, 2_000], [/^(?:th|ta|milliers|miles|수천|수만)/i, 1_000, 200_000], [/^millions/i, 1e6, 1e9], [/^b/i, 1e9, 1e13]];
const IN_HALVES = /(?<!\p{L})(?:first|second|last|erste[ns]?|zweite[ns]?|première|seconde)\s+half(?!\p{L})|(?<!\p{L})(?:(?:eerste|tweede|laatste)\s+helft|(?:prima|seconda)\s+metà|(?:primera|segunda)\s+mitad|(?:primeira|segunda)\s+metade|(?:première|seconde|deuxième)\s+moitié)(?!\p{L})/giu;
/** Chinese and Japanese digits, of which each alone is a word of its own too. */
const HAN = /[〇零一二三四五六七八九十百千万萬億亿兆两兩]+/g;
const HAN_DIGITS: Readonly<Record<string, number>> = { 〇: 0, 零: 0, 一: 1, 二: 2, 两: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const HAN_TIMES: Readonly<Record<string, number>> = { 十: 10, 百: 100, 千: 1000, 万: 1e4, 萬: 1e4, 億: 1e8, 亿: 1e8, 兆: 1e12 };
/** The same signs in Korean, where a number of more than one word has room in it: "1억 2천만". */
const HANGUL: Readonly<Record<string, string>> = { 영: '零', 공: '零', 일: '一', 이: '二', 삼: '三', 사: '四', 오: '五', 육: '六', 칠: '七', 팔: '八', 구: '九', 십: '十', 백: '百', 천: '千', 만: '万', 억: '億', 조: '兆' };
const A_RUN = String.raw`(?:\d{1,3}(?:,\d{3})+(?!\d)|\d+)(?:\.\d+)?`;
/** Digits with more than one of these signs, or with one of the small ones: "3千", "1万5千", "2億3000万", "1억 2,345만". What is behind a blank can also be a number of its own. */
const DIGITS_AND_HAN = new RegExp(String.raw`(?<![\d.,])${A_RUN}(?:千(?![瓦克米卡焦赫帕伏])|[百천백십]|[万萬億亿兆만억조](?=\s?\d))(?:[千百万萬億亿兆천백십만억조]|\s?${A_RUN}[千百万萬億亿兆천백십만억조])*(\s?\d{1,4}|\s?\d,\d{3})?(?!\d|[.,]\d)`, 'gu');
/** "이백구십사만 원", in front of what is counted: each of these signs begins other words too. */
const KOREAN = /(?<!\p{L})[일이삼사오육칠팔구]{0,1}[십백천만억조][일이삼사오육칠팔구십백천만억조]{0,30}(?=\s?(?:원|유로|달러|명|건|개|곳|대|회|배|점|퍼센트|%))/gu;
/** "두 명", "열두 곳", "마흔두 명". How often and in which ways something was counted is no number of an answer. */
const KOREAN_ONES = ['한', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉'];
const KOREAN_TENS = ['열', '스물', '서른', '마흔', '쉰', '예순', '일흔', '여든', '아흔'];
const KOREAN_COUNT = new RegExp(String.raw`(?<!\p{L})(?!한(?!\p{L})|한\s?(?:명|건|곳|고객|지역|회사|업체|배|개))(${KOREAN_TENS.join('|')}|스무)?(${KOREAN_ONES.join('|')})?(?<=\p{L})(?=\s?(?:명|건|곳|고객|지역|회사|업체|배(?!\p{L})|개(?!\s?월)))`, 'gu');
/** As they stand on a cheque, where nobody makes a seven of a one. */
const ON_A_CHEQUE: Readonly<Record<string, string>> = { 壹: '一', 贰: '二', 貳: '二', 叁: '三', 參: '三', 肆: '四', 伍: '五', 陆: '六', 陸: '六', 柒: '七', 捌: '八', 玖: '九', 拾: '十', 佰: '百', 仟: '千' };
const HAN_COUNTS = /^\s?(?:[个個位名人家件次元円圓年月日回倍割台社店%点欧歐美票笔筆单單本枚冊か箇社]|ユーロ|ドル|ポイント)/;
const EAST = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
/** Signs that join a number to a sentence, and not to a name: "顧客は4711", "고객은 4711", "客户数为4711". */
const JOINS = /[\p{Script=Hiragana}은는이가을를의에로으와과도만예라였인입的了和与與及或在从從比而则則就都也为為是有达達共约約近超等计計至到总總合]/u;
/** What follows a number that counts something, in Chinese, Japanese and Korean: "42件", "3개". */
const COUNTER = /^\s?(?:[个個位名人家件次元円圓年月日回倍割台社%点欧歐美票笔筆单單枚冊か箇つ時时分秒週周天万萬億亿千百원명개건월일년주대회배점곳분시초만억천백]|ユーロ|ドル|유로|달러|퍼센트|パーセント|(?:이상|이하|以上|以下))/u;
/** "4711人" in a whole sentence without a blank: it counts, also where a source has the same sentence. */
const COUNTS = new RegExp(String.raw`\d${COUNTER.source.slice(1)}`, 'u');
/** Three letters and more, so that "II" behind a plant and "CD" are none. */
const ROMAN = /(?<![\p{L}\p{N}])(?=[MDCLXVI]{3,})M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})(?![\p{L}\p{N}])/gu;
const romanOf = (text: string): number => [...text].reduce((sum, sign, at, all) => { const of = (one: string | undefined): number => ({ I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 })[one ?? ''] ?? 0; return sum + (of(sign) < of(all[at + 1]) ? -of(sign) : of(sign)); }, 0);

const RUN = new RegExp(String.raw`\d(?:[\d.,'’_${SPACES}]| (?=\d{3}(?!\d)))*\d|\d`, 'gu');
const TIMES_BEHIND = new RegExp(String.raw`^(?:\s?(?:(thousand|tausend|tsd\.?|mille|mila(?!\smilioni)|mil(?!\smil)|duizend|${lang.THOUSANDS}|ألف|آلاف|الاف|हज़ार|हजार)|(million(?:en|s|es)?|mill[oó]n|millones|milion[ei]|milh(?:ão|ões)|miljoen|مليون|ملايين|मिलियन|${lang.MILLIONS}|mio\.?|mill\.?|mn)|(billion(?:s)?|milliarden?|milliards?|miliard[oi]|miljard|bilh(?:ão|ões)|مليار(?:ات|ا)?|अरब|${lang.BILLIONS}|mrd\.?|mrds?\.?|bn))(?!\p{L})|\s?(k|K)(?![\p{L}])|\s?(M)(?![\p{L}])|\s?(B)(?![\p{L}])|\s?([万萬만])|\s?([億亿억])|\s?(लाख|lakhs?|L)(?![\p{L}\p{M}])|\s?(करोड़|crores?|Cr)(?![\p{L}\p{M}]))`, 'iu');
const SHARE_BEHIND = new RegExp(String.raw`^\s?(?:%|percent(?:age points?)?|per cent|prozent(?:punkte?n?)?|pour cent|por ciento|${lang.PERCENT}|pp(?!\p{L})|‰)`, 'iu');
const OVER = /(?:(?<!\p{L})(?:over|more than|at least|above|just over|über|mehr als|mindestens|gut|plus de|más de|oltre|ruim|au moins)|[>≥])\s*(?:[€$£¥]|[A-Z]{3}\s)?\s*$/iu;
const UNDER = /(?:(?<!\p{L})(?:under|less than|fewer than|at most|up to|below|almost|nearly|just under|unter|weniger als|höchstens|bis zu|knapp|fast|près de|presque|moins de|casi|menos de|bijna)|[<≤])\s*(?:[€$£¥]|[A-Z]{3}\s)?\s*$/iu;
const ABOUT_BEFORE = /(?:(?<!\p{L})(?:about|around|roughly|approximately|approx\.?|nearly|almost|just over|just under|over|more than|less than|at least|at most|up to|under|below|above|some|circa|ca\.?|rund|etwa|ungefähr|knapp|fast|gut|über|unter|mehr als|weniger als|mindestens|höchstens|bis zu|environ|près de|presque|plus de|moins de|unos|unas|casi|cerca de|más de|menos de|ruim|bijna|ongeveer)|[~≈≥≤<>±])\s*(?:[€$£¥]|[A-Z]{3}\s)?\s*[+−-]?$/iu;

/** Written with a word or a sign for the noughts. */
const NOUGHTS = /^\d[\d.,]{0,20}\s?\p{L}/u;
const isOver = (before: string, behind: string): boolean => OVER.test(before) || lang.MORE_BEFORE.test(before) || lang.MORE_BEHIND.test(behind);
const isUnder = (before: string, behind: string): boolean => UNDER.test(before) || lang.LESS_BEFORE.test(before) || lang.LESS_BEHIND.test(behind);
const isNear = (before: string): boolean => ABOUT_BEFORE.test(before) || lang.NEAR_BEFORE.test(before);

/** What can be counted without a source: the parts of an answer, and how the work is done. */
const OF_THE_WORK = String.raw`(?:different |separate |own |other |possible |more |verschiedene[nr]? |weitere[nr]? |andere[nr]? |mögliche[nr]? |eigene[nr]? )?(?:ways?|sources?|systems?|databases?|tables?|steps?|meanings?|definitions?|questions?|things?|options?|answers?|reasons?|entries|parts?|cards?|charts?|columns?|notes?|ways of counting|sentences?|words?|possibilities|wege[n]?|quellen?|systeme[n]?|datenbanken?|tabellen?|schritte[n]?|bedeutungen|fragen?|dinge[n]?|möglichkeiten|antworten|gründe[n]?|einträge[n]?|teile[n]?|karten?|diagramme[n]?|spalten?|notizen|sätze[n]?|wörter[n]?|arten|façons|sources|étapes|tableaux|raisons|réponses|maneras|fuentes|pasos|tablas|razones|respuestas)`;
const WORK_BEHIND = new RegExp(String.raw`^[\s-]*(?:${OF_THE_WORK}|${lang.WORK_WORDS})(?!\p{L})`, 'iu');
const WORK_BEFORE = /(?<!\p{L})(?:place|rank|position|platz|rang|step|option|way|part|source|note|question|answer|both|either of the|of the|these|those|the other|schritt|möglichkeit|weg|teil|quelle|notiz|frage|antwort|beide|diese|étape|paso)\s$/iu;
const SPAN_BEFORE = /(?<!\p{L})(?:last|past|previous|next|coming|within|every|each|letzte[nrs]?|vergangene[nrs]?|vorige[nrs]?|nächste[nrs]?|innerhalb von|alle|derniers?|dernières?|últimos?|últimas?)\s$/iu;
const SPAN_BEHIND = /^[\s-]*(?:full |whole |completed? |ganze[nr]? |vollen? )?(?:days?|weeks?|months?|quarters?|years?|hours?|minutes?|tage?n?|wochen?|monate?n?|quartale?n?|jahre?n?|stunden?|minuten?|jours?|semaines?|mois|trimestres?|ans?|années?|días?|semanas?|meses|años?)(?!\p{L})/iu;
/** Names in which a digit is no number. */
const NAMES_WITH_DIGITS = /(?<![\p{L}\p{N}])(?:CO2|H2O|B2B2C|B2[BCGE]|P2P|C2C|S\/4(?:HANA)?|R\/3|24\/7|UTF-?8|SHA-?256|ISO[ -]?8601|ISO[ -]?4217|Microsoft 365|Office 365|Dynamics 365|M365|OAuth ?2(?:\.0)?|Web3)(?![\p{L}\p{N}])/giu;

const reading = (value: number, step: number, digits: number): Reading => ({ value, step, digits });
const meant = (whole: string): number => whole.replace(/\D/g, '').replace(/^0+(?=\d)/, '').length;
/** Each way to read one run of digits. In each, all its numbers have to be given: "12 345" is one number, or two. */
function waysToRead(run: string): Reading[][] {
  const text = run.replace(/[.,'’_]+$/, '');
  const spaced = new RegExp(String.raw`[ ${SPACES}'’_]`, 'u');
  if (spaced.test(text)) {
    const pieces = text.split(new RegExp(String.raw`[ ${SPACES}'’_]`, 'u'));
    const [first, ...rest] = pieces;
    const last = rest.at(-1)!;
    const isOne = /^\d{1,3}$/.test(first!) && rest.slice(0, -1).every((piece) => /^\d{3}$/.test(piece)) && /^\d{3}(?:[.,]\d+)?$/.test(last);
    const each = pieces.map(waysToRead);
    const apart = each.every((ways) => ways.length > 0) ? [each.flatMap((ways) => ways[0]!)] : [];
    return isOne ? [...apart, ...waysToRead(pieces.join('')).slice(-1)] : apart;
  }
  const signs = [...text.matchAll(/[.,]/g)].map(([sign]) => sign);
  const number = (whole: string, rest = ''): Reading => reading(Number(`${whole.replace(/[.,]/g, '')}.${rest || '0'}`), 10 ** -rest.length, meant(whole + rest));
  if (signs.length === 0) return [[number(text)]];
  const at = Math.max(text.lastIndexOf('.'), text.lastIndexOf(','));
  const [whole, rest] = [text.slice(0, at), text.slice(at + 1)];
  const inThrees = (part: string): boolean => /^\d{1,3}(?:[.,]\d{3})+$/.test(part) || /^\d{1,2}(?:[.,]\d\d)*[.,]\d{3}$/.test(part);
  if (new Set(signs).size === 2) return signs.filter((sign) => sign === text[at]).length === 1 && inThrees(whole) ? [[number(whole, rest)]] : [text.split(/[.,]/).map((piece) => number(piece))];
  if (signs.length > 1) return inThrees(text) ? [[number(text)]] : [text.split(/[.,]/).map((piece) => number(piece))];
  const asPart = [number(whole, rest)];
  // "1.234" is one thing in English and another in German
  return rest.length === 3 && /^[1-9]\d{0,2}$/.test(whole) ? [asPart, [number(text)]] : [asPart];
}

/** "two hundred and forty-two" as one number: what follows each other belongs together. */
function inWords(words: readonly string[]): number {
  let [all, part] = [0, 0];
  for (const word of words) {
    const times = TIMES[word];
    if (times === undefined) part += WORD_NUMBERS[word] ?? 0;
    else if (times === 100) part = (part || 1) * 100;
    else { all += (part || 1) * times; part = 0; }
  }
  return all + part;
}
function germanOf(word: string): number {
  const ones: Readonly<Record<string, number>> = { ...WORD_NUMBERS, ein: 1, eins: 1, eine: 1 };
  const below = (text: string): number => {
    const [before, behind] = text.includes('hundert') ? [text.slice(0, text.indexOf('hundert')), text.slice(text.indexOf('hundert') + 7)] : [null, text];
    const rest = behind.replace(/^und(?=.)/, '');
    const [one, ten] = /^(.+)und(.+)$/.exec(rest)?.slice(1) ?? [];
    const small = rest === '' ? 0 : one && ten ? (ones[one] ?? 0) + (ones[ten] ?? 0) : (ones[rest] ?? Number.NaN);
    return (before === null ? 0 : (before === '' ? 1 : (ones[before] ?? Number.NaN)) * 100) + small;
  };
  const at = word.indexOf('tausend');
  return at < 0 ? below(word) : (at === 0 ? 1 : below(word.slice(0, at))) * 1000 + below(word.slice(at + 7));
}
/** Digits and signs as one number. `step`: how fine it is written, so "1억 2천만" has one of ten millions. */
function mixedOf(written: string): Reading {
  const text = written.replace(/[\s,]/g, '');
  const value = hanOf(text);
  const step = hanOf(text.replace(/(\d+)(\.\d+)?(?=\D*$)/, (_, whole: string, rest = '') => String(Number(whole + rest) + 10 ** -Math.max(0, rest.length - 1)))) - value;
  return reading(value, step, meant(String(Math.round(value / step))));
}
/** "三百九十二万" is as fine as its last sign says. */
function signsOf(text: string): Reading[][] {
  const [value, step] = [hanOf(text), /[万萬만]$/.test(text) ? 1e4 : /[億亿억]$/.test(text) ? 1e8 : 1];
  return [[reading(value, step, meant(String(value / step)))]];
}
function hanOf(signs: string): number {
  const text = signs.replace(/[가-힣]/g, (sign) => HANGUL[sign] ?? sign);
  if (![...text].some((sign) => sign in HAN_TIMES)) return Number([...text].map((sign) => HAN_DIGITS[sign] ?? 0).join(''));
  let [all, part, digit] = [0, 0, 0];
  for (const sign of text.match(/\d+(?:\.\d+)?|\D/gu) ?? []) {
    const times = HAN_TIMES[sign];
    if (times === undefined) digit = HAN_DIGITS[sign] ?? (Number(sign) || 0);
    else if (times < 1e4) { part += (digit || 1) * times; digit = 0; }
    // "二億三千万" is a sum, and "一万億" a product
    else { all = part + digit === 0 && all > 0 ? all * times : all + (part + digit || 1) * times; part = 0; digit = 0; }
  }
  return all + part + digit;
}

const weekOf = (at: number): number => {
  const day = new Date(at);
  day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7));
  return Math.ceil(((day.getTime() - Date.UTC(day.getUTCFullYear(), 0, 1)) / DAY_MS + 1) / 7);
};
const timeOf = ({ y, m, d }: { y: number; m: number; d: number }): number | null => {
  const at = Date.UTC(y, m - 1, d);
  return new Date(at).getUTCMonth() === m - 1 && new Date(at).getUTCDate() === d ? at : null;
};
/** The days of a text, and the text without them. */
function daysOf(text: string): { days: Day[][]; rest: string } {
  const days: Day[][] = [];
  let rest = lang.timesInEnglish(text);
  for (const [pattern, read] of SPANS) rest = rest.replace(pattern, (...found) => { const all = read(found.slice(0, -2) as unknown as RegExpExecArray); if (all.some(({ d }) => d! < 1 || d! > 31)) return String(found[0]); for (const day of all) days.push([day]); return ' \u0000 '; });
  rest = rest.replace(BOOK_YEAR, (_, year: string) => { days.push([{ y: 2000 + Number(year), m: null, d: null }]); return ' \u0000 '; });
  for (const [pattern, read] of DAYS) rest = rest.replace(pattern, (...found) => { const all = read(found.slice(0, -2) as unknown as RegExpExecArray).filter(({ m, d }) => (m === null || (m >= 1 && m <= 12)) && (d === null || (d >= 1 && d <= 31))); if (all.length === 0) return String(found[0]); days.push(all); return ' \u0000 '; });
  rest = rest.replace(A_YEAR, (_, year: string) => { days.push([{ y: Number(year), m: null, d: null }]); return ' \u0000 '; });
  return { days, rest };
}

// ── what was given ──────────────────────────────────────────────────────────

export class GivenNumbers {
  private readonly numbers = new Set<number>();
  private sorted: number[] | null = null;
  private words = '';
  private readonly days = new Set<number>();
  private readonly years = new Set<number>();
  private readonly spans = new Set<number>();
  private readonly clocks = new Set<string>();
  /** "1.2 s", "5 bytes": how the work went, and no number of an answer. */
  private readonly work = new Set<string>();

  /** One number of a source, as it came. */
  number(value: string | number | null | undefined): this {
    if (value === null || value === undefined || value === '' || this.numbers.size > LIMITS.numbers) return this;
    const number = Math.abs(Number(value));
    if (Number.isFinite(number) && !this.numbers.has(number)) { this.numbers.add(number); this.sorted = null; }
    return this;
  }
  /** Whether exactly this number was given. */
  gave = (value: number): boolean => this.numbers.has(value);
  /** A name or a text of a source: what is in it is given as a name, so "Hall 42" is there and "42 halls" is not. */
  name(text: string | null | undefined): this {
    if (!text || this.words.length > LIMITS.textChars) return this;
    const line = asItLooks(text).toLowerCase();
    this.words += `\n${line}`;
    this.daysIn(line);
    return this;
  }
  /** What the person, a colleague or the platform said: each number in it, and each name. */
  text(text: string | null | undefined, without?: GivenNumbers): this {
    if (!text) return this;
    this.name(text);
    // "5,000 euros" gives five thousand, and not five as well
    const found = numbersIn(daysOf(asItLooks(text)).rest.replace(ZONE, ' \u0000 ').replace(CLOCK, ' \u0000 '));
    // whoever says "half a million" gives 500,000
    for (const value of [...found.flatMap(({ ways }) => (ways.at(-1) ?? []).map((one) => one.value)), ...shortIn(found).flatMap(({ values }) => values)]) if (!without?.numbers.has(value)) this.number(value);
    return this;
  }
  /** How the work went, as the platform says it: "3.2 GB read", "1.2 s". Each number only with the word behind it, so nobody has 5 customers because 5 bytes were read. */
  workSaid(text: string): this {
    for (const { written, behind } of numbersIn(daysOf(asItLooks(text)).rest.replace(ZONE, ' \u0000 ').replace(CLOCK, ' \u0000 '))) this.work.add(withItsWord(written, behind));
    return this;
  }
  /** A statement says which days and how long a time something is about, and no number of an answer. */
  statement(text: string): this {
    const line = asItLooks(text.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' '));
    for (const [run] of line.matchAll(/(?<![\w.])\d{1,4}(?![\w.])/g)) this.spans.add(Number(run));
    this.daysIn(line);
    for (const [, compact] of line.matchAll(/'((?:19|20)\d{6})'/g)) this.daysIn(`${compact!.slice(0, 4)}-${compact!.slice(4, 6)}-${compact!.slice(6)}`);
    return this;
  }
  /** The rows of an answer. `isMade`: whether the statement wrote this number, or this text with one, down itself. */
  rows(rows: ReadonlyArray<ReadonlyArray<string | null>>, isMade: (value: string) => boolean = () => false): this {
    // "the seven regions" are the lines of the answer
    this.number(rows.length);
    for (const value of rows.flat()) {
      if (value === null) continue;
      if (/^\s*[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?\s*$/i.test(value)) { if (!isMade(value)) this.number(value.trim()); this.yearOf(value); } else if (!/\d/.test(value) || !isMade(value)) this.name(value);
    }
    return this;
  }
  /** The day on which the chat goes on: "since yesterday, 31 December". */
  today(at: number): this {
    const day = Math.floor(at / DAY_MS) * DAY_MS;
    for (let n = -1; n <= 1; n += 1) this.days.add(day + n * DAY_MS);
    const monday = day - ((new Date(day).getUTCDay() + 6) % 7) * DAY_MS;
    for (let week = -5; week <= 1; week += 1) { this.days.add(monday + week * 7 * DAY_MS); this.days.add(monday + (week * 7 + 6) * DAY_MS); }
    this.years.add(new Date(day).getUTCFullYear()).add(new Date(day).getUTCFullYear() - 1);
    return this;
  }
  private yearOf(value: string): void { if (new RegExp(`^${YEAR}$`).test(value.trim())) this.years.add(Number(value)); }
  private daysIn(line: string): void {
    if (!/[\d〇一二三四五六七八九十]/.test(line)) return;
    for (const all of daysOf(line).days) for (const { y, m, d } of all) {
      if (y !== null) this.years.add(y);
      if (y === null || m === null) continue;
      const at = timeOf({ y, m, d: d ?? 1 });
      if (at !== null) this.days.add(at);
    }
    for (const [whole] of line.matchAll(CLOCK)) this.clocks.add(whole.replace('.', ':').replace(/^0/, ''));
    for (const [, hour, minute] of line.matchAll(/(?<=\dT)(\d\d):(\d\d)/gi)) this.clocks.add(`${Number(hour)}:${minute}`);
  }

  // ── whether something was given ──

  private between(low: number, high: number): boolean {
    this.sorted ??= [...this.numbers].sort((a, b) => a - b);
    let [from, to] = [0, this.sorted.length];
    while (from < to) { const middle = (from + to) >> 1; if (this.sorted[middle]! < low) from = middle + 1; else to = middle; }
    return from < this.sorted.length && this.sorted[from]! <= high;
  }
  private hasNumber({ value, step, digits }: Reading, { isShare, about, isShort }: How): boolean {
    const near = (wanted: number, by: number): boolean => {
      const tiny = Math.max(wanted, by) * 1e-9;
      if (this.between(wanted - tiny, wanted + tiny)) return true;
      // rounded as it is written. A single digit says too little to be a number that was rounded
      if (digits >= 2 && this.between(wanted - by / 2 - tiny, wanted + by / 2 + tiny)) return true;
      // "3 million" for 2.97 million, also where nothing says "about"
      if (isShort && /^\d0*$/.test(String(Math.round(wanted / by))) && this.between(wanted * 0.97, wanted * 1.03)) return true;
      if (about === null || wanted === 0) return false;
      // "more than a million" is right for 1.2 million
      if (about === 'over' && this.between(wanted, wanted * 1.25)) return true;
      if (about === 'under' && this.between(wanted * 0.8, wanted)) return true;
      const zeros = by < 1 ? by : 10 ** (/0*$/.exec(String(Math.round(wanted)))?.[0].length ?? 0);
      return this.between(wanted - Math.min(Math.max(by, zeros), wanted * 0.1), wanted + Math.min(Math.max(by, zeros), wanted * 0.1)) && (digits - Math.log10(zeros) >= 2 || this.between(wanted * 0.97, wanted * 1.03));
    };
    return near(value, step) || (isShare && near(value / 100, step / 100));
  }
  private hasDay({ y, m, d }: Day): boolean {
    if (m === null) return y !== null && this.years.has(y);
    const years = y === null ? [...this.years] : [y];
    return years.some((year) => {
      if (d === null) return this.years.has(year);
      const at = timeOf({ y: year, m, d });
      if (at === null) return false;
      // a statement says "before 1 January", and a person "until 31 December"
      if ([at - DAY_MS, at, at + DAY_MS].some((one) => this.days.has(one))) return true;
      return this.years.has(year) && (d === 1 || new Date(at + DAY_MS).getUTCDate() === 1) && this.hasMonth(year, m);
    });
  }
  private hasMonth(year: number, month: number): boolean {
    const [from, to] = [Date.UTC(year, month - 1, 1) - 32 * DAY_MS, Date.UTC(year, month, 1) + 32 * DAY_MS];
    return [...this.days].some((day) => day >= from && day <= to) || month === 1 || month === 12;
  }
  /** Whether a name with digits, or a number with the word beside it, stands in what was given. */
  private hasName = (text: string): boolean => {
    const wanted = text.trim().toLowerCase().replace(/\s+/g, ' ');
    if (wanted === '') return false;
    // "C-004711の売上" has the name too: no room stands between the words of an East Asian text
    const isOneWord = (beside: string, own: string): boolean => /[\p{L}\p{N}]/u.test(beside) && (EAST.test(own) || !EAST.test(beside));
    for (let at = this.words.indexOf(wanted); at >= 0; at = this.words.indexOf(wanted, at + 1)) if (!isOneWord(this.words[at - 1] ?? ' ', wanted[0]!) && !isOneWord(this.words[at + wanted.length] ?? ' ', wanted.at(-1)!)) return true;
    return false;
  };

  /** "第2工場", "3号店", "五十嵐商店": whether the digits stand in a word of a source, by the signs beside them. What counts something is no name. */
  private isInName(line: string, at: number, run: string): boolean {
    const [before, behind] = [line[at - 1] ?? ' ', line[at + run.length] ?? ' '];
    if (COUNTER.test(line.slice(at + run.length, at + run.length + 8))) return false;
    const [hasBefore, hasBehind] = [before, behind].map((sign) => EAST.test(sign) && !JOINS.test(sign));
    const key = `${hasBefore ? before : ''}${run}${hasBehind ? behind : ''}`;
    if (key === run) return false;
    for (let found = this.words.indexOf(key); found >= 0; found = this.words.indexOf(key, found + 1)) if (hasBehind || !/^(?:\d|[.,]\d)/.test(this.words.slice(found + key.length, found + key.length + 2))) return true;
    return false;
  }

  /** The numbers of a text that nobody gave, as they are written. Nothing: it can be shown. */
  notGiven(written: string): string[] {
    const wrong: string[] = [];
    const isQuestion = /[?？][\s"'”’)*_]*$/.test(written);
    const marks = new ListMarks();
    const text = written.replace(/^([ \t>]*)(\d{1,3})([.)])(?=[ \t])/gm, (whole, before: string, number: string) => (marks.isNext(before, Number(number)) ? before : whole));
    // a picture that an agent names can show any number
    for (const [whole, address = ''] of text.matchAll(/!\[[^\]]*\]\(([^)\s]*)(?:\s[^)]*)?\)|<(?:img|svg|picture|object|embed|iframe)\b[^>]*>/gi)) if (!this.hasName(address)) wrong.push(whole.slice(0, 40));
    let line = asItLooks(text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')).replace(ZONE, ' \u0000 ').replace(NAMES_WITH_DIGITS, ' \u0000 ').replace(/\[\^\w+\]/g, ' ');
    // names of the sources first: "C-004711", "Hall 42", "A4 paper"
    line = line.replace(/(?<![\p{L}\p{N}])(?=[\p{L}\p{N}_/.#&-]{0,200}\d)(?=[\p{L}\p{N}_/.#&-]{0,200}\p{L})[\p{L}\p{N}][\p{L}\p{N}_/.#&-]*[\p{L}\p{N}]/gu, (name) => (!COUNTS.test(name) && this.hasName(name) ? ' \u0000 ' : name));
    line = line.replace(/(?<![\p{Script=Latin}\p{N}])(?=[\p{Script=Latin}\p{N}_/.#&-]{0,200}\d)(?=[\p{Script=Latin}\p{N}_/.#&-]{0,200}\p{Script=Latin})[\p{Script=Latin}\p{N}][\p{Script=Latin}\p{N}_/.#&-]*[\p{Script=Latin}\p{N}]/gu, (name) => (this.hasName(name) ? ' \u0000 ' : name));
    line = line.replace(/(?<![\p{L}\p{N}])(\p{L}[\p{L}'’-]*) ?(\d+)(?!\p{N}|[.,:/–-]\d|\s?[%€$£¥])/gu, (whole, word: string, _, at: number, all: string) => {
      const behind = all.slice(at + whole.length, at + whole.length + 8);
      return (!/^\p{L}/u.test(behind) || (EAST.test(behind[0]!) && !COUNTER.test(behind))) && !ABOUT_BEFORE.test(`${word} `) && word.length > 1 && !(EAST.test(word.at(-1)!) && JOINS.test(word.at(-1)!)) && this.hasName(whole) ? `${word} \u0000 ` : whole;
    });
    line = line.replace(new RegExp(`\\d+|${HAN.source}`, 'g'), (run, at: number, all: string) => (this.isInName(all, at, run) ? ' \u0000 ' : run));
    line = line.replace(/(?<![\p{L}\p{N}.,])(?:[1-9]|1[0-2])(?:st|nd|rd|th|er|ère|e|º|ª)(?![\p{L}\p{N}])/gu, ' \u0000 ');
    line = lang.timesInEnglish(line);
    line = line.replace(PART_OF_YEAR, (whole, letter?: string, of?: string, part?: string, behind?: string) => {
      const number = Number(of ?? part ?? behind);
      const months = /^h$|halbjahr/i.test(letter ?? whole) ? [number * 6 - 5, number * 6] : [number * 3 - 2, number * 3];
      return number <= (months[1]! - months[0]! === 5 ? 2 : 4) && (this.hasName(whole) || [...this.days].some((day) => { const month = new Date(day).getUTCMonth() + 1; return month >= months[0]! && month <= months[1]!; })) ? ' \u0000 ' : whole;
    });
    line = line.replace(WEEK, (whole, week: string) => (this.numbers.has(Number(week)) || [...this.days].some((day) => weekOf(day) === Number(week)) ? ' \u0000 ' : whole));
    const found = daysOf(line);
    for (const all of found.days) if (!all.some((day) => this.hasDay(day)) && !all.some(({ y, m }) => m === null && y !== null && this.numbers.has(y))) wrong.push(wordsOfDay(all[0]!));
    line = found.rest.replace(CLOCK, (whole) => (this.clocks.has(whole.replace('.', ':').replace(/^0(?=\d)/, '')) || /^0?0:00|^24:00|^23:59/.test(whole) ? ' \u0000 ' : whole));
    for (const { written, ways, how, before, behind } of numbersIn(line)) {
      if (ways.some((way) => way.every((one) => this.hasNumber(one, how))) || this.work.has(withItsWord(written, behind))) continue;
      const only = ways.length === 1 && ways[0]!.length === 1 ? ways[0]![0]!.value : null;
      if (only !== null && !how.isShare && Number.isInteger(only)) {
        if (only <= 12 && (WORK_BEHIND.test(behind) || lang.EAST_WORK_BEHIND.test(behind) || (only <= 12 && WORK_BEFORE.test(before) && !/^\s*[\p{L}%€$£¥]/u.test(behind) && !/^\s?[.,]?\d/.test(behind)))) continue;
        // before anything was counted, and in a question to the person, "the last 30 days" is a choice and no result
        const isTime = SPAN_BEHIND.test(behind) || lang.DAYS_BEHIND.test(behind);
        if ((this.spans.size === 0 || isQuestion || this.spans.has(only)) && ((isTime && (SPAN_BEFORE.test(before) || lang.LAST_BEFORE.test(before))) || lang.LAST_DAYS_BEHIND.test(behind))) continue;
        // "57 invoices are more than 30 days overdue" says by what the statement chose
        if (isTime && this.spans.has(only) && (how.about === 'over' || how.about === 'under')) continue;
      }
      wrong.push(written);
    }
    for (const { 0: word, index } of line.matchAll(VAGUE)) if (!/(?:^|[^\p{L}])in\s+(?:[€$£¥]|[A-Z]{3})?\s*$/iu.test(line.slice(Math.max(0, index - 12), index))) { const [from, to] = VAGUELY.find(([begins]) => begins.test(word))!.slice(1) as [number, number]; if (!this.between(from, to)) wrong.push(word); }
    const multiples = line.replace(IN_HALVES, ' ');
    for (const [word] of multiples.matchAll(MULTIPLES)) if (!this.hasName(word)) wrong.push(word);
    return wrong;
  }
}
/** "1." and then "2." in front of lines count the lines, and nothing else does that. */
export class ListMarks {
  private readonly last = new Map<number, number>();
  isNext(before: string, number: number): boolean {
    const isNext = number === 1 || number === (this.last.get(before.length) ?? 0) + 1;
    if (isNext) this.last.set(before.length, number);
    return isNext;
  }
}
const withItsWord = (written: string, behind: string): string => `${written} ${/^[\s-]*([\p{L}%$€]+)/u.exec(behind)?.[1] ?? ''}`.toLowerCase().replace(/ (?:sec|seconds?|sekunden?)$/, ' s');
const wordsOfDay = ({ y, m, d }: Day): string => [y, m, d].filter((one) => one !== null).join('-');

interface Found { written: string; ways: Reading[][]; how: How; before: string; behind: string }
/** Every number of a text from which the days are taken out. */
function numbersIn(whole: string): Found[] {
  const found: Found[] = [];
  let text = whole;
  /** Where a word like "million" belongs to the digits before it. */
  const taken = new Set<number>();
  const add = (at: number, written: string, ways: Reading[][], end = at + written.length): void => {
    const [before, behind] = [text.slice(Math.max(0, at - 40), at), text.slice(end, end + 60)];
    const isShare = SHARE_BEHIND.test(behind) || lang.PERCENT_BEFORE.test(before);
    // "more than a million"
    const word = before.replace(/(?<!\p{L})(?:an?|eine?[nrs]?|une?|una)\s+$/iu, '');
    found.push({ written: written.trim(), ways, how: { isShare, about: isOver(word, behind) ? 'over' : isUnder(word, behind) ? 'under' : isNear(word) ? 'near' : null, isShort: NOUGHTS.test(written) }, before, behind });
  };
  // "⅞" is a share, and not a seven and an eight
  for (const { 0: written, 1: part, 2: of, index } of whole.matchAll(/(?<!\d)(\d{1,3})\u2044(\d{1,3})(?!\d)/g)) {
    add(index, written, [[reading(Number(part) / Number(of), 0, 3)]]);
    text = text.slice(0, index) + ' '.repeat(written.length) + text.slice(index + written.length);
  }
  // "1万5千" is one number
  for (const { 0: written, 1: last, index } of text.matchAll(DIGITS_AND_HAN)) {
    const first = last?.startsWith(' ') ? written.slice(0, -last.length) : null;
    add(index, written, [...(first === null ? [] : [[mixedOf(first), mixedOf(last!)]]), [mixedOf(written)]]);
    text = text.slice(0, index) + ' '.repeat(written.length) + text.slice(index + written.length);
  }
  for (const run of text.matchAll(RUN)) {
    const end = run.index + run[0].length;
    const times = TIMES_BEHIND.exec(text.slice(end, end + 24));
    const ways = waysToRead(run[0]);
    if (!times) { add(run.index, run[0], ways); continue; }
    const by = times[1] || times[4] ? 1e3 : times[2] || times[5] ? 1e6 : times[7] ? 1e4 : times[8] ? 1e8 : times[9] ? 1e5 : times[10] ? 1e7 : 1e9;
    const asMany = (by: number): Reading[][] => ways.map((way) => way.map((one, at) => (at === way.length - 1 ? reading(one.value * by, one.step * by, one.digits) : one)));
    // "mil." is a million in Czech, and a thousand at the end of a Spanish sentence
    const many = [...asMany(by), ...(/^\s?mil$/i.test(times[0]) && text[end + times[0].length] === '.' ? asMany(1e6) : [])];
    // "42 m" can be metres, where no currency stands before it
    const isUnit = /^[mbL]$/.test(times[0].trim()) && !/[€$£¥]\s?$|[A-Z]{3}\s$/.test(text.slice(Math.max(0, run.index - 5), run.index));
    add(run.index, run[0] + times[0], isUnit ? [...many, ...ways] : many, end + times[0].length);
    for (let at = 0; at < times[0].length; at += 1) taken.add(end + at);
  }
  const exactly = (value: number, digits = meant(String(value))): Reading[][] => [[reading(value, 1, Math.max(1, digits))]];
  let words: Array<{ at: number; word: string }> = [];
  const close = (): void => {
    const [first, last] = [words[0], words.at(-1)];
    if (first && last && !(words.length === 1 && isPlainWord(text, first))) add(first.at, text.slice(first.at, last.at + last.word.length), exactly(inWords(words.map(({ word }) => word.toLowerCase()))));
    words = [];
  };
  for (const { 0: word, index: at } of text.matchAll(NUMBER_WORD)) {
    if (taken.has(at)) continue;
    const last = words.at(-1);
    if (last && !/^[\s-]*(?:(?:and|et|y|e|a)\s+)?$/iu.test(text.slice(last.at + last.word.length, at))) close();
    words.push({ at, word });
  }
  close();
  for (const { 0: word, index: at } of text.matchAll(GERMAN)) if (!taken.has(at)) { const value = germanOf(word.toLowerCase()); if (!Number.isNaN(value)) add(at, word, exactly(value)); }
  for (const { 0: words, 1: one, index } of text.matchAll(JUST_ONE)) add(index + words.length - one!.length, one!, exactly(1));
  for (const { 0: word, index: at } of text.matchAll(NOUGHT)) add(at, word, exactly(0));
  for (const { 0: word, index: at } of text.matchAll(HAN)) if (!taken.has(at) && word !== '一' && !/単位|单位/.test(text.slice(Math.max(0, at - 5), at)) && ([...word].length > 1 || HAN_COUNTS.test(text.slice(at + word.length)))) add(at, word, signsOf(word));
  for (const { 0: word, index: at } of text.matchAll(KOREAN)) if (!taken.has(at)) add(at, word, signsOf(word));
  for (const { 0: word, 1: tens, 2: ones, index: at } of text.matchAll(KOREAN_COUNT)) if (word !== '') add(at, word, exactly((tens === '스무' ? 2 : KOREAN_TENS.indexOf(tens ?? '') + 1) * 10 + KOREAN_ONES.indexOf(ones ?? '') + 1));
  for (const { 0: word, index: at } of text.matchAll(/[壹贰貳叁參肆伍陆陸柒捌玖拾佰仟万萬亿億]{2,40}/gu)) if (/[壹贰貳叁參肆伍陆陸柒捌玖拾佰仟]/u.test(word)) add(at, word, exactly(hanOf([...word].map((sign) => ON_A_CHEQUE[sign] ?? sign).join(''))));
  for (const { 0: word, index: at } of text.matchAll(ROMAN)) add(at, word, exactly(romanOf(word)));
  // what is a number in an alphabet of its own: "༳", "𐄫"
  for (const { 0: sign, index: at } of text.matchAll(/[\p{No}\p{Nl}]/gu)) add(at, sign, [[reading(Number.NaN, 1, 1)]]);
  return found;
}
/** What stands before a million and makes another number of it: "half a million", "drei viertel Millionen", "un cuarto de millón". */
const PART_OF: ReadonlyArray<readonly [RegExp, number]> = [
  [/(?<!\p{L})(?:(?:one|an?|eine?) and a half|anderthalb|eineinhalb|ein(?:e|en)? und eine halbe)[\s-]{1,3}$/iu, 1.5],
  [/(?<!\p{L})(?:three quarters of an?|three[- ]quarter|drei ?viertel(?: einer)?|trois quarts? d(?:e |['’]un )|tres cuartos de(?: un)?|tre quarti di(?: un)?|três quartos de(?: um)?)[\s-]{0,3}$/iu, 0.75],
  [/(?<!\p{L})(?:(?:an? )?quarter(?: of an?)?|(?:eine )?viertel|un quart d(?:e |['’]un )|un cuarto de(?: un)?|un quarto di(?: un)?|um quarto de(?: um)?)[\s-]{0,3}$/iu, 0.25],
  [/(?<!\p{L})(?:half an?|(?:eine[rnms]? )?halbe[nr]?|(?:un )?demi|medio|mezzo|meio)[\s-]{1,3}$/iu, 0.5],
];
/** "un million et demi", "un millón y medio" */
const HALF_MORE = /^\s(?:and a half|et demie?|y medio|e mezzo|e meio)(?!\p{L})/iu;
/**
 * The numbers from a thousand on that a text says with a word or a sign for the noughts: "1 million", "2,5 Mio.", "15k", "a hundred thousand", "half a million", "1万5千". `values`: the ways to read it, and
 * for a part of a million also the whole one.
 */
export function writtenShort(text: string): Array<{ written: string; values: number[] }> {
  // "B2B" and "X1K" are names
  return shortIn(numbersIn(daysOf(asItLooks(text)).rest.replace(/(?<![\p{L}\p{N}])\p{Script=Latin}+[-_]?\d[\p{L}\p{N}_-]*/gu, ' ')));
}
const shortIn = (found: readonly Found[]): Array<{ written: string; values: number[] }> => found.flatMap(({ written, ways, before, behind }) => {
  const values = (ways.at(-1) ?? []).map(({ value }) => value);
  if (!/\p{L}/u.test(written) || /^[MDCLXVI]+$/.test(written) || !values.some((value) => value >= 1000)) return [];
  for (const [pattern, part] of PART_OF) { const said = pattern.exec(before); if (said) return [{ written: said[0] + written, values: values.flatMap((value) => [value * part, value]) }]; }
  const more = HALF_MORE.exec(behind);
  // two millions and a half are 2.5 of them
  return [more ? { written: written + more[0], values: values.flatMap((value) => [value + 10 ** (Math.floor(Math.log10(value) / 3) * 3) / 2, value]) } : { written, values }];
});
/** A number word that is another word here: "due on Monday", "Otto", "100 cents", "a million" stays one. */
function isPlainWord(text: string, { at, word }: { at: number; word: string }): boolean {
  const small = word.toLowerCase();
  if (small === 'zero' && /non-$/i.test(text.slice(Math.max(0, at - 4), at))) return true;
  // the unit of a table: "in million EUR"
  if (small in TIMES && /(?:^|[^\p{L}])in\s+(?:[€$£¥]|[A-Z]{3})?\s*$/iu.test(text.slice(Math.max(0, at - 12), at))) return true;
  // "ten" is "the one" in Czech and "this" in Polish, and "onze" is "our" in Dutch
  if (small === 'ten' && /^,?\s+(?:kdo|kto|kter\p{L}*|któr\p{L}*|co|jenž|sam\p{L}*|rok|miesiąc|měsíc|zákazník|klient|jest|je|by[lł]|výsledek|wynik)(?!\p{L})/iu.test(text.slice(at + 3))) return true;
  if (small === 'onze' && /(?<!\p{L})(?:het|van|een|zijn|voor|wij|we|ons|is|heeft|hebben|klanten|omzet)(?!\p{L})/iu.test(text)) return true;
  if (!ALSO_A_WORD.has(small)) return false;
  return !/^\s+(?:mille|cent|%|percent|pour|euro|client|cliente|clienti|ordini|pedidos|kunden|tage|aufträge|fatture|clientes|facturas)/iu.test(text.slice(at + word.length));
}
