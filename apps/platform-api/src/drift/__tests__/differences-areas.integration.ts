/**
 * DFT-1 with SGN-7: what somebody with a role on a part of a project sees of its differences, on a real database under the
 * policies: the passages of their part, and that there are other sides, never what these say.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Difference, DifferenceCounts, DifferenceList, DifferenceOverview, FeatureRuleList, OpenPointDetail, OpenPointList, SpecsSearchPage } from '@nexgile/platform-client'
import { aDifference } from '../../../test/helpers/differences.ts'
import { guestRows } from '../../../test/helpers/guests.ts'
import { uniqueEmail, type Person } from '../../../test/helpers/two-orgs.ts'
import { indexDocument } from '../../specs/search/indexer.ts'
import { areaWorld, OURS, SECRET, traces, type AreaWorld } from '../../specs/areas/__tests__/world.ts'

let world: AreaWorld
/** Between the requirement of Shipping and code; between Shipping and Pricing; within Pricing. */
let ours: number
let between: number
let theirs: number
const REPOSITORY = Bun.randomUUIDv7()

beforeAll(async () => {
  world = await areaWorld()
  const { w, A, P, project, shipping, pricing } = world
  const installation = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', '700777', 'acme-areas', 'organization', 'selected', ${{ contents: 'read' }}::jsonb, ${P.owner.userId}, now(), now())`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${REPOSITORY}, ${A}, ${installation}, 'github', '900777', ${`acme/${SECRET}`}, 'main', true, ${`https://github.com/acme/${SECRET}`}, ${`https://github.com/acme/${SECRET}.git`}, now())`
  await w.t.admin`insert into spec_project_repositories (id, org_id, project_id, git_repository_id) values (${Bun.randomUUIDv7()}, ${A}, ${project.id}, ${REPOSITORY})`
  // a criterion with a number and without a test, so that one can be drafted for it
  await w.t.admin`delete from test_case_criteria where org_id = ${A} and spec_id = ${shipping.specId}`
  await w.t.admin`update spec_documents set markdown = ${`# Requirements\n\n## Requirement 1: ${OURS}\n\n### Acceptance criteria\n\n1.1 ${OURS} is kept for 90 days.\n`} where id = ${shipping.docs.requirements!}`
  const make = (d: Omit<Parameters<typeof aDifference>[1], 'projectId' | 'now'>) => w.t.db.withOrg(A, (tx) => aDifference(tx, { projectId: project.id, now: w.clock.now, ...d }), { userId: P.lead.userId })
  ours = (await make({ documentId: shipping.docs.requirements!, says: `${OURS} is kept for 90 days.`, code: { repositoryId: REPOSITORY, path: `jobs/${SECRET}.ts`, text: `const ${SECRET} = 60` }, responsible: P.sue.userId })).number
  between = (await make({ documentId: shipping.docs.requirements!, says: `${OURS} is kept for 90 days.`, and: { documentId: pricing.docs.requirements!, says: `${SECRET} is kept for 30 days.` } })).number
  theirs = (await make({ documentId: pricing.docs.requirements!, question: `How long is ${SECRET} kept?`, says: `${SECRET} is kept for 90 days.`, code: { repositoryId: REPOSITORY, path: 'a.ts', text: 'const DAYS = 60' } })).number
}, 60_000)
afterAll(() => world?.w.t.drop())

async function ask<T>(who: Person, method: string, path: string, body?: unknown): Promise<{ status: number; body: T; text: string }> {
  const res = await world.w.call(who, method as 'GET', world.of(`/differences${path}`), body)
  return { status: res.status, body: res.body as T, text: res.text }
}

/** What the bug of a difference says, as somebody of the whole project reads it. */
async function bugOf(d: Difference): Promise<string> {
  const bug = await world.w.call(world.P.whole, 'GET', `/api/v1/orgs/${world.A}/work-items/${d.item!.key}`)
  expect(bug.status).toBe(200)
  return (bug.body as { description: { purpose: string } }).description.purpose
}

describe('a role on a part of the project (DFT-1, SGN-7)', () => {
  test('the list and the counts have the differences of the part only, and nothing of the other sides', async () => {
    const list = await ask<DifferenceList>(world.P.vic, 'GET', '')
    expect([list.status, list.body.items.map((d) => d.number).sort()]).toEqual([200, [ours, between].sort()])
    expect(traces(world, list.text)).toEqual([])
    const counts = await ask<DifferenceCounts>(world.P.vic, 'GET', '/counts')
    expect(counts.body).toMatchObject({ waiting: 2, mine: 0, documents: [{ documentId: world.shipping.docs.requirements, waiting: 2 }] })
    expect(traces(world, counts.text)).toEqual([])
    expect((await ask<DifferenceCounts>(world.P.whole, 'GET', '/counts')).body.waiting).toBe(3)
    // a document of the other part says nothing, as one that is not there
    expect((await ask<DifferenceList>(world.P.vic, 'GET', `?documentId=${world.pricing.docs.requirements}`)).body.items).toEqual([])
  })

  test('one with code, one with a passage of the other part: there is a side that they may not see', async () => {
    const code = await ask<Difference>(world.P.sue, 'GET', `/${ours}`)
    expect(code.body.places.map((p) => [p.kind, p.readable, p.says, p.value])).toEqual([['requirement', true, `${OURS} is kept for 90 days.`, '90 days'], ['code', false, null, null]])
    expect(code.body).toMatchObject({ waits: true, waitsForMe: true, may: { codeWrong: true, textWrong: true, ask: true } })
    const both = await ask<Difference>(world.P.sue, 'GET', `/${between}`)
    expect(both.body.places.map((p) => p.readable)).toEqual([true, false])
    expect(both.body.waits).toBe(true)
    expect(traces(world, code.text + both.text)).toEqual([])
    // Pia has the other part
    const pia = await ask<Difference>(world.P.pia, 'GET', `/${between}`)
    expect(pia.body.places.map((p) => [p.readable, p.value])).toEqual([[true, '30 days'], [false, null]])
    expect(pia.text).not.toContain(OURS)
    // and who has both, both
    expect((await ask<Difference>(world.P.two, 'GET', `/${between}`)).body.places.every((p) => p.readable)).toBe(true)
  })

  test('the list in short lines names what they may not see and says nothing of it; several are not answered with a part', async () => {
    const sue = await ask<DifferenceOverview>(world.P.sue, 'GET', '/overview')
    expect(sue.body.items.map((d) => [d.number, d.group, d.sides.map((x) => [x.kind, x.readable, x.value])])).toEqual([
      [between, 'requirements', [['requirement', true, '90 days'], ['requirement', false, null]]],
      [ours, 'requirements', [['requirement', true, '90 days'], ['code', false, null]]],
    ])
    expect([sue.body.counts.waiting, sue.body.may, sue.body.atWork]).toEqual([2, { changeDesigns: false, makeItems: false }, []])
    expect(traces(world, sue.text)).toEqual([])
    // nor does a search say that there is more
    const hits = async (who: Person, words: string) => {
      const { body } = await ask<DifferenceOverview>(who, 'GET', `/overview?q=${encodeURIComponent(words)}`)
      return [body.matching, body.items.map((d) => d.number)]
    }
    expect(await hits(world.P.sue, OURS)).toEqual([2, [between, ours]])
    for (const words of [SECRET, '30 days', '60', `jobs/${SECRET}.ts`, `#${theirs}`]) expect([words, await hits(world.P.sue, words)]).toEqual([words, [0, []]])
    expect(await hits(world.P.whole, SECRET)).toEqual([3, [theirs, between, ours]])
    expect(await hits(world.P.whole, `jobs/${SECRET}.ts`)).toEqual([1, [ours]])
    for (const answer of ['text_wrong', 'code_wrong']) expect((await ask(world.P.sue, 'POST', '/decide-together', { answer, differences: [{ number: ours }] })).status).toBe(404)
    expect((await ask<DifferenceOverview>(world.P.whole, 'GET', '/overview')).body.items).toHaveLength(3)
    for (const who of [world.P.nora, world.P.outsider]) expect((await ask(who, 'GET', '/overview')).status).toBe(404)
  })

  test('one of the other part is not there, for reading and for deciding', async () => {
    for (const [method, path, body] of [['GET', '', undefined], ['POST', '/decide', { answer: 'code_wrong' }], ['POST', '/hand-over', { userId: null }], ['POST', '/reopen', undefined]] as const) {
      const missing = await ask(world.P.sue, method, `/999${path}`, body)
      const other = await ask(world.P.sue, method, `/${theirs}${path}`, body)
      expect([other.status, missing.status]).toEqual([404, 404])
      expect(traces(world, other.text)).toEqual([])
    }
    expect((await ask<Difference>(world.P.whole, 'GET', `/${theirs}`)).body.state).toBe('open')
  })

  test('an Editor of the part decides, a Viewer and a Commenter do not; nobody without a role sees any', async () => {
    for (const who of [world.P.vic, world.P.com]) expect((await ask(who, 'POST', `/${ours}/decide`, { answer: 'code_wrong' })).status).toBe(403)
    for (const who of [world.P.nora, world.P.outsider]) expect((await ask(who, 'GET', '')).status).toBe(404)
    const decided = await ask<Difference>(world.P.sue, 'POST', `/${ours}/decide`, { answer: 'code_wrong', reason: 'The customers were told 90 days.' })
    expect([decided.status, decided.body.state, decided.body.decision?.by.userId]).toEqual([200, 'code_wrong', world.P.sue.userId])
    expect(traces(world, decided.text)).toEqual([])
    // the bug belongs to the part and holds what she sees: that the code says something else, and where that stands for others. Who has a part writes no tests
    const purpose = await bugOf(decided.body)
    expect(purpose).toContain(`${OURS} is kept for 90 days.`)
    expect(purpose).toContain('**What the code says** stands on the page of [difference')
    expect(purpose).not.toContain('60')
    expect((await ask<Difference>(world.P.whole, 'GET', `/${ours}`)).body).toMatchObject({ item: { key: decided.body.item!.key }, test: null })
    // whom she asks may be somebody of the same part only when they can decide
    expect((await ask(world.P.sue, 'POST', `/${between}/decide`, { answer: 'asked', userId: world.P.vic.userId })).status).toBe(400)
  })

  test('the bug that somebody of the whole project makes shows the people of a part, and guests, no code and no document that they may not open', async () => {
    const { w, A, P, project, shipping, pricing } = world
    const make = (d: Omit<Parameters<typeof aDifference>[1], 'projectId' | 'now'>) => w.t.db.withOrg(A, (tx) => aDifference(tx, { projectId: project.id, now: w.clock.now, ...d }), { userId: P.lead.userId })
    const d = await make({
      documentId: shipping.docs.requirements!,
      says: `${OURS} is kept for 90 days.`,
      and: { documentId: pricing.docs.requirements!, says: `${SECRET} is kept for 30 days.` },
      code: { repositoryId: REPOSITORY, path: `jobs/${SECRET}.ts`, text: `const ${SECRET} = 45`, value: '45 days' },
    })
    const decided = await ask<Difference>(P.whole, 'POST', `/${d.number}/decide`, { answer: 'code_wrong', right: 1 })
    // who works in the whole project gets a draft of a test with it
    expect([decided.status, decided.body.test?.status]).toEqual([200, 'draft'])
    const purpose = await bugOf(decided.body)
    expect(purpose).toContain('**Another document says something else too.** The page of [difference')
    expect(purpose).toContain('**What the code says** stands on the page of [difference')
    for (const who of [P.sue, P.vic]) {
      const seen = await w.call(who, 'GET', `/api/v1/orgs/${A}/work-items/${decided.body.item!.key}?include=brief`)
      expect([seen.status, traces(world, seen.text)]).toEqual([200, []])
    }
    expect((await ask(P.whole, 'POST', `/${d.number}/reopen`)).status).toBe(200)
    // she may say that the document is wrong, and is told that the agent does not start for her; it does for who works in the whole project
    expect((await ask<Difference>(P.sue, 'GET', `/${d.number}`)).body.plan!.suggests).toBe(false)
    const text = await ask<Difference>(P.sue, 'POST', `/${d.number}/decide`, { answer: 'text_wrong' })
    expect([text.status, text.body.changes?.status, text.body.changes?.problem, text.body.may.again]).toEqual([200, 'failed', 'not_for_part', false])
    expect(traces(world, text.text)).toEqual([])
    const whole = await ask<Difference>(P.whole, 'GET', `/${d.number}`)
    expect([whole.body.may.again, whole.body.changes?.problem]).toEqual([true, 'not_for_part'])
    expect((await ask(P.whole, 'POST', `/${d.number}/reopen`)).status).toBe(200)
    await w.t.admin`delete from drift_differences where org_id = ${A} and number = ${d.number}`
  })

  test('an answer about the same lines joins the bug of a part: its people read that there is another difference, and none of its words (QAL-2)', async () => {
    const { w, A, P, project, pricing } = world
    const { number } = await w.t.db.withOrg(A, (tx) => aDifference(tx, { projectId: project.id, now: w.clock.now, question: `How long is ${SECRET} kept?`, documentId: pricing.docs.requirements!, says: `${SECRET} is kept for 90 days.`, code: { repositoryId: REPOSITORY, path: `jobs/${SECRET}.ts`, text: `const ${SECRET} = 60` } }), { userId: P.lead.userId })
    const { item } = (await ask<Difference>(P.whole, 'GET', `/${ours}`)).body
    // who has the other part reads nothing of the bug that is there, and whoever has all of it does
    const plan = async (who: Person) => (await ask<Difference>(who, 'GET', `/${number}`)).body.plan
    expect([(await plan(P.pia))?.joins, (await plan(P.whole))?.joins]).toEqual([undefined, { ...item!, difference: ours }])
    const decided = await ask<Difference>(P.whole, 'POST', `/${number}/decide`, { answer: 'code_wrong' })
    expect([decided.status, decided.body.item?.key]).toEqual([200, item!.key])
    const comments = await w.call(P.sue, 'GET', `/api/v1/orgs/${A}/work-items/${item!.key}/comments`)
    expect([comments.status, (comments.body as { items: unknown[] }).items.length, traces(world, comments.text)]).toEqual([200, 1, []])
    expect(comments.text).toContain(`[Difference ${number}](`)
    expect(comments.text).not.toContain('90 days')
    expect((await ask(P.whole, 'POST', `/${number}/reopen`)).status).toBe(200)
    await w.t.admin`delete from drift_differences where org_id = ${A} and number = ${number}`
  })

  test('a guest of the project reads both passages, and of a side in the code only that there is one (SGN-10)', async () => {
    const { w, A, P, project } = world
    const guest = await w.signIn(uniqueEmail('differences-guest', 'client.test'))
    await guestRows(w.t.admin, { orgId: A, projectId: project.id, by: P.owner.userId, userId: guest.userId, email: guest.email, role: 'editor', now: w.clock.now })
    const code = await ask<Difference>(guest, 'GET', `/${ours}`)
    expect(code.body.places.map((p) => [p.kind, p.readable, p.says, p.value, p.code])).toEqual([['requirement', true, `${OURS} is kept for 90 days.`, '90 days', null], ['code', false, null, null, null]])
    expect(code.text).not.toContain(SECRET)
    expect((await ask<Difference>(guest, 'GET', `/${between}`)).body.places.map((p) => p.readable)).toEqual([true, true])
    const all = await ask<DifferenceOverview>(guest, 'GET', '/overview?show=all')
    expect(all.body.items.find((d) => d.number === ours)!.sides.map((x) => [x.kind, x.readable, x.value])).toEqual([['requirement', true, '90 days'], ['code', false, null]])
    expect([all.body.may, all.body.items.flatMap((d) => d.sides).filter((x) => x.kind === 'code' && (x.readable || x.value !== null))]).toEqual([{ changeDesigns: false, makeItems: false }, []])
    expect((await ask(guest, 'POST', '/decide-together', { answer: 'code_wrong', differences: [{ number: ours }] })).status).toBe(404)
    // neither the agent nor the code is theirs, also after an answer of theirs
    const own = await ask<Difference>(guest, 'POST', `/${between}/decide`, { answer: 'text_wrong' })
    expect([own.status, own.body.changes?.problem, own.body.may.again]).toEqual([200, 'not_for_part', false])
    expect((await ask(guest, 'POST', `/${between}/reopen`)).status).toBe(200)
    // what waits for a member waits for them
    expect((await ask<DifferenceCounts>(guest, 'GET', '/counts')).body).toMatchObject({ waiting: (await ask<DifferenceCounts>(world.P.whole, 'GET', '/counts')).body.waiting })
    expect((await ask<DifferenceList>(guest, 'GET', '')).body.items.map((d) => d.number).sort()).toEqual([between, theirs].sort())
    const list = await ask<DifferenceList>(guest, 'GET', '?state=all')
    expect(list.body.items.map((d) => d.number).sort()).toEqual([ours, between, theirs].sort())
    expect(list.text).not.toContain(`acme/${SECRET}`)
    expect(list.text).not.toContain(REPOSITORY)
  })

  test('those of a part, and a guest, do not read who the others are: who looks after a page, and who is asked next (DFT-5)', async () => {
    const { w, A, P, project, shipping } = world
    const guest = await w.signIn(uniqueEmail('differences-guest', 'client.test'))
    await guestRows(w.t.admin, { orgId: A, projectId: project.id, by: P.owner.userId, userId: guest.userId, email: guest.email, role: 'editor', now: w.clock.now })
    const page = `/api/v1/orgs/${A}/spec-documents/${shipping.docs.requirements!}/looked-after`
    expect((await w.call(P.whole, 'PUT', page, { userId: P.lead.userId })).body).toMatchObject({ of: 'spec', why: 'chosen', person: { userId: P.lead.userId }, mayChange: true })
    // nobody has said anything for a while: somebody else would be next
    await w.t.admin`update drift_differences set responsible_user_id = ${P.lead.userId}, waits_since = ${new Date(w.clock.now)} where org_id = ${A} and project_id = ${project.id} and number = ${between}`
    expect((await ask<Difference>(P.whole, 'GET', `/${between}`)).body.next).toMatchObject({ afterDays: 3 })
    for (const who of [P.sue, P.vic, guest]) {
      const own = await w.call(who, 'GET', page)
      expect([own.status, own.body]).toEqual([200, { of: 'spec', person: null, why: null, at: null, by: null, mayChange: false }])
      const refused = await w.call(who, 'PUT', page, { userId: P.whole.userId })
      expect([refused.status, (refused.body as { error: { code: string } }).error.code]).toEqual([403, 'forbidden'])
      expect((await ask<Difference>(who, 'GET', `/${between}`)).body).toMatchObject({ number: between, waits: true, next: null })
    }
    expect((await w.call(P.whole, 'GET', page)).body).toMatchObject({ why: 'chosen', person: { userId: P.lead.userId } })
  })

  test('at an open point about a rule a guest reads that the code does something else, and not what; those of a part have no open points (QAL-2)', async () => {
    const { w, A, P, project, features } = world
    await w.t.admin`update spec_documents set markdown = ${`# Shipping\n\n## Requirements\n\n- REQ-SHP-001: ${OURS} is kept for 90 days.\n`} where id = ${features.shipping}`
    const rules = await w.call(P.whole, 'GET', `/api/v1/orgs/${A}/documents/${features.shipping}/rules`)
    const [rule] = (rules.body as FeatureRuleList).items
    expect(rule!.ref).toBe('REQ-SHP-001')
    const { id, number } = await w.t.db.withOrg(A, (tx) => aDifference(tx, { projectId: project.id, now: w.clock.now, documentId: features.shipping, says: `${OURS} is kept for 90 days.`, code: { repositoryId: REPOSITORY, path: `jobs/${SECRET}.ts`, text: `const ${SECRET} = 60`, value: `60 days ${SECRET}` } }), { userId: P.lead.userId })
    await w.t.admin`update drift_difference_places set anchor = 'REQ-SHP-001' where org_id = ${A} and difference_id = ${id} and document_id = ${features.shipping}`
    const made = await w.call(P.whole, 'POST', world.of('/open-points'), { kind: 'behaviour', title: `How long is ${OURS} kept?`, ruleId: rule!.id, sides: [{ target: { kind: 'statement', statement: 'A year, says the law.' } }] })
    expect([made.status, (made.body as { error?: unknown }).error ?? null]).toEqual([201, null])
    const point = (made.body as OpenPointDetail).point
    expect(point.rule!.codeToday).toMatchObject([{ why: 'undecided', does: `60 days ${SECRET}`, differences: [number] }])
    const guest = await w.signIn(uniqueEmail('differences-guest', 'client.test'))
    await guestRows(w.t.admin, { orgId: A, projectId: project.id, by: P.owner.userId, userId: guest.userId, email: guest.email, role: 'editor', now: w.clock.now })
    for (const path of [`/open-points/${point.number}`, '/open-points?kind=behaviour']) {
      const own = await w.call(guest, 'GET', world.of(path))
      expect(own.status).toBe(200)
      const body = own.body as OpenPointDetail | OpenPointList
      const seen = 'point' in body ? body.point : body.items.find((x) => x.number === point.number)!
      expect(seen.rule!.codeToday).toMatchObject([{ why: 'undecided', does: null, differences: [number] }])
      expect(own.text).not.toContain(SECRET)
      for (const who of [P.sue, P.vic]) expect((await w.call(who, 'GET', world.of(path))).status).toBe(404)
    }
    // and at a hit of the search, also for who has a role on this part
    await w.t.db.withOrg(A, (tx) => indexDocument(tx, features.shipping))
    for (const [who, does] of [[P.whole, `60 days ${SECRET}`], [guest, null], [P.sue, null]] as const) {
      const found = await w.call(who, 'GET', `/api/v1/orgs/${A}/specs-search?${new URLSearchParams({ q: `${OURS} kept 90 days`, projectId: project.id })}`)
      const hit = (found.body as SpecsSearchPage).items.find((i) => i.documentId === features.shipping)
      expect(hit!.codeToday).toMatchObject([{ place: 'REQ-SHP-001', known: [{ why: 'undecided', does, differences: [number] }] }])
      if (does === null) expect(found.text).not.toContain(SECRET)
    }
  })

  test('a document of the other part that was deleted ends the waiting for those who see all, and tells the others nothing', async () => {
    const { w, pricing } = world
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${pricing.docs.requirements!}`
    try {
      expect((await ask<Difference>(world.P.whole, 'GET', `/${between}`)).body.waits).toBe(false)
      const sue = await ask<Difference>(world.P.sue, 'GET', `/${between}`)
      expect(sue.body.places[1]).toMatchObject({ readable: false, gone: false })
    } finally {
      await w.t.admin`update spec_documents set deleted_at = null where id = ${pricing.docs.requirements!}`
    }
  })
})
