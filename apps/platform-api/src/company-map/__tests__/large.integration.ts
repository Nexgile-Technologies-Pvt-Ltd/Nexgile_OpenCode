/**
 * A large company map (CMP-1): 10,000 entries, of which somebody sees a part. The list with a filter and a word has to answer in under 200 ms for 95 of 100 requests. With
 * `COMPANY_MAP_TEST_ENTRIES=20000` it measures a map that is full (on 2027-01-01: at most 199 ms).
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { COMPANY_MAP_LIMITS, type CompanyMapKind } from '@nexgile/platform-client'
import { digestOf } from '../../studio/ontology/store.ts'
import { putDrafts, type CompanyFind } from '../drafts.ts'
import { companyWorld, from, WORDS, type CompanyWorld } from './company-world.ts'

const N = Number(process.env.COMPANY_MAP_TEST_ENTRIES ?? 10_000)
const AREAS = ['Sales', 'Finance', 'Service', 'Stock', null]
const TOPICS = ['invoice', 'customer', 'delivery', 'warranty', 'discount', 'supplier', 'contract', 'forecast']
let m: CompanyWorld
beforeAll(async () => {
  m = await companyWorld('large')
  for (const name of ['CRM', 'ERP', 'Shop']) await m.source(name)
  await m.source('Payroll', [])
  const env = { audit: m.w.deps.auditSink, now: m.w.deps.now }
  const act = { audit: { type: 'system' as const, id: null }, meta: { requestId: null, ip: null, userAgent: null } }
  const sources = ['crm', 'erp', 'shop', 'payroll']
  const finds: CompanyFind[] = Array.from({ length: N }, (_, n) => {
    const kind: CompanyMapKind = n < 2_000 ? 'object' : n % 5 === 0 ? 'link' : n % 5 === 1 ? 'rule' : 'number'
    const id = `${TOPICS[n % TOPICS.length]}-${n}`
    const source = sources[n < 2_000 ? n % 4 : (n % 2_000) % 4]!
    const table = n % 2_000
    const words = kind === 'number' ? { ...WORDS.number(id), object: `${TOPICS[table % TOPICS.length]}-${table}` } : kind === 'link' ? { ...WORDS.link(id), from: { object: `${TOPICS[table % TOPICS.length]}-${table}`, fields: ['number'] }, to: { object: 'invoice-0', fields: ['number'] } } : WORDS[kind](id)
    return { kind, content: { ...words, id, title: `${TOPICS[n % TOPICS.length]} ${n}`, source: from(source, `t.${id}`) } as CompanyFind['content'], area: AREAS[n % AREAS.length]! }
  })
  const started = performance.now()
  await m.inA((tx) => putDrafts(env, tx, act, { userId: m.owner.userId, standing: { role: 'owner' }, isPerson: false }, { from: 'from-sql', finds, standing: { owner: 'role:sales-lead', valid: { from: '2027-01-01', until: null } }, writer: null }))
  console.info(`${N} finds into an empty map: ${Math.round(performance.now() - started)} ms`)
  // every second one counts, as if somebody had approved them over the years
  await m.w.t.admin`update company_map_entries set state = 'approved', counts = true where org_id = ${m.c.orgA.id} and right(entry_id, 1) in ('0', '2', '4', '6', '8')`
  await m.w.t.admin`
    insert into company_map_texts (org_id, kind, entry_id, from_version, state, revision, content, digest, about, title, owner, area, risk, rank, alone, sources, words, names, own, needs, changed, updated_at)
    select org_id, kind, entry_id, 1, 'approved', revision, content, digest, '{"approved": {"by": {"kind": "person", "id": "person:x", "roles": []}, "at": "2027-01-01T00:00:00.000Z", "digest": "x"}}', title, owner, area, risk, rank, alone, sources, words, names, own, needs, changed, updated_at
    from company_map_entries where org_id = ${m.c.orgA.id} and state = 'approved'`
  await m.w.t.admin`analyze company_map_entries, company_map_texts`
}, 120_000)
afterAll(async () => { await m?.w.close() }, 60_000)

test('the list with a filter and a word', async () => {
  const slow: unknown[] = []
  const queries = ['?state=all&area=Sales&search=invoice', '?state=all&kind=number&search=warranty+1', '?state=draft&source=database+crm&search=customer', '?state=approved&owner=role:sales-lead&search=contract', '?state=all', '?state=all&search=7', '?state=open&kind=rule&area=Finance']
  for (const who of [m.admin, m.editor, m.viewer]) {
    for (const query of queries) {
      const times: number[] = []
      for (let n = 0; n < 8; n++) {
        const started = performance.now()
        const answer = await m.w.call(who, 'GET', m.url(query))
        times.push(performance.now() - started)
        if (answer.status !== 200) throw new Error(answer.text)
      }
      times.sort((a, b) => a - b)
      const p95 = times[Math.ceil(times.length * 0.95) - 1]!
      const list = await m.list(query, who)
      console.info(`${who === m.viewer ? 'viewer' : who === m.admin ? 'admin' : 'editor'} ${query}: ${list.total} entries, median ${Math.round(times[4]!)} ms, p95 ${Math.round(p95)} ms`)
      if (p95 > 200) slow.push([query, Math.round(p95)])
    }
  }
  expect(slow).toEqual([])
}, 60_000)
test('somebody who does not see one source gets the right numbers, and every page of the list once', async () => {
  const all = await m.list('?state=all')
  const some = await m.list('?state=all', m.editor)
  expect(all.total).toBe(N)
  expect(some.total).toBeLessThan(N)
  const seen = new Set<string>()
  let pages = 0
  for (let next: string | null = null; ; ) {
    const page = await m.list(`?state=all&limit=100&kind=object${next ? `&after=${encodeURIComponent(next)}` : ''}`, m.editor)
    for (const { kind, id } of page.entries) { expect(seen.has(`${kind}/${id}`)).toBe(false); seen.add(`${kind}/${id}`) }
    pages++
    next = page.next
    if (!next) break
  }
  expect([seen.size, pages]).toEqual([1_500, 15])
})
test('a full map takes no more, and a decision is as fast as in a small map', async () => {
  await m.w.t.admin`
    insert into company_map_entries select (jsonb_populate_record(e, jsonb_build_object('entry_id', 'filler-' || n))).* from company_map_entries e, generate_series(1, ${COMPANY_MAP_LIMITS.entries - N}::int) n
    where e.org_id = ${m.c.orgA.id} and e.kind = 'object' and e.entry_id = 'customer-1'`
  expect((await m.w.call(m.editor, 'POST', m.url('/entries'), { kind: 'object', content: { ...WORDS.object('more'), source: from('crm', 'more') } })).body.error.code).toBe('limit_reached')
  // nor by a program, and nor by the way back of something that was taken out
  const found = await m.w.call(m.editor, 'POST', m.url('/drafts'), { from: 'from-sql', entries: [{ kind: 'object', content: { ...WORDS.object('more'), id: 'more', source: from('crm', 'more') } }] })
  expect([found.status, found.body.error?.code]).toEqual([(await m.w.call(m.editor, 'POST', m.url('/entries'), { kind: 'object', content: { ...WORDS.object('more'), source: from('crm', 'more') } })).status, 'limit_reached'])
  const [out, draft] = (await m.list('?state=draft&kind=object')).entries
  await m.decide(`object/${out!.id}`, { decision: 'take_out', revision: out!.revision, note: '' })
  const taken = await m.w.call(m.editor, 'POST', m.url('/entries'), { kind: 'object', content: { ...WORDS.object('last'), id: 'last', source: from('crm', 'last') } })
  expect(taken.status).toBe(201)
  const back = { decision: 'bring_back', revision: (await m.entry(`object/${out!.id}`)).revision } as const
  expect((await m.send(`object/${out!.id}`, back)).body.error.code).toBe('limit_reached')
  await m.decide('object/last', { decision: 'take_out', revision: 1, note: '' })
  expect((await m.decide(`object/${out!.id}`, back)).entry.state).toBe('draft')
  const started = performance.now()
  await m.approve(`object/${draft!.id}`)
  const ms = performance.now() - started
  console.info(`reading and approving one: ${Math.round(ms)} ms`)
  expect(ms).toBeLessThan(1_000)
  expect(await digestOf({ kind: 'object', content: (await m.entry(`object/${draft!.id}`)).content as never })).toBeString()
})
