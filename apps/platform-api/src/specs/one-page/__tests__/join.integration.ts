/**
 * DPH-7 on PostgreSQL, through HTTP: a project from before, whose features have a second page of the same name, joins them (join.ts).
 *
 * - everything goes to the page: requirements, comments at their words, sources, answered cases, work items, tests, the design, links, versions;
 * - the old address and the links in other texts lead to the feature;
 * - taking it back puts every row of the organisation back as it was;
 * - it goes on after a stop at each step, with two people at once, and while somebody writes;
 * What speaks against joining, who may do it and what happens later: join-later.integration.ts. Twenty pairs: join-many.integration.ts.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { answeredOrWaiting } from '../../../../test/helpers/at-once.ts'
import { syncFeatureRules } from '../../feature-rules.ts'
import { indexForActivity } from '../../search/index.ts'
import { joinPair, takeJoinBack } from '../join.ts'
import { joinWorld, times, type JoinWorld } from './join-world.ts'
import { errorOf, good, PAY, requirementsOf, SHIP } from './one-page-world.ts'

setDefaultTimeout(60_000)

let o: JoinWorld
beforeAll(async () => {
  o = await joinWorld('onepagejoin')
}, 120_000)
afterAll(() => o?.close(), 60_000)
beforeEach(async () => {
  o.nextHour()
  await o.flip(true)
})

/** A project from before with everything that can stand on a spec, and a page that names it. */
async function full() {
  const projectId = await o.project()
  const checkout = await o.feature(projectId, 'Checkout', '# Checkout\n\n## Overview\n\nHow an order is paid.\n\n## Requirements\n\n- The requirements come from its spec Checkout.\n', 'checkout')
  const spec = await o.spec(projectId, 'Checkout', requirementsOf('Checkout', [PAY, SHIP]).replace('\n\n## Requirement 1', '\n\n## Introduction\n\nEvery shop needs this.\n\n## Requirement 1'), [checkout])
  const docs = await o.documentsOf(spec.id)
  await o.write(docs.design, '# Design: Checkout\n\n## Overview\n\nA payment service with one table.\n\n## Data\n\nThe table `payments`.\n', 'design')
  await o.write(docs.tasks, '# Implementation Plan\n\n- [ ] 1. Take a card\n  - _Requirements: 1.1, 1.2_\n- [ ] 2. Keep the address\n  - _Requirements: 2.1_\n', 'tasks')
  good(await o.call(o.P.editor, 'POST', `/specs/${spec.id}/work-items/generate`))
  const threads = {
    criterion: (await o.comment(docs.requirements, 'Which cards?', 'charge the card once')).id,
    heading: (await o.comment(docs.requirements, 'Is this one thing?', 'Requirement 1: Pay by card')).id,
    page: (await o.comment(docs.requirements, 'Good.')).id,
    design: (await o.comment(docs.design, 'Which engine?', 'one table')).id,
    tasks: (await o.comment(docs.tasks, 'Who does it?', 'Take a card')).id,
  }
  const source = good(await o.call(o.P.editor, 'POST', `/documents/${docs.requirements}/sources`, { anchor: '1.2', target: { kind: 'statement', statement: 'Agreed in the kick-off' } })).body
  good(await o.call(o.P.editor, 'PUT', `/spec-documents/${docs.requirements}/cases/no_right`, { requirement: { anchor: '2', title: SHIP.title }, state: 'not_needed', reason: 'There is one role only.', from: null }))
  const testCase = good(await o.call(o.P.editor, 'POST', `/spec-projects/${projectId}/test-cases`, { title: 'A refused card', steps: [{ action: 'Pay with a bad card', expected: 'It says so' }], criteria: [`${spec.slug}:1.2`] }), 201).body.testCase
  const pointId = good(await o.call(o.P.editor, 'POST', `/spec-projects/${projectId}/open-points`, { kind: 'assumption', title: 'Which currency?', assumed: 'Euro', links: [{ specId: spec.id }] }), 201).body.point.id as string
  const items = (await o.w.t.admin`select id, 'x' || number as key, title from work_items where spec_id = ${spec.id} order by number`) as Array<{ id: string; title: string }>
  // another page that leads to the spec
  const other = await o.feature(projectId, 'Accounts', '# Accounts\n\n## Overview\n\nSee [what is paid](../specs/checkout/requirements.md#requirement-1) and [how](../specs/checkout/design.md).\n', 'accounts')
  return { projectId, checkout, spec, docs, threads, source, testCase, pointId, items, other }
}

/** Every row of the organisation, without what only says when something was touched. */
async function rowsOf(): Promise<Map<string, Map<string, string>>> {
  const tables = (await o.w.t.admin`
    select c.table_name as name from information_schema.columns c join information_schema.tables t using (table_schema, table_name)
    where c.table_schema = 'public' and c.column_name = 'org_id' and t.table_type = 'BASE TABLE' order by 1`) as Array<{ name: string }>
  const out = new Map<string, Map<string, string>>()
  for (const { name } of tables) {
    if (/^(feature_joins|feature_join_rows|audit_.*|spec_activity.*|activity_.*|jobs|.*_updates|.*_snapshots|feature_rule_prefixes|spec_doc_clients|rate_.*|usage_.*)$/.test(name)) continue
    const rows = (await o.w.t.admin`select (to_jsonb(t) - '{updated_at,version,revision,facts_revision,depth_revision,rules_revision,authors_upto_update_id,upto_update_id,text_changed_at,last_read_at}'::text[])::text as row from ${o.w.t.admin(name)} t where org_id = ${o.A}`) as Array<{ row: string }>
    out.set(name, new Map(rows.map(({ row }) => [row, row])))
  }
  return out
}
/** What is there no more, and what is new, by table. */
function changesOf(before: Map<string, Map<string, string>>, after: Map<string, Map<string, string>>) {
  const out: Record<string, { gone: unknown[]; made: unknown[] }> = {}
  for (const [name, rows] of before) {
    const now = after.get(name)!
    const gone = [...rows.keys()].filter((r) => !now.has(r)).map((r) => JSON.parse(r))
    const made = [...now.keys()].filter((r) => !rows.has(r)).map((r) => JSON.parse(r))
    if (gone.length + made.length > 0) out[name] = { gone, made }
  }
  return out
}

describe('joining a feature with its second page', () => {
  test('everything of the spec goes to the page, and its addresses lead there', async () => {
    const s = await full()
    const { pairs, total, joined } = await o.listOf(s.projectId)
    expect({ total, joined }).toEqual({ total: 1, joined: [] })
    expect(pairs).toEqual([
      { featureId: s.checkout, featureName: 'checkout', featureTitle: 'Checkout', specId: s.spec.id, specSlug: s.spec.slug, specTitle: 'Checkout', reasons: [], isBegun: false, counts: { requirements: 2, comments: 5, items: 2, tests: 1 }, approval: null },
    ])
    const res = good(await o.join(s.projectId, s.checkout, s.spec.id))
    expect(res.body).toMatchObject({ featureId: s.checkout, isNew: true })

    const text = await o.markdownOf(s.checkout)
    for (const words of ['How an order is paid.', 'Every shop needs this.', ...PAY.criteria, ...SHIP.criteria]) expect(text).toContain(words)
    expect(text).not.toContain('come from its spec')
    const numbers = [...text.matchAll(/REQ-[A-Z]+-\d{3}/g)].map((m) => m[0])
    expect(new Set(numbers).size).toBe(2)
    const [pay, ship] = [...new Set(numbers)] as [string, string]
    const criterion = (requirement: string, n: number) => `${requirement.replace('REQ', 'AC')}.${n}`

    // the comments stand at their words
    const talk = good(await o.call(o.P.viewer, 'GET', `/documents/${s.checkout}/comment-threads?status=open`)).body.items as Array<{ id: string; orphanedAt: string | null; anchor: { quote?: { exact: string } } }>
    expect(new Map(talk.map((t) => [t.id, [t.orphanedAt, t.anchor.quote?.exact ?? null]]))).toEqual(
      new Map<string, [string | null, string | null]>([
        [s.threads.criterion, [null, 'charge the card once']],
        [s.threads.heading, [null, `${pay}: Pay by card`]],
        [s.threads.page, [null, null]],
        [s.threads.tasks, [expect.any(String), 'Take a card']],
      ]),
    )
    const [design] = (await o.w.t.admin`select id, name, title, markdown from spec_documents where design_feature_id = ${s.checkout} and deleted_at is null`) as Array<{ id: string; name: string; title: string; markdown: string }>
    expect(design).toMatchObject({ name: 'checkout', title: 'Checkout' })
    expect(design!.markdown).toContain('A payment service with one table.')
    expect((good(await o.call(o.P.viewer, 'GET', `/documents/${design!.id}/comment-threads`)).body.items as unknown[])).toMatchObject([{ id: s.threads.design, orphanedAt: null }])

    // sources, answered cases, work items, tests, open points
    const sources = good(await o.call(o.P.viewer, 'GET', `/documents/${s.checkout}/sources`)).body
    expect(JSON.stringify(sources)).toContain(s.source.id)
    expect((await o.w.t.admin`select document_id, anchor, anchor_gone_at from requirement_sources where id = ${s.source.id}`)[0]).toEqual({ document_id: s.checkout, anchor: criterion(pay, 2), anchor_gone_at: null })
    const cases = good(await o.call(o.P.viewer, 'GET', `/spec-documents/${s.checkout}/cases`)).body.requirements as Array<{ anchor: string; cases: Array<{ caseId: string; state: string; reason: string | null }> }>
    expect(cases.find((r) => r.anchor === ship)!.cases.find((c) => c.caseId === 'no_right')).toMatchObject({ state: 'not_needed', reason: 'There is one role only.' })
    const next = good(await o.call(o.P.viewer, 'GET', `/documents/${s.checkout}/next`)).body
    expect(next).toMatchObject({ isDraft: true, requirements: 2, work: 'planned', pair: null, counts: { items: 2, done: 0 } })
    const items = (await o.w.t.admin`select title, spec_id, requirement_ids, task_ref, pending_link from work_items where id in ${o.w.t.admin(s.items.map((i) => i.id))} order by number`) as unknown[]
    expect([...items]).toEqual([
      { title: 'Take a card', spec_id: null, requirement_ids: [criterion(pay, 1), criterion(pay, 2)], task_ref: null, pending_link: false },
      { title: 'Keep the address', spec_id: null, requirement_ids: [criterion(ship, 1)], task_ref: null, pending_link: false },
    ])
    expect([...(await o.w.t.admin`select r.status, f.ref from test_case_rules r join feature_rules f on f.id = r.rule_id where r.case_id = ${s.testCase.id}`)]).toMatchObject([{ status: 'accepted', ref: criterion(pay, 2) }])
    expect([...(await o.w.t.admin`select spec_id, document_id from open_point_links where point_id = ${s.pointId}`)]).toMatchObject([{ spec_id: null, document_id: s.checkout }])

    // the old address, by the slug and in the link of another page, also after that page is written again
    expect(errorOf(await o.bySlug(s.projectId, s.spec.slug))).toEqual([404, 'not_found'])
    const { movedTo } = (await o.bySlug(s.projectId, s.spec.slug)).body.error.details
    expect(movedTo).toEqual({ featureId: s.checkout, featureName: 'checkout', featureTitle: 'Checkout', design: { id: design!.id, name: 'checkout' }, places: expect.any(Object) })
    // a link to a part of it, as `#2.1`, too
    expect(movedTo.places).toMatchObject({ '1': pay, '1.2': criterion(pay, 2), '2.1': criterion(ship, 1) })
    const links = async () => [...(await o.w.t.admin`select target_document_id as to from spec_document_links where document_id = ${s.other} order by position`)]
    expect(await links()).toMatchObject([{ to: s.checkout }, { to: design!.id }])
    await o.write(s.other, (await o.markdownOf(s.other)).replace('See ', 'Read '))
    expect(await links()).toMatchObject([{ to: s.checkout }, { to: design!.id }])

    // the spec is neither among the specs nor among the deleted ones, and is not brought back beside its feature
    expect(await o.listOf(s.projectId)).toMatchObject({ pairs: [], total: 0, joined: [{ joinId: res.body.joinId, featureId: s.checkout, specSlug: s.spec.slug, isBeingTakenBack: false }], joinedTotal: 1 })
    expect(good(await o.call(o.P.owner, 'GET', `/spec-projects/${s.projectId}/deleted-specs`)).body.items).toEqual([])
    expect((await o.call(o.P.owner, 'POST', `/specs/${s.spec.id}/restore`)).body.error).toMatchObject({ code: 'conflict', details: { reason: 'joined' } })
    // its last text is in the history of the page, and so is the page of before
    const names = (await o.w.t.admin`select name from spec_document_versions where document_id = ${s.checkout} and name is not null order by created_at`) as Array<{ name: string }>
    expect(names.map((v) => v.name)).toEqual(['Before it was joined with its second page', 'The second page, when it was joined'])
  })

  test('taking it back puts every row back as it was', async () => {
    const s = await full()
    await o.inA((tx) => syncFeatureRules(tx, s.checkout, new Date(o.w.clock.now)))
    const [text, spec] = [await o.markdownOf(s.checkout), await o.markdownOf(s.docs.requirements)]
    // what is worked out from the texts is there, and everything of the spec is found
    await o.listOf(s.projectId)
    const index = (entry: Record<string, unknown>) => indexForActivity({ db: o.w.t.db, logger: o.w.deps.logger, now: () => o.w.clock.now }, { orgId: o.A, projectId: s.projectId, data: {}, at: new Date(o.w.clock.now).toISOString(), ...entry } as never)
    await index({ verb: 'specs.spec.restored', objectType: 'spec', objectId: s.spec.id })
    const before = await rowsOf()
    const { joinId } = good(await o.join(s.projectId, s.checkout, s.spec.id)).body
    expect(Object.keys(changesOf(before, await rowsOf())).length).toBeGreaterThan(10)
    // what was said and planned there is found where it is now
    const found = async () =>
      (await o.w.t.admin`
        select c.object_type as type, coalesce(d.kind, '-') as kind, (d.deleted_at is not null or s.deleted_at is not null) as gone, count(*)::int as n from spec_search_chunks c
          left join spec_documents d on d.id = c.document_id left join specs s on s.id = c.spec_id
        where c.project_id = ${s.projectId} and c.object_type in ('comment', 'work_item') group by 1, 2, 3 order by 1, 2`) as unknown[]
    expect([...(await found())]).toEqual([
      { type: 'comment', kind: 'feature', gone: false, n: 4 },
      { type: 'comment', kind: 'system_design', gone: false, n: 1 },
      { type: 'work_item', kind: '-', gone: false, n: 2 },
    ])
    expect(good(await o.takeBack(s.projectId, joinId)).body).toEqual({ featureId: s.checkout, specSlug: s.spec.slug, isNew: true })
    expect([await o.markdownOf(s.checkout), await o.markdownOf(s.docs.requirements)]).toEqual([text, spec])
    good(await o.bySlug(s.projectId, s.spec.slug))
    await o.listOf(s.projectId)
    // the spec is found again: a job, as after a spec was restored
    const [entry] = (await o.w.t.admin`select verb, object_type as "objectType", object_id as "objectId", spec_id as "specId", data, at from spec_activity where project_id = ${s.projectId} and verb = 'specs.feature.join_taken_back'`) as Array<Record<string, unknown>>
    expect(entry).toMatchObject({ objectType: 'spec_document', objectId: s.checkout, specId: s.spec.id })
    await index(entry!)
    const changes = changesOf(before, await rowsOf())
    // the history says what happened, and the numbers that were given stay given
    expect(changes.feature_rules!.gone).toEqual([])
    expect(changes.feature_rules!.made.every((r) => (r as { gone_at: string | null }).gone_at !== null)).toBe(true)
    expect(changes.spec_document_versions!.gone).toEqual([])
    // the design that was made for the feature is deleted
    expect(changes.spec_documents).toMatchObject({ gone: [], made: [{ kind: 'system_design', design_feature_id: s.checkout, deleted_at: expect.any(String) }] })
    // the passages were read again: the same ones, at the same places
    const passages = changes.spec_search_chunks as Record<'gone' | 'made', Array<Record<'object_type' | 'object_id' | 'document_id' | 'spec_id' | 'text_hash', string>>>
    const places = (side: 'gone' | 'made') => passages[side].map((c) => [c.object_type, c.object_id, c.document_id, c.spec_id, c.text_hash].join(' ')).sort()
    expect(places('made')).toEqual(places('gone'))
    expect(Object.keys(changes)).toEqual(['feature_rules', 'spec_document_versions', 'spec_documents', 'spec_search_chunks'])
  })
})

class Stopped extends Error {}
const stopAt = (step: string) => async (now: string) => {
  if (now === step) throw new Stopped(step)
}

describe('what comes in between', () => {
  test.each(['begun', 'written', 'moved'] as const)('it stops after "%s", and pressing again goes on', async (step) => {
    const projectId = await o.project()
    const { feature, spec } = await o.pair(projectId, 'Checkout')
    const talk = await o.comment(spec.requirementsId, 'Which cards?', 'charge the card once')
    const of = { projectId, featureId: feature, specId: spec.id }
    await expect(joinPair(o.env(stopAt(step)), o.A, o.editor(), of)).rejects.toThrow(Stopped)
    if (step === 'moved') {
      expect(await o.listOf(projectId)).toMatchObject({ total: 0, joined: [{ featureId: feature }] })
    } else {
      // the spec is there as before, under its own name, also when the feature gets another one now
      good(await o.bySlug(projectId, spec.slug))
      await o.w.t.admin`update spec_documents set title = 'Paying' where id = ${feature}`
      expect(await o.listOf(projectId)).toMatchObject({ pairs: [{ featureId: feature, isBegun: true, reasons: [] }], joined: [] })
      // and somebody writes one more criterion there
      await o.write(spec.requirementsId, (await o.markdownOf(spec.requirementsId)).replace('say so.', 'say so.\n3. WHILE a payment runs THE SYSTEM SHALL lock the order.'), 'requirements')
    }
    expect(good(await o.join(projectId, feature, spec.id)).body).toMatchObject({ isNew: step !== 'moved' })
    const text = await o.markdownOf(feature)
    for (const words of [...PAY.criteria, ...SHIP.criteria, ...(step === 'moved' ? [] : ['lock the order.'])]) expect([words, times(text, words)]).toEqual([words, 1])
    expect(times(text, '**User Story:**')).toBe(2)
    const [thread] = (await o.w.t.admin`select document_id, orphaned_at from spec_comment_threads where id = ${talk.id}`) as unknown[]
    expect(thread).toEqual({ document_id: feature, orphaned_at: null })
    expect((await o.bySlug(projectId, spec.slug)).body.error.details.movedTo.featureId).toBe(feature)
  })

  test('taking back stops in the middle, and pressing again goes on; one that was only begun can be taken back too', async () => {
    const projectId = await o.project()
    const a = await o.pair(projectId, 'Checkout')
    const [before, spec] = [await o.markdownOf(a.feature), await o.markdownOf(a.spec.requirementsId)]
    const { joinId } = good(await o.join(projectId, a.feature, a.spec.id)).body
    await expect(takeJoinBack(o.env(stopAt('moved_back')), o.A, o.editor(), projectId, joinId)).rejects.toThrow(Stopped)
    // the spec is back; the page has the text of both until somebody goes on
    good(await o.bySlug(projectId, a.spec.slug))
    expect(await o.listOf(projectId)).toMatchObject({ pairs: [], joined: [{ joinId, isBeingTakenBack: true }] })
    expect((await o.join(projectId, a.feature, a.spec.id)).body.error.details).toEqual({ reason: 'taking_back' })
    expect(good(await o.takeBack(projectId, joinId)).body.isNew).toBe(true)
    expect([await o.markdownOf(a.feature), await o.markdownOf(a.spec.requirementsId)]).toEqual([before, spec])
    expect(good(await o.takeBack(projectId, joinId)).body.isNew).toBe(false)

    await expect(joinPair(o.env(stopAt('written')), o.A, o.editor(), { projectId, featureId: a.feature, specId: a.spec.id })).rejects.toThrow(Stopped)
    expect(await o.markdownOf(a.feature)).toContain('Pay by card')
    const [begun] = (await o.w.t.admin`select id from feature_joins where feature_id = ${a.feature} and state = 'writing'`) as Array<{ id: string }>
    good(await o.takeBack(projectId, begun!.id))
    expect(await o.markdownOf(a.feature)).toBe(before)
    good(await o.bySlug(projectId, a.spec.slug))
  })

  test('several people press at the same moment', async () => {
    const projectId = await o.project()
    const { feature, spec } = await o.pair(projectId, 'Checkout')
    const answers = await Promise.all([o.P.editor, o.P.editor2, o.P.owner, o.P.editor, o.P.editor2].map((who) => o.join(projectId, feature, spec.id, who)))
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200, 200, 200])
    expect(answers.filter((a) => a.body.isNew).length).toBe(1)
    expect(new Set(answers.map((a) => a.body.joinId)).size).toBe(1)
    const text = await o.markdownOf(feature)
    for (const words of [...PAY.criteria, ...SHIP.criteria]) expect(times(text, words)).toBe(1)
    const back = await Promise.all([o.P.editor, o.P.editor2, o.P.owner].map((who) => o.takeBack(projectId, answers[0]!.body.joinId, who)))
    expect(back.map((a) => a.status)).toEqual([200, 200, 200])
    expect(await o.markdownOf(feature)).not.toContain('Pay by card')
    good(await o.bySlug(projectId, spec.slug))
  })

  test('somebody writes in both while they are joined: nothing of it is lost', async () => {
    const projectId = await o.project()
    const { feature, spec } = await o.pair(projectId, 'Checkout')
    let rounds = 0
    const writes = async (step: string) => {
      if (step !== 'written' || rounds++ > 1) return
      await o.write(spec.requirementsId, `${(await o.markdownOf(spec.requirementsId)).trimEnd()}\n${rounds + 1}. WHEN round ${rounds} comes THE SYSTEM SHALL say ${rounds}.\n`, 'requirements')
      await o.write(feature, (await o.markdownOf(feature)).replace('What it is for.', `What it is for.\n\nA line of round ${rounds}.`))
    }
    good({ status: 200, body: await joinPair(o.env(writes), o.A, o.editor(), { projectId, featureId: feature, specId: spec.id }), text: '' } as never)
    expect(rounds).toBe(3)
    const text = await o.markdownOf(feature)
    for (const words of [...PAY.criteria, ...SHIP.criteria, 'THE SYSTEM SHALL say 1.', 'THE SYSTEM SHALL say 2.', 'A line of round 1.', 'A line of round 2.']) expect([words, times(text, words)]).toEqual([words, 1])
    // from now on nothing is stored there any more, and whoever types is told
    await expect(o.write(spec.requirementsId, '# Too late', 'requirements')).rejects.toThrow()
  })

  // whoever approves a spec, answers in a comment or changes a work item has that first, and then asks for a document
  test.each(['specs', 'spec_comment_threads', 'work_items'] as const)('somebody has a row of %s in hand in the moment of joining, and of taking it back: neither waits for the other', async (table) => {
    const projectId = await o.project()
    const { feature, spec } = await o.pair(projectId, 'Checkout')
    const thread = await o.comment(spec.requirementsId, 'Which cards?', 'charge the card once')
    const item = good(await o.call(o.P.editor, 'POST', `/spec-projects/${projectId}/work-items`, { title: 'Take a card', specId: spec.id }), 201).body
    const id = { specs: spec.id, spec_comment_threads: thread.id, work_items: item.id }[table]
    const meanwhile = async (documentId: string, work: () => Promise<unknown>) => {
      let working!: Promise<unknown>
      await o.w.t.admin.begin(async (tx) => {
        await tx`select 1 from ${tx(table)} where id = ${id} for no key update`
        working = work()
        expect(await answeredOrWaiting(o.w, working)).toBe('waiting')
        await tx`set local lock_timeout = '2s'`
        await tx`select 1 from spec_documents where id = ${documentId} for no key update`
      })
      return working
    }
    const { joinId } = good((await meanwhile(spec.requirementsId, () => o.join(projectId, feature, spec.id))) as Awaited<ReturnType<typeof o.join>>).body
    good((await meanwhile(feature, () => o.takeBack(projectId, joinId))) as Awaited<ReturnType<typeof o.takeBack>>)
    good(await o.bySlug(projectId, spec.slug))
  })

  test('somebody who never stops writing: it says so after a while, and nothing is half done', async () => {
    const projectId = await o.project()
    const { feature, spec } = await o.pair(projectId, 'Checkout')
    let n = 0
    const writes = async (step: string) => {
      if (step === 'written') await o.write(spec.requirementsId, `${(await o.markdownOf(spec.requirementsId)).trimEnd()}\n${++n + 1}. WHEN ${n} comes THE SYSTEM SHALL say ${n}.\n`, 'requirements')
    }
    await expect(joinPair(o.env(writes), o.A, o.editor(), { projectId, featureId: feature, specId: spec.id })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'being_written' } })
    good(await o.bySlug(projectId, spec.slug))
    good(await o.join(projectId, feature, spec.id))
    expect(times(await o.markdownOf(feature), `THE SYSTEM SHALL say ${n}.`)).toBe(1)
  })
})

describe('links in the texts', () => {
  test('they are written from the file of the page now, and lead to the same place; a second press changes nothing about them', async () => {
    const projectId = await o.project()
    const other = await o.spec(projectId, 'Orders', requirementsOf('Orders', [SHIP]))
    const about = [
      '- **Card**: [the rule](#requirement-1-pay-by-card), [the address](requirements.md#requirement-2-choose-an-address "Address"), [itself](./requirements.md).',
      '- **Order**: [an order](../orders/requirements.md#requirement-1-choose-an-address), [its folder](<../orders/>), [how](design.md#data), `[code](../orders/requirements.md)`.',
      '- **Web**: [the standard](https://example.test/a.md#b), [a file](/src/pay.ts#L3), [a file too](../../../src/pay.ts), #[[file:src/pay.ts]].',
    ].join('\n')
    const { feature, spec } = await o.pair(projectId, 'Checkout', {
      page: '# Checkout\n\n## Overview\n\nSee [its spec](../specs/checkout/requirements.md#requirement-1-pay-by-card).\n\n## Requirements\n\n',
      requirements: `${requirementsOf('Checkout', [PAY, SHIP])}\n## Glossary\n\n${about}\n`,
    })
    const docs = await o.documentsOf(spec.id)
    await o.write(docs.design, '# Design: Checkout\n\n## Overview\n\nFor [paying](requirements.md#requirement-1-pay-by-card) of [an order](../orders/design.md), see [data](#data).\n\n## Data\n\nOne table.\n', 'design')
    const of = { projectId, featureId: feature, specId: spec.id }
    await expect(joinPair(o.env(stopAt('written')), o.A, o.editor(), of)).rejects.toThrow(Stopped)
    const once = await o.markdownOf(feature)
    good(await o.join(projectId, feature, spec.id))
    const text = await o.markdownOf(feature)
    expect(text).toBe(once)
    const [pay, ship] = [...new Set(text.match(/REQ-[A-Z]+-\d{3}(?=:)/g))].map((ref) => ref.toLowerCase()) as [string, string]
    expect(text).toContain(`See [its spec](#${pay}-pay-by-card).`)
    expect(text).toContain(
      [
        `- **Card**: [the rule](#${pay}-pay-by-card), [the address](#${ship}-choose-an-address "Address"), [itself](../specs/checkout/requirements.md).`,
        '- **Order**: [an order](../specs/orders/requirements.md#requirement-1-choose-an-address), [its folder](<../specs/orders/>), [how](../specs/checkout/design.md#data), `[code](../orders/requirements.md)`.',
        '- **Web**: [the standard](https://example.test/a.md#b), [a file](/src/pay.ts#L3), [a file too](../../src/pay.ts), #[[file:src/pay.ts]].',
      ].join('\n'),
    )
    const [design] = (await o.w.t.admin`select id, markdown from spec_documents where design_feature_id = ${feature} and deleted_at is null`) as Array<{ id: string; markdown: string }>
    expect(design!.markdown).toContain(`For [paying](../features/checkout.md#${pay}-pay-by-card) of [an order](../specs/orders/design.md), see [data](#data).`)
    const links = (await o.w.t.admin`select document_id as from, target_document_id as to from spec_document_links where project_id = ${projectId} and kind = 'document' order by document_id, position`) as Array<{ from: string; to: string }>
    const orders = await o.documentsOf(other.id)
    expect(new Set(links.map((l) => l.to))).toEqual(new Set([design!.id, orders.requirements, orders.design, feature]))
  })
})

describe('which two are a pair', () => {
  test('capital letters make no difference; of two specs with the name the older one is the second page, and the other stays a change', async () => {
    const projectId = await o.project()
    const { feature, spec } = await o.pair(projectId, 'Check out', { spec: 'check Out' })
    const later = await o.spec(projectId, 'Check out later', requirementsOf('Check out', [SHIP]))
    await o.w.t.admin`update specs set title = 'Check out' where id = ${later.id}`
    expect(await o.listOf(projectId)).toMatchObject({ total: 1, pairs: [{ featureId: feature, specId: spec.id }] })
    expect((await o.join(projectId, feature, later.id)).body.error.details).toEqual({ reason: 'not_a_pair' })
    good(await o.join(projectId, feature, spec.id))
    expect(await o.listOf(projectId)).toMatchObject({ total: 0, joinedTotal: 1 })
    good(await o.bySlug(projectId, later.slug))
  })

  test('a feature that is approved, built or has other changes only is not listed; of what is not a pair nothing is joined', async () => {
    const projectId = await o.project()
    const a = await o.pair(projectId, 'Checkout')
    const b = await o.pair(projectId, 'Accounts')
    await o.w.t.admin`update spec_documents set lock = 'approved' where id = ${a.feature}`
    const change = await o.spec(projectId, 'Faster checkout', requirementsOf('Faster checkout', [SHIP]), [b.feature])
    expect((await o.listOf(projectId)).pairs.map((p) => p.featureId)).toEqual([b.feature])
    expect((await o.join(projectId, a.feature, a.spec.id)).body.error).toMatchObject({ code: 'conflict', details: { reason: 'page_approved' } })
    expect((await o.join(projectId, b.feature, change.id)).body.error.details).toEqual({ reason: 'not_a_pair' })
    expect((await o.join(projectId, b.feature, a.spec.id)).body.error.details).toEqual({ reason: 'not_a_pair' })
    const elsewhere = await o.pair(await o.project(), 'Checkout')
    expect(errorOf(await o.join(projectId, elsewhere.feature, elsewhere.spec.id))).toEqual([404, 'not_found'])
    expect(errorOf(await o.join(projectId, a.feature, elsewhere.spec.id))).toEqual([404, 'not_found'])
  })
})
