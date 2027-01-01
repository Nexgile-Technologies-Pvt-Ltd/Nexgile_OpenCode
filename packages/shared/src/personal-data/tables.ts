/**
 * Personal data in tables (DSI-6): a column is judged by its heading and by a sample of its values, so that "Column C:
 * 2,998 of 3,000 look like email addresses" is one finding and not 2,998, and a column of names is found although no
 * pattern finds a name in running text.
 *
 * - A heading the finder knows (`E-Mail`, `Geburtsdatum`, `first_name`) counts together with at least half of the
 *   sampled values of that shape. Without one, a column needs three values and 60 % of them with a shape of its own
 *   (email, IBAN, card, a telephone number with its country, a national number with check digits).
 * - `Name`, `Customer`, `Owner` head many tables that hold no people, so such a column counts only when its values look
 *   like a first name and a surname and the table has another personal column.
 * - A column of long numbers of which one in ten passes a card's check digit is a column of order numbers.
 * - The heading row is the first row with two filled cells, or a later one that holds two known headings; what stands
 *   above it is running text.
 *
 * The same rules serve a CSV file and the tables of Markdown (`csvTable`, `markdownTables`: cells by their characters
 * in the text) and the sheets of a workbook (platform-api's knowledge/mask-office.ts).
 */

import type { PersonalDataKind } from './kinds.ts';
import { readValue } from './signs.ts';
import { isCardNumber, isDate, isEmailAddress, isIban, isNationalNumber, isPhoneNumber, isPhoneWithCountry, isPublicIp } from './text.ts';

/** A table as the judge reads it; a cell that is not there is ''. */
export interface CellTable {
  sheet: string | null;
  rows: number;
  columns: number;
  cell(row: number, column: number): string;
}

export interface JudgedColumn {
  column: number;
  kind: PersonalDataKind;
  heading: string | null;
  matching: number;
  filled: number;
}

export interface JudgedTable {
  /** The first row of data: rows before it are the heading and what stands above it. */
  firstRow: number;
  columns: JudgedColumn[];
  /** Columns of long numbers and codes in which few pass a card's check digit: one in ten does by chance. */
  codes: number[];
}

/** Values read of a column to judge it; a column that counts is then counted in full. */
export const SAMPLE_VALUES = 500;
/** Rows in which the heading is looked for. */
const HEADING_ROWS = 10;
/** Columns judged of one table. */
export const MAX_COLUMNS = 1000;

// ── headings ────────────────────────────────────────────────────────────────

/** `customerEmail`, `customer_email` and `Customer E-Mail:` as the same words. */
function headingWords(heading: string): string {
  return heading
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const words = (list: string) => new RegExp(`(?:^| )(?:${list})(?: |$)`, 'u');

/** In the order they are tried: "email address" is an email column, "date of birth" none of numbers. */
const HEADINGS: ReadonlyArray<{ kind: PersonalDataKind; words: RegExp }> = [
  { kind: 'email', words: words(String.raw`(?:\p{L}+ )?e ?mails?(?: \p{L}+)?|mail(?: address)?|mailadresse|emailadresse|courriel|adresse mail`) },
  { kind: 'birth_date', words: words(String.raw`date of birth|birth ?date|birth ?day|dob|geburtsdatum|geburtstag|geb(?: datum)?|geboren(?: am)?|date de naissance|naissance|n[ée]e? le`) },
  { kind: 'iban', words: words(String.raw`iban|bank ?account(?: (?:no|number))?|account (?:no|number)|bankverbindung|konto(?:nummer|nr)?|compte(?: bancaire)?`) },
  { kind: 'card', words: words(String.raw`(?:credit |debit |payment )?card(?: (?:no|number|num))?|kreditkarte(?:nnummer)?|kartennummer|num[ée]ro de carte|carte(?: bancaire)?|pan`) },
  {
    kind: 'national_id',
    words: words(
      String.raw`ssn|social security(?: (?:no|number))?|nino?|national insurance(?: (?:no|number))?|national id|national number|tax ?id|tin|steuer ?id|steueridentifikationsnummer|idnr|sv ?(?:nr|nummer)|(?:renten|sozial)?versicherungs(?:nummer|nr)|nir|num[ée]ro de s[ée]curit[ée] sociale|dni|nie|nif|codice fiscale|bsn|burgerservicenummer|rijksregisternummer|ahv(?: ?(?:nr|nummer))?|pesel|personnummer|aadhaa?r|cpf`,
    ),
  },
  { kind: 'phone', words: words(String.raw`(?:\p{L}+ )?(?:tele)?phone(?: (?:no|number))?|tel|telefon(?:nummer|nr)?|mobile?(?: (?:no|number|phone))?|mobil(?:nummer|telefon)?|handy(?:nummer)?|cell(?: ?phone)?|fax(?:nummer)?|rufnummer|t[ée]l[ée]phone|portable`) },
  { kind: 'ip_address', words: words(String.raw`(?:\p{L}+ )?ip(?: (?:address|adresse))?|remote addr(?:ess)?`) },
  { kind: 'address', words: words(String.raw`(?:\p{L}+ )?address(?: (?:line )?\d)?|street(?: address)?|(?:post|wohn|liefer|rechnungs|privat)?(?:anschrift|adresse)|stra(?:ss|ß)e|rue|domicile`) },
];
/** Whose name it is: `Child's name`, `Name of the mother`. A parent is left out, since a tree of categories has parents too. */
const RELATIVES = 'child|baby|newborn|daughter|mother|father|spouse|husband|wife|guardian|informant|deceased|bride|groom|witness';
const PERSON_HEADING = words(
  String.raw`(?:${RELATIVES})(?:s| s)? ?(?:full )?names?|names? of (?:the |a )?(?:${RELATIVES}|customer|client|patient|employee|applicant|passenger|student|tenant)|name (?:des|der|eines|einer) (?:kindes|neugeborenen|mutter|vaters|ehe\p{L}+|vormunds?|verstorbenen|braut|zeugen|kunden|patienten|antragstellers)|(?:kindes|mutter|vater|ehegatten)name|(?:first|last|given|family|middle|full|sur|maiden|customer|client|contact|patient|employee|applicant|member|holder|cardholder|guest|passenger|student|tenant|policyholder) ?names?|surname|(?:contact|responsible) person|patient|employee|applicant|cardholder|passenger|(?:vor|nach|familien|kunden|ruf|geburts)name|vor und nachname|ansprechpartner(?:in)?|kontoinhaber(?:in)?|mitarbeiter(?:in)?|versicherungsnehmer(?:in)?|pr[ée]noms?|nom(?: de famille| du client| complet)?|titulaire`,
);
const MAYBE_PERSON_HEADING = words(String.raw`names?|customers?|clients?|owners?|users?|persons?|contacts?|kunden?|kundin|inhaber|clients?`);

/**
 * The same in Chinese, in simplified and traditional letters. A Chinese heading is one word without spaces that says at
 * its end what it is (`收货人手机号`, a number; `手机品牌`, a brand), so only the end counts.
 */
const atEnd = (list: string) => new RegExp(`(?:${list})(?: |$)`, 'u');
const CHINESE_HEADINGS: ReadonlyArray<{ kind: PersonalDataKind; words: RegExp }> = [
  { kind: 'email', words: atEnd('(?:邮箱|郵箱|邮件|郵件|电邮|電郵)(?:地址|账号|帐号|帳號)?|e ?mail ?地址') },
  { kind: 'birth_date', words: atEnd('出生日期|出生年月日?|生日') },
  { kind: 'national_id', words: atEnd('(?:身份[证證]件?|证件|證件|身份)(?:号码?|號碼?)|身份[证證]') },
  { kind: 'card', words: atEnd('(?:卡|账|帐|帳)(?:号码?|號碼?|户|戶)|(?:银行|銀行|信用)卡') },
  { kind: 'phone', words: atEnd('(?:手机|手機|电话|電話|座机|座機|传真|傳真)(?:号码?|號碼?)?|联系方式|聯絡方式|聯繫方式') },
  { kind: 'ip_address', words: atEnd('ip ?地址') },
  { kind: 'address', words: atEnd('地址|住址|住所') },
];
const CHINESE_PERSON_HEADING = atEnd(
  '姓名|名字|[户戶]名|(?:联系|聯絡|聯繫|收货|收貨|收件|寄件|发件|發件|负责|負責|经办|經辦|申请|申請|审批|審批|审核|審核|持卡|开户|開戶|投保|被保险|被保險|受益|代理|代表|操作)人|(?:客户|客戶|用户|用戶|会员|會員|顾客|顧客|员工|員工)(?:名称?|名稱)|患者|乘客',
);
const MAYBE_CHINESE_PERSON_HEADING = atEnd('客户|客戶|用户|用戶|会员|會員|顾客|顧客|买家|買家|员工|員工|店长|店長');

interface Heading {
  kind: PersonalDataKind | null;
  /** `Name`: a person only with more reasons. */
  maybePerson: boolean;
}

/** A longer first cell is a sentence, not a heading. */
const HEADING_MAX_CHARS = 60;

/** What a heading announces, or null for one the finder does not know. */
export function headingKind(heading: string): Heading | null {
  const text = heading.length > HEADING_MAX_CHARS ? '' : headingWords(heading);
  if (text === '') return null;
  const known = HEADINGS.find(h => h.words.test(text)) ?? CHINESE_HEADINGS.find(h => h.words.test(text));
  if (known) return { kind: known.kind, maybePerson: false };
  if (PERSON_HEADING.test(text) || CHINESE_PERSON_HEADING.test(text)) return { kind: 'person_name', maybePerson: false };
  return MAYBE_PERSON_HEADING.test(text) || MAYBE_CHINESE_PERSON_HEADING.test(text) ? { kind: null, maybePerson: true } : null;
}

// ── values ──────────────────────────────────────────────────────────────────

/** One to five words of letters, the first with a capital (or of a script without capitals): `Anna-Lena de Vries`. */
const NAME = /^[\p{Lu}\p{Lt}\p{Lo}][\p{L}\p{M}'’.-]*(?:,? [\p{L}][\p{L}\p{M}'’.-]*){0,4}$/u;
const FULL_NAME = /^[\p{Lu}\p{Lt}\p{Lo}][\p{L}\p{M}'’.-]*(?:,? (?:[a-z]{1,3} ){0,2}[\p{Lu}\p{Lt}\p{Lo}][\p{L}\p{M}'’.-]*){1,3}$/u;
/** A name in Chinese letters: two to four, or one with a dot between its parts (`阿依古丽·买买提`). More are a department or a sentence. */
const CHINESE_ONLY = /^\p{Script=Han}+$/u;
const CHINESE_NAME = /^(?:\p{Script=Han}{2,4}|\p{Script=Han}{1,10}(?:[·•・]\p{Script=Han}{1,10}){1,3})$/u;
/** The surnames nine in ten people of China have; a word of two or three letters behind one is a name more often than not. */
const CHINESE_SURNAMES = new Set(
  '王李张張刘劉陈陳杨楊黄黃赵趙吴吳周徐孙孫马馬朱胡郭何高林罗羅郑鄭梁谢謝宋唐许許韩韓冯馮邓鄧曹彭曾肖萧蕭田董袁潘于蒋蔣蔡余杜叶葉程苏蘇魏吕呂丁任沈姚卢盧姜崔钟鍾谭譚陆陸汪范金石廖贾賈夏韦韋付方白邹鄒孟熊秦邱江尹薛闫阎閻段雷侯龙龍史陶黎贺賀顾顧毛郝龚龔邵万萬钱錢严嚴覃武戴莫孔向汤湯',
);
const isChineseFullName = (value: string) =>
  /^\p{Script=Han}{2,3}$/u.test(value) ? CHINESE_SURNAMES.has(value[0]!) : /^(?:欧阳|歐陽|上官|司马|司馬|诸葛|諸葛|皇甫|夏侯|尉迟|东方|東方|公孙|公孫|司徒|慕容|令狐)\p{Script=Han}{1,2}$/u.test(value);
/** A street and a house number, in either order. */
const STREET = /\p{L}{2,}\.? \d+ ?\p{L}?(?!\p{L}|\p{N})|(?<!\p{N})\d+ ?\p{L}?,? \p{L}{2,}/u;
/** `文三路100号`, `5栋2单元301室`: a number with the word for a house, a building, a floor or a room. */
const CHINESE_STREET = /\p{Script=Han}[^\n]*[\d一二三四五六七八九十百] ?(?:号|號|弄|栋|棟|幢|座|楼|樓|层|層|室|单元|單元)/u;

const isStreet = (value: string) => value.length <= 120 && !/:\/\/|[`;=(){}<>_]/.test(value) && (STREET.test(value) || CHINESE_STREET.test(value));
const isName = (value: string) => value.length <= 80 && (CHINESE_NAME.test(value) || (NAME.test(value) && !CHINESE_ONLY.test(value)));
const isFullName = (value: string) => value.length <= 80 && (FULL_NAME.test(value) || isChineseFullName(value));

/** Whether a value under a heading of `kind` has its shape. */
const UNDER_HEADING: Readonly<Record<PersonalDataKind, (value: string) => boolean>> = {
  email: isEmailAddress,
  iban: isIban,
  card: isCardNumber,
  national_id: value => isNationalNumber(value),
  // a workbook may give a date as its serial number
  birth_date: value => isDate(value) || /^[1-5]?\d{4}$/.test(value),
  phone: isPhoneNumber,
  ip_address: isPublicIp,
  person_name: isName,
  address: isStreet,
};

/** Kinds a column may have under a heading the finder does not know, or under none. */
const BY_VALUES: ReadonlyArray<{ kind: PersonalDataKind; test: (value: string) => boolean }> = [
  { kind: 'email', test: isEmailAddress },
  { kind: 'iban', test: isIban },
  { kind: 'card', test: isCardNumber },
  { kind: 'national_id', test: value => isNationalNumber(value, true) },
  { kind: 'phone', test: isPhoneWithCountry },
];

/** An order number, a token: one long word with digits. */
const LONG_CODE = /^(?=[\w-]*\d)[\w-]{13,40}$/;

// ── the judge ───────────────────────────────────────────────────────────────

function sampleOf(table: CellTable, column: number, firstRow: number): string[] {
  const rows = table.rows - firstRow;
  const step = Math.max(1, Math.floor(rows / (SAMPLE_VALUES * 2)));
  const out: string[] = [];
  for (let row = firstRow; row < table.rows && out.length < SAMPLE_VALUES; row += step) {
    const value = readValue(table.cell(row, column));
    if (value !== '') out.push(value);
  }
  return out;
}

const share = (values: readonly string[], test: (value: string) => boolean) => {
  let n = 0;
  for (const v of values) if (test(v)) n++;
  return { matching: n, ratio: values.length === 0 ? 0 : n / values.length };
};

/**
 * The row of the headings, or -1. The first of the first ten rows with two filled cells (a title above the table has
 * one), or a later one of them with two headings the finder knows when that first row has none (a title of two cells);
 * no row from the first value of a personal kind on.
 */
function headingRow(table: CellTable): number {
  const columns = Math.min(table.columns, MAX_COLUMNS);
  let first = -1;
  for (let row = 0; row < Math.min(table.rows, HEADING_ROWS); row++) {
    let filled = 0;
    let known = 0;
    for (let column = 0; column < columns; column++) {
      const value = readValue(table.cell(row, column));
      if (value === '') continue;
      if (BY_VALUES.some(k => k.test(value))) return first;
      filled++;
      if (headingKind(value)) known++;
    }
    if (known >= 2 || (known > 0 && first < 0 && filled >= Math.min(2, columns))) return row;
    if (first < 0 && filled >= Math.min(2, columns)) first = row;
  }
  return first;
}

/** The columns of `table` that hold personal data. */
export function judgeTable(table: CellTable): JudgedTable {
  const heading = headingRow(table);
  const firstRow = heading + 1;
  const columns: JudgedColumn[] = [];
  const maybe: Array<{ column: number; heading: string }> = [];
  const codes: number[] = [];
  for (let column = 0; column < Math.min(table.columns, MAX_COLUMNS); column++) {
    const title = heading < 0 ? '' : readValue(table.cell(heading, column));
    const known = title === '' ? null : headingKind(title);
    const sample = sampleOf(table, column, firstRow);
    if (sample.length === 0) continue;
    if (sample.length >= 10 && share(sample, v => LONG_CODE.test(v)).ratio >= 0.6 && share(sample, isCardNumber).ratio <= 0.25) codes.push(column);
    if (known?.maybePerson) {
      if (share(sample, isFullName).ratio >= 0.6) maybe.push({ column, heading: title });
      else byValues(sample, column, title);
      continue;
    }
    if (known?.kind) {
      const { matching, ratio } = share(sample, UNDER_HEADING[known.kind]);
      if (matching > 0 && ratio >= 0.5) {
        columns.push({ column, kind: known.kind, heading: title, matching: 0, filled: 0 });
        continue;
      }
    }
    byValues(sample, column, known ? title : null);
  }
  if (columns.length > 0) for (const m of maybe) columns.push({ column: m.column, kind: 'person_name', heading: m.heading, matching: 0, filled: 0 });
  columns.sort((a, b) => a.column - b.column);
  for (const c of columns) {
    const test = c.heading !== null ? UNDER_HEADING[c.kind] : BY_VALUES.find(k => k.kind === c.kind)!.test;
    for (let row = firstRow; row < table.rows; row++) {
      const value = readValue(table.cell(row, c.column));
      if (value === '') continue;
      c.filled++;
      if (test(value)) c.matching++;
    }
  }
  return { firstRow, columns, codes };

  function byValues(sample: readonly string[], column: number, title: string | null): void {
    if (sample.length < 3) return;
    const kind = BY_VALUES.find(k => share(sample, k.test).ratio >= 0.6)?.kind;
    if (!kind) return;
    // a heading of another kind ("Contact" over email addresses) is still a heading, not data
    columns.push({ column, kind, heading: title && headingKind(title)?.kind === kind ? title : null, matching: 0, filled: 0 });
  }
}

/** Different values, all like a first name and a surname, that make a column of people although nothing says so. */
const PEOPLE = { distinct: 20, share: 0.8 } as const;
const SHORT_NAME = /^\S+(?: \S+){1,2}$/;

/**
 * Whether one column holds personal data, for a file that may have none at all (RPL-6): stricter than `judgeTable`,
 * which only shows what it found. `Name` over first names and surnames needs no other personal column here, and a column
 * without a known heading counts when at least twenty different values look like people. Product titles can look so too.
 */
export function personalColumn(heading: string, values: readonly string[]): PersonalDataKind | null {
  const table: CellTable = { sheet: null, rows: values.length, columns: 1, cell: row => values[row]! };
  const sample = sampleOf(table, 0, 0);
  if (sample.length === 0) return null;
  const known = headingKind(heading);
  if (known?.kind && share(sample, UNDER_HEADING[known.kind]).ratio >= 0.5) return known.kind;
  if (known?.maybePerson && share(sample, isFullName).ratio >= 0.6) return 'person_name';
  const kind = sample.length < 3 ? undefined : BY_VALUES.find(k => share(sample, k.test).ratio >= 0.6)?.kind;
  if (kind) return kind;
  const people = [...new Set(sample)];
  return people.length >= PEOPLE.distinct && share(people, v => SHORT_NAME.test(v) && isFullName(v)).ratio >= PEOPLE.share ? 'person_name' : null;
}

// ── tables in a text ────────────────────────────────────────────────────────

/** A table whose cells are places in a text. */
export class TextTable implements CellTable {
  readonly sheet: string | null;
  columns = 0;
  /** Start and end of every cell, one after another. */
  private readonly bounds: number[] = [];
  /** Where each row starts in `bounds`. */
  private readonly rowAt: number[] = [];

  constructor(
    private readonly text: string,
    sheet: string | null,
  ) {
    this.sheet = sheet;
  }

  get rows(): number {
    return this.rowAt.length;
  }

  startRow(): void {
    this.rowAt.push(this.bounds.length);
  }

  addCell(start: number, end: number): void {
    this.bounds.push(start, end);
    const count = (this.bounds.length - this.rowAt[this.rowAt.length - 1]!) / 2;
    if (count > this.columns) this.columns = count;
  }

  /** Where the cell stands in the text, without spaces around it, or null when the row is shorter. */
  place(row: number, column: number): [number, number] | null {
    const at = this.rowAt[row]! + column * 2;
    const rowEnd = row + 1 < this.rowAt.length ? this.rowAt[row + 1]! : this.bounds.length;
    return at < rowEnd ? [this.bounds[at]!, this.bounds[at + 1]!] : null;
  }

  cell(row: number, column: number): string {
    const place = this.place(row, column);
    return place ? this.text.slice(place[0], place[1]) : '';
  }
}

const DELIMITERS = [',', ';', '\t', '|'] as const;

/** The delimiter that stands equally often in the first lines, or ',' for a file of one column. */
export function csvDelimiter(text: string): string {
  const head = text.slice(0, 20_000).replace(/"(?:[^"]|"")*"/g, '');
  const lines = head.split(/\r\n|\r|\n/).filter(l => l.trim() !== '').slice(0, 20);
  let best = ',';
  let bestScore = 0;
  for (const d of DELIMITERS) {
    const counts = lines.map(l => l.split(d).length - 1);
    const most = Math.max(0, ...counts);
    if (most === 0) continue;
    const score = counts.filter(n => n === counts[0]).length * 1000 + Math.min(most, 999);
    if (score > bestScore) {
      best = d;
      bestScore = score;
    }
  }
  return best;
}

/** A CSV file as a table: quoted cells may hold the delimiter, line ends and doubled quotes. */
export function csvTable(text: string): TextTable {
  const table = new TextTable(text, null);
  const delimiter = csvDelimiter(text).charCodeAt(0);
  const length = text.length;
  let at = 0;
  while (at < length) {
    table.startRow();
    for (;;) {
      // a cell, from its first character that is no space
      while (at < length && text.charCodeAt(at) === 32) at++;
      let start = at;
      let end: number;
      if (text.charCodeAt(at) === 34) {
        start = ++at;
        for (;;) {
          const quote = text.indexOf('"', at);
          if (quote === -1) {
            at = length;
            break;
          }
          if (text.charCodeAt(quote + 1) === 34) at = quote + 2;
          else {
            at = quote;
            break;
          }
        }
        end = at;
        // what stands between the closing quote and the delimiter is no part of the cell
        while (at < length && text.charCodeAt(at) !== delimiter && text.charCodeAt(at) !== 10 && text.charCodeAt(at) !== 13) at++;
      } else {
        while (at < length && text.charCodeAt(at) !== delimiter && text.charCodeAt(at) !== 10 && text.charCodeAt(at) !== 13) at++;
        end = at;
        while (end > start && text.charCodeAt(end - 1) === 32) end--;
      }
      table.addCell(start, end);
      if (at < length && text.charCodeAt(at) === delimiter) {
        at++;
        continue;
      }
      break;
    }
    if (text.charCodeAt(at) === 13) at++;
    if (text.charCodeAt(at) === 10) at++;
  }
  return table;
}

/**
 * `text` of a CSV file, as long as before, with `;` in place of each comma between two cells. A comma directly before a
 * number is a decimal comma in a sentence (`0,4111…`), so a card or telephone number that fills a cell was not seen as one.
 */
export function cellsApart(text: string, table: TextTable): string {
  if (csvDelimiter(text) !== ',') return text;
  const parts: string[] = [];
  let from = 0;
  for (let row = 0; row < table.rows; row++) {
    for (let column = 0; column + 1 < table.columns && table.place(row, column + 1); column++) {
      const comma = text.indexOf(',', table.place(row, column)![1]);
      parts.push(text.slice(from, comma));
      from = comma + 1;
    }
  }
  parts.push(text.slice(from));
  return parts.join(';');
}

const TABLE_RULE = /^[ \t]*(?:\|[ \t]*)?:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*(?:\|[ \t]*)?$/;

/** The tables of a Markdown text (a heading row, a rule, rows), each under the heading above it. */
export function markdownTables(text: string): TextTable[] {
  const tables: TextTable[] = [];
  let sheet: string | null = null;
  let previous: [number, number] | null = null;
  let open: TextTable | null = null;
  for (let start = 0; start < text.length; ) {
    let end = text.indexOf('\n', start);
    if (end === -1) end = text.length;
    const first = text.charCodeAt(start);
    // only a line that starts with a pipe or holds one near a rule can be a row, so long lines cost nothing
    if (open) {
      const row = text.slice(start, Math.min(end, start + 200)).trimStart().startsWith('|');
      if (row) addRow(open, start, end);
      else open = null;
    } else if (previous && end - start < 20_000 && (first === 124 || first === 32) && TABLE_RULE.test(text.slice(start, end)) && text.slice(start, end).includes('|')) {
      open = new TextTable(text, sheet);
      tables.push(open);
      addRow(open, previous[0], previous[1]);
    } else if (first === 35) {
      const m = /^#{1,6}\s+(?!\s)(.+?)(?<!\s)\s*(?:(?<!#)#+)?$/.exec(text.slice(start, Math.min(end, start + 300)));
      if (m) sheet = m[1]!;
    }
    previous = !open && (first === 124 || first === 32) && text.slice(start, Math.min(end, start + 200)).trimStart().startsWith('|') ? [start, end] : null;
    start = end + 1;
  }
  return tables;

  function addRow(table: TextTable, start: number, end: number): void {
    table.startRow();
    let at = start;
    while (at < end && text.charCodeAt(at) !== 124) at++;
    at++;
    while (at < end) {
      let cellEnd = at;
      while (cellEnd < end && !(text.charCodeAt(cellEnd) === 124 && text.charCodeAt(cellEnd - 1) !== 92)) cellEnd++;
      let from = at;
      let to = cellEnd;
      while (from < to && text.charCodeAt(from) <= 32) from++;
      while (to > from && text.charCodeAt(to - 1) <= 32) to--;
      // nothing after the last pipe is no cell
      if (cellEnd < end || to > from) table.addCell(from, to);
      at = cellEnd + 1;
    }
  }
}
