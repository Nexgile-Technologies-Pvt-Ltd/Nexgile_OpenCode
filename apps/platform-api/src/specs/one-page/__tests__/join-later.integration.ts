/**
 * DPH-7 on PostgreSQL, through HTTP: joining a feature with its second page (join.ts), who may, what speaks against it, and what happens later.
 *
 * - what speaks against joining is said in the list, and refused with the same reason, with nothing changed;
 * - roles, another organisation, a private project, the switch;
 * - what was written since then is kept when joining is taken back, and when it cannot be taken back that is said;
 * - joined again the requirements have the same numbers; after 30 days the spec is gone, and its address still leads to the feature.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { PairReason } from '@nexgile/platform-client'
import { purgeSpecs } from '../../jobs.ts'
import { joinWorld, times, type JoinWorld } from './join-world.ts'
import { errorOf, good, pageOf, PAY, requirementsOf, SHIP } from './one-page-world.ts'

setDefaultTimeout(60_000)

let o: JoinWorld
beforeAll(async () => {
  o = await joinWorld('onepagelater')
}, 120_000)
afterAll(() => o?.close(), 60_000)
beforeEach(async () => {
  o.nextHour()
  await o.flip(true)
})

const HASH = 'a'.repeat(64)
const LATER = '2099-01-01T00:00:00Z'
/** A row of a table that another part of the product writes: what is not said gets a value of its type. */
async function row(table: string, values: Record<string, unknown>): Promise<void> {
  const columns = (await o.w.t.admin`
    select column_name as name, udt_name as type from information_schema.columns where table_schema = 'public' and table_name = ${table} and is_nullable = 'NO' and column_default is null`) as Array<{ name: string; type: string }>
  const some: Record<string, unknown> = { uuid: Bun.randomUUIDv7(), text: 'x', bool: false, int4: 1, int8: 1, numeric: 1, date: '2099-01-01', timestamptz: LATER, jsonb: {}, bytea: '\\x00', _uuid: '{}', _text: '{}' }
  const all: Record<string, unknown> = { ...Object.fromEntries(columns.map((c) => [c.name, c.name === 'org_id' ? o.A : some[c.type]])), ...values }
  await o.w.t.admin.begin(async (sql: typeof o.w.t.admin) => {
    // the other rows that it hangs on are of no interest here
    await sql`set local session_replication_role = replica`
    await sql`insert into ${sql(table)} ${sql(all)}`
  })
}

interface At {
  projectId: string
  feature: string
  spec: string
  requirements: string
  design: string
}
const used = (...uses: NonNullable<PairReason['uses']>): PairReason[] => [{ reason: 'used', uses }]
const AGAINST: Array<[string, PairReason[], (at: At) => Promise<unknown>]> = [
  ['an item that is being built', [{ reason: 'building', count: 1 }], (at) => o.w.t.admin`update work_items set status = 'in_progress' where id = (select id from work_items where spec_id = ${at.spec} order by number limit 1)`],
  ['an agent at work on the spec', [{ reason: 'agent' }], (at) => row('agent_jobs', { project_id: at.projectId, spec_id: at.spec, kind: 'review', status: 'running', base_versions: [] })],
  ['an agent at work on the page', [{ reason: 'agent' }], (at) => row('agent_jobs', { project_id: at.projectId, document_id: at.feature, kind: 'review', status: 'queued', base_versions: [] })],
  ['suggestions on both', [{ reason: 'suggestions', count: 2 }], async (at) => {
    for (const document_id of [at.feature, at.requirements]) await row('spec_suggestions', { project_id: at.projectId, document_id, source: 'agent', source_key: document_id, kind: 'insert' })
  }],
  ['a change that takes effect', [{ reason: 'rule_changes', count: 1 }], (at) => row('spec_rule_changes', { project_id: at.projectId, spec_id: at.spec, criterion_id: '1.1', action: 'change', status: 'active' })],
  ['a task that is no work item', [{ reason: 'tasks', count: 1 }], async (at) => {
    const { tasks } = await o.documentsOf(at.spec)
    await o.write(tasks, `${await o.markdownOf(tasks)}- [ ] 3. Tell the shop\n`, 'tasks')
  }],
  ['a signature', [{ reason: 'signed' }], (at) => row('approval_signatures', { project_id: at.projectId, spec_id: at.spec, phase: 'requirements', method: 'account', contracts: [], signed_local: '2026-12-30T10:00:00+01:00', text_sha256: HASH, seal_key: 'a'.repeat(16), seal: Buffer.alloc(32) })],
  ['a guest who reads one of the two', [{ reason: 'access' }], (at) => row('org_guest_grants', { project_id: at.projectId, spec_id: at.spec, role: 'viewer', guest_id: Bun.randomUUIDv7() })],
  ['a person it was shared with', [{ reason: 'access' }], (at) => row('spec_document_shares', { project_id: at.projectId, document_id: at.feature, user_id: o.P.nobody.userId, role: 'viewer' })],
  ['a mark that was taken off', [{ reason: 'access' }], (at) => row('document_mark_removals', { document_id: at.requirements, reason: 'It is known.' })],
  ['a frozen release', used('release'), (at) => row('spec_release_documents', { document_id: at.requirements, spec_id: at.spec, spec_slug: 'x', spec_title: 'x', spec_type: 'feature', kind: 'requirements' })],
  ['a planned release', used('release'), (at) => row('spec_releases', { project_id: at.projectId, kind: 'release', name: `R ${at.spec}`, scope: { type: 'specs', specIds: [at.spec] } })],
  ['a page that is published', used('publication'), (at) => row('spec_publications', { project_id: at.projectId, spec_id: at.spec, wanted: true })],
  ['what comes first', used('priorities'), (at) => row('requirement_scope', { project_id: at.projectId, document_id: at.requirements, anchor: '1' })],
  ['a goal', used('goals'), (at) => row('requirement_goals', { project_id: at.projectId, document_id: at.requirements, anchor: '1', status: 'proposed', source: 'person' })],
  ['a requirement that projects share', used('shared'), (at) => row('shared_requirements', { project_id: at.projectId, document_id: at.requirements, anchor: '1' })],
  ['a ticket', used('tracker'), (at) => row('plan_tickets', { spec_id: at.spec, level: 'epic', asked_title: HASH })],
  ['a request of another team', used('request'), (at) => row('project_requests', { project_id: at.projectId, spec_id: at.spec })],
  ['an answer to feedback', used('feedback'), (at) => row('feedback_theme_answers', { project_id: at.projectId, spec_id: at.spec, answer: 'write' })],
  ['a link of feedback', used('feedback'), (at) => row('feedback_links', { project_id: at.projectId, from_kind: 'item', to_kind: 'spec', to_id: at.spec })],
  ['a step of a move', used('move'), (at) => row('parity_steps', { project_id: at.projectId, spec_id: at.spec })],
  ['a mark of a contract', used('contract'), (at) => row('contract_scope_marks', { project_id: at.projectId, spec_id: at.spec, mark: 'internal' })],
  ['examples of the right answer', used('examples'), (at) => row('ai_target_cases', { spec_id: at.spec, criterion_id: '1.1', kind: 'right' })],
  ['a rehearsal', used('rehearsal'), (at) => row('spec_migration_rehearsals', { project_id: at.projectId, spec_id: at.spec, checks: [] })],
  ['a feature that is switched off', used('retirement'), (at) => row('feature_retirement_work', { project_id: at.projectId, spec_id: at.spec, decision: 'stops' })],
  ['a summary', used('summary'), (at) => row('document_summaries', { project_id: at.projectId, of_kind: 'spec', of_id: at.spec, sources: [] })],
  ['two designs', [{ reason: 'two_designs' }], async (at) => {
    await o.write(at.design, '# Design: x\n\n## Overview\n\nOne table.\n', 'design')
    await o.w.t.admin`update spec_documents set design_feature_id = ${at.feature} where id = (select id from spec_documents where project_id = ${at.projectId} and kind = 'system_design' and name = 'some-design')`
  }],
  ['two things at once', [{ reason: 'signed' }, { reason: 'used', uses: ['release', 'goals'] }], async (at) => {
    await row('approval_signing_requests', { project_id: at.projectId, spec_id: at.spec, phase: 'requirements' })
    await row('spec_release_approvals', { spec_id: at.spec, phase: 'requirements' })
    await row('requirement_goals', { project_id: at.projectId, document_id: at.requirements, anchor: '1', status: 'proposed', source: 'person' })
  }],
]

describe('what speaks against joining', () => {
  test('each reason is in the list, the join is refused with it, and nothing is changed', async () => {
    const projectId = await o.project()
    good(await o.call(o.P.editor, 'POST', `/spec-projects/${projectId}/documents`, { kind: 'system_design', name: 'some-design', title: 'Some design', scope: 'feature', featureId: await o.feature(projectId, 'Other', pageOf('Other', 'OTH', [PAY]), 'other') }), 201)
    const made = new Map<string, At & { what: string; reasons: PairReason[] }>()
    for (const [i, [what, reasons, make]] of AGAINST.entries()) {
      if (i % 12 === 11) o.nextHour()
      const { feature, spec } = await o.pair(projectId, `Pair ${String(i).padStart(2, '0')}`)
      const docs = await o.documentsOf(spec.id)
      await o.write(docs.tasks, '# Implementation Plan\n\n- [ ] 1. Take a card\n  - _Requirements: 1.1_\n- [ ] 2. Keep the address\n  - _Requirements: 2.1_\n', 'tasks')
      good(await o.call(o.P.editor, 'POST', `/specs/${spec.id}/work-items/generate`))
      const at = { projectId, feature, spec: spec.id, requirements: docs.requirements, design: docs.design }
      await make(at)
      made.set(feature, { ...at, what, reasons })
    }
    const free = await o.pair(projectId, 'Free')
    const { pairs, total } = await o.listOf(projectId)
    expect(total).toBe(AGAINST.length + 1)
    const told = new Map(pairs.map((p) => [p.featureId, p.reasons]))
    expect([...made.values()].map((m) => [m.what, told.get(m.feature)])).toEqual([...made.values()].map((m) => [m.what, m.reasons]))
    expect(told.get(free.feature)).toEqual([])
    for (const m of made.values()) {
      const [page, answer] = [await o.markdownOf(m.feature), await o.join(projectId, m.feature, m.spec)]
      expect([m.what, answer.status, answer.body.error?.details]).toEqual([m.what, 409, { reason: m.reasons[0]!.reason, reasons: m.reasons }])
      expect(await o.markdownOf(m.feature)).toBe(page)
    }
    expect([...(await o.w.t.admin`select id from feature_joins where project_id = ${projectId}`)]).toEqual([])
    good(await o.join(projectId, free.feature, free.spec.id))
  })

  test('something that begins in between: it is refused at the last moment, and goes on when that is over', async () => {
    const projectId = await o.project()
    const { feature, spec } = await o.pair(projectId, 'Checkout')
    const { joinPair } = await import('../join.ts')
    const jobs = async (step: string) => {
      if (step === 'written') await row('agent_jobs', { project_id: projectId, spec_id: spec.id, kind: 'review', status: 'running', base_versions: [] })
    }
    await expect(joinPair(o.env(jobs), o.A, o.editor(), { projectId, featureId: feature, specId: spec.id })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'agent' } })
    good(await o.bySlug(projectId, spec.slug))
    expect(await o.listOf(projectId)).toMatchObject({ pairs: [{ isBegun: true, reasons: [{ reason: 'agent' }] }] })
    await o.w.t.admin`delete from agent_jobs where spec_id = ${spec.id}`
    good(await o.join(projectId, feature, spec.id))
    expect(times(await o.markdownOf(feature), PAY.criteria[0]!)).toBe(1)
  })

  test('what was approved, or is asked for, is said: it does not go along', async () => {
    const projectId = await o.project()
    const [a, b, c] = [await o.pair(projectId, 'Approved'), await o.pair(projectId, 'Asked'), await o.pair(projectId, 'Neither')]
    await o.w.t.admin`update specs set workflow = workflow || '{"approvals": {"requirements": {"at": "2026-12-01T00:00:00Z"}}}' where id = ${a.spec.id}`
    await row('spec_review_requests', { project_id: projectId, spec_id: b.spec.id, phase: 'requirements', requested_of: `{${o.P.owner.userId}}` })
    expect((await o.listOf(projectId)).pairs.map((p) => [p.featureTitle, p.approval, p.reasons])).toEqual([
      ['Approved', 'given', []],
      ['Asked', 'asked', []],
      ['Neither', null, []],
    ])
    good(await o.join(projectId, a.feature, a.spec.id))
    expect([...(await o.w.t.admin`select lock from spec_documents where id = ${a.feature}`)]).toMatchObject([{ lock: 'none' }])
    void c
  })
})

describe('who may', () => {
  test('an editor joins and takes back; others read where the text went, and nobody else sees that there is something', async () => {
    const projectId = await o.project()
    const { feature, spec } = await o.pair(projectId, 'Checkout')
    const path = `/spec-projects/${projectId}/feature-pairs`
    for (const who of [o.P.viewer, o.P.commenter]) {
      expect(errorOf(await o.call(who, 'GET', path))).toEqual([403, 'forbidden'])
      expect(errorOf(await o.join(projectId, feature, spec.id, who))).toEqual([403, 'forbidden'])
    }
    for (const who of [o.P.nobody, o.P.outsider]) {
      expect((await o.call(who, 'GET', path)).status).toBe(404)
      expect((await o.join(projectId, feature, spec.id, who)).status).toBe(404)
    }
    const { joinId } = good(await o.join(projectId, feature, spec.id)).body
    for (const who of [o.P.viewer, o.P.commenter]) {
      expect(errorOf(await o.takeBack(projectId, joinId, who))).toEqual([403, 'forbidden'])
      expect((await o.bySlug(projectId, spec.slug, who)).body.error.details.movedTo.featureId).toBe(feature)
    }
    const nobody = await o.bySlug(projectId, spec.slug, o.P.nobody)
    expect([nobody.status, nobody.body.error.details]).toEqual([404, undefined])
    // a join of another project is none of this one
    const other = await o.project()
    expect(errorOf(await o.takeBack(other, joinId))).toEqual([404, 'not_found'])
    good(await o.takeBack(projectId, joinId, o.P.editor2))
  })

  test('with the switch off nothing is joined; what was joined keeps leading to the feature', async () => {
    const projectId = await o.project()
    const { feature, spec } = await o.pair(projectId, 'Checkout')
    const { joinId } = good(await o.join(projectId, feature, spec.id)).body
    await o.flip(false)
    for (const res of [await o.call(o.P.editor, 'GET', `/spec-projects/${projectId}/feature-pairs`), await o.join(projectId, feature, spec.id), await o.takeBack(projectId, joinId)]) expect(errorOf(res)).toEqual([403, 'feature_disabled'])
    expect((await o.bySlug(projectId, spec.slug)).body.error.details.movedTo.featureId).toBe(feature)
  })
})

describe('later', () => {
  test('what was written since then is in the history when joining is taken back; what was said and made stays', async () => {
    const projectId = await o.project()
    const { feature, spec } = await o.pair(projectId, 'Checkout')
    const docs = await o.documentsOf(spec.id)
    await o.write(docs.design, '# Design: Checkout\n\n## Overview\n\nOne table.\n', 'design')
    const [before, requirements] = [await o.markdownOf(feature), await o.markdownOf(docs.requirements)]
    const { joinId } = good(await o.join(projectId, feature, spec.id)).body
    const [design] = (await o.w.t.admin`select id from spec_documents where design_feature_id = ${feature} and deleted_at is null`) as Array<{ id: string }>
    await o.write(feature, (await o.markdownOf(feature)).replace('charge the card once.', 'charge the card once, and send a receipt.'))
    await o.write(design!.id, '# Checkout\n\n## Overview\n\nTwo tables.\n', 'system_design')
    const [onPage, onDesign] = [await o.comment(feature, 'A receipt?', 'send a receipt'), await o.comment(design!.id, 'Why two?', 'Two tables')]

    good(await o.takeBack(projectId, joinId))
    expect([await o.markdownOf(feature), await o.markdownOf(docs.requirements)]).toEqual([before, requirements])
    const named = async (documentId: string) => (await o.w.t.admin`select name, markdown from spec_document_versions where document_id = ${documentId} and name is not null order by created_at`) as Array<{ name: string; markdown: string }>
    expect((await named(feature)).map((v) => v.name)).toEqual(['Before it was joined with its second page', 'Before joining was taken back'])
    expect((await named(feature)).at(-1)!.markdown).toContain('and send a receipt.')
    expect((await named(docs.design)).at(-1)).toMatchObject({ name: 'The design of the feature, before joining was taken back', markdown: expect.stringContaining('Two tables.') })
    const threads = (await o.w.t.admin`select id, document_id from spec_comment_threads where id in ${o.w.t.admin([onPage.id, onDesign.id])} order by created_at`) as unknown[]
    expect([...threads]).toEqual([{ id: onPage.id, document_id: feature }, { id: onDesign.id, document_id: docs.design }])
    expect([...(await o.w.t.admin`select 1 from feature_join_rows where join_id = ${joinId}`)]).toEqual([])
    expect((await o.listOf(projectId)).joined).toEqual([])
  })

  /** The numbers of the requirements and criteria that the page has now, each with its words. */
  const numbersOf = async (projectId: string, feature: string) => {
    await o.listOf(projectId)
    const rows = (await o.w.t.admin`select ref, text from feature_rules where document_id = ${feature} and gone_at is null and ref is not null order by ref`) as Array<{ ref: string; text: string }>
    return rows.map((r) => [r.ref, r.text] as const)
  }
  test.each([
    ['numbers that the platform gave', {}, ['AC-CHK-001.1', 'AC-CHK-001.2', 'AC-CHK-002.1', 'REQ-CHK-001', 'REQ-CHK-002']],
    // the first requirement stands on both pages, and the spec has one criterion more; the second one brings a number of its own
    [
      'one that both pages have, and a number that the spec gave',
      { page: pageOf('Checkout', 'CHK', [{ ...PAY, criteria: [PAY.criteria[0]!] }]), requirements: requirementsOf('Checkout', [PAY, SHIP]).replace('Requirement 2:', 'REQ-CHK-007:') },
      ['AC-CHK-001.1', 'AC-CHK-001.2', 'AC-CHK-007.1', 'REQ-CHK-001', 'REQ-CHK-007'],
    ],
  ])('joined again: the requirements have the numbers that they had (%s)', async (_, texts, refs) => {
    const projectId = await o.project()
    const { feature, spec } = await o.pair(projectId, 'Checkout', texts)
    const first = good(await o.join(projectId, feature, spec.id)).body
    const had = await numbersOf(projectId, feature)
    expect(had.map(([ref]) => ref)).toEqual(refs)
    good(await o.takeBack(projectId, first.joinId))
    const second = good(await o.join(projectId, feature, spec.id)).body
    expect(second).toMatchObject({ isNew: true })
    expect(second.joinId).not.toBe(first.joinId)
    expect(await numbersOf(projectId, feature)).toEqual(had)
  })

  test('it says why it cannot be taken back: the page is approved, a newer spec has the address, 30 days are over', async () => {
    const projectId = await o.project()
    const { feature, spec } = await o.pair(projectId, 'Checkout')
    const talk = await o.comment(spec.requirementsId, 'Which cards?', 'charge the card once')
    const { joinId } = good(await o.join(projectId, feature, spec.id)).body
    const why = async () => {
      const res = await o.takeBack(projectId, joinId)
      return [res.status, res.body.error?.details?.reason]
    }
    await o.w.t.admin`update spec_documents set lock = 'approved' where id = ${feature}`
    expect(await why()).toEqual([409, 'page_approved'])
    await o.w.t.admin`update spec_documents set lock = 'none' where id = ${feature}`

    // a new change may have the address that the old second page had: then it is the address of that one
    const newer = await o.spec(projectId, 'Checkout', requirementsOf('Checkout', [SHIP]), [feature])
    expect(newer.slug).toBe(spec.slug)
    expect(good(await o.bySlug(projectId, spec.slug)).body.id).toBe(newer.id)
    expect(await why()).toEqual([409, 'slug_taken'])
    await o.w.t.admin`update specs set slug = 'checkout-again' where id = ${newer.id}`

    // 30 days later; nobody is signed in that long, so the join is made older
    await o.w.t.admin`update feature_joins set joined_at = joined_at - interval '30 days' where id = ${joinId}`
    expect(await why()).toEqual([409, 'too_late'])
    expect(await o.listOf(projectId)).toMatchObject({ joined: [], joinedTotal: 0 })
    // of what went along only ids and numbers are kept, and those no longer than the spec
    const kept = async () => (await o.w.t.admin`select count(*)::int as n from feature_join_rows where join_id = ${joinId}`) as Array<{ n: number }>
    expect((await kept())[0]!.n).toBeGreaterThan(0)
    expect(JSON.stringify([...(await o.w.t.admin`select ids from feature_joins where id = ${joinId}`)])).not.toContain('Pay by card')
    // the spec is deleted for good, with nothing of what went to the page
    while ((await purgeSpecs(o.w.t.db, o.w.clock.now + 30 * 86_400_000 + 1000)).specs > 0);
    expect([...(await o.w.t.admin`select 1 from specs where id = ${spec.id}`)]).toEqual([])
    expect([...(await kept())]).toEqual([{ n: 0 }])
    expect((await o.bySlug(projectId, spec.slug)).body.error.details.movedTo).toMatchObject({ featureId: feature, design: null })
    expect((good(await o.call(o.P.viewer, 'GET', `/documents/${feature}/comment-threads`)).body.items as unknown[])).toMatchObject([{ id: talk.id }])
    expect(await o.markdownOf(feature)).toContain('Pay by card')
    expect(await why()).toEqual([409, 'too_late'])
  })

  test('the feature is renamed, or deleted: its old second page leads to it as long as it is there', async () => {
    const projectId = await o.project()
    const { feature, spec } = await o.pair(projectId, 'Checkout')
    const { joinId } = good(await o.join(projectId, feature, spec.id)).body
    await o.w.t.admin`update spec_documents set title = 'Paying', name = 'paying' where id = ${feature}`
    expect((await o.bySlug(projectId, spec.slug)).body.error.details.movedTo).toMatchObject({ featureName: 'paying', featureTitle: 'Paying' })
    await o.w.t.admin`update spec_documents set deleted_at = ${new Date(o.w.clock.now)} where id = ${feature}`
    const gone = await o.bySlug(projectId, spec.slug)
    expect([gone.status, gone.body.error.details]).toEqual([404, undefined])
    expect((await o.takeBack(projectId, joinId)).status).toBe(404)
    await o.w.t.admin`update spec_documents set deleted_at = null where id = ${feature}`
    good(await o.takeBack(projectId, joinId))
    good(await o.bySlug(projectId, spec.slug))
  })
})
