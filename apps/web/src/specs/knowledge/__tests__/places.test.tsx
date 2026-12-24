/**
 * SRC-3.2 (#899): choosing a library or a folder of SharePoint and what is left out of it. The types in groups and the
 * filters a form asks for, the numbers of a count in words that add up, why a place is too large, which right a closed site
 * lacks, a source's row while its files are counted with other filters, and the sentence of a refused call. The dialog in a
 * browser (steps, focus, keyboard, axe, 320 px) is tested by `apps/web/e2e/specs/specs-knowledge-sharepoint.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { KNOWLEDGE_CONNECTION_LIMITS, KNOWLEDGE_CONTENT_TYPES, KNOWLEDGE_PLACE_LIMITS, KnowledgeSourceFilters, PlatformApiError, type KnowledgePlace, type KnowledgeSource, type KnowledgeSourcePreview, type KnowledgeStoredFilters, type KnowledgeSyncRun } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { becomesKey, browserWords, canLeaveOut, canOpen, choiceAgain, chooseProblem, chooseHereKey, countErrorKey, isBrowsed, nothingInKey, placeKindKey, placeWords } from '../choose-model'
import { copiedByGroup, countSentence, leftOutWords, totalWords } from '../counted-model'
import { CountedFiles } from '../CountedFiles'
import { dayOf, EVERYTHING, filtersOf, formOf, formProblems, groupKey, groupState, sizeChoices, toggleFolder, toggleGroup, TYPE_GROUPS } from '../filters-model'
import { FiltersFields } from '../FiltersFields'
import { KnowledgeSourceRow, type KnowledgeSourceRowProps } from '../KnowledgeSourceRow'
import { systemOf } from '../readers-model'
import { AccessHelp } from '../SiteBrowser'
import { isCounting, newsOf, phaseOf, phaseWords, type ConnectedSource } from '../sources-model'

const NOW = Date.parse('2026-12-23T14:00:00')
const MB = 1024 * 1024
const GB = 1024 * MB
const SCRIPT = '<script>alert(1)</script>'
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const NOTHING: KnowledgeStoredFilters = { types: null, maxBytes: null, changedSince: null, leaveOut: [] }

const refused = (code: string, details?: unknown, status = 409, retryAfterSeconds?: number) => new PlatformApiError({ status, code: code as never, message: 'no', ...(details === undefined ? {} : { details }), ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }) } as never)

/** The story's own example: 4,000 files, 3.1 GB, 120 left out. */
const counted = (overrides: Partial<KnowledgeSourcePreview> = {}): KnowledgeSourcePreview => ({
  countId: '00000000-0000-4000-8000-000000000e01',
  first: true,
  sourceId: '00000000-0000-4000-8000-000000000d01',
  projectId: '00000000-0000-4000-8000-000000000a01',
  connectionId: '00000000-0000-4000-8000-000000000c01',
  kind: 'sharepoint',
  name: 'Handbook - Documents',
  choice: { place: { id: 'library/s/d', kind: 'library', names: ['Handbook', 'Documents'], url: null } },
  filters: NOTHING,
  state: 'counted',
  errorCode: null,
  found: 4000,
  waitUntil: null,
  files: [
    { attached: false, contentType: 'application/pdf', files: 880, bytes: GB },
    { attached: false, contentType: DOCX, files: 2000, bytes: 400 * MB },
    { attached: false, contentType: 'application/msword', files: 1000, bytes: 112 * MB },
  ],
  leftOut: [
    { reason: 'unsupported_type', kind: 'picture', maxBytes: null, files: 90, bytes: 100 * MB },
    { reason: 'too_large', kind: null, maxBytes: 50 * MB, files: 30, bytes: 1.5 * GB },
  ],
  sizeUnknown: 0,
  gone: 0,
  wouldHold: { files: 3880, bytes: 1.5 * GB },
  limits: { files: 50_000, bytes: 20 * GB, over: null },
  originals: 'copied',
  textOnly: false,
  expiresAt: '2026-12-24T14:00:00.000Z',
  ...overrides,
})

const shown = (overrides: Partial<KnowledgeSourcePreview> = {}) => textOf(render(<CountedFiles preview={counted(overrides)} locale="en" />))

describe('what is copied', () => {
  test('every type that Knowledge reads is in one group, and each group has a name', () => {
    expect(TYPE_GROUPS.flatMap((g) => [...g.types]).sort()).toEqual([...KNOWLEDGE_CONTENT_TYPES].sort())
    for (const group of TYPE_GROUPS) expect(en(groupKey(group.id))).not.toBe(groupKey(group.id))
  })

  test('at first nothing is left out, and nothing is asked for', () => {
    expect(filtersOf(EVERYTHING)).toEqual({})
    expect(filtersOf(formOf(NOTHING))).toEqual({})
    expect(formProblems(EVERYTHING, NOW)).toEqual({})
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
    expect(sizeChoices(3 * MB)).toEqual([MB, 3 * MB, 5 * MB, 10 * MB, 25 * MB, 50 * MB, 100 * MB])
    expect(sizeChoices(null)).toEqual([MB, 5 * MB, 10 * MB, 25 * MB, 50 * MB, 100 * MB])
  })

  test('a folder is left out and put back, 100 at most', () => {
    let form = toggleFolder(EVERYTHING, { id: 'a', name: 'Archive' }, true)
    expect(filtersOf(form)).toEqual({ leaveOut: ['a'] })
    expect(toggleFolder(form, { id: 'a', name: 'Archive' }, false).leaveOut.size).toBe(0)
    for (let i = 0; i < 120; i += 1) form = toggleFolder(form, { id: `f${i}`, name: `F${i}` }, true)
    expect(form.leaveOut.size).toBe(KNOWLEDGE_PLACE_LIMITS.leaveOut)
  })

  test('what is wrong is said before anything is asked: no type, a day that is not or has not come', () => {
    const keys = (form = EVERYTHING) => Object.fromEntries(Object.entries(formProblems(form, NOW)).map(([field, p]) => [field, en(p.key, p.values)]))
    expect(keys()).toEqual({})
    expect(keys({ ...EVERYTHING, types: new Set() })).toEqual({ types: 'Choose at least one type.' })
    expect(keys({ ...EVERYTHING, since: '2026-12-24' })).toEqual({ since: 'Choose today or an earlier day.' })
    expect(keys({ ...EVERYTHING, since: '2026-12-23' })).toEqual({})
    for (const since of ['2026-02-30', '0001-01-01', 'yesterday']) expect(keys({ ...EVERYTHING, since })).toEqual({ since: 'Enter a day such as 2026-01-31.' })
  })

  test('what a place is, in one word; the list of kinds is open', () => {
    expect(['site', 'library', 'folder', 'list', 'pages', 'constructor'].map((kind) => en(placeKindKey(kind)))).toEqual(['Site', 'Library', 'Folder', 'List', 'Pages', 'Place'])
  })

  test('SRC-12: a page of Notion is opened and chosen, a database only chosen, and both are also found by their title', () => {
    const place = (kind: 'page' | 'database'): KnowledgePlace => ({ kind, id: `${kind}/1`, name: 'X', url: null, reason: null })
    expect([canOpen(place('page')), canOpen(place('database')), canLeaveOut('page'), canLeaveOut('database')]).toEqual([true, false, false, false])
    expect(['page', 'database'].map((kind) => en(placeKindKey(kind)))).toEqual(['Page', 'Database'])
    expect(en(chooseHereKey('page'))).toBe('Choose this page')
    expect(['site', 'page', 'folder', 'constructor'].map((kind) => en(nothingInKey(kind)))).toEqual(['This site has no library, no list and no pages.', 'There is no page and no database in here.', 'There are no folders in here.', 'There are no folders in here.'])
    const pages = browserWords('notion')
    expect([en(pages.top), en(pages.required)]).toEqual(['Shared with the connection', 'Choose a page or a database.'])
    expect(en(pages.none, { account: 'Wiki' })).toBe('Nothing is shared with Wiki yet. Your IT opens a page in Notion and adds the connection there, under “Connections”.')
    for (const key of Object.values(pages.search!)) expect(en(key)).not.toBe(key)
    for (const kind of ['sharepoint', 'google_drive'] as const) expect(browserWords(kind).search).toBeUndefined()
    // what each place becomes that is copied as a whole; of a folder there is nothing to say
    expect(['page', 'database', 'list', 'pages'].map((kind) => en(becomesKey(kind)!).split(' ').slice(0, 2).join(' '))).toEqual(['The page', 'The database', 'The list', 'Each published'])
    expect(['library', 'folder', 'constructor'].map(becomesKey)).toEqual([null, null, null])
  })

  test('SRC-12: the shared drives of Google are opened like libraries, and have words of their own', () => {
    expect((['sharepoint', 'google_drive', 'notion', 'relay', 'confluence_cloud', 'jira_cloud', undefined] as const).filter(isBrowsed)).toEqual(['sharepoint', 'google_drive', 'notion', 'relay'])
    const [sites, drives] = [browserWords('sharepoint'), browserWords('google_drive')]
    expect([en(sites.top), en(drives.top)]).toEqual(['Sites', 'Shared drives'])
    expect(en(drives.none, { account: 'reader@fabrikam.test' })).toBe('reader@fabrikam.test is in no shared drive yet. Ask a manager of the drive to add it with the role “Viewer”.')
    expect(en(drives.required)).toBe('Choose a shared drive or a folder.')
    // while the connection of a source that is changed is read, nothing else is known
    expect(browserWords(undefined)).toEqual(sites)
    expect(['library', 'drive', 'folder', 'constructor'].map((kind) => en(chooseHereKey(kind)))).toEqual(['Choose this library', 'Choose this shared drive', 'Choose this folder', 'Choose this folder'])
    expect([en(placeKindKey('drive')), canLeaveOut('drive'), canOpen({ kind: 'drive', id: 'drive/d', name: 'X', url: null, reason: null })]).toEqual(['Shared drive', true, true])
  })

  test('SRC-10: a source of a relay is only chosen, as a whole, and is called by its own name', () => {
    const words = browserWords('relay')
    expect([en(words.top), en(words.required), words.search]).toEqual(['What the relay can read', 'Choose what is copied.', undefined])
    expect(en(words.none)).toBe("The relay's file names nothing to read yet. Your IT adds it there and starts the program again.")
    expect([canOpen({ kind: 'source', id: 'wiki', name: 'Company wiki', url: null, reason: null }), canLeaveOut('source'), en(placeKindKey('source'))]).toEqual([false, false, 'Source'])
    expect(choiceAgain({ place: { id: 'wiki', kind: 'source', names: ['Company wiki'], url: null } })).toEqual({ place: 'wiki' })
    // behind it can be Confluence, SharePoint or a share, so its name stands where the name of a system does
    expect(systemOf('relay')).toBeNull()
  })

  test('SRC-14: a list says its rows and the pages of a site how many there are; neither has anything in it to open or to leave out', () => {
    const place = (kind: KnowledgePlace['kind'], holds?: KnowledgePlace['holds']): KnowledgePlace => ({ kind, id: `${kind}/s/x`, name: 'X', url: null, reason: null, ...(holds ? { holds } : {}) })
    const words = (p: KnowledgePlace) => {
      const { key, values } = placeWords(p, (n) => n.toLocaleString('en'))
      return en(key, values)
    }
    expect([place('list', { count: 300, more: false }), place('list', { count: 1, more: false }), place('list', { count: 1000, more: true }), place('list')].map(words)).toEqual(['List, 300 rows', 'List, 1 row', 'List, 1,000 rows or more', 'List'])
    expect([place('pages', { count: 42, more: false }), place('pages', { count: 1, more: false }), place('pages', { count: 2000, more: true }), place('pages')].map(words)).toEqual(['42 pages', '1 page', '2,000 pages or more', 'Pages'])
    // a number that a place of another kind comes with has no words here
    expect(words(place('library', { count: 3, more: false }))).toBe('Library')
    const kinds = ['site', 'library', 'folder', 'list', 'pages'] as const
    expect(kinds.filter((kind) => canOpen(place(kind)))).toEqual(['site', 'library', 'folder'])
    expect(kinds.filter(canLeaveOut)).toEqual(['library', 'folder'])
  })
})

describe('the numbers before anything is copied', () => {
  test('the total, how much is left out and why, in one sentence', () => {
    expect(totalWords(counted(), en, 'en')).toBe('4,000 files, 3.1 GB, 120 left out')
    expect(countSentence(counted(), en, 'en')).toBe('4,000 files, 3.1 GB, 120 left out (90 pictures of an unknown type and 30 over 50 MB)')
    expect(countSentence({ files: [{ attached: false, contentType: DOCX, files: 1, bytes: MB }], leftOut: [] }, en, 'en')).toBe('1 file, 1.0 MB')
  })

  test('each reason has words of its own, and one this page does not know reads in general words', () => {
    const left = (reason: string, kind: string | null = null, maxBytes: number | null = null, files = 2) => leftOutWords({ reason, kind, maxBytes, files, bytes: 0 }, en, 'en')
    const reasons = [left('unsupported_type', 'picture'), left('unsupported_type', 'video'), left('unsupported_type', 'sound'), left('unsupported_type', 'other'), left('too_large', null, 20 * MB), left('filter_size', null, 5 * MB), ...['filter_type', 'filter_date', 'filter_folder', 'empty_file', 'not_published', 'being_edited', 'too_many_rows', 'blocked', 'export_too_large', 'new_reason'].map((r) => left(r))]
    expect(new Set(reasons).size).toBe(reasons.length)
    expect(reasons).toContain('2 over 20 MB')
    expect(reasons).toContain('2 over your limit of 5.0 MB')
    expect(left('constructor')).toBe(left('new_reason'))
    expect(left('unsupported_type', 'constructor')).toBe(left('unsupported_type', 'other'))
    expect(left('too_large')).toBe('2 that are too large')
    expect(left('empty_file', null, null, 1)).toBe('1 empty file')
    expect(left('too_many_rows', null, null, 1)).toBe('1 list or table with more than 20,000 rows')
  })

  test('what is copied is added up by group, the most files first', () => {
    expect(copiedByGroup(counted())).toEqual([
      { id: 'documents', files: 3000, bytes: 512 * MB },
      { id: 'pdf', files: 880, bytes: GB },
    ])
  })

  test('the page shows the total, what is copied and every reason with its number and size', () => {
    const text = shown()
    for (const words of ['4,000 files, 3.1 GB, 120 left out', '3,880 files will be copied', 'Word and other text documents 3,000 512 MB', 'PDF 880 1.0 GB', '120 files will be left out', '90 pictures of an unknown type 100 MB', '30 over 50 MB 1.5 GB']) expect(text).toContain(words)
    for (const words of ['no longer at the source', 'not known', 'Confluence', 'Until you confirm']) expect(text).not.toContain(words)
  })

  test('a change says what would be marked as gone, and that nothing changes before', () => {
    const text = shown({ first: false, gone: 35, sizeUnknown: 1 })
    expect(text).toContain('35 files that were copied before are not among them.')
    expect(text).toContain('The size of 1 file is not known')
    expect(text).toContain('Until you confirm these numbers, the files here stay as they are')
    expect(shown({ first: false, files: [] })).toContain('Nothing would be copied any more.')
  })

  test('a place that is too large says by how much and what to do', () => {
    const over = (which: 'files' | 'bytes' | 'storage') => shown({ wouldHold: { files: 60_000, bytes: 31 * GB }, limits: { files: 50_000, bytes: 20 * GB, over: which } })
    expect(over('files')).toContain('One source can have 50,000 files here, and this has 60,000. Choose a smaller folder, or leave more out.')
    expect(over('bytes')).toContain('One source can take 20 GB here, and this has 31 GB. Choose a smaller folder')
    expect(over('storage')).toContain('has no room for these files')
  })

  test('why a count stopped names SharePoint, and a folder as the way out', () => {
    const choice = counted().choice
    const words = (code: string) => en(countErrorKey(code, choice), { files: '50,000', system: systemOf(counted().kind)! })
    expect(words('unavailable')).toBe('SharePoint did not answer.')
    expect(words('too_many_files')).toContain('Choose a smaller folder')
    expect(words('place_gone')).toContain('Check in SharePoint')
  })

  test('SRC-12: of Notion the count has no size, and a page that is too large has another place, not a smaller folder', () => {
    const page = { kind: 'notion' as const, choice: { place: { id: 'page/p', kind: 'page' as const, names: ['Handbook'], url: null } } }
    const pages = shown({ ...page, files: [{ attached: false, contentType: 'text/markdown', files: 3, bytes: 0 }], leftOut: [{ reason: 'too_many_rows', kind: null, maxBytes: null, files: 1, bytes: 0 }], sizeUnknown: 3 })
    for (const words of ['Notion gives no size before the files are copied.', '1 list or table with more than 20,000 rows']) expect(pages).toContain(words)
    expect(shown({ ...page, wouldHold: { files: 60_000, bytes: 0 }, limits: { files: 50_000, bytes: 20 * GB, over: 'files' } })).toContain('Choose another place.')
    expect(choiceAgain(page.choice)).toEqual({ place: 'page/p' })
  })

  test('SRC-12: of Google Drive the words name Google Drive, and a shared drive that is too large has smaller folders', () => {
    const drive = { kind: 'google_drive' as const, choice: { place: { id: 'drive/d', kind: 'drive' as const, names: ['Handbook'], url: null } } }
    const docs = shown({ ...drive, files: [{ attached: false, contentType: DOCX, files: 3, bytes: 0 }], leftOut: [{ reason: 'export_too_large', kind: null, maxBytes: null, files: 1, bytes: 0 }], sizeUnknown: 3 })
    for (const words of ['Google Drive gives no size before the files are copied.', '1 Google file over 10 MB']) expect(docs).toContain(words)
    // beside files with a size, the ones without have none, and not "0 B"
    const both = shown({ ...drive, files: [{ attached: false, contentType: DOCX, files: 3, bytes: 0 }, { attached: false, contentType: 'application/pdf', files: 2, bytes: MB }], leftOut: [], sizeUnknown: 3 })
    for (const words of ['Word and other text documents 3 –', 'PDF 2 1.0 MB', 'The sizes of 3 files are not known']) expect(both).toContain(words)
    expect(shown({ ...drive, wouldHold: { files: 60_000, bytes: GB }, limits: { files: 50_000, bytes: 20 * GB, over: 'files' } })).toContain('Choose a smaller folder, or leave more out.')
    expect(en(countErrorKey('too_many_files', drive.choice), { files: '50,000' })).toContain('Choose a smaller folder')
  })

  test('SRC-10: a source of a relay that is too large is made smaller in the relay\'s own file', () => {
    const source = { kind: 'relay' as const, name: 'Plans', choice: { place: { id: 'plans', kind: 'source' as const, names: ['Plans'], url: null } } }
    const over = (what: 'files' | 'bytes') => shown({ ...source, wouldHold: { files: 60_000, bytes: 30 * GB }, limits: { files: 50_000, bytes: 20 * GB, over: what } })
    for (const what of ['files', 'bytes'] as const) {
      expect(over(what)).toMatch(/relay/)
      expect(over(what)).not.toContain('Choose a smaller folder')
    }
    expect(shown({ ...source, files: [{ attached: false, contentType: 'text/html', files: 3, bytes: 0 }], leftOut: [], sizeUnknown: 3 })).toContain('Plans gives no size before the files are copied.')
  })

  test('SRC-14: a list or the pages of a site have no size before they are read, and nothing smaller to choose in them', () => {
    const pages = { choice: { place: { id: 'pages/s', kind: 'pages' as const, names: ['Handbook', 'Site pages'], url: null } }, files: [{ attached: false, contentType: 'text/html', files: 40, bytes: 0 }], leftOut: [{ reason: 'not_published', kind: null, maxBytes: null, files: 2, bytes: 0 }], sizeUnknown: 40 }
    const text = shown(pages)
    for (const words of ['42 files, 2 left out', '40 files will be copied', 'Plain text, Markdown and HTML 40 –', '2 that were never published', 'SharePoint gives no size before the files are copied.']) expect(text).toContain(words)
    expect(text).not.toContain('0 B')
    expect(text).not.toContain('none of these sizes')
    expect(shown({ ...pages, leftOut: [], files: [{ ...pages.files[0]!, files: 1 }], sizeUnknown: 1 })).toMatch(/^1 file 1 file will be copied/)
    const tooLong = shown({ ...pages, files: [], leftOut: [{ reason: 'too_many_rows', kind: null, maxBytes: null, files: 1, bytes: 0 }], sizeUnknown: 0 })
    expect(tooLong).toMatch(/^1 file, 1 left out 0 files will be copied There is nothing to copy now\./)
    expect(tooLong).toContain('1 list or table with more than 20,000 rows')
    const over = (which: 'files' | 'bytes') => shown({ ...pages, wouldHold: { files: 60_000, bytes: 31 * GB }, limits: { files: 50_000, bytes: 20 * GB, over: which } })
    expect(over('files')).toContain('One source can have 50,000 files here, and this has 60,000. Choose another place.')
    expect(over('bytes')).toContain('One source can take 20 GB here, and this has 31 GB. Choose another place.')
    expect(en(countErrorKey('too_many_files', pages.choice), { files: '50,000' })).toBe('There are far more than the 50,000 files that one source can have. Choose another place.')
  })

  test('the same place is counted again by its id', () => {
    expect(choiceAgain(counted().choice)).toEqual({ place: 'library/s/d' })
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
    ({ id: '00000000-0000-4000-8000-000000000d01', projectId: null, shared: false, sharedWith: null, kind: 'sharepoint', name: 'Handbook', state, fileCount: 0, withdrawnCount: 0, lastFullRunAt: null, createdBy: null, connectionName: 'Contoso', connectionAt: null, deleteAfterDays: null, originals: 'copied', size: null, filterable: true, createdAt: new Date(NOW).toISOString(), updatedAt: new Date(NOW).toISOString(), ...more, sync: { everyMinutes: 60, nextAt: null, syncedAt: null, waitUntil: null, failedRuns: 0, notCopied: 0, withdrawal: null, run: r } }) as ConnectedSource
  const none = () => undefined
  const row = (s: ConnectedSource, overrides: Partial<KnowledgeSourceRowProps> = {}) =>
    render(
      <KnowledgeSourceRow source={s} now={NOW} locale="en" canManage canDecide canConnect orgId="00000000-0000-4000-8000-000000000b01" client={{ call: (async () => { throw new Error('not asked') }) as never }} busy={false} problem={null} confirming={false} notCopied={null} onSync={none} onEvery={none} onAskWithdraw={none} onCancelWithdraw={none} onAnswer={none} onToggleNotCopied={none} onMoreNotCopied={none} onReadNotCopied={none} onRetry={none} onRemove={none} onChange={none} onReview={none} onReaders={none} {...overrides} />,
    )
  const ended = (state: string, errorCode: string | null = null) => run(state, { finishedAt: new Date(NOW).toISOString(), errorCode })

  test('counting, counted and nobody answered are told apart from a sync, and from a new source', () => {
    expect([run('counting'), run('counted'), ended('failed', 'unauthorized')].map((r) => phaseOf(source('preview', r), NOW))).toEqual(['counting', 'counted', 'countFailed'])
    expect([run('counting'), run('counted'), run('listing'), ended('stopped', 'count_over')].map((r) => phaseOf(source('active', r), NOW))).toEqual(['counting', 'changeCounted', 'listing', 'synced'])
    for (const phase of ['counting', 'counted', 'countFailed', 'changeCounted'] as const) expect(en(phaseWords(phase).key)).not.toBe(phaseWords(phase).key)
    expect([run('counting'), run('counted'), run('copying'), ended('done')].map((r) => isCounting(source('active', r)))).toEqual([true, true, false, false])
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

  test('while its files are counted, or the numbers wait, nothing syncs it, and the numbers open', () => {
    for (const state of ['counting', 'counted']) {
      const html = row(source('active', run(state), { fileCount: 40 }))
      expect(html).toContain('data-knowledge-review')
      expect(html).not.toContain('data-knowledge-change')
      expect(html).toMatch(/aria-disabled="true"[^>]*data-knowledge-sync-now/)
      expect(textOf(html)).toContain(state === 'counted' ? '1,200 files were found. Everything stays as it is until you look at the numbers and confirm them.' : '1,200 files found so far. Until someone confirms the numbers, everything stays as it is.')
    }
  })

  test('people who may not choose read who does, without a button', () => {
    const html = row(source('active', run('counted')), { canConnect: false, canManage: false, canDecide: false })
    expect(textOf(html)).toContain('Everything stays as it is until an Owner or Admin of the organisation confirms them.')
    expect(html).not.toContain('<button')
  })

  test('what is copied can be changed in SharePoint; not while it syncs or is paused, and not without its connection', () => {
    expect(row(source('active', ended('done')))).toContain('data-knowledge-change')
    for (const s of [source('active', run('copying')), source('connection_paused', ended('done'))]) expect(row(s)).toMatch(/aria-disabled="true"[^>]*data-knowledge-change/)
    expect(row(source('active', ended('done')), { canConnect: false })).not.toContain('data-knowledge-change')
    expect(row(source('disconnected', ended('done')))).not.toContain('data-knowledge-change')
    // of Confluence, a list and the pages of a site nothing is left out
    expect(row(source('active', ended('done'), { filterable: false }))).not.toContain('data-knowledge-change')
  })
})

describe('the sentence of a refused call', () => {
  const at = (error: unknown) => {
    const problem = chooseProblem(error)
    return [problem.about ?? (problem.stale ? 'stale' : null), en(problem.key, problem.values)]
  }

  test('each says what to do, and the part of the dialog it is about', () => {
    expect(at(refused('conflict', { reason: 'count_changed' }))[0]).toBe('stale')
    expect(at(refused('conflict', { reason: 'sync_open' }))[1]).toContain('being synced right now')
    expect(at(refused('conflict', { reason: 'kind_not_supported' }))[1]).toBe('Nothing can be chosen from this connection.')
    expect(at(refused('conflict', { reason: 'connection_failed', problem: 'credential_expired' }))[1]).toContain('has ended')
    expect(at(refused('validation_failed', [{ path: 'choice.place', message: 'x', reason: 'no_access' }], 400))).toEqual(['place', 'This place is not there any more, or the connection may not read it.'])
    expect(at(refused('validation_failed', [{ path: 'filters.leaveOut.3', message: 'is not a folder of this place' }], 400))).toEqual(['leaveOut', 'One of the folders you left out is not in this place. Take it out of the list, then try again.'])
    expect(at(refused('limit_reached', { limit: 'knowledge_connection_places', max: 100 }, 422))[1]).toContain(`This connection has ${KNOWLEDGE_CONNECTION_LIMITS.places} sites`)
  })

  test('an address that is not one of a site stands at its field', () => {
    for (const issue of [{ path: 'places.0', reason: 'place_invalid' }, { path: 'places.0', reason: 'address_invalid' }, { path: 'body.address', message: 'too long' }]) expect(at(refused('validation_failed', [issue], 400))).toEqual(['address', 'This is not the address of a SharePoint site.'])
    expect(at(refused('validation_failed', [null, 'x'], 400))[0]).toBeNull()
  })
})
