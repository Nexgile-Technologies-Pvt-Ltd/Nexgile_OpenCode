/** SRC-5: the sync's rules without a database: the schedule on a fake clock, Sync now, and cleaning what a source says. */
import { describe, expect, test } from 'bun:test'
import { knowledgeFolderNameProblem, knowledgeNameProblem, KnowledgeExternalId } from '@nexgile/platform-client/schemas/specs-knowledge'
import type { SourceItem } from '../connectors/connector.ts'
import { askAgainIn, asksBeforeWithdrawal, cleanId, cleanItem, cleanName, cleanOwner, cleanPage, cleanPerson, cleanVersion, growingWaitMs, itemProblem, listedDigest, nextSyncAt, retryAfterAt, sourceItemOf, SYNC_WAIT_ASKED_MAX_MS, type SourceFilters } from '../sync-rules.ts'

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
      // a name from a Mac, whose letters are written apart
      ['U\u0308bersicht.pdf', '\u00DCbersicht.pdf'],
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

  test('what an original is attached to is kept by the same id as that original; nothing said is not the same as nothing', () => {
    const long = 'x'.repeat(5000)
    expect(cleanItem(item({ attachedTo: 'page-1' })).attachedTo).toBe('page-1')
    expect(cleanItem(item({ attachedTo: long })).attachedTo).toBe(cleanId(long))
    expect(cleanItem(item({ attachedTo: null })).attachedTo).toBeNull()
    expect('attachedTo' in cleanItem(item())).toBe(false)
    // a file that is moved to another page is not read again for it
    expect(listedDigest(cleanItem(item({ attachedTo: 'page-1' })))).toBe(listedDigest(cleanItem(item())))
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

  test('a confidentiality label that counts is in the digest, and none is as before (SRC-15)', () => {
    const base = cleanItem(item())
    const labelled = (...names: string[]) => listedDigest({ ...base, labels: names.map((name) => ({ origin: 'microsoft' as const, name })) })
    expect(labelled()).toBe(listedDigest(base))
    expect(new Set([listedDigest(base), labelled('Secret'), labelled('Internal'), labelled('Secret', 'Internal')]).size).toBe(4)
  })

  test('a page keeps the labels that count, and says nothing of them where the source does not (SRC-15)', () => {
    const said = [{ origin: 'confluence' as const, name: 'secret' }, { origin: 'confluence' as const, name: 'release-notes' }]
    const lines = [item({ externalId: '1', labels: said }), item({ externalId: '2', labels: [] }), item({ externalId: '3' })]
    const { changes } = cleanPage(lines, { limitOf: () => 50 * MB, labelsOf: (labels) => labels?.filter((l) => l.name === 'secret') })
    expect(changes.map((c) => (c.action === 'copy' ? c.item.labels : null))).toEqual([[said[0]!], [], undefined])
    expect(sourceItemOf('1', { ...cleanItem(lines[0]!), labels: [said[0]!] })).toMatchObject({ labels: [said[0]!] })
    expect(sourceItemOf('3', cleanItem(lines[2]!))).not.toHaveProperty('labels')
  })

  test('what cannot be copied is left out with its reason before a byte is read', () => {
    const problem = (over: Partial<SourceItem>) => itemProblem(cleanItem(item(over)), () => 50 * MB)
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
    const page = cleanPage([item({ externalId: 'a', version: '1' }), item({ externalId: 'b' }), item({ externalId: 'a', version: '2' }), { externalId: 'b', gone: true }], { limitOf: () => MB })
    expect(page.folders).toEqual([])
    expect(page.changes.map((c) => [c.externalId, c.action, c.action === 'copy' ? c.item.version : null])).toEqual([
      ['a', 'copy', '2'],
      ['b', 'withdraw', null],
    ])
  })

  test('a folder is kept apart from the originals, with a name that a folder here may have', () => {
    const { changes, folders } = cleanPage(
      [
        { externalId: 'f1', folder: true, name: 'Q3/Q4 plans', parentId: null },
        item({ externalId: 'a', parentId: 'f1', folderPath: undefined }),
        { externalId: 'f2', folder: true, name: 'x'.repeat(300), parentId: 'f1' },
        { externalId: 'f2', gone: true },
        { externalId: 'f1', folder: true, name: 'Plans', parentId: 'y'.repeat(501) },
      ],
      { limitOf: () => MB },
    )
    expect(folders).toEqual([{ externalId: 'f1', name: 'Plans', parent: cleanId('y'.repeat(501)) }])
    // what a page says is gone may be a folder's id: the line stays with the originals, too
    expect(changes.map((c) => [c.externalId, c.action])).toEqual([['a', 'copy'], ['f2', 'withdraw']])
    // its digest has its folders in it, so there is none before they are known
    expect(changes[0]).toMatchObject({ listed: null, item: { parent: 'f1', folders: [] } })
    expect(knowledgeFolderNameProblem(cleanPage([{ externalId: 'f', folder: true, name: `${'x'.repeat(300)}`, parentId: null }], { limitOf: () => MB }).folders[0]!.name)).toBeNull()
  })

  test('the filters a person chose leave out by type, size and date, after what cannot be copied at all', () => {
    const problem = (over: Partial<SourceItem>, filters: SourceFilters) => {
      const [change] = cleanPage([item(over)], { limitOf: () => 50 * MB, filters }).changes
      return change?.action === 'copy' ? change.problem : change
    }
    expect(problem({}, {})).toBeNull()
    expect([problem({}, { types: ['text/markdown'] }), problem({}, { types: ['application/pdf'] }), problem({}, { types: [] })]).toEqual([null, 'filter_type', 'filter_type'])
    expect([problem({ sizeBytes: MB }, { maxBytes: MB }), problem({ sizeBytes: MB + 1 }, { maxBytes: MB }), problem({ sizeBytes: null }, { maxBytes: MB })]).toEqual([null, 'filter_size', null])
    const since = { changedSince: '2026-06-01T00:00:00.000Z' }
    expect([
      problem({ modifiedAt: new Date('2026-06-01T00:00:00Z') }, since),
      problem({ modifiedAt: new Date('2026-05-31T23:59:59Z') }, since),
      problem({ modifiedAt: null }, since),
    ]).toEqual([null, 'filter_date', null])
    expect(problem({ contentType: 'video/mp4' }, { types: ['application/pdf'] })).toBe('unsupported_type')
    expect(problem({ sizeBytes: 60 * MB }, { maxBytes: MB })).toBe('too_large')
    // the connector knows best
    expect(problem({ contentType: 'video/mp4', leftOut: 'not_published' }, {})).toBe('not_published')
  })

  test('the name of who changed it is one line of words, or null', () => {
    expect(cleanPerson(' Ada\nLovelace\u202E ')).toBe('Ada Lovelace')
    expect([cleanPerson(''), cleanPerson(' \u0007 '), cleanPerson(null), cleanPerson(undefined)]).toEqual([null, null, null, null])
    expect(cleanPerson('é'.repeat(300))).toHaveLength(200)
    expect(cleanItem(item({ modifiedBy: 'Ada' })).by).toBe('Ada')
    expect('by' in cleanItem(item())).toBe(false)
    expect(sourceItemOf('x', cleanItem(item({ modifiedBy: 'Ada' }))).modifiedBy).toBe('Ada')
  })
})

describe('waiting', () => {
  const now = new Date(T0)
  const at = (header: string | null) => {
    const time = retryAfterAt(header, now)
    return time ? time.getTime() - T0 : null
  }

  test('TRC-5: an owner is an account there, a name, or both; an address is never one, and nothing is nobody', () => {
    expect(cleanOwner({ ref: '712020:ab-c', name: ' Ada\nLovelace ' })).toEqual({ ref: '712020:ab-c', name: 'Ada Lovelace' })
    expect(cleanOwner({ ref: null, name: 'Head of Billing' })).toEqual({ ref: null, name: 'Head of Billing' })
    expect(cleanOwner({ ref: '17', name: 'ada@fabrikam.test' })).toEqual({ ref: '17', name: null })
    for (const nobody of [null, { ref: null, name: null }, { ref: null, name: ' \u0007 ' }, { ref: null, name: 'Ada <ada@fabrikam.test>' }, { ref: 'a\nb', name: null }, { ref: 'x'.repeat(251), name: null }]) expect(cleanOwner(nobody)).toBeNull()
  })

  test('Retry-After is whole seconds or a date', () => {
    expect(at('120')).toBe(120_000)
    expect(at(' 1 ')).toBe(1_000)
    expect(at('Tue, 22 Dec 2026 10:02:00 GMT')).toBe(120_000)
    expect(at('Tuesday, 22-Dec-26 10:00:30 GMT')).toBe(30_000)
  })

  test('nothing, nonsense, zero and a time in the past name no time', () => {
    for (const header of [null, '', 'soon', '-5', '1.5', '1e3', '0', '0x10', 'Tue, 22 Dec 2026 09:59:59 GMT', 'Tue, 99 Foo 2026 10:00:00 GMT', '2026-12-22', '\n']) expect([header, at(header)]).toEqual([header, null])
  })

  test('a time past a week counts as a week', () => {
    for (const header of ['604801', '99999999999999999999999', 'Fri, 31 Dec 9999 23:59:59 GMT']) expect(at(header)).toBe(SYNC_WAIT_ASKED_MAX_MS)
    expect(at('604800')).toBe(604_800_000)
  })

  test('without a time each wait in a row is twice the one before, from 30 seconds to 1 hour', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 500].map((count) => growingWaitMs(count) / 1000)).toEqual([30, 60, 120, 240, 480, 960, 1920, 3600, 3600, 3600])
    expect(growingWaitMs(0)).toBe(30_000)
  })
})

test('a mass withdrawal: more than 20 % of the files, and at least 50', () => {
  for (const [gone, files, asks] of [
    [49, 49, false],
    [50, 50, true],
    [50, 249, true],
    [50, 250, false],
    [51, 250, true],
    [400, 1200, true],
    [200, 1000, false],
    [201, 1000, true],
    [0, 0, false],
  ] as const) {
    expect([gone, files, asksBeforeWithdrawal(gone, files)]).toEqual([gone, files, asks])
  }
})
