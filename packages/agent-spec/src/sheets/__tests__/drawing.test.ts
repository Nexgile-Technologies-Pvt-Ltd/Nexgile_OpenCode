/** What a chart shows: every number at its place, and nothing where nothing is (TLK-1). */
import { describe, expect, test } from 'bun:test'
import { type Chart, type ChartWords, COLOURS, coloursOf, drawChart, type Drawing, type Mark, pageOfDocument, pictureOf, SHEET_COLOURS, SHEET_LIMITS, type Shade, type SheetData, shownPage, ticksOf, toneOf } from '../index.ts'

const words: ChartWords = { cell: (cell) => cell ?? '–', tick: String, rest: 'Others' }
const SIZE = { width: 640, height: 300, words }
const data = (rows: SheetData['rows'], ...titles: string[]): SheetData => ({ columns: [{ title: 'Name', kind: 'text' }, ...titles.map((title) => ({ title, kind: 'number' as const }))], rows, sources: [] })
const draw = (of: SheetData, chart: Chart): Drawing => { const drawn = drawChart(of, chart, SIZE); if (!drawn.ok) throw new Error(drawn.why); return drawn.drawing }
type Of<Kind extends Mark['kind']> = Extract<Mark, { kind: Kind }>
const marks = <Kind extends Mark['kind']>(drawing: Drawing, kind: Kind): Array<Of<Kind>> => drawing.marks.filter((one): one is Of<Kind> => one.kind === kind && !(kind === 'path' && 'as' in one && (one.paint === 'grid' || one.paint === 'axis')))

describe('columns', () => {
  test('each column is as high as its number, also below zero; a missing one has none', () => {
    const boxes = marks(draw(data([['a', '10'], ['b', '20'], ['c', '-10'], ['d', null], ['e', '0']], 'N'), { form: 'columns' }), 'box')
    const heights = new Map(boxes.map(({ of, height }) => [of![0], height]))
    expect(heights.get(1)).toBeCloseTo(heights.get(0)! * 2, 1)
    expect(heights.get(2)).toBeCloseTo(heights.get(0)!, 1)
    expect([...heights.keys()]).toEqual([0, 1, 2, 4])
    const [first, , below] = boxes
    expect(below!.y).toBeCloseTo(first!.y + first!.height, 1)
  })

  test('stacked ones stand on top of each other, those below zero hang', () => {
    const boxes = marks(draw(data([['a', '10', '5', '-5']], 'x', 'y', 'z'), { form: 'columns', isStacked: true }), 'box')
    expect(boxes[1]!.y + boxes[1]!.height).toBeCloseTo(boxes[0]!.y, 1)
    expect(boxes[2]!.y).toBeCloseTo(boxes[0]!.y + boxes[0]!.height, 1)
    expect(new Set(boxes.map(({ x }) => x)).size).toBe(1)
  })

  test('100 random numbers can be read from the heights again', () => {
    let seed = 7
    const next = (): number => (seed = (seed * 48271) % 2147483647)
    const numbers = Array.from({ length: 100 }, () => (next() % 200_000) / 100 - 500)
    const drawing = draw(data(numbers.map((value, at) => [`n${at}`, String(value)]), 'N'), { form: 'columns' })
    const boxes = marks(drawing, 'box')
    const zero = drawing.marks.find((one): one is Of<'path'> => one.kind === 'path' && one.paint === 'axis')!
    const base = Number(/^M\S+ ([\d.]+)H/.exec(zero.d)![1])
    const [largest, at] = numbers.reduce(([most, place], value, index) => (Math.abs(value) > Math.abs(most) ? [value, index] : [most, place]), [0, 0])
    const scale = boxes[at]!.height / Math.abs(largest)
    // the picture has so many points: a hundredth of the height is less than one can see
    for (const [index, value] of numbers.entries()) expect(Math.abs(boxes[index]!.height - Math.max(Math.abs(value) * scale, 0.75))).toBeLessThan(1)
    for (const [index, value] of numbers.entries()) expect(value >= 0 ? boxes[index]!.y < base : boxes[index]!.y >= base - 0.01).toBe(true)
    // what a person reads at the place is the number itself
    expect(drawing.places.map(({ cells }) => cells[0])).toEqual(numbers.map(String))
  })
})

test('a line has a gap where a value is missing, and one point alone is a dot', () => {
  const drawing = draw(data([['a', '1'], ['b', '2'], ['c', null], ['d', '4'], ['e', null], ['f', '5'], ['g', '6']], 'N'), { form: 'line' })
  expect(marks(drawing, 'path').map(({ d }) => d.match(/[ML]/g)!.join(''))).toEqual(['ML', 'ML'])
  expect(marks(drawing, 'dot').map(({ of }) => of![0])).toEqual([0, 1, 3, 5, 6])
  expect(marks(draw(data([['a', '1']], 'N'), { form: 'line' }), 'dot')).toHaveLength(1)
})

test('bars are as many as the lines, and the picture grows with them', () => {
  const drawing = draw(data(Array.from({ length: 40 }, (_, at) => [`Customer number ${at}`, String(at)]), 'N'), { form: 'bars', withNumbers: true })
  expect([marks(drawing, 'box').length, drawing.height > 1200, drawing.way]).toEqual([40, true, 'down'])
  expect(marks(drawing, 'words').some(({ text }) => text === 'Customer number 39')).toBe(true)
})

test('a pie is a whole, small pieces go together, and something below zero is no piece', () => {
  const pie = draw(data(Array.from({ length: 30 }, (_, at) => [`p${at}`, String(30 - at)]), 'N'), { form: 'pie' })
  expect(marks(pie, 'path').filter(({ as }) => as === 'fill')).toHaveLength(12)
  expect(marks(pie, 'words').some(({ text }) => text === 'Others')).toBe(true)
  expect(marks(draw(data([['one', '5']], 'N'), { form: 'pie' }), 'path').filter(({ as }) => as === 'fill')).toHaveLength(1)
  expect(drawChart(data([['a', '1'], ['b', '-1']], 'N'), { form: 'pie' }, SIZE)).toEqual({ ok: false, why: 'below_zero' })
})

test('points stand where both numbers say', () => {
  const drawing = draw({ columns: [{ title: 'Days', kind: 'number' }, { title: 'Cost', kind: 'number', unit: 'EUR' }], rows: [['0', '0'], ['5', '50'], ['10', '100'], [null, '3']], sources: [] }, { form: 'points', along: 'Days' })
  const [a, b, c, ...more] = marks(drawing, 'dot')
  expect(more).toEqual([])
  expect([b!.x - a!.x, a!.y - b!.y]).toEqual([expect.closeTo(c!.x - b!.x, 1), expect.closeTo(b!.y - c!.y, 1)])
})

test('nothing to draw is said', () => {
  expect(drawChart(data([], 'N'), { form: 'columns' }, SIZE)).toEqual({ ok: false, why: 'nothing_there' })
  expect(drawChart(data([['a', null]], 'N'), { form: 'line' }, SIZE)).toEqual({ ok: false, why: 'nothing_there' })
  expect(drawChart(data([['a']]), { form: 'columns' }, SIZE)).toEqual({ ok: false, why: 'no_numbers' })
  const units: SheetData = { columns: [{ title: 'a', kind: 'text' }, { title: 'x', kind: 'number', unit: 'EUR' }, { title: 'y', kind: 'number', unit: 'kg' }], rows: [['1', '1', '1']], sources: [] }
  expect(drawChart(units, { form: 'columns', isStacked: true }, SIZE)).toEqual({ ok: false, why: 'other_units' })
})

test('a chosen colour holds, and the others stay different from it', () => {
  expect(draw(data([['a', '1', '2', '3']], 'x', 'y', 'z'), { form: 'columns', colours: { y: 'green' } }).lines.map(({ colour }) => colour)).toEqual(['orange', 'green', 'blue'])
  const twelve = draw(data([['a', ...Array.from({ length: 12 }, () => '1')]], ...Array.from({ length: 12 }, (_, at) => `s${at}`)), { form: 'line' }).lines
  expect(new Set(twelve.map(({ colour, shade }) => `${colour} ${shade}`)).size).toBe(SHEET_LIMITS.lines)
})

test('"make the bars blue" means all of them, and they stay apart by their shade, on the page and in a file, light and dark', () => {
  const colours = { x: 'blue', y: 'blue', z: 'blue' } as const
  const drawing = draw(data([['a', '1', '2', '3']], 'x', 'y', 'z'), { form: 'columns', colours })
  expect(drawing.lines.map(({ colour, shade }) => [colour, shade])).toEqual([['blue', undefined], ['blue', 1], ['blue', 2]])
  expect(marks(drawing, 'box').map(({ paint, shade }) => [paint, shade])).toEqual([['blue', undefined], ['blue', 1], ['blue', 2]])
  expect(coloursOf(data([['a', '1', '2', '3']], 'x', 'y', 'z'), { form: 'columns', colours })).toEqual(colours)
  for (const theme of ['light', 'dark'] as const) {
    const { svg } = pictureOf(drawing, { title: 'T', theme })
    const blues = [undefined, 1, 2].map((shade) => toneOf(COLOURS[theme], 'blue', shade as Shade | undefined))
    expect(new Set(blues).size).toBe(3)
    // each stands in the legend and as a column
    for (const blue of blues) expect(svg.split(`fill="${blue}"`)).toHaveLength(3)
  }
  for (const theme of ['light', 'dark'] as const) for (const colour of SHEET_COLOURS) {
    const [none, one, two] = [undefined, 1, 2].map((shade) => contrast(toneOf(COLOURS[theme], colour, shade as Shade | undefined), COLOURS[theme].ground))
    // a shade is never paler than the colour itself, and each can be told from the one before
    expect([theme, colour, one! > none! * 1.35, two! > one! * 1.2]).toEqual([theme, colour, true, true])
  }
  // grey is the eighth piece of a pie, and what is drawn together is grey too
  const many = data(Array.from({ length: 20 }, (_, at) => [`p${at}`, String(100 - at)]), 'N')
  const pieces = marks(draw(many, { form: 'pie' }), 'box').map(({ paint, shade }) => `${paint} ${shade}`)
  expect(new Set(pieces).size).toBe(pieces.length)
})
const brightness = (hex: string): number => [1, 3, 5].map((from) => parseInt(hex.slice(from, from + 2), 16) / 255).map((one) => (one <= 0.03928 ? one / 12.92 : ((one + 0.055) / 1.055) ** 2.4)).reduce((sum, one, at) => sum + one * [0.2126, 0.7152, 0.0722][at]!, 0)
const contrast = (a: string, b: string): number => { const [low, high] = [brightness(a), brightness(b)].toSorted((x, y) => x - y) as [number, number]; return (high + 0.05) / (low + 0.05) }

test('each piece of a pie can have a colour of its own, by the name that it has in the table', () => {
  const goods = data([['Lamps', '10'], ['Bulbs', '30'], ['Cables', null], ['toString', '5']], 'N')
  expect(coloursOf(goods, { form: 'pie' })).toEqual({ Bulbs: 'green', Lamps: 'orange', toString: 'blue' } as never)
  const chosen: Chart = { form: 'pie', colours: { Lamps: 'green' } }
  expect(coloursOf(goods, chosen)).toEqual({ Bulbs: 'orange', Lamps: 'green', toString: 'blue' } as never)
  expect(marks(draw(goods, chosen), 'box').map(({ paint }) => paint)).toEqual(['orange', 'green', 'blue'])
  // the small ones that are drawn together are grey, whatever they are called
  const many = data(Array.from({ length: 20 }, (_, at) => [at === 0 ? 'Others' : `p${at}`, String(100 - at)]), 'N')
  const paints = marks(draw(many, { form: 'pie' }), 'box').map(({ paint }) => paint)
  expect([paints.length, paints[0], paints.at(-1), Object.keys(coloursOf(many, { form: 'pie' })).length]).toEqual([12, 'green', 'grey', 11])
  expect(coloursOf(data([]), { form: 'pie' })).toEqual({})
})

test('an axis has round numbers around the values', () => {
  expect(ticksOf(0, 48_300)).toEqual([0, 10_000, 20_000, 30_000, 40_000, 50_000])
  expect(ticksOf(-3, 7)).toEqual([-4, -2, 0, 2, 4, 6, 8])
  expect(ticksOf(0, 0)).toEqual([0, 1])
  expect(ticksOf(0, 0.003)).toEqual([0, 0.001, 0.002, 0.003])
  for (const most of [1, 9.99, 100, 12345.6, 1e12, 1e-6]) { const ticks = ticksOf(0, most); expect(ticks.at(-1)! >= most && ticks.length <= 12).toBe(true) }
})

test('a page without a look of its own gets plain letters, and its own look comes after them', () => {
  const page = '<!doctype html><html><head><meta charset="utf-8"><style>html{font-family:serif}</style></head><body><p>&lt;head></p></body></html>'
  const shown = shownPage(page)
  expect(shown.indexOf(':where(html)')).toBeLessThan(shown.indexOf('html{font-family:serif}'))
  expect(shown.replace(/<style>:where.*?<\/style>/, '')).toBe(page)
})

test('a picture and a saved page hold text and never code', () => {
  const evil = '<script>alert(1)</script>"&\u0000'
  const { svg } = pictureOf(draw(data([[evil, '1']], evil), { form: 'columns' }), { title: evil, under: [evil] })
  expect(svg).not.toContain('<script')
  expect(svg).not.toContain('\u0000')
  expect(svg.match(/https?:/g)).toHaveLength(1)
  const page = pageOfDocument(evil, `# ${evil}\n\n[x](javascript:alert(1)) <img src=x onerror=alert(1)>\n\n| a |\n| - |\n| ${evil} |`, 'en')
  expect(page).not.toMatch(/<script|<img|<a /)
})
