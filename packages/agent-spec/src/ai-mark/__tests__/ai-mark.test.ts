import { describe, expect, test } from 'bun:test'
import { unzipSync, strFromU8, zlibSync } from 'fflate'
import { OfficeFile } from '../../file-templates/office-file.ts'
import { readTemplate, writeRows, writeText, type Written } from '../../file-templates/index.ts'
import { type AiMark, markOffice, markPdf, readMark } from '../index.ts'

const MARK: AiMark = { share: 'part', file: 'file-0a1b2c3d-0000-1111-2222-333344445555' }
const FOUND = { share: 'part', file: MARK.file } as const
const HOW = { timeZone: 'UTC' }
const bytesOf = (written: Written): Uint8Array => {
  if (!written.ok) throw new Error(written.message)
  return written.bytes
}
const LETTER = '# Your lamp\n\nWe are sorry that it came broken.'
const rows = { name: 'Lamps', rows: [{ lamp: 'Aurora' }], fields: [{ field: 'lamp', heading: 'Lamp', type: { kind: 'text' } as const }] }

describe('a file of an Office program', () => {
  test('says it in its properties, and is the same file besides', () => {
    const files = (mark?: AiMark) => ({
      docx: bytesOf(writeText('docx', LETTER, { ...HOW, mark })), pptx: bytesOf(writeText('pptx', LETTER, { ...HOW, mark })), xlsx: bytesOf(writeRows('xlsx', rows, { ...HOW, mark })),
    })
    const [plain, marked] = [files(), files(MARK)]
    for (const kind of ['docx', 'pptx', 'xlsx'] as const) {
      expect([kind, readMark(plain[kind])]).toEqual([kind, null])
      expect([kind, readMark(marked[kind])]).toEqual([kind, FOUND])
      const [before, after] = [unzipSync(plain[kind]), unzipSync(marked[kind])]
      expect(Object.keys(after).filter((name) => !(name in before))).toEqual(['docProps/custom.xml'])
      // the list of the kinds and the one of the parts name it, and nothing else is different
      expect(Object.keys(before).filter((name) => strFromU8(before[name]!) !== strFromU8(after[name]!)).sort()).toEqual(['[Content_Types].xml', '_rels/.rels'])
    }
    expect(files(MARK).docx).toEqual(marked.docx)
  })

  test('keeps the properties that its template has, with their numbers, and has each only once', () => {
    const template = OfficeFile.open(bytesOf(writeText('docx', LETTER, HOW)))!
    const own = (inside: string) => `<?xml version="1.0"?>\n<op:Properties xmlns:op="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="x">${inside}</op:Properties>`
    const property = (name: string, pid: number, value: string) => `<op:property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="${pid}" name="${name}"><vt:lpwstr>${value}</vt:lpwstr></op:property>`
    template.add('docProps/own.xml', own(property('Department', 7, 'Returns') + property('AgentFile', 9, 'nexgile-file:file-old') + property('DigitalSourceType', 3, 'x')), { type: 'custom-properties+xml', kind: 'custom-properties', of: '' })
    const marked = template.copy()
    markOffice(marked, MARK)
    const xml = marked.text('docProps/own.xml')
    expect(marked.has('docProps/custom.xml')).toBe(false)
    expect([...xml.matchAll(/pid="(\d+)" name="(\w+)"/g)].map(([, pid, name]) => [pid, name])).toEqual([['7', 'Department'], ['8', 'DigitalSourceType'], ['9', 'AISystemUsed'], ['10', 'AgentFile']])
    expect(xml.match(/<op:property /g)).toHaveLength(4)
    expect(readMark(marked.bytes())).toEqual(FOUND)
    // filled without words of a model: it says nothing of the file that the template was made of
    const plain = template.copy()
    markOffice(plain, undefined)
    expect(plain.text('docProps/own.xml')).not.toContain('file-old')
    expect(plain.text('docProps/own.xml')).toContain('Returns')
  })

  test('with a list of properties that is empty, in one tag', () => {
    const file = OfficeFile.open(bytesOf(writeText('docx', LETTER, HOW)))!
    file.add('docProps/custom.xml', '<Properties xmlns="p"/>', { type: 'custom-properties+xml', kind: 'custom-properties', of: '' })
    markOffice(file, MARK)
    expect(readMark(file.bytes())).toEqual(FOUND)
    expect(file.text('docProps/custom.xml')).toEndWith('</Properties>')
  })

  test('a letter that only tells of such marks has none', () => {
    expect(readMark(bytesOf(writeText('docx', 'See http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia and nexgile-file:file-1', HOW)))).toBeNull()
  })
})

test('a page of HTML says it in its head, from a text, a list and a template', () => {
  const template = (mark?: AiMark) => readTemplate('html', new TextEncoder().encode('<!doctype html><html lang="en"><head><title>Hello</title></head><body><p>{{ name }}</p></body></html>')).fill({ name: 'Olivia' }, { kind: 'object', fields: { name: { type: { kind: 'text' } } } }, { ...HOW, mark })
  for (const make of [(mark?: AiMark) => writeText('html', LETTER, { ...HOW, mark }, { name: 'Letter' }), (mark?: AiMark) => writeRows('html', rows, { ...HOW, mark }), template]) {
    const [plain, marked] = [bytesOf(make()), bytesOf(make({ ...MARK, share: 'all' }))]
    expect(readMark(plain)).toBeNull()
    expect(readMark(marked)).toEqual({ share: 'all', file: MARK.file })
    const head = /<head>[\s\S]*<\/head>/.exec(new TextDecoder().decode(marked))![0]
    expect(head).toContain('<meta name="ai-disclosure" content="ai-generated">')
    expect(new TextDecoder().decode(marked).replace(/\n<meta name="(?:ai-disclosure|DigitalSourceType|AISystemUsed|AgentFile)"[^>]*>/g, '')).toBe(new TextDecoder().decode(plain))
  }
})

test('a text, a table of CSV and data are what they are', () => {
  for (const as of ['md', 'txt'] as const) expect(writeText(as, LETTER, { ...HOW, mark: MARK })).toEqual(writeText(as, LETTER, HOW))
  expect(writeRows('csv', rows, { ...HOW, mark: MARK })).toEqual(writeRows('csv', rows, HOW))
})

describe('a PDF', () => {
  test('gets it behind its end, and stays what it was', () => {
    const plain = plainPdf()
    const marked = markPdf(plain, MARK)!
    expect(marked.subarray(0, plain.length)).toEqual(plain)
    expect([readMark(plain), readMark(marked)]).toEqual([null, FOUND])
    // a second mark takes the place of the first
    const again = markPdf(marked, { share: 'all', file: 'file-2' })!
    expect(readMark(again)).toEqual({ share: 'all', file: 'file-2' })
  })

  test('whose objects are packed, as newer programs write them', () => {
    const plain = packedPdf()
    const marked = markPdf(plain, MARK)!
    expect(readMark(marked)).toEqual(FOUND)
    const end = new TextDecoder('latin1').decode(marked.subarray(plain.length))
    expect(end).toContain('/Type/Catalog/Pages 2 0 R/Metadata 7 0 R>>')
    expect(end).toContain('/Type/XRef/Size 9/W[1 4 2]/Index[1 1 7 1 8 1]/Root 1 0 R/Prev ')
    expect(markPdf(marked, MARK)).not.toBeNull()
  })

  test('that is locked, broken or none at all gets nothing', () => {
    const plain = plainPdf()
    const locked = new TextEncoder().encode(new TextDecoder('latin1').decode(plain).replace('/Root 1 0 R', '/Root 1 0 R /Encrypt 9 0 R'))
    for (const bytes of [locked, plain.subarray(0, plain.length - 30), new TextEncoder().encode('This stands in for the PDF'), new Uint8Array()]) expect(markPdf(bytes, MARK)).toBeNull()
  })
})

test('an email says it in its head, and a picture as the IPTC has it', () => {
  const read = (words: string) => readMark(new TextEncoder().encode(words))
  expect(read('From: a@acme.test\r\nAI-Disclosure: mode=ai-originated\r\nSubject: Lamp\r\n\r\nHello')).toEqual({ share: 'part', file: null })
  expect(read('From: a@acme.test\r\nX-AI-Disclosure: mode=ai-originated\r\n\r\nHello')).toEqual({ share: 'part', file: null })
  expect(read('From: a@acme.test\r\nAI-Disclosure: mode=none\r\n\r\nHello')).toBeNull()
  expect(read('<x Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia"/>')).toEqual({ share: 'all', file: null })
  expect(read('<x Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/digitalCapture"/>')).toBeNull()
  // at the border of two pieces of a large file
  for (const before of [1024 * 1024 - 20, 1024 * 1024 * 2 - 3_000]) expect(read(`${' '.repeat(before)}http://cv.iptc.org/newscodes/digitalsourcetype/compositeSynthetic nexgile-file:file-7${' '.repeat(1024 * 1024 - 10)}`)).toEqual({ share: 'part', file: 'file-7' })
})

const latin = (words: string) => Uint8Array.from(words, (sign) => sign.charCodeAt(0))
const OBJECTS = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>']

/** A PDF of one empty page, as older programs write it. */
function plainPdf(): Uint8Array {
  let words = '%PDF-1.4\n'
  const starts = OBJECTS.map((object, nth) => {
    const at = words.length
    words += `${nth + 1} 0 obj\n${object}\nendobj\n`
    return at
  })
  const list = words.length
  return latin(`${words}xref\n0 4\n0000000000 65535 f \n${starts.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size 4/Root 1 0 R>>\nstartxref\n${list}\n%%EOF\n`)
}

/** A PDF of one empty page whose objects stand packed in another one, with a list that is packed too and written as the difference to the row above. */
function packedPdf(): Uint8Array {
  const objects = OBJECTS
  const starts = objects.map((_, nth) => objects.slice(0, nth).join(' ').length + (nth > 0 ? 1 : 0))
  const head = `${starts.map((at, nth) => `${nth + 1} ${at}`).join(' ')} `
  const packed = zlibSync(latin(head + objects.join(' ')))
  const parts: Uint8Array[] = [latin('%PDF-1.7\n')]
  const length = () => parts.reduce((sum, part) => sum + part.length, 0)
  const ofPacked = length()
  parts.push(latin(`5 0 obj\n<</Type/ObjStm/N 3/First ${head.length}/Filter/FlateDecode/Length ${packed.length}>>\nstream\n`), packed, latin('\nendstream\nendobj\n'))
  const list = length()
  const rows = [[0, 0, 255], [2, 5, 0], [2, 5, 1], [2, 5, 2], [0, 0, 0], [1, ofPacked, 0], [1, list, 0]].map(([kind, one, two]) => [kind!, one! >> 8, one! & 255, two!])
  const table = zlibSync(Uint8Array.from(rows.flatMap((row, nth) => [2, ...row.map((value, column) => (value - (nth > 0 ? rows[nth - 1]![column]! : 0) + 256) & 255)])))
  parts.push(latin(`6 0 obj\n<</Type/XRef/Size 7/W[1 2 1]/Root 1 0 R/Filter/FlateDecode/DecodeParms<</Predictor 12/Columns 4>>/Length ${table.length}>>\nstream\n`), table, latin(`\nendstream\nendobj\nstartxref\n${list}\n%%EOF\n`))
  return Uint8Array.from(parts.flatMap((part) => [...part]))
}
