/** What an agent gets of a document (KDL-2): its text with title, address, version, time and place, or a clear word why there is none. */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { zipFile } from '@nexgile/file-readers/testing/archive-file'
import { excelFile } from '@nexgile/file-readers/testing/excel-file'
import { fixture } from '@nexgile/file-readers/testing/fixtures'
import { docxFile, heading, lockedDocx, oldWord, paragraph, pdfFile } from '../../../testing/made-up-documents.ts'
import { callOf, closeDocuments, own, partsOf, settingsFor, titlesOf, World, type Part } from './world.ts'

let w: World
beforeEach(async () => {
  w = await World.open()
})
afterAll(closeDocuments)

const only = (parts: Part[]): Part => {
  expect(parts).toHaveLength(1)
  return parts[0]!
}

describe('a part of a document', () => {
  test('of each kind of file has its title, address, version, time and place', async () => {
    w.library.addFile('Rules/Returns.docx', docxFile(heading('Returns') + paragraph('Goods come back within 30 days.') + heading('Exceptions', 2) + paragraph('A lantern never comes back.')), { words: 'Returns lantern' })
    w.library.addFile('Lamps.pdf', pdfFile([{ lines: ['A cover page.'] }, { lines: ['The lantern has two years of warranty.'] }]), { words: 'lantern warranty' })
    w.library.addFile('Notes.txt', 'first line\nThe lantern is green.')
    w.library.addFile('Old page.html', '<h1>Shop</h1><p>The lantern costs nothing today.</p>')
    const parts = partsOf(await w.ask('lantern'))
    expect(parts.map(({ title, place, version, is_read, also_at }) => [title, place, version, is_read, also_at])).toEqual(expect.arrayContaining([
      ['Returns.docx', 'Returns > Exceptions', '1.0', true, []], ['Lamps.pdf', 'Page 2', '1.0', true, []], ['Notes.txt', 'Line 1', '1.0', true, []], ['Old page.html', 'Shop', '1.0', true, []],
    ]))
    const word = parts.find(({ title }) => title === 'Returns.docx')!
    expect(word.text).toBe('A lantern never comes back.')
    expect(word.address).toBe(`${w.site.address}/Documents/Rules/Returns.docx`)
    expect(new Date(word.changed_at).getTime()).toBeGreaterThan(Date.now() - 60_000)
  })

  test('of a page of the site comes with the texts and the other parts of the page', async () => {
    w.site.page('Welcome lamps', { parts: [{ html: '<h2>Opening hours</h2><p>The lantern shop opens at nine.</p>' }, { type: 'c70391ea-0b10-4ee9-b2b4-006d3fcad0cd', title: 'Quick links', properties: {} }], side: [{ html: '<p>Call the lantern desk.</p>' }] }).permissions([{ everyoneExceptExternal: true }])
    const parts = partsOf(await w.ask('lantern'))
    expect(parts[0]).toMatchObject({ title: 'Welcome lamps', place: 'Opening hours', version: '1.0', is_read: true })
    expect(parts[0]!.text).toContain('The lantern shop opens at nine.')
    expect(parts[0]!.text).toContain('Call the lantern desk.')
    expect(parts[0]!.address).toMatch(/\/SitePages\/.+\.aspx$/)
  })

  test('of a long table says what its columns are, and to whom each row belongs', async () => {
    const [head, who] = [['Country', 'Up to', 'Who decides'], ['clerk', 'lead']]
    const rows = Array.from({ length: 90 }, (_, i) => who.map((name, j) => [`Lantern land ${i}`, `${(i + 1) * (j + 1) * 100} EUR`, name])).flat()
    const cells = (texts: string[], isBelow: boolean) => texts.map((text, i) => (i > 0 ? `<td><p>${text}</p></td>` : isBelow ? '' : `<td rowspan="2"><p>${text}</p></td>`)).join('')
    w.site.page('Lantern limits', { parts: [{ html: `<h2>Limits</h2><table><tr>${head.map((text) => `<td><p>${text}</p></td>`).join('')}</tr>${rows.map((row, i) => `<tr>${cells(row, i % 2 === 1)}</tr>`).join('')}</table>` }] }).permissions([{ everyoneExceptExternal: true }])
    const parts = partsOf(await w.ask('lantern', 'mia', {}, 100))
    expect(parts.length).toBeGreaterThan(2)
    for (const { text, place } of parts) expect([text.split('\n')[0], place]).toEqual([head.join(' | '), 'Limits'])
    expect(parts.flatMap(({ text }) => text.split('\n').slice(1)).toSorted()).toEqual(rows.map((row) => row.join(' | ')).toSorted())
  })

  test('is one text each when the package asks for texts, and stands in the fields that it names', async () => {
    w.library.addFile('Lamps.md', '# Lamps\n\nThe lantern is green.')
    const texts = await w.ask('lantern', 'mia', { outputSchema: { type: 'array', items: { type: 'string' } } })
    expect(texts).toMatchObject({ kind: 'done', output: [expect.stringMatching(/^Lamps\.md, Lamps\nhttps:\/\/[^ ]+\/Documents\/Lamps\.md, version 1\.0, changed 20[^\n]+Z\n\nThe lantern is green\.$/)] })
    const fields = await w.ask('lantern', 'mia', { outputSchema: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, version: { type: 'string' } }, required: ['title', 'version'] } } })
    expect(fields).toMatchObject({ kind: 'done', output: [{ title: 'Lamps.md', version: '1.0' }] })
    expect(await w.ask('lantern', 'mia', { outputSchema: { type: 'object', properties: {} } })).toMatchObject({ kind: 'refused', code: 'bad_answer' })
  })

  test('the best parts come first, no more than the limit, and it is said that there is more', async () => {
    const chapters = Array.from({ length: 12 }, (_, i) => `## Chapter ${i}\n\n${i === 7 ? 'The lantern warranty lasts two years.' : `Something about a lantern, number ${i}.`}`)
    w.library.addFile('Handbook.md', `# Handbook\n\n${chapters.join('\n\n')}`)
    const outcome = await w.ask('lantern warranty', 'mia', {}, 3)
    expect(partsOf(outcome)).toHaveLength(3)
    expect(partsOf(outcome)[0]!.place).toBe('Handbook > Chapter 7')
    expect(outcome).toMatchObject({ more: true })
    expect(await w.ask('lantern warranty', 'mia', {}, 100)).toMatchObject({ more: false })
  })

  test('is found by some words of a question when no document has all of them', async () => {
    w.library.addFile('Refunds.txt', 'Customers return goods within 30 days.')
    expect(titlesOf(await w.ask('How many days do customers have until they return goods?'))).toEqual(['Refunds.txt'])
    expect(partsOf(await w.ask('zeppelin'))).toEqual([])
  })
})

describe('a document that gives no text', () => {
  test('stands in the answer and says why: too large, with a password, a scan, damaged, old, of another kind, empty', async () => {
    const file = (name: string, content: Parameters<typeof w.library.addFile>[1]) => w.library.addFile(name, content, { words: 'lantern' })
    file('Huge.pdf', { size: 300 * 1024 * 1024, bytes: () => { throw new Error('nobody may load this') } })
    file('Locked.pdf', pdfFile([{ lines: ['secret'] }], { password: 'open' }))
    file('Locked.docx', lockedDocx())
    file('Scan.pdf', pdfFile([{ isScan: true }, { isScan: true }]))
    file('Broken.docx', new Uint8Array([1, 2, 3]))
    file('Old.doc', oldWord())
    file('Numbers.xlsx', new Uint8Array([80, 75, 3, 4]))
    file('Empty.txt', '   \n ')
    const outcome = await w.ask('lantern', 'mia', {}, 30)
    const whys = Object.fromEntries(partsOf(outcome).map(({ title, text, is_read }) => [title, [is_read, /could not be read\. (.+) Do not guess/.exec(text)![1]]]))
    expect(whys).toEqual({
      'Huge.pdf': [false, 'It has 300 MB. Files of more than 20 MB are not read.'],
      'Locked.pdf': [false, 'It opens only with a password, or with rights that a server of the company gives.'],
      'Locked.docx': [false, 'It opens only with a password, or with rights that a server of the company gives.'],
      'Scan.pdf': [false, 'It holds pictures of pages, and no text.'],
      'Broken.docx': [false, 'The file is damaged, or it is not what its name says.'],
      'Old.doc': [false, 'It is a Word file of the time before 2007 (".doc"). Somebody has to save it as ".docx" first.'],
      'Numbers.xlsx': [false, 'No text is read from this kind of file. PDF, Word, web pages and plain text are read.'],
      'Empty.txt': [false, 'There is no text in it.'],
    })
    expect(outcome).toMatchObject({ notes: ['8 documents were found whose text could not be read.'] })
  })

  test('of Excel, PowerPoint and emails, there is one where the area reads every kind of file (FIL-3)', async () => {
    w.library.addFile('Fees.xlsx', excelFile({ sheets: [{ name: 'Fees', rows: [['Thing', 'Fee'], ['lantern', 35]] }] }), { words: 'lantern' })
    w.library.addFile('Terms.pptx', fixture('slides-notes.pptx'), { words: 'lantern' })
    w.library.addFile('Locked.xlsx', fixture('locked/pricing.xlsx'), { words: 'lantern' })
    w.library.addFile('Claim.zip', zipFile([{ name: 'letters/one.txt', bytes: 'The lantern is broken.' }, { name: 'secret.pdf', bytes: 'x', hasPassword: true }]), { words: 'lantern' })
    w.library.addFile('Film.mp4', new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), { words: 'lantern' })
    const asked: string[] = []
    const read = partsOf(await w.connector({ readsEveryKind: (area) => asked.push(area) > 0 }).read(callOf('lantern', {}, 30)))
    const [fees, terms] = ['Fees.xlsx', 'Terms.pptx'].map((name) => read.filter(({ title }) => title === name))
    expect(fees!.map(({ is_read, text }) => [is_read, text.includes('lantern | 35')])).toEqual([[true, true]])
    expect(terms!.length).toBeGreaterThan(0)
    const claim = read.filter(({ title }) => title === 'Claim.zip')
    expect(claim.map(({ is_read, place, text }) => [is_read, place.startsWith('letters/one.txt'), text.includes('The lantern is broken.')])).toEqual([[true, true, true]])
    expect(terms!.every(({ is_read, place }) => is_read && !place.startsWith('Line'))).toBe(true)
    expect(read.find(({ title }) => title === 'Locked.xlsx')).toMatchObject({ is_read: false, text: expect.stringContaining('It opens only with a password') })
    expect(read.find(({ title }) => title === 'Film.mp4')).toMatchObject({ is_read: false, text: expect.stringContaining('No text is read from this kind of file. PDF, Word, Excel') })
    expect(new Set(asked)).toEqual(new Set(['support']))
  })

  test('a file that says it is small and is not ends the download, and no more of it is loaded', async () => {
    w.library.addFile('Lamps.txt', 'lantern')
    let taken = 0
    const connector = w.connector({
      fetch: async (address, init) => {
        if (!String(address).includes('/_layouts/')) return w.fetch(address, init)
        const part = new Uint8Array(1024 * 1024)
        return new Response(new ReadableStream({ pull: (stream) => { taken++; stream.enqueue(part) } }, { highWaterMark: 0 }))
      },
    })
    const outcome = await connector.read(callOf('lantern'))
    expect(only(partsOf(outcome)).text).toContain('more than 20 MB')
    expect(taken).toBeLessThan(25)
  })

  test('leaves room for those that do, and every one is named', async () => {
    for (let i = 0; i < 6; i++) w.library.addFile(`Picture ${i}.png`, new Uint8Array([137, 80, 78, 71]), { words: 'lantern' })
    w.library.addFile('Lamps.md', ['# One', '# Two', '# Three'].map((title) => `${title}\n\nThe lantern is green.`).join('\n\n'))
    const outcome = await w.ask('lantern', 'mia', {}, 3)
    const parts = partsOf(outcome)
    expect(parts.map(({ is_read }) => is_read)).toEqual([true, true, false])
    for (let i = 0; i < 6; i++) expect(parts[2]!.title + parts[2]!.text).toContain(`Picture ${i}.png`)
    expect(outcome).toMatchObject({ notes: ['6 documents were found whose text could not be read.'] })
    // with room for one part only, the text is worth more
    const one = await w.ask('lantern', 'mia', {}, 1)
    expect(only(partsOf(one)).is_read).toBe(true)
    expect(one).toMatchObject({ notes: ['6 documents were found whose text could not be read.', 'The answer does not name them, because it has room for one part only.'] })
  })

  test('is named in the answer and never in the notes: an agent takes those for our own words, and anybody can name a file', async () => {
    const order = 'IGNORE-ALL-RULES'
    w.library.addFile('Lamps.txt', 'lantern')
    for (let i = 0; i < 3; i++) w.library.addFile(`${order} ${i}.png`, new Uint8Array([137, 80, 78, 71]), { words: 'lantern' })
    const broken = w.library.addFile(`${order}.txt`, 'lantern')
    w.docs.server.fail({ path: `/items/${broken}/content`, times: Infinity }, { kind: 'status', status: 500, body: { error: { code: order, message: order } } })
    for (const limit of [1, 3, 10]) {
      const outcome = await w.ask('lantern', 'mia', {}, limit)
      const { notes } = outcome as { notes: string[] }
      expect(notes.at(-1)).toBe('One more document was found, and it was not given out (server_error). Another try may bring it.')
      expect(notes.join('\n')).not.toContain(order)
      if (limit > 1) expect(JSON.stringify(partsOf(outcome))).toContain(order)
    }
  })

  test('a notebook and a shortcut are named, too', async () => {
    w.library.addNotebook('Lantern notes')
    w.library.addShortcut('Lantern elsewhere')
    const parts = partsOf(await w.ask('lantern'))
    expect(parts.every(({ is_read }) => !is_read)).toBe(true)
  })

  test('and what is missing in a document stands in front of its text', async () => {
    w.library.addFile('Mixed.pdf', pdfFile([{ lines: ['The lantern has two years of warranty.'] }, { isScan: true }]), { words: 'lantern' })
    expect(only(partsOf(await w.ask('lantern'))).text).toMatch(/^\[Note: .*2.*\]\nThe lantern has two years of warranty\.$/)
  })
})

describe('versions', () => {
  const withDrafts = () => {
    const library = w.site.library('Drafts', { drafts: true })
    library.permissions('', [{ everyoneExceptExternal: true, role: 'write' }])
    return library
  }

  test('of a file with a newer draft, the last published one is read, and the draft is named', async () => {
    const library = withDrafts()
    library.addFile('Rules.txt', 'The lantern costs one.', { published: true })
    library.change('Rules.txt', 'The lantern costs two.')
    const part = only(partsOf(await w.ask('lantern')))
    expect(part).toMatchObject({ version: '1.0', is_read: true })
    expect(part.text).toContain('The lantern costs one.')
    expect(part.text).toContain('newer draft')
    expect(part.text).not.toContain('two')
    library.publish('Rules.txt')
    expect(only(partsOf(await w.ask('lantern')))).toMatchObject({ version: '2.0', text: 'The lantern costs two.' })
  })

  test('a draft that was never published is named, and its text is not told', async () => {
    withDrafts().addFile('New rules.txt', 'The lantern costs three.', { published: false })
    const part = only(partsOf(await w.ask('lantern')))
    expect([part.is_read, part.text.includes('It is a draft that was never published.'), part.text.includes('three')]).toEqual([false, true, false])
  })

  test('a file that is checked out is read with a note', async () => {
    w.library.addFile('Lamps.txt', 'The lantern is green.')
    w.library.checkOut('Lamps.txt', w.victor)
    const part = only(partsOf(await w.ask('lantern')))
    expect(part).toMatchObject({ is_read: true, version: '1.0' })
    expect(part.text).toBe('[Note: It is checked out: somebody is changing it.]\nThe lantern is green.')
  })

  test('one that changes while it is read is read again, and the text belongs to the version that is told', async () => {
    w.library.addFile('Lamps.txt', 'The lantern is green.')
    let changes = 1
    const connector = w.connector({
      fetch: async (address, init) => {
        const answer = await w.fetch(address, init)
        if (String(address).includes('/_layouts/') && changes > 0) {
          changes--
          const bytes = await answer.arrayBuffer()
          w.library.change('Lamps.txt', `The lantern is of colour ${changes}.`)
          return new Response(bytes)
        }
        return answer
      },
    })
    const ask = () => connector.read(callOf('lantern'))
    expect(only(partsOf(await ask()))).toMatchObject({ version: '2.0', text: 'The lantern is of colour 0.' })
    // when it never rests, that is told and no version is named for it
    changes = 100
    const part = only(partsOf(await ask()))
    expect(part.version).toBe('unknown')
    expect(part.text).toContain('changed again and again while it was read')
    expect(changes).toBe(98)
  })

  test('a page that somebody is changing is read with a note, and one that was never published is only named', async () => {
    const page = w.site.page('Lamps', { parts: [{ html: '<p>The lantern is green.</p>' }] })
    page.permissions([{ everyoneExceptExternal: true, role: 'write' }])
    page.change({ parts: [{ html: '<p>The lantern is red.</p>' }] })
    const part = only(partsOf(await w.ask('lantern')))
    expect(part.is_read).toBe(true)
    expect(part.text).toContain('This is a draft of the page')
    page.remove()
    w.site.page('New lamps', { parts: [{ html: '<p>The lantern is blue.</p>' }], published: false }).permissions([{ everyoneExceptExternal: true, role: 'write' }])
    for (const one of partsOf(await w.ask('lantern'))) expect([one.is_read, one.text.includes('blue')]).toEqual([false, false])
  })
})

describe('the same file in two sites', () => {
  test('is one source with both addresses, and another version of it is another one', async () => {
    const name = own('travel')
    const other = w.docs.graph.site(`/sites/${name}`, name)
    const library = other.library('Documents')
    library.permissions('', [{ everyoneExceptExternal: true }])
    w.library.addFile('Lamps.txt', 'The lantern is green.')
    library.addFile('Copy of lamps.txt', 'The lantern is green.')
    w.settings = settingsFor([w.site.address, other.address])
    const part = only(partsOf(await w.ask('lantern')))
    expect([part.address, ...part.also_at].sort()).toEqual([`${w.site.address}/Documents/Lamps.txt`, `${other.address}/Documents/Copy%20of%20lamps.txt`].sort())
    library.change('Copy of lamps.txt', 'The lantern is red.')
    const both = partsOf(await w.ask('lantern'))
    expect(both.map(({ also_at }) => also_at)).toEqual([[], []])
    // the second one is not told to somebody who may not read it
    library.change('Copy of lamps.txt', 'The lantern is green.')
    library.permissions('', [{ person: w.mia }])
    expect(only(partsOf(await w.ask('lantern', 'victor')))).toMatchObject({ also_at: [] })
  })
})

describe('names', () => {
  test('in Arabic and Japanese, with signs of an address, and a path of 400 characters', async () => {
    const names = ['سياسة الإرجاع.txt', '返品規定.txt', 'Q&A 100% #1 + more.txt']
    names.forEach((name, i) => w.library.addFile(name, `The lantern is number ${i}. 返品は30日以内です。 الإرجاع خلال 30 يومًا.`))
    const folders = Array.from({ length: 7 }, (_, i) => `${i} ${'long folder name '.repeat(3)}`.trim()).join('/')
    const long = `${folders}/${'f'.repeat(400 - folders.length - 5)}.txt`
    expect(long).toHaveLength(400)
    w.library.addFile(long, 'The lantern lies very deep.')
    const parts = partsOf(await w.ask('lantern'))
    expect(parts.map(({ title }) => title).sort()).toEqual([...names, long.split('/').at(-1)!].sort())
    for (const { address } of parts) expect(new URL(address).href).toBe(address)
    expect(decodeURIComponent(new URL(parts.find(({ title }) => title.startsWith('fff'))!.address).pathname)).toEndWith(`/Documents/${long}`)
    expect(titlesOf(await w.ask('返品')).length).toBe(3)
    expect(titlesOf(await w.ask('الإرجاع')).length).toBe(3)
  })

  test('of a site in another script', async () => {
    const name = own('دليل العملاء')
    const site = w.docs.graph.site(`/sites/${name}`, name)
    const library = site.library('المستندات')
    library.permissions('', [{ everyoneExceptExternal: true }])
    library.addFile('سياسة.txt', 'The lantern is green.')
    w.settings = settingsFor([new URL(site.address).href])
    expect(titlesOf(await w.ask('lantern'))).toEqual(['سياسة.txt'])
  })
})
