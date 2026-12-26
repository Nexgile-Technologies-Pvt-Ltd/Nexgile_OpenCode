import { describe, expect, it } from 'bun:test'
import { sortedByName } from '../sorted-by-name'

const sorted = (...names: string[]) => sortedByName(names.map(name => ({ name })), item => item.name).map(item => item.name)

describe('a list in the order of the names it shows', () => {
  it('puts capitals and small letters together, and 2 before 10', () => {
    expect(sorted('release-10', 'Zoo', 'apple', 'release-2', 'Banana')).toEqual(['apple', 'Banana', 'release-2', 'release-10', 'Zoo'])
  })

  it('takes names of any script and empty ones, and keeps two of the same name in the order they came', () => {
    const order = sorted('時計', 'Übersicht', '', 'zebra', 'مرحبا')
    expect(order[0]).toBe('')
    expect(order.indexOf('Übersicht')).toBeLessThan(order.indexOf('zebra'))
    expect(order).toHaveLength(5)
    const twins = [{ name: 'pdf', at: 1 }, { name: 'PDF', at: 2 }, { name: 'docx', at: 3 }]
    expect(sortedByName(twins, item => item.name).map(item => item.at)).toEqual([3, 1, 2])
  })

  it('leaves the list it was given as it is', () => {
    const given = ['b', 'a']
    expect(sortedByName(given, name => name)).toEqual(['a', 'b'])
    expect(given).toEqual(['b', 'a'])
  })
})
