/**
 * DBR-7 on PostgreSQL through the real routes: test cases from a file of another tool.
 *
 * - 1,000 made-up cases with three steps in rows of their own come in whole, as drafts with their old keys, and a second import
 *   changes only those that the file changed; the same file again changes nothing and says nothing.
 * - What a person changed here stays, what both changed is named and stays until somebody takes the file's; a deleted case comes
 *   back only when it is asked for. The columns are kept for the next file of the tool.
 * - A row that cannot be read is listed with its number; a look stores nothing; the 5,000 cases of a project hold.
 * - Two people who send the file at once make one set of cases. Search, the list and the history know the old key.
 * - Roles, a script's token, a person with a part of the project, another organisation, the kill switch, personal data by the
 *   organisation's rules. No word of a file is in a log line, an audit entry or an activity row.
 *
 * Run by `bun run test:platform testing` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SPECS_TEST_IMPORT_ROUTES, SPECS_TESTS_ROUTES, type TestCase, type TestCaseImport, type TestCasePage, type TestImportTools } from '@nexgile/platform-client'
import { answeredOrWaiting } from '../../../test/helpers/at-once.ts'
import { authHeaders } from '../../../test/helpers/sign-in.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { insertToken } from '../../modules/api-tokens/store.ts'
import type { SpecsActivityEntry } from '../../specs/activity.ts'
import { bytesOf, csv } from '../../specs/config-tables/__tests__/made-up-tables.ts'
import { indexForActivity } from '../../specs/search/index.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { alm, manyCases, qTest, ZEPHYR_ROWS, zephyr } from '../imports/__tests__/made-up-exports.ts'
import { importCases, readImport } from '../imports/service.ts'

setDefaultTimeout(60_000)

type Who = 'owner' | 'editor' | 'commenter' | 'viewer' | 'stranger' | 'outsider'
let w: OrgsWorld
let c: TwoOrgContext
let off: WorldApp
let sctx: SpecsContext
let A = ''
const P = {} as Record<Who, Person>

/** Words of the files that must not be in a log line, an audit entry or an activity row. */
const SECRETS = ['Voucher of a new customer', 'WELCOME10', '/Vouchers', 'SHOP-T1', 'Our own tool', 'nyberg']

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'imp')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['editor', 'commenter', 'viewer', 'stranger'] as const) {
    P[who] = await w.signIn(`imp-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.test_case_import', { enabled: false }]])), logger: w.deps.logger })
  await flags.start()
  off = w.app({ deps: { flags } })
}, 120_000)

afterAll(async () => {
  const kept = ((await w.t.admin`select details::text as t from audit_events where org_id = ${A} union all select data::text from spec_activity where org_id = ${A}`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const logs = [...w.lines, ...off.lines].join('\n')
  await w?.close()
  expect(kept).toContain('importId')
  for (const secret of SECRETS) expect([secret, kept.includes(secret), logs.includes(secret)]).toEqual([secret, false, false])
}, 60_000)

// the limit of files a minute starts again
beforeEach(() => {
  w.clock.now += 61_000
})

// ---- helpers ----

const base = (projectId: string) => `/api/v1/orgs/${A}/spec-projects/${projectId}/test-cases`
let keys = 0
async function aProject(): Promise<string> {
  const n = ++keys
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const actor = { userId: P.owner.userId, source: 'person' as const }
      const project = await createProject(tx, sctx, actor, { name: 'Shop', key: `I${String.fromCharCode(65 + (n % 26))}${String.fromCharCode(65 + Math.floor(n / 26))}`, description: 'DBR-7', visibility: 'private' })
      for (const role of ['editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, actor, project.id, P[role].userId, role)
      return project.id
    },
    { userId: P.owner.userId },
  )
}

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
interface Send {
  query?: Record<string, string>
  token?: string
  type?: string
  via?: WorldApp
}
async function send(who: Person | null, projectId: string, file: Uint8Array | string, o: Send = {}): Promise<Answer> {
  const headers = { ...(who ? authHeaders(who, new URL(BASE).origin) : {}), ...(o.token ? { authorization: `Bearer ${o.token}` } : {}), 'content-type': o.type ?? (file instanceof Uint8Array && file[0] === 0x50 ? XLSX : 'text/csv') }
  const res = await (o.via ?? w).fetch(`${BASE}${base(projectId)}/imports?${new URLSearchParams(o.query)}`, { method: 'POST', headers, body: file as string })
  const text = await res.text()
  const body = text ? JSON.parse(text) : null
  if (res.status < 300) SPECS_TEST_IMPORT_ROUTES['specs.testCases.import'].response.parse(body)
  return { status: res.status, headers: res.headers, text, body } as Answer
}
function good<T>(a: Answer, status = 200): T {
  if (a.status !== status) throw new Error(`answered ${a.status} ${a.text.slice(0, 600)}`)
  return a.body as T
}
const bring = async (projectId: string, file: Uint8Array, query: Record<string, string> = {}) => good<TestCaseImport>(await send(P.editor, projectId, file, { query: { tool: 'Zephyr', ...query } }))
const look = (projectId: string, file: Uint8Array, query: Record<string, string> = {}) => bring(projectId, file, { check: 'true', ...query })
const list = async (projectId: string, query: Record<string, string> = {}, who = P.viewer) => SPECS_TESTS_ROUTES['specs.testCases.list'].response.parse(good(await w.call(who, 'GET', `${base(projectId)}?${new URLSearchParams(query)}`))) as TestCasePage
const readCase = async (id: string) => good<{ testCase: TestCase }>(await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/test-cases/${id}`)).testCase
const change = async (id: string, body: Record<string, unknown>) => {
  const { version } = await readCase(id)
  good(await w.call(P.editor, 'PATCH', `/api/v1/orgs/${A}/test-cases/${id}`, { version, ...body }))
}
const remove = async (id: string) => expect((await w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/test-cases/${id}`)).status).toBe(200)
/** The case with this key in the other tool. */
const byOldKey = async (projectId: string, key: string) => (await list(projectId, { q: key })).items.find((i) => i.origin?.key === key)!
const tools = async (projectId: string, who = P.viewer) => SPECS_TEST_IMPORT_ROUTES['specs.testCases.importTools'].response.parse(good(await w.call(who, 'GET', `${base(projectId)}/imports`))) as TestImportTools
const counts = (a: TestCaseImport) => [a.counts.cases, a.counts.created, a.counts.updated, a.counts.unchanged]
const activity = async (projectId: string) => (await w.t.admin`select id::text as id, verb, object_type as "objectType", object_id as "objectId", data, at, source from spec_activity where org_id = ${A} and project_id = ${projectId} and verb = 'specs.test_cases.imported' order by id`) as Array<Record<string, unknown>>
const total = async (projectId: string) => (await list(projectId, { limit: '1' })).total
const reason = (a: Answer) => [a.status, a.body.error?.code, a.body.error?.details?.reason ?? a.body.error?.details?.limit]
/** The made-up export of Zephyr with other cells: row and column as in `ZEPHYR_ROWS`. */
const zephyrWith = (cells: Record<string, string>) => bytesOf(csv(ZEPHYR_ROWS.map((row, r) => row.map((cell, i) => cells[`${r}:${ZEPHYR_ROWS[0]![i]}`] ?? cell)), ','))

// ---- the criterion: a thousand cases, twice ----

describe('a thousand cases', () => {
  test('come in whole, as drafts, and a second import updates them by their keys', async () => {
    const projectId = await aProject()
    const started = performance.now()
    const first = await bring(projectId, manyCases(1000))
    expect(performance.now() - started).toBeLessThan(15_000)
    expect(first).toMatchObject({ isStored: true, tool: 'Zephyr', isKnown: false, problems: [], problemCount: 0, room: 5000 })
    expect(counts(first)).toEqual([1000, 1000, 0, 0])
    expect(await total(projectId)).toBe(1000)
    const rows = (await w.t.admin`select min(number) as low, max(number) as high, count(distinct number)::int as n, bool_and(status = 'draft') as drafts, bool_and(jsonb_array_length(steps) = 3) as whole from test_cases where project_id = ${projectId}`) as Array<Record<string, unknown>>
    expect(rows[0]).toEqual({ low: 1, high: 1000, n: 1000, drafts: true, whole: true })
    const one = await readCase((await byOldKey(projectId, 'SHOP-T777')).id)
    expect(one).toMatchObject({
      key: 'TC-777',
      title: 'Order number 777',
      status: 'draft',
      description: 'What happens with order 777',
      preconditions: 'A cart',
      steps: [{ action: 'Open the cart', expected: 'It lists the items' }, { action: 'Order\n\nTest data: item 777', expected: 'The order is placed' }, { action: 'Open the list of orders', expected: 'Order 777 is in it' }],
      origin: { tool: 'Zephyr', key: 'SHOP-T777', folder: '/Orders/17', refs: 'SHOP-777', url: null },
      source: 'person',
      createdBy: { id: P.editor.userId },
    })

    // three have another title there, and one is new
    const second = await bring(projectId, manyCases(1001, { 5: 'Five', 500: 'Five hundred', 1000: 'A thousand' }))
    expect(second.isKnown).toBe(true)
    expect(counts(second)).toEqual([1001, 1, 3, 997])
    expect(await total(projectId)).toBe(1001)
    const five = await readCase((await byOldKey(projectId, 'SHOP-T5')).id)
    expect(five).toMatchObject({ key: 'TC-5', title: 'Five', version: 2, status: 'draft' })
    expect((await byOldKey(projectId, 'SHOP-T1001')).key).toBe('TC-1001')

    // the same file again changes nothing, and nothing is said about it
    const third = await bring(projectId, manyCases(1001, { 5: 'Five', 500: 'Five hundred', 1000: 'A thousand' }))
    expect(counts(third)).toEqual([1001, 0, 0, 1001])
    expect(await activity(projectId)).toHaveLength(2)
    expect((await readCase(five.id)).version).toBe(2)
    // the next case that a person writes has the next number
    const made = good<{ testCase: TestCase }>(await w.call(P.editor, 'POST', base(projectId), { title: 'Written here', steps: [{ action: 'a', expected: 'b' }] }), 201)
    expect(made.testCase).toMatchObject({ key: 'TC-1002', origin: null })
  })

  test('the history says where a case came from and what an import changed, never the text', async () => {
    const projectId = await aProject()
    await bring(projectId, zephyr())
    const { id } = await byOldKey(projectId, 'SHOP-T1')
    await bring(projectId, zephyrWith({ '1:Objective': 'Another reason', '2:Test Script (Step-by-Step) - Step': 'Order it' }))
    const history = good<{ items: Array<{ field: string; old: unknown; new: unknown; source: string; actorUserId: string }> }>(await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/test-cases/${id}/history`)).items
    expect(history.map((h) => [h.field, h.old, h.new])).toEqual([
      ['created', null, { status: 'draft', fields: ['title', 'steps', 'status', 'description', 'preconditions'], importedFrom: 'Zephyr' }],
      ['description', { chars: 29 }, { chars: 14 }],
      ['steps', { count: 2 }, { count: 2 }],
    ])
    expect(history.every((h) => h.source === 'person' && h.actorUserId === P.editor.userId)).toBe(true)
  })

  test('two people who send the file at the same moment make one set of cases', async () => {
    const projectId = await aProject()
    const answers = await Promise.all([bring(projectId, manyCases(60)), good<TestCaseImport>(await send(P.owner, projectId, manyCases(60), { query: { tool: 'zephyr' } })), bring(projectId, manyCases(60))])
    expect(answers.map((a) => a.counts.created).sort((a, b) => a - b)).toEqual([0, 0, 60])
    expect(await total(projectId)).toBe(60)
  })
})

// ---- the other tools ----

describe('the other tools', () => {
  test('qTest and ALM come in with their folders, beside each other', async () => {
    const projectId = await aProject()
    const fromQTest = await bring(projectId, qTest(), { tool: 'qtest', allSheets: 'true', linkPattern: 'https://qtest.example.test/#id={key}', key: 'Id', title: 'Name', folder: 'Module', action: 'Test Step Description', expected: 'Test Step Expected Result' })
    expect(fromQTest.tool).toBe('qTest')
    expect(counts(fromQTest)).toEqual([3, 3, 0, 0])
    expect((await byOldKey(projectId, 'TC-101')).origin).toMatchObject({ tool: 'qTest', folder: 'MD-1 Checkout', url: 'https://qtest.example.test/#id=TC-101', refs: null })
    // the key `TC-1` of a case here and `TC-101` there: both are found by it
    expect((await list(projectId, { q: 'tc-101' })).items.map((i) => i.key)).toEqual(['TC-1'])
    expect((await list(projectId, { q: 'TC-1' })).items.map((i) => i.key)).toEqual(['TC-1'])
    // words of its folder there, of its old key and of its title, in any order
    expect((await list(projectId, { q: 'checkout tc-101' })).items.map((i) => i.key)).toEqual(['TC-1'])
    const fromAlm = await bring(projectId, alm(), { tool: 'ALM' })
    expect(counts(fromAlm)).toEqual([2, 2, 0, 0])
    expect((await list(projectId, { q: 'Shop\\Admin' })).items.map((i) => [i.title, i.origin!.key])).toEqual([['Valid user', 'Subject\\Shop\\Admin/Valid user']])
    expect((await tools(projectId)).items.map((t) => [t.tool, t.cases, t.mapping.keys, t.importedBy?.id])).toEqual([['ALM', 2, 'folder', P.editor.userId], ['qTest', 3, 'file', P.editor.userId]])
  })

  test('the columns of a tool that nobody knows are kept for its next file, with its own keys', async () => {
    const projectId = await aProject()
    const file = (title: string) => bytesOf(csv([['Nr', 'What', 'Do', 'See'], ['1', title, 'press Pay', 'paid']], ','))
    const chosen = { tool: 'Our own tool', key: 'Nr', title: 'What', action: 'Do', expected: 'See', steps: 'cell' }
    expect((await look(projectId, file('Pay'), { tool: 'Our own tool' })).missing).toEqual(['key', 'title'])
    // a look keeps nothing
    expect((await look(projectId, file('Pay'), chosen)).isStored).toBe(false)
    expect((await tools(projectId)).items).toEqual([])
    await bring(projectId, file('Pay'), chosen)
    const again = await bring(projectId, file('Pay twice'), { tool: 'our own tool' })
    expect(again).toMatchObject({ isKnown: true, mapping: { columns: { key: 'Nr', title: 'What', action: 'Do', expected: 'See' }, steps: 'cell' } })
    expect(counts(again)).toEqual([1, 0, 1, 0])
    // the key 1 of another tool is another case
    await bring(projectId, bytesOf('Key,Name\n1,Other\n'), { tool: 'Zephyr' })
    expect(await total(projectId)).toBe(2)
  })
})

// ---- what changed here ----

describe('what a person changed here', () => {
  test('stays; what the file changed too is named, and taken only when it is asked for', async () => {
    const projectId = await aProject()
    await bring(projectId, zephyr())
    const { id, key } = await byOldKey(projectId, 'SHOP-T1')
    await change(id, { title: 'Ours', status: 'active', labels: ['checkout'] })
    // the same file says nothing new
    expect((await bring(projectId, zephyr())).kept).toEqual([])
    const changed = zephyrWith({ '1:Name': 'Theirs', '1:Precondition': 'Nobody signed in' })
    const seen = await look(projectId, changed)
    expect(seen.kept).toEqual([{ caseId: id, key, toolKey: 'SHOP-T1', fields: ['title'] }])
    expect(seen.counts).toMatchObject({ updated: 1, keptHere: 1 })
    expect(await readCase(id)).toMatchObject({ title: 'Ours', preconditions: 'A new customer' })
    await bring(projectId, changed)
    // the status and the labels are ours
    expect(await readCase(id)).toMatchObject({ title: 'Ours', preconditions: 'Nobody signed in', status: 'active', labels: [{ name: 'checkout' }] })
    expect((await bring(projectId, changed)).kept).toHaveLength(1)
    expect((await bring(projectId, changed, { overwrite: 'true' })).counts).toMatchObject({ updated: 1, keptHere: 0 })
    expect(await readCase(id)).toMatchObject({ title: 'Theirs', status: 'active' })
  })

  test('what somebody saves at the moment of an import stays too: the import waits for them, and names it (#2487)', async () => {
    const projectId = await aProject()
    await bring(projectId, zephyr())
    const { id, key } = await byOldKey(projectId, 'SHOP-T1')
    let imported: ReturnType<typeof bring>
    await w.t.admin.begin(async (tx) => {
      await tx`update test_cases set title = 'Ours', version = version + 1 where id = ${id}`
      imported = bring(projectId, zephyrWith({ '1:Name': 'Theirs' }))
      expect(await answeredOrWaiting(w, imported)).toBe('waiting')
    })
    expect((await imported!).kept).toEqual([{ caseId: id, key, toolKey: 'SHOP-T1', fields: ['title'] }])
    expect((await readCase(id)).title).toBe('Ours')
  })

  test('a part that the file has no column for is left alone', async () => {
    const projectId = await aProject()
    await bring(projectId, zephyr())
    const { id } = await byOldKey(projectId, 'SHOP-T1')
    await bring(projectId, bytesOf('Key,Name\nSHOP-T1,Only a title\n'), { key: 'Key', title: 'Name' })
    expect(await readCase(id)).toMatchObject({ title: 'Only a title', description: 'Vouchers are for first orders', steps: [{ expected: 'The price is 10 % lower' }, { expected: 'The voucher is used up' }] })
  })

  test('a case that was deleted here stays deleted, unless it is asked for again', async () => {
    const projectId = await aProject()
    await bring(projectId, zephyr())
    const { id } = await byOldKey(projectId, 'SHOP-T1')
    await remove(id)
    expect((await bring(projectId, zephyr())).counts).toMatchObject({ created: 0, unchanged: 1, deletedHere: 1 })
    expect(await total(projectId)).toBe(1)
    expect((await bring(projectId, zephyr(), { again: 'true' })).counts).toMatchObject({ created: 1, deletedHere: 0 })
    const back = await byOldKey(projectId, 'SHOP-T1')
    expect([back.id === id, back.key, back.status]).toEqual([false, 'TC-3', 'draft'])
    // the key belongs to the new one from now on
    expect(counts(await bring(projectId, zephyr()))).toEqual([2, 0, 0, 2])
  })
})

// ---- what cannot be read, and limits ----

describe('what does not fit', () => {
  test('a row that cannot be read is listed with its number, and the other cases are kept', async () => {
    const projectId = await aProject()
    const file = bytesOf(csv([['Key', 'Name', 'Test step', 'Expected result'], ['A', 'Good', 'x', 'y'], ['', 'No key', 'x', 'y'], ['B', '', 'x', 'y'], ['C', 'Good too', 'x', 'y'], ['A', 'Again', 'x', 'y']], ','))
    const { counts: sums, problems, problemCount } = await bring(projectId, file)
    expect(problems.map((p) => [p.row, p.key, p.problem])).toEqual([[3, null, 'key_missing'], [4, 'B', 'title_missing'], [6, 'A', 'key_twice']])
    expect([problemCount, sums.leftOut, sums.created, sums.cases]).toEqual([3, 3, 2, 5])
    expect((await list(projectId)).items.map((i) => i.title)).toEqual(['Good', 'Good too'])
  })

  test('a project holds 5,000 cases: a file that brings more is refused whole, and the look says how many fit', async () => {
    const projectId = await aProject()
    await bring(projectId, zephyr())
    const read = await readImport(manyCases(12), { tool: 'Zephyr', check: 'false', allSheets: 'false', overwrite: 'false', again: 'false' }, async () => null, (text) => ({ text, personal: false }))
    const env = { audit: w.deps.auditSink, now: () => w.clock.now, limits: { casesPerProject: 10 } }
    const run = (isCheck: boolean) => w.t.db.withOrg(A, (tx) => importCases(tx, env, { userId: P.editor.userId, source: 'person' }, projectId, read, { isCheck, overwrite: false, again: false }), { userId: P.editor.userId })
    // two of the twelve are here already
    expect(await run(true)).toMatchObject({ room: 8, counts: { created: 10 } })
    await expect(run(false)).rejects.toMatchObject({ code: 'limit_reached', details: { limit: 'cases_per_project', max: 10, room: 8, created: 10 } })
    expect(await total(projectId)).toBe(2)
  })

  test('files and columns that are refused say why, with status 400 and no value of the file', async () => {
    const projectId = await aProject()
    for (const [file, query, code] of [
      [bytesOf('Key,Name\n'), {}, 'no_rows'],
      [bytesOf('just words'), {}, 'one_column'],
      [zephyr(), { key: 'Key', title: 'Titel' }, 'column_unknown'],
      [zephyr(), { key: 'Key' }, 'column_missing'],
      [qTest(), { tool: 'qTest', sheet: 'No sheet' }, 'sheet_unknown'],
    ] as const) {
      expect(reason(await send(P.editor, projectId, file, { query: { tool: 'Zephyr', ...query } }))).toEqual([400, 'validation_failed', code])
    }
    expect(reason(await send(P.editor, projectId, zephyr()))).toEqual([400, 'validation_failed', 'tool_missing'])
    const wrong: Array<Record<string, string>> = [{ tool: '!!!' }, { tool: 'x'.repeat(41) }, { tool: 'Zephyr', linkPattern: 'javascript:alert({key})' }, { tool: 'Zephyr', steps: 'both' }]
    for (const query of wrong) expect((await send(P.editor, projectId, zephyr(), { query })).status).toBe(400)
    expect((await send(P.editor, projectId, '{}', { type: 'application/json' })).status).toBe(415)
    expect((await send(P.editor, projectId, new Uint8Array(10 * 1024 * 1024 + 1), { query: { tool: 'Zephyr' } })).status).toBe(413)
    expect(await total(projectId)).toBe(0)
  })

  test('odd text is stored as it is written: scripts, emoji, another direction, quotes, a missing part of a character', async () => {
    const projectId = await aProject()
    const title = `<script>alert('x')</script> "quoted" \\ 🙂 مرحبا {"a":1}`
    await bring(projectId, bytesOf(csv([['Key', 'Name', 'Test step'], ['K"1\\', title, 'a {b} \\ "c"'], ['K2', `half ${'\ud83d'}`, 'x']], ',')))
    const found = await byOldKey(projectId, 'K"1\\')
    // the script is markup of the tool: its words are no text
    expect(await readCase(found.id)).toMatchObject({ steps: [{ action: 'a {b} \\ "c"', expected: '' }] })
    expect((await byOldKey(projectId, 'K2')).title).toBe('half \ufffd')
  })
})

// ---- search, rights ----

describe('who may, and what is found', () => {
  test('search finds the imported cases by title, and a changed title after the next import', async () => {
    const projectId = await aProject()
    await bring(projectId, zephyr())
    await bring(projectId, zephyrWith({ '1:Name': 'Quokka marmalade' }))
    const env = { db: w.t.db, logger: w.deps.logger }
    const search = async (q: string) => (good<{ items: Array<{ title: string }> }>(await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/specs-search?${new URLSearchParams({ q })}`)).items).map((i) => i.title)
    for (const entry of await activity(projectId)) await indexForActivity(env, { ...entry, orgId: A, projectId } as unknown as SpecsActivityEntry)
    expect(await search('quokka marmalade')).toEqual(['Quokka marmalade'])
    expect(await search('voucher old customer')).toEqual(['Voucher of an old customer'])
  })

  test('Editor and up import; Commenter and Viewer do not; others see no project; the tools are read by all who read tests', async () => {
    const projectId = await aProject()
    const query = { tool: 'Zephyr' }
    for (const [who, status] of [[P.viewer, 403], [P.commenter, 403], [P.stranger, 404], [P.outsider, 404], [null, 401]] as const) expect([status, (await send(who, projectId, zephyr(), { query })).status]).toEqual([status, status])
    expect(await total(projectId)).toBe(0)
    for (const who of [P.editor, P.owner]) expect((await send(who, projectId, zephyr(), { query })).status).toBe(200)
    expect((await tools(projectId, P.commenter)).items).toHaveLength(1)
    for (const who of [P.stranger, P.outsider]) expect((await w.call(who, 'GET', `${base(projectId)}/imports`)).status).toBe(404)
  })

  test('a script imports with a token that may write specs, and not with one that may read', async () => {
    const projectId = await aProject()
    const mint = async (scopes: string[]) => {
      const at = new Date(w.clock.now)
      return (await w.t.db.withOrg(A, (tx) => insertToken(tx, { kind: 'personal', userId: P.editor.userId, name: `imports ${Math.random()}`, scopes, serviceRole: null, createdBy: P.editor.userId, createdAt: at, expiresAt: new Date(at.getTime() + 86_400_000) }))).token
    }
    const query = { tool: 'Zephyr' }
    expect((await send(null, projectId, zephyr(), { query, token: await mint(['specs:read']) })).status).toBe(403)
    expect((await send(null, projectId, zephyr(), { query, token: await mint(['specs:read', 'specs:write']) })).status).toBe(200)
    expect(await readCase((await byOldKey(projectId, 'SHOP-T1')).id)).toMatchObject({ source: 'api' })
  })

  test('while the switch is off no file is read, and the cases stay with their old keys', async () => {
    const projectId = await aProject()
    await bring(projectId, zephyr())
    expect(reason(await send(P.editor, projectId, zephyr(), { query: { tool: 'Zephyr' }, via: off })).slice(0, 2)).toEqual([403, 'feature_disabled'])
    expect((await off.call(P.editor, 'GET', `${base(projectId)}/imports`)).status).toBe(403)
    expect((good<TestCasePage>(await off.call(P.viewer, 'GET', base(projectId)))).items.map((i) => i.origin?.key)).toEqual(['SHOP-T1', 'SHOP-T2'])
  })

  test('personal data is handled as in comments: hidden or refused by the organisation, else counted', async () => {
    const projectId = await aProject()
    const file = zephyrWith({ '1:Precondition': 'Signed in as m.nyberg@web-post.net' })
    const rule = (email: string) => w.call(P.owner, 'PUT', `/api/v1/orgs/${A}/settings/personal-data`, { policy: { person_name: 'ask', email, phone: 'ask', address: 'ask', birth_date: 'ask', iban: 'ask', card: 'ask', national_id: 'ask', ip_address: 'allow' } })
    expect((await look(projectId, file)).counts).toMatchObject({ created: 2, personal: 1, hidden: 0 })
    const set = await rule('refuse')
    if (set.status >= 300) throw new Error(`policy ${set.status} ${set.text}`)
    try {
      const refused = await bring(projectId, file)
      expect([refused.counts.created, refused.problems.map((p) => [p.row, p.problem])]).toEqual([1, [[2, 'personal_data']]])
      await rule('mask')
      expect((await bring(projectId, file)).counts).toMatchObject({ created: 1, hidden: 1, personal: 0 })
      const { preconditions } = await readCase((await byOldKey(projectId, 'SHOP-T1')).id)
      expect(preconditions).toStartWith('Signed in as ')
      expect(preconditions).not.toContain('nyberg')
    } finally {
      await rule('ask')
    }
  })
})
