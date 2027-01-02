/** What an export holds of the company map, and what is left when a person or the organisation goes (CMP-1, docs/security/company-map.md: K4). */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { strFromU8, unzipSync } from 'fflate'
import { auditMetricsFor } from '../../audit/sink.ts'
import { MetricsRegistry } from '../../observability/metrics.ts'
import { runExport } from '../../privacy/export-job.ts'
import { privacyMetricsFor } from '../../privacy/metrics.ts'
import { registerCompanyMapExportParts } from '../privacy.ts'
import { companyWorld, from, type CompanyWorld } from './company-world.ts'

let m: CompanyWorld
beforeAll(async () => {
  registerCompanyMapExportParts()
  m = await companyWorld('privacy')
  await m.source('CRM')
  await m.addApproved('object/customer', { source: from('crm', 'customer') })
  const now = await m.entry('object/customer')
  await m.decide('object/customer', { decision: 'change', revision: now.revision, content: { ...now.content, title: 'Customers' }, note: 'More of them' }, m.editor)
  await m.decide('object/customer', { decision: 'approve', revision: now.revision + 1, seen: (await m.entry('object/customer')).digest, note: 'Yes' })
  await m.add('object/draft', { source: from('crm', 'draft') })
}, 120_000)
afterAll(async () => { await m?.w.close() }, 60_000)

const TABLES = ['company_maps', 'company_map_entries', 'company_map_texts', 'company_map_versions', 'company_map_decisions'] as const
async function exported(orgId: string | null, userId: string): Promise<Record<string, string>> {
  const { auditSink, logger, config, runnerCalls, runners, objects: stored } = m.w.deps
  const registry = new MetricsRegistry()
  const id = Bun.randomUUIDv7()
  await m.w.t.admin`insert into data_exports (id, kind, org_id, owner_user_id, requested_by, status, created_at) values (${id}, ${orgId ? 'org' : 'personal'}, ${orgId}, ${orgId ? null : userId}, ${userId}, 'queued', now())`
  let zip: Uint8Array | null = null
  const putFromServer = async ({ body }: { body: ReadableStream<Uint8Array> }) => {
    zip = new Uint8Array(await new Response(body).arrayBuffer())
    return { id: Bun.randomUUIDv7(), sizeBytes: zip.byteLength, createdAt: new Date(), expiresAt: null }
  }
  const objects = Object.assign(Object.create(stored) as typeof stored, { putFromServer })
  await runExport(
    { db: m.w.t.db, config, logger, auditSink, auditMetrics: auditMetricsFor(registry), now: m.w.deps.now, objects, runnerCalls, runners, metrics: privacyMetricsFor(registry) },
    { export_id: id, ...(!orgId && { user_id: userId }) }, { orgId, attempt: 1, maxAttempts: 3, log: logger, signal: new AbortController().signal },
  )
  return Object.fromEntries(Object.entries(unzipSync(zip!)).map(([name, bytes]) => [name, strFromU8(bytes)]))
}

test('the organisation gets the whole map, and each person what they decided', async () => {
  const files = await exported(m.c.orgA.id, m.owner.userId)
  const rows = (table: string) => files[`tables/${table}.jsonl`]!.trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>)
  expect(rows('company_maps')).toEqual([{ org_id: m.c.orgA.id, version: 2, version_at: expect.any(String), people_for_final: 2, other_tools: true }])
  expect(rows('company_map_entries').map(({ entry_id, state, title }) => [entry_id, state, title])).toEqual([['customer', 'approved', 'Customers'], ['draft', 'draft', 'Object draft']])
  expect(rows('company_map_texts').map(({ title, from_version, to_version }) => [title, from_version, to_version])).toEqual([['Object customer', 1, 2], ['Customers', 2, null]])
  expect(rows('company_map_versions').map(({ version, made_by }) => [version, made_by])).toEqual([[1, m.admin.userId], [2, m.admin.userId]])
  expect(rows('company_map_decisions').map(({ decision, person_id, note }) => [decision, person_id, note])).toEqual([['write', m.editor.userId, ''], ['approve', m.admin.userId, ''], ['change', m.editor.userId, 'More of them'], ['approve', m.admin.userId, 'Yes'], ['write', m.editor.userId, '']])
  const mine = JSON.parse((await exported(null, m.editor.userId))['company-map-decisions.json']!) as Array<Record<string, unknown>>
  expect(mine.map(({ entry, decision, note }) => [entry, decision, note])).toEqual([['customer', 'write', ''], ['customer', 'change', 'More of them'], ['draft', 'write', '']])
})

test('a source that is taken away: its entries stay, and only whoever looks after the databases still sees them', async () => {
  await m.source('Gone')
  await m.addApproved('object/gone', { source: from('gone', 'customer') })
  const seen = () => Promise.all([m.editor, m.viewer, m.admin].map(async (who) => (await m.w.call(who, 'GET', m.url('/entries/object/gone'))).status))
  expect(await seen()).toEqual([200, 200, 200])
  await m.w.t.admin`delete from data_connections where org_id = ${m.c.orgA.id} and name = 'Gone'`
  expect(await seen()).toEqual([404, 404, 200])
  await m.w.t.admin`delete from company_map_entries where org_id = ${m.c.orgA.id} and entry_id = 'gone'`
})

test('a person who goes is nobody in the history, and what they wrote and approved still counts', async () => {
  await m.w.t.admin`delete from users where id = ${m.admin.userId}`
  const entry = await m.entry('object/customer', m.owner)
  expect([entry.state, entry.counts, entry.history.map(({ decision, person }) => [decision, person?.id ?? null])]).toEqual(['approved', true, [['approve', null], ['change', m.editor.userId], ['approve', null], ['write', m.editor.userId]]])
  // the one who is left does not become somebody who wrote nothing
  expect((await m.entry('object/draft', m.owner)).blocks).toEqual([])
})

test('nothing is left when the organisation goes, and the map of another one stays', async () => {
  const other = await m.w.call(m.c.members.B.owner, 'POST', m.url('/entries', m.c.orgB.id), { kind: 'object', content: { title: 'Theirs', table: 't', key: ['id'], fields: { id: {} } } })
  expect(other.status).toBe(201)
  await m.w.t.admin`delete from company_maps where org_id = ${m.c.orgA.id}`
  for (const table of TABLES) {
    const [{ ours, theirs }] = (await m.w.t.admin.unsafe(`select count(*) filter (where org_id = $1)::int as ours, count(*) filter (where org_id = $2)::int as theirs from ${table}`, [m.c.orgA.id, m.c.orgB.id])) as [{ ours: number; theirs: number }]
    expect([table, ours, theirs > 0]).toEqual([table, 0, !['company_map_texts', 'company_map_versions'].includes(table)])
  }
})
