/** Files of Office programs as PDFs (FIL-4), with the LibreOffice of this machine where there is one. */
import { describe, expect, test } from 'bun:test'
import { PDFiumLibrary } from '@hyzyla/pdfium'
import { OFFICE_COMMAND } from '../file-types.ts'
import { printPdf, withoutTime } from '../office-pdf.ts'
import { comment, commentHere, heading, p, run, table, wordFile } from '../testing/word-file.ts'

const latin1 = (text: string) => new Uint8Array(Buffer.from(text, 'latin1'))
const textOf = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1')

describe('the time in a PDF', () => {
  const made = (time: string, number: string, more = 'ä\u0000') =>
    latin1(`%PDF-1.7\n${more}\n<</Creator<FEFF>\n/CreationDate(D:${time})>>\ntrailer\n<</Size 118/Root 116 0 R\n/ID [ <${number}>\n<${number}> ]\n/DocChecksum /${number}\n>>\nstartxref\n42\n%%EOF\n`)

  test('goes, with the number that comes from it, and every byte stays at its place', () => {
    const one = made("20261228165623Z'", 'A1'.repeat(16))
    const other = made("20261228170000Z'", '0F'.repeat(16))
    expect(withoutTime(one)).toEqual(withoutTime(other))
    expect(withoutTime(one).length).toBe(one.length)
    expect(textOf(withoutTime(one))).toMatch(/^%PDF-1\.7\nä\u0000\n<<\/Creator<FEFF>\n {33,40}>>\ntrailer\n<<\/Size 118\/Root 116 0 R\n\/ID \[ <([0-9A-F]{32})>\n<\1> \]\n\/DocChecksum \/\1\n>>\nstartxref\n42\n%%EOF\n$/)
  })
  test('another PDF has another number', () => {
    const number = (bytes: Uint8Array) => /DocChecksum \/(\w+)/.exec(textOf(withoutTime(bytes)))![1]
    expect(number(made('1', 'A1'.repeat(16), 'one'))).not.toBe(number(made('1', 'A1'.repeat(16), 'two')))
    expect(number(made('1', 'A1'.repeat(16)))).not.toBe('A1'.repeat(16))
  })
})

describe.skipIf(Bun.which(OFFICE_COMMAND) === null)('LibreOffice', () => {
  const letter = wordFile({
    body: heading('Claim for order O-4711') + p(run('Dear Ms Olsson, ') + commentHere(1) + run('we count 大阪 and محمد.')) + table([['Part', 'Missing'], ['P-100', '2']]),
    parts: { comments: comment(1, 'Only for us: they always pay late') },
  })

  test('prints a letter, twice with the same bytes, with its fonts in it and the marks for a screen reader', async () => {
    const pdf = await printPdf(letter, 'docx')
    await Bun.sleep(1_100)
    expect(Buffer.compare(await printPdf(letter, 'docx'), pdf)).toBe(0)
    const said = textOf(pdf)
    expect(said).toStartWith('%PDF-1.')
    expect(said).toContain('/MarkInfo<</Marked true>>')
    // each font is in the file: whoever opens it needs none of them
    expect([...said.matchAll(/\/Type\/FontDescriptor/g)].length).toBeGreaterThan(0)
    expect([...said.matchAll(/\/FontFile2 /g)].length).toBe([...said.matchAll(/\/Type\/FontDescriptor/g)].length)
    expect(said).not.toContain('/Subtype/Text')
    // the table of the PDF still counts its bytes right, or no other program could open it
    const library = await PDFiumLibrary.init()
    const document = await library.loadDocument(pdf)
    expect(document.getPageCount()).toBe(1)
    const text = document.getPage(0).getText()
    for (const words of ['Claim for order O-4711', '大阪', 'P-100']) expect(text).toContain(words)
    expect(text).not.toContain('pay late')
    document.destroy()
    library.destroy()
  }, 60_000)

  test('says so when a file cannot be printed', async () => {
    // it would print the bytes of a file that it does not know
    for (const [bytes, kind] of [[latin1('PK no such file'), 'pptx'], [letter, 'xlsx'], [latin1('plain words'), 'docx']] as const) await expect(printPdf(bytes, kind)).rejects.toThrow('the file is not what its type says')
  }, 60_000)
})
