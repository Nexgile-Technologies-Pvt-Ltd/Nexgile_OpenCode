/**
 * Specs that move data (RPL-2): what the documents of a spec made from the **Data migration** template say in tables,
 * and how a rehearsal is judged against them. Pure and browser-safe: the checks (`checks.ts`), platform-api's
 * rehearsals and the web app's form read the same text the same way.
 *
 * - **The mapping** (`design.md`): one row for each field, with the columns of {@link MAPPING_COLUMNS}. A document may
 *   hold several such tables (one for each old table, say); their rows are read together. {@link checkMapping} says
 *   what is wrong with it.
 * - **The checks that must hold** (`requirements.md`): the columns of {@link MIGRATION_CHECK_COLUMNS}, one row for
 *   each count or sum that must be the same in the old and in the new system, with the difference that is allowed.
 * - **A rehearsal** holds two values for each check. {@link judgeRehearsal} compares them with the checks as the
 *   document says them now. Numbers are decimals written out (`1234.50`) and are compared as whole numbers of their
 *   last digit, never as floating point.
 *
 * A table is found by its column names, in any order and any case. A cell that is empty, a dash or a `<…>` hint of the
 * template says nothing. Tables inside fenced code blocks are examples and are not read.
 */

/** The columns of the mapping table, as the template writes them. The first two make a table a mapping. */
export const MAPPING_COLUMNS = ['Old table and field', 'New table and field', 'Type', 'Rule', 'Example', 'Wrong values'] as const;

/** The columns of the table of checks, as the template writes them. The first and the fourth make a table one. */
export const MIGRATION_CHECK_COLUMNS = ['Check', 'Old count or sum', 'New count or sum', 'Allowed difference', 'Reason'] as const;

/** Most checks a rehearsal holds values for; a document with more is told so by a finding. */
export const MAX_MIGRATION_CHECKS = 500;
/** Most characters of a check's name; a longer one is cut there. */
export const MAX_MIGRATION_CHECK_NAME_CHARS = 200;

// ---- tables ----

interface TableRow {
  /** 1-based. */
  line: number;
  /** The cells by normalized column name, as text (escapes and code marks taken off). */
  cells: Record<string, string>;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const DELIMITER_CELL = /^\s*:?-+:?\s*$/;

/** A row's cells between the pipes no backslash escapes (GFM's rule), trimmed. */
function splitRow(line: string): string[] {
  let body = line.trim();
  if (body.startsWith('|')) body = body.slice(1);
  const cells: string[] = [];
  let cell = '';
  let ended = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!;
    ended = false;
    if (ch === '\\' && i + 1 < body.length) {
      cell += ch + body[++i];
    } else if (ch === '|') {
      cells.push(cell);
      cell = '';
      ended = true;
    } else cell += ch;
  }
  if (!ended || cells.length === 0) cells.push(cell);
  return cells.map((c) => c.trim());
}

/** A cell's words: bold and code marks and backslash escapes taken off, white space as single spaces. */
function cellText(raw: string): string {
  return raw
    .replace(/\*\*|`/g, '')
    .replace(/\\([!-/:-@[-`{-~])/g, '$1')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const HINT_CELL = /^<[^<>]*(?:<[^<>]*>[^<>]*)*>$/;

/** Whether a cell says nothing yet: empty, dashes only, or a `<…>` hint of the template. */
function saysNothing(text: string): boolean {
  return text === '' || /^[-–—]+$/.test(text) || HINT_CELL.test(text);
}

const columnKey = (name: string) => cellText(name).toLowerCase();

/** The rows of every table whose header holds all of `needed`, in the document's order. */
function rowsOfTables(markdown: string, needed: readonly string[]): TableRow[] | null {
  const wanted = needed.map((n) => n.toLowerCase());
  const lines = markdown.replace(/^\uFEFF/, '').split(/\r?\n/);
  const out: TableRow[] = [];
  let found = false;
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const mark = FENCE.exec(line)?.[1];
    if (fence !== null) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) fence = null;
      continue;
    }
    if (mark) {
      fence = mark;
      continue;
    }
    const rule = lines[i + 1];
    if (!line.includes('|') || rule === undefined || !rule.includes('-')) continue;
    const header = splitRow(line).map(columnKey);
    const delimiter = splitRow(rule);
    if (delimiter.length !== header.length || !delimiter.every((c) => DELIMITER_CELL.test(c))) continue;
    const ours = wanted.every((name) => header.includes(name));
    if (ours) found = true;
    let j = i + 2;
    for (; j < lines.length && lines[j]!.trim() !== '' && lines[j]!.includes('|'); j++) {
      if (!ours) continue;
      const cells = splitRow(lines[j]!);
      const row: TableRow = { line: j + 1, cells: {} };
      header.forEach((name, at) => {
        // a name written twice: the first column of it is the one that is read
        if (!(name in row.cells)) row.cells[name] = cellText(cells[at] ?? '');
      });
      out.push(row);
    }
    i = j - 1;
  }
  return found ? out : null;
}

// ---- decimals ----

/** A decimal number without rounding: `units` of the digit `scale` places after the point. */
interface Decimal {
  units: bigint;
  scale: number;
}

/** Digits a value may have, before and after the point. */
const DECIMAL = /^(-?)(\d{1,30})(?:\.(\d{1,12}))?$/;

/** What a value must look like: digits, with a point before the decimals and no thousands separators. */
export function isMigrationDecimal(text: string): boolean {
  return DECIMAL.test(text);
}

function decimalOf(text: string): Decimal | null {
  const m = DECIMAL.exec(text);
  if (!m) return null;
  const fraction = m[3] ?? '';
  const units = BigInt(m[2]! + fraction);
  return { units: m[1] ? -units : units, scale: fraction.length };
}

function atScale(d: Decimal, scale: number): bigint {
  return d.units * 10n ** BigInt(scale - d.scale);
}

function decimalText(units: bigint, scale: number): string {
  const negative = units < 0n;
  const digits = (negative ? -units : units).toString().padStart(scale + 1, '0');
  const whole = digits.slice(0, digits.length - scale);
  const fraction = scale > 0 ? digits.slice(-scale).replace(/(?<!0)0+$/, '') : '';
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

/** `after - before`, written out exactly (`0.01`, `-3`); null when either is not a decimal. */
export function decimalDifference(before: string, after: string): string | null {
  const a = decimalOf(before);
  const b = decimalOf(after);
  if (!a || !b) return null;
  const scale = Math.max(a.scale, b.scale);
  return decimalText(atScale(b, scale) - atScale(a, scale), scale);
}

/** Whether `before` and `after` are at most `allowed` apart (an `allowed` that is no number allows nothing). */
function within(before: string, after: string, allowed: string | null): boolean {
  const difference = decimalOf(decimalDifference(before, after) ?? '');
  if (!difference) return false;
  const most = (allowed === null ? null : decimalOf(allowed)) ?? { units: 0n, scale: 0 };
  const scale = Math.max(difference.scale, most.scale);
  const d = atScale(difference, scale);
  return (d < 0n ? -d : d) <= atScale(most, scale);
}

// ---- the checks that must hold ----

export interface MigrationCheck {
  /** What it is called: a rehearsal gives its values under this name. */
  name: string;
  /** What is counted or summed in the old and in the new system, in words. */
  old: string;
  new: string;
  /** The largest difference allowed, as a decimal; `0` when the cell says nothing or is not a number. */
  allowed: string;
  reason: string;
  /** 1-based line of its row in the document. */
  line: number;
}

/** How two names of a check are compared: without case and with white space as single spaces. */
export function migrationCheckKey(name: string): string {
  return name.replace(/\s+/g, ' ').trim().slice(0, MAX_MIGRATION_CHECK_NAME_CHARS).trim().toLowerCase();
}

function checkRows(markdown: string): TableRow[] | null {
  return rowsOfTables(markdown, [MIGRATION_CHECK_COLUMNS[0], MIGRATION_CHECK_COLUMNS[3]]);
}

/**
 * The checks that must hold, as the requirements document says them: every named row of its tables of checks, a name
 * written twice once. Null when the document has no such table, which is how a spec that moves no data is told apart.
 */
export function migrationChecks(markdown: string): MigrationCheck[] | null {
  const rows = checkRows(markdown);
  if (!rows) return null;
  const out: MigrationCheck[] = [];
  const seen = new Set<string>();
  const cell = (row: TableRow, at: number) => {
    const text = row.cells[MIGRATION_CHECK_COLUMNS[at]!.toLowerCase()] ?? '';
    return saysNothing(text) ? '' : text;
  };
  for (const row of rows) {
    const name = cell(row, 0).slice(0, MAX_MIGRATION_CHECK_NAME_CHARS).trim();
    const key = migrationCheckKey(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const allowed = cell(row, 3);
    out.push({ name, old: cell(row, 1), new: cell(row, 2), allowed: isAllowedDifference(allowed) ? allowed : '0', reason: cell(row, 4), line: row.line });
  }
  return out;
}

/** An allowed difference: a decimal that is not negative. */
function isAllowedDifference(text: string): boolean {
  return isMigrationDecimal(text) && !text.startsWith('-');
}

// ---- rehearsals ----

/** The two values a rehearsal found for a check. */
export interface RehearsalValue {
  name: string;
  old: string;
  new: string;
}

export interface RehearsalCheckResult {
  name: string;
  /** `missing`: the rehearsal has no values for it, which does not hold. */
  state: 'held' | 'failed' | 'missing';
  old: string | null;
  new: string | null;
  /** New less old, written out exactly; null without values. */
  difference: string | null;
  allowed: string;
}

export interface RehearsalJudgement {
  /** Every check held, and there is at least one. */
  held: boolean;
  /** One for each check, in the document's order. */
  results: RehearsalCheckResult[];
  /** Values of checks the document no longer has. */
  dropped: RehearsalValue[];
}

/** Judges a rehearsal's values against the checks as the document says them now. */
export function judgeRehearsal(checks: readonly MigrationCheck[], values: readonly RehearsalValue[]): RehearsalJudgement {
  const byKey = new Map(values.map((v) => [migrationCheckKey(v.name), v]));
  const results = checks.map((check): RehearsalCheckResult => {
    const value = byKey.get(migrationCheckKey(check.name));
    byKey.delete(migrationCheckKey(check.name));
    if (!value) return { name: check.name, state: 'missing', old: null, new: null, difference: null, allowed: check.allowed };
    const held = within(value.old, value.new, check.allowed);
    return { name: check.name, state: held ? 'held' : 'failed', old: value.old, new: value.new, difference: decimalDifference(value.old, value.new), allowed: check.allowed };
  });
  return { held: results.length > 0 && results.every((r) => r.state === 'held'), results, dropped: [...byKey.values()] };
}

// ---- a rehearsal's values as CSV ----

/** Records a cleaning rule rejected in a rehearsal: how many, never which. */
export interface RejectedCount {
  /** The acceptance criterion's id (`2.1`, `AC-MIG-002.1`). */
  rule: string;
  count: number;
}

/** Most characters of an imported file (500 checks with long names and long numbers fit). */
export const MAX_REHEARSAL_CSV_CHARS = 256 * 1024;
/** Most rejected records of one rule. */
export const MAX_REJECTED_COUNT = 1_000_000_000_000;

export type RehearsalCsvError =
  /** No header row this reader knows: `check,old,new` or `rule,rejected`. */
  | 'header'
  /** Another column than those: nothing but counts and sums is taken, so a file of records is refused whole. */
  | 'columns'
  | 'empty'
  | 'too_long'
  /** A name the spec's table of checks does not have, or a rule its requirements do not have. */
  | 'unknown_check'
  | 'unknown_rule'
  /** A value that is not a decimal, or a count that is not a whole number. */
  | 'number'
  | 'twice'
  | 'cells';

export type RehearsalCsv =
  | { ok: true; kind: 'checks'; checks: RehearsalValue[] }
  | { ok: true; kind: 'rejected'; rejected: RejectedCount[] }
  | { ok: false; error: RehearsalCsvError; line: number };

/** The records of a CSV text (RFC 4180, with `,`, `;` or a tab between cells), each with its 1-based line; null for a quote left open. */
function csvRecords(text: string, separator: string): Array<{ line: number; cells: string[] }> | null {
  const records: Array<{ line: number; cells: string[] }> = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let start = 1;
  const endRecord = () => {
    cells.push(cell.trim());
    cell = '';
    if (cells.some((c) => c !== '')) records.push({ line: start, cells });
    cells = [];
    start = line + 1;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else {
        if (ch === '\n') line++;
        cell += ch;
      }
    } else if (ch === '"' && cell.trim() === '') {
      cell = '';
      quoted = true;
    } else if (ch === separator) {
      cells.push(cell.trim());
      cell = '';
    } else if (ch === '\n') {
      endRecord();
      line++;
    } else if (ch !== '\r') cell += ch;
  }
  if (quoted) return null;
  endRecord();
  return records;
}

/** Columns at the end in which nothing stands, their titles neither: a spreadsheet writes those that were used once, and not on each line. */
function withoutEmptyColumns(records: ReadonlyArray<{ line: number; cells: string[] }>): Array<{ line: number; cells: string[] }> {
  const width = Math.max(0, ...records.map(({ cells }) => cells.findLastIndex((cell) => cell !== '') + 1));
  return records.map(({ line, cells }) => ({ line, cells: cells.slice(0, width) }));
}

/**
 * Where a semicolon stands between the cells, Excel writes `1234,5`. That comma is the decimal mark when a number of the file can be
 * read in no other way: `1,234` alone could be a thousand and more, and stays what it is, which is refused.
 */
function decimalReader(separator: string, cells: readonly string[]): (cell: string) => string {
  const isDecimal = separator === ';' && cells.some((cell) => /^-?(?:\d{4,},\d+|\d+,(?:\d{1,2}|\d{4,}))$/.test(cell));
  return (cell) => (isDecimal ? cell.replace(/^(-?\d+),(\d+)$/, '$1.$2') : cell);
}

/**
 * Reads a rehearsal's values from CSV: a header `check,old,new` with a row for each check, or `rule,rejected` with a
 * row for each cleaning rule. The names must be the spec's own (`known`), so nothing else can come in this way: a file
 * with any other column, such as an export of records, is refused as a whole, and so is one with any row it cannot
 * read. The first thing wrong is the answer, with its line.
 */
export function parseRehearsalCsv(text: string, known: { checks: readonly string[]; rules?: readonly string[] }): RehearsalCsv {
  const fail = (error: RehearsalCsvError, line = 1): RehearsalCsv => ({ ok: false, error, line });
  if (text.length > MAX_REHEARSAL_CSV_CHARS) return fail('too_long');
  // the line with which Excel names the sign between the cells is none of the lines a person sees
  const body = text.replace(/^\uFEFF/, '').replace(/^sep=.\r?\n/, '');
  const first = body.split(/\r?\n/).find((l) => l.trim() !== '') ?? '';
  const separator = [',', ';', '\t'].map((s) => ({ s, n: first.split(s).length })).sort((a, b) => b.n - a.n)[0]!.s;
  const read = csvRecords(body, separator);
  if (!read) return fail('cells');
  const records = withoutEmptyColumns(read);
  const number = decimalReader(separator, records.flatMap((r) => r.cells));
  const header = records.shift();
  if (!header) return fail('empty');
  const names = header.cells.map((c) => c.toLowerCase());
  const has = (...wanted: string[]) => wanted.every((w) => names.includes(w));
  const kind = has('check', 'old', 'new') ? 'checks' : known.rules && has('rule', 'rejected') ? 'rejected' : null;
  if (!kind) return fail('header', header.line);
  if (names.length !== (kind === 'checks' ? 3 : 2)) return fail('columns', header.line);
  if (records.length === 0) return fail('empty', header.line);
  const at = (name: string) => names.indexOf(name);
  const seen = new Set<string>();

  if (kind === 'checks') {
    const byKey = new Map(known.checks.map((name) => [migrationCheckKey(name), name]));
    const checks: RehearsalValue[] = [];
    for (const { line, cells } of records) {
      if (cells.length !== 3) return fail('cells', line);
      const key = migrationCheckKey(cells[at('check')]!);
      const name = byKey.get(key);
      if (name === undefined) return fail('unknown_check', line);
      if (seen.has(key)) return fail('twice', line);
      seen.add(key);
      const value = { name, old: number(cells[at('old')]!), new: number(cells[at('new')]!) };
      if (!isMigrationDecimal(value.old) || !isMigrationDecimal(value.new)) return fail('number', line);
      checks.push(value);
    }
    return { ok: true, kind, checks };
  }

  const byKey = new Map((known.rules ?? []).map((rule) => [rule.toLowerCase(), rule]));
  const rejected: RejectedCount[] = [];
  for (const { line, cells } of records) {
    if (cells.length !== 2) return fail('cells', line);
    const key = cells[at('rule')]!.toLowerCase();
    const rule = byKey.get(key);
    if (rule === undefined) return fail('unknown_rule', line);
    if (seen.has(key)) return fail('twice', line);
    seen.add(key);
    const count = cells[at('rejected')]!;
    if (!/^\d{1,13}$/.test(count) || Number(count) > MAX_REJECTED_COUNT) return fail('number', line);
    rejected.push({ rule, count: Number(count) });
  }
  return { ok: true, kind, rejected };
}

// ---- the mapping ----

export interface MappingRow {
  line: number;
  /** The old fields the row reads, as written (several, for a row that joins them). */
  old: string[];
  /** The new field, as written; empty when the row says the old one does not move. */
  target: string;
  type: string;
  rule: string;
  example: string;
  wrong: string;
  /** Marked with a `?` as not decided yet. */
  unclear: boolean;
}

/** The rows of the design document's mapping tables; null when it has none. */
export function mappingRows(markdown: string): MappingRow[] | null {
  const rows = rowsOfTables(markdown, [MAPPING_COLUMNS[0], MAPPING_COLUMNS[1]]);
  if (!rows) return null;
  return rows.flatMap((row): MappingRow[] => {
    const [old, target, type, rule, example, wrong] = MAPPING_COLUMNS.map((name) => {
      const text = row.cells[name.toLowerCase()] ?? '';
      return saysNothing(text) ? '' : text;
    }) as [string, string, string, string, string, string];
    if (!old && !target) return [];
    return [{
      line: row.line,
      old: old.split(',').map((f) => f.trim()).filter(Boolean),
      target: target.replace(/^\?\s*|(?<!\s)\s*\?$/g, ''),
      type,
      rule: rule === '?' ? '' : rule,
      example,
      wrong,
      unclear: [target, rule].some((text) => text.startsWith('?') || text.endsWith('?')),
    }];
  });
}

/** A field's name for comparing: quotes and spaces off, lower case. */
const fieldKey = (name: string) => name.replace(/["'[\]\s]/g, '').toLowerCase();

const REQUIRED = /\b(required|not null)\b/i;

/** What a type can hold, as far as this compares types. */
type Capacity =
  | { family: 'text'; chars: number }
  | { family: 'binary'; bytes: number }
  /** Digits before and after the point. */
  | { family: 'number'; whole: number; fraction: number }
  | { family: 'float'; bits: number }
  | { family: 'moment'; date: boolean; time: boolean };

const INTEGER_DIGITS: Record<string, number> = {
  tinyint: 3, smallint: 5, int2: 5, smallserial: 5, mediumint: 7, int: 10, integer: 10, int4: 10, serial: 10, bigint: 19, int8: 19, bigserial: 19,
};
const TEXT_TYPES = new Set(['varchar', 'character varying', 'char varying', 'nvarchar', 'nchar varying', 'varchar2', 'nvarchar2', 'string']);
const CHAR_TYPES = new Set(['char', 'character', 'nchar', 'bpchar']);
const LONG_TEXT_TYPES = new Set(['text', 'clob', 'nclob', 'longtext', 'mediumtext', 'ntext', 'citext']);
const DECIMAL_TYPES = new Set(['numeric', 'decimal', 'dec', 'number']);
const FLOAT_BITS: Record<string, number> = { real: 24, float4: 24, 'double precision': 53, double: 53, float8: 53, float: 53 };
const MOMENTS: Record<string, { date: boolean; time: boolean }> = {
  date: { date: true, time: false },
  time: { date: false, time: true },
  datetime: { date: true, time: true },
  datetime2: { date: true, time: true },
  smalldatetime: { date: true, time: true },
  timestamp: { date: true, time: true },
  timestamptz: { date: true, time: true },
};

/** Reads a type (`varchar(100)`, `NUMERIC(12, 2)`, `timestamp with time zone`); null for one this does not compare. */
function capacityOf(type: string): Capacity | null {
  const m = /^([a-z][a-z0-9 ]*?) ?(?:\(\s*(\d+|max|\*)\s*(?:char|byte)?\s*(?:,\s*(\d+)\s*)?\))?(?: (?:unsigned|with(?:out)? time zone|with local time zone))*$/i.exec(type.trim().replace(/\s+/g, ' '));
  if (!m) return null;
  const name = m[1]!.toLowerCase();
  const size = m[2] !== undefined && /^\d+$/.test(m[2]) ? Number(m[2]) : null;
  const scale = m[3] === undefined ? 0 : Number(m[3]);
  if (LONG_TEXT_TYPES.has(name)) return { family: 'text', chars: Number.POSITIVE_INFINITY };
  if (TEXT_TYPES.has(name)) return { family: 'text', chars: size ?? Number.POSITIVE_INFINITY };
  if (CHAR_TYPES.has(name)) return { family: 'text', chars: size ?? 1 };
  if (name === 'uuid' || name === 'uniqueidentifier') return { family: 'text', chars: 36 };
  if (name === 'bytea' || name === 'blob' || name === 'longblob' || name === 'image') return { family: 'binary', bytes: Number.POSITIVE_INFINITY };
  if (name === 'varbinary' || name === 'binary' || name === 'raw') return { family: 'binary', bytes: size ?? (m[2] === undefined && name === 'binary' ? 1 : Number.POSITIVE_INFINITY) };
  if (name in INTEGER_DIGITS) return { family: 'number', whole: INTEGER_DIGITS[name]!, fraction: 0 };
  if (DECIMAL_TYPES.has(name)) {
    return size === null ? { family: 'number', whole: Number.POSITIVE_INFINITY, fraction: Number.POSITIVE_INFINITY } : { family: 'number', whole: size - scale, fraction: scale };
  }
  if (name in FLOAT_BITS) return { family: 'float', bits: name === 'float' && size !== null ? (size <= 24 ? 24 : 53) : FLOAT_BITS[name]! };
  if (name in MOMENTS) return { family: 'moment', ...MOMENTS[name]! };
  return null;
}

/** Whether a value of `before` may not fit in `after`; false for types this cannot compare. */
export function isShorterType(before: string, after: string): boolean {
  const a = capacityOf(before);
  const b = capacityOf(after);
  if (!a || !b) return false;
  if (a.family === 'text' && b.family === 'text') return b.chars < a.chars;
  if (a.family === 'binary' && b.family === 'binary') return b.bytes < a.bytes;
  if (a.family === 'number' && b.family === 'number') return b.whole < a.whole || b.fraction < a.fraction;
  if (a.family === 'float' && b.family === 'float') return b.bits < a.bits;
  if (a.family === 'moment' && b.family === 'moment') return (a.date && !b.date) || (a.time && !b.time);
  // a number written as text needs a character for each digit, and one for the point
  if (a.family === 'number' && b.family === 'text') return b.chars < a.whole + (a.fraction > 0 ? a.fraction + 1 : 0);
  return false;
}

/** The two types of a `Type` cell (`varchar(100) → varchar(50), required`, or `->`, `=>` or `to` between them); null when it names one type or none. */
export function typesOfMapping(cell: string): { before: string; after: string } | null {
  const sides = cell.replace(REQUIRED, '').split(/→|->|=>|\sto\s/i);
  if (sides.length !== 2) return null;
  const clean = (side: string) => side.replace(/^[\s,;]+|(?<![\s,;])[\s,;]+$/g, '');
  const before = clean(sides[0]!);
  const after = clean(sides[1]!);
  return before && after ? { before, after } : null;
}

export type MigrationFindingCode =
  | 'MIGRATION_TARGET_TWICE'
  | 'MIGRATION_NO_SOURCE'
  | 'MIGRATION_UNDECIDED'
  | 'MIGRATION_SHORTER_TYPE'
  | 'MIGRATION_CHECK_DIFFERENCE'
  | 'MIGRATION_CHECK_TWICE'
  | 'MIGRATION_CHECKS_MANY';

export interface MigrationFinding {
  code: MigrationFindingCode;
  severity: 'error' | 'warning' | 'info';
  /** 1-based. */
  line: number;
  message: string;
  /** The key under `specs.migration.checks.` the web app shows, with `values`. */
  key: string;
  values: Record<string, string | number>;
}

/** A name as a finding shows it. */
const shown = (text: string) => (text.length > 120 ? `${text.slice(0, 119)}…` : text);

/**
 * What is wrong with the mapping of a design document (none for a document without one):
 *
 * - `MIGRATION_TARGET_TWICE`: two rows fill the same new field (fields that are joined belong in one row);
 * - `MIGRATION_NO_SOURCE`: a required new field no old field fills, and no rule either;
 * - `MIGRATION_UNDECIDED`: an old field without a new one and without a rule that says why it stays, or a row marked `?`;
 * - `MIGRATION_SHORTER_TYPE`: the new type holds less than the old one. A row whose Wrong values say what happens to
 *   the values that do not fit is an info, else it is a warning.
 */
export function checkMapping(markdown: string): MigrationFinding[] {
  const out: MigrationFinding[] = [];
  const targets = new Map<string, number>();
  for (const row of mappingRows(markdown) ?? []) {
    const old = shown(row.old.join(', '));
    const target = shown(row.target);
    const key = fieldKey(row.target);
    const first = key ? targets.get(key) : undefined;
    if (first !== undefined) {
      out.push({
        code: 'MIGRATION_TARGET_TWICE',
        severity: 'error',
        line: row.line,
        message: `${target} is filled twice: line ${first} fills it too. Write the old fields it is made of in one row, separated by commas.`,
        key: 'targetTwice',
        values: { target, first },
      });
    } else if (key) targets.set(key, row.line);
    if (row.old.length === 0 && REQUIRED.test(row.type) && !row.rule) {
      out.push({
        code: 'MIGRATION_NO_SOURCE',
        severity: 'error',
        line: row.line,
        message: `${target} is required, but no old field fills it. Name one, or write in Rule where its value comes from.`,
        key: 'noSource',
        values: { target },
      });
    }
    if (row.unclear || (row.old.length > 0 && !row.target && !row.rule)) {
      out.push(
        row.unclear
          ? { code: 'MIGRATION_UNDECIDED', severity: 'warning', line: row.line, message: `${old || target} is marked as unclear. Decide it, then take the question mark away.`, key: 'unclear', values: { field: old || target } }
          : { code: 'MIGRATION_UNDECIDED', severity: 'warning', line: row.line, message: `Nothing is decided for ${old}. Name its new field, or write in Rule why it does not move.`, key: 'undecided', values: { field: old } },
      );
    }
    const types = typesOfMapping(row.type);
    if (row.target && types && isShorterType(types.before, types.after)) {
      out.push({
        code: 'MIGRATION_SHORTER_TYPE',
        severity: row.wrong ? 'info' : 'warning',
        line: row.line,
        message: row.wrong
          ? `${target} holds less than its old field (${types.before} to ${types.after}); Wrong values says what happens to a value that does not fit.`
          : `${target} holds less than its old field (${types.before} to ${types.after}). Write in Wrong values what happens to a value that does not fit.`,
        key: row.wrong ? 'shorterTypeDecided' : 'shorterType',
        values: { target, before: shown(types.before), after: shown(types.after) },
      });
    }
  }
  return out;
}

/** What is wrong with the table of checks of a requirements document (none for a document without one). */
export function checkMigrationChecks(markdown: string): MigrationFinding[] {
  const out: MigrationFinding[] = [];
  const seen = new Map<string, number>();
  for (const row of checkRows(markdown) ?? []) {
    const text = (at: number) => {
      const cell = row.cells[MIGRATION_CHECK_COLUMNS[at]!.toLowerCase()] ?? '';
      return saysNothing(cell) ? '' : cell;
    };
    const name = shown(text(0));
    if (!name) continue;
    const key = migrationCheckKey(text(0));
    const first = seen.get(key);
    if (first !== undefined) {
      out.push({ code: 'MIGRATION_CHECK_TWICE', severity: 'error', line: row.line, message: `The check ${name} is written twice: line ${first} has the same name, and only that one counts.`, key: 'checkTwice', values: { check: name, first } });
      continue;
    }
    seen.set(key, row.line);
    if (seen.size === MAX_MIGRATION_CHECKS + 1) {
      out.push({ code: 'MIGRATION_CHECKS_MANY', severity: 'error', line: row.line, message: `A rehearsal holds the values of at most ${MAX_MIGRATION_CHECKS} checks. The checks from here on can never hold.`, key: 'checksMany', values: { max: MAX_MIGRATION_CHECKS } });
    }
    const allowed = text(3);
    if (allowed && !isAllowedDifference(allowed)) {
      out.push({
        code: 'MIGRATION_CHECK_DIFFERENCE',
        severity: 'error',
        line: row.line,
        message: `The allowed difference of ${name} is not a number such as 0.01, so no difference is allowed.`,
        key: 'checkDifference',
        values: { check: name },
      });
    }
  }
  return out;
}
