/** What a person sees before words of a document go away or become others, and that the yes is for exactly these words. */
import { beforeEach, describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { docsWorld } from './google-docs-world.ts'

const w = docsWorld()
const TEXT = '# Offer 🎉\n\nWe deliver 200 pieces for **9,400 EUR** until Friday.\n\n- one\n- two\n\n| Piece | Price |\n| --- | --- |\n| Bolt | 40 EUR |\n| Nut | 9 EUR |\n\nThe price of 9,400 EUR is net.\n\nThe end.'
const seen = async (action: string, input: JsonObject): Promise<any> => ((await w.connector.shows!(w.callOf(action, input).call)) as any).output ?? ((await w.connector.shows!(w.callOf(action, input).call)) as any)
const types = (document: string, text: string, at: string) => w.tell('type_in_document', { document, text, at, by: 'eddie' })
let document = ''
beforeEach(async () => { document = await w.shared(TEXT) })

/** Everything that is asked about, with what the person reads. */
const ASKED: Array<[action: string, input: () => Promise<JsonObject>, parts: unknown[]]> = [
  ['replace-text', async () => ({ find: '9,400 EUR', text: '9,900 EUR' }), [
    { before: 'We deliver 200 pieces for 9,400 EUR until Friday.', text: 'We deliver 200 pieces for 9,900 EUR until Friday.' }, { before: 'The price of 9,400 EUR is net.', text: 'The price of 9,900 EUR is net.' },
  ]],
  // a word in a table: which row it is, and which column
  ['replace-text', async () => ({ find: '40 EUR', text: '45 EUR' }), [{ title: 'Bolt, Price', before: '40 EUR', text: '45 EUR' }]],
  ['replace-text', async () => ({ find: 'Bolt', text: 'Screw' }), [{ title: 'Piece', before: 'Bolt', text: 'Screw' }]],
  ['replace-text', async () => ({ block: await w.mark(document, 'The end'), text: 'Signed.\u202e' }), [{ before: 'The end.', text: expect.stringMatching(/^Signed\./) }]],
  ['change-table-cell', async () => ({ row: await w.mark(document, 'Bolt'), column: 'Price', text: '45 EUR' }), [{ title: 'Bolt, Price', before: '40 EUR', text: '45 EUR' }]],
  ['change-table-cell', async () => ({ cells: [{ row: await w.mark(document, 'Bolt'), column: 'Price', text: '' }, { row: await w.mark(document, 'Nut'), column: '1', text: 'Nail' }] }), [{ title: 'Bolt, Price', before: '40 EUR', text: '' }, { title: 'Piece', before: 'Nut', text: 'Nail' }]],
  ['fill-named-place', async () => { await w.out('name-a-place', { document, name: 'price', block: await w.mark(document, 'The price'), words: '9,400 EUR' }); return { name: 'price', text: '10 EUR' } }, [{ before: 'The price of 9,400 EUR is net.', text: 'The price of 10 EUR is net.' }]],
  ['fill-named-place', async () => { await w.out('name-a-place', { document, name: 'price', block: await w.mark(document, 'Bolt'), words: '40 EUR' }); return { name: 'price', text: '10 EUR' } }, [{ title: 'Bolt, Price', before: '40 EUR', text: '10 EUR' }]],
  ['delete-block', async () => ({ block: await w.mark(document, 'The price') }), [{ text: 'The price of 9,400 EUR is net.' }]],
  ['delete-table-row', async () => ({ row: await w.mark(document, 'Nut') }), [{ text: expect.stringMatching(/Nut[^]*9 EUR/) }]],
  ['delete-table-column', async () => ({ block: await w.table(document), column: 'Price' }), [expect.objectContaining({ text: expect.stringMatching(/40 EUR[^]*9 EUR/) })]],
]

describe('what a person sees before the yes', () => {
  test.each(ASKED)('%s: the words of now and those afterwards, the same each time, and nothing is changed by it', async (action, inputOf, parts) => {
    const input = { document, ...(await inputOf()) }
    const before = JSON.stringify(w.state().documents)
    const shown = await seen(action, input)
    expect(shown.parts).toEqual(parts)
    expect(shown.facts).toEqual([{ kind: 'stands_in', value: 'Contract' }])
    expect(await seen(action, input)).toEqual(shown)
    expect(JSON.stringify(w.state().documents)).toBe(before)
  })
  test.each(ASKED)('%s: exactly this is done after the yes, and the same without a person', async (action, inputOf) => {
    const input = { document, ...(await inputOf()) }
    const shown = await seen(action, input)
    const { kind } = await w.ask(action, input, { agreed: shown } as never)
    expect(kind).toBe('done')
    const text = (await w.text(document)).replaceAll('**', '')
    for (const { before, text: words } of shown.parts) {
      if (before === undefined) for (const line of words.split('\n')) expect(text).not.toContain(line)
      else { if (words !== '') expect(text).toContain(words.replace('\u202e', '')); expect(text).not.toContain(before) }
    }
    const other = await w.shared(TEXT)
    if (action !== 'fill-named-place') expect((await w.ask(action, JSON.parse(JSON.stringify(input).replaceAll(document, other)))).kind).toBe('done')
  })
  test.each(ASKED.filter(([action]) => action !== 'delete-table-row'))('%s: when somebody has written into it since, nothing is done', async (action, inputOf) => {
    const input = { document, ...(await inputOf()) }
    const shown = await seen(action, input)
    for (const at of ['until Friday', 'The end', '40 EUR', 'The price of', 'Nu', 'Bolt']) await types(document, ' (Eddie)', at)
    const before = await w.text(document)
    const said = await w.ask(action, input, { agreed: shown } as never)
    expect(said).toMatchObject({ kind: 'refused', code: 'version_changed' })
    expect(await w.text(document)).toBe(before)
  })
  test('of a cell in a table that stands in a cell: the row and the column around the words', async () => {
    const other = await w.document('| a | b |\n|---|---|\n| c | d |')
    const change = (...requests: JsonObject[]) => w.tell('change_document', { document: other, requests })
    const cell = async (): Promise<any[]> => (await w.raw(other)).tabs[0].documentTab.body.content.find((block: any) => block.table).table.tableRows[1].tableCells[1].content
    await change({ insertTable: { rows: 2, columns: 2, location: { index: (await cell())[0].startIndex + 1 } } })
    const { tableRows } = (await cell()).find((block) => block.table).table
    // the last one first, or the others would stand elsewhere
    for (const [row, column, text] of [[1, 1, 'deep'], [1, 0, 'left'], [0, 1, 'top']] as const) await change({ insertText: { location: { index: tableRows[row].tableCells[column].content[0].startIndex }, text } })
    const deep = (await cell()).find((block) => block.table).table.tableRows[1].tableCells[1].content[0]
    await change({ createNamedRange: { name: 'inner', range: { startIndex: deep.startIndex, endIndex: deep.startIndex + 4 } } })
    const parts = [{ title: 'left, top', before: 'deep', text: 'new' }]
    expect((await seen('fill-named-place', { document: other, name: 'inner', text: 'new' })).parts).toEqual(parts)
    expect((await seen('replace-text', { document: other, find: 'deep', text: 'new' })).parts).toEqual(parts)
  })
  test('a line above it that is new changes nothing in what the yes was for', async () => {
    const input = { document, block: await w.mark(document, 'The price') }
    const shown = await seen('delete-block', input)
    await types(document, 'New.\n', 'start')
    expect(await seen('delete-block', input)).toEqual(shown)
    expect(await w.ask('delete-block', input, { agreed: shown } as never)).toMatchObject({ kind: 'done', output: { count: 1, moved: [{ from: input.block.split('-')[0]! }] } })
    expect(await w.text(document)).not.toContain('is net')
  })
  test('without a person, words that somebody writes between the look and the change count as what stands there', async () => {
    await w.tell('type_in_document', { document, text: ' (Eddie)', at: 'until Friday', by: 'eddie', before: 'writes' })
    expect(await w.ask('replace-text', { document, find: '9,400 EUR', text: '9,900 EUR' })).toMatchObject({ kind: 'done', output: { count: 2 } })
    expect(await w.text(document)).toContain('**9,900 EUR** until Friday (Eddie)')
  })
  test('what cannot be done is said before anybody is asked', async () => {
    for (const [action, input, words] of [
      ['replace-text', { find: 'no such words', text: 'x' }, /does not stand/], ['fill-named-place', { name: 'nobody', text: 'x' }, /no place with the name/],
      ['change-table-cell', { row: await w.mark(document, 'Bolt'), column: 'Weight', text: 'x' }, /Weight/], ['delete-block', { block: 'b99-aaaa' }, /b99/],
    ] as Array<[string, JsonObject, RegExp]>) {
      const said = await w.connector.shows!(w.callOf(action, { document, ...input }).call)
      expect([action, said]).toMatchObject([action, { code: expect.stringMatching(/^(bad_input|version_changed)$/), message: expect.stringMatching(words) }])
    }
  })
})

describe('a long document', () => {
  const LINE = (nth: number, price: string) => `Position ${nth} costs ${price} for each of its pieces.`
  const long = (count: number) => w.shared(Array.from({ length: count }, (_, at) => LINE(at + 1, '9,400 EUR')).join('\n\n'))
  test('30 changes of one step take three requests, with what the person has seen and without', async () => {
    const [one, two] = [await long(30), await long(30)]
    const change = { find: '9,400 EUR', text: '9,900 EUR' }
    w.asked.length = 0
    expect(await w.ask('replace-text', { document: one, ...change })).toMatchObject({ kind: 'done', output: { count: 30 } })
    expect(w.asked.filter((path) => path.includes('/documents/')).length).toBeLessThanOrEqual(3)
    const shown = await seen('replace-text', { document: two, ...change })
    expect(shown.parts).toHaveLength(30)
    w.asked.length = 0
    expect(await w.ask('replace-text', { document: two, ...change }, { agreed: shown } as never)).toMatchObject({ kind: 'done', output: { count: 30 } })
    expect(w.asked.filter((path) => path.includes('/documents/')).length).toBeLessThanOrEqual(2)
    // and thirty different ones
    const three = await long(30)
    w.asked.length = 0
    const changes = Array.from({ length: 30 }, (_, at) => ({ find: `Position ${at + 1} costs 9,400 EUR`, text: `Position ${at + 1} costs ${at + 10} EUR` }))
    expect(await w.ask('replace-text', { document: three, changes })).toMatchObject({ kind: 'done', output: { count: 30 } })
    expect(w.asked.filter((path) => path.includes('/documents/')).length).toBeLessThanOrEqual(3)
    expect(await w.text(three)).toBe(Array.from({ length: 30 }, (_, at) => LINE(at + 1, `${at + 10} EUR`)).join('\n\n'))
    const table = await w.document(`| Item | Price |\n| --- | --- |\n${Array.from({ length: 30 }, (_, at) => `| Item ${at} | 1 EUR |`).join('\n')}`)
    const marks = [...String((await w.read(table)).text).matchAll(/^\[([^\]]+)\] \| Item \d/gm)].map(([, mark]) => mark!)
    expect(marks).toHaveLength(30)
    w.asked.length = 0
    expect((await w.ask('change-table-cell', { document: table, cells: marks.map((row, at) => ({ row, column: 'Price', text: `${at + 2} EUR` })) })).kind).toBe('done')
    expect(w.asked.filter((path) => path.includes('/documents/')).length).toBeLessThanOrEqual(3)
  })
  test('of more than 200 places the first ones are shown word for word, and of the others how they begin', async () => {
    const { parts } = await seen('replace-text', { document: await long(230), find: '9,400 EUR', text: '9,900 EUR' })
    expect(parts).toHaveLength(230)
    expect(parts[199]).toEqual({ before: LINE(200, '9,400 EUR'), text: LINE(200, '9,900 EUR') })
    expect(parts[200]).toEqual({ title: LINE(201, '9,900 EUR') })
  }, 20_000)
})
