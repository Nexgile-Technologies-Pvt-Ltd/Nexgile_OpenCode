/**
 * SRC-19: files that are deleted because their original had to go. The rule of a source and the question before it is set,
 * who sees what of it, the day a copy goes, what a deletion for legal reasons says before it happens, and the list of
 * removed files with the places where their words still stand. In a browser: `apps/web/e2e/specs/specs-removed-files.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { KNOWLEDGE_REMOVAL_PLACE_KINDS, PlatformApiError, type KnowledgeRemoval, type KnowledgeRemovalPlace, type KnowledgeSource, type KnowledgeSourcePreview } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { CountedFiles } from '../CountedFiles'
import { FileSource } from '../FileSource'
import { KnowledgeSourceRow } from '../KnowledgeSourceRow'
import { LegalDeletionFacts } from '../LegalDeletionDialog'
import { canEraseKnowledge, deleteAfterChoices, erasable, placeKindKey, placesWords, removalProblem, removalReason } from '../removal-model'
import { RemovedFileRow, type PlacesState } from '../RemovedFiles'
import { SourceDeletion } from '../SourceDeletion'
import type { ConnectedSource } from '../sources-model'

const NOW = Date.parse('2026-12-23T14:00:00')
const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString()
const SCRIPT = '<script>alert(1)</script>'
const DAY = 24 * 60
const none = () => undefined
const ID = '00000000-0000-4000-8000-0000000000'

function source(overrides: Partial<KnowledgeSource> = {}): ConnectedSource {
  return {
    id: '00000000-0000-4000-8000-000000000d01',
    projectId: null,
    kind: 'sharepoint',
    name: 'Team site',
    state: 'active',
    fileCount: 1204,
    withdrawnCount: 0,
    lastFullRunAt: null,
    createdBy: null,
    connectionName: null,
    connectionAt: null,
    shared: false,
    sharedWith: null,
    deleteAfterDays: null,
    originals: 'copied',
    size: null,
    filterable: true,
    readers: null,
    createdAt: at(-9000),
    updatedAt: at(-50),
    ...overrides,
    sync: { everyMinutes: 60, nextAt: at(10), syncedAt: at(-50), waitUntil: null, failedRuns: 0, notCopied: 0, withdrawal: null, run: null },
  }
}

const rule = (overrides: Partial<KnowledgeSource>, props: { canDecide?: boolean; on?: boolean; asking?: number } = {}) => render(<SourceDeletion source={source(overrides)} locale="en-GB" canDecide on busy={false} onSet={none} {...props} />)

describe('the rule of a source', () => {
  test('says after how many days a copy goes, and stays among the choices when a script set another day', () => {
    expect(deleteAfterChoices(null)).toEqual([0, 7, 30, 60, 90])
    expect(deleteAfterChoices(30)).toEqual([0, 7, 30, 60, 90])
    expect(deleteAfterChoices(45)).toEqual([0, 7, 30, 45, 60, 90])
    const html = rule({ deleteAfterDays: 45 })
    for (const words of ['Keep the copies', 'Delete the copies with the next sync', 'Delete the copies after 7 days', 'Delete the copies after 45 days', 'Delete the copies after 90 days']) expect(html).toContain(words)
    expect(html).toMatch(/<option value="45" selected="">/)
    expect(rule({})).toMatch(/<option value="keep" selected="">/)
    expect(rule({ deleteAfterDays: 1 })).toContain('Delete the copies after 1 day<')
  })

  test('is asked about before it deletes anything, with the files that are gone already', () => {
    expect(rule({})).not.toContain('data-knowledge-deletion-ask')
    const quiet = textOf(rule({}, { asking: 0 }))
    expect(quiet).toContain("Delete the copy of a file with the next sync after it is gone at Team site? All its versions go, and the words quoted from it. This can't be undone.")
    expect(quiet).not.toContain('gone there already')
    expect(textOf(rule({ withdrawnCount: 1200 }, { asking: 0 }))).toContain('1,200 files are gone there already and are deleted right away.')
    expect(textOf(rule({ withdrawnCount: 1 }, { asking: 30 }))).toContain('1 file is gone there already. If that is longer ago, it is deleted right away.')
  })

  test('is a sentence for people who do not decide, and nothing when the copies stay', () => {
    const reads = rule({ deleteAfterDays: 30 }, { canDecide: false })
    expect(textOf(reads)).toContain('Files that are gone there are deleted here after 30 days.')
    expect(reads).not.toContain('<select')
    expect(rule({}, { canDecide: false })).toBe('')
  })

  test('can only be taken away while deleting is turned off', () => {
    expect(rule({}, { on: false })).toBe('')
    const html = rule({ deleteAfterDays: 30 }, { on: false })
    expect([...html.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1])).toEqual(['keep', '30'])
    expect(html).toContain('Deleting is turned off for now, so the copies stay.')
    expect(textOf(rule({ deleteAfterDays: 0 }, { on: false, canDecide: false }))).toBe('Files that are gone there are deleted here with the next sync. Deleting is turned off for now, so the copies stay.')
  })

  test('has a name that says which source it is about, and shows a name as text', () => {
    const html = rule({ name: SCRIPT, deleteAfterDays: 7 }, { asking: 0 })
    expect(html).not.toContain(SCRIPT)
    const label = html.match(/<label for="([^"]+)"/)![1]!
    expect(html).toContain(`<select id="${label}"`)
    expect(html).toContain('what happens here to files that are gone at')
  })
})

describe('the same rule elsewhere', () => {
  const row = (s: ConnectedSource, props: { canDecide?: boolean; canDelete?: boolean; confirming?: boolean } = {}) =>
    render(
      <KnowledgeSourceRow source={s} now={NOW} locale="en-GB" canManage canDecide canDelete canConnect={false} orgId={`${ID}01`} client={{ call: () => new Promise(() => undefined) } as never} busy={false} problem={null} confirming={false} notCopied={null} onSync={none} onEvery={none} onDeleteAfter={none} onAskWithdraw={none} onCancelWithdraw={none} onAnswer={none} onToggleNotCopied={none} onMoreNotCopied={none} onReadNotCopied={none} onRetry={none} onRemove={none} onChange={none} onReview={none} onReaders={none} {...props} />,
    )

  test('a source has the choice in its row, unless its connection is gone', () => {
    expect(row(source())).toContain('data-knowledge-deletion-rule')
    expect(row(source(), { canDecide: false })).not.toContain('data-knowledge-deletion')
    expect(row(source({ state: 'disconnected', deleteAfterDays: 30 }))).not.toContain('data-knowledge-deletion')
  })

  test('the question before many files are marked says when their copies go', () => {
    const asked = (deleteAfterDays: number | null) => {
      const s = source({ deleteAfterDays })
      s.sync.withdrawal = { files: 400, of: 1204, askedAt: at(-20) } as ConnectedSource['sync']['withdrawal']
      return textOf(row(s, { confirming: true }))
    }
    expect(asked(null)).toContain('The copies stay')
    expect(asked(null)).not.toContain('are deleted here')
    expect(asked(0)).toContain('Mark 400 files as no longer at the source? Files that are gone there are deleted here with the next sync.')
    expect(asked(30)).toContain('Files that are gone there are deleted here after 30 days.')
    expect(asked(30)).not.toContain('The copies stay')
  })

  test('a file that is gone at its source says on which day its copy goes', () => {
    const file = (deletesAt: string | null) =>
      textOf(render(<FileSource name="Plan.docx" source={{ id: '00000000-0000-4000-8000-000000000d01', kind: 'sharepoint', name: 'Team site', path: null, url: null, state: 'withdrawn', modifiedAt: null, seenAt: at(-60), disconnected: false, deletesAt } as unknown as Parameters<typeof FileSource>[0]['source']} canManage locale="en-GB" now={NOW} />))
    expect(file(at(3 * DAY))).toMatch(/This copy is deleted on 26 Dec.*, unless the original is back by then\./)
    expect(file(at(-1))).toContain('This copy is deleted soon.')
    expect(file(at(3 * DAY))).not.toContain('until someone deletes it')
    expect(file(null)).not.toContain('is deleted')
  })

  test('other filters say what happens to the files that they leave out', () => {
    const words = (deleteAfter: number | null) => textOf(render(<CountedFiles preview={preview({ gone: 3 })} locale="en-GB" deleteAfter={deleteAfter} />))
    expect(words(0)).toContain('3 files that were copied before are not among them. They are marked as no longer at the source. Files that are gone there are deleted here with the next sync.')
    expect(words(null)).toContain('the copies stay until someone deletes them')
  })
})

describe('deleting for legal reasons', () => {
  test("is for the organisation's Owners and Admins, and not for a note that was written in the editor", () => {
    expect((['owner', 'admin', 'editor', 'viewer'] as const).map((role) => canEraseKnowledge({ role }))).toEqual([true, true, false, false])
    expect(erasable({ documentId: null })).toBe(true)
    expect(erasable({ documentId: '00000000-0000-4000-8000-00000000d0c1' })).toBe(false)
  })

  test('says what goes, what stays and what is still to do before it happens', () => {
    const facts = (preview: Partial<Parameters<typeof LegalDeletionFacts>[0]['preview']>) => textOf(render(<LegalDeletionFacts locale="en-GB" preview={{ versions: 1, bytes: 2048, attached: 0, copies: 0, quotes: 0, hasOriginal: false, ...preview }} />))
    const small = facts({})
    expect(small).toContain('1 stored version, 2.0 KB')
    for (const words of ['attached to it', 'other cop', 'quote', 'at the source']) expect(small).not.toContain(words)
    expect(small).toContain('Backups have it for up to 35 more days.')
    const all = facts({ versions: 12, attached: 2, copies: 1, quotes: 1300, hasOriginal: true })
    for (const words of ['12 stored versions', '2 files that are attached to it', "1 other copy of the same original, also in places you can't open", '1,300 quotes of it', 'No sync and no script copies the original again. It stays at the source: delete it there too.']) expect(all).toContain(words)
  })

  test('a refusal is a sentence', () => {
    const refused = (status: number, code: string, details?: Record<string, unknown>) => removalProblem(new PlatformApiError({ status, code: code as never, message: 'x', ...(details ? { details } : {}) }))
    expect(refused(403, 'feature_disabled').key).toBe('specs.knowledge.removal.errors.off')
    expect(refused(404, 'not_found')).toEqual({ key: 'specs.knowledge.removal.errors.gone', gone: true })
    expect(refused(409, 'conflict', { reason: 'note_is_document' }).key).toBe('specs.knowledge.removal.errors.note')
    for (const key of ['off', 'gone', 'note']) expect(en(`specs.knowledge.removal.errors.${key}`)).toEndWith('.')
  })
})

function preview(overrides: Partial<KnowledgeSourcePreview> = {}): KnowledgeSourcePreview {
  return {
    countId: `${ID}04`,
    first: true,
    sourceId: `${ID}01`,
    projectId: `${ID}02`,
    connectionId: `${ID}03`,
    kind: 'confluence_cloud',
    name: 'Shop rules',
    choice: { space: { key: 'SHOP', name: 'Shop rules' }, page: null, label: null },
    filters: { types: null, maxBytes: null, changedSince: null, leaveOut: [] },
    state: 'counted',
    errorCode: null,
    found: 0,
    waitUntil: null,
    files: [],
    leftOut: [],
    sizeUnknown: 0,
    gone: 0,
    wouldHold: { files: 0, bytes: 0 },
    limits: { files: 50_000, bytes: 50 * 1024 ** 3, over: null },
    originals: 'copied',
    textOnly: false,
    expiresAt: new Date(NOW + 86_400_000).toISOString(),
    ...overrides,
  }
}

function removal(overrides: Partial<KnowledgeRemoval> = {}): KnowledgeRemoval {
  return {
    id: '00000000-0000-4000-8000-00000000a001',
    fileId: '00000000-0000-4000-8000-00000000f001',
    project: null,
    reason: 'source',
    source: { id: '00000000-0000-4000-8000-000000000d01', name: 'Team site' },
    sourceKind: 'sharepoint',
    withFileId: null,
    goneAt: at(-30 * DAY),
    afterDays: 30,
    askedBy: null,
    askedAt: at(-60),
    state: 'removed',
    removedAt: at(-59),
    versions: 3,
    bytes: 4096,
    quotesCleared: 0,
    placesState: 'known',
    placeCount: 0,
    ...overrides,
  }
}
const place = (overrides: Partial<KnowledgeRemovalPlace> = {}): KnowledgeRemovalPlace => ({ kind: 'document', objectId: '00000000-0000-4000-8000-00000000d0c1', title: 'Payment rules', url: '/o/acme/specs/PAY/documents/1', projectName: 'Payments', person: null, passages: 1, chars: 86, current: true, gone: false, ...overrides })
const item = (r: KnowledgeRemoval, places: PlacesState | null = null) => render(<RemovedFileRow removal={r} locale="en-GB" places={places} onToggle={none} onRead={none} />)

describe('the list of removed files', () => {
  test('says why, when, by whom and how much, and never a name of a file', () => {
    const gone = textOf(item(removal()))
    for (const words of ['Was gone at Team site', '3 versions, 4.0 KB', 'gone there since', 'No text here has 40 characters or more of it.']) expect(gone).toContain(words)
    const legal = textOf(item(removal({ reason: 'legal', askedBy: { id: '00000000-0000-4000-8000-00000000ab01', name: 'Adam Admin' } as KnowledgeRemoval['askedBy'], goneAt: null, afterDays: null, quotesCleared: 2, project: { id: '00000000-0000-4000-8000-00000000ab02', key: 'PAY', name: 'Payments' } as KnowledgeRemoval['project'] })))
    for (const words of ['Deleted for legal reasons', 'by Adam Admin', 'Payments', 'From Team site', '2 quotes of it were taken out']) expect(legal).toContain(words)
    expect(removalReason(removal({ withFileId: '00000000-0000-4000-8000-00000000f002' })).key).toBe('specs.knowledge.removal.report.attached')
    expect(removalReason(removal({ source: null })).key).toBe('specs.knowledge.removal.report.gone')
    expect(removalReason(removal({ reason: 'later-kind' as KnowledgeRemoval['reason'] })).key).toBe('specs.knowledge.removal.report.removed')
  })

  test('says what is known of the places, and offers them only when there are any', () => {
    expect(textOf(item(removal({ state: 'removing', placesState: 'waiting' })))).toMatch(/Being deleted.*is being looked up/)
    expect(textOf(item(removal({ placesState: 'unknown' })))).toContain('could not be looked up')
    expect(item(removal({ placesState: 'unknown' }))).not.toContain('data-removed-places-toggle')
    expect(textOf(item(removal({ placeCount: 1 })))).toContain('Its words still stand in 1 place.')
    const many = item(removal({ placesState: 'partly', placeCount: 1000 }))
    expect(textOf(many)).toContain('Its words still stand in more than 1,000 places. These are the first ones.')
    expect(many).toContain('aria-expanded="false"')
    expect(placesWords(removal({ placeCount: 4 }))).toEqual({ key: 'specs.knowledge.removal.report.places', count: 4 })
  })

  test('names each document that still has the words, with a link, and says what is gone since', () => {
    const html = item(removal({ placeCount: 4 }), {
      status: 'ready',
      places: [place(), place({ kind: 'chat', objectId: '00000000-0000-4000-8000-00000000c001', title: null, url: null, person: 'Mia Member', projectName: null }), place({ kind: 'spec', objectId: '00000000-0000-4000-8000-00000000c002', title: SCRIPT, passages: 3, chars: 1200, current: false }), place({ kind: 'comment', objectId: '00000000-0000-4000-8000-00000000c003', title: null, url: null, gone: true })],
    })
    expect(html).toContain('href="/o/acme/specs/PAY/documents/1"')
    expect(html).not.toContain(SCRIPT)
    const words = textOf(html)
    for (const part of ['Payment rules', 'Document · Payments · 86 characters of it', 'Conversation of Mia Member with the agent', '1,200 characters of it · 3 passages · only in an earlier version or its history', 'Comment', 'deleted since']) expect(words).toContain(part)
    expect(html).toContain('aria-expanded="true"')
  })

  test('while the places load, and when they do not', () => {
    expect(item(removal({ placeCount: 1 }), { status: 'loading' })).toContain('Loading where its words still stand')
    expect(textOf(item(removal({ placeCount: 1 }), { status: 'error', problem: { key: 'specs.errors.connection' } }))).toContain('Retry')
  })

  test('every kind of place has a word, and one that is not known here reads as another text', () => {
    for (const kind of KNOWLEDGE_REMOVAL_PLACE_KINDS) {
      expect(placeKindKey(kind)).not.toBe('specs.knowledge.removal.places.other')
      expect(en(placeKindKey(kind))).not.toBe(placeKindKey(kind))
    }
    expect(placeKindKey('later')).toBe('specs.knowledge.removal.places.other')
    expect(placeKindKey('constructor')).toBe('specs.knowledge.removal.places.other')
  })
})
