/** What an agent reads in a document: the same as people, as Markdown, with a mark for each block. */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { docsWorld, linesOf } from './google-docs-world.ts'

const w = docsWorld()
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const by = (document: string, ...requests: JsonObject[]) => w.tell('change_document', { document, requests })

/** Written as Markdown and read again: the same, letter by letter. */
export const BOTH_WAYS: ReadonlyArray<readonly [string, string]> = [
  ['headings', '# One\n\n## Two\n\n### Three\n\n#### Four\n\n##### Five\n\n###### Six\n\nText.'],
  ['looks', 'A **bold**, an *italic*, a ~~struck~~, a `code`, a ***bold italic*** and a [link](https://acme.test/a?b=1&c=2) word.'],
  ['looks in looks', '**All bold with *italic* in it** and [**a bold link**](https://acme.test/).'],
  ['a list with dots', '- one\n- two\n  - two a\n    - two a i\n  - two b\n- three'],
  ['a list with numbers', '1. one\n2. two\n   1. two one\n   2. two two\n3. three'],
  ['both kinds in one', '1. one\n   - a\n   - b\n2. two'],
  ['boxes', '- [ ] first\n- [ ] second'],
  ['a table', '| Item | Price |\n| --- | --- |\n| Ink | 7 |\n| **Paper** | [9](https://acme.test/9) |'],
  ['a table with signs of a table', '| a \\| b | c |\n| --- | --- |\n| `x` |  |'],
  ['a table between two paragraphs', 'Before.\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nAfter.'],
  ['two lists with words between', '- a\n- b\n\nBetween.\n\n1. c\n2. d'],
  ['emoji and signs of all kinds', '# 🎉 Fête 日本語 👩‍👩‍👧\n\nПривет, *мир* 🇩🇪 – “quoted” … ½ €'],
  ['from right to left', '# שלום\n\nزيارة **مهمة** اليوم.\n\n- واحد\n- اثنان'],
  ['signs that mean something in Markdown', '2 * 3 * 4 is \\_not\\_ italic, # no heading, [no link] and \\`no code\\`.'],
  ['a line that looks like a list', '\\- no list\n\n1\\. no list either\n\n\\# no heading\n\n\\> no quote'],
  ['one word', 'Word'],
  ['a long line', `${'All work and no play makes a dull day. '.repeat(400).trim()}`],
  ['many paragraphs', Array.from({ length: 200 }, (_, i) => `Paragraph ${i + 1}.`).join('\n\n')],
]
describe('Markdown there and back', () => {
  test.each(BOTH_WAYS)('%s', async (_, text) => {
    const { document } = await w.out('make-document', { name: 'Both ways', text })
    expect(await w.text(document)).toBe(text)
    // what was read is put into another one, and is the same there
    const second = await w.document('')
    await w.done('insert-text', { document: second, text: await w.text(document) })
    expect(await w.text(second)).toBe(text)
    // and with a third way: the file that Google itself makes of a text
    const { tabs: [one] } = await w.raw(document)
    const { tabs: [other] } = await w.raw(second)
    const looks = (tab: any) => linesOf({ tabs: [tab] }).map((line) => line.replace(/^\S+ /, ''))
    expect(looks(other)).toEqual(looks(one))
  })
})

describe('a document', () => {
  test('of 300 pages is read in parts that are whole together', async () => {
    const page = (i: number) => `## Page ${i}\n\n${`This is what stands on page ${i}, and it is said several times. `.repeat(22).trim()}\n\n| Page | ${i} |\n| --- | --- |\n| Next | ${i + 1} |`
    const text = Array.from({ length: 300 }, (_, i) => page(i + 1)).join('\n\n')
    const document = await w.document(text)
    const parts: string[] = []
    const marks = new Set<string>()
    let from: string | null = null
    for (let time = 0; ; time++) {
      const { output, notes } = await w.done('read-document', { document, ...(from !== null && { from }) }) as any
      expect(output.text.length).toBeLessThan(40_000)
      parts.push(output.text)
      for (const [, mark] of output.text.matchAll(/^\[([^\]]+)\] /gm)) { expect({ mark, isNew: !marks.has(mark) }).toEqual({ mark, isNew: true }); marks.add(mark) }
      if (output.next === null) break
      expect(notes[0]).toMatch(/longer than one answer/)
      from = output.next
      expect(time).toBeLessThan(60)
    }
    expect(parts.length).toBeGreaterThan(5)
    const all = parts.join('\n')
    for (const i of [1, 2, 150, 299, 300]) expect(all).toContain(`## Page ${i}\n`)
    expect(all.match(/## Page /g)).toHaveLength(300)
    expect(all.match(/\| Next \| /g)).toHaveLength(300)
    const { count, places } = await w.out('find-in-document', { document, find: 'on page 299,' })
    expect([count, places.length]).toEqual([22, 1])
    const started = performance.now()
    await w.done('replace-text', { document, block: places[0].block, find: 'on page 299,', text: 'on the last page but one,' })
    expect(performance.now() - started).toBeLessThan(5_000)
    expect((await w.out('find-in-document', { document, find: 'on the last page but one,' })).count).toBe(22)
  }, 60_000)
  test('that is empty', async () => {
    const document = await w.document('')
    expect(await w.read(document)).toMatchObject({ title: 'Contract', next: null, pictures: [], places: [], comments: [], proposals: [] })
    expect(await w.text(document)).toBe('')
    expect(await w.out('find-in-document', { document, find: 'x' })).toMatchObject({ count: 0, places: [] })
  })
  test('with several tabs, all or one of them', async () => {
    const document = await w.document('First tab.')
    await by(document, { addDocumentTab: { tabProperties: { title: 'Prices 🎉' } } })
    const { tabs: [, { tab }] } = await w.read(document)
    await by(document, { insertText: { text: 'Second tab.', location: { index: 1, tabId: tab } } })
    const { text, tabs } = await w.read(document, { marks: false })
    expect(tabs).toMatchObject([{ title: expect.any(String), level: 1 }, { tab, title: 'Prices 🎉', level: 1 }])
    expect(text).toMatch(/First tab\.[\s\S]*Prices 🎉[\s\S]*Second tab\./)
    for (const one of [tab, 'Prices 🎉', 'prices 🎉']) {
      const { text: alone } = await w.read(document, { tab: one, marks: false })
      expect(alone).toContain('Second tab.')
      expect(alone).not.toContain('First tab.')
    }
    await w.refused('read-document', { document, tab: 'Annex' }, /no tab "Annex".*"Prices 🎉"/)
    expect(await w.out('find-in-document', { document, find: 'tab' })).toMatchObject({ count: 2, places: [{ where: 'text' }, { where: 'text', tab: 'Prices 🎉' }] })
  })
  test('with a picture, a header, a footer, a note and a place with a name', async () => {
    const document = await w.document('# Title\n\nWords with a note here.\n\nThe end.')
    await w.tell('put_in_document', { document, what: 'picture', at: 'The end.', words: 'Our house', base64: PNG })
    await w.done('write-header', { document, text: 'Acme · confidential' })
    await w.done('write-footer', { document, text: 'Page' })
    await w.done('add-footnote', { document, block: await w.mark(document, 'Words'), behind: 'note', text: 'A small one' })
    await w.done('name-a-place', { document, name: 'the end', block: await w.mark(document, 'The end') })
    const read = await w.read(document)
    expect(read).toMatchObject({ pictures: [{ picture: expect.any(String), title: 'Our house', isDrawing: false, block: await w.mark(document, 'The end') }], places: [{ name: 'the end', block: await w.mark(document, 'The end') }] })
    for (const words of ['Acme · confidential', 'Page', 'A small one', '[^1]']) expect(read.text).toContain(words)
    expect(await w.read(document, { marks: false })).toMatchObject({ header: 'Acme · confidential', footer: 'Page' })
    expect((await w.out('find-in-document', { document, find: 'a' })).places.map(({ where }: any) => where)).toEqual(expect.arrayContaining(['text', 'header', 'footer', 'footnote']))
  })
  test('that this account may only read', async () => {
    const document = await w.document('# Theirs\n\nOnly to read.', { in: 'eddie' })
    await w.refused('read-document', { document }, /./, 'not_found').catch(async () => w.refused('read-document', { document }, /./, 'not_allowed'))
    await w.tell('share_file', { file: document, with: 'mia', role: 'reader' })
    const { output, notes } = await w.done('read-document', { document }) as any
    expect(output).toMatchObject({ title: 'Contract', state: null })
    expect(output.text).toContain('Only to read.')
    expect(notes).toEqual([expect.stringMatching(/may only read the document/)])
    const block = await w.mark(document, 'Only')
    for (const [action, input] of [['replace-text', { find: 'Only', text: 'Also' }], ['delete-block', { block }], ['insert-text', { text: 'x' }], ['write-header', { text: 'x' }]] as const) {
      const outcome = await w.ask(action, { document, ...input })
      expect({ action, ...outcome }).toMatchObject({ action, kind: expect.stringMatching(/refused|not_sent/), message: expect.stringMatching(/may only read this document/) })
    }
    expect((await w.ask('write-comment', { document, block, text: 'x' })).kind).toBe('refused')
    expect(await w.out('find-in-document', { document, find: 'only' })).toMatchObject({ count: 1, state: null })
  })
  test('that is none', async () => {
    const word = (await w.tell('file', { in: 'mia', name: 'Offer.docx', text: 'x', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })).id
    const book = (await w.tell('file', { in: 'mia', name: 'Book', type: 'spreadsheet' })).id
    for (const document of [word, book]) await w.refused('read-document', { document }, /no document of Google Docs/)
    expect(await w.ask('read-document', { document: '1NobodyHasThisOneAnywhere' })).toMatchObject({ code: 'not_found' })
    for (const document of ['no', '../secret', 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjK/edit', 'a b c d e f']) await w.refused('read-document', { document }, /number of a document, or its address/)
  })
  test('by its address, however people copy it', async () => {
    const document = await w.document('Hello.')
    for (const address of [`https://docs.google.com/document/d/${document}/edit`, `https://docs.google.com/document/d/${document}/edit?tab=t.0#heading=h.abc`, `https://docs.google.com/document/u/1/d/${document}/`, ` ${document} `]) expect(await w.read(address)).toMatchObject({ document, title: 'Contract' })
  })
  test('from a mark on, and words with other quotation marks', async () => {
    const document = await w.document('One.\n\nTwo “quoted” – words.\n\nThree.')
    const from = await w.mark(document, 'Two')
    const { text } = await w.read(document, { from })
    expect(text).toStartWith(`[${from}] Two`)
    expect(text).toContain('Three.')
    const { output, notes } = await w.done('find-in-document', { document, find: '"quoted" - words' }) as any
    expect(output).toMatchObject({ count: 1, places: [{ block: from }] })
    expect(notes).toEqual([expect.stringMatching(/other quotation marks/)])
  })
})
