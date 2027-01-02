/**
 * A company map with 1,000 entries beside a document that names 500 of them (USE-5): the words of a document are there in well under a second for 95 of 100 requests, for somebody who may see all of them,
 * for somebody who may see a part, and for a guest. Run by `bun run test:platform`; the times are printed.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { guestRows } from '../../../../test/helpers/guests.ts'
import { addMember, type Person, uniqueEmail } from '../../../../test/helpers/two-orgs.ts'
import { companyWorld, type CompanyWorld, from } from '../../../company-map/__tests__/company-world.ts'
import { type CompanyFind, putDrafts } from '../../../company-map/drafts.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember } from '../../store.ts'
import { mapReadsEnv } from '../jobs.ts'
import { readDocuments } from '../reads.ts'

const [N, NAMED, TIMES] = [1_000, 500, 20]
let m: CompanyWorld
let project = ''
let guest: Person
let mia: Person
beforeAll(async () => {
  m = await companyWorld('mapwordslarge')
  const org = m.c.orgA.id
  ;[mia, guest] = [await m.w.signIn(uniqueEmail('mia')), await m.w.signIn(uniqueEmail('guest', 'guests.test'))]
  await addMember(m.w, org, mia, 'editor')
  const sources = [await m.source('CRM'), await m.source('ERP', [m.editor])]
  const finds: CompanyFind[] = Array.from({ length: N - 1 }, (_, n) => ({
    kind: 'word', content: { id: `article-${n}`, title: `Article ${n}`, also: [`Artikel ${n}`], description: `What somebody can order within ${n} days.`, source: { kind: 'database', ref: sources[n % 2]! } }, area: null,
  }))
  const act = { audit: { type: 'system' as const, id: null }, meta: { requestId: null, ip: null, userAgent: null } }
  await m.inA((tx) => putDrafts({ audit: m.w.deps.auditSink, now: m.w.deps.now }, tx, act, { userId: m.owner.userId, standing: { role: 'owner' }, isPerson: false }, { from: 'from-sql', finds, standing: { owner: 'role:sales-lead', valid: { from: '2026-01-01', until: null } }, writer: null }))
  const owner = { userId: m.editor.userId, source: 'person' as const }
  const ctx = { audit: m.w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => m.w.clock.now }
  project = await m.w.t.db.withOrg(org, async (tx) => {
    const made = await createProject(tx, ctx, owner, { name: 'Large', key: 'LRG', description: '', visibility: 'private' })
    await putMember(tx, ctx, owner, made.id, mia.userId, 'editor')
    return made.id
  }, { userId: m.editor.userId })
  const spec = await m.w.call(m.editor, 'POST', `/api/v1/orgs/${org}/spec-projects/${project}/specs`, { name: 'Large', type: 'feature' })
  const document = (spec.body.documents as Array<{ id: string; kind: string }>).find(({ kind }) => kind === 'requirements')!.id
  const markdown = `# Requirements\n\n## Requirements\n\n${Array.from({ length: NAMED }, (_, n) => `### Requirement ${n + 1}\n\n#### Acceptance Criteria\n\n1. WHEN article ${n} is sold THEN THE SYSTEM SHALL say so\n\n`).join('')}`
  await m.w.t.admin`update spec_documents set markdown = ${markdown}, markdown_sha256 = ${new Bun.CryptoHasher('sha256').update(markdown).digest('hex')}, size_bytes = ${Buffer.byteLength(markdown)}, revision = revision + 1 where id = ${document}`
  await guestRows(m.w.t.admin, { orgId: org, projectId: project, by: m.editor.userId, role: 'editor', now: m.w.clock.now, userId: guest.userId, email: guest.email })
  expect((await m.w.call(m.editor, 'PATCH', `/api/v1/orgs/${org}/spec-projects/${project}/settings`, { companyMap: { guests: true } })).status).toBe(200)
  // one by hand, which makes a version, and the others as their approvals would leave them
  await m.addApproved(`word/article-${N - 1}`, { title: `Article ${N - 1}`, stands_for: undefined, source: from('erp') })
  await m.w.t.admin`update company_map_entries set state = 'approved', counts = true where org_id = ${org}`
  await m.w.t.admin`
    insert into company_map_texts (org_id, kind, entry_id, from_version, to_version, state, revision, content, digest, meaning, about, title, owner, area, risk, rank, alone, sources, words, names, own, needs, changed, updated_at)
    select org_id, kind, entry_id, 1, null, state, revision, content, digest, digest, '{"approved": {"by": {"kind": "person", "id": "person:x", "roles": []}, "at": "2026-01-01T00:00:00.000Z", "digest": "x"}}', title, owner, area, risk, rank, alone, sources, words, names, own, needs, 1, now()
    from company_map_entries e where org_id = ${org} and not exists (select 1 from company_map_texts t where t.org_id = e.org_id and t.kind = e.kind and t.entry_id = e.entry_id)`
  await m.w.t.admin`analyze company_map_entries, company_map_texts`
}, 120_000)
afterAll(() => m?.w.close(), 60_000)

test(`${N} entries and a document that names ${NAMED} of them: who gets how many, and how soon`, async () => {
  const org = m.c.orgA.id
  const began = performance.now()
  await readDocuments(mapReadsEnv(m.w.deps), (run) => m.w.t.db.withOrg(org, run, { name: 'test.read' }), new AbortController().signal)
  const read = performance.now() - began
  const [used] = (await m.w.t.admin`select count(*)::int as n from spec_map_reads, jsonb_object_keys(entries) where org_id = ${org}`) as Array<{ n: number }>
  expect(used).toEqual({ n: NAMED })
  const said: string[] = [`read once: ${Math.round(read)} ms`]
  for (const [name, who, sees] of [['whoever sees all', m.editor, N], ['somebody who may not ask the ERP', mia, N / 2], ['a guest', guest, NAMED / 2]] as const) {
    const times: number[] = []
    for (let i = 0; i < TIMES; i++) {
      // the requests of one person in a minute are limited
      m.w.clock.now += 10_000
      const from = performance.now()
      const { body } = await m.w.call(who, 'GET', `/api/v1/orgs/${org}/spec-projects/${project}/map-words`)
      times.push(performance.now() - from)
      expect([name, (body.items as unknown[]).length]).toEqual([name, sees])
    }
    const p95 = times.sort((a, b) => a - b)[Math.ceil(TIMES * 0.95) - 1]!
    said.push(`${name}: p95 ${Math.round(p95)} ms`)
    expect(p95).toBeLessThan(1_000)
  }
  console.info(said.join(', '))
}, 90_000)
