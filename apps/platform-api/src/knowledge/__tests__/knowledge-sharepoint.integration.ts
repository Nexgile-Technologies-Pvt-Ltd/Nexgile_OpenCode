/**
 * SRC-3.1 (#898) against PostgreSQL and the made-up Microsoft (`test/fakes/fake-graph.ts`), over HTTP: the SharePoint
 * connector in the sync, with a connection as SRC-2 stores one and sources chosen as a person chooses them.
 *
 * - A library of nested folders and many pages: each file is read once, in its folder, with its link and who changed it.
 * - One folder of a library; a person's OneDrive for work; what can be chosen, and what cannot.
 * - Published versions: a file that was never published, one with a newer draft, one checked out.
 * - What is left out, with its reason: types, sizes, notebooks, shortcuts. Odd names. Files as large as we take.
 * - Moved, renamed and removed files and folders, and a file that changes or goes between the list and its reading.
 * - Errors: a refused sign-in, a site that was closed, one file kept back, a library that is gone, a server error. Each is a
 *   state of the connection or a reason with words, and nothing is withdrawn for it.
 * - The token goes to Microsoft Graph only, and no name, address or marker is in a log line.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { FakeLibrary } from '../../../test/fakes/fake-graph.ts'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { removeConnection, updateConnection } from '../connections/service.ts'
import { listNotCopied } from '../sources.ts'
import { mapConnectionWords } from '../states/store.ts'
import { APP, at, chosen, closeGraphWorld, connect, connection, connections, connectionId, freshGraph, graph, graphDeps, library, librarySource, listed, openGraphWorld, placesIn, SECRET, served, server, sharepoint, site } from './graph-world.ts'
import { A, B, clearSources, connected, converted, drain, files, log, MANY, nextJob, P, runJob, start, sync, w } from './sync-world.ts'

setDefaultTimeout(60_000)

beforeAll(() => openGraphWorld('kshare'), 120_000)
afterAll(closeGraphWorld)
beforeEach(async () => {
  await clearSources()
  await freshGraph()
})
afterEach(() => server.clearFaults())

const o = () => ({ deps: graphDeps(), options: MANY })
/** The source's next run, an hour later. */
async function again(id: string) {
  await converted(id)
  w.clock.now += 3_600_000
  server.forget()
  return (await sync(id, o())).run
}
const notCopied = async (id: string) => (await w.t.db.withOrg(A, (tx) => listNotCopied(tx, id, { limit: 100 }))).items.map((i) => `${[...i.folderPath, i.name].join('/')}: ${i.reason}`).sort()

/** `HR/Pay/Bands.md` of each file that is current, or with a `-` before it when it is no longer at the source. */
async function places(sourceId: string): Promise<string[]> {
  const rows = (await w.t.admin`
    with recursive up as (
      select f.id as file, f.name::text as path, f.folder_id as next, f.source_state from knowledge_files f where f.source_id = ${sourceId} and f.status <> 'deleted'
      union all select up.file, d.name || '/' || up.path, d.parent_id, up.source_state from up join knowledge_folders d on d.id = up.next
    )
    select path, source_state from up where next is null`) as Array<{ path: string; source_state: string }>
  return rows.map((r) => `${r.source_state === 'withdrawn' ? '-' : ''}${r.path}`).sort()
}
/** What is stored of a file: the text of its current version, its version at the source, and who made it when. */
async function stored(sourceId: string, name: string) {
  const [row] = (await w.t.admin`
    select v.object_id as object, v.version, v.source_version as at, v.source_modified_by as by, v.source_modified_at as changed, v.size_bytes::int as size
    from knowledge_files f join knowledge_versions v on v.file_id = f.id and v.version = f.current_version where f.source_id = ${sourceId} and f.name = ${name} and f.status <> 'deleted'`) as Array<{ object: string; version: number; at: string; by: string | null; changed: Date | null; size: number }>
  return { ...row!, text: await new Response(await w.deps.objects.read(A, row!.object)).text() }
}

describe('a library', () => {
  test('nested folders and pages of 200: every file is read once and is in its folder, with its link, its date and who changed it', async () => {
    const mia = graph.person('Mia Member', 'mia@fabrikam.test')
    library.fill({ files: 900, perFolder: 12, levels: 5 })
    library.addFile('HR/Pay/2026/Bands.md', '# Bands', { by: mia })
    const id = await librarySource()
    server.forget()
    const { run } = await sync(id, o())
    expect(run).toMatchObject({ kind: 'full', state: 'done', listed: 901, added: 901, left_out: 0, failed: 0 })
    expect(listed()).toBeGreaterThan(4)
    const asked = server.seen.filter((s) => /\/items\/[^/?]+\?/.test(s.path)).map((s) => s.path)
    expect([asked.length, new Set(asked).size, served().length]).toEqual([901, 901, 901])
    const here = await places(id)
    expect([here.length, new Set(here).size]).toEqual([901, 901])
    expect(here).toContain('HR/Pay/2026/Bands.md')
    expect(here.filter((p) => p.split('/').length === 6).length).toBeGreaterThan(100)
    const bands = await stored(id, 'Bands.md')
    expect(bands).toMatchObject({ text: '# Bands', by: 'Mia Member', version: 1 })
    expect(bands.changed).toBeInstanceOf(Date)
    const [link] = (await w.t.admin`select source_url as url from knowledge_files where source_id = ${id} and name = 'Bands.md'`) as Array<{ url: string }>
    expect(link!.url).toBe('https://fabrikam.sharepoint.com/sites/handbook/Documents/HR/Pay/2026/Bands.md')
    // the token goes to Graph only
    expect(new Set(server.seen.filter((s) => s.host !== 'graph.microsoft.com').map((s) => s.signIn))).toEqual(new Set(['none']))
    expect(new Set(server.seen.map((s) => s.userAgent.split('/')[0]))).toEqual(new Set(['ISV|Nexgile|Specs']))
    expect(await again(id)).toMatchObject({ kind: 'changes', state: 'done', listed: 0, added: 0 })
    expect([listed(), served().length]).toEqual([1, 0])
  })

  test('one folder of it: the files below it alone, from its own folders on', async () => {
    library.addFile('HR/Pay/Bands.md', 'bands')
    library.addFile('HR/Pay/2026/New.md', 'new')
    library.addFile('HR/Leave.md', 'leave')
    library.addFile('Top.md', 'top')
    const pay = await chosen(library, 'HR/Pay')
    expect(pay).toMatchObject({ topFolder: library.idOf('HR/Pay'), names: ['Handbook', 'Documents', 'HR', 'Pay'], url: 'https://fabrikam.sharepoint.com/sites/handbook/Documents/HR/Pay' })
    const id = await librarySource(library, 'HR/Pay')
    expect((await sync(id, o())).run).toMatchObject({ state: 'done', listed: 2, added: 2 })
    expect(await places(id)).toEqual(['2026/New.md', 'Bands.md'])
    library.addFile('HR/Pay/Later.md', 'later')
    library.addFile('Other.md', 'other')
    expect(await again(id)).toMatchObject({ kind: 'changes', listed: 1, added: 1 })
    expect(served()).toHaveLength(1)
  })

  test('a PDF that we published there (SRC-17) is not copied back, also not when it changes; the files beside it are', async () => {
    library.addFile('Specs/Pay - Requirements.pdf', '%PDF-1.7 ours')
    library.addFile('Specs/Notes.md', 'notes')
    const ours = library.idOf('Specs/Pay - Requirements.pdf')
    await w.t.admin`insert into published_pages (id, org_id, system, external_id, title) values (${Bun.randomUUIDv7()}, ${A}, ${`sharepoint:${library.id}`}, ${ours}, 'Pay - Requirements.pdf')`
    const id = await librarySource()
    expect((await sync(id, o())).run).toMatchObject({ state: 'done', listed: 1, added: 1, left_out: 0 })
    expect(await places(id)).toEqual(['Specs/Notes.md'])
    library.change('Specs/Pay - Requirements.pdf', '%PDF-1.7 ours, version 2')
    library.change('Specs/Notes.md', 'notes 2')
    expect(await again(id)).toMatchObject({ kind: 'changes', state: 'done', listed: 1, withdrawn: 0 })
    expect(await places(id)).toEqual(['Specs/Notes.md'])
    expect(await notCopied(id)).toEqual([])
  })

  test('a person’s OneDrive for work', async () => {
    const mine = graph.site('/personal/mia_fabrikam_test', 'Mia Member')
    mine.grant(APP, 'read')
    const drive = mine.library('OneDrive')
    drive.addFile('Rules/Refunds.md', 'refunds')
    await connect([mine])
    const id = await librarySource(drive, 'Rules')
    expect((await sync(id, o())).run).toMatchObject({ state: 'done', added: 1 })
    expect((await stored(id, 'Refunds.md')).text).toBe('refunds')
    expect(served()[0]!.host).toBe('fabrikam-my.sharepoint.com')
  })

  test('names with #, %, quotes, emoji and 255 characters, and two that differ in what a file here may not have', async () => {
    const long = `${'Ü'.repeat(251)}.md`
    const names = ['#1 – 100% sure.md', 'a%20b.md', "O'Neil & Söhne (v2).md", '📈 Zahlen 🇩🇪.md', '+plus=equals;semi,comma.md', ' leading and trailing .md', long]
    for (const name of names) library.addFile(`R&D #1/50% off/${name}`, `text of ${name}`)
    const id = await librarySource(library, 'R&D #1')
    expect((await sync(id, o())).run).toMatchObject({ state: 'done', added: names.length, failed: 0 })
    expect(await places(id)).toEqual(names.map((n) => `50% off/${n.trim()}`).sort())
    for (const name of names) expect((await stored(id, name.trim())).text).toBe(`text of ${name}`)
    const links = (await w.t.admin`select source_url as url from knowledge_files where source_id = ${id}`) as Array<{ url: string }>
    expect(links.map((l) => decodeURIComponent(new URL(l.url).pathname.split('/').at(-1)!)).sort()).toEqual([...names].sort())
  })

  test('a file larger than an answer may be is handed on as it comes', async () => {
    const line = `${'x'.repeat(99)}\n`
    library.addFile('Long.txt', { bytes: () => new TextEncoder().encode(line.repeat(180_000)) })
    const id = await librarySource()
    expect((await sync(id, o())).run).toMatchObject({ state: 'done', added: 1, bytes: 18_000_000 })
    const long = await stored(id, 'Long.txt')
    expect([long.size, long.text.length, long.text.endsWith(line)]).toEqual([18_000_000, 18_000_000, true])
  })
})

describe('published versions', () => {
  let drafts: FakeLibrary
  beforeEach(() => {
    drafts = site.library('Policies', { drafts: true })
  })

  test('a file that was never published is left out; one with a newer draft is read as it was published', async () => {
    const ada = graph.person('Ada Author', 'ada@fabrikam.test')
    const eve = graph.person('Eve Editor', 'eve@fabrikam.test')
    drafts.addFile('Refunds.md', 'published', { by: ada })
    drafts.addFile('New.md', 'nobody may see this', { published: false })
    drafts.addFile('Plain.md', 'plain')
    w.clock.now += 60_000
    const madeAt = w.clock.now - 60_000
    drafts.change('Refunds.md', 'a draft', eve)
    drafts.change('Refunds.md', 'a later draft', eve)
    const id = await librarySource(drafts)
    expect((await sync(id, o())).run).toMatchObject({ state: 'done', listed: 3, added: 2, left_out: 1 })
    expect(await notCopied(id)).toEqual(['New.md: not_published'])
    const refunds = await stored(id, 'Refunds.md')
    expect(refunds).toMatchObject({ text: 'published', at: 'published:1.0', by: 'Ada Author' })
    expect(Math.abs(refunds.changed!.getTime() - madeAt)).toBeLessThan(1_000)
    expect(served().every((s) => !s.path.includes('nobody'))).toBe(true)

    // another draft is no news, and publishing is
    drafts.change('Refunds.md', 'the third draft', eve)
    expect(await again(id)).toMatchObject({ listed: 1, unchanged: 1, changed: 0 })
    expect(served()).toEqual([])
    drafts.publish('Refunds.md')
    drafts.publish('New.md')
    expect(await again(id)).toMatchObject({ listed: 2, changed: 1, added: 1, left_out: 0 })
    expect(await stored(id, 'Refunds.md')).toMatchObject({ text: 'the third draft', version: 2 })
    expect((await stored(id, 'New.md')).text).toBe('nobody may see this')
    expect(await notCopied(id)).toEqual([])
  })

  test('a file that someone checked out is read as the others see it', async () => {
    const ada = graph.person('Ada Author', 'ada@fabrikam.test')
    drafts.addFile('Out.md', 'one')
    drafts.checkOut('Out.md', ada)
    library.addFile('Also.md', 'also')
    library.checkOut('Also.md', ada)
    for (const from of [drafts, library]) expect((await sync(await librarySource(from), o())).run).toMatchObject({ state: 'done', added: 1, left_out: 0 })
  })

  test('the published version is gone from a library that keeps few: the file is named, not copied as a draft', async () => {
    drafts.addFile('Old.md', 'published')
    drafts.change('Old.md', 'draft')
    const id = await librarySource(drafts)
    server.fail({ path: '/versions', times: Number.POSITIVE_INFINITY }, { kind: 'status', status: 200, body: { value: [{ id: '1.1', lastModifiedDateTime: '2026-01-01T00:00:00Z' }] } })
    expect((await sync(id, o())).run).toMatchObject({ state: 'done', added: 0, left_out: 1 })
    expect(await notCopied(id)).toEqual(['Old.md: not_published'])
  })

  const states = async (sourceId: string) => Object.fromEntries(((await w.t.admin`select name, document_state as state, state_word as word from knowledge_files where source_id = ${sourceId} and status <> 'deleted' order by name`) as Array<{ name: string; state: string; word: string | null }>).map((f) => [f.name, `${f.state} ${f.word ?? '-'}`]))

  test('the approval state: a file that is pending is a draft here, and an approval changes that without its bytes being read (REG-3)', async () => {
    for (const [name, state] of [['Pending.md', 2], ['Rejected.md', 1], ['Approved.md', 0], ['None.md', null]] as const) {
      library.addFile(name, name)
      library.approval(name, state)
    }
    // of a file with a newer draft we hold what was published
    drafts.addFile('Rules.md', 'published')
    drafts.change('Rules.md', 'a draft')
    drafts.approval('Rules.md', 3)
    const id = await librarySource()
    expect((await sync(id, o())).run).toMatchObject({ state: 'done', added: 4 })
    expect(await states(id)).toEqual({ 'Approved.md': 'unknown -', 'None.md': 'unknown -', 'Pending.md': 'draft Pending', 'Rejected.md': 'draft Rejected' })
    const other = await librarySource(drafts)
    await sync(other, o())
    expect(await states(other)).toEqual({ 'Rules.md': 'unknown -' })

    library.approval('Pending.md', 0)
    expect(await again(id)).toMatchObject({ kind: 'changes', listed: 1, changed: 0 })
    // approved, or in a library that asks for no approval: SharePoint has one word for both, so an Admin says what it means
    expect((await states(id))['Pending.md']).toBe('unknown -')
    expect((await stored(id, 'Pending.md')).version).toBe(1)
    await w.t.db.withOrg(A, (tx) => mapConnectionWords(tx, connectionId, { words: [{ word: 'Approved, or needs no approval', meaning: 'valid' }] }))
    expect(await states(id)).toMatchObject({ 'Approved.md': 'valid Approved, or needs no approval', 'None.md': 'unknown -', 'Pending.md': 'valid Approved, or needs no approval', 'Rejected.md': 'draft Rejected' })
    expect(await states(other)).toEqual({ 'Rules.md': 'valid Approved, or needs no approval' })
    // the next run asks for the same, and no news is no news
    expect(await again(id)).toMatchObject({ listed: 0 })
  })

  test('a Microsoft that does not answer with approval states is asked without them, once, and the files have no state', async () => {
    graph.answersListItems = false
    for (const name of ['One.md', 'Two.md', 'Three.md']) library.addFile(name, name)
    const id = await librarySource()
    server.forget()
    expect((await sync(id, o())).run).toMatchObject({ state: 'done', added: 3, failed: 0 })
    expect(await states(id)).toEqual({ 'One.md': 'unknown -', 'Three.md': 'unknown -', 'Two.md': 'unknown -' })
    // with the label (SRC-15) and the state, and with each alone
    const refused = server.seen.filter((s) => s.path.includes('listItem')).length
    expect(refused).toBe(3)
  })

  test("the columns with a file's days (TRC-4): an Admin names them, everything is listed again, and a day that changes there changes here without the bytes being read", async () => {
    const columns = (who: Person, body: unknown, id = connectionId) => w.call(who, 'PUT', `/api/v1/orgs/${A}/knowledge-connections/${id}/validity`, { columns: body })
    const days = async (sourceId: string) => Object.fromEntries(((await w.t.admin`select name, valid_from::text as f, valid_to::text as t from knowledge_files where source_id = ${sourceId} and status <> 'deleted' order by name`) as Array<{ name: string; f: string | null; t: string | null }>).map((r) => [r.name, [r.f, r.t]]))
    // a column with a date holds the midnight of its day at the site, in UTC: here in Vienna, Seattle and Auckland
    library.addFile('Vienna.md', 'five days')
    library.field('Vienna.md', 'Valid_x0020_from', '2026-12-31T23:00:00Z')
    library.field('Vienna.md', 'ValidUntil', '2027-06-29T22:00:00Z')
    library.addFile('Seattle.md', 'two days')
    library.field('Seattle.md', 'Valid_x0020_from', '2027-07-01T07:00:00Z')
    library.addFile('Auckland.md', 'one day')
    library.field('Auckland.md', 'ValidUntil', '2027-12-30T11:00:00Z')
    library.addFile('Backwards.md', 'a mistake there')
    library.field('Backwards.md', 'Valid_x0020_from', '2027-07-01T07:00:00Z')
    library.field('Backwards.md', 'ValidUntil', '2027-06-01T07:00:00Z')
    library.addFile('Words.md', 'no day')
    library.field('Words.md', 'ValidUntil', 'until further notice')
    library.addFile('Plain.md', 'no columns')
    const id = await librarySource()
    expect((await sync(id, o())).run).toMatchObject({ state: 'done', added: 6 })
    expect(new Set(Object.values(await days(id)).flat())).toEqual(new Set([null]))

    for (const [who, status] of [[P.editor, 403], [P.outsider, 404]] as const) expect((await columns(who, { from: null, to: 'ValidUntil' })).status).toBe(status)
    for (const bad of [{ from: null, to: null }, { from: 'ValidUntil', to: 'validuntil' }, { from: 'Valid from', to: null }, { from: null, to: 'x)$select=*' }, { to: 'ValidUntil' }]) expect((await columns(P.admin, bad)).status).toBe(400)
    const set = await columns(P.admin, { from: 'Valid_x0020_from', to: 'ValidUntil' })
    expect([set.status, set.body.connection.validityColumns]).toEqual([200, { from: 'Valid_x0020_from', to: 'ValidUntil', files: 0 }])
    // two Admins at once (#1148): the one who still sees no column does not take the other's away
    const from = (columns: unknown, expected: unknown) => w.call(P.admin, 'PUT', `/api/v1/orgs/${A}/knowledge-connections/${connectionId}/validity`, { columns, expected })
    expect(await from(null, null)).toMatchObject({ status: 409, body: { error: { code: 'conflict', details: { reason: 'settings_changed', current: { from: 'Valid_x0020_from', to: 'ValidUntil' } } } } })
    expect((await from({ from: 'Valid_x0020_from', to: 'ValidUntil' }, { from: 'Valid_x0020_from', to: 'ValidUntil' })).body.connection.validityColumns).toEqual({ from: 'Valid_x0020_from', to: 'ValidUntil', files: 0 })
    const run = await again(id)
    expect(run).toMatchObject({ kind: 'full', state: 'done', listed: 6, changed: 0, updated: 3 })
    expect(await days(id)).toEqual({ 'Auckland.md': [null, '2027-12-31'], 'Backwards.md': [null, null], 'Plain.md': [null, null], 'Seattle.md': ['2027-07-01', null], 'Vienna.md': ['2027-01-01', '2027-06-30'], 'Words.md': [null, null] })
    expect((await stored(id, 'Vienna.md')).version).toBe(1)
    const connection = async () => (await w.call(P.admin, 'GET', `/api/v1/orgs/${A}/knowledge-connections/${connectionId}`)).body.connection.validityColumns
    expect(await connection()).toEqual({ from: 'Valid_x0020_from', to: 'ValidUntil', files: 3 })

    // one that changes there, and one that is emptied; what a person said here stays
    library.field('Vienna.md', 'ValidUntil', '2027-09-29T22:00:00Z')
    library.field('Seattle.md', 'Valid_x0020_from', null)
    await w.t.admin`update knowledge_files set valid_from = '2027-02-01', valid_set_at = now() where source_id = ${id} and name = 'Auckland.md'`
    library.field('Auckland.md', 'ValidUntil', '2028-12-30T11:00:00Z')
    expect(await again(id)).toMatchObject({ kind: 'changes', listed: 3, changed: 0 })
    expect(await days(id)).toMatchObject({ 'Vienna.md': ['2027-01-01', '2027-09-30'], 'Seattle.md': [null, null], 'Auckland.md': ['2027-02-01', '2027-12-31'] })

    // a new file has its days with its first version
    library.addFile('New.md', 'new')
    library.field('New.md', 'ValidUntil', '2027-03-31T00:00:00Z')
    await again(id)
    expect((await days(id))['New.md']).toEqual([null, '2027-03-31'])
    // none are read any more: the days they gave go at once, a person's stay; the same said twice lists nothing again
    expect((await columns(P.admin, null)).body.connection.validityColumns).toBeUndefined()
    expect(await days(id)).toMatchObject({ 'Vienna.md': [null, null], 'New.md': [null, null], 'Auckland.md': ['2027-02-01', '2027-12-31'] })
    expect(await again(id)).toMatchObject({ kind: 'full' })
    await columns(P.admin, null)
    expect(await again(id)).toMatchObject({ kind: 'changes', listed: 0 })
    const audits = (await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.knowledge.connection_validity_set' and target_id = ${connectionId} order by occurred_at, id`).map((a: { details: unknown }) => a.details)
    expect(audits).toEqual([{ kind: 'sharepoint', from: true, to: true }, { kind: 'sharepoint', from: false, to: false }])
  })

  test('columns that Microsoft refuses to answer with leave the approval states as they were; named while a run lists, they are read by the next one', async () => {
    library.addFile('Pending.md', 'a rule')
    library.approval('Pending.md', 2)
    library.field('Pending.md', 'ValidUntil', '2027-06-30T00:00:00Z')
    graph.refusesColumns = ['NoSuchColumn']
    const name = (body: unknown) => w.call(P.admin, 'PUT', `/api/v1/orgs/${A}/knowledge-connections/${connectionId}/validity`, { columns: body })
    await name({ from: null, to: 'NoSuchColumn' })
    const id = await librarySource()
    expect((await sync(id, o())).run).toMatchObject({ state: 'done', added: 1, failed: 0 })
    expect(await states(id)).toEqual({ 'Pending.md': 'draft Pending' })
    // the run began before the columns were named
    await w.t.admin`update knowledge_sources set change_marker = null where id = ${id}`
    await name({ from: null, to: 'ValidUntil' })
    expect(await again(id)).toMatchObject({ kind: 'full', state: 'done' })
    expect((await w.t.admin`select valid_to::text as t from knowledge_files where source_id = ${id}`)[0].t).toBe('2027-06-30')
    await w.t.admin`update knowledge_connections set valid_columns_at = now() + interval '10 years' where id = ${connectionId}`
    await again(id)
    expect((await w.t.admin`select change_marker from knowledge_sources where id = ${id}`)[0].change_marker).toBeNull()
  })

  test('every version of a file is listed, for the history of a document (JSY-5)', async () => {
    drafts.addFile('Refunds.md', 'one')
    drafts.change('Refunds.md', 'two')
    drafts.publish('Refunds.md')
    const id = await librarySource(drafts)
    const reader = await sharepoint.open({ orgId: A, sourceId: id })
    expect((await reader.versions!({ externalId: drafts.idOf('Refunds.md') }, { signal: AbortSignal.timeout(5_000) })).map((v) => v.label)).toEqual(['2.0', '1.1', '1.0'])
  })
})

describe('what is left out', () => {
  test('each with its reason, and the counts add up', async () => {
    library.fill({ files: 40, among: [{ files: 9, type: 'heic' }, { files: 3, size: 60_000_000 }] })
    library.addFile('Empty.md', '')
    library.addFile('NoEnding', 'made up')
    library.addNotebook('Team notes')
    library.addShortcut('Shared with us')
    const id = await librarySource()
    const { run } = await sync(id, o())
    // the notebook is named, and the section Microsoft lists in it
    expect(run).toMatchObject({ state: 'done', listed: 45, added: 28, left_out: 17, failed: 0 })
    const reasons = await notCopied(id)
    const count = (reason: string) => reasons.filter((r) => r.endsWith(`: ${reason}`)).length
    expect({ type: count('unsupported_type'), large: count('too_large'), empty: count('empty_file'), all: reasons.length }).toEqual({ type: 13, large: 3, empty: 1, all: 17 })
    for (const named of ['Team notes: unsupported_type', 'Team notes/Section.one: unsupported_type', 'Shared with us: unsupported_type', 'NoEnding: unsupported_type']) expect(reasons).toContain(named)
    // a section that changes every hour does not list the library again
    library.change('Team notes/Section.one', 'more')
    expect(await again(id)).toMatchObject({ kind: 'changes', state: 'done', listed: 1, left_out: 1 })
  })
})

describe('what changes at the source', () => {
  test('moved and renamed files and folders keep their copies, and no byte is read', async () => {
    library.addFile('HR/Pay/Bands.md', 'bands')
    library.addFile('HR/Pay/Bonus.md', 'bonus')
    library.addFile('IT/VPN.md', 'vpn')
    const id = await librarySource()
    await sync(id, o())
    const ids = (await files(id)).map((f) => f.id).sort()
    library.rename('IT/VPN.md', 'Remote access.md')
    library.move('HR/Pay/Bonus.md', 'IT')
    expect(await again(id)).toMatchObject({ kind: 'changes', state: 'done', updated: 2 })
    expect(served()).toEqual([])
    library.rename('HR/Pay', 'Salaries')
    expect(await again(id)).toMatchObject({ kind: 'full', state: 'done', updated: 1, unchanged: 2 })
    library.move('HR', 'Archive')
    expect(await again(id)).toMatchObject({ kind: 'full', state: 'done', updated: 1 })
    expect(served()).toEqual([])
    expect(await places(id)).toEqual(['Archive/HR/Salaries/Bands.md', 'IT/Bonus.md', 'IT/Remote access.md'])
    expect((await files(id)).map((f) => f.id).sort()).toEqual(ids)
  })

  test('a removed folder takes its files along, whether the list names them or not', async () => {
    for (const tellsChildren of [true, false]) {
      await clearSources()
      const lib = site.library(`Told ${tellsChildren}`)
      for (const path of ['Keep/A.md', 'Keep/B.md', 'Gone/C.md', 'Gone/Deep/D.md']) lib.addFile(path, path)
      const id = await librarySource(lib)
      await sync(id, o())
      lib.remove('Gone', { tellsChildren })
      expect(await again(id)).toMatchObject({ state: 'done', withdrawn: 2 })
      expect(await places(id)).toEqual(['-Gone/C.md', '-Gone/Deep/D.md', 'Keep/A.md', 'Keep/B.md'])
    }
  })

  test('TRC-3: why a file is gone: deleted, closed to us, or in a folder that was not chosen; a right that comes back brings the files back', async () => {
    for (const path of ['Rules/A.md', 'Rules/B.md', 'Rules/Pay/C.md', 'Rules/Pay/D.md', 'Rules/E.md']) library.addFile(path, path)
    const id = await librarySource(library, 'Rules')
    expect((await sync(id, o())).run).toMatchObject({ state: 'done', added: 5 })
    const ids = Object.fromEntries((await files(id)).map((f) => [f.name, f.id]))
    const why = async () =>
      ((await w.t.admin`select name::text, source_state as state, withdrawn_reason as reason from knowledge_files where source_id = ${id} and status <> 'deleted' order by name`) as Array<{ name: string; state: string; reason: string | null }>).map((f) => `${f.name} ${f.state}${f.reason ? ` ${f.reason}` : ''}`)
    library.remove('Rules/A.md')
    library.close('Rules/Pay')
    library.move('Rules/B.md', 'Elsewhere')
    library.rename('Rules/E.md', 'Expenses.md')
    server.forget()
    expect(await again(id)).toMatchObject({ state: 'done', withdrawn: 4 })
    expect(await why()).toEqual(['A.md withdrawn deleted', 'B.md withdrawn out_of_scope', 'C.md withdrawn no_access', 'D.md withdrawn no_access', 'Expenses.md current'])
    // each file is asked for once, by its id, and nothing is read of it but that; the list says itself where B.md is now
    const asked = server.seen.filter((s) => /\/items\/[^/?]+\?\$select=id$/.test(decodeURIComponent(s.path)))
    expect([asked.length, served().length]).toEqual([3, 0])
    library.close('Rules/Pay', false)
    library.move('Elsewhere/B.md', 'Rules')
    expect(await again(id)).toMatchObject({ state: 'done', withdrawn: 0 })
    expect(await why()).toEqual(['A.md withdrawn deleted', 'B.md current', 'C.md current', 'D.md current', 'Expenses.md current'])
    expect(Object.fromEntries((await files(id)).map((f) => [f.name === 'Expenses.md' ? 'E.md' : f.name, f.id]))).toEqual(ids)
    expect((await files(id)).map((f) => f.versions)).toEqual([1, 1, 1, 1, 1])
  })

  test('a file that changes after it was listed is read as it is, and is no news the next time; one that goes is named', async () => {
    library.addFile('A.md', 'first')
    library.addFile('B.md', 'b')
    const id = await librarySource()
    await start(id)
    expect(await runJob((await nextJob(id))!, o())).toBe('went_on')
    library.change('A.md', 'second')
    library.remove('B.md')
    await drain(id, o())
    expect((await stored(id, 'A.md')).text).toBe('second')
    expect(await notCopied(id)).toEqual(['B.md: not_found'])
    expect(await again(id)).toMatchObject({ kind: 'changes', state: 'done', changed: 0, unchanged: 1 })
    expect(served()).toEqual([])
    expect((await stored(id, 'A.md')).version).toBe(1)
  })
})

describe('errors', () => {
  /** A source with three files that was read once. */
  async function reading(from: FakeLibrary = library) {
    for (const name of ['A.md', 'B.md', 'C.md']) from.addFile(name, name)
    const id = await librarySource(from)
    expect((await sync(id, o())).run).toMatchObject({ state: 'done', added: 3 })
    expect(await connection()).toEqual({ state: 'ok', problem: null, places: ['Handbook: read'] })
    return id
  }
  const allCurrent = async (id: string) => expect((await files(id)).map((f) => f.source_state)).toEqual(['current', 'current', 'current'])

  test('a secret that is refused, or an app that was removed: the connection says so, and is well again with the next good run', async () => {
    const id = await reading()
    graph.app({ clientId: APP, secret: 'another one', permissions: ['Sites.Selected'] })
    expect(await again(id)).toMatchObject({ state: 'failed', error_code: 'unauthorized', withdrawn: 0 })
    expect(await connection()).toMatchObject({ state: 'failing', problem: 'credential_refused' })
    graph.removeApp(APP)
    expect(await again(id)).toMatchObject({ state: 'failed', error_code: 'unauthorized' })
    expect(await connection()).toMatchObject({ state: 'failing', problem: 'app_unknown' })
    await allCurrent(id)
    graph.app({ clientId: APP, secret: SECRET, permissions: ['Sites.Selected'] })
    expect(await again(id)).toMatchObject({ state: 'done' })
    expect(await connection()).toMatchObject({ state: 'ok', problem: null })
  })

  test('a credential whose end has passed is not tried: the connection says so', async () => {
    const id = await reading()
    await w.t.admin`update knowledge_connections set credential_expires_at = ${new Date(w.clock.now - 1000)} where id = ${connectionId}`
    expect(await again(id)).toMatchObject({ state: 'failed', error_code: 'unauthorized' })
    expect(server.requests).toBe(0)
    expect(await connection()).toMatchObject({ state: 'failing', problem: 'credential_expired' })
  })

  test('a site that was closed (403): its place says so, beside the others that are open, and it opens again by itself', async () => {
    const other = graph.site('/sites/rules', 'Rules')
    other.grant(APP, 'read')
    await connect([site, other])
    for (const name of ['A.md', 'B.md', 'C.md']) library.addFile(name, name)
    const id = await librarySource()
    await sync(id, o())
    site.grant(APP, null)
    expect(await again(id)).toMatchObject({ state: 'failed', error_code: 'unauthorized', withdrawn: 0 })
    expect(await connection()).toEqual({ state: 'ok', problem: null, places: ['Handbook: none', 'Rules: read'] })
    await allCurrent(id)
    site.grant(APP, 'read')
    expect(await again(id)).toMatchObject({ state: 'done' })
    expect(await connection()).toEqual({ state: 'ok', problem: null, places: ['Handbook: read', 'Rules: read'] })
  })

  test('its only site was closed: the connection reads nothing, and says that', async () => {
    const id = await reading()
    site.grant(APP, null)
    expect(await again(id)).toMatchObject({ state: 'failed', error_code: 'unauthorized' })
    expect(await connection()).toEqual({ state: 'failing', problem: 'places_closed', places: ['Handbook: none'] })
  })

  test('one file that Microsoft keeps back while the site is open is left out with its reason, and the others come', async () => {
    for (const name of ['A.md', 'B.md', 'C.md']) library.addFile(name, name)
    const id = await librarySource()
    server.fail({ path: `/items/${library.idOf('B.md')}`, times: Number.POSITIVE_INFINITY }, { kind: 'status', status: 403 })
    expect((await sync(id, o())).run).toMatchObject({ state: 'done', added: 2, left_out: 1 })
    expect(await notCopied(id)).toEqual(['B.md: blocked'])
    expect(await connection()).toMatchObject({ state: 'ok', places: ['Handbook: read'] })
  })

  test('a library that was deleted, and a site: the place is gone, and nothing is withdrawn', async () => {
    const id = await reading()
    graph.removeSite('/sites/handbook')
    expect(await again(id)).toMatchObject({ state: 'failed', error_code: 'place_gone', withdrawn: 0 })
    await allCurrent(id)
  })

  test('a chosen folder that was deleted', async () => {
    library.addFile('HR/A.md', 'a')
    const id = await librarySource(library, 'HR')
    await sync(id, o())
    library.remove('HR')
    expect(await again(id)).toMatchObject({ state: 'failed', error_code: 'place_gone', withdrawn: 0 })
    expect(await places(id)).toEqual(['A.md'])
  })

  test('a server error is tried again, and a cut download too; both end well', async () => {
    library.fill({ files: 6 })
    const id = await librarySource()
    server.fail({ path: '/root/delta' }, { kind: 'status', status: 500 })
    server.fail({ path: 'download.aspx', skip: 1 }, { kind: 'cut', afterBytes: 10 })
    server.fail({ path: 'download.aspx', skip: 3 }, { kind: 'status', status: 500 })
    const { outcomes, run } = await sync(id, o())
    expect(outcomes[0]).toBeInstanceOf(Error)
    expect(String(outcomes[0])).not.toMatch(/graph|sharepoint|delta/i)
    expect(run).toMatchObject({ state: 'done', added: 6, failed: 0 })
    expect(await connection()).toMatchObject({ state: 'ok' })
  })

  test('the site’s own host asks for time while a file is downloaded: the run waits as long', async () => {
    library.fill({ files: 6 })
    const id = await librarySource()
    server.fail({ path: 'download.aspx', skip: 2 }, { kind: 'status', status: 429, retryAfter: 45 })
    const from = w.clock.now
    const { outcomes, run } = await sync(id, o())
    expect(outcomes).toContain('waiting')
    expect(run).toMatchObject({ state: 'done', added: 6 })
    expect(w.clock.now - from).toBeGreaterThanOrEqual(45_000)
  })

  test('a token that ends early is asked for again, once', async () => {
    const id = await reading()
    library.change('A.md', 'new')
    await converted(id)
    server.forget()
    server.fail({ path: '/root/delta' }, { kind: 'status', status: 401 })
    expect((await sync(id, o())).run).toMatchObject({ state: 'done', changed: 1 })
    expect(await connection()).toMatchObject({ state: 'ok' })
  })

  test('a site that was taken from the connection is read no more, whatever the app may still open', async () => {
    const other = graph.site('/sites/rules', 'Rules')
    other.grant(APP, 'read')
    const id = await reading()
    await updateConnection(connections, { orgId: A, userId: P.admin.userId }, connectionId, { places: [other.address] })
    expect(await again(id)).toMatchObject({ state: 'failed', error_code: 'unauthorized' })
    expect(listed()).toBe(0)
    await allCurrent(id)
  })

  test('an answer that leads elsewhere is not followed, and is not kept as the place to go on', async () => {
    for (const link of ['https://evil.test/v1.0/drives/x/root/delta?token=1', 'https://graph.microsoft.com.evil.test/v1.0/x', 'https://graph.microsoft.com/beta/x', 7]) {
      const id = await librarySource()
      const undo = server.fail({ path: '/root/delta', times: Number.POSITIVE_INFINITY }, { kind: 'status', status: 200, body: { value: [], '@odata.nextLink': link } })
      expect([link, (await sync(id, o())).run]).toMatchObject([link, { state: 'failed', error_code: 'unavailable' }])
      undo()
    }
    expect(new Set(server.seen.map((s) => s.host))).toEqual(new Set(['login.microsoftonline.com', 'graph.microsoft.com']))
  })

  test('when its connection is removed, the names of the library’s folders go, and the copies stay as asked', async () => {
    library.addFile('HR/Pay/Bands.md', 'bands')
    library.addFile('Secret plans/Other.md', 'other')
    const id = await librarySource(library, 'HR')
    await sync(id, o())
    const folders = async () => ((await w.t.admin`select name from knowledge_source_folders where source_id = ${id} order by name collate "C"`) as Array<{ name: string }>).map((f) => f.name)
    expect(await folders()).toEqual(['HR', 'Pay', 'Secret plans', 'root'])
    await w.t.db.withOrg(A, (tx) => removeConnection(tx, connections, { audit: w.deps.auditSink, config: w.deps.config.knowledge }, { orgId: A, userId: P.admin.userId }, connectionId, 'keep'))
    expect(await folders()).toEqual([])
    expect(await places(id)).toEqual(['Pay/Bands.md'])
  })

  test('a source without its connection or its place is not read', async () => {
    const id = await connected({ kind: 'sharepoint' })
    expect((await sync(id, o())).run).toMatchObject({ state: 'failed', error_code: 'unauthorized' })
    const half = await connected({ kind: 'sharepoint', connectionId, settings: { siteId: site.id } })
    expect((await sync(half, o())).run).toMatchObject({ state: 'failed', error_code: 'unauthorized' })
  })
})

describe('choosing', () => {
  test('sites of the connection, the libraries of a site, the folders of a library; files are not offered', async () => {
    const closed = graph.site('/sites/people', 'People')
    closed.library('Salaries')
    await connect([site, closed])
    library.addFile('HR/Pay/Bands.md', 'x')
    library.addFolder('IT')
    library.addFile('Top.md', 'x')
    library.addNotebook('Team notes')
    site.library('Policies')
    const sites = await placesIn(null)
    expect(sites.map((p) => [p.kind, p.name, p.access])).toEqual([
      ['site', 'Handbook', 'read'],
      ['site', 'https://fabrikam.sharepoint.com/sites/people', 'none'],
    ])
    const libraries = await placesIn(sites[0]!.id)
    expect(libraries.map((p) => [p.kind, p.name])).toEqual([['library', 'Documents'], ['library', 'Policies']])
    const folders = await placesIn(libraries[0]!.id)
    expect(folders.map((p) => [p.kind, p.name])).toEqual([['folder', 'HR'], ['folder', 'IT']])
    expect((await placesIn(folders[0]!.id)).map((p) => p.name)).toEqual(['Pay'])
    expect(await chosen(library)).toMatchObject({ topFolder: null, names: ['Handbook', 'Documents'], settings: { siteId: site.id, driveId: library.id } })
  })

  test('a folder with hundreds of files before its folders still shows them, page by page', async () => {
    for (let i = 0; i < 450; i++) library.addFile(`A${String(i).padStart(3, '0')}.md`, 'x')
    for (let i = 0; i < 230; i++) library.addFolder(`Folder ${String(i).padStart(3, '0')}`)
    const [handbook] = await placesIn(null)
    const [documents] = await placesIn(handbook!.id)
    const first = await sharepoint.places(at(), documents!.id, null, { signal: AbortSignal.timeout(5_000) })
    expect(first.places.length).toBeGreaterThan(0)
    expect(first.next).not.toBeNull()
    expect(await placesIn(documents!.id)).toHaveLength(230)
  })

  test('nothing outside the connection can be chosen or opened: another site’s library, a closed site, half an id, another organisation', async () => {
    const other = graph.site('/sites/people', 'People')
    const salaries = other.library('Salaries')
    salaries.addFolder('2026')
    // this app may read every site: only the connection's own are to be had all the same
    graph.app({ clientId: APP, secret: SECRET, permissions: ['Sites.Read.All'] })
    const signal = AbortSignal.timeout(20_000)
    const code = (run: Promise<unknown>) => run.then(() => 'read', (err: { code?: string }) => err.code)
    const e = encodeURIComponent
    const ids = [`site/${e(other.id)}`, `library/${e(other.id)}/${e(salaries.id)}`, `library/${e(site.id)}/${e(salaries.id)}`, `folder/${e(site.id)}/${e(salaries.id)}/${salaries.idOf('2026')}`, 'library', '', 'site/', 'a/b/c/d/e', '%', `folder/${e(site.id)}/${e(library.id)}/`]
    for (const id of ids) expect([id, await code(sharepoint.places(at(), id, null, { signal })), await code(sharepoint.choose(at(), id, { signal }))]).toEqual([id, 'not_found', 'not_found'])
    // a site as such, a file, and a folder of another library
    library.addFile('File.md', 'x')
    for (const id of [`site/${e(site.id)}`, `folder/${e(site.id)}/${e(library.id)}/${library.idOf('File.md')}`, `folder/${e(site.id)}/${e(library.id)}/${salaries.idOf('2026')}`]) expect(await code(sharepoint.choose(at(), id, { signal }))).toBe('not_found')
    // the page of a list is a query of our own path, whatever is given
    for (const cursor of ['/../../../groups?x=1#', 'lists?/../../../groups?x=1#']) {
      server.forget()
      await code(sharepoint.places(at(), `site/${e(site.id)}`, cursor, { signal }))
      const asked = server.seen.filter((s) => s.host === 'graph.microsoft.com').map((s) => s.path)
      expect(asked.length).toBeGreaterThan(0)
      // after the libraries come the pages and the lists of the same site
      expect(asked.filter((path) => !['drives', 'pages', 'lists'].some((of) => path.startsWith(`/v1.0/sites/${e(site.id)}/${of}?`)))).toEqual([])
    }
    // another organisation's connection
    expect(await code(sharepoint.places({ orgId: B, connectionId }, null, null, { signal }))).toBe('unauthorized')
    site.grant(APP, null)
    graph.app({ clientId: APP, secret: SECRET, permissions: ['Sites.Selected'] })
    expect(await code(sharepoint.places(at(), `site/${e(site.id)}`, null, { signal }))).toBe('unauthorized')
    expect(await connection()).toMatchObject({ places: ['Handbook: none'] })
    expect(await code(sharepoint.choose(at(), `library/${e(site.id)}/${e(library.id)}`, { signal }))).toBe('unauthorized')
  })
})

test('no address, token, marker or name of a file, a folder or a person is in a log line', () => {
  expect(log.lines.length).toBeGreaterThan(200)
  for (const line of log.lines) expect(line).not.toMatch(/graph\.microsoft|sharepoint\.com|access_token|Bands|Refunds|Salaries|Mia|Ada|root\/delta|made-up/)
})
