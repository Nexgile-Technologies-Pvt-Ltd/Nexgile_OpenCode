import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import * as XLSX from 'xlsx'
import { officeToMarkdown, OfficeTextError, wordHtmlToMarkdown } from './office-markdown'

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
    expect(text.split('\n## ')[0]).toBe('## Slide 1: Slide 3 title\n\n* Point A2\n* Point B2\n\n| Host | State |\n| --- | --- |\n|  | open |\n\n\nSpeaker notes: Say it slowly\n')
    expect(text).toContain('## Slide 2: Slide 1 title')
  })
})

describe('wordHtmlToMarkdown', () => {
  it('writes a table as a table, with merged and empty cells in their places', () => {
    const text = wordHtmlToMarkdown(
      '<h1>退款流程</h1><p>财务每天 02:00 导出。</p>'
      + '<table><tr><td><p>名称</p></td><td><p>门槛</p></td><td><p>金额</p></td></tr>'
      + '<tr><td rowspan="2"><p>满减</p></td><td></td><td><p>¥10.00</p><p>一次</p></td></tr>'
      + '<tr><td><p>a|b</p></td><td><ul><li>¥20.00</li></ul></td></tr></table><p>之后</p>',
    )
    expect(text.split('\n').filter(Boolean)).toEqual([
      '# 退款流程',
      '财务每天 02:00 导出。',
      '| 名称 | 门槛 | 金额 |',
      '| --- | --- | --- |',
      '| 满减 |  | ¥10.00 / 一次 |',
      '| 满减 | a\\|b | *   ¥20.00 |',
      '之后',
    ])
  })

  it('leaves a picture\'s bytes out and keeps its description', () => {
    expect(wordHtmlToMarkdown('<p>Before <img alt="Order page" src="data:image/png;base64,AAAA"> after</p>')).toBe('Before Order page after')
  })
})
