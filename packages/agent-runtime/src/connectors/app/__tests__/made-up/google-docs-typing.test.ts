/** Documents in which people write while an agent changes them: never into the wrong paragraph, and what people wrote stays. */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { docsWorld, linesOf } from './google-docs-world.ts'

const w = docsWorld()
const PARTS = Array.from({ length: 12 }, (_, i) => `## Part ${i + 1} 🎉\n\nThe price of part ${i + 1} is **${i + 1}00 EUR**, and it holds for 30 days.`)
const TEXT = ['# Contract', ...PARTS, '| Piece | Price |\n| --- | --- |\n| Bolt | 40 EUR |\n| Nut | 9 EUR |', 'The end.'].join('\n\n')
const typed = (document: string, text: string, at: string, more: JsonObject = {}) => w.tell('type_in_document', { document, text, at, ...more })

describe('somebody types', () => {
  test('before each of 50 changes: every one lands in its own block, and nothing that was typed is lost', async () => {
    const document = await w.shared(TEXT)
    const wrong: string[] = []
    let again = 0
    for (let time = 0; time < 50; time++) {
      // Google takes 60 changes a minute
      w.later(5_000)
      const part = (time * 5) % 12 + 1
      const isIt = (line: string) => new RegExp(`price .*of part ${part} is`).test(line)
      const price = `${part}${String(time).padStart(2, '0')} EUR`
      // at the start, at the end, in the same paragraph and in another one; at once, while the agent reads, and right before it writes; once or twice
      const at = ['start', 'end', `of part ${part} is`, `of part ${(part % 12) + 1} is`][time % 4]!
      const type = () => typed(document, time % 4 === 0 ? `Typed ${time}.\n` : ` typed-${time}`, at, { by: time % 2 === 0 ? 'eddie' : 'mia', ...(time % 3 > 0 && { before: time % 3 === 1 ? 'reads' : 'writes', times: 1 + (time % 2) }) })
      for (let tries = 1; ; tries++) {
        const { text, state } = await w.read(document)
        const line = text.split('\n').find(isIt)!
        const block = /^\[([^\]]+)\]/.exec(line)![1]!
        if (tries === 1) await type()
        const done = await w.ask('replace-text', { document, block, state, find: /\d+ EUR/.exec(line)![0], text: price }) as any
        // somebody has typed into this very paragraph: as an agent does it, it is read once more
        if (done.code === 'version_changed' && time % 4 === 2 && tries < 3) { again++; continue }
        const now = done.kind === 'done' ? lineOf((await w.read(document)).text, done.output.places[0].block) : JSON.stringify(done).slice(0, 300)
        if (!now.includes(`**${price}**`) || !isIt(now)) wrong.push(`${time}: ${now}`)
        break
      }
      // what waits for a reading or a writing that did not come
      await w.read(document)
    }
    expect(wrong).toEqual([])
    expect(again).toBeGreaterThan(5)
    const text = await w.text(document)
    for (let time = 0; time < 50; time++) expect(text).toContain(time % 4 === 0 ? `Typed ${time}.` : `typed-${time}`)
    expect(text.match(/\d+ EUR\*\*, and it holds for 30 days\./g)).toHaveLength(12)
  }, 60_000)
  test('after the agent has read: the change goes to where the words stand now, and the answer says so', async () => {
    const document = await w.shared(TEXT)
    const { state } = await w.read(document)
    const block = await w.mark(document, 'The price of part 7 is')
    w.later(4_000)
    await typed(document, 'Something new.\n', 'start', { by: 'eddie' })
    const { output, notes } = await w.done('replace-text', { document, block, state, find: '700 EUR', text: '750 EUR' }) as any
    const now = await w.mark(document, 'The price of part 7 is')
    expect(now).not.toBe(block)
    const [old, name] = [block, now].map((mark) => mark.split('-')[0]!)
    expect(output).toMatchObject({ count: 1, moved: [{ from: old, to: name }], changedBy: expect.stringMatching(/Eddie/), changedAt: '2027-03-22T09:00:04.000Z', places: [{ block: now, text: 'The price of part 7 is 750 EUR, and it holds for 30 days.' }] })
    expect(notes).toEqual([`Somebody has changed the document since you read it. What stood in ${old} stands in ${name} now, and was changed there.`])
    // and it is taken back there
    await typed(document, 'And something else.\n', 'start', { by: 'eddie' })
    await w.done('put-text-back', { document, before: output.before })
    expect(await w.text(document)).toContain('The price of part 7 is **700 EUR**')
  })
  test('over the very words: nothing is written', async () => {
    const document = await w.shared(TEXT)
    const { state } = await w.read(document)
    const block = await w.mark(document, 'The price of part 7 is')
    await w.tell('change_document', { document, by: 'eddie', requests: [{ replaceAllText: { containsText: { text: 'The price of part 7 is 700 EUR, and it holds', matchCase: true }, replaceText: 'We ask for nothing, and that holds' } }] })
    const before = await w.text(document)
    await w.refused('replace-text', { document, block, state, text: 'The price of part 7 is 750 EUR.' }, /was changed or taken away since you have read it, and nothing was written/, 'version_changed')
    await w.refused('delete-block', { document, block, state }, /was changed or taken away since you have read it, and nothing was written/, 'version_changed')
    await w.refused('insert-text', { document, block, state, text: 'More' }, /was changed or taken away since you have read it, and nothing was written/, 'version_changed')
    expect(await w.text(document)).toBe(before)
  })
  test('takes the block away: nothing is written anywhere', async () => {
    const document = await w.shared(TEXT)
    const { state } = await w.read(document)
    const block = await w.mark(document, 'The price of part 7 is')
    const { tabs: [{ documentTab: { body } }] } = await w.raw(document)
    const gone = body.content.find(({ paragraph }: any) => paragraph?.elements.some(({ textRun }: any) => textRun?.content.startsWith('The price of part 7')))
    await w.tell('change_document', { document, by: 'eddie', requests: [{ deleteContentRange: { range: { startIndex: gone.startIndex, endIndex: gone.endIndex } } }] })
    const before = await w.text(document)
    await w.refused('replace-text', { document, block, state, text: 'Something' }, /was changed or taken away/, 'version_changed')
    expect(await w.text(document)).toBe(before)
  })
  test('puts the same words in once more: it is still the one that was meant, or none', async () => {
    const document = await w.shared('# List\n\nTo be done.\n\nMiddle.\n\nTo be done.\n\nLast.')
    const { state, text } = await w.read(document)
    const second = [...String(text).matchAll(/^\[([^\]]+)\] To be done/gm)][1]![1]!
    await typed(document, 'To be done.\n', 'start', { by: 'eddie' })
    const outcome = await w.ask('replace-text', { document, block: second, state, text: 'Done.' })
    const lines = (await w.text(document)).split('\n').filter((line) => line !== '')
    if (outcome.kind === 'done') expect(lines.map((line) => line.replace(/^#+ /, ''))).toEqual(['To be done.', 'List', 'To be done.', 'Middle.', 'Done.', 'Last.'])
    else expect(lines).not.toContain('Done.')
  })
  test('faster than the agent each of three times, and too far for Google to bring it together: it stops, and the document is as people left it', async () => {
    const document = await w.shared(TEXT)
    // the made-up one ends each of its own changes with a dot
    await w.tell('docs_answer', { too_old: 4 })
    const before = linesOf(await w.raw(document))
    expect(await w.ask('replace-text', { document, find: '700 EUR', text: '750 EUR' })).toMatchObject({ kind: 'refused', message: 'Somebody is writing in this document so fast that it was another one each of three times. Nothing in it was changed. Try it again in a minute.' })
    const dots = (lines: string[]) => lines.map((line) => line.replace(/The end\.+/, 'The end.'))
    expect(dots(linesOf(await w.raw(document)))).toEqual(dots(before))
    await w.tell('docs_answer', { too_old: 3 })
    await w.done('replace-text', { document, find: '700 EUR', text: '750 EUR' })
    expect(await w.text(document)).toContain('**750 EUR**')
  })
  test('without a pause, before each time that it writes: it comes through, and the words stay whole', async () => {
    const document = await w.shared(TEXT)
    await typed(document, 'x', 'start', { by: 'eddie', before: 'writes', times: 20 })
    await w.done('replace-text', { document, find: '700 EUR', text: '750 EUR' })
    await w.done('add-table-row', { document, block: await w.mark(document, 'Bolt'), rows: [{ cells: [{ column: 'Piece', text: 'Screw' }, { column: 'Price', text: '12 EUR' }] }] })
    await w.done('write-comment', { document, block: await w.mark(document, 'The end'), text: 'Is it?' })
    const text = await w.text(document)
    expect(text).toContain('The price of part 7 is **750 EUR**, and it holds for 30 days.')
    expect(text).toContain('| Bolt | 40 EUR |\n| Screw | 12 EUR |\n| Nut | 9 EUR |')
    expect(text).toMatch(/^# x+Contract|^x+/)
    expect((await w.read(document, { comments: 'all' })).comments).toMatchObject([{ about: 'The end.' }])
  })
  test('two agents at once: both changes are there', async () => {
    const document = await w.shared(TEXT)
    const { state } = await w.read(document)
    const blocks = await Promise.all([1, 2, 3, 4, 5, 6].map((part) => w.mark(document, `The price of part ${part} is`)))
    await Promise.all(blocks.map((block, i) => w.done('replace-text', { document, block, state, find: `${i + 1}00 EUR`, text: `${i + 1}50 EUR` })))
    const text = await w.text(document)
    for (let part = 1; part <= 6; part++) expect(text).toContain(`The price of part ${part} is **${part}50 EUR**`)
  })
})
/** What stands in the block with this mark. */
function lineOf(text: string, mark: string): string {
  return text.split('\n').find((line) => line.startsWith(`[${mark}]`)) ?? ''
}
