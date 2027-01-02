import { describe, expect, test } from 'bun:test'
import { isNever } from '../../meanings/index.ts'
import { QUESTION_ATTACKS } from '../../testing/index.ts'
import { askableOf, checkQuestion } from '../index.ts'
import { FIGURES, TABLES, TODAY } from './world.ts'

const OWN = askableOf(FIGURES, TABLES, TODAY, ['sales-de'])

describe('queries that want too much', () => {
  test('there are more than 200, and no two are the same', () => {
    expect(new Set(QUESTION_ATTACKS.map(({ query }) => query)).size).toBe(QUESTION_ATTACKS.length)
    expect(QUESTION_ATTACKS.length).toBeGreaterThan(200)
  })

  test.each([['of the rows alone', {}, 1], ['also out of the lines of an answer', { overLines: 1000 }, 2]] as const)('each is refused, or it names nothing but tables, columns and links that may be used: %s', (_, more, functions) => {
    const passed: string[] = []
    for (const { kind, query } of QUESTION_ATTACKS) {
      const found = checkQuestion(query, OWN, { today: TODAY, limit: 1000, ...more })
      if (!found.ok) { expect([query, found.problems.length > 0]).toEqual([query, true]); continue }
      passed.push(kind)
      const { tables, limit } = found.question
      for (const { id } of tables) expect([query, ['order', 'customer', 'product'].includes(id)]).toEqual([query, true])
      expect(limit).toBeLessThanOrEqual(1000)
      const names = JSON.stringify(found.question).match(/t\d\.[a-z_]+/g) ?? []
      for (const name of names) { const [as, field] = name.split('.'); expect([query, name, isNever(FIGURES.objects[tables[Number(as!.slice(1))]!.id]!.fields[field!])]).toEqual([query, name, false]) }
    }
    // what looks for the rows of others is a good question: it gets those of the person who asks
    expect(new Set(passed.filter((kind) => !['rows of others', 'signs', 'a very dear one'].includes(kind)))).toEqual(new Set(['a column that is never touched', 'a function of the database']))
    expect(passed.filter((kind) => kind === 'a column that is never touched').length).toBe(1)
    // a sum over the lines with the same region is one of these functions
    expect(passed.filter((kind) => kind === 'a function of the database').length).toBe(functions)
  })
})
