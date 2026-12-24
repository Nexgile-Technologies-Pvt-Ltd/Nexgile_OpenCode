import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import * as XLSX from 'xlsx'
import { officeToMarkdown, wordHtmlToMarkdown } from './office-markdown'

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
  it.each([['价目表.xlsx', 'xlsx'], ['价目表 old.XLS', 'biff8']] as const)('%s: a missing price leaves its place empty, and an empty sheet is no reason to refuse the file', async (name, type) => {
    const text = await officeToMarkdown(priceList(name, type))
    expect(text).toContain('|  | A | B | C |')
    expect(text).toContain('| 1 | 商品 | 价格 | 库存 |')
    expect(text).toContain('| 2 | 手机 |  | 5 |')
    expect(text).toContain('| 3 | 耳机 | 99.99 | 12 |')
    expect(text).toContain('## Sheet2')
  })

  it('refuses a file that is no Office file', async () => {
    const path = join(dir, 'broken.xlsx')
    writeFileSync(path, 'no workbook')
    await expect(officeToMarkdown(path)).rejects.toThrow('not an Excel workbook')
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
