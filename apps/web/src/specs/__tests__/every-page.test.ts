/** QAL (#1865): a list to choose from is read to its last page; a sentence that names a few of many says how many there are beside them. */
import { describe, expect, test } from 'bun:test'
import type { PlatformClient } from '@nexgile/platform-client'
import { allMembers, allRepositories, allSpecs, everyPage, pageAt } from '../every-page'
import { byPersonName, inOrderOfNames } from '../people-order'
import { andMore, someOf } from '../some-of'
import { loadOrgPeople, loadProjectPeople } from '../org-people'
import { en } from './fixtures'

/** A list of `size` numbers in pages of `per`; `asked` has the cursors. */
const numbers = (size: number, per: number) => {
  const asked: (string | undefined)[] = []
  const page = (cursor: string | undefined) => {
    asked.push(cursor)
    const from = Number(cursor ?? 0)
    return Promise.resolve({ items: Array.from({ length: Math.min(per, size - from) }, (_, i) => from + i), nextCursor: from + per < size ? String(from + per) : null })
  }
  return { asked, page }
}

describe('fifty people to choose from', () => {
  const person = (displayName: string | null, email: string | null = null) => ({ displayName, email })

  test('by name, without case or accents and with numbers as a person counts; the email of who has no name; nobody without both before the others', () => {
    const people = [person(null), person('Zoe Martin'), person('Élodie Durand'), person('anna Berg'), person('Tester 10'), person('Tester 9'), person('Eddie Editor'), person('', 'mia@acme.test'), person('Emil Voss')]
    expect(inOrderOfNames(people).map((p) => p.displayName || p.email)).toEqual(['anna Berg', 'Eddie Editor', 'Élodie Durand', 'Emil Voss', 'mia@acme.test', 'Tester 9', 'Tester 10', 'Zoe Martin', null])
    expect(people[0]!.displayName).toBeNull()
  })

  test('two of one name keep the order they came in, and so do two without', () => {
    const people = [{ ...person('Anna Berg'), n: 1 }, { ...person(null), n: 2 }, { ...person('anna berg'), n: 3 }, { ...person(''), n: 4 }]
    expect(inOrderOfNames(people).map((p) => p.n)).toEqual([1, 3, 2, 4])
    expect(byPersonName(people[1]!, people[3]!)).toBe(0)
  })

  test('over the pages of the server, which come in the order in which people were added', async () => {
    const names = ['Zoe', 'Adam', 'Mia', 'Ben']
    const client = {
      call: (_: string, { query }: { query: { cursor?: string } }) => Promise.resolve({ items: names.slice(query.cursor ? 2 : 0, query.cursor ? 4 : 2).map((displayName) => ({ userId: displayName, displayName })), nextCursor: query.cursor ? null : 'next' }),
    } as unknown as PlatformClient
    const inOrder = ['Adam', 'Ben', 'Mia', 'Zoe']
    expect((await allMembers(client, { orgId: 'o', projectId: 'p' })).map((m) => m.displayName)).toEqual(inOrder)
    expect((await loadProjectPeople(client, 'o', 'p')).map((m) => m.displayName)).toEqual(inOrder)
    const org = await loadOrgPeople(client, 'o')
    expect([org.people.map((m) => m.displayName), org.truncated]).toEqual([inOrder, false])
    // of more than can be read, those who were read
    expect((await loadOrgPeople(client, 'o', 1))).toMatchObject({ people: [{ displayName: 'Adam' }, { displayName: 'Zoe' }], truncated: true })
  })
})

describe('all pages of a list', () => {
  test('in their order, each once, and no request after the last one', async () => {
    const list = numbers(250, 100)
    const all = await everyPage(list.page)
    expect([all.length, all[0], all[249], new Set(all).size]).toEqual([250, 0, 249, 250])
    expect(list.asked).toEqual([undefined, '100', '200'])
  })

  test('one page, a page that is just full, and an empty list each take one request', async () => {
    for (const size of [0, 40, 100]) {
      const list = numbers(size, 100)
      expect([(await everyPage(list.page)).length, list.asked.length]).toEqual([size, 1])
    }
  })

  test('ends after as many pages as were asked for, and when the server names the same page again', async () => {
    const list = numbers(5000, 100)
    expect([(await everyPage(list.page, 3)).length, list.asked.length]).toEqual([300, 3])
    let asked = 0
    const stuck = () => (asked++, Promise.resolve({ items: [1], nextCursor: 'same' }))
    expect([await everyPage(stuck), asked]).toEqual([[1, 1], 2])
  })

  test('a page that cannot be read refuses the whole: half a list would look like all of it', async () => {
    const list = numbers(250, 100)
    await expect(everyPage((cursor) => (cursor === '100' ? Promise.reject(new Error('offline')) : list.page(cursor)))).rejects.toThrow('offline')
  })

  test("a project's repositories, people and specs", async () => {
    const asked: unknown[] = []
    const client = {
      call: (route: string, { params, query }: { params: unknown; query: { cursor?: string } }) => {
        asked.push([route, params, query])
        return Promise.resolve({ items: [{ id: query.cursor ?? 'first' }], nextCursor: query.cursor ? null : 'next' })
      },
    } as unknown as PlatformClient
    const project = { orgId: 'o', projectId: 'p' }
    for (const [read, route] of [[allRepositories, 'specs.repositories.list'], [allMembers, 'specs.members.list'], [allSpecs, 'specs.specs.list']] as const) {
      asked.length = 0
      expect((await read(client, project)).map((one) => (one as { id: string }).id)).toEqual(['first', 'next'])
      expect(asked).toEqual([[route, project, { limit: 100 }], [route, project, { limit: 100, cursor: 'next' }]])
    }
    expect(pageAt(undefined, 50)).toEqual({ limit: 50 })
  })
})

describe('a few of many', () => {
  const keys = (n: number) => Array.from({ length: n }, (_, i) => `NEX-${i + 1}`)

  test('all of them while they are few, else the first ones and how many more', () => {
    expect(someOf(keys(1), en)).toBe('NEX-1')
    expect(someOf(keys(5), en)).toBe('NEX-1, NEX-2, NEX-3, NEX-4, and NEX-5')
    expect(someOf(keys(6), en)).toBe('NEX-1, NEX-2, NEX-3, NEX-4, NEX-5, and 1 more')
    expect(someOf(keys(1239), en, 2)).toBe('NEX-1, NEX-2, and 1,237 more')
    expect(someOf([], en)).toBe('')
  })

  test('behind a list of links: nothing while it shows all', () => {
    expect([andMore(5, 5, en), andMore(0, 5, en), andMore(6, 5, en), andMore(2005, 5, en)]).toEqual(['', '', ' and 1 more', ' and 2,000 more'])
  })
})
