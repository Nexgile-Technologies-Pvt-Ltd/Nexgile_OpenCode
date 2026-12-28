/** Making one file, in the process and in one of its own, and what a file is called. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ExprType } from '@nexgile/agent-spec/expr'
import { wordsOf } from '@nexgile/agent-spec/files'
import { type Json, NotNow } from '../../contracts/index.ts'
import type { OwnProcessAnswer } from '../../own-process/index.ts'
import { createFileWriter, type FileOrder, makeFile, nameOfFile } from '../index.ts'

const TEMPLATES = join(import.meta.dir, '../../../../agent-spec/fixtures/v1/supplier-claims/templates')
const text: ExprType = { kind: 'text' }
const listOf = (fields: Record<string, ExprType>): ExprType => ({ kind: 'list', of: { kind: 'object', fields: Object.fromEntries(Object.entries(fields).map(([name, type]) => [name, { type, isRequired: true }])) } }) as unknown as ExprType
const order = (change: Partial<FileOrder> & Pick<FileOrder, 'source'>): FileOrder => ({ data: {}, type: { kind: 'object', fields: {} }, timeZone: 'Europe/Berlin', ...change })
const textOf = (of: FileOrder): string => {
  const made = makeFile(of)
  if (!made.ok) throw new Error(made.message)
  return Buffer.from(made.bytes, 'base64').toString()
}

describe('making a file', () => {
  test('a table has the columns that the step names, in their order, under their headings', () => {
    const rows = order({ source: { way: 'rows', as: 'csv', name: 'Parts.csv', columns: [{ field: 'count', heading: 'How many' }, { field: 'part' }] }, data: [{ part: 'A-1', count: 3 }], type: listOf({ part: text, count: { kind: 'whole' } }), language: 'en' })
    expect(textOf(rows)).toBe('\ufeffHow many,part\r\n3,A-1\r\n')
  })

  test('without columns it has all fields: those of the schema, or those that stand in the entries', () => {
    const data: Json = [{ part: 'A-1' }, { part: 'B-2', note: 'late' }]
    const source: FileOrder['source'] = { way: 'rows', as: 'csv', name: 'Parts.csv' }
    expect(textOf(order({ source, data, type: listOf({ note: text, part: text }), language: 'en' }))).toBe('\ufeffnote,part\r\n,A-1\r\nlate,B-2\r\n')
    for (const type of [{ kind: 'unknown' }, { kind: 'list', of: { kind: 'unknown' } }] as ExprType[]) expect(textOf(order({ source, data, type, language: 'en' }))).toBe('\ufeffpart,note\r\nA-1,\r\nB-2,late\r\n')
  })

  test('a text is filled first, so what stands in the data is never a mark of the text', () => {
    const source: FileOrder['source'] = { way: 'content', as: 'md', text: 'Dear {{who}}' }
    expect(textOf(order({ source, data: { who: '**{{other}}**' }, type: { kind: 'object', fields: { who: { type: text } } } as unknown as ExprType }))).toBe('Dear \\*\\*{{other}}\\*\\*\n')
  })

  test('why there is no file is said with the place, and never with what stands in the data', () => {
    const made = makeFile(order({ source: { way: 'content', as: 'docx', text: '{{who}} {{#list}}{{a}}{{/list}}' }, data: { list: 'secret-4711' }, type: { kind: 'unknown' } }))
    expect(made).toMatchObject({ ok: false, message: expect.stringContaining('who') })
    expect(JSON.stringify(made)).not.toContain('4711')
  })

  test('the time zone and the language of the step decide how a moment and a number are written', () => {
    const source: FileOrder['source'] = { way: 'content', as: 'txt', text: '{{at}} {{sum}}' }
    const type = { kind: 'object', fields: { at: { type: { kind: 'time' } }, sum: { type: { kind: 'decimal' } } } } as unknown as ExprType
    const data = { at: '2027-01-04T23:30:00Z', sum: '1234.50' }
    expect([textOf(order({ source, data, type, language: 'de' })), textOf(order({ source, data, type, language: 'en', timeZone: 'America/New_York' }))]).toEqual(['05.01.2027 00:30 1.234,50\n', '4 Jan 2027 18:30 1,234.50\n'])
  })
})

describe('a process of its own', () => {
  const letter = (): FileOrder => order({ source: { way: 'template', kind: 'docx', words: wordsOf(readFileSync(join(TEMPLATES, 'claim.docx'))) }, data: { order: 'PO-1' }, type: { kind: 'unknown' } })

  test('it makes the same bytes as here, each time', async () => {
    const writer = createFileWriter()
    const list = order({ source: { way: 'rows', as: 'xlsx', name: 'Parts.xlsx' }, data: Array.from({ length: 300 }, (_, at) => ({ part: `A-${at}`, count: at })), type: listOf({ part: text, count: { kind: 'whole' } }) })
    const here = makeFile(list)
    const [one, two] = await Promise.all([writer.write(list), writer.write(list)])
    if (!here.ok || !one.ok || !two.ok) throw new Error('not made')
    expect([Buffer.from(one.bytes).toString('base64') === here.bytes, Buffer.compare(one.bytes, two.bytes)]).toEqual([true, 0])
  })

  test('what the engine refuses comes back as its sentence', async () => {
    const made = await createFileWriter().write(letter())
    expect(made).toEqual(makeFile(letter()) as never)
    expect(made).toMatchObject({ ok: false })
  })

  const ends = (answer: OwnProcessAnswer) => createFileWriter({ run: async () => answer }).write(letter())
  test('a file that takes too long or too much is not written, and a server without memory tries again later', async () => {
    expect(await ends({ ok: false, why: 'too_much' })).toMatchObject({ ok: false, message: expect.stringContaining('Give it less data') })
    expect(await ends({ ok: false, why: 'no_room' }).catch((error: unknown) => error)).toBeInstanceOf(NotNow)
    expect(ends({ ok: false, why: 'broken' })).rejects.toThrow('ended with an error')
  })

  test('a stop of the run ends it', async () => {
    const stop = new AbortController()
    const made = createFileWriter().write(letter(), stop.signal)
    stop.abort(new Error('The run was stopped.'))
    expect(made).rejects.toThrow('The run was stopped.')
  })
})

test.each([
  ['Letter', 'docx', 'Letter.docx'],
  ['Letter.docx', 'docx', 'Letter.docx'],
  ['Letter.DOCX', 'docx', 'Letter.docx'],
  ['Letter.docx', 'pdf', 'Letter.docx.pdf'],
  ['Version 1.5', 'md', 'Version 1.5.md'],
  ['  Claim   for\nMüller & Co. ', 'xlsx', 'Claim for Müller & Co.xlsx'],
  ['../../etc/passwd', 'txt', '..-..-etc-passwd.txt'],
  ['PO/2027:1 "late" <b>?*|', 'csv', 'PO-2027-1 -late- -b-.csv'],
  ['خطاب إلى المورد', 'docx', 'خطاب إلى المورد.docx'],
  ['仕入先への手紙', 'pptx', '仕入先への手紙.pptx'],
  ['', 'docx', null],
  [' . ', 'docx', null],
  ['///', 'docx', null],
  ['.docx', 'docx', null],
] as const)('%j as %s is called %j', (given, as, name) => {
  expect(nameOfFile(given, as)).toBe(name)
})

test('a name with 300 characters keeps its ending, and one with signs of two halves is not cut in the middle of one', () => {
  for (const sign of ['a', 'é', '😀']) {
    const name = nameOfFile(sign.repeat(300), 'docx')!
    expect([name.endsWith('.docx'), name.isWellFormed(), [...name].length <= 200]).toEqual([true, true, true])
  }
})
