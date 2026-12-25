/**
 * What `map check` said about the entries of a project, on PostgreSQL through platform-api (#1460): beside the entry, for exactly the content
 * that was checked, and by nobody without the right. Run by `bun run test:platform studio/ontology/__tests__/studio-map-checks` with
 * TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { STUDIO_MAP_LIMITS as L, StudioMapChecked, StudioMapDrafted, StudioVersionList, type StudioMapChecks, type StudioMapDrafts } from '@nexgile/platform-client'
import { mapCheckWith, runAlone } from '../../../../../../packages/adk/src/cli/index.ts'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { DRAFTS, keyOf, mapWorld, type MapWorld } from './map-world.ts'

setDefaultTimeout(120_000)

let m: MapWorld
beforeAll(async () => {
  m = await mapWorld('checks')
}, 120_000)
beforeEach(() => {
  m.w.clock.now += 130_000
})
afterAll(() => m?.w.close(), 60_000)

type Results = StudioMapChecks['entries'][number]['results']
const PASSED: Results = [{ name: 'table', outcome: 'passed' }, { name: 'key', outcome: 'passed' }]
const FAILED: Results = [{ name: 'table', outcome: 'passed' }, { name: 'key', outcome: 'failed', note: '"id" is not different in each row: 2 of 300 rows share theirs.' }]
const NOT_KNOWN: Results = [{ name: 'table', outcome: 'not_run', note: 'The table has no rows.' }]
const ago = (ms: number) => new Date(m.w.clock.now - ms).toISOString()
const send = (id: string, body: unknown, who: Person = m.c.members.A.editor, url = m.url(id, '/checks')) => m.w.call(who, 'POST', url, body)
async function put(id: string, results: Record<string, Results>, { at = ago(60_000), digests = {} }: { at?: string; digests?: Record<string, string> } = {}): Promise<StudioMapChecked> {
  const entries = await Promise.all(Object.entries(results).map(async ([key, said]) => ({ ...keyOf(key), digest: digests[key] ?? (await m.entry(id, key)).digest!, results: said })))
  const answer = await send(id, { from: 'map-check', at, entries })
  expect([answer.status, answer.text.slice(0, 400)]).toEqual([200, expect.any(String)])
  return StudioMapChecked.parse(answer.body)
}
const versionsOf = async (id: string) => StudioVersionList.parse((await m.w.call(m.c.members.A.viewer, 'GET', `/api/v1/orgs/${m.c.orgA.id}/studio/projects/${id}/versions`)).body).versions.length

describe('the results of the checks', () => {
  test('stand beside their entries: what passed is tested, what failed or is not known stays a draft, and the package is as it was', async () => {
    const id = await m.project()
    const at = ago(3_600_000)
    expect(await put(id, { 'object/invoice': PASSED, 'read/get-invoice': FAILED, 'rule/refund-allowed': NOT_KNOWN }, { at })).toEqual({ passed: 1, failed: 1, notKnown: 1, leftOut: 0, notTaken: [] })
    const [object, read, rule] = await Promise.all(['object/invoice', 'read/get-invoice', 'rule/refund-allowed'].map((key) => m.entry(id, key)))
    expect(object).toMatchObject({ state: 'tested', checks: { at, results: [{ name: 'table', outcome: 'passed', note: null }, { name: 'key', outcome: 'passed', note: null }] } })
    expect(read).toMatchObject({ state: 'draft', checks: { at, results: [{}, { name: 'key', outcome: 'failed', note: FAILED[1]!.note }] } })
    expect(rule).toMatchObject({ state: 'draft', checks: { results: [{ outcome: 'not_run' }] } })
    expect((await m.map(id, '?state=tested')).entries.map((entry) => entry.id)).toEqual(['invoice'])
    expect(await versionsOf(id)).toBe(1)
    expect(await m.file(id, 'ontology/objects/invoice.yaml')).toContain('state: draft')
    const rows = (await auditRows(m.w.t.admin, m.c.orgA.id, 'studio.map.checks_put')).filter((row) => row.target_id === id)
    expect(rows.map((row) => [row.actor_id, row.details])).toEqual([[m.c.members.A.editor.userId, { from: 'map-check', passed: 1, failed: 1, notKnown: 1, leftOut: 0 }]])
    // a person still approves it, and the approval says that it was tested
    expect((await m.approve(id, 'object/invoice')).entry).toMatchObject({ state: 'approved', approved: { tested: true } })
  })

  test('are not taken for an older text of the entry, for one that is not there or was taken out, and when a newer result is there', async () => {
    const id = await m.project()
    const old = await m.entry(id, 'object/invoice')
    await m.decide(id, 'object/invoice', { decision: 'change', revision: old.revision, content: { ...old.content, title: 'As we call it' } })
    const gone = await m.entry(id, 'read/get-refund')
    await m.decide(id, 'read/get-refund', { decision: 'reject', revision: gone.revision, note: 'Not needed.', means: 'out' })
    await put(id, { 'read/get-invoice': PASSED }, { at: ago(1_000) })
    const digests = { 'object/invoice': old.digest!, 'read/get-refund': gone.digest!, 'object/nobody': old.digest! }
    expect(await put(id, { 'object/invoice': PASSED, 'read/get-refund': PASSED, 'object/nobody': PASSED, 'read/get-invoice': FAILED }, { at: ago(2_000), digests })).toEqual({
      passed: 0, failed: 0, notKnown: 0, leftOut: 4,
      notTaken: [{ kind: 'object', id: 'invoice', why: 'changed' }, { kind: 'read', id: 'get-refund', why: 'not_there' }, { kind: 'object', id: 'nobody', why: 'not_there' }, { kind: 'read', id: 'get-invoice', why: 'newer' }],
    })
    expect(await m.entry(id, 'object/invoice')).toMatchObject({ state: 'draft', checks: null })
    expect((await m.entry(id, 'read/get-refund')).state).toBe('removed')
    expect(await m.entry(id, 'read/get-invoice')).toMatchObject({ state: 'tested' })
  })

  test('go when the entry is changed, in the file or on the page', async () => {
    const id = await m.project()
    await put(id, { 'object/invoice': PASSED })
    const file = (await m.file(id, 'ontology/objects/invoice.yaml'))!
    await m.save(id, [{ path: 'ontology/objects/invoice.yaml', content: file.replace(/^title: .*$/m, 'title: Another one') }])
    expect(await m.entry(id, 'object/invoice')).toMatchObject({ state: 'draft', checks: null })
  })

  test('that are the same again change only their time: somebody who has the entry open can still approve it, and others are news', async () => {
    const id = await m.project()
    await put(id, { 'object/invoice': PASSED }, { at: ago(7_200_000) })
    const open = await m.entry(id, 'object/invoice')
    const at = ago(60_000)
    expect(await put(id, { 'object/invoice': PASSED }, { at })).toMatchObject({ passed: 1, leftOut: 0 })
    const now = await m.entry(id, 'object/invoice')
    expect([now.revision, now.checks?.at]).toEqual([open.revision, at])
    // the same file twice
    await put(id, { 'object/invoice': PASSED }, { at })
    await put(id, { 'object/invoice': FAILED }, { at: ago(1_000) })
    expect(await m.entry(id, 'object/invoice')).toMatchObject({ state: 'draft', revision: open.revision + 1 })
    expect(await m.refused(id, 'object/invoice', { decision: 'approve', seen: open.digest!, revision: open.revision })).toMatchObject({ reason: 'changed' })
  })

  test('never change what a person decided: an approved entry stays approved, and one that is outdated stays so', async () => {
    const id = await m.project()
    await m.approve(id, 'object/invoice')
    await put(id, { 'object/invoice': FAILED })
    expect(await m.entry(id, 'object/invoice')).toMatchObject({ state: 'approved', checks: { results: [{}, { outcome: 'failed' }] } })
    await m.decide(id, 'object/invoice', { decision: 'stop', revision: (await m.entry(id, 'object/invoice')).revision, note: 'The table has another key now.' })
    await put(id, { 'object/invoice': PASSED }, { at: ago(1_000) })
    expect(await m.entry(id, 'object/invoice')).toMatchObject({ state: 'outdated', checks: { results: PASSED.map(({ name }) => ({ name, outcome: 'passed' })) } })
  })

  test('do not make anybody forget whose words an entry outside the package has, and whoever brings them is no author', async () => {
    const id = await m.project()
    const customer = { kind: 'object' as const, content: { id: 'customer', title: 'Customer', table: 'public.customers', key: ['id'], fields: { id: { type: 'integer' } }, source: { kind: 'database', ref: 'orders', place: 'public.customers' } } }
    expect((await m.w.call(m.c.members.A.admin, 'POST', m.url(id, '/drafts'), { from: 'from-sql', entries: [customer] })).status).toBe(200)
    const writers = async () => ((await m.w.t.admin`select about->'writers' as writers from studio_map_entries where project_id = ${id} and entry_id = 'customer'`) as Array<{ writers: string[] }>)[0]!.writers
    expect(await writers()).toEqual([m.c.members.A.admin.userId])
    // news, and then the same again
    for (const at of [ago(2_000), ago(1_000)]) {
      await put(id, { 'object/customer': PASSED }, { at })
      expect([(await m.entry(id, 'object/customer')).checks?.at, await writers()]).toEqual([at, [m.c.members.A.admin.userId]])
    }
  })

  test('of an entry without a source do not make it tested, and a clock that is ahead writes no time of the future', async () => {
    const id = await m.project([{ path: 'ontology/objects/order.yaml', content: 'id: order\ntitle: Order\ntable: public.orders\nkey: [id]\nfields: { id: { type: integer } }\n' }])
    expect(await put(id, { 'object/order': PASSED }, { at: ago(-3_600_000) })).toMatchObject({ passed: 0, failed: 1 })
    expect(await m.entry(id, 'object/order')).toMatchObject({ state: 'draft', checks: { at: ago(0), results: [{ name: 'source', outcome: 'failed' }, {}, {}] } })
  })
})

describe('who may send them, and what', () => {
  test('nobody who may only read, and nobody of another organisation', async () => {
    const id = await m.project()
    const body = { from: 'map-check', at: ago(0), entries: [{ kind: 'object', id: 'invoice', digest: (await m.entry(id, 'object/invoice')).digest, results: FAILED }] }
    expect((await send(id, body, m.c.members.A.viewer)).status).toBe(403)
    expect((await send(id, body, m.c.members.B.owner, m.url(id, '/checks', m.c.orgB.id))).status).toBe(404)
    expect((await send(id, body, m.c.members.B.owner)).status).toBe(404)
    expect((await m.entry(id, 'object/invoice')).checks).toBeNull()
  })

  test('nothing that is no result: a state, no check at all, an entry twice, a text without an end', async () => {
    const id = await m.project()
    const entry = { kind: 'object', id: 'invoice', digest: (await m.entry(id, 'object/invoice')).digest, results: PASSED }
    const body = { from: 'map-check', at: ago(0), entries: [entry] }
    const wrong = [
      { ...body, entries: [] }, { ...body, entries: [entry, entry] }, { ...body, entries: [{ ...entry, state: 'approved' }] }, { ...body, entries: [{ ...entry, results: [] }] },
      { ...body, entries: [{ ...entry, digest: 'none' }] }, { ...body, entries: [{ ...entry, results: [{ name: 'key', outcome: 'approved' }] }] },
      { ...body, entries: [{ ...entry, results: [{ name: 'key', outcome: 'failed', note: 'x'.repeat(L.checkNote + 1) }] }] }, { ...body, from: 'Mia Admin' }, { ...body, at: 'yesterday' },
    ]
    for (const one of wrong) {
      m.w.clock.now += 61_000
      expect([JSON.stringify(one).slice(0, 200), (await send(id, one)).status]).toEqual([JSON.stringify(one).slice(0, 200), 400])
    }
    expect((await m.entry(id, 'object/invoice')).checks).toBeNull()
  })
})

test('with the real command: what it wrote with --results is taken in as it is, and names no value of a past case', async () => {
  const id = await m.project()
  const root = mkdtempSync(join(tmpdir(), 'map-results-'))
  try {
    for (const { path, content } of DRAFTS) {
      mkdirSync(dirname(join(root, 'refund', path)), { recursive: true })
      writeFileSync(join(root, 'refund', path), content)
    }
    writeFileSync(join(root, 'past.csv'), 'customerId,paidBy,amount,total,refunded,currency,status\nc-4711,c-4711,20.00,20.00,0.00,EUR,paid\nc-4711,c-4711,20.00,20.00,0.00,EUR,open\n')
    let said = ''
    const add = (text: string) => { said += text }
    const exit = await runAlone(mapCheckWith(), 'map check', ['refund', '--cases', 'past.csv', '--results', 'results.json'], { cwd: root, env: {}, ask: null, windows: false, listen: null, untilStopped: () => new AbortController().signal }, { out: add, error: add })
    expect([exit, said]).toEqual([0, expect.stringContaining('1 entry checked: 1 passed')])
    const text = readFileSync(join(root, 'results.json'), 'utf8')
    expect(text).not.toContain('4711')
    const { format, ...body } = JSON.parse(text) as { format: string } & StudioMapChecks
    expect(format).toBe('nexgile.map-checks/1')
    const answer = await send(id, body)
    expect([answer.status, answer.body]).toEqual([200, { passed: 1, failed: 0, notKnown: 0, leftOut: 0, notTaken: [] }])
    expect(await m.entry(id, 'rule/refund-allowed')).toMatchObject({ state: 'tested', checks: { results: [{ name: 'rule' }, { name: 'cases', note: expect.stringContaining('2 past cases') }, { name: 'other rules' }] } })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('the results of 5,000 entries', async () => {
  const id = await m.project()
  const drafts: StudioMapDrafts['entries'] = Array.from({ length: 5_000 }, (_, n) => ({ kind: 'object' as const, content: { id: `thing-${n}`, title: `Thing ${n}`, table: `public.thing_${n}`, key: ['id'], fields: { id: { type: 'integer' } }, source: { kind: 'database', ref: 'orders', place: `public.thing_${n}` } } }))
  const answer = await m.w.call(m.c.members.A.editor, 'POST', m.url(id, '/drafts'), { from: 'from-sql', entries: drafts })
  expect(StudioMapDrafted.parse(answer.body).added).toBe(5_000)
  const digests = (await m.w.t.admin`select entry_id as id, digest from studio_map_entries where project_id = ${id} and entry_id like 'thing-%'`) as Array<{ id: string; digest: string }>
  const times: number[] = []
  for (const [results, at] of [[PASSED, ago(3_000)], [PASSED, ago(2_000)], [FAILED, ago(1_000)]] as const) {
    const start = performance.now()
    const said = await send(id, { from: 'map-check', at, entries: digests.map(({ id: entry, digest }) => ({ kind: 'object', id: entry, digest, results })) })
    times.push(Math.round(performance.now() - start))
    expect([said.status, said.body]).toEqual([200, { passed: results === PASSED ? 5_000 : 0, failed: results === FAILED ? 5_000 : 0, notKnown: 0, leftOut: 0, notTaken: [] }])
  }
  console.log(`5,000 results: ${times.join(', ')} ms`)
  // the answer to an old file counts all of them, and names only the first
  const old = await send(id, { from: 'map-check', at: ago(9_000), entries: digests.map(({ id: entry, digest }) => ({ kind: 'object', id: entry, digest, results: PASSED })) })
  expect([old.body.passed, old.body.leftOut, old.body.notTaken.length]).toEqual([0, 5_000, 50])
  expect(Math.max(...times)).toBeLessThan(20_000)
})
