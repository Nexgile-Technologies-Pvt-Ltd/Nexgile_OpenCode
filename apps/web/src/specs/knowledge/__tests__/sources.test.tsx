/**
 * SRC-5 step 8: **Connected sources** on the Knowledge pages. What a source is doing in words, the progress, the time its
 * system asked us to wait until, why a sync failed, the question before many files are marked as gone, the originals that
 * were not copied, who gets which button, and the sentence of a failed call. The section in a browser (focus, polling,
 * keyboard, axe) is tested by `apps/web/e2e/specs/specs-knowledge-sources.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type KnowledgeNotCopied, type KnowledgeSource, type KnowledgeSyncRun } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { KnowledgeSourceRow, type KnowledgeSourceRowProps } from '../KnowledgeSourceRow'
import { canDecideKnowledge, connectedSources, connectionKey, copiedOf, didWords, everyChoices, everyWords, notCopiedKey, phaseOf, runErrorKey, sourceProblem, SYNC_EVERY_CHOICES, waitingUntil, whenWords, type ConnectedSource } from '../sources-model'

const NOW = Date.parse('2026-12-22T14:00:00')
const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString()
const SCRIPT = '<script>alert(1)</script>'
const NONE = { listed: 0, added: 0, changed: 0, updated: 0, unchanged: 0, withdrawn: 0, leftOut: 0, failed: 0 }

type Counts = NonNullable<KnowledgeSyncRun['counts']>

function run(overrides: Partial<Omit<KnowledgeSyncRun, 'counts'>> & { counts?: Partial<Counts> } = {}): KnowledgeSyncRun {
  return { id: '00000000-0000-4000-8000-000000000e01', kind: 'changes', state: 'done', startedAt: at(-60), finishedAt: at(-50), errorCode: null, bytes: 0, ...overrides, counts: { ...NONE, ...overrides.counts } }
}

function source(sync: Partial<ConnectedSource['sync']> = {}, overrides: Partial<KnowledgeSource> = {}): ConnectedSource {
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
    sync: { everyMinutes: 60, nextAt: at(10), syncedAt: at(-50), waitUntil: null, failedRuns: 0, notCopied: 0, withdrawal: null, run: run(), ...sync },
  }
}

function row(s: ConnectedSource, overrides: Partial<KnowledgeSourceRowProps> = {}): string {
  const none = () => undefined
  return render(
    <KnowledgeSourceRow
      source={s}
      now={NOW}
      locale="en-GB"
      canManage
      canDecide
      canConnect={false}
      orgId="00000000-0000-4000-8000-000000000a01"
      client={{ call: (async () => { throw new Error('not asked') }) as never }}
      busy={false}
      problem={null}
      confirming={false}
      notCopied={null}
      onSync={none}
      onEvery={none}
      onAskWithdraw={none}
      onCancelWithdraw={none}
      onAnswer={none}
      onToggleNotCopied={none}
      onMoreNotCopied={none}
      onReadNotCopied={none}
      onRetry={none}
      onRemove={none}
      onChange={none}
      onReview={none}
      onReaders={none}
      {...overrides}
    />,
  )
}

const open = (state: 'listing' | 'copying', counts: Partial<Counts>) => run({ state, finishedAt: null, counts })

describe('what a source is doing', () => {
  test('a place shows the sources a connection keeps, not those a script pushes to', () => {
    const pushed: KnowledgeSource = { ...source(), id: '00000000-0000-4000-8000-000000000d02', kind: 'api', sync: null }
    expect(connectedSources([pushed, source()]).map((s) => s.name)).toEqual(['Team site'])
    expect(connectedSources([pushed])).toEqual([])
  })

  test('the most pressing thing first: paused, the open run, the question, the last run', () => {
    const question = { id: '00000000-0000-4000-8000-000000000c01', files: 400, of: 1204, askedAt: at(-50) }
    expect(phaseOf(source({ run: null, syncedAt: null }), NOW)).toBe('first')
    expect(phaseOf(source({ run: open('listing', { listed: 3 }) }), NOW)).toBe('listing')
    expect(phaseOf(source({ run: open('copying', { listed: 3 }) }), NOW)).toBe('copying')
    expect(phaseOf(source({ run: open('copying', { listed: 3 }), waitUntil: at(5) }), NOW)).toBe('waiting')
    expect(phaseOf(source({ run: open('copying', { listed: 3 }), waitUntil: at(-5) }), NOW)).toBe('copying')
    expect(phaseOf(source({ run: open('copying', { listed: 3 }), withdrawal: question }), NOW)).toBe('copying')
    expect(phaseOf(source({ run: run({ state: 'stopped', errorCode: 'mass_withdrawal' }), withdrawal: question }), NOW)).toBe('question')
    expect(phaseOf(source({ run: run({ state: 'stopped', errorCode: 'mass_withdrawal' }) }), NOW)).toBe('synced')
    expect(phaseOf(source({ run: run({ state: 'failed', errorCode: 'unauthorized' }) }), NOW)).toBe('failed')
    expect(phaseOf(source({ run: open('copying', { listed: 3 }) }, { state: 'paused' }), NOW)).toBe('paused')
  })

  test('SRC-2: a source whose connection is paused or removed says so', () => {
    const states = ['connection_paused', 'disconnected', 'removing'] as const
    expect(states.map((state) => phaseOf(source({ run: run({ state: 'stopped', errorCode: 'source_paused' }) }, { state }), NOW))).toEqual(['paused', 'disconnected', 'removing'])
    for (const state of states) expect(en(connectionKey({ state })!)).toContain('connect')
    expect(['active', 'paused', 'new_state'].map((state) => connectionKey({ state }))).toEqual([null, null, null])
  })

  test('the time a source asked us to wait until counts only while it is ahead', () => {
    expect(waitingUntil(source({ waitUntil: at(32) }), NOW)).toBe(at(32))
    expect(waitingUntil(source({ waitUntil: at(0) }), NOW)).toBeNull()
    expect(waitingUntil(source(), NOW)).toBeNull()
  })

  test('progress never says more than was listed', () => {
    expect(copiedOf(run({ counts: { listed: 100, added: 10, changed: 5, updated: 1, unchanged: 20, withdrawn: 2, leftOut: 3, failed: 1 } }).counts!)).toBe(42)
    expect(copiedOf(run({ counts: { listed: 10, unchanged: 12 } }).counts!)).toBe(10)
  })

  test('a time of today is a clock time, another day has its date', () => {
    expect(whenWords(new Date('2026-12-22T14:32:00').toISOString(), NOW, 'en-GB')).toBe('14:32')
    expect(whenWords(new Date('2026-12-23T00:05:00').toISOString(), NOW, 'en-GB')).toContain('23 Dec 2026')
  })

  test('how often: whole hours are hours, and a time a script set is among the choices', () => {
    expect(SYNC_EVERY_CHOICES[0]).toBe(15)
    expect(SYNC_EVERY_CHOICES.at(-1)).toBe(1440)
    expect(SYNC_EVERY_CHOICES.map((m) => en(everyWords(m).key, { count: everyWords(m).count }))).toEqual(['Every 15 minutes', 'Every 30 minutes', 'Every hour', 'Every 2 hours', 'Every 4 hours', 'Every 8 hours', 'Every 12 hours', 'Every 24 hours'])
    expect(everyChoices(60)).toEqual([...SYNC_EVERY_CHOICES])
    expect(everyChoices(95)).toEqual([15, 30, 60, 95, 120, 240, 480, 720, 1440])
  })

  test('every code of the server has words of its own; one this page does not know reads as a general sentence', () => {
    for (const code of ['unauthorized', 'unavailable', 'throttled', 'storage_full', 'lost', 'connector_missing', 'place_gone']) expect(runErrorKey(code)).not.toBe(runErrorKey('new_code'))
    for (const code of ['internal', 'listing_stuck', 'marker_expired', 'constructor', null]) expect(runErrorKey(code)).toBe('specs.knowledge.sources.failed.other')
    const reasons = ['not_found', 'too_large', 'unsupported_type', 'empty_file', 'not_published', 'being_edited', 'too_many_rows', 'blocked', 'export_too_large', 'filter_type', 'filter_size', 'filter_date', 'filter_folder', 'source_max_files', 'source_max_bytes', 'storage_full']
    expect(new Set([...reasons, 'new_reason'].map((reason) => en(notCopiedKey(reason)))).size).toBe(reasons.length + 1)
    expect(notCopiedKey('__proto__')).toBe('specs.knowledge.sources.reasons.other')
  })

  test('what the last sync did names only what happened', () => {
    expect(didWords(run({ counts: { listed: 9, unchanged: 9 } }))).toBeNull()
    expect(didWords(run({ counts: { listed: 9, added: 3, withdrawn: 1, unchanged: 5 } }))!.map((d) => d.count)).toEqual([3, 1])
  })

  test('Owners and Admins decide about files that are gone, Editors do not', () => {
    expect((['owner', 'admin', 'editor', 'commenter', 'viewer', null] as const).map((projectRole) => canDecideKnowledge({ projectRole }))).toEqual([true, true, false, false, false, false])
    expect((['owner', 'admin', 'editor', 'viewer'] as const).map((role) => canDecideKnowledge({ org: { role } }))).toEqual([true, true, false, false])
  })
})

describe("a source's row", () => {
  test('SRC-2: without its connection a source has nothing to start or set, and with a paused one nothing starts', () => {
    const gone = row(source({ notCopied: 3, nextAt: null }, { state: 'disconnected' }))
    expect(textOf(gone)).toContain('Team site No longer connected')
    expect(textOf(gone)).toContain('The copies stay here')
    // SRC-4.2: the people who decide about a source may take it out of the list, and that is all
    expect(gone.match(/<button[^>]*>/g)).toEqual([expect.stringContaining('data-knowledge-remove-source=""')])
    expect(row(source({ nextAt: null }, { state: 'disconnected' }), { canDecide: false })).not.toContain('<button')
    expect(row(source({ nextAt: null }, { state: 'removing' }))).not.toContain('<button')
    expect(row(source(), { canDecide: false })).not.toContain('data-knowledge-remove-source')
    expect(row(source())).toContain('data-knowledge-remove-source=""')
    expect(gone).not.toContain('<select')
    const paused = row(source({}, { state: 'connection_paused' }))
    expect(textOf(paused)).toContain('Team site Paused')
    expect(textOf(paused)).toContain('until an Owner or Admin resumes it')
    expect(paused).toMatch(/<button[^>]*aria-disabled="true"[^>]*data-knowledge-sync-now/)
  })

  test('a synced source: its files, the last and next sync, and what the last one did', () => {
    const text = textOf(row(source({ run: run({ counts: { listed: 20, added: 3, changed: 1, unchanged: 16 } }) }, { withdrawnCount: 12 })))
    expect(text).toContain('Team site Synced')
    expect(text).toContain('1,204 files · 12 no longer at the source · Last synced 13:10 · Next sync 14:10')
    expect(text).toContain('The last sync: 3 files added and 1 changed.')
    expect(textOf(row(source({ nextAt: at(-1) })))).toContain('Next sync soon')
    expect(textOf(row(source()))).toContain('The last sync found nothing new.')
    expect(textOf(row(source({ run: run({ counts: { listed: 2, updated: 2 } }) })))).toContain('The last sync: 2 renamed, moved, back or copied again.')
    // a run that stopped to ask, once the question is answered: it had found files gone
    const answered = textOf(row(source({ run: run({ state: 'stopped', errorCode: 'mass_withdrawal' }) })))
    expect(answered).toContain('Synced')
    expect(answered).not.toContain('The last sync')
  })

  test('RPL-9: in a project that can only be read it rests, whatever was last; who reads the copies can be changed, and nothing else', () => {
    const readers = { rule: 'source', you: 'yes', people: null, all: { files: 3, closed: 0, unread: 0 }, notCheckedSince: null } as unknown as ConnectedSource['readers']
    const as = { isOnlyRead: true, canManage: false, canDecide: false, canConnect: true, canKeepText: true, onOriginals: () => undefined } as const
    for (const s of [source({}, { readers }), source({ run: run({ state: 'failed', errorCode: 'credential_refused' }), failedRuns: 3 }, { readers }), source({ run: run({ state: 'listing', finishedAt: null }) }, { readers }), source({}, { readers, state: 'paused' })]) {
      const html = row(s, as)
      expect(/data-knowledge-connected-status="">([^<]*)</.exec(html)![1]).toBe('Rests: read only')
      expect(html).toContain('data-knowledge-readers-change')
      for (const gone of ['data-knowledge-change', 'data-knowledge-connected-failed', 'data-knowledge-connected-progress', 'data-knowledge-connected-wait', 'data-knowledge-originals-change']) expect([gone, html.includes(gone)]).toEqual([gone, false])
      for (const words of ['Next sync', 'every hour', 'Every hour']) expect(html).not.toContain(words)
    }
    // one that is cut off from its system still says that
    expect(row(source({}, { readers, state: 'disconnected' }), as)).not.toContain('Rests: read only')
    expect(row(source({}, { readers }), { ...as, isOnlyRead: false })).toContain('data-knowledge-change')
  })

  test('while it lists it says how many it found; while it copies it shows how far it is', () => {
    const listing = row(source({ run: open('listing', { listed: 12_400 }), syncedAt: null }))
    expect(textOf(listing)).toContain('Reading the list of files: 12,400 so far')
    expect(textOf(listing)).toContain('Never synced completely')
    expect(listing).not.toContain('<progress')
    const copying = row(source({ run: open('copying', { listed: 200_000, added: 1_500 }) }))
    expect(textOf(copying)).toContain('Copying: 1,500 of 200,000 files')
    expect(copying).toContain('max="200000" value="1500" aria-label="Progress of Team site"')
    expect(copying).not.toContain('Next sync')
    // Sync now stays focusable, and says that it does nothing now
    expect(copying).toMatch(/<button[^>]*aria-disabled="true"[^>]*data-knowledge-sync-now=""/)
    expect(copying).not.toMatch(/<button[^>]* disabled=""[^>]*data-knowledge-sync-now=""/)
  })

  test('a source that asked for time: until when, in words, and no progress meanwhile', () => {
    const html = row(source({ run: open('copying', { listed: 9, added: 2 }), waitUntil: at(32) }))
    expect(textOf(html)).toContain('Team site asked us to wait until 14:32. The sync goes on by itself after that.')
    // nobody there asked for anything when the relay in between is away
    const away = textOf(row(source({ waitUntil: at(1), relayAwaySince: at(-20) })))
    expect(away).toContain('The relay that reads Team site has not been in contact since 13:40. The files that were copied stay, and the sync goes on by itself when it is back.')
    expect(away).not.toContain('asked us to wait')
    expect(textOf(html)).toContain('Waiting')
    expect(html).not.toContain('<progress')
  })

  test('a failed sync says why, how many in a row, and that the copies stay', () => {
    const text = textOf(row(source({ run: run({ state: 'failed', errorCode: 'unauthorized' }), failedRuns: 3 })))
    expect(text).toContain("Last sync failed")
    expect(text).toContain("We can't read this source any more.")
    expect(text).toContain('The last 3 syncs failed. Files that were copied before stay')
    expect(textOf(row(source({ run: run({ state: 'failed', errorCode: 'unavailable' }), failedRuns: 1 })))).not.toContain('syncs failed')
  })

  test('many files gone: an Admin answers, an Editor reads who does; marking them is asked once more', () => {
    const asked = source({ run: run({ state: 'stopped', errorCode: 'mass_withdrawal' }), withdrawal: { id: '00000000-0000-4000-8000-000000000c01', files: 412, of: 1204, askedAt: at(-50) } })
    const admin = row(asked)
    expect(textOf(admin)).toContain('412 of 1,204 files are gone at Team site. Is that right?')
    expect(admin).toContain('data-knowledge-withdrawal-keep=""')
    expect(admin).toContain('data-knowledge-withdrawal-ask=""')
    expect(admin).not.toContain('data-knowledge-withdrawal-confirm=""')
    const confirming = row(asked, { confirming: true })
    expect(textOf(confirming)).toContain('Mark 412 files as no longer at the source?')
    expect(confirming).toContain('data-knowledge-withdrawal-confirm=""')
    expect(confirming).not.toContain('data-knowledge-withdrawal-keep=""')
    const editor = row(asked, { canDecide: false, confirming: true })
    expect(textOf(editor)).toContain('An Owner or Admin decides this.')
    expect(editor).not.toMatch(/data-knowledge-withdrawal-(keep|ask|confirm)/)
  })

  test('originals that were not copied: how many for everyone, which and why for people who may change files', () => {
    const items: KnowledgeNotCopied[] = [
      { externalId: 'a', name: 'film.mp4', folderPath: ['Team', 'Videos'], url: 'https://example.test/film', state: 'left_out', reason: 'unsupported_type' },
      { externalId: 'b', name: SCRIPT, folderPath: [], url: 'javascript:alert(1)', state: 'failed', reason: 'internal' },
    ]
    const s = source({ notCopied: 2 })
    const html = row(s, { notCopied: { status: 'ready', items, nextCursor: 'more', loadingMore: false } })
    const text = textOf(html)
    expect(text).toContain('2 files were not copied')
    expect(text).toContain("film.mp4 Open the original In Team / Videos Files of this type can't be read as knowledge.")
    expect(text).toContain('Copying it failed several times.')
    expect(html).not.toContain(SCRIPT)
    expect(html).not.toContain('javascript:')
    expect(html).toContain('data-knowledge-retry-failed=""')
    expect(html).toContain('data-knowledge-not-copied-more=""')
    const viewer = row(s, { canManage: false, canDecide: false })
    expect(textOf(viewer)).toContain('2 files were not copied')
    expect(viewer).not.toContain('<button')
    expect(viewer).not.toContain('<select')
    expect(textOf(viewer)).toContain('Every hour')
    expect(row(source())).not.toContain('data-knowledge-retry-failed')
  })

  test("a source's name is text, never HTML, also in the labels", () => {
    expect(row(source({ waitUntil: at(5), run: open('copying', { listed: 2 }) }, { name: SCRIPT }))).not.toContain(SCRIPT)
  })
})

describe('the sentence of a failed call', () => {
  const failed = (code: string, status: number, details?: unknown, retryAfterSeconds?: number) => new PlatformApiError({ code, status, message: 'English', ...(details !== undefined ? { details } : {}), ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}) } as ConstructorParameters<typeof PlatformApiError>[0])
  test('asked twice within 5 minutes: when it works again, in minutes', () => {
    const problem = sourceProblem(failed('rate_limited', 429, { limit: 'knowledge_sync_ask', retryAfterSeconds: 241 }, 241))
    expect(en(problem.key, problem.values)).toBe('Someone asked for a sync of this source a moment ago. Try again in 5 minutes.')
    // Too many requests of any kind is another sentence
    expect(sourceProblem(failed('rate_limited', 429, {}, 20)).key).toBe('specs.project.errors.rateLimited')
  })

  test('turned off, paused, answered by someone else, changed meanwhile, deleted', () => {
    expect(sourceProblem(failed('feature_disabled', 403, { flag: 'specs.knowledge_sync' })).key).toBe('specs.knowledge.sources.errors.disabled')
    expect(sourceProblem(failed('conflict', 409, { reason: 'source_paused' })).key).toBe('specs.knowledge.sources.errors.paused')
    expect(sourceProblem(failed('conflict', 409, { reason: 'withdrawal_answered' })).key).toBe('specs.knowledge.sources.errors.answered')
    expect(sourceProblem(failed('conflict', 409, { reason: 'withdrawal_changed' })).key).toBe('specs.knowledge.sources.errors.questionChanged')
    expect(sourceProblem(failed('not_found', 404))).toMatchObject({ key: 'specs.knowledge.sources.errors.gone', gone: true })
    expect(sourceProblem(failed('unavailable', 503)).key).toBe('specs.project.errors.unavailable')
  })
})
