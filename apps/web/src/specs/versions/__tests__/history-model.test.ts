/**
 * SPC-06 step 6: the History panel's rows without React: newest first under "Current", grouped by the day in the
 * person's time zone, "Named only", the pair Compare starts with, the badges, what the person may do, the restore notice.
 */
import { describe, expect, test } from 'bun:test'
import { en } from '../../__tests__/fixtures'
import { authorNames, comparePairFor, dayOf, historyGroups, historyRights, initialsOf, KIND_KEYS, restoredFromOf, restoreNotice, takenOverBy, takenOverWords, versionSourceBadges, versionTitle } from '../history-model'
import { ANA, BEN, version } from './fixtures'

describe('rows', () => {
  test('newest first, one group per day in the time zone, a version read twice shown once', () => {
    const a = version({ createdAt: '2026-12-01T22:30:00.000Z' })
    const b = version({ createdAt: '2026-12-02T08:00:00.000Z' })
    const c = version({ createdAt: '2026-12-02T09:00:00.000Z', kind: 'named', name: 'Shared with the client' })
    const utc = historyGroups([a, b, c, b], { timeZone: 'UTC' })
    expect(utc.map((g) => [g.day, g.rows.map((r) => r.version.id)])).toEqual([
      ['2026-12-02', [c.id, b.id]],
      ['2026-12-01', [a.id]],
    ])
    // in Kolkata (UTC+5:30) 22:30 UTC is already the 2nd
    const kolkata = historyGroups([a, b, c], { timeZone: 'Asia/Kolkata' })
    expect(kolkata.map((g) => [g.day, g.rows.length])).toEqual([['2026-12-02', 3]])
    expect(dayOf('2026-12-01T22:30:00.000Z', 'Asia/Kolkata')).toBe('2026-12-02')
  })

  test('the same time orders by id; Named only keeps versions with a name; isLatest only when it holds the current text', () => {
    const x = version({ id: '00000000-0000-4000-8000-0000000000a1', createdAt: '2026-12-02T10:00:00.000Z', revision: 4 })
    const y = version({ id: '00000000-0000-4000-8000-0000000000b1', createdAt: '2026-12-02T10:00:00.000Z', revision: 5, name: 'Draft for review', kind: 'named' })
    expect(historyGroups([x, y], { timeZone: 'UTC' })[0]!.rows.map((r) => r.version.id)).toEqual([y.id, x.id])
    expect(historyGroups([x, y], { namedOnly: true, timeZone: 'UTC' })[0]!.rows.map((r) => r.version.id)).toEqual([y.id])
    expect(historyGroups([x, y], { timeZone: 'UTC', currentRevision: 5 })[0]!.rows.map((r) => r.isLatest)).toEqual([true, false])
    expect(historyGroups([x, y], { timeZone: 'UTC', currentRevision: 6 })[0]!.rows.map((r) => r.isLatest)).toEqual([false, false])
    expect(historyGroups([], {})).toEqual([])
  })
})

describe('Compare', () => {
  const old = version({ createdAt: '2026-12-02T08:00:00.000Z', revision: 2 })
  const newest = version({ createdAt: '2026-12-02T09:00:00.000Z', revision: 5 })

  test('a version against the current text', () => {
    expect(comparePairFor(old.id, [newest, old], 5)).toEqual({ from: old.id, to: 'current' })
    expect(comparePairFor(newest.id, [newest, old], 7)).toEqual({ from: newest.id, to: 'current' })
    expect(comparePairFor(newest.id, [newest, old], null)).toEqual({ from: newest.id, to: 'current' })
  })

  test('the newest version holding the current text: the version before it against it; alone, nothing', () => {
    expect(comparePairFor(newest.id, [newest, old], 5)).toEqual({ from: old.id, to: newest.id })
    expect(comparePairFor(newest.id, [newest], 5)).toBeNull()
    expect(comparePairFor('nope', [newest, old], 5)).toBeNull()
  })
})

describe('words', () => {
  test('kind badges and source badges (SPC-04 words for programs; import, restore, suggestions; anything else)', () => {
    for (const key of Object.values(KIND_KEYS)) expect(en(key)).not.toBe(key)
    const badges = versionSourceBadges(['agent', 'mcp', 'import', 'restore', 'suggestions', 'github'], en)
    expect(badges.map((b) => b.source)).toEqual(['agent', 'mcp', 'import', 'restore', 'suggestions', 'github'])
    for (const b of badges) expect(b.label).not.toMatch(/^specs\./)
    expect(badges[5]!.label).toBe(en('specs.versions.source.other'))
  })

  test('authors by name (a deleted account is Someone), initials, titles and the restore notice', () => {
    expect(authorNames({ authors: [{ id: ANA, name: 'Ana Lima' }, { id: BEN, name: null }] }, en)).toEqual(['Ana Lima', 'Someone'])
    expect(initialsOf('Ana Lima')).toBe('AL')
    expect(initialsOf('  ana  maria lima ')).toBe('AL')
    expect(initialsOf('Ömer')).toBe('ÖM')
    expect(initialsOf('')).toBe('?')
    expect(initialsOf('Mira Okonkwo 🔭')).toBe('MO')
    // two letters of which one is as wide as the circle broke into two lines
    expect(['张敏 Zhang Min', '王芳', 'Lin 林伟', '山田 太郎', '김 민준'].map(initialsOf)).toEqual(['张', '王', '林', '山', '김'])
    const at = (iso: string) => iso.slice(11, 16)
    expect(versionTitle({ name: 'Shared with the client', kind: 'named', createdAt: '2026-12-02T14:05:00.000Z' }, en, at)).toBe('Shared with the client')
    expect(versionTitle({ name: null, kind: 'auto', createdAt: '2026-12-02T14:05:00.000Z' }, en, at)).toBe('Automatic version, 14:05')
    expect(restoreNotice('Ana Lima', '2026-12-02T14:05:00.000Z', en, at)).toBe('Ana Lima restored the version of 14:05.')
    expect(restoreNotice(null, '2026-12-02T14:05:00.000Z', en, at)).toBe('Someone restored the version of 14:05.')
  })
})

test('Editors, Admins and Owners name; Admins and Owners restore, not on an approved document', () => {
  expect(historyRights(['spec.read'], false)).toEqual({ name: false, restore: false, restoreBlocked: null })
  expect(historyRights(['version.name'], false)).toEqual({ name: true, restore: false, restoreBlocked: null })
  expect(historyRights(['version.name', 'version.restore'], false)).toEqual({ name: true, restore: true, restoreBlocked: null })
  expect(historyRights(['version.name', 'version.restore'], true)).toEqual({ name: true, restore: true, restoreBlocked: 'locked' })
  expect(historyRights(['version.name'], true)).toEqual({ name: true, restore: false, restoreBlocked: null })
})

describe('a restore version names the version it came from', () => {
  const title = (v: { name: string | null; id: string }) => v.name ?? `version ${v.id.slice(-2)}`

  test('by its title when the list holds it, by its id alone when it is further back; no other kind has one', () => {
    const source = version({ kind: 'named', name: 'Shared with the client' })
    const before = version({ kind: 'auto', name: 'Before restore' })
    const restore = version({ kind: 'restore', restoredFromVersionId: source.id })
    expect(restoredFromOf(restore, [restore, before, source], title)).toEqual({ id: source.id, title: 'Shared with the client' })
    // the rows loaded so far end before the source: it is still opened by its id
    expect(restoredFromOf(restore, [restore, before], title)).toEqual({ id: source.id, title: null })
    // a restore from before the source was kept with it, and every other kind
    expect(restoredFromOf(version({ kind: 'restore', restoredFromVersionId: null }), [source], title)).toBeNull()
    expect(restoredFromOf(before, [restore, before, source], title)).toBeNull()
    expect(restoredFromOf(version({ kind: 'named', name: 'x', restoredFromVersionId: source.id }), [source], title)).toBeNull()
  })
})

test('BIG-2: the version that a page of the agent began with says who took it over; no other version does', () => {
  const taken = { revision: null, createdBy: ANA, createdByName: 'Ana Lima', sources: ['agent'] }
  expect(takenOverBy(version(taken), en)).toBe('Ana Lima')
  expect(en('specs.versions.takenOver', { name: 'Ana Lima' })).toBe('Written by the agent, taken over by Ana Lima')
  // whose account is gone
  expect(takenOverBy(version({ ...taken, createdByName: null }), en)).toBe('Someone')
  // a page that somebody typed, a change of the agent later, and a version that somebody named after such a change
  expect(takenOverBy(version({ ...taken, sources: [] }), en)).toBeNull()
  expect(takenOverBy(version({ ...taken, createdBy: null, createdByName: null }), en)).toBeNull()
  expect(takenOverBy(version({ ...taken, revision: 4, kind: 'named', name: 'Draft' }), en)).toBeNull()
})

test('BIG-3: pages that one press took over are named with each other, three at most, and the rest is counted', () => {
  const taken = { revision: null, createdBy: ANA, createdByName: 'Ana Lima', sources: ['agent'] }
  const words = (takenWith?: { others: number; names: string[] }, over = {}) => takenOverWords(version({ ...taken, ...(takenWith ? { takenWith } : {}), ...over }), en, 'en')
  expect(words()).toBe('Written by the agent, taken over by Ana Lima')
  expect(words({ others: 1, names: ['Pay an invoice'] })).toBe('Written by the agent, taken over by Ana Lima together with Pay an invoice')
  expect(words({ others: 3, names: ['Pay', 'Approve', 'Import'] })).toBe('Written by the agent, taken over by Ana Lima together with Pay, Approve, and Import')
  expect(words({ others: 4, names: ['Pay', 'Approve', 'Import'] })).toBe('Written by the agent, taken over by Ana Lima together with Pay, Approve, Import and 1 other page')
  expect(words({ others: 59, names: ['Pay', 'Approve', 'Import'] })).toBe('Written by the agent, taken over by Ana Lima together with Pay, Approve, Import and 56 other pages')
  expect(words({ others: 59, names: ['Pay'] }, { revision: 4 })).toBeNull()
})
