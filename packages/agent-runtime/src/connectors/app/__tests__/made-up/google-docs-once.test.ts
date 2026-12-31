/** Each change of a document is done once, wherever its line breaks: the same document and the same answer as without a break. */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { docsWorld, linesOf } from './google-docs-world.ts'

const w = docsWorld()
const TEXT = '# Offer 🎉\n\nWe deliver 200 pieces for **9,400 EUR** until Friday.\n\n- one\n- two\n\n| Piece | Price |\n| --- | --- |\n| Bolt | 40 EUR |\n| Nut | 9 EUR |\n\nThe price holds for 30 days.'
const PNG = Uint8Array.fromBase64('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==')
const at = (words: string, more: JsonObject = {}, name = 'block') => async (document: string): Promise<JsonObject> => ({ [name]: await w.mark(document, words), ...more })
const table = (more: JsonObject = {}) => async (document: string): Promise<JsonObject> => ({ block: await w.table(document), ...more })
const undone = (action: string, input: (document: string) => Promise<JsonObject>) => async (document: string): Promise<JsonObject> => ({ before: (await w.out(action, { document, ...(await input(document)) })).before })

const CASES: ReadonlyArray<readonly [action: string, what: string, input: (document: string) => Promise<JsonObject>]> = [
  ['replace-text', 'everywhere', async () => ({ find: ' EUR', text: ' USD' })],
  // what was asked for twice would be seen
  ['replace-text', 'by more of the same', async () => ({ find: 'price', text: 'price price' })],
  ['insert-text', 'at the end', async () => ({ text: 'More.\n\n- a\n- b' })],
  ['insert-text', 'a table', at('The price', { text: '| a | b |\n| --- | --- |\n| 1 | 2 |' })],
  ['delete-block', 'a paragraph', at('The price')],
  ['change-look', 'of words', at('We deliver', { words: 'Friday', isBold: true })],
  ['put-text-back', 'after words', undone('replace-text', async () => ({ find: 'price', text: 'price price' }))],
  ['put-text-back', 'after a table that was deleted', undone('delete-block', table())],
  ['add-table', 'with heads', at('The price', { head: ['A', 'B'], rows: [['1', '2']] })],
  ['change-table-cell', 'one', at('Bolt', { column: 'Price', text: '40 40 EUR' }, 'row')],
  ['add-table-row', 'two', at('Bolt', { rows: [{ cells: [{ column: 'Piece', text: 'Screw' }] }, { cells: [{ column: 'Piece', text: 'Ring' }] }] })],
  ['delete-table-row', 'one', at('Bolt', {}, 'row')],
  ['add-table-column', 'one', table({ head: 'Tax', cells: [] })],
  ['delete-table-column', 'one', table({ column: 'Price' })],
  ['add-page-break', 'above', at('The price', { where: 'before' })],
  ['write-header', 'a new one', async () => ({ text: 'Acme' })],
  ['write-footer', 'another one', async (document) => { await w.done('write-footer', { document, text: 'Old' }); return { text: 'New' } }],
  ['add-footnote', 'behind a word', at('We deliver', { behind: 'pieces', text: 'Of all kinds' })],
  ['name-a-place', 'of words', at('We deliver', { words: '9,400 EUR', name: 'price' })],
  ['fill-named-place', 'filled before', async (document) => { await w.done('name-a-place', { document, block: await w.mark(document, 'We deliver'), words: '9,400 EUR', name: 'price' }); return { name: 'price', text: '9,400 EUR and 9,400 EUR' } }],
  ['insert-picture', 'below a block', at('We deliver', { file: 'f-1', width: 40 })],
]
const files = (): string[] => (w.state().files as any[]).map(({ path }) => String(path).split('/').at(-1)!).sort()
const HELPER = 'A picture on its way into a document'
describe('a line that breaks', () => {
  for (const [action, what, input] of CASES) {
    test(`${action}: ${what}`, async () => {
      let document = ''
      const setUp = async (): Promise<JsonObject> => {
        if (action === 'insert-picture') w.file('house.png', PNG, 'image/png')
        document = await w.document(TEXT)
        return { document, ...(await input(document)) }
      }
      const looks = async (output: any, notes: readonly string[] = []) => {
        // the small file in which a picture goes to Google is gone afterwards, or the answer says that it may still be there; a picture has another number each time
        const mayBeLeft = notes.some((note) => note.includes('may still lie in Drive'))
        return { lines: linesOf(await w.raw(document)), names: Object.keys(output).filter((name) => name !== 'state').sort(), text: (await w.read(document)).text.replace(/\[\[picture #\w+/, '[[picture'), files: mayBeLeft ? files().filter((name) => name !== HELPER) : files() }
      }
      const right = await looks(await w.out(action, await setUp()))
      const runs = await w.broken(action, setUp, async (output, where, notes) => { expect({ where, ...(await looks(output, notes)) }).toEqual({ where, ...right }) })
      expect(runs).toBeGreaterThan(2)
    }, 60_000)
  }
})
describe('whole documents, each made once', () => {
  test.each<[string, string, () => Promise<JsonObject>]>([
    ['make-document', 'with a text', async () => ({ name: 'Minutes', text: TEXT })],
    ['make-document', 'without one', async () => ({ name: 'Minutes' })],
    ['copy-document', 'under another name', async () => ({ document: await w.document(TEXT), name: 'Copy' })],
  ])('%s: %s', async (action, _, setUp) => {
    const looks = async (output: any) => ({ files: files(), name: output.name, lines: linesOf(await w.raw(output.document)) })
    const right = await looks(await w.out(action, await setUp()))
    await w.broken(action, setUp, async (output, where) => { expect({ where, ...(await looks(output)) }).toEqual({ where, ...right }) })
  }, 60_000)
})
