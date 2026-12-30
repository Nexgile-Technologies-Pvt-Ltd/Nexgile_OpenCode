/** #1770: what the address of the page of all agents says, where an agent leads, and pages that are put together. */
import { describe, expect, test } from 'bun:test'
import type { StudioAgentItem } from '@nexgile/platform-client'
import { matchStudioRoute } from '../../paths'
import { joinedBy, readOnFrom } from '../use-paged'
import { isFiltered, keyOf, pathOfAgent, wantedOf, wantedPath } from '../wanted'

const ID = '01a2b336-7bb1-76a8-b5a0-0ad7af9be8f6'
const agent = (id: string, more: Partial<StudioAgentItem> = {}): StudioAgentItem => ({
  project: { id: ID, title: 'Refunds', version: 3, updatedAt: '2026-12-27T00:00:00.000Z' }, id, title: id, description: '', isBroken: false, inNewest: true, model: 'main', does: 'looks', stage: 'draft',
  tools: [], helpers: [], release: null, places: [], ...more,
})

test('the address keeps what is looked for, and leaves out what is no such word', () => {
  const wanted = { search: 'invoice & refund', does: 'acts', stage: 'works' } as const
  const path = wantedPath('acme', wanted)
  expect(path).toBe('/o/acme/studio/agents?search=invoice+%26+refund&does=acts&stage=works')
  expect(wantedOf(path.split('?')[1]!)).toEqual(wanted)
  expect(wantedPath('acme', { search: '  ', does: null, stage: null })).toBe('/o/acme/studio/agents')
  expect(wantedOf('does=everything&stage=__proto__&search=')).toEqual({ search: '', does: null, stage: null })
  expect(wantedOf(`search=${'x'.repeat(500)}`).search).toHaveLength(200)
  expect([isFiltered(wanted), isFiltered({ search: ' ', does: null, stage: null })]).toEqual([true, false])
})

test('the page has one address', () => {
  for (const rest of ['agents', 'agents/']) expect(matchStudioRoute(rest)).toEqual({ page: 'agents' })
  for (const rest of ['agents/x', 'agent', 'Agents']) expect(matchStudioRoute(rest)).toEqual({ page: 'notFound' })
})

test('an agent leads to its form, to its file for whoever only looks or when nobody can read it, and to the versions when it is gone', () => {
  const at = (more: Partial<StudioAgentItem>, mayEdit = true) => pathOfAgent('acme', agent('reader', more), mayEdit).slice(`/o/acme/studio/projects/${ID}`.length)
  expect(at({})).toBe('?thing=agents%2Freader')
  expect(at({}, false)).toBe('/code?file=agents%2Freader.yaml')
  expect(at({ isBroken: true, title: null })).toBe('/code?file=agents%2Freader.yaml')
  expect(at({ inNewest: false })).toBe('/versions')
})

test('an agent that moved to the next page while somebody saved stands there once', () => {
  expect(joinedBy([agent('a'), agent('b')], [agent('b', { title: 'Newer' }), agent('c')], keyOf).map(({ title }) => title)).toEqual(['a', 'b', 'c'])
})

describe('a list that others change while somebody reads on', () => {
  /** A list in pages of two. `then` changes it before the answer with this number. */
  const reader = (list: string[], then: Record<number, () => void> = {}) => {
    const asked: number[] = []
    const ask = async (after: number) => {
      then[asked.push(after)]?.()
      return { items: list.slice(after, after + 2), next: after + 2 < list.length ? after + 2 : null, total: list.length }
    }
    type Said = Awaited<ReturnType<typeof ask>>
    const from = async (most: number) => {
      const said = await ask(0)
      return (await readOnFrom<Said, string>({ said, items: said.items }, most, { ask, itemsOf: ({ items }) => items, keyOf: (one) => one, nextOf: ({ next }) => next, totalOf: ({ total }) => total })).items.join('')
    }
    return { asked, from }
  }

  test('reads page after page, and no more than it needs', async () => {
    const { asked, from } = reader([...'abcdef'])
    expect(await from(3)).toBe('abcd')
    expect(asked).toEqual([0, 2])
    expect(await from(100)).toBe('abcdef')
  })

  test('one of the first page is deleted: the one that moved over the border is there all the same, and the deleted one is not', async () => {
    const list = [...'abcdef']
    const { asked, from } = reader(list, { 2: () => list.splice(0, 1) })
    expect(await from(3)).toBe('bcde')
    expect(asked).toEqual([0, 2, 0, 2])
  })

  test('one comes in before the others: it is there, and none is there twice', async () => {
    const list = [...'bcdef']
    expect(await reader(list, { 3: () => list.unshift('a') }).from(100)).toBe('abcdef')
  })

  test('the last page is empty by now: the list ends, and nothing asks for more', async () => {
    const list = [...'abc']
    expect(await reader(list, { 2: () => list.splice(1, 2) }).from(3)).toBe('a')
  })

  test('a list that never stands still is read to its end all the same', async () => {
    const list = [...'abcdef']
    let number = 0
    const { asked, from } = reader(list, Object.fromEntries(Array.from({ length: 100 }, (_, at) => [at + 2, () => list.push(`${number++}`)])))
    const read = await from(9)
    expect(new Set(read).size).toBe(read.length)
    expect(asked.length).toBeLessThan(15)
  })
})
