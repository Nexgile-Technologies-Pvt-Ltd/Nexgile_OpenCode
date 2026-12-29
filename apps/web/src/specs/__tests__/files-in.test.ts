/** What the web app does with a file that a person chose: which table is sent as what, and the texts and tables that it reads itself. */
import { describe, expect, test } from 'bun:test'
import { TABLE_FILE_FAULTS } from '@nexgile/platform-client'
import { csvRows } from '@nexgile/file-readers/csv'
import { encodeText, encodeUtf16 } from '@nexgile/file-readers/testing/encode-text'
import { excelFile } from '@nexgile/file-readers/testing/excel-file'
import { LOCKED_EXCEL, OLD_EXCEL, PICTURE, savedTables } from '@nexgile/file-readers/testing/saved-tables'
import { parseRehearsalCsv } from '@nexgile/spec-model/data-migration'
import en from '@nexgile/shared/i18n/locales/en.json'
import { fileText } from '../file-text'
import { textOfTable } from '../migration/table-text'
import { hashBlob, hashInWorker, type HashWorker } from '../../host/files/hash'
import { readPickedFile } from '../contracts/model'
import { attachmentFailure, attachmentFailureKey, attachmentName } from '../editor/attachments/upload'
import { specsProblem } from '../specs-errors'
import { FileGone, isWorkbook, tableBody, TABLE_ACCEPT, TABLE_FILE_KEYS } from '../table-file'

const EXCEL = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const file = (bytes: Uint8Array | string, name = 'a.csv', type = '') => new File([bytes as BlobPart], name, { type })
/** A file that was deleted, or changed, after it was chosen. */
const gone = (name = 'a.csv', size = 5): File => {
  const lost = { arrayBuffer: () => Promise.reject(new DOMException('gone', 'NotReadableError')) }
  return Object.assign(file('x'.repeat(size), name), lost, { slice: () => lost as unknown as Blob })
}

describe('a table that is sent', () => {
  test('a workbook goes as one, whatever the computer calls it; everything else as CSV', async () => {
    for (const [name, type, workbook] of [['a.xlsx', '', true], ['A.XLSX', 'application/octet-stream', true], ['results', EXCEL, true], ['a.csv', 'application/vnd.ms-excel', false], ['a.xls', 'application/vnd.ms-excel', false], ['a.xlsx.csv', '', false], ['a.txt', 'text/plain', false]] as const) {
      expect([name, isWorkbook(file('x', name, type))]).toEqual([name, workbook])
      expect((await tableBody(file('x', name, type))).contentType).toBe(workbook ? EXCEL : 'text/csv')
    }
    for (const ending of ['.csv', '.tsv', '.txt', '.xlsx']) expect(TABLE_ACCEPT.split(',')).toContain(ending)
  })
  test('its bytes are the ones of now, and a file that went away is told from a lost connection', async () => {
    expect((await tableBody(file(PICTURE))).bytes).toEqual(PICTURE)
    expect(await tableBody(gone()).catch((error: unknown) => error)).toBeInstanceOf(FileGone)
  })
  test('each reason has its own sentence, and each says that nothing was imported', () => {
    const said = TABLE_FILE_FAULTS.map((fault) => (en as Record<string, string>)[TABLE_FILE_KEYS[fault]]!)
    expect(new Set(said).size).toBe(TABLE_FILE_FAULTS.length)
    for (const sentence of said) expect(sentence).toEndWith('Nothing was imported.')
  })
})

describe('a file that went away after it was chosen', () => {
  const KEY = 'specs.project.errors.fileGone'
  test('is told from a lost connection, in one sentence, wherever it is read', async () => {
    expect(await hashBlob(gone('a.pdf')).catch((error: unknown) => error)).toBeInstanceOf(FileGone)
    expect(specsProblem(new FileGone())).toEqual({ key: KEY })
    expect(await readPickedFile(gone('a.yaml'))).toEqual({ ok: false, key: KEY })
    const failure = attachmentFailure(new FileGone())
    // to press Retry would fail for ever
    expect([failure.retryable, attachmentFailureKey(failure.reason)]).toEqual([false, KEY])
    expect((en as Record<string, string>)[KEY]).toBe('The file is gone or was changed since you chose it. Choose it again.')
  })
  test('also when a worker reads it', async () => {
    const worker: HashWorker = { onmessage: null, onerror: null, terminate: () => undefined, postMessage: () => void queueMicrotask(() => worker.onmessage!({ data: { type: 'error', message: 'x', gone: true } })) }
    expect(await hashInWorker(gone(), { worker: () => worker }).catch((error: unknown) => error)).toBeInstanceOf(FileGone)
  })
})

test('a name that is cut keeps its ending and no half of an emoji', () => {
  const name = attachmentName(`${'x'.repeat(195)}😀😀.png`, 'image/png')
  expect([name, name.isWellFormed()]).toEqual([`${'x'.repeat(195)}.png`, true])
})

describe('a text that the browser reads', () => {
  const TEXT = '# Prüfen – „Größe“\nWann: für jeden Käufer, 4,50 €\n'
  test('is the same in UTF-8, in UTF-16 and as an old Windows program wrote it', async () => {
    expect(await fileText(file(TEXT))).toBe(TEXT)
    expect(await fileText(file(`\ufeff${TEXT}`))).toBe(TEXT)
    expect(await fileText(file(encodeText(TEXT, 'windows-1252')))).toBe(TEXT)
    expect(await fileText(file(new Uint8Array([0xff, 0xfe, ...encodeUtf16(TEXT, 'le')])))).toBe(TEXT)
    expect(await fileText(file(''))).toBe('')
  })
  test('a page is read as it says it was written, and says UTF-8 from then on', async () => {
    const page = (charset: string) => `<!doctype html><html><head><meta http-equiv="Content-Type" content="text/html; charset=${charset}"><title>Größe</title></head><body>Bestätigen</body></html>`
    expect(await fileText(file(encodeText(page('windows-1252'), 'windows-1252')), { isPage: true })).toBe(page('utf-8'))
    const short = (charset: string) => `<META CHARSET='${charset}'><p>Größe</p>`
    expect(await fileText(file(encodeText(short('iso-8859-1'), 'iso-8859-1')), { isPage: true })).toBe(short('utf-8'))
    // a page in UTF-8 stays as it is
    expect(await fileText(file(short('UTF-8')), { isPage: true })).toBe(short('UTF-8'))
  })
  test('a picture is no text, and a file that went away is refused', async () => {
    expect(await fileText(file(PICTURE))).toBeNull()
    expect(await fileText(file('a\u0000b'))).toBeNull()
    // UTF-16 with half a letter in it
    expect(await fileText(file(new Uint8Array([0xff, 0xfe, 0x00, 0xd8])))).toBeNull()
    expect(await fileText(gone()).then(() => 'read', () => 'gone')).toBe('gone')
  })
})

describe('the values of a rehearsal, read in the browser', () => {
  const TABLE = [['check', 'old', 'new'], ['Größe der Kunden', '1234.56', '1234.5'], ['Aufträge', '-12', '12']]
  const known = { checks: ['Größe der Kunden', 'Aufträge'], rules: ['1.1'] }
  for (const [form, bytes] of Object.entries(savedTables(TABLE))) {
    test(form, async () => {
      const text = await textOfTable(file(bytes))
      expect(typeof text).toBe('string')
      expect(parseRehearsalCsv(text as string, known)).toEqual({ ok: true, kind: 'checks', checks: [{ name: 'Größe der Kunden', old: '1234.56', new: '1234.5' }, { name: 'Aufträge', old: '-12', new: '12' }] })
    })
  }
  test('amounts in euro of a German Excel, as text and as a workbook', async () => {
    const amounts = async (bytes: Uint8Array | string) => {
      const got = parseRehearsalCsv((await textOfTable(file(bytes))) as string, known)
      return got.ok && got.kind === 'checks' ? got.checks.map((c) => [c.old, c.new]) : got
    }
    expect(await amounts('check;old;new\r\nAufträge;1048576,10;1048576,11')).toEqual([['1048576.10', '1048576.11']])
    expect(await amounts(excelFile({ sheets: [{ name: 'S', rows: [['check', 'old', 'new'], ['Aufträge', 1048576.1, 1048576.11]] }] }))).toEqual([['1048576.1', '1048576.11']])
  })
  test('the sheet with the rejected records is found behind a cover', async () => {
    const text = await textOfTable(file(excelFile({ sheets: [{ name: 'Info', rows: [['Rehearsal 3']] }, { name: 'Rejected', rows: [['Rule', 'Rejected'], ['1.1', 340]] }] })))
    expect([...csvRows(text as string)!].flat()).toContain('Rejected')
    expect(parseRehearsalCsv(text as string, known)).toEqual({ ok: true, kind: 'rejected', rejected: [{ rule: '1.1', count: 340 }] })
  })
  test('what is no such table says what it is, before anything is read into the form', async () => {
    const key = async (chosen: File) => {
      const said = await textOfTable(chosen)
      return typeof said === 'string' ? 'read' : said.key
    }
    expect(await key(file(PICTURE))).toBe('specs.tableFile.unreadable')
    expect(await key(file(OLD_EXCEL, 'a.xls'))).toBe('specs.tableFile.oldExcel')
    expect(await key(file(LOCKED_EXCEL, 'a.xlsx'))).toBe('specs.tableFile.locked')
    expect(await key(file(''))).toBe('specs.migration.csv.empty')
    expect(await key(file(excelFile({ sheets: [{ name: 'S', rows: [] }] }), 'a.xlsx'))).toBe('specs.migration.csv.empty')
    expect(await key(gone())).toBe('specs.project.errors.fileGone')
    // a file that is too large is not even opened
    expect(await key(Object.defineProperty(gone(), 'size', { value: 8 * 1024 * 1024 + 1 }))).toBe('specs.migration.csv.tooLong')
    for (const used of ['specs.tableFile.unreadable', 'specs.migration.csv.empty', 'specs.project.errors.fileGone', 'specs.migration.csv.tooLong']) expect(en).toHaveProperty([used])
  })
})
