import { describe, expect, test } from 'bun:test'
import { isAlike } from '../alike.ts'

type Statement = Parameters<typeof isAlike>[0]
const SELECT: Statement = { Query: { with: null, body: { Select: { select_token: { at: 1 }, projection: [{ Identifier: { value: 'region', span: { start: 7 } } }, { Number: ['1', false] }], distinct: false } } } }
/** A copy with one thing changed. */
const but = (change: (projection: unknown[], select: Record<string, unknown>) => void): Statement => {
  const copy = structuredClone(SELECT) as unknown as { Query: { body: { Select: { projection: unknown[] } & Record<string, unknown> } } }
  change(copy.Query.body.Select.projection, copy.Query.body.Select)
  return copy as unknown as Statement
}

describe('two statements', () => {
  test('are the same wherever their parts stand in the text', () => {
    expect(isAlike(SELECT, but((projection, select) => { projection[0] = { Identifier: { value: 'region', span: { start: 99 } } }; select.select_token = { at: 2 } }))).toBe(true)
    expect(isAlike(SELECT, but((_, select) => { delete select.select_token }))).toBe(true)
  })

  test.each<[string, Parameters<typeof but>[0]]>([
    ['one part more at the end of a list', (projection) => projection.push({ Number: ['2', false] })],
    ['one part less', (projection) => projection.pop()],
    ['two parts in another order', (projection) => projection.reverse()],
    ['another name', (projection) => { projection[0] = { Identifier: { value: 'Region', span: null } } }],
    ['a number as a text', (projection) => { projection[1] = { Number: [1, false] } }],
    ['a list in place of a part', (projection) => { projection[1] = [['1', false]] }],
    ['nothing in place of a part', (projection) => { projection[1] = null }],
    ['yes in place of no', (_, select) => { select.distinct = true }],
    ['a part that the other does not have', (_, select) => { select.having = null }],
    ['a part with another name', (_, select) => { delete select.distinct; select.top = false }],
  ])('differ by %s, whichever of them has it', (_, change) => {
    expect([isAlike(SELECT, but(change)), isAlike(but(change), SELECT)]).toEqual([false, false])
  })
})
