/** Which slides a text gives. Nobody makes a letter smaller by hand in a presentation that a program has written, so what is on a slide has to have room there. */
import { describe, expect, test } from 'bun:test'
import { writeText } from '../index.ts'
import { blocksOf, plainLines, plainWords } from '../markdown.ts'
import { type Slide, slidesOf, type SlideRoom } from '../slide-plan.ts'
import { linesIn } from '../table-room.ts'
import { expectWhole, partsOf, WRITING } from './office.ts'

const ROOM: SlideRoom = { x: 66, y: 126, width: 828, height: 360, size: 20, before: 6, letters: 1, title: { width: 800, height: 70, size: 32 } }
const plan = (markdown: string, room: Partial<SlideRoom> = {}): Slide[] => slidesOf(blocksOf(markdown), { ...ROOM, ...room })
const titles = (slides: readonly Slide[]): string[] => slides.map(({ title }) => plainWords(title))
const sentence = (words: number) => Array.from({ length: words }, (_, at) => `word${at}`).join(' ')

describe('a slide', () => {
  test('begins at a heading of the first two levels, and with the smallest ones where a text has no others', () => {
    expect(titles(plan('# Talk\n\nBy us\n\n## One\n\na\n\n### Part\n\nb\n\n## Two\n\nc'))).toEqual(['Talk', 'One', 'Two'])
    expect(plan('# Talk\n\nBy us\n\n## One\n\na')[0]!.layout).toBe('title')
    expect(titles(plan('### One\n\na\n\n#### Part\n\n### Two\n\nb'))).toEqual(['One', 'Two'])
  })
  test('begins at a line that is only bold, where a text has no headings at all', () => {
    expect(titles(plan('**Aims**\n\n- a\n\n**Costs:**\n\n- b'))).toEqual(['Aims', 'Costs:'])
    expect(titles(plan('## Real\n\n**Aims**\n\n- a'))).toEqual(['Real'])
    expect(titles(plan('**This is an important sentence.**\n\ntext'))).toEqual([''])
  })
  test('begins at three strokes, and two of them behind each other give no empty one', () => {
    expect(titles(plan('## One\n\na\n\n---\n\n## Two\n\nb\n\n---\n\n---\n\nc'))).toEqual(['One', 'Two', 'Two'])
  })
})

describe('what has no room on a slide', () => {
  test('goes on on the next one with the same title, and nothing of it is lost', () => {
    const entries = Array.from({ length: 30 }, (_, at) => `- entry ${at + 1}`).join('\n')
    const slides = plan(`## Many\n\n${entries}`)
    expect(new Set(titles(slides))).toEqual(new Set(['Many']))
    expect(slides.flatMap(({ body }) => body).length).toBe(30)
  })
  test('is cut between two words of a long paragraph, and between two lines of code', () => {
    const [long, code] = [sentence(700), Array.from({ length: 90 }, (_, at) => `line(${at})`).join('\n')]
    for (const [markdown, all] of [[long, long], [`\`\`\`\n${code}\n\`\`\``, code]] as const) {
      const slides = plan(markdown)
      expect(slides.length).toBeGreaterThan(1)
      expect(slides.map(({ body }) => plainLines(body.map(({ block }) => block))).join('\n').split(/\s+/)).toEqual(all.split(/\s+/))
    }
  })
  test('has smaller letters before it needs more slides, when those of the company are large', () => {
    const text = `## Aims\n\n${Array.from({ length: 9 }, (_, at) => `- ${sentence(8)} ${at}`).join('\n')}`
    const [large, usual] = [plan(text, { size: 36, before: 10 }), plan(text)]
    expect([usual.length, usual[0]!.scale]).toEqual([1, undefined])
    expect(large).toHaveLength(1)
    expect(large[0]!.scale).toBeLessThan(100)
    expect((36 * large[0]!.scale!) / 100).toBeGreaterThanOrEqual(18)
  })
})

describe('a table on slides', () => {
  const table = (rows: number, columns = 3, cell = 'Value') => [`| ${Array.from({ length: columns }, (_, at) => `Head ${at}`).join(' | ')} |`, `|${'-|'.repeat(columns)}`, ...Array.from({ length: rows }, (_, row) => `| ${Array.from({ length: columns }, (_, at) => `${cell} ${row}-${at}`).join(' | ')} |`)].join('\n')

  test('has its head on each of them, and ends before the edge', () => {
    const slides = plan(`## Parts\n\n${table(40)}`)
    expect(slides.flatMap(({ table: one }) => one!.rows).length).toBe(40)
    for (const { table: one } of slides) expect(one!.box.y + one!.box.height).toBeLessThanOrEqual(ROOM.y + ROOM.height)
  })
  test('has the sentence that stands before it above it', () => {
    const [slide, ...others] = plan(`## Parts\n\nAll parts of the order:\n\n${table(3)}`)
    expect(others).toEqual([])
    expect([slide!.body.length, slide!.table!.box.y > slide!.box!.y, slide!.box!.y + slide!.box!.height <= slide!.table!.box.y]).toEqual([1, true, true])
  })
  test('has smaller letters with more columns, and with far too many it is a text', () => {
    const [three, twelve, forty] = [plan(table(2)), plan(table(2, 12, 'Description')), plan(table(2, 40))]
    expect(three[0]!.table!.size).toBeGreaterThan(twelve[0]!.table!.size)
    expect(twelve[0]!.table!.size).toBeGreaterThanOrEqual(8)
    expect([forty.some(({ table: one }) => one), plainLines([forty[0]!.body[0]!.block])]).toEqual([false, expect.stringContaining('Head 0: Value 0-0; Head 1: Value 0-1')])
  })
  test('with a cell that is longer than a slide goes on with it', () => {
    const slides = plan(`| What | Why |\n|-|-|\n| ${sentence(900)} | short |`)
    expect(slides.length).toBeGreaterThan(1)
    expect(slides.flatMap(({ table: one }) => one!.rows.map(([first]) => plainWords(first!).trim())).join(' ')).toBe(sentence(900))
  })
})

test('the numbers of a list go on on the next slide, and those of the next list begin anew', () => {
  const numbered = Array.from({ length: 20 }, (_, at) => `${at + 1}. entry`).join('\n')
  const written = writeText('pptx', `## Steps\n\n${numbered}\n\nThen:\n\n1. first\n2. second`, WRITING)
  if (!written.ok) throw new Error(written.message)
  expectWhole(written.bytes)
  const parts = partsOf(written.bytes)
  const starts = Object.keys(parts).filter((name) => /slides\/slide\d+\.xml$/.test(name)).map((name) => [...parts[name]!.matchAll(/<a:buAutoNum type="(\w+)"(?: startAt="(\d+)")?/g)].map(([, type, at]) => `${type} ${at ?? 1}`)).filter((all) => all.length > 0).map(([first]) => first)
  expect(starts[0]).toBe('arabicPeriod 1')
  expect(Number(starts[1]!.split(' ')[1])).toBeGreaterThan(10)
})

test('thousands of headings are written in the time of one look at each', () => {
  const from = performance.now()
  expect(writeText('pptx', '## a\n'.repeat(4_000), WRITING).ok).toBe(true)
  // it took eight seconds when each slide read the lists of the file again
  expect(performance.now() - from).toBeLessThan(4_000)
})

test('a word that is longer than a line takes several', () => {
  expect([linesIn([{ text: 'a'.repeat(100) }], 20), linesIn([{ text: 'one two' }], 20), linesIn([{ text: 'one\ntwo' }], 20)]).toEqual([3, 1, 2])
})
