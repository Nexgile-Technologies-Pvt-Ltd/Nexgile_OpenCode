/**
 * SPC-06 step 5: the retention rules (`prunableVersions`, the reference the SQL of `pruneVersions` is checked against
 * in versions.integration.ts) over 10,000 generated versions, with the test clock 200 days on.
 */
import { describe, expect, test } from 'bun:test'
import { DEFAULT_VERSION_RETENTION, prunableVersions, type VersionFacts } from '../prune.ts'

const DAY = 86_400_000
const HOUR = 3_600_000
const NOW = new Date(Date.UTC(2026, 11, 2, 12, 0, 0))

/** A small deterministic generator (the same versions every run). */
function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

let n = 0
const id = () => `00000000-0000-7000-8000-${(n++).toString(16).padStart(12, '0')}`

/** `count` versions of `documents` documents over the last `days` days: mostly unnamed auto, some of every other kind. */
function generate(count: number, documents: number, days: number, seed: number): VersionFacts[] {
  const random = rng(seed)
  const out: VersionFacts[] = []
  const docs = Array.from({ length: documents }, () => id())
  for (let i = 0; i < count; i++) {
    const r = random()
    const kind = r < 0.8 ? 'auto' : r < 0.85 ? 'named' : r < 0.88 ? 'approval' : r < 0.91 ? 'import' : r < 0.94 ? 'export' : 'restore'
    out.push({
      id: id(),
      documentId: docs[Math.floor(random() * documents)]!,
      kind,
      named: kind === 'named' || (kind === 'auto' && random() < 0.05),
      createdAt: new Date(NOW.getTime() - Math.floor(random() * days * DAY)),
      restoredFromVersionId: null,
    })
  }
  // restore versions copy an older version of their document
  for (const v of out) {
    if (v.kind !== 'restore') continue
    const older = out.filter((o) => o.documentId === v.documentId && o.createdAt < v.createdAt)
    if (older.length > 0) v.restoredFromVersionId = older[Math.floor(random() * older.length)]!.id
  }
  return out
}

function groupBy<T, K>(list: readonly T[], key: (v: T) => K): Map<K, T[]> {
  const out = new Map<K, T[]>()
  for (const v of list) out.set(key(v), [...(out.get(key(v)) ?? []), v])
  return out
}
const utcDay = (d: Date) => Math.floor(d.getTime() / DAY)
const utcHour = (d: Date) => Math.floor(d.getTime() / HOUR)
const newest = (all: VersionFacts[]) => [...all].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1))[0]!

describe('prunableVersions over 10,000 versions, 200 days on', () => {
  const versions = generate(10_000, 20, 400, 7)
  const doomed = prunableVersions(versions, NOW)
  const kept = versions.filter((v) => !doomed.has(v.id))
  const byDoc = (list: VersionFacts[]) => groupBy(list, (v) => v.documentId)

  test('only unnamed automatic versions older than 30 days are deleted; the rest is kept', () => {
    expect(doomed.size).toBeGreaterThan(1000)
    for (const v of versions.filter((x) => doomed.has(x.id))) {
      expect(v.kind).toBe('auto')
      expect(v.named).toBe(false)
      expect(NOW.getTime() - v.createdAt.getTime()).toBeGreaterThan(30 * DAY)
    }
    for (const v of versions) {
      if (v.kind !== 'auto' || v.named) expect(doomed.has(v.id)).toBe(false)
      if (NOW.getTime() - v.createdAt.getTime() <= 30 * DAY) expect(doomed.has(v.id)).toBe(false)
    }
  })

  test('older than 90 days: exactly one unnamed automatic version per document and day (unless a restore copied another)', () => {
    const copied = new Set(versions.map((v) => v.restoredFromVersionId).filter(Boolean))
    for (const [, list] of byDoc(kept)) {
      const old = list.filter((v) => v.kind === 'auto' && !v.named && !copied.has(v.id) && NOW.getTime() - v.createdAt.getTime() > 90 * DAY)
      const perDay = groupBy(old, (v) => utcDay(v.createdAt))
      for (const [, day] of perDay) expect(day).toHaveLength(1)
    }
    // and every day that had one still has one: the last of the day
    for (const [, list] of byDoc(versions)) {
      const old = list.filter((v) => v.kind === 'auto' && !v.named && NOW.getTime() - v.createdAt.getTime() > 90 * DAY)
      for (const [, day] of groupBy(old, (v) => utcDay(v.createdAt))) expect(doomed.has(newest(day).id)).toBe(false)
    }
  })

  test('between 30 and 90 days: the last unnamed automatic version of each hour is kept, the others go', () => {
    for (const [, list] of byDoc(versions)) {
      const mid = list.filter((v) => v.kind === 'auto' && !v.named && NOW.getTime() - v.createdAt.getTime() > 30 * DAY && NOW.getTime() - v.createdAt.getTime() < 90 * DAY)
      for (const [, hour] of groupBy(mid, (v) => utcHour(v.createdAt))) {
        const last = newest(hour)
        expect(doomed.has(last.id)).toBe(false)
        for (const v of hour) if (v !== last && v.restoredFromVersionId === null && !versions.some((o) => o.restoredFromVersionId === v.id)) expect(doomed.has(v.id)).toBe(true)
      }
    }
  })

  test('a version a restore copied and the newest version of each document are never deleted', () => {
    for (const v of versions) if (v.restoredFromVersionId) expect(doomed.has(v.restoredFromVersionId)).toBe(false)
    for (const [, list] of byDoc(versions)) expect(doomed.has(newest(list).id)).toBe(false)
  })

  test('a second run on what is left deletes nothing (a run stopped halfway and run again ends the same)', () => {
    expect(prunableVersions(kept, NOW).size).toBe(0)
    // half of the doomed rows already gone: the rest is exactly what remains to delete
    const half = new Set([...doomed].slice(0, Math.floor(doomed.size / 2)))
    const again = prunableVersions(versions.filter((v) => !half.has(v.id)), NOW)
    expect([...again].sort()).toEqual([...doomed].filter((x) => !half.has(x)).sort())
  })
})

describe('the cap of versions per document', () => {
  test('past the cap the oldest prunable versions go first, whatever their age; named and newest stay', () => {
    const doc = id()
    const versions: VersionFacts[] = Array.from({ length: 30 }, (_, i) => ({
      id: id(),
      documentId: doc,
      kind: i % 10 === 0 ? 'named' : 'auto',
      named: i % 10 === 0,
      createdAt: new Date(NOW.getTime() - (30 - i) * HOUR),
      restoredFromVersionId: null,
    }))
    const doomed = prunableVersions(versions, NOW, { ...DEFAULT_VERSION_RETENTION, maxPerDocument: 20 })
    expect(doomed.size).toBe(10)
    const prunable = versions.filter((v) => !v.named)
    expect([...doomed]).toEqual(prunable.slice(0, 10).map((v) => v.id))
    expect(doomed.has(versions[29]!.id)).toBe(false)
  })

  test('the cap counts what the time rules leave: a document within the cap after them loses nothing more', () => {
    const doc = id()
    // 40 unnamed automatic versions in one hour, 60 days ago: the hour keeps one; 1 + 1 newer version is under a cap of 5
    const versions: VersionFacts[] = Array.from({ length: 40 }, (_, i) => ({ id: id(), documentId: doc, kind: 'auto', named: false, createdAt: new Date(NOW.getTime() - 60 * DAY + i * 1000), restoredFromVersionId: null }))
    versions.push({ id: id(), documentId: doc, kind: 'auto', named: false, createdAt: new Date(NOW.getTime() - HOUR), restoredFromVersionId: null })
    const doomed = prunableVersions(versions, NOW, { ...DEFAULT_VERSION_RETENTION, maxPerDocument: 5 })
    expect(doomed.size).toBe(39)
  })
})
