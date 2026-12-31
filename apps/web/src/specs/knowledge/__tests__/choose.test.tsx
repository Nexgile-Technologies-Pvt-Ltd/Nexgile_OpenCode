/**
 * SRC-4.2 (#902): **Connect a place** without a browser. Finding one of 5,000 spaces, an empty space, a space that is gone or
 * that nobody may choose, the words above the lists, what a count says, who gets the buttons, and the sentence of each
 * refusal. The dialog itself (steps, focus, keyboard, 320 px, axe) is tested on the running stack by
 * `apps/web/e2e/specs/specs-knowledge-connections.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { KNOWLEDGE_PLACE_REASONS, PlatformApiError, type KnowledgeConnection, type KnowledgePlace, type KnowledgeSource, type KnowledgeSourcePreview, type KnowledgeSyncRun } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { byName, canConnectPlaces, choiceAgain, choiceOf, choosable, chooseProblem, countedOf, countErrorKey, labelFault, matching, pageStatus, reasonKey, SHOWN_PLACES, spaceStatus, typeWord, type Words } from '../choose-model'
import { CountedFiles } from '../CountedFiles'
import { KnowledgePreviewRow } from '../KnowledgePreviewRow'
import { PlacePicker, type PlacePickerProps } from '../PlacePicker'
import { openRun, phaseOf, type ConnectedSource } from '../sources-model'

const SCRIPT = '<script>alert(1)</script>'
const ID = '00000000-0000-4000-8000-0000000000'
const NOW = Date.parse('2026-12-23T14:00:00')
const number = (n: number) => n.toLocaleString('en-GB')
const say = (words: Words | null) => (words ? en(words.key, words.values) : null)

const place = (id: string, name = id, overrides: Partial<KnowledgePlace> = {}): KnowledgePlace => ({ kind: 'space', id, name, url: `https://wiki.example.test/spaces/${id}`, reason: null, ...overrides })
const many = Array.from({ length: 5000 }, (_, i) => place(`K${i}`, `Team ${i}`))

function picker(places: readonly KnowledgePlace[], overrides: Partial<PlacePickerProps> = {}): string {
  const none = () => undefined
  return render(<PlacePicker id="p" name="space" legend="Space" label="Find a space" hint="By its name" typed="" places={places} chosen={null} status="" error={null} busy={false} onType={none} onChoose={none} {...overrides} />)
}
const radios = (html: string) => html.match(/<input type="radio"[^>]*>/g) ?? []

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

const refused = (status: number, code: string, details?: unknown, retryAfter?: number) => new PlatformApiError({ status, code: code as never, message: 'said by the server', requestId: 'r', ...(details === undefined ? {} : { details }), ...(retryAfter === undefined ? {} : { retryAfterSeconds: retryAfter }) } as never)

describe('finding a space', () => {
  test('one of 5,000 by a part of its name or its key, in any case; the exact one first', () => {
    expect(matching(many, 'team 4999').map((p) => p.id)).toEqual(['K4999'])
    expect(matching(many, ' TEAM 12 ').slice(0, 2).map((p) => p.id)).toEqual(['K12', 'K120'])
    expect(matching(many, 'k77')[0]!.id).toBe('K77')
    // "Team 77…" and "K77…" begin or hold it, and no other
    expect(matching(many, '777').every((p) => p.name.includes('777'))).toBe(true)
    expect(matching(many, '')).toHaveLength(5000)
    expect(matching(many, 'no team is called so')).toEqual([])
  })

  test('other scripts, emoji and a letter written in two ways', () => {
    const places = [place('A', 'Caf\u00e9 \u{1f680}'), place('B', '\u4ed5\u69d8\u66f8'), place('C', '\u03a4\u03b1\u03be\u03af\u03b4\u03b9\u03b1')]
    expect(matching(places, 'cafe\u0301').map((p) => p.id)).toEqual(['A'])
    expect(matching(places, '\u{1f680}').map((p) => p.id)).toEqual(['A'])
    expect(matching(places, '\u69d8').map((p) => p.id)).toEqual(['B'])
    expect(matching(places, '\u03a4\u0391\u039e\u038a\u0394\u0399\u0391').map((p) => p.id)).toEqual(['C'])
  })

  test('the parts of the list become one by name, each space once', () => {
    expect(byName([place('Z', 'beta'), place('A', 'Alpha'), place('Z', 'beta'), place('B', 'Alpha')], 'en').map((p) => p.id)).toEqual(['A', 'B', 'Z'])
    expect(byName([...many].reverse(), 'en')).toHaveLength(5000)
  })

  test(`the list holds ${SHOWN_PLACES} of 5,000 and says so`, () => {
    const html = picker(many, { status: say(spaceStatus({ all: 'done', of: 5000, unknown: false, looked: null, shown: 5000, refused: false }, number))! })
    expect(radios(html)).toHaveLength(SHOWN_PLACES)
    expect(textOf(html)).toContain('The first 50 of 5,000 spaces. Type to find the others.')
  })

  test('the words while the list is read, when nothing is found, and when a connection reads no space', () => {
    const status = (o: Partial<Parameters<typeof spaceStatus>[0]>) => say(spaceStatus({ all: 'done', of: 5000, unknown: false, looked: null, shown: 5000, refused: false, ...o }, number))
    expect(status({ all: 'reading', of: 1500 })).toBe('Reading the spaces: 1,500 so far')
    expect(status({ shown: 1 })).toBe('1 space')
    expect(status({ shown: SHOWN_PLACES })).toBe('50 spaces')
    expect(status({ of: 0, shown: 0 })).toBe('This connection can read no space. Ask your IT to give its account access to one.')
    expect(status({ unknown: true, looked: 'reading', shown: 0 })).toBe('Looking for it in Confluence…')
    // it may stand in a part that was not read yet
    expect(status({ all: 'reading', unknown: true, looked: 'done', shown: 0 })).toBe('Looking for it in Confluence…')
    expect(status({ unknown: true, looked: 'done', shown: 0 })).toBe('No space is found with this name, key or address.')
    // a failed call has its own sentence, and so has a space that cannot be chosen
    expect(status({ all: 'failed', of: 0, shown: 0 })).toBeNull()
    expect(status({ unknown: true, looked: 'failed', shown: 0 })).toBeNull()
    expect(status({ unknown: true, looked: 'done', shown: 0, refused: true })).toBeNull()
  })
})

describe('the list of places', () => {
  test('a place that cannot be chosen says why, and its button is off', () => {
    for (const reason of KNOWLEDGE_PLACE_REASONS) {
      const html = picker([place('SHOP', 'Shop', { reason })])
      expect(radios(html)).toHaveLength(1)
      expect(radios(html)[0]).toContain('disabled=""')
      expect(textOf(html)).toContain(en(reasonKey('space', reason)))
    }
    expect(new Set(KNOWLEDGE_PLACE_REASONS.map((r) => en(reasonKey('space', r)))).size).toBe(KNOWLEDGE_PLACE_REASONS.length)
    // a reason this page does not know yet
    expect(reasonKey('page', 'constructor')).toBe(reasonKey('page', 'no_access'))
  })

  test('names are text, whatever is in them; the key stands behind the name', () => {
    const html = picker([place('SHOP', SCRIPT)], { chosen: place('SHOP', SCRIPT) })
    expect(html).not.toContain('<script')
    expect(textOf(html)).toContain('(SHOP)')
    expect(textOf(picker([place('SHOP', 'SHOP')]))).not.toContain('(SHOP)')
  })

  test('a space that disappeared: it stays named as the chosen one, the field says what is wrong, and nothing else is picked', () => {
    const problem = chooseProblem(refused(400, 'validation_failed', [{ path: 'choice.space', message: 'x', reason: 'no_access' }]))
    expect(problem.about).toBe('space')
    const html = picker([place('OTHER', 'Another')], { chosen: place('SHOP', 'Shop rules'), error: en(problem.key) })
    expect(html).toContain('aria-invalid="true"')
    expect(textOf(html)).toContain("There is no such space, or the connection's account can't read it.")
    expect(textOf(html)).toContain('Chosen: Shop rules')
    expect(radios(html).some((r) => r.includes('checked'))).toBe(false)
  })

  test('the words above the pages: an empty space, words that no title has, and a list that goes on', () => {
    const status = (o: Partial<Parameters<typeof pageStatus>[0]>) => say(pageStatus({ state: 'done', found: 0, typed: false, refused: false, ...o }, number))
    expect(status({})).toBe('This space has no page.')
    expect(status({ found: 3 })).toBe('3 pages at the top of the space')
    expect(status({ typed: true })).toBe('No page of this space has these words in its title.')
    expect(status({ typed: true, found: 1 })).toBe('1 page found')
    expect(status({ typed: true, state: 'reading' })).toBe('Looking for pages…')
    expect(status({ typed: true, state: 'reading', found: 2 })).toBe('2 pages found so far')
    expect(status({ typed: true, state: 'more' })).toBe('Nothing found yet. This space has very many pages, and not all of them were searched.')
    expect(status({ typed: true, found: 80 })).toBe('The first 50 pages. Type more words to find the one you want.')
    expect([status({ state: 'failed' }), status({ typed: true, refused: true })]).toEqual([null, null])
  })
})

describe('the choice', () => {
  test('a space, a page or a label is sent, and the same again from what was counted', () => {
    const space = place('SHOP', 'Shop rules')
    const page = place('123', 'Returns', { kind: 'page' })
    expect(choiceOf(space, 'all', page, 'x')).toEqual({ space: 'SHOP' })
    expect(choiceOf(space, 'page', page, 'x')).toEqual({ space: 'SHOP', page: '123' })
    expect(choiceOf(space, 'label', page, ' approved ')).toEqual({ space: 'SHOP', label: 'approved' })
    expect(choiceAgain({ space: { key: 'SHOP', name: 'Shop' }, page: { id: '123', name: 'Returns' }, label: null })).toEqual({ space: 'SHOP', page: '123' })
    expect(choiceAgain({ space: { key: 'SHOP', name: 'Shop' }, page: null, label: 'approved' })).toEqual({ space: 'SHOP', label: 'approved' })
  })

  test('a label is one word', () => {
    expect(['', '  ', 'two words', 'a\u00a0b', 'approved', ' approved ', '\u627f\u8a8d'].map(labelFault)).toEqual(['specs.knowledge.choose.labelRequired', 'specs.knowledge.choose.labelRequired', 'specs.knowledge.choose.labelSpaces', 'specs.knowledge.choose.labelSpaces', null, null, null])
  })

  test('only connections that something can be chosen from, by name', () => {
    const c = (kind: KnowledgeConnection['kind'], name: string) => ({ kind, name }) as KnowledgeConnection
    expect(choosable([c('confluence_cloud', 'wiki'), c('sharepoint', 'Sites'), c('jira_cloud', 'Tickets'), c('confluence_datacenter', 'Old wiki'), c('google_drive', 'Drives'), c('figma', 'Designs'), c('relay', 'Head office')], 'en').map((x) => x.name)).toEqual(['Drives', 'Head office', 'Old wiki', 'Sites', 'wiki'])
  })

  test("only the organisation's Owners and Admins may choose", () => {
    expect((['owner', 'admin', 'editor', 'viewer'] as const).map((role) => canConnectPlaces({ role }))).toEqual([true, true, false, false])
  })
})

describe('the numbers', () => {
  const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  const files = [
    { attached: false, contentType: 'text/html', files: 1204, bytes: 0 },
    { attached: true, contentType: 'application/pdf', files: 12, bytes: 3_145_728 },
    { attached: true, contentType: XLSX, files: 40, bytes: 1024 },
    { attached: true, contentType: 'text/html', files: 2, bytes: 100 },
  ]
  const leftOut = [{ reason: 'unsupported_type', kind: 'other', maxBytes: null, files: 30, bytes: 0 }, { reason: 'too_large', kind: null, maxBytes: 50 * 1024 ** 2, files: 1, bytes: 0 }]

  test('everything that was found is either copied or left out', () => {
    const counted = countedOf({ files, leftOut })
    expect(counted).toMatchObject({ files: 1258, pages: 1204, attachedFiles: 54, leftOut: 31, bytes: 3_146_852 })
    expect(counted.attached.map((r) => [r.type, r.files])).toEqual([['XLSX', 40], ['PDF', 12], ['HTML', 2]])
    expect(typeWord('application/x-something')).toBe('application/x-something')
  })

  test('are told by type, with the reasons and what is not counted', () => {
    const text = textOf(render(<CountedFiles preview={preview({ files, leftOut })} locale="en-GB" />))
    for (const part of ['1,258 files will be copied', 'Pages 1,204', 'Attached: PDF 12', '31 files will be left out', "30 files of a type that can't be read", '1 over 50 MB', 'Drafts, archived pages']) expect(text).toContain(part)
    // SRC-6: who will read the copies is asked beside it (ReadersChoice)
    expect(text).not.toContain('Everyone')
  })

  test('an empty space says that there is nothing to copy now', () => {
    const text = textOf(render(<CountedFiles preview={preview()} locale="en-GB" />))
    expect(text).toContain('0 files will be copied')
    expect(text).toContain('There is nothing to copy now.')
    expect(text).not.toContain('left out')
  })

  test('over a limit it says which, and what to do', () => {
    const over = (which: 'files' | 'bytes' | 'storage') => textOf(render(<CountedFiles preview={preview({ files, limits: { files: 50_000, bytes: 50 * 1024 ** 3, over: which } })} locale="en-GB" />))
    expect(over('files')).toContain('This is more than the 50,000 files that one source can have.')
    expect(over('bytes')).toContain('This is more than the 50 GB that one source can take.')
    expect(over('storage')).toContain('has no room for these files')
  })

  test('why a count stopped; an unknown code reads as a general sentence', () => {
    for (const code of ['unauthorized', 'unavailable', 'throttled', 'source_paused', 'too_many_files', 'lost', 'constructor', null]) expect(en(countErrorKey(code), { files: '50,000', system: 'Confluence' })).toMatch(/\.$/)
    expect(countErrorKey('constructor')).toBe(countErrorKey(null))
    expect(en(countErrorKey('too_many_files'), { files: '50,000' })).toContain('far more than the 50,000 files')
  })
})

describe('a count in the list of sources', () => {
  const run = (overrides: Partial<Omit<KnowledgeSyncRun, 'counts'>>, listed = 0): KnowledgeSyncRun => ({ id: `${ID}09`, kind: 'full', state: 'listing', startedAt: new Date(NOW).toISOString(), finishedAt: null, errorCode: null, bytes: 0, counts: { listed, added: 0, changed: 0, updated: 0, unchanged: 0, withdrawn: 0, leftOut: 0, failed: 0 }, ...overrides })
  const source = (r: KnowledgeSyncRun | null, overrides: Partial<KnowledgeSource> = {}): ConnectedSource => ({ id: `${ID}01`, projectId: null, shared: false, sharedWith: null, kind: 'confluence_cloud', name: SCRIPT, state: 'preview', fileCount: 0, withdrawnCount: 0, lastFullRunAt: null, createdBy: null, connectionName: 'Wiki', connectionAt: null, deleteAfterDays: null, originals: 'copied', size: null, filterable: false, readers: null, createdAt: new Date(NOW).toISOString(), updatedAt: new Date(NOW).toISOString(), ...overrides, sync: { everyMinutes: 60, nextAt: null, syncedAt: null, waitUntil: null, failedRuns: 0, notCopied: 0, withdrawal: null, run: r } })
  const row = (s: ConnectedSource) => render(<KnowledgePreviewRow source={s} now={NOW} locale="en-GB" busy={false} problem={null} onReview={() => undefined} onDiscard={() => undefined} />)

  test('counting, not started, or failed; one that counted is not at work any more', () => {
    const counting = source(run({}, 1204))
    const counted = source(run({ state: 'counted' }, 1204))
    const failed = source(run({ state: 'failed', finishedAt: new Date(NOW).toISOString(), errorCode: 'unauthorized' }))
    expect([counting, counted, failed].map((s) => phaseOf(s, NOW))).toEqual(['counting', 'counted', 'countFailed'])
    expect([counting, counted, failed].map((s) => openRun(s) !== null)).toEqual([true, false, false])
    expect(textOf(row(counting))).toContain('Counting 1,204 files found so far')
    expect(textOf(row(counted))).toContain('Not started The files are counted. Nothing is copied until someone starts it.')
    expect(textOf(row(failed))).toContain('Count failed Nothing was copied. See why')
    expect(textOf(row(counted))).toContain('See the numbers')
    for (const s of [counting, counted, failed]) {
      expect(row(s)).toContain('data-knowledge-review=""')
      expect(row(s)).toContain('data-knowledge-discard=""')
      expect(row(s)).not.toContain('<script')
    }
  })
})

describe('refusals', () => {
  test('each has its sentence; the ones about a field say which', () => {
    const at = (error: unknown) => {
      const p = chooseProblem(error)
      return [p.about ?? (p.stale ? 'stale' : p.gone ? 'gone' : null), en(p.key, p.values)]
    }
    const conflict = (details: Record<string, unknown>) => refused(409, 'conflict', details)
    expect(at(conflict({ reason: 'source_exists', name: 'Shop rules' }))).toEqual([null, 'This is copied here already, as Shop rules.'])
    expect(at(conflict({ reason: 'connection_paused' }))).toEqual([null, 'This connection is paused. Resume it on the Connections page first.'])
    expect(at(conflict({ reason: 'connection_failed', problem: 'credential_refused' }))).toEqual([null, 'The sign-in was refused. Check that you have the newest one.'])
    expect(at(conflict({ reason: 'connection_failed', problem: 'new_problem' }))[1]).toBe('It did not work. Try again in a few minutes.')
    for (const reason of ['preview_failed', 'preview_not_ready']) expect(at(conflict({ reason }))[0]).toBe('stale')
    expect(at(refused(400, 'validation_failed', [{ path: 'choice.page', message: 'x', reason: 'other_place' }]))).toEqual(['page', 'This address does not lead to a page of this space.'])
    expect(at(refused(409, 'name_taken'))[0]).toBe('name')
    expect(at(refused(422, 'limit_reached', { limit: 'knowledge_sources' }))).toEqual([null, 'There can be 50 sources here at most. Remove one first.'])
    expect(at(refused(422, 'limit_reached', { limit: 'knowledge_source_files' }))[0]).toBe('stale')
    expect(at(refused(402, 'quota_exceeded', { limitKey: 'storage.bytes.max' }))[0]).toBe('stale')
    expect(at(refused(429, 'rate_limited', undefined, 90))[1]).toBe('That was asked too often. Try again in 2 minutes.')
    expect(at(refused(404, 'not_found'))[0]).toBe('gone')
    expect(at(refused(403, 'feature_disabled', { flag: 'specs.knowledge_connected_sources' }))[1]).toBe('Connecting places is turned off for now.')
  })
})
