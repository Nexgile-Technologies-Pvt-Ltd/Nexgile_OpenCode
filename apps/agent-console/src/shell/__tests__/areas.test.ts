import { describe, expect, test } from 'bun:test'
import type { AreaOfMe } from '../../pages/index.ts'
import { byName, lastAreas, pageIn, withArea, withOwnNames } from '../areas.ts'
import { areasWith } from '../find-areas.ts'
import { inboxOf, inNumbers } from '../waiting.ts'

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

  test('two with the same name say their ids too, and the others stay as they are', () => {
    const own = withOwnNames([...areas, { id: 'sales-c', name: ' sales' }])
    expect(own.filter(({ id }) => id.startsWith('sales')).map(({ name }) => name)).toEqual(['Sales (sales-b)', 'Sales (sales-a)', ' sales (sales-c)'])
    expect(own.find(({ id }) => id === 'zh')).toBe(areas[3]!)
    const all = areas.slice(0, 5)
    expect(withOwnNames(all)).toBe(all)
  })
})

describe('from one area to another', () => {
  const area = (roles: string[], features: AreaOfMe['features'] = []): AreaOfMe => ({ id: 'b', name: 'B', roles, features, sees: { starts: true, runs: true } }) as AreaOfMe

  test('the same page is open there, and where the person has none they begin at the beginning', () => {
    const all = ['administrator', 'operator', 'auditor', 'builder', 'approver']
    expect(['overview', 'inbox', 'runs', 'access', 'files', 'models'].map((page) => pageIn(area(all, ['files', 'models']), page))).toEqual(['overview', 'inbox', 'runs', 'access', 'files', 'models'].map((page) => `areas/b/${page}`))
    // a part that is off there, a role that they do not have there, an address that is nowhere, and no page at all
    for (const [there, page] of [[area(all), 'files'], [area(['approver']), 'access'], [area(all), 'no-such-page'], [area(all), '']] as const) expect(pageIn(there, page)).toBe('areas/b')
    // whoever has the pages for employees there begins on them
    expect(pageIn(area(['buyer'], ['chat']), 'access')).toBe('work/b')
    // one thing of a list is of its area alone, and the list is in both
    expect([pageIn(area(all, ['files']), 'file'), pageIn(area(all), 'file'), pageIn(area(all, ['chat']), 'conversations')]).toEqual(['areas/b/files', 'areas/b', 'areas/b'])
  })

  test('what waits there is in the inbox, and for an employee in their cases', () => {
    expect([inboxOf(area(['approver'])), inboxOf(area(['buyer'], ['chat'])), inboxOf(area(['operator'], ['chat']))]).toEqual(['areas/b/inbox', 'work/b/cases', 'areas/b/inbox'])
    expect([1, 99, 100].map(inNumbers)).toEqual(['1', '99', '99+'])
  })
})
