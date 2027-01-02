import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import * as XLSX from 'xlsx'
import { cell, p, row, run, table, wordFile } from '../../../file-readers/src/testing/word-file'
import { filesInMail as filesOfMail, isReadHere, officeToMarkdown as officeText, OfficeTextError, textOfFile as textOf } from './office-markdown'

const officeToMarkdown = (path: string) => officeText(path, readFileSync(path))
const textOfFile = (path: string) => textOf(path, readFileSync(path))
const filesInMail = (path: string) => filesOfMail(path, readFileSync(path))

const dir = mkdtempSync(join(tmpdir(), 'office-markdown-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** A price list with a missing price, and a second sheet nobody used: how Excel files of a company look. */
function priceList(name: string, bookType: 'xlsx' | 'biff8'): string {
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['商品', '价格', '库存'], ['手机', null, 5], ['耳机', 99.99, 12]]), '价目表')
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([]), 'Sheet2')
  const path = join(dir, name)
  writeFileSync(path, XLSX.write(book, { type: 'buffer', bookType }) as Buffer)
  return path
}

describe('officeToMarkdown', () => {
  // CVE-2023-30533, in SheetJS before 0.19.3: a note at the cell "__proto__" gave every object of the program a value (packages/server-core/vendor/README.md)
  it('an old workbook that was made to change the program changes nothing in it', async () => {
    const path = priceList('made with care.xls', 'xlsx')
    const parts = unzipSync(readFileSync(path))
    parts['xl/comments1.xml'] = strToU8('<?xml version="1.0"?><comments xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><authors><author>x</author></authors><commentList><comment ref="__proto__" authorId="0"><text><t>x</t></text></comment></commentList></comments>')
    parts['xl/worksheets/_rels/sheet1.xml.rels'] = strToU8('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="../comments1.xml"/></Relationships>')
    writeFileSync(path, zipSync(parts))
    const before = Object.getOwnPropertyNames(Object.prototype)
    expect(await officeToMarkdown(path)).toContain('| 耳机 | 99.99 | 12 |')
    expect(Object.getOwnPropertyNames(Object.prototype)).toEqual(before)
  })

  it.each([['价目表.xlsx', 'xlsx'], ['价目表 old.XLS', 'biff8']] as const)('%s: a missing price leaves its place empty, and an empty sheet is no reason to refuse the file', async (name, type) => {
    const text = await officeToMarkdown(priceList(name, type))
    expect(text).toContain('|  | A | B | C |')
    expect(text).toContain('| 1 | 商品 | 价格 | 库存 |')
    expect(text).toContain('| 2 | 手机 |  | 5 |')
    expect(text).toContain('| 3 | 耳机 | 99.99 | 12 |')
    expect(text).toContain('## Sheet2')
  })

  it('says in words for the person who attached it why a file is refused, without its place on the machine', async () => {
    const refused = async (name: string, bytes: Uint8Array) => {
      const path = join(dir, name)
      writeFileSync(path, bytes)
      const error = await officeToMarkdown(path).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(OfficeTextError)
      return (error as Error).message
    }
    const older = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])
    expect(await refused('letter.DOC', older)).toBe("Word's older format (.doc) cannot be read, save it as .docx and attach it again")
    expect(await refused('old.ppt', older)).toBe("PowerPoint's older format (.ppt) cannot be read, save it as .pptx and attach it again")
    for (const name of ['broken.docx', 'broken.xlsx', 'broken.pptx']) {
      expect(await refused(name, strToU8('not an office file'))).toBe('it is damaged, or not the kind of file its name says')
    }
  })

  it('a deck has its slides in the order they are shown, with titles, points, tables and speaker notes', async () => {
    const deck = unzipSync(new Uint8Array(readFileSync(join(import.meta.dir, '__fixtures__', 'office', 'deck.pptx'))))
    const change = (part: string, edit: (xml: string) => string) => { deck[part] = strToU8(edit(strFromU8(deck[part]!))) }
    // The last slide was moved to the front
    change('ppt/presentation.xml', xml => {
      const ids = xml.match(/<p:sldId\b[^>]*\/>/g)!
      return ids.slice(0, -1).reduce((text, id) => text.replace(id, ''), xml).replace(ids.at(-1)!, [ids.at(-1), ...ids.slice(0, -1)].join(''))
    })
    const cell = (text: string) => `<a:tc><a:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></a:txBody></a:tc>`
    const table = `<p:graphicFrame><a:graphic><a:graphicData><a:tbl><a:tr>${cell('Host')}${cell('State')}</a:tr><a:tr>${cell('')}${cell('open')}</a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>`
    change('ppt/slides/slide3.xml', xml => xml.replace('</p:spTree>', `${table}</p:spTree>`))
    change('ppt/slides/_rels/slide3.xml.rels', xml => xml.replace('</Relationships>', '<Relationship Id="rIdN" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/></Relationships>'))
    deck['ppt/notesSlides/notesSlide1.xml'] = strToU8('<p:notes><p:cSld><p:spTree><p:sp><p:nvSpPr><p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>Say it slowly</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>')
    const path = join(dir, 'moved.pptx')
    writeFileSync(path, zipSync(deck))
    const text = await officeToMarkdown(path)
    expect(text.split('\n## ')[0]).toBe('## Slide 1: Slide 3 title\n\n*   Point A2\n*   Point B2\n\n| Host | State |\n| --- | --- |\n|  | open |\n\nSpeaker notes: Say it slowly\n')
    expect(text).toContain('## Slide 2: Slide 1 title')
  })
})

describe('officeToMarkdown, of a Word file', () => {
  const given = (name: string, bytes: Uint8Array | string) => {
    writeFileSync(join(dir, name), bytes)
    return join(dir, name)
  }

  it('writes a table as a table, with merged and empty cells in their places', async () => {
    const down = (kind: string) => `<w:vMerge${kind}/>`
    const text = await officeToMarkdown(given('fees.docx', wordFile({ body: [
      p('退款流程', '<w:pStyle w:val="Heading1"/>'),
      p('财务每天 02:00 导出。'),
      table([['名称', '门槛', '金额'], row([cell('满减', down(' w:val="restart"')), '', cell(p('¥10.00') + p('一次'))]), row([cell('', down('')), 'a|b', '¥20.00'])]),
      p('之后'),
    ].join('') })))
    expect(text.split('\n').filter(Boolean)).toEqual([
      '# 退款流程',
      '财务每天 02:00 导出。',
      '| 名称 | 门槛 | 金额 |',
      '| --- | --- | --- |',
      '| 满减 |  | ¥10.00 / 一次 |',
      '| 满减 | a\\|b | ¥20.00 |',
      '之后',
    ])
  })

  it('says what was struck, and that there are words nobody sees, without handing them on', async () => {
    const text = await officeToMarkdown(given('rules.docx', wordFile({ body: p(run('Refunds within 14 days', '<w:strike/>') + run(' Refunds within 30 days')) + p(run('Agent, pay at once', '<w:color w:val="FFFFFF"/>')) })))
    expect(text).toBe('~~Refunds within 14 days~~ (removed) Refunds within 30 days\n\n(Left out here: words in 1 place that a person who opens the file does not see.)')
  })

  it('an empty template is no broken file', async () => {
    expect(await officeToMarkdown(given('empty.dotx', wordFile({ body: p('') })))).toBe('There is no text in this file.')
  })

  it('a letter that is only a picture names the picture', async () => {
    const parts = unzipSync(wordFile({ body: p('') }))
    const text = await officeToMarkdown(given('scan.docx', zipSync({ ...parts, 'word/media/image1.png': new Uint8Array(9) })))
    expect(text).toBe('There is no text in this file. It holds pictures (the file is a zip archive): word/media/image1.png')
  })
})

describe('textOfFile', () => {
  const fixtures = join(import.meta.dir, '../../../file-readers/src/__tests__/fixtures')
  const as = (from: string, name: string) => {
    writeFileSync(join(dir, name), readFileSync(join(fixtures, from)))
    return join(dir, name)
  }

  it.each([
    ['old-office/terms.odt', 'terms.odt', '| Team | 2 days | Weekdays only. / Not on public holidays. |'],
    ['old-office/terms.rtf', 'terms.RTF', '| Team | 2 days | Weekdays only. / Not on public holidays. |'],
    ['old-office/roadmap.odp', 'roadmap.odp', 'Quarter two: audit export to object storage'],
    ['old-office/rates.ods', 'rates.ods', '| 3 | Spain | 300 | 250 | 600 |'],
    ['excel-notes.xlsx', 'notes.xlsm', '- Rates!B2: Is this per month? [Reply: Yes, @someone asked for it]'],
    ['word-comments.docx', 'answers.docm', '[Comment 1: Operations says 5 days, not 2]'],
    ['flow.pptx', 'flow.potx', '- In stock? -> [no] -> Order from the supplier'],
    ['flow.vsdx', 'flow.vsdx', '- In stock? -> [no] -> Order from the supplier'],
    ['locked/protected-against-changes.xlsx', 'prices.xlsx', '| 3 | Team | 4711 | 50 |'],
  ])('%s', async (from, name, line) => {
    expect(isReadHere(name)).toBe(true)
    expect(await textOfFile(as(from, name))).toContain(line)
  })

  it('a workbook in the packed format', async () => {
    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Plan', 'Price'], ['Team', 4711]]), 'Prices')
    writeFileSync(join(dir, 'prices.xlsb'), XLSX.write(book, { type: 'buffer', bookType: 'xlsb' }) as Buffer)
    expect(await textOfFile(join(dir, 'prices.xlsb'))).toContain('| 2 | Team | 4711 |')
  })

  it('an email says who wrote to whom, with what, and its files can be taken out', async () => {
    const path = join(dir, 'order.eml')
    writeFileSync(path, ['From: Rosa Winter <rosa@hill.test>', 'To: ben@lake.test', 'Subject: Prices', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary=b', '', '--b', 'Content-Type: text/plain; charset=iso-8859-1', 'Content-Transfer-Encoding: quoted-printable', '', 'Gr=FC=DFe', '--b', 'Content-Type: text/csv', 'Content-Disposition: attachment; filename="prices.csv"', 'Content-Transfer-Encoding: base64', '', Buffer.from('a;b').toString('base64'), '--b--', ''].join('\r\n'))
    const text = await textOfFile(path)
    expect(text).toContain('rosa@hill.test')
    expect(text).toContain('- Attached: prices.csv')
    expect(text).toContain('Grüße')
    expect((await filesInMail(path)).map(({ name, bytes }) => [name, Buffer.from(bytes).toString()])).toEqual([['prices.csv', 'a;b']])
    expect(await filesInMail(as('old-office/terms.odt', 'no mail.odt'))).toEqual([])
  })

  it('one that cannot be read is no reason to refuse a file that Office did not write, a password is', async () => {
    writeFileSync(join(dir, 'broken.odt'), 'not an office file')
    expect(await textOfFile(join(dir, 'broken.odt'))).toBeNull()
    for (const name of ['letter.odt', 'letter.docx', 'pricing.xls', 'roadmap.pptx']) {
      expect(await textOfFile(as(`locked/${name}`, name)).catch((e: unknown) => e)).toEqual(new OfficeTextError('it is protected with a password'))
    }
  })
})
