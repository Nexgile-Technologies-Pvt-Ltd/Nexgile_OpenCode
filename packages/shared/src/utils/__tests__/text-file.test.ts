import { describe, expect, it } from 'bun:test'
import { formLabel, missingCharacters, readTextBytes, writeTextBytes } from '../text-file.ts'

const bytes = (...values: Array<string | number[]>) => Buffer.concat(values.map(v => (typeof v === 'string' ? Buffer.from(v, 'utf-8') : Buffer.from(v))))

/** What an editor does: read, add a line, save. The bytes of the file must still begin with what was there. */
function addLine(file: Buffer, line: string): Buffer {
  const read = readTextBytes(file)!
  expect(read.exact).toBe(true)
  expect(writeTextBytes(read.text, read.form)).toEqual(file)
  return writeTextBytes(read.text + line, read.form)
}

describe('a text file keeps the character set it is in', () => {
  it('Windows-1252', () => {
    const file = bytes('greeting=Gr', [0xfc, 0xdf], 'e\nprice=5 ', [0x80], '\n')
    const read = readTextBytes(file)!
    expect(read.text).toBe('greeting=Grüße\nprice=5 €\n')
    expect(formLabel(read.form)).toBe('Windows-1252')
    expect(addLine(file, 'more=ä\n')).toEqual(bytes([...file], 'more=', [0xe4], '\n'))
    expect(missingCharacters('ein 日本 und → und ü', read.form)).toEqual(['日', '本', '→'])
    expect(missingCharacters('ein €', read.form)).toEqual([])
  })

  it('UTF-8 with a byte order mark, and UTF-16 with one', () => {
    const marked = bytes([0xef, 0xbb, 0xbf], 'eins äöü\r\n')
    expect(readTextBytes(marked)!.text).toBe('eins äöü\r\n')
    expect(formLabel(readTextBytes(marked)!.form)).toBe('UTF-8 with BOM')
    expect(addLine(marked, 'zwei\r\n')).toEqual(bytes([...marked], 'zwei\r\n'))

    const wide = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('STRINGTABLE\r\n', 'utf16le')])
    expect(formLabel(readTextBytes(wide)!.form)).toBe('UTF-16')
    expect(addLine(wide, 'ID 日\r\n')).toEqual(Buffer.concat([wide, Buffer.from('ID 日\r\n', 'utf16le')]))
    const big = Buffer.from([0xfe, 0xff, 0x00, 0x61, 0x00, 0x0a])
    expect(addLine(big, 'b')).toEqual(Buffer.concat([big, Buffer.from([0x00, 0x62])]))
  })

  it('Shift JIS and GB18030', () => {
    // これはテストです。
    const japanese = Buffer.from('82b182ea82cd83658358836782c582b781420a', 'hex')
    expect(readTextBytes(japanese)!.text).toBe('これはテストです。\n')
    expect(addLine(japanese, 'テ')).toEqual(Buffer.concat([japanese, Buffer.from('8365', 'hex')]))
    expect(missingCharacters('テ €', readTextBytes(japanese)!.form)).toEqual(['€'])
    // 中国的软件工程师，这是一个测试。
    const chinese = Buffer.from('d6d0b9fab5c4c8edbcfeb9a4b3cca6a3acd5e2cac7d2bbb8f6b2e2cad4a1a30a'.replace('b3cca6', 'b3cccaa6'), 'hex')
    const read = readTextBytes(chinese)!
    expect(formLabel(read.form)).toBe('GB18030 (Chinese)')
    expect(addLine(chinese, '中')).toEqual(Buffer.concat([chinese, Buffer.from('d6d0', 'hex')]))
    expect(missingCharacters('ü 中 😀', read.form)).toEqual([])
  })

  it('says when a file cannot come back as it was, and when it is no text', () => {
    const broken = bytes('Prüfung der Größe über alles ', [0xc3], ' Ende\n')
    expect(readTextBytes(broken)).toMatchObject({ exact: false, form: { charset: 'utf-8' } })
    expect(readTextBytes(Buffer.from([0x50, 0x4b, 0x00, 0x01, 0xff]))).toBeNull()
    expect(readTextBytes(Buffer.alloc(0))).toEqual({ text: '', form: { charset: 'utf-8', mark: false }, exact: true })
  })
})
