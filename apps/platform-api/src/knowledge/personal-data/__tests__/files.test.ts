/**
 * DSI-6.2: personal data in a file's own bytes (`scanFile`, `hideInFile`): texts keep their encoding, a page and Office
 * files keep their markup, and no part of a zip file holds a hidden value afterwards, not in links, comments, headers,
 * shared texts, stored results, charts, hidden sheets or an Office file inside the file. The Office files are read
 * again by the libraries that read uploads.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { read as readWorkbook, utils } from 'xlsx'
import { PERSONAL_DATA_KINDS, type PersonalDataKind } from '@nexgile/shared/personal-data'
import { encodeText, encodeUtf16 } from '@nexgile/file-readers/testing/encode-text'
import { excelFile, formula } from '@nexgile/file-readers/testing/excel-file'
import { change, p, run, table, wordFile } from '@nexgile/file-readers/testing/word-file'
import { decodeText } from '@nexgile/file-readers/encoding'
import { HideError, hideInFile, scanFile, withConverted } from '../file.ts'
import { decodeEntities, encodeEntities, readMarkup } from '../markup.ts'
import { cellAt } from '../workbook.ts'
import { ZipParts, ZipWriter } from '@nexgile/file-readers/zip-parts'

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const fixture = (name: string) => new Uint8Array(readFileSync(join(import.meta.dir, '../../../../../../packages/file-readers/src/__tests__/fixtures', name)))
const all = { kinds: PERSONAL_DATA_KINDS, leaveOut: [] }
const utf8 = (text: string) => new TextEncoder().encode(text)
const text = (bytes: Uint8Array) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)
const counts = (bytes: Uint8Array, type: string) => Object.fromEntries(scanFile(bytes, type)!.map((f) => [f.kind, f.count]))
/** Every part of a zip file as one text, by name; the parts of files inside it too. */
const partsOf = (bytes: Uint8Array): string =>
  Object.entries(unzipSync(bytes))
    .map(([name, part]) => (/\.(docx|xlsx|pptx)$/.test(name) ? partsOf(part) : `${name}\n${decodeEntities(strFromU8(part))}`))
    .join('\n')
/** The words of the fixtures' people, as they could be left somewhere. */
const VALUES = ['brandtner', 'Özkan', 'Meulen', "O'Malley", 'Dubreuil', 'Ramaswamy', 'web-post.net', 'DE5964', 'GB78NEXG', 'NL53NEXG', '4477009001', '900199', '900188', '1234567', '17.03.1984', '9252 3202']
const left = (bytes: Uint8Array) => VALUES.filter((v) => partsOf(bytes).toLowerCase().includes(v.toLowerCase()))

describe('texts', () => {
  const LINE = 'Köln: anna.brandtner@web-post.net\r\nEnd ü\r\n'
  const HIDDEN = 'Köln: [email address hidden]\r\nEnd ü\r\n'

  test('UTF-8 with and without its mark, UTF-16 both ways and one byte a character keep their bytes beside the value', () => {
    const utf16 = (s: string, little: boolean) => {
      const b = Buffer.from(`\ufeff${s}`, 'utf16le')
      return new Uint8Array(little ? b : b.swap16())
    }
    const latin1 = (s: string) => new Uint8Array(Buffer.from(s, 'latin1'))
    for (const encode of [utf8, (s: string) => utf8(`\ufeff${s}`), (s: string) => utf16(s, true), (s: string) => utf16(s, false), latin1]) {
      for (const type of ['text/plain', 'text/markdown']) {
        expect(counts(encode(LINE), type)).toEqual({ email: 1 })
        expect(hideInFile(encode(LINE), type, all)).toEqual({ bytes: encode(HIDDEN), hidden: { email: 1 } })
      }
    }
  })

  test('the files of old systems: a list is read in its encoding and written back in it; one with two bytes a character becomes UTF-8', () => {
    const list = 'Contact name;City;Note\nJiří Dvořák;Plzeň;Vrátit zboží do čtrnácti dnů\nŽofie Černá;Děčín;Peníze dostane zpět\nLukáš Šťastný;Zlín;Zákazník může volat ráno\n'
    const hidden = 'Contact name;City;Note\n[name hidden];Plzeň;Vrátit zboží do čtrnácti dnů\n[name hidden];Děčín;Peníze dostane zpět\n[name hidden];Zlín;Zákazník může volat ráno\n'
    const old = encodeText(list, 'windows-1250')
    expect(counts(old, 'text/csv')).toEqual({ person_name: 3 })
    expect(Buffer.compare(hideInFile(old, 'text/csv', all).bytes, encodeText(hidden, 'windows-1250'))).toBe(0)
    // the line ends of an old Mac, and UTF-16 without its mark
    const mac = (t: string) => encodeText(t.replaceAll('\n', '\r'), 'windows-1250')
    expect(Buffer.compare(hideInFile(mac(list), 'text/csv', all).bytes, mac(hidden))).toBe(0)
    expect(Buffer.compare(hideInFile(encodeUtf16(list, 'le'), 'text/csv', all).bytes, encodeUtf16(hidden, 'le'))).toBe(0)

    const japanese = 'ご注文の品は、お届けから30日以内であれば返品できます。連絡先: anna.brandtner@web-post.net\n'
    const page = `<meta charset="shift_jis"><p>${japanese}</p>`
    for (const [type, content] of [['text/plain', japanese], ['text/html', page]] as const) {
      const bytes = encodeText(content, 'shift_jis')
      expect(counts(bytes, type)).toEqual({ email: 1 })
      const out = hideInFile(bytes, type, all).bytes
      expect(text(out)).toBe(`\ufeff${content.replace('anna.brandtner@web-post.net', '[email address hidden]')}`)
      expect(decodeText(out, { isPage: type === 'text/html' }).text).toContain('返品できます')
    }
  })

  test('a CSV: a column is hidden or left out, the others and the line ends stay', () => {
    const csv = 'Id;Contact name;Amount\r\n1;Anna Brandtner;12,50\r\n2;Maja van der Meulen;8,00\r\n'
    expect(scanFile(utf8(csv), 'text/csv')).toEqual([expect.objectContaining({ kind: 'person_name', count: 2, columns: [expect.objectContaining({ table: 0, column: 1, heading: 'Contact name' })] })])
    expect(text(hideInFile(utf8(csv), 'text/csv', all).bytes)).toBe('Id;Contact name;Amount\r\n1;[name hidden];12,50\r\n2;[name hidden];8,00\r\n')
    expect(text(hideInFile(utf8(csv), 'text/csv', { kinds: [], leaveOut: ['0:1'] }).bytes)).toBe('Id;Contact name;Amount\r\n1;;12,50\r\n2;;8,00\r\n')
  })

  test('a value that is broken over a line end is hidden whole, with the line ends of Windows too', () => {
    const wrapped = 'Mrs Berg called from +43\r\n660 1234567 about the\r\nIBAN DE59 6474 3673\r\n4820 9907 88.\r\n'
    expect(counts(utf8(wrapped), 'text/plain')).toEqual({ phone: 1, iban: 1 })
    expect(text(hideInFile(utf8(wrapped), 'text/plain', all).bytes)).toBe('Mrs Berg called from [phone number hidden] about the\r\nIBAN [IBAN hidden].\r\n')
    // the lines of a CSV file are rows
    expect(scanFile(utf8('Note;Pieces\r\ncalled from;+43\r\n660 1234567;4\r\n'), 'text/csv')).toEqual([])
  })

  test('only the kinds asked for', () => {
    const both = utf8('anna.brandtner@web-post.net, DE59647436734820990788')
    expect(text(hideInFile(both, 'text/plain', { kinds: ['iban'], leaveOut: [] }).bytes)).toBe('anna.brandtner@web-post.net, [IBAN hidden]')
  })
})

describe('a page', () => {
  const html = `<!doctype html><HTML><head><title>List</title><script>var a = "anna.brandtner@web-post.net" // x < 1</script></head>
<body><!-- old: maja.meulen@web-post.net --><p class="a>b">Write to <b>anna</b>.brandtner&#64;web-post.net &amp; wait, 3 < 4</p>
<table><tr><th>Full name</th><th>City</th></tr><tr><td>Anna <i>Brandtner</i></td><td>K&ouml;ln</td></tr><tr><td>Maja van der Meulen</td><td>Bonn</td></tr></table>
<a href="mailto:anna.brandtner%40web-post.net" title="J&uuml;rgen">mail</a> <a href="tel:+447700900199">call</a></body></HTML>`

  test('a value over several tags, in entities, a comment, a script and an address goes; the other markup keeps its characters', () => {
    expect(counts(utf8(html), 'text/html')).toEqual({ person_name: 2, email: 3 })
    const out = text(hideInFile(utf8(html), 'text/html', all).bytes)
    for (const value of ['brandtner', 'Meulen', 'web-post', '900199']) expect(out.toLowerCase()).not.toContain(value.toLowerCase())
    expect(out).toContain('<p class="a>b">Write to <b>[email address hidden]</b> &amp; wait, 3 < 4</p>')
    expect(out).toContain('<td>[name hidden]<i></i></td><td>K&ouml;ln</td>')
    expect(out).toContain('<td>[name hidden]</td><td>Bonn</td>')
    expect(out).toContain('title="J&uuml;rgen"')
    expect(scanFile(utf8(out), 'text/html')).toEqual([])
  })

  test('a line end in the source of a page is a space: a value goes over it, and over the tags beside it', () => {
    const page = '<p>Mrs Berg called from <b>+43\n    660</b> 1234567 and\n    paid with 4006 7346\n    9252 3202.</p>\n<p>Berg +43</p>\n<p>660 1234567 pieces</p>'
    expect(counts(utf8(page), 'text/html')).toEqual({ phone: 1, card: 1 })
    const out = text(hideInFile(utf8(page), 'text/html', all).bytes)
    expect(out).toBe('<p>Mrs Berg called from <b>[phone number hidden]</b> and\n    paid with [card number hidden].</p>\n<p>Berg +43</p>\n<p>660 1234567 pieces</p>')
    expect(scanFile(utf8(out), 'text/html')).toEqual([])
  })

  test('a page without personal data is given back byte for byte; broken markup does not hang', () => {
    const plain = '<p>Köln &amp; 3 < 4</p><table><tr><td>a<td>b</table><br/><img src="a.png" alt=\'x "y"\'>'
    expect(text(hideInFile(utf8(plain), 'text/html', all).bytes)).toBe(plain)
    for (const broken of ['<', '<p', '<p class="', '<!--', '<![CDATA[x', '</', '<script>x', '<table><tr>', '</table></td>', '&#99999999;&#xZZ;&x', '']) expect(text(hideInFile(utf8(broken), 'text/html', all).bytes)).toBe(broken)
  })

  test('entities there and back', () => {
    expect(decodeEntities('&lt;a&gt; &amp;amp; &#64;&#x40; &quot;&nbsp;&unknown; &#0;')).toBe('<a> &amp; @@ "\u00a0&unknown; &#0;')
    expect(encodeEntities('<a href="x">&')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;')
    const tags: string[] = []
    readMarkup('<a b="x>y"/><c>1</c>', { tag: (t) => tags.push(`${t.closing ? '/' : ''}${t.name}${t.empty ? '/' : ''}`), text: () => undefined }, { ignoreCase: false, raw: new Set() })
    expect(tags).toEqual(['a/', 'c', '/c'])
  })
})

describe('Word and PowerPoint files', () => {
  test('the letter: values split over runs, a header, a comment, a link and a table; nothing is left in any part', () => {
    const letter = fixture('letter.docx')
    expect(counts(letter, DOCX)).toEqual({ person_name: 5, email: 6, phone: 1, birth_date: 1, iban: 1 })
    const out = hideInFile(letter, DOCX, all)
    expect(left(out.bytes)).toEqual([])
    expect(scanFile(out.bytes, DOCX)).toEqual([])
    const words = partsOf(out.bytes)
    // the order number, whose check digit is wrong, and the other column stay
    for (const kept of ['4006734692523203', '& friends', 'Late deliveries', 'paid', 'Status']) expect(words).toContain(kept)
    // the same parts, in a file that every reader of zip files opens
    expect(Object.keys(unzipSync(out.bytes)).sort()).toEqual(Object.keys(unzipSync(letter)).sort())
  })

  test('two paragraphs are two texts: a number at the end of one and at the start of the next is no value', () => {
    const letter = wordFile({ body: p(run('Mrs Berg called from +43')) + p(run('660 1234567 pieces')) })
    expect(scanFile(letter, DOCX)).toEqual([])
    const one = wordFile({ body: p(run('Mrs Berg called from +43 660 1234567')) })
    expect(counts(one, DOCX)).toEqual({ phone: 1 })
  })

  test('a number that Word keeps in one line, with its own spaces and hyphens, is found and hidden', () => {
    const hyphen = '<w:r><w:noBreakHyphen/></w:r>'
    const doc = wordFile({ body: p(`${run('SSN 536')}${hyphen}${run('90')}${hyphen}${run('4399')}`) + p(run('IBAN DE59\u00A06474\u00A03673\u00A04820\u00A09907\u00A088')) })
    expect(counts(doc, DOCX)).toEqual({ national_id: 1, iban: 1 })
    const out = hideInFile(doc, DOCX, all).bytes
    expect(scanFile(out, DOCX)).toEqual([])
    expect(partsOf(out)).not.toMatch(/536|4399|6474/)
  })

  test('the slides: a table, a text box and the speaker notes', () => {
    const slides = fixture('slides.pptx')
    expect(counts(slides, PPTX)).toEqual({ person_name: 5, email: 1, card: 1 })
    const out = hideInFile(slides, PPTX, all)
    expect(left(out.bytes)).toEqual([])
    expect(partsOf(out.bytes)).toContain('[card number hidden] pays the lunch')
  })

  test('tracked changes: the text as it was and as it is are both looked at, each on its own', () => {
    // no space between the old address and the new one, as Word writes a correction
    const doc = wordFile({ body: p(`${run('Write to ')}${change('del', 'anna.brandtner@web-post.net')}${change('ins', 'maja.meulen@web-post.net')}${run(' today')}`) + p('Nothing here') })
    expect(counts(doc, DOCX)).toEqual({ email: 2 })
    const out = hideInFile(doc, DOCX, all).bytes
    expect(left(out)).toEqual([])
    const words = strFromU8(unzipSync(out)['word/document.xml']!)
    expect(words).toContain('<w:delText xml:space="preserve">[email address hidden]</w:delText>')
    expect(words.match(/\[email address hidden\]/g)).toHaveLength(2)
    for (const kept of ['Write to ', ' today', 'Nothing here']) expect(words).toContain(kept)
    // one half changed: the address now and the one before are both gone, and an address nobody touched counts once
    const half = wordFile({ body: p(`${run('anna.brandtner@')}${change('del', 'web-post.net')}${change('ins', 'post-web.net')}`) + p(`${run('j.oezkan@web-post.net')}${change('ins', ' (new)')}`) })
    expect(counts(half, DOCX)).toEqual({ email: 3 })
    const parts = partsOf(hideInFile(half, DOCX, all).bytes)
    expect(parts).not.toContain('brandtner')
    expect(parts).not.toContain('oezkan')
    expect(parts).toContain('(new)')
  })

  test('a file inside the file is looked at and hidden the same way; an old embedded object cannot be hidden', () => {
    const inner = excelFile({ sheets: [{ name: 'S', rows: [['Full name', 'City'], ['Anna Brandtner', 'Bonn'], ['Maja van der Meulen', 'Köln']] }] })
    const outer = unzipSync(wordFile({ body: p('See the table') + table([['A', 'B'], ['1', '2']]) }))
    const withPart = (name: string, bytes: Uint8Array) => zipSync({ ...outer, [name]: bytes })
    const doc = withPart('word/embeddings/Microsoft_Excel_Sheet1.xlsx', inner)
    expect(counts(doc, DOCX)).toEqual({ person_name: 2 })
    const out = hideInFile(doc, DOCX, all).bytes
    expect(left(out)).toEqual([])
    const book = readWorkbook(unzipSync(out)['word/embeddings/Microsoft_Excel_Sheet1.xlsx']!)
    expect(utils.sheet_to_csv(book.Sheets.S!).trim()).toBe('Full name,City\n[name hidden],Bonn\n[name hidden],Köln')
    expect(() => hideInFile(withPart('word/embeddings/oleObject1.bin', utf8('x')), DOCX, all)).toThrow(HideError)
  })
})

describe('Excel files', () => {
  test('the customers: by sheet and column; hidden, every sheet still reads and no part holds a value', () => {
    const book = fixture('customers.xlsx')
    const found = scanFile(book, XLSX)!
    const column = (kind: PersonalDataKind) => found.find((f) => f.kind === kind)!.columns.map((c) => `${c.sheet}:${c.column}:${c.heading}:${c.matching}/${c.filled}`)
    expect(column('email')).toEqual(['Customers:2:E-Mail:5/5'])
    expect(column('iban')).toEqual(['Customers:3:IBAN:5/5'])
    expect(column('person_name')).toEqual(['Customers:1:Name:5/5', 'Old:0:Contact:1/1'])
    // order numbers whose check digits are wrong are no card numbers
    expect(found.map((f) => f.kind)).not.toContain('card')
    const out = hideInFile(book, XLSX, all)
    expect(left(out.bytes)).toEqual([])
    expect(out.hidden).toMatchObject({ iban: 5, email: 5, person_name: 6 })
    const before = readWorkbook(book)
    const after = readWorkbook(out.bytes)
    expect(after.SheetNames).toEqual(before.SheetNames)
    expect(utils.sheet_to_json(after.Sheets.Orders!)).toEqual(utils.sheet_to_json(before.Sheets.Orders!))
    expect(utils.sheet_to_csv(after.Sheets.Customers!)).toContain('[name hidden],[email address hidden],[IBAN hidden],[phone number hidden],Köln')
    // the formula stays: Excel works it out again from the hidden cells
    expect(partsOf(out.bytes)).toContain('<f>B3&", "&F3</f>')
  })

  test('a text two cells share goes from the hidden one only; a stored result that repeats a value goes', () => {
    const book = excelFile({
      sheets: [
        { name: 'People', rows: [['Full name', 'City'], ['Anna Brandtner', 'Bonn'], ['Maja van der Meulen', 'Köln'], ['Sinéad Tierney', 'Bonn']] },
        { name: 'Sum', rows: [['Total', formula('SUM(A2:A3)', 7)], ['Bonn', 5]] },
      ],
    })
    const out = readWorkbook(hideInFile(book, XLSX, all).bytes)
    expect(utils.sheet_to_csv(out.Sheets.People!).trim()).toBe('Full name,City\n[name hidden],Bonn\n[name hidden],Köln\n[name hidden],Bonn')
    expect(utils.sheet_to_csv(out.Sheets.Sum!).trim()).toBe('Total,7\nBonn,5')
    const emptied = readWorkbook(hideInFile(book, XLSX, { kinds: [], leaveOut: ['0:0'] }).bytes)
    expect(utils.sheet_to_csv(emptied.Sheets.People!).trim()).toBe('Full name,City\n,Bonn\n,Köln\n,Bonn')
  })

  test('the names of cells', () => {
    expect([cellAt('A1'), cellAt('BC12'), cellAt('XFD1048576')]).toEqual([{ column: 0, row: 0 }, { column: 54, row: 11 }, { column: 16_383, row: 1_048_575 }])
    for (const name of ['', '1', 'A', 'A0', 'XFE1', 'A1048577', 'a1']) expect(cellAt(name)).toBeNull()
  })
})

describe('types and zip files', () => {
  test('a PDF is not read by its bytes and cannot be hidden; what only the converted text shows is added', () => {
    for (const type of ['application/pdf', 'application/vnd.ms-visio.drawing.main+xml', 'application/vnd.jgraph.mxfile']) {
      expect(scanFile(utf8('%PDF-1.7'), type)).toBeNull()
      expect(() => hideInFile(utf8('%PDF-1.7'), type, all)).toThrow(HideError)
    }
    const f = (kind: PersonalDataKind, count: number) => ({ kind, count, columns: [], lines: [3] })
    expect(withConverted(null, [f('email', 2)])).toEqual([f('email', 2)])
    expect(withConverted([f('email', 1)], [f('email', 2), f('phone', 1)])).toEqual([f('email', 1), { ...f('phone', 1), lines: [] }])
  })

  test('parts are listed and read from the file directory, packed or stored; what is no zip file is refused', () => {
    const big = 'ä'.repeat(100_000)
    const zip = new ZipParts(zipSync({ 'a/b.txt': strToU8(big), 'stored.txt': [strToU8('as it is'), { level: 0 }], 'empty.txt': new Uint8Array(0) }))
    expect(zip.names).toEqual(['a/b.txt', 'stored.txt', 'empty.txt'])
    expect([zip.text('a/b.txt') === big, zip.text('stored.txt'), zip.text('empty.txt'), zip.has('nope')]).toEqual([true, 'as it is', '', false])
    // a letter of two bytes is not cut between two pieces
    let pieces = ''
    zip.eachText('a/b.txt', (piece) => (pieces += piece))
    expect(pieces === big).toBe(true)
    const out = new ZipWriter()
    out.addText('t.txt', (push) => push(big))
    out.add('p.bin', (push) => push(new Uint8Array([1, 2, 3])), { packed: true })
    const read = unzipSync(out.end())
    expect([strFromU8(read['t.txt']!) === big, [...read['p.bin']!]]).toEqual([true, [1, 2, 3]])
    for (const bad of [new Uint8Array(0), utf8('PK'), utf8('x'.repeat(500))]) expect(() => new ZipParts(bad)).toThrow(TypeError)
  })
})
