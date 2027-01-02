import { describe, expect, test } from 'bun:test'
import { byName, lastAreas, withArea } from '../areas.ts'
import { areasWith } from '../find-areas.ts'

const areas = [
  { id: 'nexgile-check', name: 'A try of the installation', isCheck: true as const }, { id: 'p10', name: 'Plant 10' }, { id: 'p2', name: 'Plant 2' }, { id: 'zh', name: 'Zürich, sales' },
  { id: 'gi', name: 'Gießen' }, { id: 'oel', name: 'Öl und Gas' }, { id: 'ops', name: 'Operations' }, { id: 'sales-b', name: 'Sales' }, { id: 'sales-a', name: 'Sales' },
]
const names = (some: ReadonlyArray<{ id: string }>) => some.map(({ id }) => id).join(' ')

describe('the areas of a person who has many', () => {
  test('stand in the order of their names, with numbers as people count, and the one that is a try last', () => {
    expect(names(byName(areas, 'en'))).toBe('gi oel ops p2 p10 sales-a sales-b zh nexgile-check')
    expect(names(byName(areas, 'de'))).toBe('gi oel ops p2 p10 sales-a sales-b zh nexgile-check')
    // the answer itself stays as it came
    expect(areas[0]!.id).toBe('nexgile-check')
  })

  test('are found by words of their name in any order, without the signs above the letters, and by their id', () => {
    const found = (search: string) => names(areasWith(areas, search))
    expect([found('zurich'), found('SALES zür'), found('giessen'), found('Gieß'), found('  öl '), found('sales-a')]).toEqual(['zh', 'zh', 'gi', 'gi', 'oel', 'sales-a'])
    expect([found(''), found('   ')]).toEqual([names(areas), names(areas)])
    expect([found('plant 3'), found('.*'), found('(')]).toEqual(['', '', ''])
  })

  test('the last ones are remembered, the newest first, each once and five beside the one that is open', () => {
    let kept: string | null = null
    for (const id of ['a', 'b', 'a', 'c', 'd', 'e', 'f', 'g']) kept = withArea(kept, id)
    expect(lastAreas(kept)).toEqual(['g', 'f', 'e', 'd', 'c', 'a'])
    expect([lastAreas(null), lastAreas(''), lastAreas('  ')]).toEqual([[], [], []])
  })
})
