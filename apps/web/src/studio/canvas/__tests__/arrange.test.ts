/** The arrangement: the same for the same package, nothing on top of something else, and no line through a box. */
import { describe, expect, test } from 'bun:test'
import { arrange, type Arrangement, type Box, type PlacedStep, type Point } from '../arrange.ts'
import type { Fields, Picture } from '../picture.ts'
import { example, madeUpWorkflow, picture, steps } from './workflows.ts'

const step = (id: string, more: Fields = {}): Fields => ({ id, title: id, kind: 'read', read: 'x', ...more })
const placed = (arrangement: Arrangement, id: string) => arrangement.steps.find(({ step }) => step.id === id)!
const crosses = (a: Box, b: Box) => a.x < b.x + b.width - 0.01 && b.x < a.x + a.width - 0.01 && a.y < b.y + b.height - 0.01 && b.y < a.y + a.height - 0.01
const holds = (outer: Box, inner: Box) => inner.x >= outer.x - 0.01 && inner.y >= outer.y - 0.01 && inner.x + inner.width <= outer.x + outer.width + 0.01 && inner.y + inner.height <= outer.y + outer.height + 0.01

/** The points of a line as the page draws it: straight down, and a curve where it goes to the side. */
function drawnPoints(points: readonly Point[]): Point[] {
  return points.slice(1).flatMap((to, index) => {
    const from = points[index]!
    return Array.from({ length: 21 }, (_, part) => {
      const t = part / 20
      const middle = (from.y + to.y) / 2
      const curve = (a: number, b: number, c: number, d: number) => (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t ** 2 * c + t ** 3 * d
      return { x: curve(from.x, from.x, to.x, to.x), y: curve(from.y, middle, middle, to.y) }
    })
  })
}

/** Everything that is wrong with a picture, in words. */
function faults(of: Picture): string[] {
  const drawn = arrange(of)
  const found: string[] = []
  const all: Box = { x: 0, y: 0, width: drawn.width, height: drawn.height }
  // What holds a text: the cards, and the heads of the lanes
  const texts = [
    { name: 'start', box: drawn.start as Box },
    ...drawn.steps.map(({ step, x, y, width, height }) => ({ name: step.key, box: { x, y, width, height } })),
    ...drawn.lanes.filter(({ lane }) => lane.kind !== 'body').map(({ lane, x, y, width, titleLines, whenLines }) => ({ name: `lane ${lane.key}`, box: { x, y, width, height: 16 + titleLines * 20 + (whenLines > 0 ? 4 + whenLines * 18 : 0) } })),
  ]
  texts.forEach((one, index) => {
    if (!holds(all, one.box)) found.push(`${one.name} is outside`)
    for (const other of texts.slice(index + 1)) if (crosses(one.box, other.box)) found.push(`${one.name} is on ${other.name}`)
  })
  const inside = new Map(drawn.lanes.flatMap((lane) => lane.lane.steps.map((step) => [step.key, lane] as const)))
  for (const own of drawn.steps) {
    const lane = inside.get(own.step.key)
    if (lane && !holds(lane, own.frame ?? own)) found.push(`${own.step.key} is not in its lane`)
    for (const { key } of own.step.lanes) if (!holds(own.frame!, drawn.lanes.find(({ lane }) => lane.key === key)!)) found.push(`lane ${key} is not in its frame`)
  }
  for (const line of drawn.lines) {
    for (const point of drawnPoints(line.points)) {
      const hit = texts.find(({ box: { x, y, width, height } }) => point.x > x + 0.5 && point.x < x + width - 0.5 && point.y > y + 0.5 && point.y < y + height - 0.5)
      if (hit) {
        found.push(`the line ${line.key} goes through ${hit.name}`)
        break
      }
    }
  }
  return found
}

describe('nothing is on top of something else, and no line goes through a text', () => {
  test('in the examples', () => {
    expect(faults(example('refund'))).toEqual([])
    expect(faults(example('everything'))).toEqual([])
  })
  test.each([1, 10, 50, 200])('in made-up workflows with %d steps', (count) => {
    for (let seed = 1; seed <= 25; seed++) {
      const of = picture(madeUpWorkflow(count, seed))
      expect(of.steps).toHaveLength(count)
      expect(faults(of), `seed ${seed}`).toEqual([])
    }
  })
  test('with 60 branches in one step, which stand in rows', () => {
    const of = steps(step('a'), { id: 'c', title: 'Which one?', kind: 'choose', branches: Array.from({ length: 60 }, (_, i) => ({ id: `b${i}`, title: `Branch ${i}`, when: '${input.x}', steps: [step(`s${i}`)] })) }, step('z'))
    expect(faults(of)).toEqual([])
    const drawn = arrange(of)
    expect(drawn.width).toBeLessThan(1400)
    expect(new Set(drawn.lanes.filter(({ lane }) => lane.kind === 'branch').map(({ y }) => y)).size).toBe(15)
  })
  test('with steps that wait for each other, for themselves and for steps that do not exist', () => {
    const of = steps(step('a', { after: ['c'] }), step('b'), step('c'), step('d', { after: ['d', 'nobody'] }), step('e', { after: ['a', 'd'] }))
    expect(faults(of)).toEqual([])
    expect(arrange(of).steps).toHaveLength(5)
  })
})

describe('the same picture', () => {
  test('every time, for the same package', () => {
    for (const make of [() => example('refund'), () => example('everything'), () => picture(madeUpWorkflow(200, 7))]) {
      const placesOf = ({ step: _, ...box }: Arrangement['steps'][number]) => box
      const [one, two] = [arrange(make()), arrange(make())]
      expect(two.steps.map(placesOf)).toEqual(one.steps.map(placesOf))
      expect(two.lines).toEqual(one.lines)
    }
  })
  test('of the refund example, place by place', () => {
    const drawn = arrange(example('refund'))
    expect(drawn.steps.map(({ step, x, y, width, height }) => [step.id, x, y, width, height])).toEqual([
      ['read-letter', 394, 124, 272, 90],
      ['invoice', 394, 250, 272, 90],
      ['decide', 394, 376, 272, 90],
      ['allowed', 24, 502, 1012, 90],
      ['book', 56, 700, 272, 174],
      ['ask-finance', 388, 774, 272, 108],
      ['booked', 56, 934, 272, 90],
      ['refused', 732, 660, 272, 90],
    ])
  })
  test('also after a change that says nothing about its look', () => {
    const [before, after] = [madeUpWorkflow(50, 3), structuredClone(madeUpWorkflow(50, 3)) as { steps: { with?: unknown; description?: string }[] }]
    after.steps[0]!.with = { a: 1 }
    after.steps[0]!.description = 'A long text that stands in the side page.'
    expect(arrange(picture(after)).lines).toEqual(arrange(picture(before)).lines)
  })
})

describe('from top to bottom', () => {
  test('a list stands on one line, each step below the one before it', () => {
    const drawn = arrange(steps(step('a'), step('b', { title: 'A longer title that needs two lines or more' }), step('c')))
    const middles = drawn.steps.map(({ x, width }) => x + width / 2)
    expect(new Set([...middles, drawn.start.x + drawn.start.width / 2]).size).toBe(1)
    const tops = [drawn.start.y, ...drawn.steps.map(({ y }) => y)]
    expect(tops).toEqual([...tops].sort((a, b) => a - b))
    expect(drawn.lines).toHaveLength(3)
  })
  test('steps with the same "after" stand beside each other, and the one that waits for both below them', () => {
    const drawn = arrange(steps(step('a'), step('b', { after: ['a'] }), step('c', { after: ['a'] }), step('d', { after: ['b', 'c'] })))
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id) => placed(drawn, id)) as [PlacedStep, PlacedStep, PlacedStep, PlacedStep]
    expect(b.y).toBe(c.y)
    expect(b.x).not.toBe(c.x)
    expect(a.y).toBeLessThan(b.y)
    expect(d.y).toBeGreaterThan(b.y + b.height)
    expect(drawn.lines).toHaveLength(5)
  })
  test('what is done after a failure stands beside its step, and the next step stays on the line', () => {
    const drawn = arrange(steps(step('a', { on_failure: { steps: [step('f')], then: 'stop' } }), step('b')))
    const [a, f, b] = ['a', 'f', 'b'].map((id) => placed(drawn, id)) as [PlacedStep, PlacedStep, PlacedStep]
    expect(f.x).toBeGreaterThan(a.x + a.width)
    expect(b.x).toBe(a.x)
    expect(drawn.lines.map(({ kind }) => kind).sort()).toEqual(['failure', 'flow', 'flow'])
  })
  test('no line leaves the end of a run, but one leaves an end that can be skipped', () => {
    const lines = (when?: string) => arrange(steps({ id: 'e', title: 'End', kind: 'end', result: 'x', ...(when ? { when } : {}) }, step('b'))).lines.length
    expect(lines()).toBe(1)
    expect(lines('${input.x}')).toBe(2)
  })
})

test('200 steps are arranged in much less than a second', () => {
  const of = picture(madeUpWorkflow(200, 11))
  arrange(of)
  const begin = performance.now()
  for (let i = 0; i < 5; i++) arrange(of)
  const each = (performance.now() - begin) / 5
  console.log(`200 steps: ${each.toFixed(1)} ms`)
  expect(each).toBeLessThan(500)
})
