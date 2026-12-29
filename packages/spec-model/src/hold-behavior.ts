/**
 * IMP-2: holding how the code behaves today with tests, before a spec changes it (docs/specs/hold-behavior.md): the values
 * on both sides of each limit a rule names, and the text of the work item that asks for the tests.
 *
 * - **Limits** (`limitsOfRule`): the numbers that a word of comparison stands next to ("at most 10", "100 EUR or more",
 *   "between 1 and 5"); in a rule without such a word every number, but for a list of values ("5, 6, 7 and 8 data bits",
 *   "1 and 2 stop bits"), which has no value beside the ones it names. Ids, dates, times, versions, codes (`HTTP 404`, `returns 404`),
 *   names (`5G`), hexadecimal numbers and how far a value is shifted (`seq << 5`) are none; a power (`2^28`) is its value. The step to
 *   the values beside a limit is one of its last decimal place, for an amount of money one of the currency's smallest coin.
 * - **The text** (`holdItem`) is the same for the same rules. Rules and paths are data: each is on one line, in a quote or
 *   in code marks, so none of them can pass for a part of the instructions.
 *
 * Pure and browser-safe.
 */
import { ruleReadings } from './rule-limits.ts';

export interface RuleLimit {
  /** The words of the rule it was read from: `100 EUR or more`. */
  words: string;
  /** Below, at and above it, written as the rule writes numbers. */
  values: [string, string, string];
}

const MAX_LIMITS = 5;
const MAX_DIGITS = 18;

/** `1,000.50`, `1.000,50`, `1 000`, `99.90`, `10`. */
const NUMBER = String.raw`(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d{1,3}(?:[\u00a0\u202f ]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)`;
/** Not a part of an id, a date, a time, a version or a word (`REQ-SHOP-003`, `2026-12-31`, `10:30`, `1.2.3`, `H2O`). */
const NUMBERS = new RegExp(String.raw`(?<![\p{L}\p{N}_#]|[\p{L}\p{N}][-./:,])[-−]?${NUMBER}(?![\p{N}_]|[-/:]\d|[.,]\d|\.[x*](?![\p{L}\p{N}])|st\b|nd\b|rd\b|th\b)`, 'gu');

/** Words before a number that is a name and no amount: `exits with code 1`, `answers HTTP 404`, `port 5432`, `section 3.2`. */
const NAMED = /(?:\b(?:codes?|exit|status(?:es)?|HTTP|error|ports?|signal|SQLSTATE|versions?|TLS|SSL|sections?|chapters?|clauses?|annex|appendix|Abschnitt|Kapitel|Ziffer|Anhang)|§)\s*$/iu;
/** The message of an answer behind its code: `400 "Please specify a hotel"`. */
const MESSAGE_AFTER = /^\s?["“„«]/u;
/** The name HTTP gives a code: `201 Created`, `404 (Not Found)`. In capital letters, as it is written: `200 created accounts` is an amount. */
const REASON_AFTER =
  /^\s?\(?(?:Continue|OK|Created|Accepted|No Content|Partial Content|Moved Permanently|Found|See Other|Not Modified|Temporary Redirect|Permanent Redirect|Bad Request|Unauthorized|Forbidden|Not Found|Method Not Allowed|Not Acceptable|Request Timeout|Conflict|Gone|Length Required|Precondition Failed|(?:Content|Payload) Too Large|URI Too Long|Unsupported Media Type|Range Not Satisfiable|Expectation Failed|Misdirected Request|Unprocessable (?:Content|Entity)|Locked|Failed Dependency|Too Early|Upgrade Required|Precondition Required|Too Many Requests|Request Header Fields Too Large|Unavailable For Legal Reasons|Internal Server Error|Not Implemented|Bad Gateway|Service Unavailable|Gateway Timeout|HTTP Version Not Supported|Insufficient Storage|Loop Detected|Network Authentication Required)\b/;
/** A rule about ports names them in lists and in brackets too: `ports 8300, 8400 and 53/UDP`, `geo (8083)`. */
const ABOUT_PORTS = /\bports?\b/iu;
const isPort = (number: string, after: string): boolean => /^\/(?:UDP|TCP)\b/iu.test(after) || (/^\d{4,5}$/.test(number) && Number(number) >= 1024 && Number(number) <= 65_535);
/** The codes that a server answers with, and the words before one that say so: `returns 404`, `is refused with 400`, `a 409`. */
const HTTP_CODES = new Set(
  '200 201 202 204 206 301 302 303 304 307 308 400 401 403 404 405 406 408 409 410 411 412 413 414 415 416 417 421 422 423 424 425 426 428 429 431 451 500 501 502 503 504 505 507 508 511'.split(' '),
);
const ANSWER_BEFORE = /\b(?:returns?|returning|answers?|answering|responds?|gets?|gives?|with|an?|antwortet|liefert|mit|eine?[mnr]?)\s$/iu;
const ANSWER_AFTER = /^\s(?:responses?|errors?|answers?|status|problems?|Antwort|Fehler)\b/u;

const MONTHS =
  'January|February|March|April|May|June|July|August|September|October|November|December|Januar|Februar|März|Mai|Juni|Juli|Oktober|Dezember|janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre';
/** `1 January 2018`, `3. März`, `March 3, 2018`: the day and the year of a date in words. */
const DAY_BEFORE_MONTH = new RegExp(String.raw`^\.?\s(?:${MONTHS})\b`, 'u');
const AFTER_MONTH = new RegExp(String.raw`\b(?:${MONTHS})\s(?:\d{1,2},?\s)?$`, 'u');

const CODES = 'AED|ARS|AUD|BRL|CAD|CHF|CLP|CNY|COP|CZK|DKK|EGP|EUR|GBP|HKD|HUF|IDR|ILS|INR|JPY|KRW|MXN|MYR|NGN|NOK|NZD|PHP|PLN|RON|SAR|SEK|SGD|THB|TRY|TWD|UAH|USD|VND|ZAR';
/** What makes a number a part of a name or a code: a paragraph of a program (`1400-COMPUTE-FEES`), a code (`type 01`), a generation (`(+1)`). */
const NAME_AFTER = new RegExp(String.raw`^-(?!(?:${CODES})\b)\p{Lu}[\p{Lu}\p{N}-]`, 'u');
/** A capital letter at the number makes it a name (`5G`, `3GPP`, `3D`), but for units (`64KB`, `10M`, `5V`) and currencies. */
const NAME_AT = new RegExp(String.raw`^(?!(?:[KMGT]i?(?:B|b|Hz|W|bit|bps|byte)s?|Hz|[KMTBVWANJCF]|${CODES})\b)\p{Lu}`, 'u');
/** `0x10`, and the 5 of `seq << 5`: neither is an amount. */
const isHex = (number: string, after: string): boolean => number === '0' && /^x[\da-f]/i.test(after);
const SHIFTED = /(?:<<|>>)\s*$/;
/** What a program puts into a field: `defaults to 25`, `is set to 1`, `a sequence starting at 11`. Nothing happens beside it. */
const PUT = /\b(?:default(?:s|ed|ing)?(?: value)?(?: (?:to|of|is))?|(?:re)?set(?:s|ting)?(?: [^.;:,]{1,40})? to|start(?:s|ed|ing)? (?:at|from|with))\s*[`'"“(]?$/iu;
/** A zero is asked for in `if the stock is 0`, and only written in `with collection amount 0`. */
const ZERO = /^[-−]?0+(?:[.,]0+)?$/;
const ASKED = /(?:\b(?:is|are|was|were|be|becomes?|equals?|equal to|of|n?or|not|ist|sind|gleich|von|oder|nicht)|=)\s*[`'"“]?$/iu;
const isPut = (number: string, before: string): boolean => PUT.test(before) || (ZERO.test(number) && !ASKED.test(before));
const isNameOrCode = (number: string, before: string, after: string): boolean =>
  NAME_AFTER.test(after) || NAME_AT.test(after) || /^0\d/.test(number) || before.endsWith('(+') || isHex(number, after) || SHIFTED.test(before);

/** What makes a number the base of a power: `2^28`, `2**28`, `2 to the power of 28`; without a number behind it, nobody knows the value. */
const POWER = /^\s?(?:\^|\*\*|to the power of\b|hoch\b)\s?(\d{1,2}(?![\d.,]\d))?/;

const MONEY = String.raw`[$€£¥₹₩₺₽₫฿₪₴₦₱]|(?:${CODES})\b|(?:euros?|dollars?|pounds?|rupees?|francs?)\b`;
/** Currencies without a smaller coin. */
const WHOLE_MONEY = /[¥₩₫]|\b(?:CLP|IDR|JPY|KRW|VND)\b/i;
const MONEY_BEFORE = new RegExp(String.raw`(?:${MONEY})\s*$`, 'iu');
const MONEY_AFTER = new RegExp(String.raw`^\s*(?:${MONEY})`, 'iu');

/** Words before a number that make it a limit; a currency or "of", "is", "a" may stand between. */
const BEFORE = new RegExp(
  String.raw`(?:[<>≤≥]=?|=[<>]|\b(?:at least|at most|up to|as (?:many|much|few|little) as|(?:no |not )?(?:more|less|fewer|greater|higher|lower|larger|smaller|longer|shorter|older|younger|later|earlier) than|not (?:exceed|reach)|exceed(?:s|ed|ing)?|reach(?:es|ed)?|over|under|above|below|beyond|between|within|after|before|until|from|limit(?:ed)?|max(?:imum|imal)?|min(?:imum|imal)?|mindestens|höchstens|mehr als|weniger als|über|unter|zwischen|ab|bis)\.?)(?:\s+(?:of|is|to|a|an|the|are|von))*[\s:]*(?:(?:${MONEY})\s*)?$`,
  'iu',
);
/** The second number of a range: `between 1 and 10`, `1 to 10`, `1–10`. */
const RANGE = new RegExp(String.raw`(?:\s(?:and|to|und|bis)\s+|(?:(?<!\s)\s+)?[-–—]\s*)(?:(?:${MONEY})\s*)?$`, 'iu');
/** What stands between two values of a list: `5, 6, 7 and 8`. Of two with "and", only a word before them makes a range. */
const LISTED = /^(?:\s*,\s*(?:(?:and|or|und|oder)\s+)?|\s+(?:and|or|und|oder)\s+)$/iu;
/** Words after a number, with at most two words of what is counted between: `100 EUR or more`, `5 items at most`. */
const AFTER = new RegExp(
  String.raw`^\s*(?:%|(?:${MONEY})|[\p{L}]+)?(?:\s+[\p{L}]+)?\s*(?:\+|\b(?:or|and|oder|und) (?:more|less|fewer|over|under|above|below|higher|lower|longer|shorter|older|younger|later|earlier|mehr|weniger)\b|\bat (?:the )?(?:most|least)\b|\bmax(?:imum)?\b|\bmin(?:imum)?\b)`,
  'iu',
);

interface Found {
  from: number;
  to: number;
  /** As the rule writes it; the value of a power. */
  number: string;
  isMoney: boolean;
  isWhole: boolean;
  isLimit: boolean;
  /** One of several values that the rule lists: no value stands beside it. */
  isListed: boolean;
}

/** How far from a number the words stand that say something about it: a rule of 4,000 numbers is not read whole for each of them. */
const BESIDE = 300;
const beforeIt = (text: string, at: number) => text.slice(Math.max(0, at - BESIDE), at);
const behindIt = (text: string, at: number) => text.slice(at, at + BESIDE);

function numbersIn(text: string): Found[] {
  const out: Found[] = [];
  const isAboutPorts = ABOUT_PORTS.test(text);
  // "HTTP 400 … when missing, hotelId (400 …)": what was a code once is that code in the whole rule. A short one is not:
  // "exits with code 1 after 1 minute"
  const codes = new Set<string>();
  /** Where a name stands, also as a later one of a list: `versions 1.0 and 2.0`, but not `code 1 and 2 retries`. */
  const names = new Set<number>();
  let named = -1;
  for (const m of text.matchAll(NUMBERS)) {
    const to = m.index + m[0].length;
    const isLong = /^(?:\d{3,}|\d+\.\d+)$/.test(m[0]);
    if (NAMED.test(beforeIt(text, m.index)) || (named >= 0 && LISTED.test(text.slice(named, m.index)) && (isLong || !COUNTED.test(behindIt(text, to))))) {
      named = to;
      names.add(m.index);
      if (isLong) codes.add(m[0]);
    } else named = -1;
  }
  let read = 0;
  for (const m of text.matchAll(NUMBERS)) {
    const from = m.index;
    // the exponent of the power before it
    if (from < read) continue;
    const base = from + m[0].length;
    const power = POWER.exec(behindIt(text, base));
    read = base + (power?.[0].length ?? 0);
    if (power && (power[1] === undefined || !/^\d+$/.test(m[0]))) continue;
    const number = power ? (BigInt(m[0]) ** BigInt(power[1]!)).toString() : m[0];
    if (number.replace(/\D/g, '').length > MAX_DIGITS) continue;
    const to = read;
    const before = beforeIt(text, from);
    const after = behindIt(text, to);
    if (isNameOrCode(m[0], before, after) || DAY_BEFORE_MONTH.test(after) || AFTER_MONTH.test(before)) continue;
    const last = out.at(-1);
    const coin = MONEY_BEFORE.exec(before)?.[0] ?? MONEY_AFTER.exec(after)?.[0];
    const between = last && (from - last.to > BESIDE ? `${behindIt(text, last.to)}…` : text.slice(last.to, from));
    // a word of comparison before the first value of a list counts for all: "at most 10, 20 and 30 seats"
    const isListed = last !== undefined && LISTED.test(between!) && !last.isLimit && !BEFORE.test(before);
    if (isListed) last.isListed = true;
    const inRange = last !== undefined && !isListed && (RANGE.test(between!) || LISTED.test(between!)) && between!.length <= 20;
    if (inRange && !last.isLimit) last.isLimit = true;
    const isLimit = inRange || BEFORE.test(before) || AFTER.test(after);
    if (!isLimit && (names.has(from) || codes.has(m[0]) || (/^[1-5]\d\d$/.test(m[0]) && MESSAGE_AFTER.test(after)) || isAnswerCode(m[0], before, after) || isPut(m[0], before) || (isAboutPorts && isPort(m[0], after)))) continue;
    out.push({ from, to, number, isMoney: coin !== undefined, isWhole: coin !== undefined && WHOLE_MONEY.test(coin), isLimit, isListed: isListed && !isLimit });
  }
  // "between 1 and 10 EUR": the coin is said once
  for (const [i, n] of out.entries()) {
    const next = out[i + 1];
    if (next?.isMoney && !n.isMoney && RANGE.test(text.slice(n.to, next.from))) Object.assign(n, { isMoney: true, isWhole: next.isWhole });
  }
  return out;
}

/** The value one step below, the value itself and the one above, in the number's own way of writing. */
function around({ number, isMoney, isWhole }: Found): [string, string, string] {
  const negative = /^[-−]/.test(number);
  const digits = number.replace(/^[-−]/, '');
  const separators = digits.match(/[.,\u00a0\u202f ]/g) ?? [];
  const last = separators.at(-1);
  // the last one starts the decimals, unless three digits follow and it can be one between thousands
  const isDecimal = last !== undefined && (last === '.' || last === ',') && (!/[.,]\d{3}$/.test(digits) || new Set(separators).size > 1) && separators.filter((s) => s === last).length === 1;
  const thousands = separators.find((s) => !isDecimal || s !== last) ?? '';
  const [whole = '', written = ''] = isDecimal ? [digits.slice(0, digits.lastIndexOf(last)), digits.slice(digits.lastIndexOf(last) + 1)] : [digits, ''];
  const places = isMoney && !isWhole && written.length < 2 ? 2 : written.length;
  const mark = isDecimal ? last : thousands === '.' ? ',' : '.';
  const value = BigInt(whole.replace(/\D/g, '') + written.padEnd(places, '0')) * (negative ? -1n : 1n);
  const say = (n: bigint): string => {
    const all = (n < 0n ? -n : n).toString().padStart(places + 1, '0');
    const front = all.slice(0, all.length - places);
    const grouped = thousands ? front.replace(/\B(?=(\d{3})+$)/g, thousands) : front;
    return `${n < 0n ? '-' : ''}${grouped}${places > 0 ? mark + all.slice(-places) : ''}`;
  };
  return [say(value - 1n), say(value), say(value + 1n)];
}

const digitsOf = (written: string) => written.replace(/\D/g, '');

/**
 * Whether a value can stand beside this number of the rule: not beside the code of an answer (`HTTP 400`), the number of a
 * port or a part of a name. `written` is the number as the rule writes it, with its unit or without.
 */
export function isAmountOf(rule: string): (written: string) => boolean {
  const text = rule.replace(/\s+/g, ' ').trim();
  const amounts = new Set(numbersIn(text).map((n) => digitsOf(text.slice(n.from, n.to))));
  return (written) => amounts.has(digitsOf(written));
}

/** What is counted, behind a number that no word of comparison follows: `10 minutes`, and not `60 and` or `0.01 when`. */
const COUNTED = new RegExp(
  `^\\s?%|^\\s(?!(?:${[
    'and|or|to|from|for|when|if|while|until|unless|in|on|at|by|per|with|without|as|is|are|was|were|than|then|that|which|who|because|but|so|the|an?',
    'und|oder|bis|von|für|wenn|falls|solange|im|am|bei|mit|ohne|pro|als|ist|sind|dann|dass|der|die|das|den|dem|weil|aber|ein|eine',
    'et|ou|à|de|du|des|pour|quand|lorsque|si|tant|en|au|aux|dans|sur|par|avec|sans|est|sont|que|qui|le|la|les|une?|mais',
  ].join('|')})(?!\\p{L}))\\p{L}+`,
  'u',
);

/** `returns 404 when …`, `a 409 error`, and not `returns 200 items`: a number that something is counted with is an amount. */
const isAnswerCode = (number: string, before: string, after: string): boolean =>
  HTTP_CODES.has(number) && (REASON_AFTER.test(after) || (ANSWER_BEFORE.test(before) && (ANSWER_AFTER.test(after) || !COUNTED.test(after))));

/** The limits a rule names, in its order, at most five; of a value that differs between variants each one. */
export function limitsOfRule(rule: string): RuleLimit[] {
  const out = new Map<string, RuleLimit>();
  for (const reading of ruleReadings(rule)) for (const l of limitsIn(reading)) if (!out.has(l.values[1])) out.set(l.values[1], l);
  return [...out.values()].slice(0, MAX_LIMITS);
}

function limitsIn(rule: string): RuleLimit[] {
  const text = rule.replace(/\s+/g, ' ').trim();
  const numbers = numbersIn(text);
  const limits = numbers.filter((n) => n.isLimit);
  const out = new Map<string, RuleLimit>();
  for (const n of limits.length > 0 ? limits : numbers.filter((n) => !n.isListed)) {
    const values = around(n);
    const before = (BEFORE.exec(beforeIt(text, n.from))?.[0] ?? MONEY_BEFORE.exec(beforeIt(text, n.from))?.[0] ?? '').trimStart();
    const after = AFTER.exec(behindIt(text, n.to))?.[0] ?? MONEY_AFTER.exec(behindIt(text, n.to))?.[0] ?? (COUNTED.exec(behindIt(text, n.to))?.[0] ?? '');
    if (!out.has(values[1])) out.set(values[1], { words: `${before}${text.slice(n.from, n.to)}${after}`.trim(), values });
  }
  return [...out.values()];
}

// ── the work item ───────────────────────────────────────────────────────────

/** Lines of code a rule rests on. */
export interface HeldPlace {
  repository: string;
  path: string;
  from: number;
  to: number;
  routine: string | null;
}

export interface HeldRule {
  /** `REQ-SHOP-003`; null for a rule without an id. */
  ref: string | null;
  text: string;
  /** The spec changes the rule; else it is a neighbour, which has to stay as it is. */
  isChanged: boolean;
  places: readonly HeldPlace[];
  /** `TC-12`: the case a person carries out, where no automated test is possible. */
  testCase: string | null;
}

export interface HoldItemText {
  title: string;
  purpose: string;
  acceptance: string[];
}

/** Rules of one item, and bytes of its text: more rules make another item of the same module. */
export const HOLD_ITEM_LIMITS = { rules: 20, bytes: 16_384 } as const;
const RULE_CHARS = 400;
const NAME_CHARS = 60;
const PLACES = 5;
/** The other rules whose limits a rule without one is told to stay away from. */
const OTHERS = 3;

const oneLine = (text: string) => text.replace(/[\s\p{Cc}]+/gu, ' ').trim();
const cut = (text: string, max: number) => (Array.from(text).length > max ? `${Array.from(text).slice(0, max - 1).join('').trimEnd()}…` : text);
const code = (text: string) => `\`${oneLine(text).replaceAll('`', "'")}\``;
const list = (words: readonly string[]) => (words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);

/**
 * Whether a line of `tasks.md` is an item made here, by its title: `holdItem`'s and `holdOddityItem`'s. It holds what the
 * code does today, so it names no criterion of the spec.
 */
export const isHoldItemTitle = (title: string): boolean => /^(?:Write tests of|Write down) how .+ behaves today: |^Hold \S+ with a test: /.test(title);

/** How a test names the rule: its id, or the first words of a rule without one. */
export const nameOfRule = (rule: Pick<HeldRule, 'ref' | 'text'>): string => rule.ref ?? cut(oneLine(rule.text), NAME_CHARS);

const placeOf = (p: HeldPlace) => `${code(p.path)} ${p.from === p.to ? `line ${p.from}` : `lines ${p.from} to ${p.to}`}${p.routine ? ` (${code(p.routine)})` : ''} in ${code(p.repository)}`;
const valuesOf = (rule: HeldRule) => limitsOfRule(rule.text).map((l) => `${list(l.values)} (${code(l.words)})`);

export interface HoldItemOf<R extends HeldRule = HeldRule> {
  /** The folder the rules' code is in; null when no code is known for them. */
  module: string | null;
  /** The spec's title. */
  spec: string;
  rules: readonly R[];
}

/** The items for the rules of one module, in their order: as many as their number and their text need. */
export function holdItems<R extends HeldRule>(of: HoldItemOf<R>): Array<HoldItemText & { rules: readonly R[] }> {
  const { rules } = of;
  if (rules.length === 0) return [];
  const text = holdItem(of);
  const fits = rules.length <= HOLD_ITEM_LIMITS.rules && new TextEncoder().encode(text.purpose).length <= HOLD_ITEM_LIMITS.bytes;
  if (fits || rules.length === 1) return [{ ...text, rules }];
  const half = Math.min(HOLD_ITEM_LIMITS.rules, Math.ceil(rules.length / 2));
  return [...holdItems({ ...of, rules: rules.slice(0, half) }), ...holdItems({ ...of, rules: rules.slice(half) })];
}

/** Code that came without tests has no tool for them either: the rule on what may change must leave room for one. */
const FIRST_TESTS = '- If the repository has no tests yet, set up what its language and its build use most, as small as it can be, and say in the pull request how the tests are run.';
const ONLY_TESTS = 'No file of the product is changed: only tests, what tests read, and what it takes to run them.';

export function holdItem({ module, spec, rules }: HoldItemOf): HoldItemText {
  const automated = rules.filter((r) => r.testCase === null);
  const byHand = rules.filter((r) => r.testCase !== null);
  const names = rules.slice(0, 5).map(nameOfRule);
  const where = module === null ? 'the code' : module;
  const title = cut(oneLine(`${automated.length > 0 ? 'Write tests of' : 'Write down'} how ${where} behaves today: ${names.join(', ')}${rules.length > names.length ? ` and ${rules.length - names.length} more` : ''}`), 200);

  const out = [
    `The spec ${code(spec)} ${rules.some((r) => r.isChanged) ? 'changes rules' : 'touches the code of rules'} that no test holds. This item comes first, so that everybody can see afterwards what else changed.`,
    '',
    ...(automated.length > 0
      ? [
          '- Assert what the code does today, also when it looks wrong. What is right is decided elsewhere: write what looks wrong into the pull request.',
          '- Do not change the code of the product. If a test cannot be written without that, say so in the pull request instead.',
          FIRST_TESTS,
          '- Name each test after its rule, with the id of the rule in the name, so that a reviewer finds the tests of a rule. Where the language has no hyphen in names, `test_req_chk_002` and `testReqChk002` name REQ-CHK-002 too.',
          '- Test every limit below it, at it and above it.',
          // a model tested the rounding of a discount at the limit from which it is given: that test broke with the limit
          '- Each test fails only when its own rule changes. Away from the limits of its own rule it uses values that are far from the limits of the other rules, such as ten times as much.',
        ]
      : ['- Nothing is programmed for this item. Carry out each test case below on the system as it is, before the change, and write into it what you see, also when it looks wrong. What is right is decided elsewhere.']),
  ];
  const describe = (rule: HeldRule) => {
    out.push('', `### ${oneLine(nameOfRule(rule)).replace(/([\\*_[\]<>`#])/g, '\\$1')}`, '', `> ${cut(oneLine(rule.text), RULE_CHARS)}`, '');
    out.push(rule.isChanged ? '- The spec changes this rule.' : '- The spec does not change this rule: it has to stay as it is.');
    for (const p of rule.places.slice(0, PLACES)) out.push(`- Code: ${placeOf(p)}`);
    if (rule.places.length > PLACES) out.push(`- And ${rule.places.length - PLACES} more ${rule.places.length - PLACES === 1 ? 'place' : 'places'}.`);
    if (rule.places.length === 0) out.push('- No code is named for this rule. Find it first, and name it as the source of the rule.');
    const values = valuesOf(rule);
    if (values.length > 0) out.push(`- Values to test: ${values.join('; ')}`);
    else {
      // a model took the limit in the code, which is another rule's, for this rule's own: the change of that rule broke both tests
      const others = automated.filter((o) => o !== rule && limitsOfRule(o.text).length > 0);
      out.push(others.length === 0
        ? '- The rule names no limit. Look for limits in the code, and test both sides of each.'
        : `- The rule names no limit. Look for limits in the code that no other rule here names, and test both sides of each. No value at or near ${others.slice(0, OTHERS).map((o) => `${valuesOf(o).join(' or ')} of ${o.ref ?? 'another rule'}`).join(', nor ')}: such a test fails when that rule changes.`);
    }
    if (rule.testCase) out.push(`- By hand: carry out ${rule.testCase} on the system as it is, and write into it what the system does.`);
  };
  if (automated.length > 0) out.push('', '## Rules to hold with automated tests');
  automated.forEach(describe);
  if (byHand.length > 0) out.push('', '## Rules to hold by hand');
  byHand.forEach(describe);

  const acceptance = [
    ...automated.map((r) => {
      const at = limitsOfRule(r.text).map((l) => list(l.values));
      return `A test with ${nameOfRule(r)} in its name holds what the code does today${at.length > 0 ? ` at ${at.join('; ')}` : ''}.`;
    }),
    ...byHand.map((r) => `${r.testCase} says what the system does today for ${nameOfRule(r)}.`),
    ...(automated.length > 0 ? ['Every new test passes on the code as it is, before the change.', ONLY_TESTS] : []),
  ];
  return { title, purpose: out.join('\n'), acceptance };
}

// ── what looks wrong and stays ──────────────────────────────────────────────

/** IMP-7: something the product does that looks wrong and is kept on purpose. */
export interface HeldOddity {
  /** `OP-12`: where the decision is, and who relies on it. */
  key: string;
  /** What the product does, in the team's words, or the rule that says it. */
  what: string;
  /** Why it stays. */
  reason: string | null;
  /** Null lines: the whole file. */
  places: ReadonlyArray<{ repository: string; path: string; from: number | null; to: number | null }>;
  /** People who see no code read the item: it leads to the decision, which shows the others the places. */
  isHidden?: boolean;
}

const oddityPlace = (p: HeldOddity['places'][number]) =>
  p.from === null ? `${code(p.path)} in ${code(p.repository)}` : placeOf({ repository: p.repository, path: p.path, from: p.from, to: p.to ?? p.from, routine: null });

/**
 * The item that asks for a test of a kept oddity. Who relies on it is not said here, only where it stands: an item can go
 * to a tracker outside, and the names of customers must not.
 */
export function holdOddityItem({ key, what, reason, places, isHidden = false }: HeldOddity): HoldItemText {
  const said = cut(oneLine(what), RULE_CHARS);
  const values = limitsOfRule(what).map((l) => `${list(l.values)} (${code(l.words)})`);
  const purpose = [
    `This looks wrong and stays as it is: somebody relies on it. ${key} has the decision, and says who. A test holds it, so that nobody tidies it up by accident.`,
    '',
    `> ${said}`,
    '',
    ...(reason ? ['Why it stays:', '', `> ${cut(oneLine(reason), RULE_CHARS)}`, ''] : []),
    '- Assert what the code does today, exactly: names, order, format and values as they come out, also where they look wrong.',
    '- Do not change the code of the product. If a test cannot be written without that, say so in the pull request instead.',
    FIRST_TESTS,
    `- Name the test after the decision, with ${key} in the name, so that whoever sees it fail finds out why it is so.`,
    ...(values.length > 0 ? [`- Values to test: ${values.join('; ')}`] : []),
    '',
    ...(places.length === 0
      ? [`No code is named for it. Find it first, and name it in ${key}.`]
      : isHidden
        ? [`Where it is in the code is at ${key}.`]
        : ['Where it is:', '', ...places.map((p) => `- Code: ${oddityPlace(p)}`)]),
  ];
  return {
    title: cut(oneLine(`Hold ${key} with a test: ${what}`), 200),
    purpose: purpose.join('\n'),
    acceptance: [
      `A test with ${key} in its name holds what the product does today, and fails when that is changed.`,
      'It passes on the code as it is.',
      ONLY_TESTS,
    ],
  };
}
