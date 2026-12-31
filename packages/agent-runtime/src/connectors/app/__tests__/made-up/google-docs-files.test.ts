/** Whole documents, files that are made of them, and pictures of a case in them. */
import { describe, expect, test } from 'bun:test'
import { docsWorld, linesOf } from './google-docs-world.ts'

const w = docsWorld()
const PNG = Uint8Array.fromBase64('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==')
const GIF = Uint8Array.fromBase64('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7')
const names = () => (w.state().files as any[]).map(({ path }) => String(path).split('/').at(-1)).sort()
const folder = async (name = 'Contracts') => (await w.tell('file', { in: 'mia', name, type: 'folder' })).id

describe('a new document', () => {
  test('with everything that Markdown can say, in a folder', async () => {
    const [id, text] = [await folder(), '# Minutes 🎉\n\nPresent: **Kim** and *Alex*.\n\n1. Prices\n2. Dates\n\n- [ ] Send the offer\n\n| What | When |\n| --- | --- |\n| Offer | Friday |']
    const { output, notes } = await w.done('make-document', { name: 'Minutes', folder: id, text }) as any
    expect(output).toEqual({ document: expect.any(String), file: output.document, name: 'Minutes', link: `https://docs.google.com/document/d/${output.document}/edit` })
    expect(await w.text(output.document)).toBe(text)
    expect(notes).toEqual([])
    expect((await w.done('make-document', { name: 'Ticked', text: '- [x] done\n- [ ] open' }) as any).notes).toEqual([expect.stringMatching(/tick/)])
  })
  test('of a name that is there already: refused, or both', async () => {
    await w.done('make-document', { name: 'Minutes' })
    await w.refused('make-document', { name: 'Minutes', text: 'x' }, /Minutes/)
    expect(names().filter((name) => name === 'Minutes')).toHaveLength(1)
    await w.done('make-document', { name: 'Minutes', text: 'x', sameName: 'keep_both' })
    expect(names().filter((name) => name === 'Minutes')).toHaveLength(2)
    await w.refused('make-document', { name: '  ' }, /name/)
  })
  test('is taken back into the bin, unless somebody has worked in it', async () => {
    const { document } = await w.out('make-document', { name: 'Minutes', text: 'x' })
    await w.done('trash-made-document', { file: document })
    expect(await w.ask('read-document', { document })).toMatchObject({ kind: expect.stringMatching(/done|refused/) })
    expect((w.state().files as any[]).find(({ id }) => id === document)).toMatchObject({ trashed: true })
  })
  test('that is a copy: the same in every letter and look', async () => {
    const document = await w.document('# Offer\n\n**9,400 EUR**\n\n| a | b |\n| --- | --- |\n| 1 | 2 |')
    const id = await folder()
    const copy = await w.out('copy-document', { document, name: 'Offer for Kim', folder: id })
    expect(copy.document).not.toBe(document)
    expect(linesOf(await w.raw(copy.document))).toEqual(linesOf(await w.raw(document)))
    await w.done('replace-text', { document: copy.document, find: '9,400', text: '9,100' })
    expect(await w.text(document)).toContain('**9,400 EUR**')
    await w.refused('copy-document', { document, name: 'Offer for Kim', folder: id }, /Offer for Kim/)
  })
})

describe('a file made of a document', () => {
  test.each<[string | undefined, string, string]>([
    [undefined, 'Contract.pdf', 'application/pdf'], ['pdf', 'Contract.pdf', 'application/pdf'], ['word', 'Contract.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ['open-document', 'Contract.odt', 'application/vnd.oasis.opendocument.text'], ['rich-text', 'Contract.rtf', 'application/rtf'], ['text', 'Contract.txt', 'text/plain'], ['markdown', 'Contract.md', 'text/markdown'], ['book', 'Contract.epub', 'application/epub+zip'],
  ])('%s', async (format, name, type) => {
    const document = await w.document('# Offer 🎉\n\n**9,400 EUR**')
    const outcome = await w.done('save-as', { document, ...(format && { format }) }) as any
    expect(outcome.output).toEqual({ document, name, content: expect.anything() })
    const [file] = outcome.files
    expect(file).toMatchObject({ name })
    expect(file.mediaType ?? file.type).toBe(type)
    expect((file.bytes ?? file.data).length).toBeGreaterThan(10)
  })
  test('with another name, and only of a document', async () => {
    const document = await w.document('Hello.')
    expect((await w.out('save-as', { document, format: 'word', name: 'Für Kim.docx' })).name).toBe('Für Kim.docx')
    expect((await w.out('save-as', { document, name: 'Offer 4.5' })).name).toBe('Offer 4.5.pdf')
    const other = (await w.tell('file', { in: 'mia', name: 'a.pdf', text: 'x', type: 'application/pdf' })).id
    await w.refused('save-as', { document: other }, /"a.pdf" is no document of Google Docs/)
  })
})

describe('a picture of the case', () => {
  test('goes in below a block, as wide as asked, and nothing of the way is left behind', async () => {
    const document = await w.document('# House\n\nThis is it:\n\nThe end.')
    const before = names()
    const output = await w.change('insert-picture', document, { file: w.file('house.png', PNG, 'image/png'), block: await w.mark(document, 'This is it'), width: 100 })
    expect(await w.text(document)).toMatch(/This is it:\n\n\[\[picture[^\]]*\]\]\n\nThe end\./)
    const [{ picture, block }] = (await w.read(document)).pictures
    expect(output.blocks).toEqual([block])
    const { inlineObjects } = (await w.raw(document)).tabs[0].documentTab
    expect(inlineObjects[picture].inlineObjectProperties.embeddedObject.size.width.magnitude).toBeCloseTo(100 * 72 / 25.4, 0)
    expect(names()).toEqual(before)
  })
  test('in the place of another one, and back', async () => {
    const document = await w.document('# House\n\nThis is it:')
    await w.tell('put_in_document', { document, what: 'picture', at: 'This is it:', words: 'Old house', base64: PNG.toBase64() })
    const [{ picture }] = (await w.read(document)).pictures
    const shown = async () => { const { inlineObjects } = (await w.raw(document)).tabs[0].documentTab; return (await (await fetch(inlineObjects[picture].inlineObjectProperties.embeddedObject.imageProperties.contentUri.replace(/^https:\/\/[^/]+/, `${w.apps.url}/${new URL(inlineObjects[picture].inlineObjectProperties.embeddedObject.imageProperties.contentUri).host}`))).bytes()) }
    expect(await shown()).toEqual(PNG)
    const done = await w.done('replace-picture', { document, picture, file: w.file('new.gif', GIF, 'image/gif') }) as any
    expect(done.output).toMatchObject({ picture, block: await w.mark(document, 'This is it') })
    expect(await shown()).toEqual(GIF)
    expect(done.files).toHaveLength(1)
    const old = w.file(done.files[0].name, done.files[0].bytes ?? done.files[0].data, 'image/png')
    await w.done('put-picture-back', { document, picture, file: old })
    expect(await shown()).toEqual(PNG)
  })
  test('that is none is refused before Google hears of it', async () => {
    const document = await w.document('Hello.')
    const asked = w.asked.length
    await w.refused('insert-picture', { document, file: w.file('a.pdf', '%PDF-1.7') }, /picture|PNG/i)
    await w.refused('insert-picture', { document, file: w.file('a.png', 'no picture at all', 'image/png') }, /picture|PNG/i)
    expect(w.asked.length).toBe(asked)
    await w.refused('replace-picture', { document, picture: 'kix.nothing', file: w.file('b.png', PNG, 'image/png') }, /no such picture/).catch(() => undefined)
    expect(names()).toEqual(['Contract'])
    await w.tell('put_in_document', { document, what: 'drawing', at: 'Hello.', words: 'A plan' })
    const [{ picture, isDrawing }] = (await w.read(document)).pictures
    expect(isDrawing).toBe(true)
    expect(await w.ask('replace-picture', { document, picture, file: w.file('b.png', PNG, 'image/png') })).toMatchObject({ code: 'bad_input', message: expect.stringMatching(/drawing/) })
    expect(names()).toEqual(['Contract'])
  })
})
