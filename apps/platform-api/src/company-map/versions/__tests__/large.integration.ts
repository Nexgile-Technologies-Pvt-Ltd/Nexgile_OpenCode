/**
 * A large company map with a long past (CMP-7): 10,000 entries that all changed once, in 500 versions. Comparing any two of them has to answer in under a second for 95 of 100 requests, whoever asks,
 * and a change that touches 200 places names each of them.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { putDrafts, type CompanyFind } from '../../drafts.ts'
import { from, WORDS } from '../../__tests__/company-world.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { versionsWorld, type VersionsWorld } from './versions-world.ts'

const N = Number(process.env.COMPANY_MAP_TEST_ENTRIES ?? 10_000)
/** Each of them after the first one changed as many entries. */
const VERSIONS = 501
const SOURCES = ['crm', 'erp', 'shop', 'payroll']
/** Of this many entries each stands in every source, so that its source says whether somebody sees it. */
const OBJECTS = N / 5
let m: VersionsWorld
const at = (version: number) => new Date(Date.UTC(2026, 0, 1) + version * 3_600_000).toISOString()

beforeAll(async () => {
  m = await versionsWorld('verlarge')
  for (const name of ['CRM', 'ERP', 'Shop']) await m.source(name)
  await m.source('Payroll', [])
  const env = { audit: m.w.deps.auditSink, now: m.w.deps.now }
  const act = { audit: { type: 'system' as const, id: null }, meta: { requestId: null, ip: null, userAgent: null } }
  const finds: CompanyFind[] = Array.from({ length: N }, (_, n) => {
    const kind = n < OBJECTS ? ('object' as const) : ('number' as const)
    const source = SOURCES[(n % OBJECTS) % 4]!
    const words = kind === 'object' ? WORDS.object(`entry-${n}`) : { ...WORDS.number(`entry-${n}`), object: `entry-${n % OBJECTS}` }
    return { kind, content: { ...words, id: `entry-${n}`, title: `Entry ${n}`, source: from(source, `t.${n % OBJECTS}`) } as CompanyFind['content'], area: null }
  })
  await m.inA((tx) => putDrafts(env, tx, act, { userId: m.owner.userId, standing: { role: 'owner' }, isPerson: false }, { from: 'from-sql', finds, standing: { owner: 'role:sales-lead', valid: { from: '2026-01-01', until: null } }, writer: null }))
  const [org, sql] = [m.c.orgA.id, m.w.t.admin]
  await sql`update company_map_entries set state = 'approved', counts = true where org_id = ${org}`
  const text = (version: number | 'then', until: number | 'then' | null, alter: boolean) => sql`
    insert into company_map_texts (org_id, kind, entry_id, from_version, to_version, state, revision, content, digest, meaning, about, title, owner, area, risk, rank, alone, sources, words, names, own, needs, changed, updated_at)
    select org_id, kind, entry_id, ${version === 'then' ? sql`2 + substring(entry_id from 7)::int % ${VERSIONS - 1}::int` : version}, ${until === 'then' ? sql`2 + substring(entry_id from 7)::int % ${VERSIONS - 1}::int` : sql`${until}::int`}, 'approved', revision,
      ${alter ? sql`(content::jsonb || case when kind = 'number' then '{"formula": "sum(amount) * 2"}'::jsonb else '{"description": "Other words."}'::jsonb end)::json` : sql`content`},
      ${alter ? sql`'sha256:' || encode(sha256(convert_to('after ' || digest, 'UTF8')), 'hex')` : sql`digest`},
      'sha256:' || encode(sha256(convert_to(entry_id || ${alter ? sql`case when kind = 'number' then 'after' else '' end` : ''}, 'UTF8')), 'hex'),
      '{"approved": {"by": {"kind": "person", "id": "person:x", "roles": []}, "at": "2026-01-01T00:00:00.000Z", "digest": "x"}}', title, owner, area, risk, rank, alone, sources, words, names, own, needs, 1, now()
    from company_map_entries where org_id = ${org}`
  await text(1, 'then', false)
  await text('then', null, true)
  await sql`
    insert into company_map_versions (org_id, version, decision, made_by, made_at, entries, note)
    select ${org}, n, 'approve', ${m.owner.userId}, ${at(0)}::timestamptz + n * interval '1 hour', case when n = 1 then ${N} else ${N / (VERSIONS - 1)} end, 'Number ' || n from generate_series(1, ${VERSIONS}::int) n`
  await sql`update company_maps set version = ${VERSIONS}, version_at = ${at(VERSIONS)} where org_id = ${org}`
  await sql`analyze company_map_entries, company_map_texts, company_map_versions`
}, 120_000)
afterAll(async () => { await m?.w.close() }, 60_000)

const TIMES = 12
async function p95(name: string, read: () => Promise<unknown>): Promise<number> {
  const times: number[] = []
  for (let n = 0; n < TIMES; n++) {
    const started = performance.now()
    await read()
    times.push(performance.now() - started)
  }
  times.sort((a, b) => a - b)
  const ms = Math.round(times[Math.ceil(TIMES * 0.95) - 1]!)
  console.info(`${name}: median ${Math.round(times[TIMES / 2]!)} ms, p95 ${ms} ms`)
  return ms
}
const people = (): [string, Person][] => [['admin', m.admin], ['editor', m.editor]]

test(`two versions of a map with ${N} entries are compared within a second`, async () => {
  const sees = { admin: N, editor: N * 0.75 }
  const slow: unknown[] = []
  for (const [name, who] of people()) {
    const all = await m.changes(`?from=${at(1)}&to=${at(VERSIONS)}`, who)
    expect([name, all.total]).toEqual([name, { new: 0, changed: sees[name as keyof typeof sees], outdated: 0, gone: 0 }])
    expect(all.entries.length).toBe(20)
    // what alters numbers comes first
    expect(all.entries.every(({ kind, altersNumbers }) => kind === 'number' && altersNumbers)).toBe(true)
    for (const [what, query] of [['everything between the first and the last', `?from=${at(1)}&to=${at(VERSIONS)}`], ['before the first', `?from=${at(0)}&to=${at(1)}`], ['the last two', ''], ['two in the middle', `?from=${at(200)}&to=${at(300)}`], ['one entry', `?from=${at(1)}&to=${at(VERSIONS)}&entry=number/entry-${N - 3}`]] as const) {
      const ms = await p95(`${name}, ${what}`, () => m.changes(query, who))
      if (ms > 1_000) slow.push([name, what, ms])
    }
    const next = await m.changes(`?from=${at(1)}&to=${at(VERSIONS)}&limit=50&after=${encodeURIComponent(all.next!)}`, who)
    expect(next.entries.length).toBe(50)
    const ms = Math.max(await p95(`${name}, the list`, () => m.versions('', who)), await p95(`${name}, the versions of one entry`, () => m.versions(`?entry=number/entry-${N - 3}`, who)))
    if (ms > 1_000) slow.push([name, 'the list', ms])
  }
  expect(slow).toEqual([])
}, 90_000)

test('going back over all of it is one version, and a change that touches 200 places names each of them', async () => {
  const entry = `number/entry-${N - 4}`
  const names = Array.from({ length: 200 }, (_, n) => `Page ${n}`)
  const made = await Promise.all(names.map((title) => m.place('answer', title, { by: m.editor, connection: 'crm' })))
  await m.w.t.admin`insert into company_map_uses (org_id, part, target_id, kind, entry_id, version_at, used_at) select ${m.c.orgA.id}, 'answer', id, 'number', ${entry.slice(7)}, ${at(1)}, now() from unnest(${m.w.t.admin.array(made, 'text')}) id`
  expect(await p95('200 places', () => m.uses(entry, m.admin))).toBeLessThan(1_000)
  const { uses, more } = await m.uses(entry, m.admin)
  expect([uses.length, more, new Set(uses.map(({ title }) => title)).size, uses.every(({ isBehind }) => isBehind)]).toEqual([200, 0, 200, true])

  const started = performance.now()
  const seen = (await m.versions()).versions[0]!.version.at
  const answer = await m.sendBack({ to: at(1), seen, note: 'As it was' }, m.admin)
  const ms = Math.round(performance.now() - started)
  console.info(`back over ${N} changed entries: ${answer.status}, ${ms} ms`)
  expect([answer.status, ms < 30_000]).toEqual([200, true])
  expect((await m.changes(`?from=${at(1)}`, m.admin)).total).toEqual({ new: 0, changed: 0, outdated: 0, gone: 0 })
}, 90_000)
