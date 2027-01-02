/**
 * JSY-5: the part "Before Nexgile" of the History tab, the form that takes entries over and the dialog's rows of a
 * table, drawn without a page: who sees what, the sentences of an entry, what a proposal needs, and what is said when
 * something is refused.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { PAST_VERSION_ROW_PROBLEMS, PlatformApiError, type AgentJob, type PastVersion, type PastVersionList, type PastVersionTable, type PastVersionTableRow } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { DOC, ORG } from '../../versions/__tests__/fixtures'
import { draftFault, draftOf, EMPTY_DRAFT, factsOf, factWords, isProofUrl, originWords, pastVersionProblem, problemPlace, readingWords, tooNewWords } from '../model'
import { PastVersionItem, PastVersionsView } from '../PastVersions'
import { isTable, ROW_PROBLEM_KEYS, ROWS_SHOWN, TableRows } from '../TableDialog'
import { FactFields, Proposal } from '../TakeOverDialog'

const FILE = '00000000-0000-4000-8000-0000000000f1'
let n = 0
const entry = (over: Partial<PastVersion> = {}): PastVersion => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  documentId: DOC,
  state: 'taken_over',
  origin: 'source',
  version: '2.0',
  datedOn: null,
  author: null,
  approvedBy: 'K. Weber',
  approvedOn: '2023-03-12',
  meaning: null,
  datedAt: null,
  quote: null,
  sourceName: 'SharePoint',
  proof: { fileId: null, fileVersion: null, fileName: null, sha256: null, removedAt: null, url: 'https://finance.example.test/refunds.docx' },
  namesLeftOut: false,
  takenOverBy: null,
  takenOverByName: 'Ana Lima',
  takenOverAt: '2026-05-04T10:00:00.000Z',
  ...over,
})
const proof = { fileId: FILE, fileVersion: 3, fileName: 'Minutes.docx', sha256: 'ab'.repeat(32), removedAt: null, url: null }
const ready = { ready: true, reason: null, canFix: true, connection: null } as never
const manage = (over: Record<string, unknown> = {}): NonNullable<PastVersionList['manage']> => ({ enabled: true, agent: { enabled: true, readiness: ready, job: null }, sourceKinds: [], ...over }) as never
const view = (data: Partial<PastVersionList>) =>
  render(createElement(PastVersionsView, { orgId: ORG, data: { items: [], proposed: [], madeOn: '2026-05-04', manage: null, ...data }, problem: null, onRetry: () => {}, onOpen: () => {}, onRemove: () => {} }))
const day = (ymd: string) => ymd
const none = { version: null, datedOn: null, author: null, approvedBy: null, approvedOn: null, meaning: null }

describe('an entry', () => {
  test("the issue's sentence: where it comes from, and what the original says", () => {
    const html = render(createElement(PastVersionItem, { orgId: ORG, entry: entry() }))
    expect(textOf(html)).toContain('Taken over from SharePoint on May 4, 2026. Approved by K. Weber on Mar 12, 2023, as written in the document.')
    expect(textOf(html)).toContain('Taken over by')
    expect(html).toContain('href="https://finance.example.test/refunds.docx"')
    expect(html).toContain('rel="noopener noreferrer nofollow"')
    // it cannot be opened, compared or restored as a version can
    expect(html).not.toMatch(/data-history-(open|compare|rename)|data-past-version-remove/)
  })

  test('what a person corrected is their word, and the entry names it', () => {
    const html = render(createElement(PastVersionItem, { orgId: ORG, entry: entry({ origin: 'file', sourceName: null, proof, corrected: ['datedOn', 'approvedBy'] }) }))
    expect(textOf(html)).toContain('Approved by K. Weber on Mar 12, 2023, as a person wrote it down.')
    expect(textOf(html)).toContain('Not as in the original, corrected by the person who took it over: Day it was made, Approved by.')
    expect(textOf(html)).not.toContain('as written in the document')
    // a corrected version leaves the approval the original's
    expect(textOf(render(createElement(PastVersionItem, { orgId: ORG, entry: entry({ corrected: ['version'] }) })))).toContain('as written in the document.')
  })

  test('its proof is a version of a file with its sum; the words of the original stand as a quote', () => {
    const html = render(createElement(PastVersionItem, { orgId: ORG, entry: entry({ origin: 'file', sourceName: null, proof, quote: 'Head of Quality | <b>K. Weber</b>' }), onRemove: () => {} }))
    expect(html).toContain(`href="/api/v1/orgs/${ORG}/knowledge/${FILE}/versions/3/download"`)
    expect(textOf(html)).toContain('Taken over from the file Minutes.docx on May 4, 2026.')
    expect(textOf(html)).toContain('Minutes.docx, version 3')
    expect(html).toContain('ab'.repeat(32))
    expect(html).toContain('&lt;b&gt;K. Weber')
    expect(html).toContain('aria-label="Remove Version 2.0 from the earlier history"')
  })

  test('a proof whose text alone is kept opens at its source; one the reader may not open has no link', () => {
    const shown = (over: Partial<PastVersion['proof']>) => render(createElement(PastVersionItem, { orgId: ORG, entry: entry({ origin: 'person', sourceName: null, proof: { ...proof, ...over } }) }))
    const away = shown({ atSource: { url: 'https://finance.example.test/minutes', source: { name: 'Finance', kind: 'sharepoint' }, email: null } })
    expect(away).toContain('href="https://finance.example.test/minutes"')
    expect(textOf(away)).toContain('Open in SharePoint')
    for (const html of [away, shown({ fileName: null })]) expect(html).not.toContain('/download')
  })

  test('every combination of what an original can say is a sentence, also without the names', () => {
    const keys = (over: Partial<PastVersion>) => factWords({ ...none, origin: 'file', namesLeftOut: false, ...over }, day).map((w) => w.key.replace('specs.pastVersions.entry.', ''))
    expect(keys({ author: 'A', datedOn: '2023-01-01', approvedBy: 'B', approvedOn: '2023-01-02', meaning: 'C' })).toEqual(['writtenByOn', 'approvedByOn', 'meaning'])
    expect(keys({ author: 'A' })).toEqual(['writtenBy'])
    expect(keys({ datedOn: '2023-01-01', approvedBy: 'B' })).toEqual(['writtenOn', 'approvedBy'])
    expect(keys({ approvedOn: '2023-01-02', namesLeftOut: true })).toEqual(['approvedOn', 'namesLeftOut'])
    expect(keys({ origin: 'table', approvedBy: 'B', approvedOn: '2023-01-02' })).toEqual(['approvedByOnTable'])
    expect(keys({ origin: 'table', approvedBy: 'B' })).toEqual(['approvedByTable'])
    expect(keys({ origin: 'table', approvedOn: '2023-01-02' })).toEqual(['approvedOnTable'])
    // No document says so when a person wrote the entry down
    expect(keys({ origin: 'person', approvedBy: 'B', approvedOn: '2023-01-02' })).toEqual(['approvedByOnHand'])
    expect(keys({ origin: 'person', approvedBy: 'B' })).toEqual(['approvedByHand'])
    expect(keys({ origin: 'person', approvedOn: '2023-01-02' })).toEqual(['approvedOnHand'])
    expect(originWords(entry({ origin: 'person', proof }), day)?.key).toBe('specs.pastVersions.entry.byHand')
    expect(originWords(entry({ origin: 'table', proof }), day)?.key).toBe('specs.pastVersions.entry.fromTable')
    expect(originWords(entry({ state: 'proposed', takenOverAt: null }), day)).toBeNull()
  })
})

describe('the part of the History tab', () => {
  test('a reader sees nothing while there is nothing, and the entries without a button', () => {
    expect(view({})).toBe('')
    const html = view({ items: [entry(), entry({ version: null })] })
    expect(textOf(html)).toContain('Before Nexgile')
    expect(textOf(html)).toContain('These entries are not approvals in Nexgile')
    expect(html.match(/data-past-version="/g)).toHaveLength(2)
    expect(html).not.toMatch(/data-past-versions-open|data-past-version-remove/)
  })

  test('an Admin takes over the first one, and is told what waits', () => {
    expect(textOf(view({ manage: manage() }))).toContain('Take over earlier history')
    const html = view({ manage: manage(), proposed: [entry({ state: 'proposed' }), entry({ state: 'proposed' })] })
    expect(textOf(html)).toContain('2 entries wait for you to check them.')
    expect(textOf(html)).toContain('Check and take over')
  })

  test('with the kill switch off an Admin can still remove an entry, and take over nothing', () => {
    expect(view({ manage: manage({ enabled: false }) })).toBe('')
    const html = view({ manage: manage({ enabled: false }), items: [entry()], proposed: [entry({ state: 'proposed' })] })
    expect(html).toContain('data-past-version-remove')
    expect(html).not.toMatch(/data-past-versions-(open|waiting)/)
  })
})

describe('the form', () => {
  const draft = (over: Partial<typeof EMPTY_DRAFT>) => ({ ...EMPTY_DRAFT, ...over })
  test('what it needs, in the order a person fills it in; the day the document was made here still counts', () => {
    const fault = (over: Partial<typeof EMPTY_DRAFT>) => draftFault(draft(over), '2026-05-04', day)
    expect(fault({ version: '1' })).toMatchObject({ field: 'datedOn', key: 'specs.pastVersions.errors.dayMissing' })
    expect(fault({ approvedBy: 'K. Weber' })).toMatchObject({ field: 'approvedOn' })
    expect(fault({ version: '1', datedOn: '2026-05-05' })).toEqual({ field: 'datedOn', key: 'specs.pastVersions.errors.dayTooNew', values: { day: '2026-05-04' } })
    expect(fault({ version: '1', datedOn: '2026-05-04', approvedOn: '2027-01-01' })).toMatchObject({ field: 'approvedOn' })
    expect(fault({ datedOn: '2023-01-01', meaning: 'x' })).toMatchObject({ field: 'version', key: 'specs.pastVersions.errors.nothingSaid' })
    expect(fault({ version: '1', datedOn: '2026-05-04' })).toBeNull()
    expect(fault({ approvedOn: '2023-01-01' })).toBeNull()
  })

  test('an entry and its fields say the same, and spaces are nothing', () => {
    const facts = { ...none, version: '2.0', approvedOn: '2023-03-12' }
    expect(factsOf(draftOf(facts))).toEqual(facts)
    expect(factsOf(draft({ author: '  ', version: ' 1 ' }))).toEqual({ ...none, version: '1' })
  })

  test('a proof is an https address without a sign-in', () => {
    expect(['https://wiki.example.test/a?b=1', ' https://wiki.example.test ', 'http://wiki.example.test', 'https://me:pw@wiki.example.test', 'javascript:alert(1)', 'wiki'].map(isProofUrl)).toEqual([true, true, false, false, false, false])
  })

  test('a day has a calendar that ends on the day the document was made here, and a fault is read out with its field', () => {
    const html = render(createElement(FactFields, { draft: EMPTY_DRAFT, madeOn: '2026-05-04', fault: { field: 'approvedOn', words: 'Enter the day.' }, disabled: false, change: () => {} }))
    expect(html.match(/type="date"[^>]*/g)).toHaveLength(2)
    expect(html.match(/max="2026-05-04"/g)).toHaveLength(2)
    expect(html).toMatch(/aria-invalid="true"[^>]*data-past-field="approvedOn"/)
    expect(textOf(html)).toContain('Enter the day.')
  })
})

describe('an entry that waits', () => {
  const shown = (over: Partial<PastVersion>, open = false) => {
    const e = entry({ state: 'proposed', origin: 'file', takenOverAt: null, takenOverByName: null, proof, ...over })
    const incomplete = draftFault(draftOf(e), '2026-05-04', day)
    return render(createElement(Proposal, { entry: e, draft: draftOf(e), open, fault: null, incomplete, busy: false, madeOn: '2026-05-04', problem: null, onOpen: () => {}, onChange: () => {}, onTake: () => {}, onDiscard: () => {} }))
  }
  test('as it was read it can be taken over, corrected or discarded', () => {
    const html = shown({ quote: 'K. Weber, 12 March 2023' })
    expect(textOf(html)).toContain('Approved by K. Weber on Mar 12, 2023')
    expect(textOf(html)).toContain('K. Weber, 12 March 2023')
    for (const button of ['take', 'correct', 'discard']) expect(html).toContain(`data-past-proposal-${button}`)
  })
  test('says which file it is from: two files can each have a version 1', () => {
    expect(textOf(shown({ sourceName: null }))).toContain('From the file Minutes.docx, version 3.')
    // of a connected source there is the place, and the original to look at
    const listed = shown({ origin: 'source', sourceName: 'Shop handbook', proof: { ...proof, fileId: null, fileVersion: null, fileName: null, sha256: null, url: 'https://wiki.example.test/pages/7' } })
    expect(textOf(listed)).toContain('From Shop handbook. Open the original')
    expect(listed).toContain('href="https://wiki.example.test/pages/7"')
    // while its fields are open too
    expect(textOf(shown({ sourceName: null }, true))).toContain('From the file Minutes.docx, version 3.')
    // who may not read the file is not told its name
    expect(shown({ proof: { ...proof, fileName: null } })).not.toContain('data-past-proposal-from')
  })
  test('without a day it says so, and cannot be taken over before somebody opens its fields', () => {
    const html = shown({ approvedOn: null })
    expect(textOf(html)).toContain('Enter the day of the version or of its approval.')
    expect(html).not.toContain('data-past-proposal-take')
    expect(shown({ approvedOn: null }, true)).toContain('data-past-proposal-take')
  })
})

describe('what is said', () => {
  test('after the agent read a file', () => {
    const job = (over: Partial<AgentJob>) => manage({ agent: { enabled: true, readiness: ready, job: { status: 'succeeded', errorCode: null, suggestionCount: 0, ...over } } })
    const words = (over: Partial<AgentJob>, proposed = 0) => readingWords({ proposed: Array.from({ length: proposed }, () => entry()), manage: job(over) })
    expect(readingWords({ proposed: [], manage: manage() })).toBeNull()
    expect(words({ status: 'running' })).toBeNull()
    expect(words({})?.key).toBe('specs.pastVersions.agent.nothing')
    expect(words({ suggestionCount: 3 }, 3)).toEqual({ key: 'specs.pastVersions.agent.found', values: { count: 3 } })
    // all of them were decided since
    expect(words({ suggestionCount: 3 })).toBeNull()
    expect(words({ status: 'failed', errorCode: 'no_verdict' })?.key).toBe('specs.pastVersions.agent.noAnswer')
    expect(words({ status: 'failed', errorCode: 'time_limit' })?.key).toStartWith('specs.agent.')
  })

  test('versions of the file that are later than the document are named, as long as the reading is', () => {
    const words = (counts: Record<string, number>, suggestionCount = 2, proposed = 2) =>
      tooNewWords({ proposed: Array.from({ length: proposed }, () => entry()), manage: manage({ agent: { enabled: true, readiness: ready, job: { status: 'succeeded', errorCode: null, suggestionCount, result: { kind: 'read_past_versions', counts } } as never } }) })
    expect(words({ too_new: 1 })).toEqual({ key: 'specs.pastVersions.agent.tooNew', values: { count: 1 } })
    // the only versions of the file are too late: then this is all there is to say
    expect(en('specs.pastVersions.agent.tooNew', words({ too_new: 3 }, 0, 0)?.values)).toBe('3 versions were left out: their day is after this document was made in Nexgile.')
    expect(words({ too_new: 0 })).toBeNull()
    expect(words({ too_new: 1 }, 2, 0)).toBeNull()
  })

  test('each refusal has its own words', () => {
    const problem = (code: string, details?: Record<string, unknown>, status = 422) => pastVersionProblem(new PlatformApiError({ code: code as never, message: 'x', status, ...(details ? { details } : {}) } as never)).key
    expect(problem('past_version_refused', { problem: 'day_too_new' })).toBe('specs.pastVersions.errors.tooNew')
    expect(problem('past_version_refused', { problem: 'something new' })).toBe('specs.pastVersions.errors.refused')
    expect(problem('limit_reached', { limit: 'past_versions_per_document' })).toBe('specs.pastVersions.errors.tooMany')
    expect(problem('unavailable', undefined, 503)).toBe('specs.project.errors.unavailable')
    // SRC-11: a table that stays in its document system
    expect(problem('unavailable', { reason: 'source_unavailable' }, 503)).toBe('specs.pastVersions.errors.originalAway')
    expect(problem('conflict', { reason: 'source_changed' }, 409)).toBe('specs.pastVersions.errors.originalChanged')
  })

  test('a refusal stands at its entry, and above the list when the entry went meanwhile', () => {
    const still = [entry({ state: 'proposed' })]
    expect(problemPlace(still[0]!.id, still)).toBe(still[0]!.id)
    expect(problemPlace(still[0]!.id, [])).toBe('list')
    for (const place of ['list', 'agent', 'source', 'hand']) expect(problemPlace(place, [])).toBe(place)
  })
})

describe('a table', () => {
  const row = (over: Partial<PastVersionTableRow>): PastVersionTableRow => ({ ...none, row: 2, document: 'tech', documentId: DOC, documentTitle: 'Tech', state: 'new', problem: null, column: null, ...over })
  const table = (rows: PastVersionTableRow[], ignored: string[] = []): PastVersionTable => ({
    sha256: 'ab'.repeat(32),
    columns: ['document', 'date'],
    ignored,
    rows,
    counts: { new: rows.filter((r) => r.state === 'new').length, already: rows.filter((r) => r.state === 'already').length, problem: rows.filter((r) => r.state === 'problem').length, documents: 1 },
    taken: 0,
  })
  test('the rows it takes, those it leaves out with the reason, those that are there, and the columns nobody reads', () => {
    const html = render(createElement(TableRows, { table: table([row({ version: '1.0', datedOn: '2022-01-02' }), row({ row: 3, state: 'problem', problem: 'day_unreadable', column: 'Date' }), row({ row: 4, document: '', documentId: null, documentTitle: null, state: 'problem', problem: 'document_missing' }), row({ row: 5, state: 'already' })], ['Cost centre']) }))
    const text = textOf(html)
    expect(text).toContain('This column is not used: Cost centre.')
    expect(text).toContain('Row 3, tech: the day in "Date" can\'t be read')
    expect(text).toContain('Row 4, no document: it names no document.')
    expect(text).toContain('1 row is in the earlier history already.')
    expect(text).toContain('Version 1.0 · Made on Jan 2, 2022.')
  })
  test('a long table shows its first hundred rows and how many more there are', () => {
    const html = render(createElement(TableRows, { table: table(Array.from({ length: ROWS_SHOWN + 5 }, (_, i) => row({ row: i + 2, version: `${i}`, datedOn: '2022-01-02' }))) }))
    expect(html.match(/data-past-table-new=/g)).toHaveLength(ROWS_SHOWN)
    expect(textOf(html)).toContain('And 5 more rows.')
  })
  test('the files to choose from: CSV, Excel, and what does not say what it is', () => {
    const files = ['history.csv', 'History.XLSX', 'history.xlsm', 'export.tsv', 'list.txt', 'History of 2019', 'history.2019', 'Refund rules.docx', 'scan.pdf', 'photo.jpeg', 'old.xls']
    expect(files.filter((name) => isTable({ name }))).toEqual(['history.csv', 'History.XLSX', 'history.xlsm', 'export.tsv', 'list.txt', 'History of 2019'])
  })
  test('every problem a row can have has its words', () => {
    expect(Object.keys(ROW_PROBLEM_KEYS).toSorted()).toEqual([...PAST_VERSION_ROW_PROBLEMS].toSorted())
  })
})
