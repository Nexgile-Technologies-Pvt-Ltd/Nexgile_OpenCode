/** Making one file, in the process and in one of its own, and what a file is called. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ExprType } from '@nexgile/agent-spec/expr'
import { wordsOf } from '@nexgile/agent-spec/files'
import type { WrittenBlock } from '@nexgile/agent-spec/schema'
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

describe('a page, a file of JSON and one of XML', () => {
  const PAGE = '<!DOCTYPE html>\n<html lang="en"><head><title>{{name}}</title></head><body><h1>{{name}}</h1><p>{{price}}</p><img src="{{front}}" alt="From the front"><script>show()</script></body></html>'
  const dot = 'data:image/png;base64,iVBORw0KGgo='
  const type = { kind: 'object', fields: { name: { type: text }, price: { type: { kind: 'money', currency: 'EUR' } }, front: { type: text } } } as unknown as ExprType
  const page = (change: Partial<FileOrder> = {}, html = {}): FileOrder => order({ source: { way: 'template', kind: 'html', words: PAGE, name: 'Shoe', ...html }, data: { name: 'Shoe </script>', price: '119.90', front: 'file-1' }, type, language: 'en', ...change })

  test('a page asks for its pictures first, and has them inside. What was taken out is counted', () => {
    expect(makeFile(page())).toEqual({ ok: false, message: expect.any(String), needs: ['file-1'] })
    const made = makeFile(page({ pictures: { 'file-1': dot } }))
    if (!made.ok) throw new Error(made.message)
    expect(made.holds).toEqual([{ what: 'script_out', count: 1 }])
    const html = Buffer.from(made.bytes, 'base64').toString()
    expect(html).toContain('<h1>Shoe &lt;/script&gt;</h1>')
    expect(html).toContain(dot)
    expect(html).not.toContain('show()')
    expect(textOf(page({ pictures: { 'file-1': dot } }, { html: { scripts: true } }))).toContain('<script>show()</script>')
    // another picture than the one that it asked for is none
    expect(makeFile(page({ pictures: { 'file-2': dot } }))).toMatchObject({ ok: false, message: expect.stringContaining('There is no picture “file-1” in this case') })
  })

  test('a text of the package has its links and its pictures, and one of a model has neither', () => {
    const source = { way: 'content', as: 'html', text: '# {{name}}\n\n[Our shop](https://shop.example.com)\n\n![Front]({{front}})', name: 'Shoe' } as const
    const ours = textOf(page({ source: { ...source, isOurs: true }, pictures: { 'file-1': dot } }))
    expect([ours.includes('<a href="https://shop.example.com">Our shop</a>'), ours.includes(dot)]).toEqual([true, true])
    const free = order({ source: { way: 'content', as: 'html', text: '{{free text}}', name: 'Note' }, data: { text: '# Hello\n\n[here](https://evil.example)\n\n![x](https://evil.example/a.png)\n\n<script>alert(1)</script>' }, type: { kind: 'object', fields: { text: { type: text } } } as unknown as ExprType })
    const theirs = textOf(free)
    expect(theirs).toContain('<h1>Hello</h1>')
    expect(theirs).toContain('&lt;script&gt;')
    expect(theirs).not.toMatch(/<(?:a|img|script)\b/)
  })

  test('the same pieces are a page and a text', () => {
    const source = { way: 'blocks' as const, blocks: [{ heading: '{{name}}' }, { figures: [{ label: 'Price', value: '{{price}}' }] }, { table: 'sizes', columns: [{ field: 'size', heading: 'Size' }] }, { picture: 'front', alt: 'From the front' }] as WrittenBlock[], name: 'Shoe', isOurs: true as const }
    const data = { name: 'Shoe', price: '119.90', front: 'file-1', sizes: [{ size: '41' }, { size: '42' }] }
    const withSizes = { kind: 'object', fields: { ...(type as unknown as { fields: object }).fields, sizes: { type: listOf({ size: text }) } } } as unknown as ExprType
    const html = textOf(page({ source: { ...source, as: 'html' }, data, type: withSizes, pictures: { 'file-1': dot } }))
    for (const part of ['<h1>Shoe</h1>', '<th scope="col">Size</th>', '<td>42</td>', `<img src="${dot}" alt="From the front">`]) expect(html).toContain(part)
    expect(textOf(page({ source: { ...source, as: 'txt' }, data, type: withSizes }))).toContain('From the front')
  })

  test('JSON has the order of its shape. What does not fit is no file, and people see what came', () => {
    const shape = { type: 'object', properties: { month: { type: 'string', format: 'date' }, total: { type: 'string', format: 'decimal' }, lines: { type: 'array', items: { type: 'object', properties: { sku: { type: 'string' } }, required: ['sku'] } } }, required: ['month', 'total', 'lines'] } as const
    const json = (data: Json, how = {}) => makeFile(order({ source: { way: 'value', as: 'json', shape: shape as never, how }, data }))
    const good = { lines: [{ sku: 'Schön </script>' }], total: '9007199254740993.10', month: '2026-12-01' }
    expect(textOf(order({ source: { way: 'value', as: 'json', shape: shape as never }, data: good }))).toBe('{\n  "month": "2026-12-01",\n  "total": "9007199254740993.10",\n  "lines": [\n    {\n      "sku": "Schön </script>"\n    }\n  ]\n}\n')
    expect(textOf(order({ source: { way: 'value', as: 'json', shape: shape as never, how: { amounts: 'number', layout: 'compact' } }, data: { ...good, lines: [] } }))).toBe('{"month":"2026-12-01","total":9007199254740993.10,"lines":[]}\n')
    const wrong = json({ month: '2026-12-01', total: null, lines: [{ sku: 'a' }, {}] })
    expect(wrong).toMatchObject({ ok: false, draft: { isCut: false, misfits: [{ place: 'total' }, { place: 'lines[1].sku' }] } })
    expect((wrong as { draft: { text: string } }).draft.text).toContain('"total": null')
    // of a whole result, what the shape does not name is left out. A model has made a mistake
    expect(json({ ...good, more: 1 }).ok).toBe(true)
    expect(json({ ...good, more: 1 }, { isExact: true })).toMatchObject({ ok: false, draft: { misfits: [{ place: 'more' }] } })
  })

  test('lines of JSON are counted, and a long draft has only its beginning', () => {
    const shape = { type: 'array', items: { type: 'object', properties: { text: { type: 'string', maxLength: 10 } } } } as const
    const lines = (data: Json) => makeFile(order({ source: { way: 'value', as: 'jsonl', shape: shape as never }, data }))
    expect(lines([{ text: 'a' }, { text: 'b' }])).toMatchObject({ ok: true, holds: [{ what: 'rows', count: 2 }] })
    expect(lines([])).toMatchObject({ ok: true, bytes: '', holds: [{ what: 'rows', count: 0 }] })
    const long = lines(Array.from({ length: 200 }, () => ({ text: 'x'.repeat(10_000) })))
    expect(long).toMatchObject({ ok: false, draft: { isCut: true } })
    const { draft } = long as { draft: { text: string; misfits: unknown[] } }
    expect([draft.text.length, draft.misfits.length]).toEqual([1_000_000, 50])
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
    await expect(ends({ ok: false, why: 'broken' })).rejects.toThrow('ended with an error')
  })

  test('a stop of the run ends it', async () => {
    const stop = new AbortController()
    const made = createFileWriter().write(letter(), stop.signal)
    stop.abort(new Error('The run was stopped.'))
    await expect(made).rejects.toThrow('The run was stopped.')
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
