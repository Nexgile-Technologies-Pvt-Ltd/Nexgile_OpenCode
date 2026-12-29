/** What somebody chooses from stands by name, whatever order the server gives: specs come with the last changed first. */
import { describe, expect, test } from 'bun:test'
import { byName, byTitle } from '../by-name'
import { allSpecs } from '../every-page'
import { managersOf } from '../project-people'

describe('by name', () => {
  test('numbers by their value, large and small letters and accents beside each other', () => {
    expect(byTitle(['Step 10', 'step 2', 'Émile', 'Zeta', 'eagle', 'Step 1', 'Äpfel', 'apple'].map((title) => ({ title }))).map((x) => x.title)).toEqual(['Äpfel', 'apple', 'eagle', 'Émile', 'Step 1', 'step 2', 'Step 10', 'Zeta'])
  })

  test('who has no name comes last, and the same name keeps its order', () => {
    expect(byName([{ name: null, n: 1 }, { name: 'Mia', n: 2 }, { name: ' ', n: 3 }, { name: 'mia', n: 4 }, { name: 'Adam', n: 5 }], (x) => x.name).map((x) => x.n)).toEqual([5, 2, 4, 1, 3])
  })

  test('the list that was given stays as it is', () => {
    const given = [{ title: 'b' }, { title: 'a' }]
    expect(byName(given, (x) => x.title)).not.toBe(given)
    expect(given.map((x) => x.title)).toEqual(['b', 'a'])
  })
})

describe('the lists to choose from, over all their pages', () => {
  const person = (n: number, displayName: string | null, role = 'editor') => ({ userId: `u${n}`, displayName, role, email: `u${n}@acme.test` })
  const client = {
    call: async (_route: string, { query }: { query: { cursor?: string } }) =>
      query.cursor === 'two' ? { items: [{ title: 'branch 2' }], nextCursor: null } : { items: [{ title: 'Payments' }, { title: 'Branch 10' }], nextCursor: 'two' },
  } as never

  test('who manages a project: its own first, then the others, each by name', () => {
    const own = [person(1, 'Zoe', 'owner'), person(2, 'Adam', 'admin'), person(3, 'Mia', 'editor')]
    const org = [person(4, 'Olivia', 'owner'), person(5, 'Ben', 'admin'), person(1, 'Zoe', 'owner')]
    expect(managersOf(own as never, org as never).map((m) => m.displayName)).toEqual(['Adam', 'Zoe', 'Ben', 'Olivia'])
  })

  test('specs', async () => {
    expect((await allSpecs(client, { orgId: 'o', projectId: 'p' })).map((s) => s.title)).toEqual(['branch 2', 'Branch 10', 'Payments'])
  })
})
