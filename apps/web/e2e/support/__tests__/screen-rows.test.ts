/** UIK-5: what `specs-screen-measures.e2e.ts` calls worse, and what it lets through. */
import { describe, expect, test } from 'bun:test'
import { pagesOfRun, problemsOf, rowInDepth, TARGET, type Measured, type Row } from '../../specs/support/screen-rows.ts'

const ROW: Row = {
  path: '/s/basket', content: '[data-text]', today: { wide: [591, 63], phone: [700, 40] },
  list: { row: 'tr', today: { rows: 4, shown: 60 }, target: { rows: 20, shown: 34 } },
}
const controls = (count: number) => Array.from({ length: count }, (_, at) => `button "Button ${at + 1}"`)
const measured = (over: Partial<Measured> = {}): Measured => ({ page: 'spec', size: 'wide', first: 591, line: 'Requirements Document', controls: controls(63), wide: [], ...over })

describe('a page that is not rebuilt', () => {
  test('is right with the numbers of today, and with better ones', () => {
    expect(problemsOf(ROW, measured())).toEqual([])
    expect(problemsOf(ROW, measured({ first: 120, controls: controls(2) }))).toEqual([])
  })

  test('may be a pixel lower on another machine, not two', () => {
    expect(problemsOf(ROW, measured({ first: 592 }))).toEqual([])
    expect(problemsOf(ROW, measured({ first: 593 }))).toEqual(['spec, 1440×900: "Requirements Document" starts 593 px down, at most 591'])
  })

  test('with one control more names every one of them', () => {
    const [problem, ...others] = problemsOf(ROW, measured({ controls: controls(64) }))
    expect(others).toEqual([])
    expect(problem).toStartWith('spec, 1440×900: 64 controls above "Requirements Document", at most 63:\n    button "Button 1"\n')
    for (const control of controls(64)) expect(problem!.split('\n    ')).toContain(control)
  })

  test('has numbers of its own for each size', () => {
    expect(problemsOf(ROW, measured({ size: 'phone', first: 700, controls: controls(40) }))).toEqual([])
    expect(problemsOf(ROW, measured({ size: 'phone', first: 700, controls: controls(41) }))[0]).toStartWith('spec, 390×844: 41 controls')
  })

  test('may not be wider than the window', () => {
    expect(problemsOf(ROW, measured({ wide: ['body 460>390: div.table'] }))).toEqual(['spec, 1440×900: wider than the window: body 460>390: div.table'])
  })

  test('keeps the rows of its list, and gets no more controls in the window', () => {
    expect(problemsOf(ROW, measured({ rows: 4, shown: 60 }))).toEqual([])
    expect(problemsOf(ROW, measured({ rows: 3, shown: 61 }))).toEqual(['spec, 1440×900: 3 rows of the list in the window, at least 4', 'spec, 1440×900: 61 controls in the window, at most 60'])
  })
})

describe('a rebuilt page', () => {
  test('is held to the target in what it has reached, and to today in the rest', () => {
    const row: Row = { ...ROW, reached: ['first'] }
    expect(problemsOf(row, measured({ first: TARGET[0] }))).toEqual([])
    expect(problemsOf(row, measured({ first: 200 }))).toEqual(['spec, 1440×900: "Requirements Document" starts 200 px down, at most 160'])
    expect(problemsOf(row, measured({ first: 100, controls: controls(64) }))).toHaveLength(1)
  })

  test('turns red with its sixteenth button', () => {
    const row: Row = { ...ROW, reached: ['first', 'controls'] }
    expect(problemsOf(row, measured({ first: 120, controls: controls(15) }))).toEqual([])
    expect(problemsOf(row, measured({ first: 120, controls: controls(16) }))[0]).toEndWith('button "Button 16"')
  })

  test('is held to a target of its own where the row has one', () => {
    const row: Row = { ...ROW, target: [160, 20], reached: ['controls'] }
    expect(problemsOf(row, measured({ controls: controls(20) }))).toEqual([])
    expect(problemsOf(row, measured({ controls: controls(21) }))).toHaveLength(1)
  })

  test('may have one for a single size, and keeps to the common one at the others', () => {
    const row: Row = { ...ROW, target: { phone: [280, 15] }, reached: ['first'] }
    expect(problemsOf(row, measured({ size: 'phone', first: 280, controls: [] }))).toEqual([])
    expect(problemsOf(row, measured({ size: 'phone', first: 282, controls: [] }))).toEqual(['spec, 390×844: "Requirements Document" starts 282 px down, at most 280'])
    expect(problemsOf(row, measured({ first: 200, controls: [] }))).toEqual(['spec, 1440×900: "Requirements Document" starts 200 px down, at most 160'])
  })

  test('shows the rows of its target; without one it keeps those of today', () => {
    const row: Row = { ...ROW, reached: ['rows', 'shown'] }
    expect(problemsOf(row, measured({ rows: 20, shown: 34 }))).toEqual([])
    expect(problemsOf(row, measured({ rows: 19, shown: 35 }))).toHaveLength(2)
    const rowsOnly: Row = { ...row, list: { ...ROW.list!, target: { rows: 20 } } }
    expect(problemsOf(rowsOnly, measured({ rows: 20, shown: 60 }))).toEqual([])
    expect(problemsOf(rowsOnly, measured({ rows: 20, shown: 61 }))).toHaveLength(1)
  })
})

test('a run measures every page, or those it was asked for; a wrong name is an error', () => {
  const all = ['specs', 'work items', 'spec']
  expect(pagesOfRun(all, undefined)).toEqual(all)
  expect(pagesOfRun(all, ' ')).toEqual(all)
  expect(pagesOfRun(all, 'spec, specs')).toEqual(['specs', 'spec'])
  expect(() => pagesOfRun(all, 'specs, wiki')).toThrow('No page is called wiki. There are: specs, work items, spec')
})

describe('a page where specs.full_depth is on', () => {
  const reached: Row = { ...ROW, reached: ['first', 'controls', 'rows', 'shown'], target: { wide: [172, 18] } }

  test('may have the search of the header, and not one control more than that', () => {
    const first = 160
    expect(problemsOf(rowInDepth(reached), measured({ first, controls: controls(19) }))).toEqual([])
    expect(problemsOf(rowInDepth(reached), measured({ first, controls: controls(20) }))[0]).toStartWith('spec, 1440×900: 20 controls above "Requirements Document", at most 19')
    // a size without numbers of its own keeps to those of every page
    expect(problemsOf(rowInDepth(reached), measured({ size: 'phone', first, controls: controls(TARGET[1] + 1) }))).toEqual([])
    expect(problemsOf(rowInDepth(reached), measured({ size: 'phone', first, controls: controls(TARGET[1] + 2) }))).toHaveLength(1)
    expect(problemsOf(rowInDepth(reached), measured({ size: 'phone', first: TARGET[0] + 2, controls: [] }))).toHaveLength(1)
    expect(problemsOf(rowInDepth(reached), measured({ first, controls: [], rows: 20, shown: 35 }))).toEqual([])
    expect(problemsOf(rowInDepth(reached), measured({ first, controls: [], rows: 19, shown: 36 }))).toHaveLength(2)
    expect(problemsOf(rowInDepth(ROW), measured({ controls: controls(64) }))).toEqual([])
    expect(problemsOf(rowInDepth(ROW), measured({ controls: controls(65) }))).toHaveLength(1)
  })

  test('keeps the numbers of the plan where it made another page of it, at the sizes that it names', () => {
    const row = rowInDepth({ ...reached, depth: { target: { wide: [227, 24] } } })
    expect(problemsOf(row, measured({ first: 227, controls: controls(24) }))).toEqual([])
    expect(problemsOf(row, measured({ first: 229, controls: controls(25) }))).toHaveLength(2)
    expect(problemsOf(row, measured({ size: 'phone', first: 160, controls: controls(17) }))).toHaveLength(1)
  })
})
