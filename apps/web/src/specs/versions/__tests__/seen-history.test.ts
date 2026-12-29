/** PGE-3: which versions are new to a person: what is kept of their last visit, and whose versions count. The number on the tab: `specs-side-tabs.e2e.ts`. */
import { describe, expect, test } from 'bun:test'
import { countNew, keepSeen, NEW_VERSIONS_MAX, newVersions, seenUntil } from '../seen-history'
import { ANA, BEN, version } from './fixtures'

const storage = (first: Record<string, string> = {}) => {
  const kept = new Map(Object.entries(first))
  return { kept, getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) }
}

describe('what is kept of the last visit', () => {
  test('for each person and each document; a document they never opened has none', () => {
    const browser = storage()
    keepSeen('ana', 'd1', '2026-12-02T10:00:00.000Z', browser)
    expect([seenUntil('ana', 'd1', browser), seenUntil('ana', 'd2', browser), seenUntil('ben', 'd1', browser)]).toEqual(['2026-12-02T10:00:00.000Z', null, null])
    expect(seenUntil('ana', 'constructor', browser)).toBeNull()
  })

  test('only goes forward: an older page that closes later takes nothing back', () => {
    const browser = storage()
    keepSeen('ana', 'd1', '2026-12-02T10:00:00.000Z', browser)
    keepSeen('ana', 'd1', '2026-12-01T10:00:00.000Z', browser)
    expect(seenUntil('ana', 'd1', browser)).toBe('2026-12-02T10:00:00.000Z')
  })

  test('of the last 300 documents, those that were open last', () => {
    const browser = storage()
    for (let at = 0; at < 300; at++) keepSeen('ana', `d${at}`, '2026-12-01T10:00:00.000Z', browser)
    keepSeen('ana', 'd0', '2026-12-02T10:00:00.000Z', browser)
    keepSeen('ana', 'one-more', '2026-12-02T10:00:00.000Z', browser)
    expect([seenUntil('ana', 'd0', browser), seenUntil('ana', 'd1', browser), seenUntil('ana', 'd2', browser)]).toEqual(['2026-12-02T10:00:00.000Z', null, '2026-12-01T10:00:00.000Z'])
  })

  test('what cannot be read or kept counts as never seen, and breaks nothing', () => {
    for (const value of ['no JSON', '[]', '7', 'null', '{"d1":7}']) expect(seenUntil('ana', 'd1', storage({ 'nexgile.specs.historySeen:ana': value }))).toBeNull()
    expect(() => keepSeen('ana', 'd1', '2026-12-02T10:00:00.000Z', { getItem: () => { throw new Error('refused') }, setItem: () => { throw new Error('full') } })).not.toThrow()
    expect(seenUntil('ana', 'd1', null)).toBeNull()
  })
})

describe('the versions that are new', () => {
  const since = '2026-12-02T10:00:00.000Z'
  const later = { createdAt: '2026-12-02T11:00:00.000Z' }
  const ana = { id: ANA, name: 'Ana Silva' }
  const ben = { id: BEN, name: 'Ben Ito' }

  test('are those after the last visit in which somebody else had a part', () => {
    const bens = version({ ...later, authors: [ben], createdBy: BEN })
    const both = version({ ...later, authors: [ana, ben], createdBy: ANA })
    const mine = version({ ...later, authors: [ana], createdBy: ANA })
    const old = version({ createdAt: since, authors: [ben] })
    expect(newVersions([bens, both, mine, old], since, ANA)).toEqual([bens, both])
  })

  test('one without an author is new unless the person made it: a restore, or a version of the platform', () => {
    const platform = version({ ...later })
    const restored = version({ ...later, createdBy: ANA })
    expect(newVersions([platform, restored], since, ANA)).toEqual([platform])
  })

  test('one with words of the agent is new to the person who asked for them too', () => {
    const drafted = version({ ...later, authors: [ana], sources: ['agent'] })
    expect(newVersions([drafted], since, ANA)).toEqual([drafted])
  })

  test('a suggestion that the person accepted, and a version they restored, are their own', () => {
    const accepted = version({ ...later, authors: [ana], sources: ['suggestions'] })
    const restored = version({ ...later, kind: 'restore', createdBy: ANA, authors: [ana], sources: ['restore'] })
    const byBen = version({ ...later, authors: [ben], sources: ['suggestions'] })
    expect(newVersions([accepted, restored, byBen], since, ANA)).toEqual([byBen])
  })

  test('QAL (#1865): the newest 25 are read. When even the oldest of them is new, there may be more, and the number says so', () => {
    const read = Array.from({ length: NEW_VERSIONS_MAX }, () => version({ ...later, authors: [ben] }))
    const old = version({ createdAt: since, authors: [ben] })
    expect(countNew(read, true, since, ANA)).toEqual({ count: 25, isMore: true })
    // there are no older ones; or the older ones are known already
    expect(countNew(read, false, since, ANA)).toEqual({ count: 25, isMore: false })
    expect(countNew([...read.slice(1), old], true, since, ANA)).toEqual({ count: 24, isMore: false })
    // all that was read is the person's own: nothing is new that anybody knows of
    expect(countNew(read.map((one) => ({ ...one, authors: [ana] })), true, since, ANA)).toEqual({ count: 0, isMore: false })
  })
})
