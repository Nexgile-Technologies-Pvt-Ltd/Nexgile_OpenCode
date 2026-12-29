/**
 * Every place that takes a table from a person reads it the same, whatever program saved it: twelve forms of one table, one answer.
 * Results of a run, parallel runs and measurements have this in their own tests.
 */
import { expect, test } from 'bun:test'
import { excelFile } from '@nexgile/file-readers/testing/excel-file'
import { NO_TABLES, savedTables } from '@nexgile/file-readers/testing/saved-tables'
import { readTables } from '../../testing/test-data/file.ts'
import { readImportFile } from '../../testing/imports/table.ts'
import { readLogFile } from '../api-callers/log-file.ts'
import { readTableFile } from '../config-tables/file.ts'
import { readFlagFile } from '../config-tables/flags-file.ts'
import { readUsageFile } from '../unused-code/list-file.ts'

const NOW = new Date('2026-12-29T09:00:00Z')
const PLACES: Record<string, { table: string[][]; read: (bytes: Uint8Array) => unknown; says: string }> = {
  'test cases': {
    table: [['ID', 'Title', 'Steps', 'Expected Result'], ['C1', 'Gutschein einlösen – „alt“', 'Öffne die Kasse', 'Betrag 4,50 €'], ['C2', 'Größe wählen', 'Klick', 'ok']],
    read: (bytes) => {
      const { columns, rows } = readImportFile(bytes)
      return { columns, cells: rows.map((row) => row.cells) }
    },
    says: 'Betrag 4,50 €',
  },
  'a configuration table': {
    table: [['name', 'value', 'unit'], ['Mehrwertsteuer für Käufer', '0.19', '%'], ['Größe', '12', 'Stück']],
    read: (bytes) => {
      const { columns, rows } = readTableFile(bytes)
      return { columns, cells: rows.map((row) => row.cells) }
    },
    says: 'Mehrwertsteuer für Käufer',
  },
  switches: { table: [['flag', 'environment', 'state'], ['neue-Kasse-für-alle', 'Büro', 'on'], ['größe', 'production', 'off']], read: (bytes) => readFlagFile(bytes, { now: NOW }), says: 'neue-Kasse-für-alle' },
  'the log of an API': { table: [['caller', 'method', 'path', 'count'], ['Büro Köln', 'GET', '/orders', '12'], ['Käserei', 'POST', '/orders', '3']], read: (bytes) => readLogFile(bytes), says: 'Käserei' },
  'unused code': { table: [['name', 'calls'], ['drucke_Größe', '0'], ['prüfeKäufer', '12']], read: (bytes) => readUsageFile(bytes), says: 'drucke_Größe' },
}

const words = (value: unknown): string => JSON.stringify(value, (key, held: unknown) => (key === 'digest' ? undefined : held instanceof Map ? [...held] : held)).normalize('NFC')
const refusal = (run: () => unknown): string => {
  try {
    run()
  } catch (err) {
    const { fault, reason, code, message } = err as { fault?: string; reason?: string; code?: string; message: string }
    return fault ?? reason ?? code ?? message
  }
  return 'none'
}

for (const [place, { table, read, says }] of Object.entries(PLACES)) {
  test(`${place}: the same, however Excel, a Mac or an old system saved the table`, () => {
    const forms = Object.entries(savedTables(table)).filter(([form]) => !form.includes('cover'))
    const want = words(read(forms[0]![1])).replaceAll('null', '')
    expect(want).toContain(says)
    for (const [form, bytes] of forms) {
      // a workbook names its sheet, and leaves out nothing else
      const sheetless = words(read(bytes)).replaceAll('null', '').replaceAll('"Tabelle1"', '')
      expect([form, sheetless.replace(/"sheets":\[[^\]]*\]/, '"sheets":[]')]).toEqual([form, want.replace(/"sheets":\[[^\]]*\]/, '"sheets":[]')])
    }
  })
  test(`${place}: a file that is no table says what it is`, () => {
    for (const [reason, files] of Object.entries(NO_TABLES)) for (const file of files) expect(refusal(() => read(file))).toBe(reason)
  })
}

test('unused code: the sheet with the names and the calls is found behind a cover, never a hidden one, and a chosen one stays', () => {
  const names = [['name', 'calls'], ['pruefe', 0], ['drucke', 12]]
  const file = excelFile({ sheets: [{ name: 'Info', rows: [['Exported on', '2026-12-29'], ['By', 'the night shift']] }, { name: 'Old', state: 'hidden', rows: names }, { name: 'Calls', rows: names }] })
  expect(words(readUsageFile(file))).toContain('pruefe')
  expect(words(readUsageFile(file))).toBe(words(readUsageFile(file, 'Calls')))
  expect(refusal(() => readUsageFile(file, 'Info'))).toBe('no_name')
  expect(refusal(() => readUsageFile(excelFile({ sheets: [{ name: 'Info', rows: [['Exported on', '2026-12-29']] }] })))).toBe('no_name')
})

test('test data: a CSV file in any characters, with the empty rows that a spreadsheet leaves; a workbook asks for one', () => {
  const table = [['customer', 'city', 'amount'], ['4711', 'Zürich', '4.50'], ['4712', 'Köln; Süd', '12']]
  const read = (bytes: Uint8Array) => readTables([{ name: 't', bytes, hasHeadings: true }])
  for (const [form, bytes] of Object.entries(savedTables(table)).filter(([form]) => !form.includes('workbook'))) {
    const its = words(read(bytes))
    expect([form, its.includes('Zürich'), its.includes('Köln; Süd'), (its.match(/471\d/g) ?? []).length, its.includes('["","",""]')]).toEqual([form, true, true, 2, false])
  }
  for (const [form, bytes] of Object.entries(savedTables(table)).filter(([form]) => form.includes('workbook'))) expect([form, refusal(() => read(bytes))]).toEqual([form, 'not_a_table'])
})
