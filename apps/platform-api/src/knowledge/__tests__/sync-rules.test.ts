/** SRC-5: the sync's rules without a database: the schedule on a fake clock, Sync now, and cleaning what a source says. */
import { describe, expect, test } from 'bun:test'
import { knowledgeFolderNameProblem, knowledgeNameProblem, KnowledgeExternalId } from '@nexgile/platform-client/schemas/specs-knowledge'
import type { SourceItem } from '../connectors/connector.ts'
import { askAgainIn, cleanId, cleanItem, cleanName, cleanPage, cleanVersion, itemProblem, listedDigest, nextSyncAt, sourceItemOf } from '../sync-rules.ts'

const MINUTE = 60_000
const T0 = Date.UTC(2026, 11, 22, 10, 0, 0)
const MB = 1024 * 1024
const ids = Array.from({ length: 600 }, () => Bun.randomUUIDv7())

const item = (over: Partial<SourceItem> = {}): SourceItem => ({ externalId: 'a', name: 'a.md', folderPath: ['One'], url: 'https://docs.example.test/a', version: '1', modifiedAt: null, contentType: 'text/markdown', sizeBytes: 10, ...over })

describe('the schedule', () => {
  test('every source comes once in each interval, at a minute of its own that it keeps', () => {
    for (const every of [15, 60, 1440]) {
      for (const id of ids.slice(0, 20)) {
        const first = nextSyncAt(id, every, new Date(T0))
        expect(first.getTime()).toBeGreaterThan(T0)
        expect(first.getTime()).toBeLessThanOrEqual(T0 + every * MINUTE)
        // a run that starts late does not move the next one
        const second = nextSyncAt(id, every, new Date(first.getTime() + 7 * MINUTE))
        expect(second.getTime() - first.getTime()).toBe(every * MINUTE)
        expect(nextSyncAt(id, every, first).getTime()).toBe(second.getTime())
      }
    }
  })

  test('600 sources spread over the hour: none of its twelve parts has more than twice its share', () => {
    const parts = new Array<number>(12).fill(0)
    for (const id of ids) parts[Math.floor((nextSyncAt(id, 60, new Date(T0)).getTime() - T0 - 1) / (5 * MINUTE))]!++
    expect(Math.max(...parts)).toBeLessThan(100)
    expect(Math.min(...parts)).toBeGreaterThan(20)
  })

  test('an interval outside 15 minutes to 24 hours counts as the nearest one', () => {
    const id = ids[0]!
    expect(nextSyncAt(id, 1, new Date(T0))).toEqual(nextSyncAt(id, 15, new Date(T0)))
    expect(nextSyncAt(id, 9999, new Date(T0))).toEqual(nextSyncAt(id, 1440, new Date(T0)))
  })

  test('Sync now waits until 5 minutes have passed since the last time', () => {
    expect(askAgainIn(null, new Date(T0))).toBe(0)
    expect(askAgainIn(new Date(T0), new Date(T0))).toBe(300)
    expect(askAgainIn(new Date(T0), new Date(T0 + 299_001))).toBe(1)
    expect(askAgainIn(new Date(T0), new Date(T0 + 300_000))).toBe(0)
  })
})

describe('what a source says', () => {
  test('a name becomes one a file here may have, and keeps its extension', () => {
    const cases: Array<[string, string]> = [
      ['Rates 2026/27.xlsx', 'Rates 2026-27.xlsx'],
      ['a\\b.md', 'a-b.md'],
      ['  two\nlines\t.md ', 'two lines .md'],
      ['invoice_\u202Egnp.exe', 'invoice_gnp.exe'],
      ['..', '-'],
      ['   ', '-'],
      ['Müller 契約 🙂.docx', 'Müller 契約 🙂.docx'],
      ['half \uD83D.md', 'half \uFFFD.md'],
    ]
    for (const [given, wanted] of cases) expect(cleanName(given, 255)).toBe(wanted)
    const long = cleanName(`${'🙂'.repeat(200)}.docx`, 255)
    expect([long.length <= 255, long.endsWith('.docx'), long.isWellFormed()]).toEqual([true, true, true])
    for (const [given] of cases) expect(knowledgeNameProblem(cleanName(given, 255))).toBeNull()
    expect(knowledgeFolderNameProblem(cleanName(`${'x'.repeat(99)} yz`, 100))).toBeNull()
  })

  test('an id or a version the API would refuse is kept as its digest, and the connector still gets its own', () => {
    const long = 'x'.repeat(501)
    expect(cleanId('doc/1')).toBe('doc/1')
    expect(cleanId(long)).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(KnowledgeExternalId.safeParse(cleanId('tab\there')).success).toBe(true)
    expect(cleanVersion('"{7F3A},4"')).toBe('"{7F3A},4"')
    expect(cleanVersion('v'.repeat(201))).toMatch(/^sha256:/)
    expect([cleanVersion(''), cleanVersion(null), cleanVersion(undefined)]).toEqual([null, null, null])
    expect(sourceItemOf(cleanId(long), cleanItem(item({ externalId: long }))).externalId).toBe(long)
  })

  test('an address that is not https, holds a sign-in or is too long is dropped', () => {
    const url = (u: string | null) => cleanItem(item({ url: u })).url
    expect(url('https://docs.example.test/a?b=c')).toBe('https://docs.example.test/a?b=c')
    for (const bad of ['http://docs.example.test/a', 'javascript:alert(1)', 'https://user:pw@docs.example.test/', 'not an address', `https://docs.example.test/${'a'.repeat(2048)}`, null]) expect(url(bad)).toBeNull()
  })

  test('the digest follows name, folders, address, version and type, and is null without a version', () => {
    const base = listedDigest(cleanItem(item()))
    expect(base).toMatch(/^[0-9a-f]{64}$/)
    expect(listedDigest(cleanItem(item({ modifiedAt: new Date(T0), sizeBytes: 11 })))).toBe(base)
    for (const over of [{ name: 'b.md' }, { folderPath: ['Two'] }, { folderPath: [] }, { url: null }, { version: '2' }, { contentType: 'text/plain' }]) expect(listedDigest(cleanItem(item(over)))).not.toBe(base)
    expect(listedDigest(cleanItem(item({ version: null })))).toBeNull()
  })

  test('what cannot be copied is left out with its reason before a byte is read', () => {
    const problem = (over: Partial<SourceItem>) => itemProblem(cleanItem(item(over)), 50 * MB)
    expect(problem({})).toBeNull()
    expect(problem({ contentType: 'Text/Markdown; charset=utf-8' })).toBeNull()
    expect(problem({ contentType: 'video/mp4' })).toBe('unsupported_type')
    expect(problem({ sizeBytes: 0 })).toBe('empty_file')
    expect(problem({ sizeBytes: null })).toBeNull()
    expect([problem({ sizeBytes: 50 * MB }), problem({ sizeBytes: 50 * MB + 1 })]).toEqual([null, 'too_large'])
    // an image has a limit of its own, below a file's
    expect([problem({ contentType: 'image/png', sizeBytes: 1024 }), problem({ contentType: 'image/png', sizeBytes: 49 * MB })]).toEqual([null, 'too_large'])
  })

  test('a page names each original once: the last line about it counts', () => {
    const page = cleanPage([item({ externalId: 'a', version: '1' }), item({ externalId: 'b' }), item({ externalId: 'a', version: '2' }), { externalId: 'b', gone: true }], MB)
    expect(page.map((c) => [c.externalId, c.action, c.action === 'copy' ? c.item.version : null])).toEqual([
      ['a', 'copy', '2'],
      ['b', 'withdraw', null],
    ])
  })
})
