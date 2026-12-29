/** The list of the files of an area as a file with commas (FIL-7). */
import { expect, test } from 'bun:test'
import { FILE_COLUMNS, type FileLine, filesCsv } from '../csv.ts'

const LINE: FileLine = {
  id: 'file-1', name: 'Vertrag; "Müller"\n.pdf', type: 'application/pdf', size: 1234, case: 'A-1', run: 'run-1', package: 'claims', workflow: 'Check a claim', origin: 'came', who: 'Olga',
  addedAt: new Date('2027-03-28T00:30:00Z'), kept: { why: 'day', at: new Date('2027-03-28T01:30:00Z') }, personal: ['email', 'iban'], sameElsewhere: 2,
}

test('a program gets names that never change, a comma, and times in UTC', () => {
  const csv = filesCsv(null, 'Europe/Berlin')
  expect(csv.head).toBe(`${FILE_COLUMNS.join(',')}\r\n`)
  expect(csv.line(LINE)).toBe('file-1,"Vertrag; ""Müller""\n.pdf",application/pdf,1234,A-1,run-1,claims,Check a claim,came,Olga,2027-03-28T00:30:00.000Z,2027-03-28T01:30:00.000Z,day,email iban,2\r\n')
  expect(csv.line({ ...LINE, name: null, kept: { why: 'hold' }, personal: [] })).toContain('file-1,,application/pdf')
  expect(csv.line({ ...LINE, kept: { why: 'hold' }, personal: [] })).toEndWith(',,hold,,2\r\n')
})

test('a person gets their words, and the times of the area, also in the night in which the clocks change', () => {
  const csv = filesCsv('de', 'Europe/Berlin')
  expect(csv.head).toStartWith('\ufeffNummer;Name;Art;')
  expect(csv.head).not.toContain('kept_why')
  // half an hour before and after: two o'clock becomes three
  expect(csv.line(LINE)).toContain(';Hereingekommen;Olga;2027-03-28 01:30;2027-03-28 03:30;email iban;2')
  expect(filesCsv('en', 'Europe/Berlin').line({ ...LINE, origin: 'written', kept: { why: 'deleting' } })).toContain(',Written here,Olga,2027-03-28 01:30,Being deleted,')
})

test('the sign between two cells is the one of the region, whatever the language', () => {
  const english = filesCsv('en', 'Europe/Berlin', 'semicolon')
  expect(english.head).toStartWith('\ufeffNumber;Name;Kind;')
  expect(english.line(LINE)).toStartWith('file-1;"Vertrag; ""Müller""\n.pdf";application/pdf;1234;')
  expect(filesCsv('de', 'Europe/Berlin', 'comma').line({ ...LINE, name: 'a;b' })).toStartWith('file-1,a;b,application/pdf,1234,')
})

test('no text from outside starts a formula in a spreadsheet', () => {
  for (const language of [null, 'en', 'de'] as const) for (const text of ['=1+1', '+49 30', '-2+3', '@SUM(A1)', '\t=1', '\r=1', '＝1']) {
    const line = filesCsv(language, 'UTC').line({ ...LINE, name: text, case: text, who: text, workflow: text })
    for (const cell of line.split(language === 'de' ? ';' : ',')) expect(cell.replace(/^"/, '')).not.toMatch(/^[=+\-@\t\r＝]/)
  }
})
