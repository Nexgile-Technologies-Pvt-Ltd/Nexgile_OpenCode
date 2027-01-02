/**
 * Fonts that hold signs in place of letters: who makes a list of prices in Word writes a tick as "ü" in Wingdings. What a person sees is what Specs and an
 * agent read, in each kind of file that has fonts.
 */
import { describe, expect, test } from 'bun:test'
import { convertDocx } from '../docx.ts'
import { openPdf } from '../pdf.ts'
import { convertPptx } from '../pptx.ts'
import { eachRowOfWorkbook } from '../table-rows.ts'
import { convertXlsx } from '../xlsx.ts'
import { type CellXml, type ExcelParts, excelFile } from '../testing/excel-file.ts'
import { paragraph, points, powerPointFile, run as slideRun, table as slideTable, type MadeDeck } from '../testing/powerpoint-file.ts'
import { beside, type Piece, signsPdf } from '../testing/signs-pdf.ts'
import { p, run, table, type WordParts, wordFile } from '../testing/word-file.ts'

const numberOf = (letter: string): string => String.fromCharCode(0xf000 + letter.charCodeAt(0))

describe('Word', () => {
  const read = async (parts: WordParts | string) => (await convertDocx(wordFile(typeof parts === 'string' ? { body: parts } : parts))).markdown
  const inFont = (font: string, text: string) => run(text, `<w:rFonts w:ascii="${font}" w:hAnsi="${font}"/>`)
  const sign = (font: string, letter: string) => `<w:r><w:sym w:font="${font}" w:char="${numberOf(letter).charCodeAt(0).toString(16).toUpperCase()}"/></w:r>`

  test('a sign from the window "Symbol", a letter in the font, and a number of the font', async () => {
    expect(await read(p(`${sign('Wingdings', 'þ')}${run(' Express ')}${inFont('Wingdings', '¨')}${run(' Standard ')}${inFont('Wingdings', numberOf('ü'))}`))).toBe('☑ Express ☐ Standard ✓')
    expect(await read(p(`${run('5 ')}${sign('Symbol', 'm')}${run('m ')}${inFont('Symbol', '£')}${run(' 7')}`))).toBe('5 μm ≤ 7')
    expect(await read(p(`${run('Thank you ')}${sign('Wingdings', 'J')}`))).toBe('Thank you ☺')
  })

  test('in a table, where the whole answer is a tick', async () => {
    const [yes, no] = [inFont('Wingdings', 'ü'), inFont('Wingdings', 'û')].map((one) => p(one))
    expect(await read(table([['Part', 'Basic', 'Premium'], ['Support at night', no!, yes!]]))).toContain('| Support at night | ✗ | ✓ |')
  })

  test('a letter in any other font, and a sentence in this one, are words', async () => {
    expect(await read(p(`${inFont('Arial', 'ü')}${run('ber')}`))).toBe('über')
    expect(await read(p(inFont('Wingdings', 'Please call the office')))).toBe('Please call the office')
  })

  test('the font of a style counts, and the one of the run itself more', async () => {
    const styles = '<w:style w:type="character" w:styleId="Tick"><w:name w:val="Tick"/><w:rPr><w:rFonts w:ascii="Wingdings 2" w:hAnsi="Wingdings 2"/></w:rPr></w:style>'
    const body = p(`${run('P', '<w:rStyle w:val="Tick"/>')}${run(' done, ')}${run('P', '<w:rStyle w:val="Tick"/><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/>')}`)
    expect(await read({ body, parts: { styles } })).toBe('✓ done, P')
  })

  test('a bullet that says yes or no stands in front of its line, and any other is a point', async () => {
    const level = (at: number, font: string, letter: string) => `<w:lvl w:ilvl="${at}"><w:numFmt w:val="bullet"/><w:lvlText w:val="${letter}"/><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}"/></w:rPr></w:lvl>`
    const numbering = `<w:abstractNum w:abstractNumId="0">${level(0, 'Wingdings', numberOf('ü'))}${level(1, 'Symbol', numberOf('·'))}${level(2, 'Arial', '☐')}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>`
    const item = (text: string, at: number) => p(text, `<w:numPr><w:ilvl w:val="${at}"/><w:numId w:val="1"/></w:numPr>`)
    const markdown = await read({ body: item('Keys handed over', 0) + item('two of them', 1) + item('Alarm explained', 2), parts: { numbering } })
    expect(markdown.split('\n').map((line) => line.trim())).toEqual(['*   ✓ Keys handed over', '*   two of them', '*   ☐ Alarm explained'])
  })
})

describe('Excel', () => {
  const FONTS = ['Calibri', 'Wingdings', 'Wingdings 2', 'Arial']
  /** `s="1"` is a cell in Wingdings, `s="2"` one in Wingdings 2. `s="4"` is a white one in Wingdings. */
  const styles = `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;ü&quot;;&quot;û&quot;;&quot;û&quot;"/></numFmts>
    <fonts count="5">${FONTS.map((name) => `<font><sz val="11"/><name val="${name}"/></font>`).join('')}<font><sz val="11"/><color rgb="FFFFFFFF"/><name val="Wingdings"/></font></fonts>
    <fills count="1"><fill><patternFill patternType="none"/></fill></fills>
    <cellXfs count="6">${[0, 1, 2, 3, 4].map((font) => `<xf numFmtId="0" fontId="${font}" fillId="0" applyFont="1"/>`).join('')}<xf numFmtId="164" fontId="1" fillId="0" applyFont="1" applyNumberFormat="1"/></cellXfs></styleSheet>`
  const inStyle = (style: number, text: string): CellXml => ({ attributes: `s="${style}" t="inlineStr"`, inside: `<is><t>${text}</t></is>` })
  const book = (rows: ExcelParts['sheets'][number]['rows'], files: Record<string, string> = {}) => excelFile({ sheets: [{ name: 'Rights', rows }], files: { 'xl/styles.xml': styles, ...files } })
  const read = (...args: Parameters<typeof book>) => convertXlsx(book(...args), { maxChars: Number.POSITIVE_INFINITY }).markdown
  const cells = (...args: Parameters<typeof book>) => {
    const all: unknown[][] = []
    eachRowOfWorkbook(book(...args), 1, (row) => all.push([...row.cells.values()].map((cell) => (cell.kind === 'text' ? cell.text : cell))))
    return all
  }

  test('a column of ticks and crosses', () => {
    const rows = [['Role', 'May read', 'May delete'], ['Clerk', inStyle(1, 'ü'), inStyle(1, 'û')], ['Manager', inStyle(2, 'P'), inStyle(2, 'O')], ['Jürgen', inStyle(3, 'ü'), 'P']]
    expect(read(rows)).toContain('| 2 | Clerk | ✓ | ✗ |\n| 3 | Manager | ✓ | ✗ |\n| 4 | Jürgen | ü | P |')
    expect(cells(rows)).toEqual([['Role', 'May read', 'May delete'], ['Clerk', '✓', '✗'], ['Manager', '✓', '✗'], ['Jürgen', 'ü', 'P']])
  })

  test('the result of a formula, and a number whose format shows no digit', () => {
    const rows = [['Role', 'May read', 'Paid'], ['Clerk', { attributes: 's="1" t="str"', inside: '<f>IF(1=1,"ü","û")</f><v>ü</v>' }, { attributes: 's="5"', inside: '<v>1</v>' }], ['Guest', inStyle(1, 'û'), { attributes: 's="5"', inside: '<v>0</v>' }]]
    expect(read(rows)).toContain('| 2 | Clerk | ✓ | ✓ |\n| 3 | Guest | ✗ | ✗ |')
  })

  test('one passage of a cell', () => {
    const text = '<r><rPr><rFont val="Arial"/></rPr><t xml:space="preserve">done </t></r><r><rPr><rFont val="Wingdings"/></rPr><t>ü</t></r><r><rPr><rFont val="Arial"/></rPr><t xml:space="preserve"> on Monday</t></r>'
    const rows = [['Note'], [{ attributes: 't="inlineStr"', inside: `<is>${text}</is>` }]]
    expect(read(rows)).toContain('done ✓ on Monday')
    expect(cells(rows)).toEqual([['Note'], ['done ✓ on Monday']])
    const shared = { 'xl/sharedStrings.xml': `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>Note</t></si><si>${text}</si></sst>` }
    const places = [[{ attributes: 't="s"', inside: '<v>0</v>' }], [{ attributes: 't="s"', inside: '<v>1</v>' }]]
    expect(read(places, shared)).toContain('done ✓ on Monday')
    expect(cells(places, shared)).toEqual([['Note'], ['done ✓ on Monday']])
  })

  test('a white tick on white is as little there as a white word', () => {
    expect(read([['Role', 'May read'], ['Clerk', inStyle(4, 'ü')]])).not.toContain('| Clerk | ✓ |')
  })
})

describe('PowerPoint', () => {
  const read = (deck: MadeDeck) => convertPptx(powerPointFile(deck)).markdown
  const inFont = (font: string, text: string) => slideRun(text, '', `<a:latin typeface="${font}"/>`)

  test('in a text and in a table', () => {
    const cell = (font: string, letter: string): [string, string] => ['', paragraph(inFont(font, letter))]
    const markdown = read({ slides: [{ shapes: [points(paragraph(`${slideRun('Thank you ')}${inFont('Wingdings', 'J')}`)), slideTable([1, 3, 8, 2], [['Part', 'Basic', 'Premium'], ['Support at night', cell('Wingdings', 'û'), cell('Wingdings 2', 'P')]])] }] })
    expect(markdown).toContain('Thank you ☺')
    expect(markdown).toContain('| Support at night | ✗ | ✓ |')
  })

  test('the font for signs alone counts only for their numbers', () => {
    const both = (text: string) => slideRun(text, '', '<a:latin typeface="Arial"/><a:sym typeface="Wingdings"/>')
    expect(read({ slides: [{ shapes: [points(paragraph(`${both('Für ')}${both(numberOf('ü'))}`))] }] })).toContain('Für ✓')
  })

  test('a bullet that says yes or no stands in front of its line, and any other is a point', () => {
    const item = (text: string, font: string, letter: string) => paragraph(text, '', `<a:buFont typeface="${font}"/><a:buChar char="${letter}"/>`)
    const markdown = read({ slides: [{ shapes: [points(item('Fast', 'Wingdings', 'ü'), item('Cheap', 'Wingdings', 'û'), item('Quiet', 'Wingdings', '§'), item('Über alles', 'Arial', '•'))] }] })
    expect(markdown).toContain('*   ✓ Fast\n*   ✗ Cheap\n*   Quiet\n*   Über alles')
  })
})

describe('PDF', () => {
  const read = async (...lines: Piece[][]) => {
    const parts: string[] = []
    const file = await openPdf(signsPdf([lines]))
    for await (const part of file.parts(1)) parts.push(part?.markdown ?? '')
    return parts.join('\n').trim()
  }
  const WINGDINGS = 'ABCDEF+Wingdings-Regular'
  /** In each way in which files say, or do not say, which letters these are. */
  const ways = [{ says: 'letters' }, { says: 'numbers' }, { says: 'silent' }, { says: 'letters', isMissing: true }, { says: 'silent', isMissing: true }] as const

  for (const way of ways) {
    const sign = (text: string, font = WINGDINGS) => ({ text, font, ...way })
    const said = `${way.says}${'isMissing' in way ? ', and the font is not in the file' : ''}`

    test(`a form that was printed (${said})`, async () => {
      const markdown = await read(
        beside(60, { text: 'Delivery: ' }, sign('þ'), { text: ' Express, ' }, sign('¨'), { text: ' Standard' }),
        beside(60, sign('þ'), { text: ' Insurance' }),
        beside(60, { text: 'At most ' }, sign('£', 'ABCDEF+SymbolMT'), { text: ' 3 ' }, sign('m', 'ABCDEF+SymbolMT'), { text: 'm' }),
      )
      expect(markdown).toBe('Delivery: ☑ Express, ☐ Standard\n☑ Insurance\nAt most ≤ 3 μm')
    })

    test(`the points of a list, and the same signs in a line (${said})`, async () => {
      const markdown = await read(...['§', 'Ø', 'l', 'v', 'q'].map((letter) => beside(60, sign(letter), { text: ' One more' })), beside(60, { text: 'Night ' }, sign('l'), { text: ' day ' }, sign('¡')))
      expect(markdown).toBe(`${'• One more\n'.repeat(5)}Night ● day ○`)
    })
  }

  test('a font that the file names, and that every program has', async () => {
    const known = (font: string, text: string) => ({ text, font, says: 'known' as const })
    expect(await read(beside(60, { text: 'Paid ' }, known('ZapfDingbats', '4'), { text: ' sent ' }, known('ZapfDingbats', '8')))).toBe('Paid ✔ sent ✘')
    // here the program itself knows what the letters of Symbol are, and "×" is no "⋅"
    expect(await read(beside(60, { text: '3 ' }, known('Symbol', '´'), { text: ' 4 ' }, known('Symbol', 'm'), { text: 'm' }))).toBe('3 × 4 μm')
    expect(await read(beside(60, { text: '3 ' }, known('Symbol', '´'), { text: ' 4' }))).toBe('3 × 4')
  })

  test('a program that had no such font draws the same frame for a tick and for an empty box, and writes beside it which one is meant', async () => {
    const frame = (meant?: string) => ({ text: 'þ', font: 'ABCDEF+Inter-Regular', says: 'numbers' as const, meant })
    expect(await read(beside(60, { text: 'Insurance: ' }, frame(), { text: ' yes ' }, frame('\uf0a8'), { text: ' no' }), beside(60, frame('\uf0fb'), { text: ' Lamp' }))).toBe('Insurance: ☑ yes ☐ no\n✗ Lamp')
  })

  test('words in any other font, and a sentence in this one, stay words', async () => {
    expect(await read(beside(60, { text: 'T' }, { text: 'ü', font: 'ABCDEF+Arial', says: 'letters' }, { text: 'r' }), beside(60, { text: 'Please call the office', font: WINGDINGS }))).toBe('Tür\nPlease call the office')
  })

  test('in the columns of a table', async () => {
    const cell = (at: number, text: string) => beside(at, { text, font: WINGDINGS, says: 'silent' })
    expect(await read(beside(60, { text: 'Support at night' }), [...beside(60, { text: 'Lamp' }), ...cell(260, 'û'), ...cell(360, 'ü')])).toMatch(/Lamp\s+✗\s+✓/)
  })
})
