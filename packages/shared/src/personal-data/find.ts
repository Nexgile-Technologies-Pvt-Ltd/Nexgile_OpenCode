/**
 * The personal data finder (DSI-6): what looks like a name, an email address, a telephone number, a street address, a
 * date of birth, an account, card or national number or an IP address in a text and its tables. No model and no other
 * server takes part: patterns, check digits (checks.ts, text.ts) and columns judged by a sample (tables.ts).
 *
 * It does not find everything, and everyone who shows its result says so.
 *
 * `scanPersonalData` gives the findings (kinds, counts and places, safe to store) and the places of the values in the
 * text, which stay in memory for masking (mask.ts).
 */

import { PERSONAL_DATA_KINDS, PERSONAL_DATA_LABEL_MAX_CHARS, PERSONAL_DATA_PLACES_MAX, type PersonalDataFinding, type PersonalDataKind } from './kinds.ts';
import { withUsualSigns } from './signs.ts';
import { cellsApart, csvTable, judgeTable, markdownTables, type JudgedColumn, type TextTable } from './tables.ts';
import { findInText } from './text.ts';

/** `csv`: the whole text is one table. `text`: Markdown or plain text, whose tables are looked for. */
export type PersonalDataFormat = 'text' | 'csv';

/** A value's place in the text, and the column that holds it. */
export interface PersonalDataPlace {
  kind: PersonalDataKind;
  start: number;
  end: number;
  /** `<table>:<column>` for a value of a column, null for one in running text. */
  column: string | null;
}

export interface PersonalDataScan {
  findings: PersonalDataFinding[];
  /** In the order of the text, without overlaps. */
  places: PersonalDataPlace[];
}

/** A label of the file (a heading, a sheet's name) as one short line. */
export function labelOf(text: string | null): string | null {
  const label = (text ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, ' ').trim().slice(0, PERSONAL_DATA_LABEL_MAX_CHARS).trim();
  return label === '' ? null : label.toWellFormed();
}

/** Findings of single values and of columns put together, in the order of `PERSONAL_DATA_KINDS`. */
export class FindingList {
  private readonly byKind = new Map<PersonalDataKind, PersonalDataFinding>();

  private of(kind: PersonalDataKind): PersonalDataFinding {
    let finding = this.byKind.get(kind);
    if (!finding) this.byKind.set(kind, (finding = { kind, count: 0, columns: [], lines: [] }));
    return finding;
  }

  addColumn(table: number, sheet: string | null, column: JudgedColumn): void {
    const finding = this.of(column.kind);
    finding.count += column.matching;
    if (finding.columns.length < PERSONAL_DATA_PLACES_MAX) {
      finding.columns.push({ table, sheet: labelOf(sheet), column: column.column, heading: labelOf(column.heading), matching: column.matching, filled: column.filled });
    }
  }

  /** One value (or `count` of them) outside the judged columns; `line` is asked only while it is still listed. */
  addValue(kind: PersonalDataKind, line: () => number | null, count = 1): void {
    const finding = this.of(kind);
    finding.count += count;
    if (finding.lines.length >= PERSONAL_DATA_PLACES_MAX) return;
    const at = line();
    if (at !== null && finding.lines[finding.lines.length - 1] !== at) finding.lines.push(at);
  }

  list(): PersonalDataFinding[] {
    return PERSONAL_DATA_KINDS.map(kind => this.byKind.get(kind)).filter((f): f is PersonalDataFinding => f !== undefined && f.count > 0);
  }
}

export interface PersonalDataScanOptions {
  format?: PersonalDataFormat;
  /**
   * Whether a value that is broken over a line end counts (`+43` and `660 1234567` on the next line): yes, unless it is a CSV file.
   * `false` for lines that are texts of their own.
   */
  wrapped?: boolean;
}

export function scanPersonalData(written: string, options: PersonalDataScanOptions = {}): PersonalDataScan {
  const text = withUsualSigns(written);
  const tables: TextTable[] = options.format === 'csv' ? [csvTable(text)] : markdownTables(text);
  const findings = new FindingList();
  const inColumns: PersonalDataPlace[] = [];
  /** Cells of columns of order numbers: a card number that fills one is there by chance. */
  const codes = new Map<number, number>();
  tables.forEach((table, index) => {
    const judged = judgeTable(table);
    for (const column of judged.columns) findings.addColumn(index, table.sheet, column);
    for (const column of judged.codes) {
      for (let row = judged.firstRow; row < table.rows; row++) {
        const place = table.place(row, column);
        if (place) codes.set(place[0], place[1]);
      }
    }
    if (judged.columns.length === 0) return;
    for (let row = judged.firstRow; row < table.rows; row++) {
      for (const column of judged.columns) {
        const place = table.place(row, column.column);
        // every filled cell of the column: `n/a` too, since a column of names holds names no pattern knows
        if (place && place[1] > place[0]) inColumns.push({ kind: column.kind, start: place[0], end: place[1], column: `${index}:${column.column}` });
      }
    }
  });

  const places: PersonalDataPlace[] = [];
  let next = 0;
  let countedTo = 0;
  let line = 1;
  const lineAt = (at: number) => {
    for (let i = text.indexOf('\n', countedTo); i !== -1 && i < at; i = text.indexOf('\n', i + 1)) {
      line++;
      countedTo = i + 1;
    }
    return line;
  };
  const hits = options.format === 'csv' ? findInText(cellsApart(text, tables[0]!)) : findInText(text, { wrapped: options.wrapped ?? true });
  for (const hit of hits) {
    if (hit.kind === 'card' && codes.get(hit.start) === hit.end) continue;
    while (next < inColumns.length && inColumns[next]!.end <= hit.start) places.push(inColumns[next++]!);
    // a value inside a judged cell is that cell's
    if (next < inColumns.length && inColumns[next]!.start < hit.end) continue;
    places.push({ ...hit, column: null });
    findings.addValue(hit.kind, () => lineAt(hit.start));
  }
  while (next < inColumns.length) places.push(inColumns[next++]!);
  return { findings: findings.list(), places };
}

/** The findings alone: kinds, counts and places, never a value. */
export function findPersonalData(text: string, options: PersonalDataScanOptions = {}): PersonalDataFinding[] {
  return scanPersonalData(text, options).findings;
}
