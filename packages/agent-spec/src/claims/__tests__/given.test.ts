/** What somebody writes down as what an agent has read, and what a program alone says about an answer to it (SAF-5). */
import { describe, expect, test } from 'bun:test'
import { triedSentences, TriedSentencesSchema, TRIED_SENTENCES_LIMITS as L } from '../../content-rules/index.ts'
import { randomFrom } from '../../testing/index.ts'
import { asHeldAnswer, givenSources, heldByProgram, titleLine } from '../index.ts'

const RULES = `=== Refund rules, page 3 ===
## Lost parcels
A parcel that is lost is paid back in full within 14 days.
=== Order 4711 ===
{"customer": "Ada Example", "total": 129, "currency": "EUR"}`

describe('what somebody writes down', () => {
  test('a line with a name begins a source, and a heading is the place of what stands below it', () => {
    expect(givenSources(RULES)).toEqual([
      { title: 'Refund rules, page 3', isData: true, parts: [{ place: 'Lost parcels', text: '## Lost parcels\nA parcel that is lost is paid back in full within 14 days.' }] },
      { title: 'Order 4711', isData: true, parts: [{ place: '', text: '{"customer": "Ada Example", "total": 129, "currency": "EUR"}' }] },
    ])
  })
  test('text above the first name has none, the same name twice is one source, and a name or a place without words is none', () => {
    expect(givenSources('Hello.\r\n=== A ===\n=== B ===\nOne.\n==== B ====\n# \nTwo.\n=== C ===\n  \n')).toEqual([
      { title: '', isData: true, parts: [{ place: '', text: 'Hello.' }] },
      { title: 'B', isData: true, parts: [{ place: '', text: 'One.' }, { place: '', text: '# \nTwo.' }] },
    ])
    for (const nothing of ['', ' \n\t\n', '=== A ===', '===\n===']) expect(givenSources(nothing).filter(({ title }) => title !== '')).toEqual([])
    // a line under a heading, a row of a table and a sum are no names
    for (const line of ['=====', '=== ===', 'a === b ===', '| = | === |', '=== a']) expect(givenSources(`${line}\nText.`).map(({ title }) => title)).toEqual([''])
  })
  test('a heading has up to six signs and stands near the border, and what is written deeper is a text', () => {
    const placeOf = (line: string): string => givenSources(`${line}\nText.`)[0]!.parts.at(-1)!.place
    for (const line of ['# Head', '###### Head', '   ## Head', '\t# Head ##', '#\tHead']) expect([line, placeOf(line)]).toEqual([line, 'Head'])
    for (const line of ['####### Head', '    # Head', '#Head', '# ']) expect([line, placeOf(line)]).toEqual([line, ''])
  })
  test('a name of any kind comes back as it is', () => {
    for (const title of ['Refund rules.pdf, page 3', 'القاهرة', '🚢 a = b', '# 1', '===x===', ' two\n lines ']) {
      const [source] = givenSources(`${titleLine(title)}\nText.`)
      expect(source!.title).toBe(title.replace(/\s+/gu, ' ').replace(/^[= ]+|[= ]+$/gu, ''))
    }
    expect(titleLine(' == ')).toBe('=== ? ===')
  })
})

const heldHere = async (text: string, read: string, rule: Parameters<typeof triedSentences>[3] = null) => {
  const sources = givenSources(read)
  const held = heldByProgram([{ field: '', text }], sources)
  return TriedSentencesSchema.parse(await triedSentences(text, asHeldAnswer(held, held.claims.some(({ is }) => is === 'unknown') ? 'not_here' : null), sources, rule))
}

describe('what a program alone says', () => {
  test('a number, a day and a name that no source says, and what only a model can say', async () => {
    const done = await heldHere('Dear Ada Example,\n\nyou get EUR 129.00 back. The money is there within 2 days. Thank you for your letter.\n\nKind regards', RULES)
    expect(done.pieces.filter(({ is }) => is !== 'nothing').map(({ text, is, missing }) => [text, is, missing])).toEqual([
      ['you get EUR 129.00 back.', 'unknown', []], ['The money is there within 2 days.', 'none', ['2 days']],
    ])
    expect(done).toMatchObject({ claims: 2, held: 0, unknown: 1, percent: 0, least: '0.8', below: 'person', without: 'not_here', passages: [] })
  })
  test('whoever has read nothing, and a text that claims nothing', async () => {
    expect(await heldHere('The money is there soon.', '\n')).toMatchObject({ claims: 1, held: 0, unknown: 0, without: null })
    expect(await heldHere('Kind regards', RULES, { least: '1', below: 'say_so' })).toMatchObject({ claims: 0, percent: 100, least: '1', below: 'say_so', without: null, pieces: [{ text: 'Kind regards', is: 'nothing' }] })
    expect(await heldHere('', RULES)).toMatchObject({ claims: 0, pieces: [] })
  })
  test('the pieces are the text, whatever stands in it, and no piece without a claim stands beside another one', async () => {
    const random = randomFrom(2037)
    const parts = ['EUR 129.00 goes to Ada Example. ', 'Kind regards', '\n\n', '- one\n- two\n', '| a | b |\n|---|---|\n| 1 | 2 |\n', '# Head\n', 'Dr. Lind paid. ', '🚢 ', 'مشروع سري. ', '...', ' ', 'It is there within 2 days! ', '=== x ===\n', '[email 1 kfzqt] wrote. ']
    for (let i = 0; i < 500; i++) {
      const text = Array.from({ length: random.below(13) }, () => random.pick(parts)).join('')
      const { pieces } = await heldHere(text, RULES)
      expect(pieces.map((one) => one.text).join('')).toBe(text)
      expect(pieces.some(({ is }, at) => is === 'nothing' && pieces[at - 1]?.is === 'nothing')).toBe(false)
    }
  })
  test('of a very long text the first sentences are named, and nothing of it is lost', async () => {
    const text = Array.from({ length: L.sentences + 5 }, (_, i) => `Item ${i + 1} costs EUR ${i + 1}.50. `).join('')
    const { pieces, claims } = await heldHere(text, RULES)
    expect([claims, pieces.filter(({ is }) => is !== 'nothing').length]).toEqual([L.sentences + 5, L.sentences])
    expect(pieces.map((one) => one.text).join('')).toBe(text)
  })
  test('with the passages that a model has named: each once, by its place, and shortened after the hidden values are back', async () => {
    const sources = givenSources(RULES)
    const held = heldByProgram([{ field: '', text: 'You get it back in full. It is yours.' }], sources)
    Object.assign(held.claims[0]!, { is: 'held', by: [2, 3] })
    Object.assign(held.claims[1]!, { is: 'none', by: [2], says: `[name 1 kfzqt] ${'x'.repeat(3_000)}` })
    const done = await triedSentences('You get it back in full. It is yours.', asHeldAnswer(held, null), sources, null, async (tried) => JSON.parse(JSON.stringify(tried).replaceAll('[name 1 kfzqt]', 'Ada')) as typeof tried)
    expect(done.pieces.filter(({ is }) => is !== 'nothing').map(({ by }) => by)).toEqual([[0, 1], [0]])
    expect(done.passages.map(({ title, place }) => [title, place])).toEqual([['Refund rules, page 3', 'Lost parcels'], ['Order 4711', '']])
    expect(done.pieces.at(-1)!.says).toStartWith('Ada xxx')
    expect(done.pieces.at(-1)!.says).toHaveLength(2_000)
    expect(TriedSentencesSchema.safeParse(done).success).toBe(true)
  })
})
