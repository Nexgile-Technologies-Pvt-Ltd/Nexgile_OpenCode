/**
 * One table as the programs of people save it, for the tests of whatever takes a table from a person. Every form says the same, so a
 * reader has to answer the same to each of them. The files are what Excel, LibreOffice and an old system wrote, measured on 2026-12-29.
 */
import { encodeDos, encodeText, encodeUtf16 } from './encode-text.ts'
import { excelFile, type Value } from './excel-file.ts'

const joined = (rows: readonly (readonly string[])[], separator: string, end = '\r\n') =>
  rows.map((row) => row.map((cell) => (new RegExp(`["\n${separator}]`).test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell)).join(separator)).join(end) + end

/** `rows` are the cells of a CSV file with a point in its numbers, all of them in Windows-1252; `sheet` are the same as Excel keeps them. */
export function savedTables(rows: readonly (readonly string[])[], sheet: Value[][] = rows.map((row) => row.map((cell) => (cell === '' ? null : /^-?\d+(\.\d+)?$/.test(cell) ? Number(cell) : cell))), formats: string[] = []): Record<string, Uint8Array> {
  const [comma, semicolon, tab] = [joined(rows, ','), joined(rows, ';'), joined(rows, '\t')]
  const inUtf8 = (text: string) => new TextEncoder().encode(text)
  const inDos = [...semicolon].every((c) => c < '\u0080' || 'äöüÄÖÜßéèàçñ'.includes(c))
  return {
    'CSV UTF-8': inUtf8(`\ufeff${comma}`),
    'CSV UTF-8 of a German Windows': inUtf8(`\ufeff${semicolon}`),
    'CSV of an English Windows': encodeText(comma, 'windows-1252'),
    'CSV of a German Windows': encodeText(semicolon, 'windows-1252'),
    'CSV of a Mac': encodeText(semicolon, 'macintosh'),
    ...(inDos ? { 'CSV (MS-DOS)': encodeDos(semicolon) } : {}),
    'Unicode text': new Uint8Array([0xff, 0xfe, ...encodeUtf16(tab, 'le')]),
    'with the line that names the separator': inUtf8(`sep=;\r\n${semicolon}`),
    'with letters in two characters': inUtf8(comma.normalize('NFD')),
    'with lines of nothing but separators below': inUtf8(`${comma}${','.repeat(rows[0]!.length - 1)}\r\n\r\n`),
    'an Excel workbook': excelFile({ sheets: [{ name: 'Tabelle1', rows: sheet }], formats }),
    'a workbook with a cover, a hidden sheet and notes above the table': excelFile({
      sheets: [
        { name: 'Info', rows: [['Exported on', '2026-12-29'], ['By', 'the night shift']] },
        { name: 'Old', state: 'hidden', rows: [rows[0]!.slice(), rows[0]!.map(() => 'old')] },
        { name: 'Data', rows: sheet },
      ],
      formats,
    }),
  }
}

/** The start of a picture that was called `.csv`. */
export const PICTURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52, 0, 0, 1, 0, 0, 0, 1, 0, 8, 6, 0, 0, 0])
/** A web page, which many old programs call `.xls`. */
export const WEB_TABLE = new TextEncoder().encode('<html><head><meta charset="utf-8"></head><body><table><tr><td>case</td><td>result</td></tr></table></body></html>')
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]
/** The start of a workbook of Excel 2003, and that of one of today with a password: their directories name what is in them. */
export const OLD_EXCEL = new Uint8Array([...OLE, ...encodeUtf16('Workbook\0', 'le')])
export const LOCKED_EXCEL = new Uint8Array([...OLE, ...encodeUtf16('EncryptionInfo\0EncryptedPackage\0', 'le')])
/** What is no table, with the reason that is given for it. */
export const NO_TABLES = { unreadable: [PICTURE, WEB_TABLE, new Uint8Array([0x50, 0x4b, 3, 4, 9, 9])], old_excel: [OLD_EXCEL], locked: [LOCKED_EXCEL] } as const
