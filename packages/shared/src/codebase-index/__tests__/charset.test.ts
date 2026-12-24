import { describe, expect, it } from 'bun:test'
import { charsetLabel, CHARSETS, CODE_PAGES, decodeSource, isCodePage, type CodePage } from '../charset.ts'

const latin = (text: string): Uint8Array => Uint8Array.from(text, c => ({ '€': 0x80, '„': 0x84, '“': 0x93, '’': 0x92, '–': 0x96 })[c] ?? c.charCodeAt(0))
const utf16 = (text: string, big = false, mark = false): Uint8Array => {
  const bytes = Buffer.from(`${mark ? '\ufeff' : ''}${text}`, 'utf16le')
  return big ? bytes.swap16() : bytes
}
const bytes = (...parts: Array<string | number[] | Uint8Array>): Uint8Array => Buffer.concat(parts.map(p => (typeof p === 'string' ? Buffer.from(p) : Buffer.from(p))))
const java = `/** Rechnet die Größe der Fläche aus. */\nclass Flaeche {\n  int groesse(int a, int b) { return a * b; } // Größe in m²\n}\n`

describe('the character set of a source file (CIX-9)', () => {
  it('reads UTF-8 with and without a mark, and leaves the mark out', () => {
    expect(decodeSource(Buffer.from(java))).toEqual({ text: java, charset: 'utf-8' })
    expect(decodeSource(bytes([0xef, 0xbb, 0xbf], java))).toEqual({ text: java, charset: 'utf-8' })
    expect(decodeSource(new Uint8Array())).toEqual({ text: '', charset: 'utf-8' })
    expect(decodeSource(Buffer.from('a'))).toEqual({ text: 'a', charset: 'utf-8' })
    expect(decodeSource(Buffer.from('// 計算 🚀 مرحبا\n'))?.charset).toBe('utf-8')
  })

  it('reads UTF-16 of both orders with and without a mark; with an odd byte at its end only with one', () => {
    for (const big of [false, true]) {
      const charset = big ? 'utf-16be' : 'utf-16le'
      expect(decodeSource(utf16(java, big, true))).toEqual({ text: java, charset })
      expect(decodeSource(utf16(java, big))).toEqual({ text: java, charset })
      expect(decodeSource(utf16('x\n', big))).toEqual({ text: 'x\n', charset })
      expect(decodeSource(bytes(utf16(java, big, true), [0]))?.text).toBe(java)
      expect(decodeSource(bytes(utf16(java, big), [0]))).toBeNull()
    }
    // a program with comments in Japanese: only its own words have the zero bytes
    const japanese = '// 保険料を計算する。契約の日付が変わったときはもう一度計算する。\nint premium(int base) { return base * 2; }\n'.repeat(20)
    expect(decodeSource(utf16(japanese))).toEqual({ text: japanese, charset: 'utf-16le' })
    expect(decodeSource(utf16(`\ufeff${'日本語'.repeat(40)}`))?.charset).toBe('utf-16le')
  })

  it('reads Windows-1252 and names ISO 8859-1 only where Windows has no character', () => {
    expect(decodeSource(latin(java))).toEqual({ text: java, charset: 'windows-1252' })
    expect(decodeSource(latin('// Größe'))).toEqual({ text: '// Größe', charset: 'windows-1252' })
    expect(decodeSource(latin('// Größe – „groß“, 5 €, it’s\n'))).toEqual({ text: '// Größe – „groß“, 5 €, it’s\n', charset: 'windows-1252' })
    expect(decodeSource(latin('// Größe \u0081\n'))?.charset).toBe('iso-8859-1')
    // capital umlauts are three half-width kana in Shift JIS
    expect(decodeSource(latin("s = 'ÄÖÜ'\n"))).toEqual({ text: "s = 'ÄÖÜ'\n", charset: 'windows-1252' })
    expect(decodeSource(latin('// don’t change this\n'))?.charset).toBe('windows-1252')
    // one long line and no end
    expect(decodeSource(latin(`var a = "${'Größe '.repeat(2_000)}"`))?.charset).toBe('windows-1252')
  })

  it('reads Shift JIS by its kana', () => {
    // 保険料を計算する (premium is worked out), then ﾃﾞｰﾀ in half-width kana
    const line = [0x95, 0xdb, 0x8c, 0xaf, 0x97, 0xbf, 0x82, 0xf0, 0x8c, 0x76, 0x8e, 0x5a, 0x82, 0xb7, 0x82, 0xe9]
    expect(decodeSource(bytes('// ', line, '\nint premium;\n'))).toEqual({ text: '// 保険料を計算する\nint premium;\n', charset: 'shift_jis' })
    // Full-width spaces and small kana end in 0x40, the space of EBCDIC
    const indented = [0x81, 0x40, 0x83, 0x74, 0x83, 0x40, 0x83, 0x43, 0x83, 0x8b, 0x81, 0x40, 0x92, 0x78, 0x89, 0x84]
    expect(decodeSource(bytes(indented, '\r\n', indented, '\r\n'))).toEqual({ text: '　ファイル　遅延\r\n'.repeat(2), charset: 'shift_jis' })
    expect(decodeSource(bytes('* ', [0xc3, 0xde, 0xb0, 0xc0, 0xc3, 0xde, 0xb0, 0xc0], '\n'))).toEqual({ text: '* ﾃﾞｰﾀﾃﾞｰﾀ\n', charset: 'shift_jis' })
  })

  it('reads GB18030, GBK and GB2312 by the characters that Chinese uses most', () => {
    const gbk = (hex: string) => Uint8Array.from(Buffer.from(hex.replaceAll(' ', ''), 'hex'))
    // 订单超时 (order timeout), whose bytes are all half-width kana too, in a comment and as the whole file
    expect(decodeSource(gbk('b6a9b5a5b3accab1'))).toEqual({ text: '订单超时', charset: 'gb18030' })
    expect(decodeSource(bytes('// ', [0xb6, 0xa9, 0xb5, 0xa5], '\nint a;\n'))).toEqual({ text: '// 订单\nint a;\n', charset: 'gb18030' })
    // 取消超时未付款的订单，释放库存。(cancel unpaid orders after the time, give the stock back), with signs of its own
    const line = gbk('c8a1cffbb3accab1ceb4b8b6bfeeb5c4b6a9b5a5a3accacdb7c5bfe2b4e6a1a3')
    expect(decodeSource(bytes('/** ', [...line], ' */\npublic void cancelTimeOutOrder() {}\n'))).toEqual({
      text: '/** 取消超时未付款的订单，释放库存。 */\npublic void cancelTimeOutOrder() {}\n',
      charset: 'gb18030',
    })
    // 产品分类名称 (name of the product's class) twice: no character of the second half of the common ones
    expect(decodeSource(gbk('b2fac6b7b7d6c0e0c3fbb3c62c20b8b8b7d6c0e0c3fbb3c6'))?.text).toBe('产品分类名称, 父分类名称')
    // 镕 is in GBK and not in GB2312, and 㐂 has four bytes in GB18030
    expect(decodeSource(bytes('// ', [...gbk('d6ece946bbf9b5c4b6a9b5a5b1edbcc7c2bc8139ef31')], '\n'))).toEqual({ text: '// 朱镕基的订单表记录㐂\n', charset: 'gb18030' })
  })

  it('takes no other language for Chinese', () => {
    // Korean (EUC-KR: orders that nobody pays are cancelled after an hour), Russian (KOI8-R: отмена заказа), Japanese (EUC-JP: 注文をキャンセルする)
    for (const hex of [
      'c1d6b9aec0bb20c3ebbcd2c7cfb0ed20c0e7b0edb8a620b5b9b7c1c1d8b4d92e20b0e1c1a6c7cfc1f620becac0ba20c1d6b9aec0ba20c7d120bdc3b0a320c8c4bfa120c0dab5bfc0b8b7ce20c3ebbcd2b5c8b4d9',
      'cfd4cdc5cec120dac1cbc1dac1',
      'c3edcab8a4f2a5ada5e3a5f3a5bba5eba4b9a4eb',
    ]) expect({ hex, charset: decodeSource(bytes('// ', [...Buffer.from(hex, 'hex')], '\n'))?.charset }).not.toEqual({ hex, charset: 'gb18030' })
    for (const words of ['ÄÖÜ äöü ß', 'créée à l’été, où « ça » va', 'ÅÄÖ åäö', '§ 5 Abs. 2, 20 °C, ½']) expect(decodeSource(latin(`// ${words}\n`))?.charset).toBe('windows-1252')
  })

  it('reads UTF-8 with a broken byte as UTF-8, as before', () => {
    const cut = bytes('// Größe, Fläche, Höhe, Länge ', [0xc3], '\nint a;\n')
    expect(decodeSource(cut)).toEqual({ text: '// Größe, Fläche, Höhe, Länge \ufffd\nint a;\n', charset: 'utf-8' })
  })

  it('knows binary files, also those that look like UTF-16', () => {
    const numbers = (width: 2 | 4, count: number, of: (i: number) => number): Uint8Array => {
      const out = Buffer.alloc(count * width)
      for (let i = 0; i < count; i++) width === 2 ? out.writeUInt16LE(of(i), i * width) : out.writeUInt32LE(of(i), i * width)
      return out
    }
    expect(decodeSource(numbers(2, 4_000, i => i % 24))).toBeNull()
    expect(decodeSource(numbers(2, 4_000, i => 32 + (i % 90)))).toBeNull()
    expect(decodeSource(numbers(4, 1_000, i => i))).toBeNull()
    expect(decodeSource(bytes([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeNull()
    expect(decodeSource(bytes('text with one zero byte', [0], 'in it'))).toBeNull()
    // the mark of UTF-32, and pairs that UTF-16 does not have
    expect(decodeSource(bytes([0xff, 0xfe, 0, 0], [0x41, 0, 0, 0].concat([0x42, 0, 0, 0])))).toBeNull()
    expect(decodeSource(bytes([0, 0xd8, 0, 0xd8, 0x61, 0, 0x62, 0, 0x63, 0, 0x64, 0]))).toBeNull()
    // compressed bytes without a zero byte
    let seed = 7
    expect(decodeSource(Uint8Array.from({ length: 6_000 }, () => 1 + ((seed = (seed * 48_271) % 2_147_483_647) % 255)))).toBeNull()
  })

  describe('EBCDIC', () => {
    /** The text in `page`, with the page's end of a line. */
    const mainframe = (text: string, page: CodePage, end = 0x15): Uint8Array => {
      const back = new Map<string, number>()
      for (let byte = 0x40; byte < 0xff; byte++) back.set(decodeSource(bytes([byte], new Array(60).fill(0x81)), page)!.text[0]!, byte)
      return Uint8Array.from(text, c => (c === '\n' ? end : back.get(c)!))
    }
    const cobol = '       IDENTIFICATION DIVISION.\n       PROGRAM-ID. PREMIUM.\n      * Größe des Vertrags [neu] {alt}\n'

    it('is read in the page of the repository only', () => {
      for (const page of CODE_PAGES) expect(decodeSource(mainframe(cobol, page), page)).toEqual({ text: cobol, charset: page })
      expect(decodeSource(mainframe(cobol, 'ibm1047', 0x25), 'ibm1047')?.text).toBe(cobol)
      expect(decodeSource(mainframe(cobol, 'ibm273'))).toBeNull()
      // the wrong page shows other signs, but text
      expect(decodeSource(mainframe(cobol, 'ibm273'), 'ibm037')?.text).toContain('Gr¦~e des Vertrags')
    })

    it('has the characters of each country where IBM has them', () => {
      const word = [0xc7, 0x99, 0x6a, 0xa1, 0x85]
      expect(decodeSource(bytes(word, new Array(60).fill(0x40)), 'ibm273')?.text.trim()).toBe('Größe')
      expect(decodeSource(bytes([0x9f], new Array(60).fill(0x40)), 'ibm273')?.text.trim()).toBe('¤')
      expect(decodeSource(bytes([0x9f], new Array(60).fill(0x40)), 'ibm1141')?.text.trim()).toBe('€')
      expect(decodeSource(bytes([0x5a, 0x81], new Array(60).fill(0x40)), 'ibm1143')?.text.trim()).toBe('€a')
      expect(decodeSource(bytes([0xad, 0xbd], new Array(60).fill(0x40)), 'ibm1047')?.text.trim()).toBe('[]')
    })

    it('cuts records of 80 characters into lines when the file has no ends of lines', () => {
      const records = ['       IDENTIFICATION DIVISION.', '       PROGRAM-ID. PREMIUM.', '       PROCEDURE DIVISION.'].map(r => r.padEnd(80)).join('')
      expect(decodeSource(mainframe(records, 'ibm037'), 'ibm037')?.text.split('\n')).toEqual(['       IDENTIFICATION DIVISION.', '       PROGRAM-ID. PREMIUM.', '       PROCEDURE DIVISION.'])
      expect(decodeSource(mainframe(records.slice(0, 200), 'ibm037'), 'ibm037')?.text).toBe(records.slice(0, 200))
    })

    it('is not guessed for such records either, where three characters of four are spaces', () => {
      const records = ['       IDENTIFICATION DIVISION.', '       PROGRAM-ID. PREMIUM.', '      ******************************', '           MOVE A TO B.', '           GOBACK.'].map(r => r.padEnd(80)).join('')
      for (const page of CODE_PAGES) expect(decodeSource(mainframe(records.repeat(9), page))).toBeNull()
    })

    it('leaves the other files of the repository as they are', () => {
      for (const page of CODE_PAGES) {
        expect(decodeSource(Buffer.from(java), page)?.charset).toBe('utf-8')
        expect(decodeSource(latin(java), page)).toEqual({ text: java, charset: 'windows-1252' })
        expect(decodeSource(utf16(java), page)?.charset).toBe('utf-16le')
      }
      // packed numbers of a data file
      expect(decodeSource(Uint8Array.from({ length: 4_000 }, (_, i) => (i % 4 === 3 ? 0x1c : i % 2 ? 0x40 : 0xf1)), 'ibm037')).toBeNull()
    })
  })

  it('names each set', () => {
    expect([...CHARSETS, ...CODE_PAGES].map(charsetLabel)).toEqual([
      'UTF-8', 'UTF-16', 'UTF-16 (big-endian)', 'Windows-1252', 'ISO 8859-1', 'Shift JIS', 'GB18030 (Chinese)',
      ...CODE_PAGES.map(page => `EBCDIC (IBM-${page.slice(3)})`),
    ])
    expect([isCodePage('ibm273'), isCodePage('IBM273'), isCodePage(''), isCodePage(undefined), isCodePage('utf-8')]).toEqual([true, false, false, false, false])
  })
})
