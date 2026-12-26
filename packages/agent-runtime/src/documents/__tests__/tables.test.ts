/** The tables of pages and Word files: each row is a line that can be understood alone, whatever its cells lie over. */
import { describe, expect, test } from 'bun:test'
import { randomFrom } from '../../testing/random.ts'
import { MOST_CHARACTERS } from '@nexgile/agent-spec/documents'
import { convert, type Form } from '../convert.ts'
import { partsOf } from '@nexgile/agent-spec/documents'
import { docxFile, paragraph, run, table } from '../../testing/made-up-documents.ts'

async function read(form: Form, content: string | Uint8Array) {
  const done = await convert(form, typeof content === 'string' ? new TextEncoder().encode(content) : content)
  if (done.kind !== 'text') throw new Error(done.why)
  return done
}
const parts = async (form: Form, content: string | Uint8Array) => partsOf(await read(form, content)).map(({ text }) => text)
const lines = async (form: Form, content: string | Uint8Array) => (await parts(form, content)).join('\n').split('\n')
const cell = (content: string, about = '') => `<w:tc><w:tcPr>${about}</w:tcPr>${content.startsWith('<') ? content : paragraph(content)}</w:tc>`
const row = (cells: string[], about = '') => `<w:tr>${about && `<w:trPr>${about}</w:trPr>`}${cells.join('')}</w:tr>`
const word = (...rows: string[]) => docxFile(`<w:tbl>${rows.join('')}</w:tbl>`)

describe('a page', () => {
  test('whatever stands in a cell, it is one place of its row, also an empty one', async () => {
    expect(await lines('html', `<table><tr><th><p>Country</p></th><th><p>Limit</p></th><th><p>Who</p></th></tr>
      <tr><td><p>Austria</p></td><td><p>500 EUR</p><p>per case</p></td><td><ul><li>clerk</li><li>lead</li></ul></td></tr>
      <tr><td><div>Germany</div></td><td><p>&nbsp;</p></td><td>lead<br>of the team</td></tr><tr><td></td><td> 700 </td><td></td></tr><tr><td></td><td></td><td></td></tr></table>`))
      .toEqual(['Country | Limit | Who', 'Austria | 500 EUR per case | - clerk - lead', 'Germany | | lead of the team', '| 700 |'])
    expect(await lines('html', '<table><tr><td></td><td>EUR</td><td>CHF</td></tr><tr><td>A</td><td>1</td><td>2</td></tr></table>')).toEqual(['| EUR | CHF', 'A | 1 | 2'])
  })

  test('a cell over rows and columns stands in each of them, and no further than its part of the table', async () => {
    expect(await lines('html', `<table><thead><tr><th rowspan="2">Country</th><th colspan="2">Up to</th></tr><tr><th>Clerk</th><th>Lead</th></tr></thead>
      <tbody><tr><td rowspan="0">Austria</td><td>500</td><td rowspan="9">5000</td></tr><tr><td>600</td></tr></tbody><tbody><tr><td>Malta</td><td colspan="2">none</td></tr><tr><td colspan="3">Ask in all other countries</td></tr></tbody></table>`))
      .toEqual(['Country | Up to | Up to', 'Country | Clerk | Lead', 'Austria | 500 | 5000', 'Austria | 600 | 5000', 'Malta | none | none', 'Ask in all other countries'])
    // what is long stands there again with its beginning, and what is struck out stays so
    const [, , second] = await lines('html', `<table><tr><td>a</td><td>b</td></tr><tr><td rowspan="2"><s>${'old rule '.repeat(40)}</s></td><td>1</td></tr><tr><td>2</td></tr></table>`)
    expect(second).toMatch(/^\[struck out: (?:old rule )+.{0,9}\]… \| 2$/)
  })

  test('a table that only puts things beside each other gives its texts one by one', async () => {
    const page = `<table><tr><td><h2>Returns</h2><p>Within 30 days.</p><table><tr><th>Goods</th><th>Days</th></tr><tr><td>Food</td><td>0</td></tr></table></td><td><h2>Fees</h2><p>None.</p></td></tr></table>`
    expect(partsOf(await read('html', page))).toEqual([{ place: 'Returns', text: 'Within 30 days.\nGoods | Days\nFood | 0' }, { place: 'Fees', text: 'None.' }])
    expect(await lines('html', '<table><tr><td><p>One</p><p>Two</p></td></tr><tr><td>Three</td></tr></table>')).toEqual(['One', 'Two', 'Three'])
    const long = 'A sentence of the rules. '.repeat(40).trim()
    expect(await parts('html', `<table><tr><td>Returns</td><td><p>${long}</p><p>${long}</p></td></tr></table>`)).toEqual([`Returns\n${long}`, long])
  })

  test('rows without cells, cells without a row or a table, and what is hidden', async () => {
    expect(await lines('html', '<table><caption>Fees</caption><tr></tr><td>a<td>b<tr><td>c<td style="display:none">x<td>d</table><tr><td>e</td><td>f</td></tr>')).toEqual(['Fees', 'a | b', 'c | d', 'e', 'f'])
    expect(await lines('html', '<table><tr><td>a</td><td><table><tr><td>b</td><td>c</td></tr></table></td><td>d</td></tr></table>')).toEqual(['a | b | c | d'])
    expect(await lines('html', '<blockquote><table><tr><td>a</td><td>b</td></tr></table></blockquote>')).toEqual(['> a | b'])
  })
})

describe('a Word file', () => {
  test('a cell over rows and columns, and columns that are left free', async () => {
    expect(await lines('docx', word(
      row([cell('Country'), cell('Up to'), cell('Who')]),
      row([cell('Austria', '<w:vMerge w:val="restart"/>'), cell('500'), cell('clerk')]),
      row([cell('', '<w:vMerge/>'), cell('5000'), cell('lead')]),
      row([cell('Other', '<w:gridSpan w:val="2"/>'), cell('nobody')]),
      row([cell('700'), cell('lead')], '<w:gridBefore w:val="1"/>'),
      row([cell('Ask in all other countries', '<w:gridSpan w:val="3"/>')]),
    ))).toEqual(['Country | Up to | Who', 'Austria | 500 | clerk', 'Austria | 5000 | lead', 'Other | Other | nobody', '| 700 | lead', 'Ask in all other countries'])
  })

  test('a cell that goes on below nothing keeps its own words, and a table in a cell has rows of its own', async () => {
    const inner = table([['a', 'b'], ['c', 'd']])
    expect(await lines('docx', word(row([cell('Austria', '<w:vMerge/>'), cell('500')]), row([cell('Malta'), cell(`${inner}${paragraph('')}`)])))).toEqual(['Austria | 500', 'Malta', 'a | b', 'c | d'])
  })

  test('what somebody changed: a deleted row is gone, and how a cell or a word was before does not count', async () => {
    const [change, before] = ['w:id="1" w:author="a"', (name: string, what: string) => `<w:${name}Change w:id="2"><w:${name}>${what}</w:${name}></w:${name}Change>`]
    expect(await lines('docx', word(
      row([cell('Austria', '<w:vMerge w:val="restart"/>'), cell('500')]),
      row([cell('', '<w:vMerge/>'), cell(`<w:p><w:del ${change}><w:r><w:delText>600</w:delText></w:r></w:del></w:p>`)], `<w:del ${change}/>`),
      row([cell('Malta', before('tcPr', '<w:gridSpan w:val="2"/>')), cell(paragraph(run('700', before('rPr', '<w:vanish/><w:strike/>'))))], `<w:ins ${change}/>`),
    ))).toEqual(['Austria | 500', 'Malta | 700'])
  })
})

describe('a part that begins inside of a table', () => {
  const rows = Array.from({ length: 120 }, (_, i) => [`Country ${i}`, `${i * 10}`, 'clerk'])
  test('says first what the columns are, in each table on its own', async () => {
    const page = (head: string, end = '') => `<table>${head}${rows.map((cells) => `<tr>${cells.map((text) => `<td>${text}</td>`).join('')}</tr>`).join('')}</table>${end}`
    const named = await parts('html', page('<thead><tr><th colspan="3">Limits</th></tr><tr><th>Country</th><th>Limit</th><th>Who</th></tr></thead>', '<p>The end.</p>'))
    expect(named.length).toBeGreaterThan(1)
    for (const text of named) expect(text).toStartWith('Limits\nCountry | Limit | Who\nCountry ')
    expect(named.join('\n').split('\n').filter((line) => line !== 'Limits' && line !== 'Country | Limit | Who')).toEqual([...rows.map((cells) => cells.join(' | ')), 'The end.'])
    const two = await parts('docx', docxFile(table([['Country', 'Limit', 'Who'], ...rows]) + table([['Land', 'Grenze', 'Wer'], ...rows])))
    const second = two.findIndex((text) => text.includes('Land | Grenze | Wer'))
    expect(second).toBeGreaterThan(0)
    for (const [i, text] of two.entries()) expect(text).toStartWith(i <= second ? 'Country | Limit | Who\nCountry ' : 'Land | Grenze | Wer\nCountry ')
  })

  test('in Markdown too, up to the end of the table', async () => {
    const text = `Before\n| Country | Limit | Who |\n|---|--:|---|\n${rows.map((cells) => `| ${cells.join(' | ')} |`).join('\n')}\n\nAfter a | b\n\n\`\`\`\na | b\n--|--\n\`\`\`\n`
    const { blocks } = await read('markdown', text)
    expect(blocks.map((block) => block.text).join('\n')).toBe(text.trim().replace(/\n+/g, '\n'))
    const all = partsOf({ blocks, tables: (await read('markdown', text)).tables! })
    expect(all.length).toBeGreaterThan(2)
    for (const [i, part] of all.entries()) expect(part.text).toStartWith(i === 0 ? 'Before\n| Country' : '| Country | Limit | Who |\n| Country ')
    expect(all.at(-1)!.text).toEndWith('After a | b\n```\na | b\n--|--\n```')
  })

  test('not when they are as long as a text', async () => {
    const text = await parts('docx', docxFile(table([['Country '.repeat(60), 'Limit'], ...rows])))
    expect(text[1]).toStartWith('Country ')
    expect(text[1]).toMatch(/^Country \d+ \| /)
  })
})

describe('a CSV file', () => {
  test('a cell in quotation marks goes on in the next line', async () => {
    const { head, blocks } = await read('table', 'country;"note\nof us";limit\r\nAustria;"two\r\n\r\nlines, ""so""";500\r\n;"x";600\r\n"a\nb"\r\n')
    expect(head).toBe('country;"note of us";limit')
    expect(blocks).toEqual([{ text: 'Austria;"two lines, ""so""";500', line: 3 }, { text: ';"x";600', line: 6 }, { text: '"a b"', line: 7 }])
  })

  test('a mark that is only a sign ends no row', async () => {
    const file = ['size,name', '5" pipe,a', '6,"b', '7,"c"', '8,d "e', '9,"f" g'].join('\n')
    expect((await read('table', file)).blocks.map(({ text }) => text)).toEqual(file.split('\n').slice(1))
    const open = ['size,name', ...Array.from({ length: 30_000 }, (_, i) => `${i},"${i}`)]
    expect((await read('table', open.join('\n'))).blocks).toHaveLength(30_000)
  })
})

/** Rectangles with a text that fill a table. */
interface Rectangle {
  text: string
  across: number
  down: number
}

test.each(Array.from({ length: 6 }, (_, seed) => seed))('random tables, from a page and from a Word file, are what the rectangles in them say (%i)', async (seed) => {
  const random = randomFrom(1632 + seed)
  for (let round = 0; round < 60; round++) {
    const [height, width] = [1 + random.below(random.below(4) === 0 ? 90 : 8), 2 + random.below(5)]
    const grid: Array<Array<{ of: Rectangle; isRow: boolean; isColumn: boolean }>> = Array.from({ length: height }, () => [])
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (grid[y]![x]) continue
        let across = 1
        const wanted = random.pick([1, 1, 1, 2, 3, width])
        while (across < wanted && x + across < width && !grid[y]![x + across]) across++
        const of = { text: random.pick(['', `v${y}.${x}`, `v${y}.${x} and more`, 'EUR 5', '-']), across, down: Math.min(height - y, random.pick([1, 1, 1, 1, 2, 3])) }
        for (let dy = 0; dy < of.down; dy++) for (let dx = 0; dx < across; dx++) grid[y + dy]![x + dx] = { of, isRow: dy === 0, isColumn: dx === 0 }
      }
    }
    const expected = grid.flatMap((places) => {
      if (!places.some(({ isRow }) => isRow)) return []
      const texts = places[0]!.of.across === width ? [places[0]!.of.text] : places.map(({ of }) => of.text)
      return texts.some((text) => text !== '') ? [texts.join(' | ').replace(/ +/g, ' ').trim()] : []
    })
    if (expected.length === 0) continue

    const html = grid.map((places) => `<tr>${places.filter(({ isRow, isColumn }) => isRow && isColumn).map(({ of }) => {
      // what stands alone in its row keeps its lines
      const inside = of.across === width ? of.text : random.pick([(text: string) => text, (text: string) => `<p>${text}</p>`, (text: string) => `<div>\n${text.replace(' and ', '</div> <p>and ')}</div>`, (text: string) => text.replace(' and ', '<br>and ')])(of.text)
      return `<td${of.across > 1 ? ` colspan="${of.across}"` : ''}${of.down > 1 ? ` rowspan=${of.down}` : ''}>${inside}${random.pick(['</td>', '</td>\n', ''])}`
    }).join('')}${random.pick(['</tr>', '\n'])}`).join('')
    const docx = word(...grid.map((places) => row(places.filter(({ isColumn }) => isColumn).map(({ of, isRow }) =>
      cell(isRow ? of.text : '', `${of.across > 1 ? `<w:gridSpan w:val="${of.across}"/>` : ''}${of.down > 1 ? (isRow ? '<w:vMerge w:val="restart"/>' : '<w:vMerge/>') : ''}`)))))
    for (const file of [await read('html', `<table>${html}</table>`), await read('docx', docx)]) {
      expect(file.blocks.map(({ text }) => text)).toEqual(expected)
      const head = file.tables![0]!
      for (const [i, { text }] of partsOf(file).entries()) if (i > 0) expect(text).toStartWith(`${head}\n`)
    }
  }
})

describe('a file that is made to take long', () => {
  test.each([
    ['a cell over 65,000 rows and 1,000 columns', () => `<table><tr>${'<td rowspan=65000 colspan=1000>same words again'.repeat(5)}${'<tr><td>a'.repeat(200_000)}</table>`],
    ['the same without a word', () => `<table><tr><td rowspan=1000000 colspan=200>${'<tr><td>'.repeat(500_000)}</table>`],
    ['300,000 cells over two rows', () => `<table><tr>${'<td rowspan=2>a'.repeat(300_000)}<tr><td>b</table>`],
    ['20,000 tables in each other', () => `${'<table><tr><td>a<td>'.repeat(20_000)}${'b '.repeat(500_000)}`],
    ['more words than are read', () => `<table><tr><td>a<td>${'words '.repeat(1_500_000)}</table>`],
  ])('%s', async (_, file) => {
    const page = file()
    const start = performance.now()
    const done = await convert('html', new TextEncoder().encode(page))
    expect(performance.now() - start).toBeLessThan(8_000)
    expect((done.kind === 'text' ? done.blocks : []).reduce((sum, { text }) => sum + text.length, 0)).toBeLessThanOrEqual(MOST_CHARACTERS)
  }, 30_000)
})
