/**
 * Personal data in running text (DSI-6): each kind by its shape, its check digits and, where the shape is weak, a word
 * that stands before it on the same line. Every pattern has bounded repeats and may start only where a word or number
 * starts, so a long hostile text takes time in proportion to its length (`speed.test.ts`). A text whose lines end where they are
 * full is read a second time over its line ends (lines.ts), since a value can go over one.
 *
 * WRONG FINDINGS COST TRUST. A technical document is full of numbers, versions and sample addresses, so these are left
 * out here (a table's column is judged by its heading and its values instead, tables.ts):
 * - email addresses of the domains reserved for examples (RFC 2606), shared mailboxes (`support@…`) and placeholders;
 * - private, reserved and network IP addresses, version numbers and section numbers;
 * - a national number whose shape many numbers have, a telephone number without its country and a date, unless a word
 *   in front says what it is.
 * Chinese, Japanese and Korean stand without spaces between the words, so a value may touch their letters
 * (`手机13800000000`): only a letter of a script with capitals (`\p{LC}`) makes a longer word of it.
 *
 * Names and addresses in running text are not looked for: patterns cannot, and the small open models that were
 * measured marked too much (docs/adr/0020-personal-data-names.md).
 */

import {
  austrianIdValid,
  belgianIdValid,
  brazilianCpfValid,
  cardValid,
  chineseIdValid,
  dayExists,
  dutchBsnValid,
  frenchSocialSecurityValid,
  germanPensionIdValid,
  germanTaxIdValid,
  IBAN_LENGTHS,
  ibanValid,
  indianAadhaarValid,
  ipv4Parts,
  italianTaxCodeValid,
  nationalInsuranceNumberValid,
  polishIdValid,
  publicIpv4,
  publicIpv6,
  socialSecurityNumberValid,
  spanishIdValid,
  swedishIdValid,
  swissIdValid,
} from './checks.ts';
import type { PersonalDataKind } from './kinds.ts';
import { readOverLines, type ReadLines } from './lines.ts';
import { readWithoutUnseen, withUsualSigns } from './signs.ts';
import { readWithoutEscapes, type ReadText } from '../utils/markdown-escapes.ts';

/** One finding in a text, by its characters: `text.slice(start, end)` is the value. */
export interface TextHit {
  kind: PersonalDataKind;
  start: number;
  end: number;
}

/** Characters before a value in which a word may say what it is. */
const CONTEXT_CHARS = 60;

/** What stands before `start` on its line, at most CONTEXT_CHARS. */
function before(text: string, start: number, chars = CONTEXT_CHARS): string {
  const part = text.slice(Math.max(0, start - chars), start);
  return part.slice(part.lastIndexOf('\n') + 1);
}

const compact = (value: string) => value.replace(/[\s.\-/()]/g, '');

// ── email ───────────────────────────────────────────────────────────────────

const LOCAL_CHAR = /[\p{LC}\p{N}._%+'-]/u;
const DOMAIN = /^(?:[\p{LC}\p{N}](?:[\p{LC}\p{N}-]{0,61}[\p{LC}\p{N}])?\.){1,8}(\p{LC}{2,24})/u;
/** The same for a mailbox and a domain of another script (`例子.中国`), looked for only where the first find nothing. */
const ANY_LOCAL_CHAR = /[\p{L}\p{N}._%+'-]/u;
const ANY_DOMAIN = /^(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.){1,8}(\p{L}{2,24})/u;
/** Names that end like a domain and are none: a picture's file name (`logo@2x.png`), a unit of a service manager. */
const NOT_A_TLD = /^(?:png|jpe?g|gif|svg|webp|ico|js|ts|tsx|jsx|css|json|service|socket|timer|target|local|internal|lan|corp|home)$/i;
/** Domains nobody has (RFC 2606 and 6761). */
const RESERVED_DOMAIN = /(?:^|\.)(?:example\.(?:com|net|org|edu)|example|test|invalid|localhost)$/i;
/** Accounts of a machine that are written like a mailbox. */
const MACHINE_DOMAIN = /(?:^|\.)(?:gserviceaccount\.com|noreply\.github\.com|calendar\.google\.com)$/i;
/** Mailboxes of a team or a machine, and the names people write in a sample. */
const SHARED_MAILBOX =
  /^(?:info|kontakt|contact|hello|hallo|office|sales|vertrieb|support|help|helpdesk|service|kundenservice|team|admin|administrator|root|webmaster|postmaster|hostmaster|abuse|secur(?:ity|e)|privacy|datenschutz|legal|press|presse|jobs|careers|karriere|billing|accounting|buchhaltung|invoices?|rechnung(?:en)?|orders?|bestellung(?:en)?|marketing|newsletter|news|feedback|no-?reply|do-?not-?reply|notifications?|alerts?|mailer-daemon|bot|ops|operations|oss|open-?source|opencode|community|conduct|reports?|ci|build|deploy|releases?|git|hg|svn|ssh|ftp|www|api|user|username|usuario|name|your[._-]?name|you|me|someone|somebody|nobody|email|e-?mail|test|tester|testing|example|sample|demo|foo|bar|baz|first(?:name)?[._-]?last(?:name)?|vorname[._-]nachname|john[._-]?doe|jane[._-]?doe|max[._-]?mustermann|erika[._-]?mustermann)$/i;

/** The bounds of an email address around the `@` at `at`, or null. */
function emailAround(text: string, at: number): { start: number; end: number; local: string; domain: string } | null {
  const startOf = (char: RegExp) => {
    let start = at;
    while (start > 0 && at - start < 64 && char.test(text[start - 1]!)) start--;
    while (start < at && /[.%+'-]/.test(text[start]!)) start++;
    return start;
  };
  let start = startOf(LOCAL_CHAR);
  if (start === at) start = startOf(ANY_LOCAL_CHAR);
  if (start === at) return null;
  const rest = text.slice(at + 1, at + 254);
  const m = DOMAIN.exec(rest) ?? ANY_DOMAIN.exec(rest);
  // `package@3.3.3.patch`: a version, whatever stands behind it
  if (!m || NOT_A_TLD.test(m[1]!) || /^\d+\.\d+\./.test(m[0])) return null;
  const end = at + 1 + m[0].length;
  if (/[\p{LC}\p{N}_@]/u.test(text[end] ?? '') || (text[end] === '-' && /[\p{LC}\p{N}]/u.test(text[end + 1] ?? ''))) return null;
  return { start, end, local: text.slice(start, at), domain: m[0] };
}

/** Whether the whole of `value` has the shape of an email address, of any domain (a cell of a column). */
export function isEmailAddress(value: string): boolean {
  const at = value.indexOf('@');
  if (at < 1 || value.length > 254) return false;
  const found = emailAround(value, at);
  return found !== null && found.start === 0 && found.end === value.length;
}

function findEmails(text: string, out: TextHit[]): void {
  for (let at = text.indexOf('@'); at !== -1; at = text.indexOf('@', at + 1)) {
    const found = emailAround(text, at);
    if (!found || RESERVED_DOMAIN.test(found.domain) || MACHINE_DOMAIN.test(found.domain) || SHARED_MAILBOX.test(found.local)) continue;
    // `ssh://deploy@host.name`, `https://user:word@host.name`: a login of a machine, not a mailbox
    if (/:\/\/(?:[^\s/@]{0,40}:)?$/.test(before(text, found.start))) continue;
    out.push({ kind: 'email', start: found.start, end: found.end });
  }
}

// ── bank accounts and cards ─────────────────────────────────────────────────

const IBAN_START = /(?<![\p{LC}\p{N}])[A-Za-z]{2}\d{2}(?=[ -]?[A-Za-z0-9])/gu;

/** Where the five parts of a UUID start in it. */
const UUID_PARTS = [0, 9, 14, 19, 24];
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\p{LC}\p{N}])/iu;

/** Whether the word at `start` is a part of a UUID: some of them have the check digits of an account by chance, and a transcript of Teams has one for each line. */
const inUuid = (text: string, start: number) => UUID_PARTS.some(at => start >= at && UUID.test(text.slice(start - at, start - at + 37)));

function findIbans(text: string, out: TextHit[]): void {
  for (const m of text.matchAll(IBAN_START)) {
    const length = IBAN_LENGTHS[m[0].slice(0, 2).toUpperCase()];
    if (!length) continue;
    // exactly the country's length, with single spaces or dashes between
    let value = m[0].toUpperCase();
    let end = m.index + 4;
    while (value.length < length) {
      if (/[ -]/.test(text[end] ?? '') && /[A-Za-z0-9]/.test(text[end + 1] ?? '')) end++;
      const c = text[end] ?? '';
      if (!/[A-Za-z0-9]/.test(c)) break;
      value += c.toUpperCase();
      end++;
    }
    if (value.length === length && !/[\p{LC}\p{N}]/u.test(text[end] ?? '') && ibanValid(value) && !inUuid(text, m.index)) out.push({ kind: 'iban', start: m.index, end });
  }
}

/**
 * A comma is a decimal comma only behind a single zero (`0,4006…`): nobody writes so many digits behind another number. Any other one stands
 * between two values (`1001,4006…,12.50`, a row of a file in a question), and so does one with a further comma right behind the digits.
 */
const CARD = /(?<![\p{LC}\p{N}_.+-])\d(?:[ -]?\d){12,18}(?![\p{LC}\p{N}_]|[.-]\d)/gu;
const isDecimal = (text: string, start: number, end: number) => /(?<![\p{N}.,([])0,$/u.test(text.slice(Math.max(0, start - 3), start)) && !/^,\S/.test(text.slice(end, end + 2));

function findCards(text: string, out: TextHit[]): void {
  for (const m of text.matchAll(CARD)) {
    const end = m.index + m[0].length;
    if (cardValid(compact(m[0])) && !isDecimal(text, m.index, end)) out.push({ kind: 'card', start: m.index, end });
  }
}

/** Whether the whole of `value` is an IBAN or a card number that passes its check digits. */
export const isIban = (value: string) => value.length <= 50 && ibanValid(value.replace(/[ -]/g, '').toUpperCase());
export const isCardNumber = (value: string) => value.length <= 40 && /^\d[\d -]*\d$/.test(value) && cardValid(compact(value));

// ── national numbers ────────────────────────────────────────────────────────

export interface NationalNumber {
  /** ISO 3166-1 alpha-2. */
  country: string;
  name: string;
  pattern: RegExp;
  valid(compacted: string): boolean;
  /** A shape many other numbers have: counted in running text only behind one of `words`. */
  weak?: true;
  words: RegExp;
}

const START = String.raw`(?<![\p{LC}\p{N}_.+/-])`;
const END = String.raw`(?![\p{LC}\p{N}_]|[./-]\p{N})`;
const number = (body: string) => new RegExp(`${START}${body}${END}`, 'gu');

/** The countries whose rule is public, those the first customers need first. */
export const NATIONAL_NUMBERS: readonly NationalNumber[] = [
  { country: 'DE', name: 'Steuer-ID', pattern: number(String.raw`[1-9]\d(?: ?\d{3}){3}`), valid: germanTaxIdValid, weak: true, words: /steuer-?\s?id|steueridentifikation|identifikationsnummer|\bid-?nr|\btax\s?(?:id|number)|\btin\b/i },
  { country: 'DE', name: 'Rentenversicherungsnummer', pattern: number(String.raw`\d{2} ?\d{6} ?[A-Z] ?\d{3}`), valid: germanPensionIdValid, words: /versicherungs-?(?:nummer|nr)|\bsv-?(?:nummer|nr)/i },
  { country: 'US', name: 'Social security number', pattern: number(String.raw`\d{3}-\d{2}-\d{4}`), valid: socialSecurityNumberValid, words: /\bssn\b|social\s?security/i },
  { country: 'GB', name: 'National insurance number', pattern: number(String.raw`[A-Z]{2} ?\d{2} ?\d{2} ?\d{2} ?[A-D]`), valid: nationalInsuranceNumberValid, weak: true, words: /\bnino?\b|\bni\s?(?:no|number)|national\s?insurance/i },
  { country: 'FR', name: 'NIR', pattern: number(String.raw`[1-478] ?\d{2} ?\d{2} ?(?:\d{2}|2[AB]) ?\d{3} ?\d{3} ?\d{2}`), valid: frenchSocialSecurityValid, words: /\bnir\b|s[ée]curit[ée]\s?sociale|\binsee\b/i },
  { country: 'ES', name: 'DNI or NIE', pattern: number(String.raw`(?:\d{8}|[XYZ]-?\d{7})-?[A-Z]`), valid: spanishIdValid, words: /\bdni\b|\bnie\b|\bnif\b/i },
  { country: 'IT', name: 'Codice fiscale', pattern: number(String.raw`[A-Z]{6}[0-9LMNP-V]{2}[ABCDEHLMPRST][0-9LMNP-V]{2}[A-Z][0-9LMNP-V]{3}[A-Z]`), valid: italianTaxCodeValid, words: /codice\s?fiscale/i },
  { country: 'NL', name: 'BSN', pattern: number(String.raw`(?:\d{9}|\d{4}[. ]\d{2}[. ]\d{3})`), valid: dutchBsnValid, weak: true, words: /\bbsn\b|burgerservice|sofi-?nummer/i },
  { country: 'BE', name: 'Rijksregisternummer', pattern: number(String.raw`\d{2}\.\d{2}\.\d{2}-\d{3}\.\d{2}`), valid: belgianIdValid, words: /rijksregister|registre\s?national|\binsz\b|\bniss\b/i },
  { country: 'AT', name: 'Sozialversicherungsnummer', pattern: number(String.raw`[1-9]\d{3} ?\d{6}`), valid: austrianIdValid, weak: true, words: /versicherungs-?(?:nummer|nr)|\bsv-?(?:nummer|nr)/i },
  { country: 'CH', name: 'AHV number', pattern: number(String.raw`756\.?\d{4}\.?\d{4}\.?\d{2}`), valid: swissIdValid, words: /\bahv\b|\bavs\b/i },
  { country: 'PL', name: 'PESEL', pattern: number(String.raw`\d{11}`), valid: polishIdValid, weak: true, words: /\bpesel\b/i },
  { country: 'SE', name: 'Personnummer', pattern: number(String.raw`(?:19|20)?\d{6}[-+]?\d{4}`), valid: id => swedishIdValid(id.slice(-10)), weak: true, words: /personnummer|personal\s?(?:identity\s?)?number/i },
  { country: 'IN', name: 'Aadhaar', pattern: number(String.raw`[2-9]\d{3} ?\d{4} ?\d{4}`), valid: indianAadhaarValid, weak: true, words: /aa?dhaa?r|\buidai\b/i },
  { country: 'CN', name: 'Resident identity number', pattern: number(String.raw`[1-8]\d{5}(?:19|20)\d{9}[\dXx]`), valid: chineseIdValid, words: /身份/ },
  { country: 'BR', name: 'CPF', pattern: number(String.raw`\d{3}\.\d{3}\.\d{3}-\d{2}`), valid: brazilianCpfValid, words: /\bcpf\b/i },
];

function findNationalNumbers(text: string, out: TextHit[]): void {
  for (const n of NATIONAL_NUMBERS) {
    // a weak shape is looked at only when its word stands in the text at all
    if (n.weak && !n.words.test(text)) continue;
    for (const m of text.matchAll(n.pattern)) {
      if (!n.valid(m[0].replace(/[ .+-]/g, '').toUpperCase()) || isDecimal(text, m.index, m.index + m[0].length)) continue;
      if (n.weak && !n.words.test(before(text, m.index))) continue;
      out.push({ kind: 'national_id', start: m.index, end: m.index + m[0].length });
    }
  }
}

/** Whether the whole of `value` is a national number; `strong` leaves the weak shapes out. */
export function isNationalNumber(value: string, strong = false): boolean {
  if (value.length > 30) return false;
  const id = value.replace(/[ .+/-]/g, '').toUpperCase();
  return NATIONAL_NUMBERS.some(n => {
    if (strong && n.weak) return false;
    n.pattern.lastIndex = 0;
    const m = n.pattern.exec(value.toUpperCase());
    n.pattern.lastIndex = 0;
    return m !== null && m[0].length === value.length && n.valid(id);
  });
}

// ── telephone numbers ───────────────────────────────────────────────────────

/** Behind a comma one or two digits alone are the end of an amount (`+1234567,50`); other numbers are the next cell of a row. */
const PHONE_WITH_COUNTRY = /(?<![\p{LC}\p{N}_+./=-])(?:\+ ?|00 ?)[1-9]\d{0,2}(?:[ ().\/–-]{0,3}\d){6,13}(?![\p{LC}\p{N}_]|[.-]\p{N}|,\p{N}{1,2}(?!\p{N}|[.,]\S))/gu;
const PHONE_AMERICAN = /(?<![\p{LC}\p{N}_+./=-])(?:\([2-9]\d{2}\) ?|[2-9]\d{2}[-. ])[2-9]\d{2}[-.]\d{4}(?![\p{LC}\p{N}_]|[.-]\p{N})/gu;
const PHONE_NATIONAL = /(?<![\p{LC}\p{N}_+./=-]|\p{N},)\(?0\d{1,5}\)?(?:[ \/.–-]{0,3}\d){4,11}(?![\p{LC}\p{N}_]|[.,-]\p{N})/gu;
const PHONE_WORDS = /(?<!\p{L})(?:tel|telefon|telefonnummer|telephone|phone|phone number|mobile?|mobilnummer|handy|handynummer|fax|cell|call|rufnummer|durchwahl|t[ée]l[ée]phone|portable)(?!\p{L})[^\p{N}\n]{0,30}$/iu;

/** A mobile number of China, written without a country and without a zero: eleven digits that a serial number can have too. */
const PHONE_CHINESE = /(?<![\p{LC}\p{N}_+./=-]|\p{N},)1[3-9]\d(?:[ -]?\d{4}){2}(?![\p{LC}\p{N}_]|[.,-]\p{N})/gu;
/** The words in Chinese: no space ends them, and a short way behind them another sentence may have begun. */
const PHONE_WORDS_CHINESE = /(?:手机|手機|电话|電話|座机|座機|传真|傳真|联系方式|聯絡方式|聯繫方式|致电|致電|拨打|撥打)[^\p{N}\n]{0,12}$/u;
const phoneWordBefore = (text: string, start: number) => {
  const line = before(text, start);
  return PHONE_WORDS.test(line) || PHONE_WORDS_CHINESE.test(line);
};

const digitsOf = (value: string) => value.replace(/\D/g, '');
/** `+12 000 000`: an amount, not a number to call. */
const AMOUNT = /^\+ ?\d{1,3}(?:[ .,]\d{3})+$/;

function findPhones(text: string, out: TextHit[]): void {
  for (const m of text.matchAll(PHONE_WITH_COUNTRY)) {
    const digits = digitsOf(m[0]);
    // `+2026-11-01` is a date, `+132/-16760` a change
    if (isDate(m[0].slice(1)) || m[0].includes('/-')) continue;
    // `00 63 72 65 61` is a list of bytes
    if (m[0].startsWith('00') && (/^00(?: \d{2})+$/.test(m[0]) || /(?:^|\s)[0-9a-f]{2} $/i.test(before(text, m.index, 5))) && !phoneWordBefore(text, m.index)) continue;
    if (digits.length < 8 || digits.length > 17 || (AMOUNT.test(m[0]) && digits.endsWith('000'))) continue;
    // `0049 30 …` is a number with its country, `0012345678` a serial number
    if (!m[0].startsWith('+') && !/^00 ?[1-9]\d{0,2}[ ().\/-]/.test(m[0]) && !phoneWordBefore(text, m.index)) continue;
    out.push({ kind: 'phone', start: m.index, end: m.index + m[0].length });
  }
  for (const m of text.matchAll(PHONE_AMERICAN)) out.push({ kind: 'phone', start: m.index, end: m.index + m[0].length });
  for (const m of text.matchAll(PHONE_CHINESE)) {
    if (phoneWordBefore(text, m.index)) out.push({ kind: 'phone', start: m.index, end: m.index + m[0].length });
  }
  for (const m of text.matchAll(PHONE_NATIONAL)) {
    if (phoneWordBefore(text, m.index)) out.push({ kind: 'phone', start: m.index, end: m.index + m[0].length });
  }
}

/** Whether the whole of `value` can be a telephone number of any country (a cell under the heading "Phone"). */
export function isPhoneNumber(value: string): boolean {
  if (value.length > 30 || !/^[+(]?\d[\d ()./-]*\d$/.test(value)) return false;
  const digits = digitsOf(value);
  return digits.length >= 6 && digits.length <= 17 && !isDate(value);
}

/** Whether the whole of `value` is a telephone number written with its country (a cell under any heading). */
export function isPhoneWithCountry(value: string): boolean {
  return /^\+ ?[1-9]/.test(value) && isPhoneNumber(value) && digitsOf(value).length >= 8;
}

// ── dates of birth ──────────────────────────────────────────────────────────

const MONTH = String.raw`(?:jan(?:uary|uar|vier)?|feb(?:ruary|ruar)?|f[ée]vrier|mar(?:ch|s)?|m[äa]rz|apr(?:il)?|avril|may|mai|june?|juni|juin|july?|juli|juillet|aug(?:ust)?|ao[ûu]t|sep(?:t(?:ember|embre)?)?|o[ck]t(?:ober|obre)?|nov(?:ember|embre)?|de[cz](?:ember|embre)?|d[ée]cembre)\.?`;
const DATE = String.raw`(?:(?:19|20)\d{2}(?:-\d{1,2}-|\/\d{1,2}\/|\.\d{1,2}\.)\d{1,2}|(?:19|20)\d{2} ?年 ?\d{1,2} ?月 ?\d{1,2} ?[日号號]|\d{1,2}[./-]\d{1,2}[./-](?:(?:19|20)\d{2}|\d{2})|\d{1,2}(?:\.|st|nd|rd|th|er)? (?:of )?${MONTH},? (?:19|20)\d{2}|${MONTH} \d{1,2}(?:st|nd|rd|th)?,? (?:19|20)\d{2})`;
const WHOLE_DATE = new RegExp(`^${DATE}$`, 'iu');
const BIRTH_DATE = new RegExp(
  String.raw`(?<!\p{L})(?:date[ _-]?of[ _-]?birth|birth[ _-]?da(?:te|y)|d\.?o\.?b\.?|born(?: on)?|geboren(?: am)?|geb\.(?: am)?|geburtsdatum|geburtstag|date de naissance|n[ée]e? le)[^\p{L}\p{N}\n]{0,6}(${DATE})(?![\p{LC}\p{N}])`,
  'giu',
);
/** The same in Chinese, where the word may stand behind the date too: `1990年5月1日出生`. */
const BIRTH_DATE_CHINESE = new RegExp(String.raw`(?:(?:出生(?:日期|年月日?|于|於)?|生日|生[于於])[^\p{L}\p{N}\n]{0,6}(${DATE})(?![\p{LC}\p{N}])|(?<![\p{LC}\p{N}])(${DATE}) ?出生)`, 'giu');

/** Whether the whole of `value` is a date with a day, a month and a year of this century or the last. */
export function isDate(value: string): boolean {
  if (value.length > 40 || !WHOLE_DATE.test(value)) return false;
  const iso = /^(\d{4})\D+(\d{1,2})\D+(\d{1,2})\D?$/.exec(value.replaceAll(' ', ''));
  if (iso) return dayExists(Number(iso[3]), Number(iso[2])) && Number(iso[1]) <= new Date().getFullYear();
  const parts = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/.exec(value);
  // day first or month first
  if (parts) return dayExists(Number(parts[1]), Number(parts[2])) || dayExists(Number(parts[2]), Number(parts[1]));
  return true;
}

function findBirthDates(text: string, out: TextHit[]): void {
  for (const m of text.matchAll(BIRTH_DATE)) {
    if (!isDate(m[1]!)) continue;
    const end = m.index + m[0].length;
    out.push({ kind: 'birth_date', start: end - m[1]!.length, end });
  }
  for (const m of text.matchAll(BIRTH_DATE_CHINESE)) {
    const date = m[1] ?? m[2]!;
    const start = m.index + (m[1] ? m[0].length - date.length : 0);
    if (isDate(date)) out.push({ kind: 'birth_date', start, end: start + date.length });
  }
}

// ── IP addresses ────────────────────────────────────────────────────────────

const IPV4 = /(?<![\p{LC}\p{N}_.-])(?:\d{1,3}\.){3}\d{1,3}(?![\p{LC}\p{N}_]|[.-]\p{N}|\/\d)/gu;
const IPV6 = /(?<![\p{LC}\p{N}_:.])[0-9a-f]{1,4}(?::[0-9a-f]{0,4}){3,7}(?![\p{LC}\p{N}_:]|\/\d)/giu;
const VERSION_WORD = /(?:\bv|versions?|\bver\.?|releases?|build|assembly|section|chapter|kapitel|abschnitt|§|版本号?|版號|章|节|節)[\s=:"'`(：（]*$/i;

function findIpAddresses(text: string, out: TextHit[]): void {
  for (const m of text.matchAll(IPV4)) {
    const parts = ipv4Parts(m[0]);
    if (!parts || !publicIpv4(parts)) continue;
    // `4.2.1.3` is a section, `6.0.36.2` a version: an address has nearly always one part of 64 or more
    if (Math.max(...parts) < 64 || VERSION_WORD.test(before(text, m.index, 20))) continue;
    out.push({ kind: 'ip_address', start: m.index, end: m.index + m[0].length });
  }
  for (const m of text.matchAll(IPV6)) if (publicIpv6(m[0])) out.push({ kind: 'ip_address', start: m.index, end: m.index + m[0].length });
}

/** Whether the whole of `value` is a public IP address (a cell under the heading "IP"). */
export function isPublicIp(value: string): boolean {
  const parts = value.length <= 45 ? ipv4Parts(value) : null;
  return parts ? publicIpv4(parts) : value.length <= 45 && value.includes(':') && publicIpv6(value);
}

// ── all kinds ───────────────────────────────────────────────────────────────

/** The surer kind wins where two overlap (a tax number that also looks like a telephone number). */
const RANK: Readonly<Record<PersonalDataKind, number>> = {
  email: 0, iban: 1, national_id: 2, card: 3, birth_date: 4, phone: 5, ip_address: 6, person_name: 7, address: 8,
};

/**
 * Every finding in `text`, in its order, without overlaps, at its place in the text as it is written. Markdown's backslashes before signs are
 * read over (`anna\\_lee@…` is one address), and so are spaces, hyphens and unseen characters that a pattern does not know (signs.ts).
 * `wrapped`: running text whose lines may end in the middle of a value, which is then found as well.
 */
export function findInText(text: string, { wrapped = false }: { wrapped?: boolean } = {}): TextHit[] {
  const seen = readWithoutUnseen(withUsualSigns(text));
  const plain = readWithoutEscapes(seen.read);
  const placed = (hit: TextHit, { placeOf }: ReadText): TextHit => ({ ...hit, ...placeOf(hit.start, hit.end) });
  return (wrapped ? hitsOverLines : hitsIn)(plain.read).map(hit => placed(placed(hit, plain), seen));
}

/** The findings of `text`, and those that show only where a line end is read over. */
function hitsOverLines(text: string): TextHit[] {
  const hits = hitsIn(text);
  if (!text.includes('\n') || !/[\d@]/.test(text)) return hits;
  const more = [false, true].flatMap(odd => {
    const lines = readOverLines(text, odd);
    return lines ? hitsIn(lines.read).flatMap(hit => (isOneValue(lines, hit) ? [{ ...hit, ...lines.placeOf(hit.start, hit.end) }] : [])) : [];
  });
  return more.length === 0 ? hits : withoutOverlaps([...hits, ...more]);
}

/** The numbers of a card in its groups, as they are printed on it. */
const CARD_GROUPS = /^(?:\d{4}(?:[ -]\d{4}){3}|\d{4}[ -]\d{6}[ -]\d{5})$/;
/** `+1` at the end of a line and a date at the start of the next one. */
const BEGINS_WITH_DATE = /^(?:\d{4}[./-]\d{1,2}[./-]\d{1,2}|\d{1,2}[./-]\d{1,2}[./-]\d{2,4})(?![./-]?\d)/;

/**
 * Whether `hit` is a value too when a line end stands in it, or between it and the word that says what it is. Two lines of
 * numbers make many by chance, so there must be words before it on its line; check digits that hardly any other number has do without.
 */
function isOneValue({ read, joinIn }: ReadLines, hit: TextHit): boolean {
  if (hit.kind === 'email' || hit.kind === 'iban') return true;
  const join = joinIn(hit.start, hit.end);
  if (join === -1) {
    // `Steuer-ID` alone on a line is a heading and says nothing of the next line; `Steuer-ID:` does
    return hit.kind !== 'national_id' || read[joinIn(Math.max(0, hit.start - CONTEXT_CHARS), hit.start + 1) - 2] === ':';
  }
  if (!/\p{L}/u.test(before(read, hit.start))) return false;
  const value = read.slice(hit.start, hit.end);
  if (hit.kind === 'card') return CARD_GROUPS.test(value) && !/\d[ -]?$/.test(before(read, hit.start, 3)) && !/^[ -]?\d/.test(read.slice(hit.end, hit.end + 2));
  if (hit.kind !== 'phone') return true;
  // `x + 1` and a number on the next line
  if (BEGINS_WITH_DATE.test(read.slice(join, join + 12)) || value.startsWith('+ ')) return false;
  // `room 212` and `555-1234` on the next line
  return /^[+(0]/.test(value) || !/^\d{3} /.test(value) || phoneWordBefore(read, hit.start);
}

function hitsIn(text: string): TextHit[] {
  const found: TextHit[] = [];
  findEmails(text, found);
  if (/\d/.test(text)) {
    findIbans(text, found);
    findNationalNumbers(text, found);
    findCards(text, found);
    findBirthDates(text, found);
    findPhones(text, found);
    findIpAddresses(text, found);
  }
  return withoutOverlaps(found);
}

/** `found` in the order of the text; of two that overlap the surer kind stays, of one kind the one that begins first. */
function withoutOverlaps(found: TextHit[]): TextHit[] {
  found.sort((a, b) => a.start - b.start || RANK[a.kind] - RANK[b.kind]);
  const out: TextHit[] = [];
  for (const hit of found) {
    const last = out[out.length - 1];
    if (!last || hit.start >= last.end) out.push(hit);
    else if (RANK[hit.kind] < RANK[last.kind]) out[out.length - 1] = hit;
  }
  return out;
}
