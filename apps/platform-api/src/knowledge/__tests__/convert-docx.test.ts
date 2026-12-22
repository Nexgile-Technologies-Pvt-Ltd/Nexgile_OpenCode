/**
 * DRD-2: Word files to Markdown (`convert/docx.ts`), on files `word-file.ts` makes: tables with empty, merged, framed
 * and nested cells, struck-through text of the text and of its style, and what a crafted or damaged file cannot do.
 * `ingest-worker.test.ts` and `extract-service.test.ts` convert the fixtures in the child process and the service.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { convertDocx } from '../convert/docx.ts'
import { openPackage } from '../convert/office-package.ts'
import { chunkMarkdown } from '../chunker.ts'
import { cell, heading, p, row, run, table, WORD_FIXTURES, wordFile, type WordParts } from './word-file.ts'

const convert = (parts: WordParts | string) => convertDocx(wordFile(typeof parts === 'string' ? { body: parts } : parts))
const markdownOf = async (parts: WordParts | string) => (await convert(parts)).markdown
const STRIKE = '<w:strike/>'

test('the fixtures are what word-file.ts writes', () => {
  for (const [name, make] of Object.entries(WORD_FIXTURES)) expect([name, Buffer.from(make()).equals(readFileSync(join(import.meta.dir, 'fixtures', name)))]).toEqual([name, true])
})

describe('text without tables or struck words', () => {
  test('headings, lists, emphasis, links, notes and pictures read as before', async () => {
    const link = (id: string) => `<w:hyperlink r:id="${id}">${run('the policy')}</w:hyperlink>`
    const body = [
      heading('Sign-in'),
      heading('Links', 2),
      p(run('A link works ') + run('once', '<w:b/>') + run(' and ') + run('briefly', '<w:i/>') + run('. See ') + link('address') + run('. Use [a] * b_c.')),
      p(link('missing') + run(' without an address')),
      p('First\u00a0line'),
      p(run('One') + '<w:r><w:br/></w:r>' + run('Two')),
    ].join('')
    const files = {
      'word/_rels/document.xml.rels':
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="styles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="address" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://policy.test/a b" TargetMode="External"/></Relationships>',
    }
    const { markdown, notes } = await convert({ body, files })
    expect(markdown).toBe('# Sign-in\n## Links\n\nA link works **once** and _briefly_. See [the policy](https://policy.test/a%20b). Use \\[a\\] \\* b\\_c.\n\nthe policy without an address\n\nFirst\u00a0line\n\nOne  \nTwo')
    expect(notes).toEqual([])
  })

  test('the 3 MB fixture', async () => {
    const { markdown, notes } = await convertDocx(new Uint8Array(readFileSync(join(import.meta.dir, 'fixtures', 'requirements-3mb.docx'))))
    expect(markdown).toStartWith('# Sign-in requirements\n## Introduction\n\nMembers of an organisation sign in with a link sent by email.')
    expect(notes).toEqual([])
  })
})

describe('tables', () => {
  test('4 columns and 3 rows, with an empty cell, a cell of two paragraphs, a line break, a list-like bar and a heading in a cell', async () => {
    const markdown = await markdownOf(
      table([
        ['Plan', 'Price', 'Seats', 'Notes'],
        ['Team', '10 | 12', '', cell(p('First') + p('') + p('Second'))],
        [cell(heading('Enterprise', 2)), cell(p(run('one') + '<w:r><w:br/></w:r>' + run('two'))), '  500  ', cell(p(run('bold', '<w:b/>')))],
      ]),
    )
    expect(markdown).toBe(['| Plan | Price | Seats | Notes |', '| --- | --- | --- | --- |', '| Team | 10 \\| 12 |  | First / Second |', '| Enterprise | one / two | 500 | **bold** |'].join('\n'))
  })

  test('a heading row that Word repeats on each page is the heading row, a second one is a row', async () => {
    expect(await markdownOf(table([row(['A', 'B'], '<w:tblHeader/>'), row(['a', 'b'], '<w:tblHeader/>'), ['1', '2']]))).toBe('| A | B |\n| --- | --- |\n| a | b |\n| 1 | 2 |')
  })

  test('a merged cell repeats its text in each cell it covers; a short row and one that starts later stay in their columns', async () => {
    const markdown = await markdownOf(
      table([
        ['A', 'B', 'C', 'D'],
        [cell('two by two', '<w:gridSpan w:val="2"/><w:vMerge w:val="restart"/>'), 'c1', 'd1'],
        [cell('', '<w:gridSpan w:val="2"/><w:vMerge/>'), 'c2', cell('down', '<w:vMerge w:val="restart"/>')],
        ['a3', 'b3', 'c3', cell('', '<w:vMerge w:val="continue"/>')],
        ['short'],
        row(['later'], '<w:gridBefore w:val="2"/>'),
      ]),
    )
    expect(markdown.split('\n').slice(2)).toEqual(['| two by two | two by two | c1 | d1 |', '| two by two | two by two | c2 | down |', '| a3 | b3 | c3 | down |', '| short |  |  |  |', '|  |  | later |  |'])
  })

  test('a table inside a table follows it and names its row, also two levels deep; a table of one cell is its text', async () => {
    const deepest = table([['x', 'y'], ['1', '2']])
    const inner = table([['Port', 'Fee'], ['Lisbon', cell(p('see') + deepest + p(''))]])
    const markdown = await markdownOf(p('Before') + table([['Region', 'Fees'], ['South', cell(p('by port') + inner + p('from 1 May'))]]) + p('After') + table([[cell(p('A frame') + p('of two lines') + inner + p(''))]]))
    const nested = '| Port | Fee |\n| --- | --- |\n| Lisbon | see |\n\nTable inside row 2:\n\n| x | y |\n| --- | --- |\n| 1 | 2 |'
    expect(markdown).toBe(`Before\n\n| Region | Fees |\n| --- | --- |\n| South | by port / from 1 May |\n\nTable inside row 2:\n\n${nested}\n\nAfter\n\nA frame\n\nof two lines\n\n${nested}`)
  })

  test('a table of 1,000 rows: each piece of it begins with the heading row, and no row is cut', async () => {
    const rows = Array.from({ length: 1000 }, (_, i) => [`KEY-${i}`, `Answer within ${i} hours`, `${i * 7}`])
    const started = performance.now()
    const markdown = await markdownOf(heading('Rules') + table([['Key', 'Rule', 'Fee'], ...rows]))
    expect(performance.now() - started).toBeLessThan(10_000)
    const chunks = chunkMarkdown(markdown)
    expect(chunks.length).toBeGreaterThan(20)
    for (const c of chunks) expect(c.text).toStartWith('| Key | Rule | Fee |\n| --- | --- | --- |\n| KEY-')
    const seen = chunks.flatMap((c) => c.text.split('\n').slice(2))
    expect(seen).toEqual(rows.map((r) => `| ${r.join(' | ')} |`))
  }, 20_000)
})

describe('struck-through text', () => {
  test('one passage of several runs counts once; spaces stay outside; other text beside it is untouched', async () => {
    const { markdown, notes } = await convert(p(run('Keep this. ') + run(' Refunds ', STRIKE) + run(' ') + run('within', `${STRIKE}<w:b/>`) + run(' 14 days. ', '<w:dstrike/>') + run('New rule.')))
    expect(markdown).toBe('Keep this. ~~Refunds **within** 14 days.~~ (removed) New rule.')
    expect(notes).toEqual([{ code: 'struck_text', count: 1, places: [] }])
  })

  test('struck by a style, by the style that style is based on, and off again; every spelling of "off"', async () => {
    const styled = (text: string, id: string, more = '') => run(text, `<w:rStyle w:val="${id}"/>${more}`)
    const body = [
      p(styled('one', 'Gone') + run(' two ') + styled('three', 'GoneToo')),
      p(styled('four', 'Gone', '<w:strike w:val="0"/><w:dstrike w:val="false"/>')),
      p('five', '<w:pStyle w:val="Withdrawn"/>'),
      // both styles strike: Word shows no line
      p(styled('six', 'Gone'), '<w:pStyle w:val="Withdrawn"/>'),
      p(run('seven', '<w:strike w:val="off"/>') + run(' eight', '<w:strike w:val="1"/>') + styled(' nine', 'Unknown')),
    ].join('')
    const { markdown, notes } = await convert(body)
    expect(markdown).toBe('~~one~~ (removed) two ~~three~~ (removed)\n\nfour\n\n~~five~~ (removed)\n\nsix\n\nseven ~~eight~~ (removed) nine')
    expect(notes).toEqual([{ code: 'struck_text', count: 4, places: [] }])
  })

  test('underlined text, a struck space or comma, and text in a tracked deletion are not counted', async () => {
    const deleted = '<w:del w:id="1" w:author="A. Reviewer"><w:r><w:rPr><w:strike/></w:rPr><w:delText>gone</w:delText></w:r></w:del>'
    expect((await convert(p(run('Under', '<w:u w:val="single"/>') + run(', ', STRIKE) + run('line') + deleted))).notes).toEqual([])
  })

  test('in a table, a list, a link, a note and a text box, each counted once', async () => {
    const box = `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><w:txbxContent>${p(run('boxed', STRIKE))}</w:txbxContent></w:drawing></mc:Choice><mc:Fallback><w:pict><v:shape><v:textbox><w:txbxContent>${p(run('boxed', STRIKE))}</w:txbxContent></v:textbox></v:shape></w:pict></mc:Fallback></mc:AlternateContent></w:r>`
    const { markdown, notes } = await convert({
      body: table([['Rule'], [cell(p(run('old rule', STRIKE)))]]) + p(run('See') + '<w:r><w:footnoteReference w:id="2"/></w:r>') + p(run('Box ') + box),
      parts: { footnotes: `<w:footnote w:id="2">${p(run('old note', STRIKE))}</w:footnote>` },
    })
    expect(markdown).toContain('| ~~old rule~~ (removed) |')
    expect(markdown).toContain('~~old note~~ (removed)')
    expect(markdown.split('~~boxed~~ (removed)')).toHaveLength(2)
    expect(notes).toEqual([{ code: 'struck_text', count: 3, places: [] }])
  })
})

describe('files made to do harm, or damaged', () => {
  test("a file's own style map has no effect", async () => {
    const body = p('Secret rule', '<w:pStyle w:val="Withdrawn"/>') + p('Plain')
    const files = {
      'word/_rels/document.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="styles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rMammothStyleMap" Type="http://schemas.zwobble.org/mammoth/style-map" Target="/mammoth/style-map"/></Relationships>',
      'mammoth/style-map': "p[style-name='Withdrawn'] => !\np => h1:fresh",
    }
    expect(await markdownOf({ body, files })).toBe('~~Secret rule~~ (removed)\n\nPlain')
  })

  test('marks of the converter that a file brings along are not taken for its own', async () => {
    expect(await markdownOf(`<w:p><w:r><w:t>a\uFDD0b&#xFDD1;c&#64976;d&#x0fdda;</w:t></w:r></w:p>`)).toBe('abcd')
  })

  test('not a zip, a zip without a document, damaged XML and a file that unpacks to too much are refused, without its text in the error', async () => {
    const broken: Uint8Array[] = [
      strToU8('not a zip at all'),
      zipSync({ 'hello.xml': strToU8('<a>private words</a>') }),
      wordFile({ body: '', files: { 'word/document.xml': 'private words' } }),
    ]
    for (const bytes of broken) {
      const error = await convertDocx(bytes).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(Error)
      expect(String(error)).not.toContain('private words')
    }
    const packed = zipSync({ 'word/document.xml': strToU8('x') })
    // the size the zip's directory names, at the end of the file
    const directory = new DataView(packed.buffer, packed.byteOffset)
    const entry = packed.findLastIndex((_, i) => i + 4 <= packed.length && directory.getUint32(i, true) === 0x02014b50)
    directory.setUint32(entry + 24, 300 * 1024 * 1024, true)
    expect(() => openPackage(packed)).toThrow('too much XML')
  })

  test('a merged cell of a billion columns stays a table of 63', async () => {
    const markdown = await markdownOf(table([[cell('wide', '<w:gridSpan w:val="1000000000"/>')], ['a', 'b']]))
    expect(markdown.split('\n')[0]!.split(' | ')).toHaveLength(63)
  })
})
