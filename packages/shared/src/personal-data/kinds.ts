/**
 * The kinds of personal data the finder looks for (DSI-6), and what a finding says.
 *
 * A finding holds the kind, how many there are and where, never the data itself: it is stored, sent to the browser
 * and written to the audit log. `coverExample` (mask.ts) makes the partly covered examples a person sees while they
 * decide; those are made on request and stored nowhere.
 */

/** In the order they are listed to people. */
export const PERSONAL_DATA_KINDS = [
  'person_name',
  'email',
  'phone',
  'address',
  'birth_date',
  'iban',
  'card',
  'national_id',
  'ip_address',
] as const;
export type PersonalDataKind = (typeof PERSONAL_DATA_KINDS)[number];

export function isPersonalDataKind(value: unknown): value is PersonalDataKind {
  return (PERSONAL_DATA_KINDS as readonly unknown[]).includes(value);
}

/** Places one finding names; `count` says how many there are in all. */
export const PERSONAL_DATA_PLACES_MAX = 20;
/** Characters of a heading or a sheet's name in a finding. */
export const PERSONAL_DATA_LABEL_MAX_CHARS = 100;

/** A table's column whose values are of one kind: "Column C: 2,998 of 3,000 look like email addresses". */
export interface PersonalDataColumn {
  /** The table, 0 for the first in the text, so that a choice can name it. */
  table: number;
  /** The heading above the table (a sheet's name), or null. */
  sheet: string | null;
  /** 0 for the first column. */
  column: number;
  /** The column's heading when it is one the finder knows (`E-mail`), or null: another first row may be data. */
  heading: string | null;
  /** Cells that look like the kind. */
  matching: number;
  /** Cells that hold something. */
  filled: number;
}

export interface PersonalDataFinding {
  kind: PersonalDataKind;
  /** How many were found, in columns and in running text. */
  count: number;
  /** The columns that hold them. */
  columns: PersonalDataColumn[];
  /** The first lines with one outside those columns, counted from 1. */
  lines: number[];
}

/** `A`, `B`, … `Z`, `AA`: a column as a spreadsheet names it. */
export function columnLetters(column: number): string {
  let rest = column;
  let out = '';
  do {
    out = String.fromCharCode(65 + (rest % 26)) + out;
    rest = Math.floor(rest / 26) - 1;
  } while (rest >= 0);
  return out;
}
