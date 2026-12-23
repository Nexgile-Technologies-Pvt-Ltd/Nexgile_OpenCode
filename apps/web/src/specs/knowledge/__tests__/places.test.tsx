/**
 * SRC-3.2 (#899): choosing what is copied from a connected system. The types in groups and the filters a form asks for,
 * the numbers of a count in words that add up, why a place is too large, which right a closed site lacks, a source's row
 * while its files are counted, and the sentence of a refused call. The dialog in a browser (steps, focus, keyboard, axe,
 * 320 px) is tested by `apps/web/e2e/specs/specs-knowledge-connections.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { KNOWLEDGE_CONNECTION_PROBLEMS, KNOWLEDGE_CONTENT_TYPES, KNOWLEDGE_PLACE_LIMITS, KNOWLEDGE_PLACE_PROBLEMS, KNOWLEDGE_SOURCE_NAME_MAX_CHARS, KnowledgeSourceFilters, PlatformApiError, type KnowledgeConnection, type KnowledgePlaceCount, type KnowledgePlaceNumbers, type KnowledgeSource, type KnowledgeStoredFilters, type KnowledgeSyncRun } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { KnowledgeSourceRow, type KnowledgeSourceRowProps } from '../KnowledgeSourceRow'
import { isCounting, isUnconfirmed, newsOf, phaseOf, phaseWords, type ConnectedSource } from '../sources-model'
import { CountResult } from '../places/CountResult'
import { FiltersFields } from '../places/FiltersFields'
import { AccessHelp } from '../places/PlacePicker'
import { copiedByGroup, countSentence, dayOf, EVERYTHING, filtersOf, formOf, formProblems, groupKey, groupState, leftOutWords, overWords, placeConnections, placeKindKey, placeProblem, sizeChoices, suggestedName, toggleFolder, toggleGroup, totalWords, TYPE_GROUPS } from '../places/places-model'

const NOW = Date.parse('2026-12-23T14:00:00')
const MB = 1024 * 1024
const GB = 1024 * MB
const SCRIPT = '<script>alert(1)</script>'
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const NOTHING: KnowledgeStoredFilters = { types: null, maxBytes: null, changedSince: null, leaveOut: [] }

const refused = (code: string, details?: unknown, status = 409, retryAfterSeconds?: number) => new PlatformApiError({ status, code: code as never, message: 'no', ...(details === undefined ? {} : { details }), ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }) } as never)

/** The story's own example: 4,000 files, 3.1 GB, 120 left out. */
const numbers = (overrides: Partial<KnowledgePlaceNumbers> = {}): KnowledgePlaceNumbers => ({
  files: 4000,
  bytes: 3.1 * GB,
  copy: { files: 3880, bytes: 1.5 * GB },
  sizeUnknown: 0,
  types: [
    { contentType: 'application/pdf', files: 880, bytes: GB },
    { contentType: DOCX, files: 2000, bytes: 400 * MB },
    { contentType: 'application/msword', files: 1000, bytes: 112 * MB },
  ],
  leftOut: [
    { reason: 'unsupported_type', kind: 'picture', maxBytes: null, files: 90, bytes: 100 * MB },
    { reason: 'too_large', kind: null, maxBytes: 50 * MB, files: 30, bytes: 1.5 * GB },
  ],
  gone: 0,
  ...overrides,
})

const count = (overrides: Partial<KnowledgePlaceCount> = {}): KnowledgePlaceCount => ({
  id: '00000000-0000-4000-8000-000000000e01',
  state: 'counted',
  listed: 4000,
  startedAt: '2026-12-23T13:58:00.000Z',
  countedAt: '2026-12-23T13:59:00.000Z',
  waitUntil: null,
  errorCode: null,
  filters: NOTHING,
  numbers: numbers(),
  over: [],
  ...overrides,
})

const result = (c: KnowledgePlaceCount, first = true) => textOf(render(<CountResult count={c} sourceName="Handbook" locale="en" now={NOW} first={first} />))

describe('what is copied', () => {
  test('every type that Knowledge reads is in one group, and each group has a name', () => {
    expect(TYPE_GROUPS.flatMap((g) => [...g.types]).sort()).toEqual([...KNOWLEDGE_CONTENT_TYPES].sort())
    for (const group of TYPE_GROUPS) expect(en(groupKey(group.id))).not.toBe(groupKey(group.id))
  })

  test('at first nothing is left out, and nothing is asked for', () => {
    expect(filtersOf(EVERYTHING)).toEqual({})
    expect(filtersOf(formOf(NOTHING))).toEqual({})
    expect(formProblems(EVERYTHING, 'Handbook', NOW)).toEqual({})
  })

  test('a group is all, some or none of its types; other types that are not copied stay so', () => {
    const documents = TYPE_GROUPS.find((g) => g.id === 'documents')!.types
    const onlyDocx = formOf({ ...NOTHING, types: [DOCX] })
    expect(groupState(onlyDocx, documents)).toBe('some')
    expect(filtersOf(onlyDocx)).toEqual({ types: [DOCX] })
    expect(groupState(toggleGroup(onlyDocx, documents, true), documents)).toBe('all')
    expect(groupState(toggleGroup(onlyDocx, documents, false), documents)).toBe('none')
    expect(filtersOf(toggleGroup(EVERYTHING, ['image/png', 'image/jpeg', 'image/gif', 'image/webp'], false)).types).toEqual(KNOWLEDGE_CONTENT_TYPES.filter((t) => !t.startsWith('image/')))
    // the form a person did not touch asks for what is in force
    expect(EVERYTHING.types.size).toBe(KNOWLEDGE_CONTENT_TYPES.length)
  })

  test('what is in force comes back from the form as it was, to the second and with folders that are gone', () => {
    const stored: KnowledgeStoredFilters = { types: ['application/pdf', 'text/csv'], maxBytes: 3 * MB, changedSince: '2026-01-31T09:12:44.000Z', leaveOut: [{ id: 'folder/a', name: 'Archive' }, { id: 'folder/b', name: null }] }
    const sent = filtersOf(formOf(stored))
    expect(sent).toEqual({ types: ['application/pdf', 'text/csv'], maxBytes: 3 * MB, changedSince: '2026-01-31T09:12:44.000Z', leaveOut: ['folder/a', 'folder/b'] })
    expect(KnowledgeSourceFilters.parse(sent)).toEqual(sent)
    // another day is that day's start where the person is
    expect(filtersOf({ ...formOf(stored), since: '2026-02-01' }).changedSince).toBe(new Date(2026, 1, 1).toISOString())
    expect(filtersOf({ ...formOf(stored), since: '' })).not.toHaveProperty('changedSince')
    expect(dayOf(null)).toBe('')
    expect(dayOf('never')).toBe('')
    // a size a script set is among the choices
    expect(sizeChoices(3 * MB)).toEqual([MB, 3 * MB, 5 * MB, 10 * MB, 25 * MB])
    expect(sizeChoices(null)).toEqual([MB, 5 * MB, 10 * MB, 25 * MB])
  })

  test('a folder is left out and put back, 100 at most', () => {
    let form = toggleFolder(EVERYTHING, { id: 'a', name: 'Archive' }, true)
    expect(filtersOf(form)).toEqual({ leaveOut: ['a'] })
    expect(toggleFolder(form, { id: 'a', name: 'Archive' }, false).leaveOut.size).toBe(0)
    for (let i = 0; i < 120; i += 1) form = toggleFolder(form, { id: `f${i}`, name: `F${i}` }, true)
    expect(form.leaveOut.size).toBe(KNOWLEDGE_PLACE_LIMITS.leaveOut)
  })

  test('what is wrong is said before anything is asked: no name, no type, a day that is not or has not come', () => {
    const keys = (form = EVERYTHING, name: string | null = 'Handbook') => Object.fromEntries(Object.entries(formProblems(form, name, NOW)).map(([field, p]) => [field, en(p.key, p.values)]))
    expect(keys(EVERYTHING, '  ')).toEqual({ name: 'Give it a name.' })
    expect(keys(EVERYTHING, 'x'.repeat(KNOWLEDGE_SOURCE_NAME_MAX_CHARS + 1))).toEqual({ name: 'Use 100 characters or fewer.' })
    expect(keys({ ...EVERYTHING, types: new Set() })).toEqual({ types: 'Choose at least one type.' })
    expect(keys({ ...EVERYTHING, since: '2026-12-24' })).toEqual({ since: 'Choose today or an earlier day.' })
    expect(keys({ ...EVERYTHING, since: '2026-12-23' })).toEqual({})
    for (const since of ['2026-02-30', '0001-01-01', 'yesterday']) expect(keys({ ...EVERYTHING, since })).toEqual({ since: 'Enter a day such as 2026-01-31.' })
    // a source that has its name already is not asked for one
    expect(keys(EVERYTHING, null)).toEqual({})
  })

  test('the name that is suggested: the site and what was chosen of it, never too long or cut in half', () => {
    expect(suggestedName(['Handbook', 'Documents'])).toBe('Handbook – Documents')
    expect(suggestedName(['Handbook', 'Documents', 'HR', 'Policies'])).toBe('Handbook – Policies')
    expect(suggestedName([])).toBe('')
    expect(suggestedName(['Handbook', `${'x'.repeat(99)}😀`])).toBe('x'.repeat(99))
    expect(suggestedName(['S'.repeat(90), 'Documents'])).toBe('Documents')
  })

  test('the connections with places, the ones that work first', () => {
    const c = (name: string, kind: KnowledgeConnection['kind'], state: KnowledgeConnection['state']) => ({ id: name, name, kind, state }) as KnowledgeConnection
    expect(placeConnections([c('b', 'sharepoint', 'failing'), c('c', 'jira_cloud', 'ok'), c('z', 'sharepoint', 'ok'), c('a', 'sharepoint', 'ok')]).map((x) => x.name)).toEqual(['a', 'z', 'b'])
    expect(['site', 'library', 'folder', 'constructor'].map((kind) => en(placeKindKey(kind)))).toEqual(['Site', 'Library', 'Folder', 'Place'])
  })
})

describe('the numbers before anything is copied', () => {
  test('the total, how much is left out and why, in one sentence', () => {
    expect(totalWords(numbers(), en, 'en')).toBe('4,000 files, 3.1 GB, 120 left out')
    expect(countSentence(numbers(), en, 'en')).toBe('4,000 files, 3.1 GB, 120 left out (90 pictures of an unknown type and 30 over 50 MB)')
    expect(countSentence(numbers({ files: 1, bytes: MB, copy: { files: 1, bytes: MB }, leftOut: [] }), en, 'en')).toBe('1 file, 1.0 MB')
  })

  test('each reason has words of its own, and one this page does not know reads in general words', () => {
    const left = (reason: string, kind: string | null = null, maxBytes: number | null = null, files = 2) => leftOutWords({ reason, kind, maxBytes, files, bytes: 0 }, en, 'en')
    const reasons = [left('unsupported_type', 'picture'), left('unsupported_type', 'video'), left('unsupported_type', 'sound'), left('unsupported_type', 'other'), left('too_large', null, 20 * MB), left('filter_size', null, 5 * MB), ...['filter_type', 'filter_date', 'filter_folder', 'empty_file', 'not_published', 'blocked', 'new_reason'].map((r) => left(r))]
    expect(new Set(reasons).size).toBe(reasons.length)
    expect(reasons).toContain('2 over 20 MB')
    expect(reasons).toContain('2 over your limit of 5.0 MB')
    expect(left('constructor')).toBe(left('new_reason'))
    expect(left('unsupported_type', 'constructor')).toBe(left('unsupported_type', 'other'))
    expect(left('too_large')).toBe('2 that are too large')
    expect(left('empty_file', null, null, 1)).toBe('1 empty file')
  })

  test('what is copied is added up by group, the most files first', () => {
    expect(copiedByGroup(numbers())).toEqual([
      { id: 'documents', files: 3000, bytes: 512 * MB },
      { id: 'pdf', files: 880, bytes: GB },
    ])
  })

  test('the page shows the total, what is copied and every reason with its number and size', () => {
    const text = result(count())
    for (const words of ['4,000 files, 3.1 GB, 120 left out', '3,880 files are copied, 1.5 GB', '3,000 · 512 MB', '880 · 1.0 GB', '120 files are left out', '90 pictures of an unknown type', '30 over 50 MB', 'Nothing is copied until you start it.']) expect(text).toContain(words)
    expect(text).not.toContain('no longer at the source')
    expect(text).not.toContain('not known')
  })

  test('a change says what would be marked as gone, and that nothing changes before', () => {
    const text = result(count({ numbers: numbers({ gone: 35, sizeUnknown: 1 }) }), false)
    expect(text).toContain('35 files that were copied before are not among them.')
    expect(text).toContain('The size of 1 file is not known')
    expect(text).toContain('Until you confirm this, the files here stay as they are')
  })

  test('a place that is too large says by how much and what to do', () => {
    const over = [{ limit: 'files' as const, max: 50_000, found: 60_000 }, { limit: 'bytes' as const, max: 20 * GB, found: 31 * GB }]
    expect(over.map((o) => overWords(o, en, 'en'))).toEqual(['One source can have 50,000 files here, and this has 60,000.', 'One source can have 20 GB here, and this has 31 GB.'])
    expect(result(count({ over }))).toContain('Choose a smaller folder, or leave more out.')
  })

  test('while it counts: how many so far, until when the system asked us to wait, and that the dialog may be closed', () => {
    const counting = count({ state: 'counting', listed: 1200, countedAt: null, numbers: null })
    expect(result(counting)).toContain('1,200 files found so far')
    expect(result(counting)).toContain('You can close this')
    expect(result(counting)).not.toContain('asked us to wait')
    expect(result({ ...counting, waitUntil: new Date(NOW + 5 * 60_000).toISOString() })).toContain('Handbook asked us to wait until')
    expect(result({ ...counting, waitUntil: new Date(NOW - 60_000).toISOString() })).not.toContain('asked us to wait')
  })

  test('a count that failed, one nobody answered, and one with nothing to copy', () => {
    expect(result(count({ state: 'failed', errorCode: 'place_gone', numbers: null }))).toContain('The place these files come from is not there any more. It was deleted or moved. Nothing was copied.')
    expect(result(count({ state: 'over', numbers: null }))).toContain('Nobody answered within a day')
    const nothing = result(count({ numbers: numbers({ files: 120, copy: { files: 0, bytes: 0 }, types: [] }) }))
    expect(nothing).toContain('No file is copied now')
    expect(nothing).toContain('120 left out')
  })
})

describe('the form', () => {
  const fields = (overrides: Partial<Parameters<typeof FiltersFields>[0]> = {}) => render(<FiltersFields id="f" form={EVERYTHING} problems={{}} busy={false} now={NOW} onChange={() => undefined} folders={null} {...overrides} />)

  test('every group is a checkbox with its name; what is wrong belongs to the group of boxes', () => {
    const html = fields()
    for (const group of TYPE_GROUPS) expect(html).toContain(`data-place-type="${group.id}"`)
    expect(html.match(/type="checkbox"/g)).toHaveLength(TYPE_GROUPS.length)
    expect(html).not.toContain('f-types-error')
    const wrong = fields({ form: { ...EVERYTHING, types: new Set() }, problems: { types: { key: 'specs.knowledge.places.form.typesMissing' } } })
    expect(wrong).toContain('aria-describedby="f-types-error"')
    expect(textOf(wrong)).toContain('Choose at least one type.')
  })

  test('folders that are left out are named, also one that is gone, and a name is text', () => {
    const html = fields({ form: { ...EVERYTHING, leaveOut: new Map([['a', SCRIPT], ['b', null]]) } })
    expect(html).not.toContain(SCRIPT)
    expect(textOf(html)).toContain('A folder that is not there any more')
    expect(html.match(/data-place-put-back/g)).toHaveLength(2)
  })

  test('a closed site names what is missing: the permission, or the role on this site', () => {
    const role = textOf(render(<AccessHelp kind="sharepoint" missing={[]} />))
    expect(role).toContain('They give the app the role “read” on this site.')
    expect(role).not.toContain('Sites.Selected')
    const rights = render(<AccessHelp kind="sharepoint" missing={['Sites.Selected']} />)
    expect(textOf(rights)).toContain('The app lacks the permission Sites.Selected.')
    expect(rights).toContain('href="/guides/connect-sharepoint"')
  })
})

describe("a source's row while its files are counted", () => {
  const NONE = { listed: 0, added: 0, changed: 0, updated: 0, unchanged: 0, withdrawn: 0, leftOut: 0, failed: 0 }
  const run = (state: string, more: Partial<KnowledgeSyncRun> = {}): KnowledgeSyncRun => ({ id: '00000000-0000-4000-8000-000000000e01', kind: 'full', state, startedAt: new Date(NOW - 60_000).toISOString(), finishedAt: null, errorCode: null, bytes: 0, counts: { ...NONE, listed: 1200 }, ...more })
  const source = (state: string, r: KnowledgeSyncRun | null, more: Partial<KnowledgeSource> = {}): ConnectedSource =>
    ({ id: '00000000-0000-4000-8000-000000000d01', projectId: null, kind: 'sharepoint', name: 'Handbook', state, fileCount: 0, withdrawnCount: 0, lastFullRunAt: null, createdBy: null, connectionName: 'Contoso', createdAt: new Date(NOW).toISOString(), updatedAt: new Date(NOW).toISOString(), ...more, sync: { everyMinutes: 60, nextAt: null, syncedAt: null, waitUntil: null, failedRuns: 0, notCopied: 0, withdrawal: null, run: r } }) as ConnectedSource
  const none = () => undefined
  const row = (s: ConnectedSource, overrides: Partial<KnowledgeSourceRowProps> = {}) =>
    render(
      <KnowledgeSourceRow source={s} now={NOW} locale="en" canManage canDecide canChoose canChange busy={false} problem={null} confirming={false} notCopied={null} onSync={none} onEvery={none} onAskWithdraw={none} onCancelWithdraw={none} onAnswer={none} onToggleNotCopied={none} onMoreNotCopied={none} onReadNotCopied={none} onRetry={none} onChoose={none} onLeave={none} {...overrides} />,
    )
  const ended = (state: string, errorCode: string | null = null) => run(state, { finishedAt: new Date(NOW).toISOString(), errorCode })

  test('counting, counted, failed and nobody answered are told apart, for a new source and for a change', () => {
    expect([run('counting'), run('counted'), ended('failed', 'unauthorized'), ended('stopped', 'count_over'), null].map((r) => phaseOf(source('preview', r), NOW))).toEqual(['counting', 'counted', 'countEnded', 'countEnded', 'counting'])
    expect([run('counting'), run('counted'), run('listing'), ended('stopped', 'count_over')].map((r) => phaseOf(source('active', r), NOW))).toEqual(['counting', 'counted', 'listing', 'synced'])
    expect(phaseOf({ ...source('preview', run('counting')), sync: { ...source('preview', run('counting')).sync, waitUntil: new Date(NOW + 60_000).toISOString() } }, NOW)).toBe('waiting')
    for (const phase of ['counting', 'counted', 'countEnded'] as const) expect(en(phaseWords(phase).key)).not.toBe(phaseWords(phase).key)
    expect(isUnconfirmed(source('preview', null))).toBe(true)
    expect(isCounting(source('active', ended('done')))).toBe(false)
  })

  test('what is said aloud: the count is done, or the sync ended; nothing when a count was discarded or nobody confirmed it', () => {
    const before = ended('done')
    const count = (state: string, more: Partial<KnowledgeSyncRun> = {}) => run(state, { id: '00000000-0000-4000-8000-000000000e02', ...more })
    const over = new Date(NOW).toISOString()
    const news = (a: KnowledgeSyncRun | null, b: KnowledgeSyncRun | null, state = 'active') => newsOf(source(state, a), source(state, b))
    expect(news(count('counting'), count('counted'))).toBe('counted')
    for (const state of ['counting', 'counted']) expect(news(count(state), before)).toBeNull()
    expect(news(count('counting'), null, 'preview')).toBeNull()
    // confirmed and copied between two looks: the same run
    expect(news(count('counted'), count('done', { finishedAt: over }))).toBe('ended')
    expect(news(count('counting'), count('failed', { finishedAt: over }), 'preview')).toBe('ended')
    expect(news(run('copying'), before)).toBe('ended')
    expect(news(run('listing'), run('copying'))).toBeNull()
    expect(news(before, before)).toBeNull()
    expect(newsOf(undefined, source('active', before))).toBeNull()
  })

  test('a new source has the button to its numbers and nothing that syncs it', () => {
    const html = row(source('preview', run('counted')))
    expect(textOf(html)).toContain('1,200 files were found. Nothing is copied until you look at the numbers and start it.')
    expect(textOf(html)).toContain('Not started')
    expect(html).toContain('data-knowledge-numbers')
    for (const button of ['data-knowledge-sync-now', 'data-knowledge-connected-every', 'data-knowledge-leave', 'data-knowledge-choose']) expect(html).not.toContain(button)
  })

  test('people who may not choose read who does, without a button', () => {
    const html = row(source('preview', run('counted')), { canChoose: false, canChange: false })
    expect(textOf(html)).toContain('Nothing is copied until an Owner or Admin of the organisation starts it.')
    expect(html).not.toContain('<button')
  })

  test('a source that is synced can be changed and stopped; not while it syncs, and only stopped while the switch is off', () => {
    const synced = row(source('active', ended('done')))
    expect(synced).toContain('data-knowledge-choose')
    expect(synced).toContain('data-knowledge-leave')
    expect(row(source('active', run('copying')))).toMatch(/aria-disabled="true"[^>]*data-knowledge-choose/)
    const off = row(source('active', ended('done')), { canChange: false })
    expect(off).not.toContain('data-knowledge-choose')
    expect(off).toContain('data-knowledge-leave')
    expect(row(source('disconnected', ended('done')))).not.toContain('data-knowledge-leave')
  })

  test('a failed count says why, and that nothing was copied', () => {
    expect(textOf(row(source('preview', ended('failed', 'unauthorized'))))).toContain('Nothing was copied.')
    expect(textOf(row(source('preview', ended('stopped', 'count_over'))))).toContain('Nobody answered within a day')
  })
})

describe('the sentence of a refused call', () => {
  const words = (error: unknown) => {
    const problem = placeProblem(error)
    return en(problem.key, problem.values)
  }

  test('every reason of a place has words of its own, and a connection that does not work says why', () => {
    const said = KNOWLEDGE_PLACE_PROBLEMS.map((reason) => placeProblem(refused('conflict', { reason })).key)
    expect(new Set(said).size).toBe(KNOWLEDGE_PLACE_PROBLEMS.length)
    for (const key of said) {
      expect(key.startsWith('specs.knowledge.places.errors.')).toBe(true)
      expect(en(key)).not.toBe(key)
    }
    for (const reason of KNOWLEDGE_CONNECTION_PROBLEMS) expect(words(refused('conflict', { reason }))).not.toContain('specs.')
    expect(words(refused('conflict', { reason: 'credential_expired' }))).toContain('has ended')
  })

  test('the part of the dialog a refusal is about', () => {
    expect(placeProblem(refused('name_taken', { field: 'name' })).about).toBe('name')
    expect(placeProblem(refused('validation_failed', [{ path: 'places.0', reason: 'place_invalid' }], 400))).toEqual({ key: 'specs.knowledge.places.form.addressInvalid', about: 'address' })
    expect(placeProblem(refused('validation_failed', [{ path: 'body.address', message: 'too long' }], 400)).about).toBe('address')
    expect(placeProblem(refused('validation_failed', [{ path: 'credential', reason: 'credential_expired' }], 400)).key).toBe('web.settings.connections.problem.credentialExpired')
    expect(placeProblem(refused('validation_failed', [{ path: 'filters.leaveOut.3', message: 'is not a folder of this place' }], 400)).about).toBe('leaveOut')
    expect(placeProblem(refused('validation_failed', [{ path: 'body.name', message: 'must not contain control characters' }], 400)).about).toBe('name')
  })

  test('limits, room, time and the switch', () => {
    expect(words(refused('limit_reached', { limit: 'knowledge_sources', max: 50 }, 422))).toBe('There can be 50 sources here. Stop copying from one first.')
    expect(words(refused('limit_reached', { limit: 'knowledge_source_files', max: 50_000, found: 60_000 }, 422))).toContain('more than one source can have')
    expect(words(refused('quota_exceeded', { limitKey: 'storage' }, 402))).toContain('no room for these files')
    expect(words(refused('rate_limited', undefined, 429, 130))).toBe('This was asked too often. Try again in 3 minutes.')
    expect(words(refused('feature_disabled', { flag: 'specs.knowledge_places' }, 503))).toContain('turned off for now')
    expect(placeProblem(refused('not_found', undefined, 404)).gone).toBe(true)
  })
})
