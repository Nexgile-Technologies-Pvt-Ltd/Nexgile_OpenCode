/**
 * DRD-2: Word files to Markdown (`convert/docx.ts`), on files `word-file.ts` makes: tables with empty, merged, framed
 * and nested cells, struck-through text of the text and of its style, open changes, comments, page headers, and what a
 * crafted or damaged file cannot do.
 * `ingest-worker.test.ts` and `extract-service.test.ts` convert the fixtures in the child process and the service.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { convertDocx } from '../convert/docx.ts'
import { openPackage } from '../convert/office-package.ts'
import { chunkMarkdown } from '../chunker.ts'
import { cell, change, comment, commentHere, commentState, field, heading, inList, listLevel, listNamed, listOf, p, row, run, section, table, WORD_FIXTURES, wordFile, type WordParts } from './word-file.ts'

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
    expect(notes).toEqual([{ code: 'pictures', count: 1, places: ['picture 1 under "Link expiry"'] }])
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
    expect((await convert(p(run('Under', '<w:u w:val="single"/>') + run(', ', STRIKE) + run('line') + deleted))).notes).toEqual([{ code: 'open_changes', count: 1, places: [] }])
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

describe('open tracked changes', () => {
  /** The text and how many changes the note counts. */
  const changed = async (body: string) => {
    const { markdown, notes } = await convert(body)
    return [markdown, notes.find((n) => n.code === 'open_changes')?.count ?? 0]
  }
  const ended = (kind: string) => `<w:rPr><w:${kind} w:id="9" w:author="Ada Example"/></w:rPr>`

  test('one change that Word split into runs, or around a bookmark, is one; two authors made two; a change inside another counts too', async () => {
    const split = change('ins', run('new ') + run('bold', '<w:b/>')) + '<w:bookmarkStart w:id="1" w:name="b"/><w:proofErr w:type="spellStart"/>' + change('ins', ' words')
    expect(await changed(p(run('The ') + split + run(' stay.')))).toEqual(['The [inserted: new **bold** words] stay.', 1])
    expect(await changed(p(change('ins', 'one', 'Ada Example') + change('ins', ' two', 'Ben Sample')))).toEqual(['[inserted: one] [inserted: two]', 2])
    expect(await changed(p(change('ins', run('a ') + change('del', 'b', 'Ben Sample') + run(' c'))))).toEqual(['[inserted: a [deleted: b] c]', 2])
    expect(await changed(p(change('del', 'one') + run(' and ') + change('del', 'two')))).toEqual(['[deleted: one] and [deleted: two]', 2])
  })

  test('an insertion over several paragraphs is one, with the paragraphs apart; other text beside it ends it', async () => {
    const insertion = p(run('Before.') + change('ins', ' First.'), ended('ins')) + p('', ended('ins')) + p(change('ins', 'Second.'), ended('ins')) + p(change('ins', 'Third.') + run(' After.'))
    expect(await changed(insertion)).toEqual(['Before. [inserted: First.]\n\n[inserted: Second.]\n\n[inserted: Third.] After.', 1])
    expect(await changed(p(change('ins', 'One.') + run(' Kept.'), ended('ins')) + p(change('ins', 'Two.')))).toEqual(['[inserted: One.] Kept.\n\n[inserted: Two.]', 2])
    expect(await changed(p(change('ins', 'One.')) + p(change('ins', 'Two.')))).toEqual(['[inserted: One.]\n\n[inserted: Two.]', 2])
  })

  test('two paragraphs whose end was deleted between them stay two; that alone, or new formatting, is no change', async () => {
    const formatted = '<w:r><w:rPr><w:b/><w:rPrChange w:id="3" w:author="Ada Example"><w:rPr/></w:rPrChange></w:rPr><w:t>bold</w:t></w:r>'
    expect(await changed(p('One.', ended('del')) + p('Two.') + p(formatted))).toEqual(['One.\n\nTwo.\n\n**bold**', 0])
  })

  test('moved text is in both places and counts once', async () => {
    const from = `<w:moveFromRangeStart w:id="1" w:name="move1" w:author="Ada Example"/>${change('moveFrom', 'Moved text.')}<w:moveFromRangeEnd w:id="1"/>`
    const to = `<w:moveToRangeStart w:id="2" w:name="move1" w:author="Ada Example"/>${change('moveTo', 'Moved text.')}<w:moveToRangeEnd w:id="2"/>`
    expect(await changed(p(from) + p('Between.') + p(to))).toEqual(['[moved away from here: Moved text.]\n\nBetween.\n\n[moved here: Moved text.]', 1])
    expect(await changed(p(change('moveFrom', 'x1')) + p(change('moveTo', 'x1')))).toEqual(['[moved away from here: x1]\n\n[moved here: x1]', 1])
  })

  test('a deleted row stays in the table, marked; rows next to each other are one change, also when their text has no change of its own', async () => {
    const mark = (kind: string) => `<w:${kind} w:id="5" w:author="Ada Example"/>`
    const rows = [['Plan', 'Price'], row([cell(p(change('del', 'Old'))), cell(p(change('del', '10')))], mark('del')), row(['Older', '20'], mark('del')), ['Kept', '30'], row(['New', ''], mark('ins'))]
    expect(await changed(table(rows))).toEqual(['| Plan | Price |\n| --- | --- |\n| [deleted: Old] | [deleted: 10] |\n| [deleted: Older] | [deleted: 20] |\n| Kept | 30 |\n| [inserted: New] |  |', 2])
    expect(await changed(table([['A', 'B'], ['1', cell('two', mark('cellIns'))]]))).toEqual(['| A | B |\n| --- | --- |\n| 1 | [inserted: two] |', 1])
  })

  test('a deleted picture is named; struck-through words that stay do not take a deleted word in; a note has changes too', async () => {
    const picture = '<w:r><w:drawing/></w:r>'
    expect(await changed(p(run('Plan') + change('del', picture)))).toEqual(['Plan[deleted: picture]', 1])
    const { markdown, notes } = await convert({
      body: p(run('old ', STRIKE) + change('del', run('gone ', STRIKE)) + run('rule', STRIKE) + '<w:r><w:footnoteReference w:id="2"/></w:r>'),
      parts: { footnotes: `<w:footnote w:id="2">${p(run('Since ') + change('ins', '2027'))}</w:footnote>` },
    })
    expect(markdown).toStartWith('~~old [deleted: gone] rule~~ (removed)')
    expect(markdown).toContain('Since [inserted: 2027]')
    expect(notes).toEqual([{ code: 'struck_text', count: 1, places: [] }, { code: 'open_changes', count: 2, places: [] }])
  })

  test('a file whose changes were all accepted has none', async () => {
    expect(await changed(p('We answer within 5 days.'))).toEqual(['We answer within 5 days.', 0])
  })
})

describe('comments', () => {
  test('in a list, a table, a heading and a note a comment stands where it does not break them; its lines are one', async () => {
    const list = (text: string, id?: number) => p(run(text) + (id === undefined ? '' : commentHere(id)), '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>')
    const { markdown, notes } = await convert({
      body:
        p(run('Rules') + commentHere(1), '<w:pStyle w:val="Heading1"/>') +
        list('first', 2) +
        list('second') +
        table([['A', cell(p(run('B') + commentHere(3)), '<w:gridSpan w:val="2"/>')], ['1', '2', '3']]) +
        p(run('Text') + '<w:r><w:footnoteReference w:id="2"/></w:r>'),
      parts: {
        comments: comment(1, 'about the title') + comment(2, 'line one\nline two') + comment(3, 'a | b') + comment(4, 'in the note') + comment(5, ''),
        footnotes: `<w:footnote w:id="2">${p(run('Note') + commentHere(4))}</w:footnote>`,
        numbering: '<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>',
      },
    })
    expect(markdown).toBe(
      '# Rules\n\n[Comment 1: about the title]\n\n1.  first [Comment 2: line one / line two]\n2.  second\n\n| A | B [Comment 3: a \\| b] | B |\n| --- | --- | --- |\n| 1 | 2 | 3 |\n\nText\\[1\\]\n\n1.  Note [Comment 4: in the note] ↑\n\n[Comment 5: (no text)]',
    )
    expect(notes).toEqual([{ code: 'comments', count: 5, places: [] }])
    // the heading's comment is not part of the heading in search
    expect(chunkMarkdown(markdown).every((c) => c.headingText === 'Rules')).toBe(true)
  })

  test('replies in their order, also a reply to a reply; a state that answers itself is no loop', async () => {
    const parts = {
      comments: comment(1, 'question') + comment(2, 'first answer') + comment(3, 'second answer') + comment(4, 'alone'),
      commentsExtended: commentState(1, { resolved: true }) + commentState(2, { answers: 1 }) + commentState(3, { answers: 2 }) + commentState(4, { answers: 4 }),
    }
    expect(await markdownOf({ body: p(run('Text.') + commentHere(1) + commentHere(2) + commentHere(3)) + p(run('More.') + commentHere(4)), parts })).toBe(
      'Text.\n\n[Comment 1: question] [Reply to comment 1: first answer] [Reply to comment 1: second answer] (resolved)\n\nMore.\n\n[Comment 2: alone]',
    )
  })

  test('2,000 comments with replies', async () => {
    const ids = Array.from({ length: 2000 }, (_, i) => i)
    const started = performance.now()
    const { markdown, notes } = await convert({ body: ids.map((i) => p(run(`Paragraph ${i}.`) + commentHere(i))).join(''), parts: { comments: ids.map((i) => comment(i, `Remark ${i}`)).join('') } })
    expect(performance.now() - started).toBeLessThan(10_000)
    expect(notes).toEqual([{ code: 'comments', count: 2000, places: [] }])
    expect(markdown).toContain('Paragraph 1999.\n\n[Comment 2000: Remark 1999]')
  }, 20_000)
})

describe('page headers and footers', () => {
  const both = '<w:headerReference w:type="default" r:id="header1"/><w:headerReference w:type="first" r:id="header2"/><w:headerReference w:type="even" r:id="header3"/><w:footerReference w:type="default" r:id="footer1"/>'
  const parts = { header1: p('Policy 7') + p('DRAFT'), header2: p('Cover'), header3: p('Even'), footer1: p(run('Seite ') + field('PAGE \\* MERGEFORMAT', '3') + run(' von ') + field('NUMPAGES', '9')) }

  test('each that Word shows, once; one for the first or the even pages only when it is switched on', async () => {
    expect(await markdownOf({ body: p('Text.') + section(both), parts })).toBe('Page header: Policy 7 / DRAFT\n\nText.')
    expect(await markdownOf({ body: p('Text.') + section(both + '<w:titlePg/>'), parts })).toBe('Page header: Policy 7 / DRAFT\n\nPage header: Cover\n\nText.')
    expect(await markdownOf({ body: p('Text.') + section(both + '<w:titlePg w:val="0"/>'), parts: { ...parts, settings: '<w:evenAndOddHeaders/>' } })).toBe('Page header: Policy 7 / DRAFT\n\nPage header: Even\n\nText.')
    // a second section with the same text, and one that has none of its own
    const later = { ...parts, header4: p('Policy 7') + p('DRAFT') }
    expect(await markdownOf({ body: p('One.', section(both)) + p('Two.', section('<w:headerReference w:type="default" r:id="header4"/>')) + p('Three.') + section(''), parts: later })).toBe('Page header: Policy 7 / DRAFT\n\nOne.\n\nTwo.\n\nThree.')
  })

  test('a page number goes with the words around it, other fields and numbers stay; a watermark and an open change are read', async () => {
    const simple = '<w:fldSimple w:instr=" PAGE "><w:r><w:t>4</w:t></w:r></w:fldSimple>'
    const header = {
      header1: p(run('Contract 4711 – p. ') + simple + run(' | ') + field('DATE', '1 May 2026')) + p(run('Valid ') + change('del', 'until 2025') + run(' always')),
      footer1: p(simple) + `<w:p><w:r><w:pict><v:shape><v:textpath string="DO NOT  COPY"/></v:shape></w:pict></w:r></w:p>`,
    }
    const { markdown, notes } = await convert({ body: p('Text.') + section(both), parts: header })
    expect(markdown).toBe('Page header: Contract 4711 – | 1 May 2026 / Valid [deleted: until 2025] always\n\nPage watermark: DO NOT COPY\n\nText.')
    expect(notes).toEqual([{ code: 'open_changes', count: 1, places: [] }])
  })
})

describe('what mammoth leaves out', () => {
  const M = 'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"'
  const formula = (inside: string) => `<m:oMath ${M}>${inside}</m:oMath>`
  const t = (text: string) => `<m:r><m:t>${text}</m:t></m:r>`
  const e = (text: string, name = 'e') => `<m:${name}>${text.startsWith('<') ? text : t(text)}</m:${name}>`

  test('a simple field, a custom XML element, turned text, tabs and breaks of other kinds', async () => {
    const field = `<w:fldSimple w:instr=" REF clause ">${run('clause 7')}</w:fldSimple>`
    expect(await markdownOf(p(run('See ') + field + run('.')))).toBe('See clause 7.')
    expect(await markdownOf(p(run('Call ') + `<w:bdo w:val="ltr">${run('555-0100')}</w:bdo><w:dir w:val="rtl">${run(' now', STRIKE)}</w:dir>`))).toBe('Call 555-0100 ~~now~~ (removed)')
    expect(await markdownOf(`<w:customXml w:element="clause"><w:customXmlPr/>${p('One.')}${table([['A', 'B'], ['1', '2']])}</w:customXml>`)).toBe('One.\n\n| A | B |\n| --- | --- |\n| 1 | 2 |')
    expect(await markdownOf(p('<w:r><w:t>One</w:t><w:cr/><w:t>Two</w:t><w:ptab w:relativeTo="margin" w:alignment="right" w:leader="none"/><w:t>Three</w:t></w:r>'))).toBe('One  \nTwo Three')
  })

  test('the words under ruby signs, without the signs', async () => {
    const ruby = (base: string, sign: string) => `<w:r><w:ruby><w:rubyPr/><w:rt>${run(sign)}</w:rt><w:rubyBase>${run(base)}</w:rubyBase></w:ruby></w:r>`
    expect(await markdownOf(p(ruby('東京', 'とうきょう') + run('都の') + ruby('規則', 'きそく')))).toBe('東京都の規則')
  })

  test('text in a shape of any form, also when only the newer way to write it is there', async () => {
    const box = (text: string) => `<w:txbxContent>${p(text)}</w:txbxContent>`
    const newer = (text: string) => `<w:drawing><wp:inline xmlns:wp="urn:wp"><wps:wsp xmlns:wps="urn:wps"><wps:txbx>${box(text)}</wps:txbx></wps:wsp></wp:inline></w:drawing>`
    const twice = (choice: string, older: string) => p(`<w:r><mc:AlternateContent><mc:Choice Requires="wps">${choice}</mc:Choice>${older}</mc:AlternateContent></w:r>`)
    const body = [
      p(`<w:r><w:pict><v:group><v:oval><v:textbox>${box('Received')}</v:textbox></v:oval><v:polyline><v:textbox>${box('Checked')}</v:textbox></v:polyline></v:group></w:pict></w:r>`),
      twice(newer('Paid'), `<mc:Fallback><w:pict><v:oval><v:textbox>${box('Paid')}</v:textbox></v:oval></w:pict></mc:Fallback>`),
      twice(newer('Refused'), ''),
      twice(newer('Closed'), '<mc:Fallback><w:pict><v:shape/></w:pict></mc:Fallback>'),
      p(`<w:r>${newer('Reopened')}</w:r>`),
    ]
    expect(await markdownOf(body.join(''))).toBe('Received\n\nChecked\n\nPaid\n\nRefused\n\nClosed\n\nReopened')
  })

  test('a formula is read as a line of text, in its sentence, struck through, and in a block of several', async () => {
    const power = `<m:sSup>${e('x')}${e('2', 'sup')}</m:sSup>`
    expect(await markdownOf(p(run('Fee: ') + formula(t('F=') + `<m:f><m:fPr/>${e(t('a') + t('+b'), 'num')}${e('100', 'den')}</m:f>`) + run(' per day.')))).toBe('Fee: F=(a+b)/100 per day.')
    expect(await markdownOf(p(`<m:oMathPara ${M}>${formula(t('y=') + power)}${formula(t('z=1'))}</m:oMathPara>`))).toBe('y=x^2  \nz=1')
    const { formulaText } = await import('../convert/office-math.ts')
    const { parseXml } = await import('../convert/xml.ts')
    const read = (inside: string) => formulaText(parseXml(formula(inside)).documentElement)
    const chr = (settings: string, name: string, value: string) => `<m:${settings}><m:${name} m:val="${value}"/></m:${settings}>`
    expect(
      [
        `<m:sSubSup>${e('R')}${e('max', 'sub')}${e('n-1', 'sup')}</m:sSubSup>`,
        `<m:rad>${e('', 'deg').replace(t(''), '')}${e('2x')}</m:rad>`,
        `<m:rad>${e('3', 'deg')}${e('x+1')}</m:rad>`,
        `<m:nary>${chr('naryPr', 'chr', '∑')}${e('i=1', 'sub')}${e('n', 'sup')}${e('i')}</m:nary>`,
        `<m:d>${e('a')}${e('b')}</m:d>`,
        `<m:d><m:dPr><m:begChr m:val="{"/><m:endChr m:val=""/></m:dPr>${e(`<m:eqArr>${e('0, &amp;x&lt;1')}${e('1, &amp;x≥1')}</m:eqArr>`)}</m:d>`,
        `<m:func>${e('sin', 'fName')}${e(`<m:d>${e('x')}</m:d>`)}</m:func>`,
        `<m:m><m:mr>${e('a')}${e('b')}</m:mr><m:mr>${e('c')}${e('d')}</m:mr></m:m>`,
        `<m:func>${e(`<m:limLow>${e('min')}${e('x', 'lim')}</m:limLow>`, 'fName')}${e('f')}</m:func>`,
        `<m:f>${chr('fPr', 'type', 'noBar')}${e('n', 'num')}${e('k', 'den')}</m:f>`,
        `<m:acc>${e('x')}</m:acc>`,
        `<w:del xmlns:w="urn:w">${t('old')}</w:del>${t('new')}`,
      ].map(read),
    ).toEqual(['R_max^(n-1)', '√2x', '√[3](x+1)', '∑_(i=1)^n i', '(a|b)', '{0, x<1; 1, x≥1', 'sin (x)', '[a, b; c, d]', 'min_x f', 'n over k', 'x\u0302', 'new'])
  })
})

test('changes, comments, struck-through text and a header in one file; right-to-left text', async () => {
  const { markdown, notes } = await convert({
    body: p(run('العودة خلال ') + change('del', 'يومين') + change('ins', 'خمسة أيام') + commentHere(0), '<w:bidi/>') + p(run('Refunds within 14 days', STRIKE)) + section('<w:headerReference w:type="default" r:id="header1"/>'),
    parts: { header1: p('مسودة'), comments: comment(0, 'لا') },
  })
  expect(markdown).toBe('Page header: مسودة\n\nالعودة خلال [deleted: يومين][inserted: خمسة أيام]\n\n[Comment 1: لا]\n\n~~Refunds within 14 days~~ (removed)')
  expect(notes.map((n) => [n.code, n.count])).toEqual([['struck_text', 1], ['open_changes', 2], ['comments', 1]])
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

  test('a merged cell of a billion columns covers the columns the table has', async () => {
    expect(await markdownOf(table([[cell('wide', '<w:gridSpan w:val="1000000000"/>')], ['a', 'b']]))).toBe('| wide | wide |\n| --- | --- |\n| a | b |')
  })
})

describe('the numbers Word works out (SCP-1)', () => {
  const CHAPTERS = listOf(1, [
    listLevel(0, 'decimal', '%1', '<w:pStyle w:val="Heading1"/>'),
    listLevel(1, 'decimal', '%1.%2', '<w:pStyle w:val="Heading2"/>'),
    listLevel(2, 'decimal', '%1.%2.%3'),
    listLevel(3, 'lowerLetter', '(%4)'),
  ])
  const STYLES = [1, 2].map((n) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:pPr><w:numPr>${n > 1 ? `<w:ilvl w:val="${n - 1}"/>` : ''}<w:numId w:val="1"/></w:numPr></w:pPr></w:style>`).join('')

  test('chapters, demands and their parts keep the numbers a reader sees', async () => {
    const markdown = await markdownOf({
      body: [
        heading('Scope'),
        heading('Requirements'),
        heading('Sign-in', 2),
        p('The supplier shall offer single sign-on.', inList(1, 2)),
        p('The supplier shall lock an account:', inList(1, 2)),
        p('after five wrong passwords', inList(1, 3)),
        p('after 90 days without a sign-in', inList(1, 3)),
        heading('Reports', 2),
        p('The system shall print a report.', inList(1, 2)),
      ].join(''),
      parts: { styles: STYLES, numbering: CHAPTERS + listNamed(1) },
    })
    expect(markdown.split(/\n+/)).toEqual(
      [
        '# 1 Scope',
        '# 2 Requirements',
        '## 2.1 Sign-in',
        '2.1.1 The supplier shall offer single sign-on.',
        '2.1.2 The supplier shall lock an account:',
        '(a) after five wrong passwords',
        '(b) after 90 days without a sign-in',
        '## 2.2 Reports',
        '2.2.1 The system shall print a report.',
      ],
    )
  })

  test('a list that Markdown numbers the same way stays a list, bullets too', async () => {
    const numbering = listOf(1, [listLevel(0, 'decimal', '%1.'), listLevel(1, 'bullet', '•')]) + listNamed(1)
    expect(await markdownOf({ body: [p('one', inList(1)), p('part', inList(1, 1)), p('two', inList(1))].join(''), parts: { numbering } })).toBe('1.  one\n    *   part\n2.  two')
  })

  test('a list with a text between its items goes on counting; another list of the same kind that starts anew does not', async () => {
    const numbering = listOf(1, [listLevel(0, 'decimal', '%1.')]) + listNamed(1) + listNamed(2, 1, '<w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride>')
    const body = [p('one', inList(1)), p('Between.'), p('two', inList(1)), p('Anew.'), p('first', inList(2)), p('second', inList(2))].join('')
    expect(await markdownOf({ body, parts: { numbering } })).toBe('1\\. one\n\nBetween.\n\n2\\. two\n\nAnew.\n\n1\\. first\n\n2\\. second')
  })

  test('a word in the number, leading zeros, Roman numbers and letters after z', async () => {
    const numbering = listOf(1, [listLevel(0, 'decimalZero', 'REQ-%1')]) + listOf(2, [listLevel(0, 'upperRoman', '%1.')]) + listOf(3, [listLevel(0, 'upperLetter', '%1)')]) + [1, 2, 3].map((n) => listNamed(n)).join('')
    const body = [p('print', inList(1)), p('save', inList(1)), ...Array.from({ length: 4 }, (_, i) => p(`part ${i}`, inList(2))), ...Array.from({ length: 28 }, (_, i) => p(`item ${i}`, inList(3)))].join('')
    const lines = (await markdownOf({ body, parts: { numbering } })).split('\n\n')
    expect([lines[0], lines[1], lines[5], lines[6], lines[33]]).toEqual(['REQ-01 print', 'REQ-02 save', 'IV. part 3', 'A) item 0', 'BB) item 27'])
  })

  test('a table whose first column is only numbers has them', async () => {
    const numbering = listOf(1, [listLevel(0, 'decimal', '%1')]) + listNamed(1)
    const numbered = cell(`<w:p><w:pPr>${inList(1)}</w:pPr></w:p>`)
    expect(await markdownOf({ body: table([['No.', 'Demand'], [numbered, 'Print'], [numbered, 'Save']]), parts: { numbering } })).toBe('| No. | Demand |\n| --- | --- |\n| 1 | Print |\n| 2 | Save |')
  })

  test('a paragraph taken out of its style’s list has no number, and an empty one counts without a line of its own', async () => {
    const body = [heading('Scope'), p('Annex', '<w:pStyle w:val="Heading1"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="0"/></w:numPr>'), p('', '<w:pStyle w:val="Heading1"/>'), heading('Terms')].join('')
    expect(await markdownOf({ body, parts: { styles: STYLES, numbering: CHAPTERS + listNamed(1) } })).toBe('# 1 Scope\n# Annex\n# 3 Terms')
  })
})
