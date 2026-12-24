import { describe, expect, it } from 'bun:test'
import { strToU8, zipSync } from 'fflate'
import { XlsxImportError } from '../xlsx-import.ts'
import { xlsxToMarkdown } from '../xlsx-markdown.ts'

/** A workbook with these sheets, as Excel lays one out. */
function workbook(sheets: Array<{ name: string; rows: string; state?: string }>, book = ''): Uint8Array {
  const parts: Record<string, Uint8Array> = {
    'xl/workbook.xml': strToU8(`<workbook>${book}<sheets>${sheets.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}"${s.state ? ` state="${s.state}"` : ''} r:id="r${i}"/>`).join('')}</sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<Relationships>${sheets.map((_, i) => `<Relationship Id="r${i}" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`),
    'xl/sharedStrings.xml': strToU8('<sst><si><t>商品</t></si><si><t>价格 | 元</t></si><si><t>库存</t></si><si><t>手机\n黑色</t></si></sst>'),
    'xl/styles.xml': strToU8('<styleSheet><numFmts><numFmt numFmtId="164" formatCode="&quot;¥&quot;#,##0.00"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="14"/><xf numFmtId="10"/></cellXfs></styleSheet>'),
  }
  sheets.forEach((s, i) => { parts[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(`<worksheet><sheetData>${s.rows}</sheetData></worksheet>`) })
  return zipSync(parts)
}

const HEADINGS = '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>'

describe('xlsxToMarkdown', () => {
  it('keeps each value in its column where a cell before it is empty', () => {
    const text = xlsxToMarkdown(workbook([{ name: '价目表', rows: `${HEADINGS}<row r="3"><c r="A3" t="s"><v>3</v></c><c r="C3"><v>5</v></c></row>` }]))
    expect(text).toBe(['## 价目表', '', '|  | A | B | C |', '| --- | --- | --- | --- |', '| 1 | 商品 | 价格 \\| 元 | 库存 |', '| 3 | 手机 / 黑色 |  | 5 |'].join('\n'))
  })

  it('reads a workbook with an empty sheet and one with headings alone', () => {
    const text = xlsxToMarkdown(workbook([{ name: 'Data', rows: HEADINGS }, { name: 'Sheet2', rows: '' }, { name: 'Old', rows: HEADINGS, state: 'hidden' }]))
    expect(text).toContain('| 1 | 商品 |')
    expect(text).toContain('## Sheet2\n\n(This sheet is empty.)')
    expect(text).toContain('## Old (hidden sheet)')
  })

  it('writes money, days and percentages as Excel shows them, and a formula without a result', () => {
    const text = xlsxToMarkdown(workbook([{ name: 'S', rows: '<row><c s="1"><v>1234.5</v></c><c s="2"><v>46380</v></c><c s="3"><v>0.125</v></c><c t="b"><v>1</v></c><c><f>SUM(A1:A2)</f></c><c t="e"><v>#DIV/0!</v></c><c><f>A1*2</f><v>2469</v></c></row>' }]))
    expect(text).toContain('| 1 | ¥1,234.50 | 2026-12-24 | 12.50% | TRUE | =SUM(A1:A2) | #DIV/0! | 2469 |')
  })

  it('refuses what is no workbook', () => {
    expect(() => xlsxToMarkdown(strToU8('PK no'))).toThrow(XlsxImportError)
    expect(() => xlsxToMarkdown(zipSync({ 'word/document.xml': strToU8('<w/>') }))).toThrow(XlsxImportError)
  })
})
