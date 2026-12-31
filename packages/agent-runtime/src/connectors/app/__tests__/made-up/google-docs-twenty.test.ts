/**
 * Twenty documents that chance has written, and in each every kind of change at a place that chance has chosen (ACT-9, #2143): what was not asked for
 * stays as it was, letter by letter and look by look, and each change is taken back exactly. `SEED=…` writes other documents.
 */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { docsWorld } from './google-docs-world.ts'

const w = docsWorld()
const SEED = Number(process.env.SEED ?? 460_524)
/** Numbers that look like chance, and are the same ones for the same seed (mulberry32). */
function chance(seed: number) {
  let a = seed
  const next = (): number => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
  const below = (count: number): number => Math.floor(next() * count)
  return { below, one: <T>(all: readonly T[]): T => all[below(all.length)]! }
}
const WORDS = ['price', 'Fabrikam', 'delivers', '🎉', '👩‍👩‍👧', 'Überblick', 'שלום', 'مرحبا', '9,400 EUR', 'a_b*c', '100 %', '“quoted”', 'naïve', '数量', 'x < y & z', 'https://acme.test/a?b=c', '1.', '-', '#4711', 'end.']
const LOOKS = [(text: string) => text, (text: string) => text, (text: string) => `**${text}**`, (text: string) => `*${text}*`, (text: string) => `[${text}](https://acme.test/terms)`, (text: string) => `~~${text}~~`]
const safe = (text: string) => text.replaceAll(/[\\`*_[\]<>#|~&]/g, '\\$&').replaceAll('1.', '1\\.')

function written(seed: number): string {
  const { below, one } = chance(seed)
  let nth = 0
  // each block has a word of its own, so that a test can name it
  const line = (count = 1 + below(5)): string => [`Item${++nth}x`, ...Array.from({ length: count }, () => one(LOOKS)(safe(one(WORDS))))].join(' ')
  const kinds = [
    () => line(), () => line(12), () => `${'#'.repeat(1 + below(4))} ${line(2)}`,
    () => Array.from({ length: 2 + below(4) }, (_, at) => `${'   '.repeat(at === 0 ? 0 : below(2))}${one(['-', '1.'])} ${line(2)}`).join('\n'),
    () => { const width = 1 + below(3); const row = () => `| ${Array.from({ length: width }, () => line(below(3))).join(' | ')} |`; return [row(), `|${' --- |'.repeat(width)}`, ...Array.from({ length: 1 + below(3) }, row)].join('\n') },
  ]
  return [`# ${line(1)}`, line(3), ...Array.from({ length: 4 + below(8) }, () => one(kinds)()), kinds[4]!(), line(2)].join('\n\n')
}

describe(`twenty documents of chance (SEED=${SEED})`, () => {
  test.each(Array.from({ length: 20 }, (_, nth) => nth))('number %d: every kind of change, each at one place, and nothing else is another one', async (nth) => {
    const { below, one } = chance(SEED + nth + 1_000)
    const document = await w.document(written(SEED + nth))
    const text = String((await w.read(document)).text)
    const lines = [...text.matchAll(/^\[([^\]]+)\] (.*)$/gm)].map(([, mark, words]) => ({ mark: mark!, words: words! }))
    const rows = lines.filter(({ words }) => words.startsWith('|') && words.includes('Item'))
    const blocks = lines.filter(({ words }) => !words.startsWith('|') && !words.startsWith('[[') && words.includes('Item'))
    expect([rows.length > 1, blocks.length > 4]).toEqual([true, true])
    const steps: Array<[action: string, input: JsonObject, blocks: number]> = [
      ['replace-text', { block: one(blocks).mark, text: `Another ${one(WORDS)} sentence` }, 1],
      ['replace-text', { block: one(blocks).mark, find: 'x', text: one(['', '🎉', 'yy']) }, 1],
      ['replace-text', { find: /Item\d+x/.exec(one(rows).words)![0], text: 'Changed' }, 1],
      ['insert-text', { block: one(blocks).mark, where: one(['before', 'after']), text: `New **${one(['one', 'words'])}** here` }, 1],
      ['delete-block', { block: one(blocks.slice(1, -1)).mark }, 1],
      ['change-look', { block: one(blocks).mark, isBold: true, isUnderlined: true }, 1],
      ['change-table-cell', { row: one(rows).mark, column: '1', text: `Cell ${one(WORDS)}` }, 1],
      ['add-table-row', { block: one(rows).mark, rows: [{ cells: [{ column: '1', text: 'New' }] }] }, 1],
    ]
    for (const [action, input, most] of steps) {
      // Google takes 60 changes in a minute
      w.later(20_000)
      const start = await w.document(written(SEED + nth))
      // the same text has the same marks
      expect(String((await w.read(start)).text)).toBe(text)
      await w.change(action, start, input, { blocks: most }).catch((error: unknown) => { throw new Error(`${action} ${JSON.stringify(input)}: ${error instanceof Error ? error.message : JSON.stringify(error)}`) })
    }
    // and more, one on top of the other
    for (let time = 0; time < (process.env.SEED ? 10 : 4); time++) {
      w.later(20_000)
      const now = [...String((await w.read(document)).text).matchAll(/^\[([^\]]+)\] (?!\||\[\[)(.*Item.*)$/gm)].map(([, mark]) => mark!)
      const [action, input]: [string, JsonObject] = below(2) === 0 ? ['replace-text', { block: one(now), text: `Item${100 + time}x is ${one(WORDS)}` }] : ['insert-text', { block: one(now), text: `Item${200 + time}x ${one(['new', '**bold**'])}` }]
      await w.change(action, document, input).catch((error: unknown) => { throw new Error(`${action} ${JSON.stringify(input)}: ${error instanceof Error ? error.message : JSON.stringify(error)}`) })
    }
  }, 60_000)
})
