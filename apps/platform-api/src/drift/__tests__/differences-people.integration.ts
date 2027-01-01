/**
 * DFT-5: who is asked about a difference: the rule and its reason, "Looks after this" of a page, "Ask Mia instead", and what becomes of the
 * differences of somebody who left (drift/differences/who.ts, looked-after.ts, people.ts). When others are asked too, and how often
 * people hear of it: differences-reminders.integration.ts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { Difference, LookedAfter } from '@nexgile/platform-client'
import type { z } from 'zod'
import { answeredOrWaiting } from '../../../test/helpers/at-once.ts'
import { guestRows } from '../../../test/helpers/guests.ts'
import { addMember, uniqueEmail, type Person } from '../../../test/helpers/two-orgs.ts'
import { registerHandoverJobs } from '../../handover/index.ts'
import { HANDOVER_LEFT_JOB } from '../../handover/service.ts'
import { registerSpecsActivityJobs, specsActivityJobKind } from '../../specs/activity.ts'
import { createProjectDoc } from '../../specs/project-docs.ts'
import { putMember } from '../../specs/store.ts'
import { startDifferenceWork } from '../differences/index.ts'
import { DIFFERENCES_PEOPLE_SUBSCRIBER } from '../differences/tell.ts'
import { A, actor, app, audited, basket, byPullRequest, code, CODE, counts, decide, deps, design, failure, handOver, list, messages, nameOf, nextTest, one, org, P, path, push, record, registry, reopen, requirement, REQUIREMENTS, run, scene, sctx, startWorld, stopWorld, told, toldNow, w, withBasket, write, type Scene } from './differences-world.ts'

/** Four more people of the organisation: Mia and Dan are Editors where a test puts them. */
const Q = {} as Record<'mia' | 'dan', Person>
let stop: () => void

beforeAll(async () => {
  await startWorld('dft5')
  for (const name of ['mia', 'dan'] as const) {
    Q[name] = await w.signIn(`${uniqueEmail(name, 'a.test')}`)
    await addMember(w, A, Q[name], 'editor')
    ;(P as Record<string, Person>)[name] = Q[name]
  }
  stop = startDifferenceWork(deps)
  registerSpecsActivityJobs(registry)
  registerHandoverJobs(registry, () => deps)
}, 90_000)
afterAll(async () => {
  stop?.()
  await stopWorld()
}, 60_000)
beforeEach(async () => {
  await nextTest()
  await w.t.admin`delete from notifications where org_id = ${A}`
})

// ── helpers ─────────────────────────────────────────────────────────────────

const member = (s: Scene, who: Person, role: 'admin' | 'editor' | 'commenter' | 'viewer') => w.t.db.withOrg(A, (tx) => putMember(tx, sctx, actor(), s.projectId, who.userId, role), { userId: P.owner.userId })
const removeMember = async (s: Scene, who: Person) => expect((await app.call(P.owner, 'DELETE', `${org()}/spec-projects/${s.projectId}/members/${who.userId}`)).status).toBe(204)
/** What follows from the activity of the project: somebody left, or has another role. */
const follows = async () => expect((await run(specsActivityJobKind(DIFFERENCES_PEOPLE_SUBSCRIBER))).filter(Boolean)).toEqual([])
const approve = async (s: Scene, who: Person, phase: 'requirements' | 'design' = 'requirements') => {
  const [d] = (await w.t.admin`select revision::int as revision from spec_documents where id = ${s[phase]}`) as Array<{ revision: number }>
  const res = await app.call(who, 'POST', `${org()}/specs/${s.specId}/phases/${phase}/approve`, { revision: d!.revision })
  expect([res.status, res.body?.error]).toEqual([200, undefined])
}
const needs = async (s: Scene, required: number) => expect((await app.call(P.owner, 'PATCH', `${org()}/specs/${s.specId}/approval-policy`, { required })).status).toBe(200)
const lookedAfterPath = (documentId: string) => `${org()}/spec-documents/${documentId}/looked-after`
const lookedAfter = async (documentId: string, who = P.viewer): Promise<z.infer<typeof LookedAfter>> => {
  const res = await app.call(who, 'GET', lookedAfterPath(documentId))
  expect([res.status, res.body?.error]).toEqual([200, undefined])
  return LookedAfter.parse(res.body)
}
const choose = (documentId: string, who: Person, userId: unknown) => app.call(who, 'PUT', lookedAfterPath(documentId), { userId })
const found = async (s: Scene) => {
  await record(s, byPullRequest(s), basket(s))
  return one(s)
}
/** The person, the reason, the page and the moment, as the page of a difference says it. */
const first = (d: z.infer<typeof Difference>) => (d.responsible ? [nameOf(d.responsible.userId!), d.responsible.why, d.responsible.document?.kind ?? null, d.responsible.at] : null)
const now = () => new Date(w.clock.now).toISOString()
/** The requirements as this person wrote them, with a version of the document or since its newest one. Versions are at the database's time. */
const WRITTEN = new Date(Date.now() - 3_600_000)
const wrote = async (s: Scene, who: Person, how: 'version' | 'since' = 'since') => {
  await write(s.requirements, REQUIREMENTS('60 days'), who)
  await w.t.admin`update spec_document_versions set created_at = created_at - interval '1 day' where document_id = ${s.requirements}`
  const version = (markdown: string, by: Person, at: Date) => w.t.admin`
    insert into spec_document_versions (id, org_id, document_id, project_id, kind, markdown, markdown_sha256, created_by, revision, size_bytes, created_at)
    values (${Bun.randomUUIDv7()}, ${A}, ${s.requirements}, ${s.projectId}, 'auto', ${markdown}, ${'a'.repeat(64)}, ${by.userId}, 1, 1, ${at})`
  await version(REQUIREMENTS('60 days'), P.owner, new Date(WRITTEN.getTime() - 1000))
  await write(s.requirements, REQUIREMENTS('90 days'), who)
  if (how === 'version') await version(REQUIREMENTS('90 days'), who, WRITTEN)
  else await w.t.admin`update spec_documents set authors_since_version = ${`{${who.userId}}`}::uuid[] where id = ${s.requirements}`
}

// ── the rule ────────────────────────────────────────────────────────────────

describe('who is asked first', () => {
  test('nobody chose, agreed or wrote: whom the drift settings name', async () => {
    const s = await scene()
    expect(first(await found(s))).toEqual(['owner', 'drift_settings', null, null])
  })

  test('who wrote the passage: by the versions of the page, or alone since the newest one', async () => {
    for (const how of ['version', 'since'] as const) {
      const s = await scene()
      await member(s, Q.mia, 'editor')
      await wrote(s, Q.mia, how)
      const d = await found(s)
      expect(first(d)).toEqual(['mia', 'wrote', 'requirements', how === 'version' ? WRITTEN.toISOString() : null])
      expect(d.places[0]!.by?.userId).toBe(Q.mia.userId)
    }
    // several people since then: nobody knows whose words these are
    const s = await scene()
    await member(s, Q.mia, 'editor')
    await wrote(s, Q.mia)
    await w.t.admin`update spec_documents set authors_since_version = ${`{${Q.mia.userId},${P.editor.userId}}`}::uuid[] where id = ${s.requirements}`
    expect(first(await found(s))).toEqual(['owner', 'drift_settings', null, null])
  })

  test('who agreed to the page goes before who wrote it, and the last one who agreed before the others', async () => {
    const s = await scene()
    await member(s, Q.mia, 'editor')
    await member(s, Q.dan, 'admin')
    await needs(s, 2)
    await wrote(s, Q.mia)
    await approve(s, P.owner)
    w.clock.now += 60_000
    await approve(s, Q.dan)
    const at = now()
    w.clock.now += 60_000
    expect(first(await found(s))).toEqual(['dan', 'agreed', 'requirements', at])
  })

  test('who took their approval back did not agree; the one before did', async () => {
    const s = await scene()
    await member(s, Q.dan, 'admin')
    await needs(s, 3)
    await approve(s, P.owner)
    const at = now()
    w.clock.now += 60_000
    await approve(s, Q.dan)
    expect((await app.call(Q.dan, 'POST', `${org()}/specs/${s.specId}/phases/requirements/approvals/withdraw`)).status).toBe(200)
    expect(first(await found(s))).toEqual(['owner', 'agreed', 'requirements', at])
  })

  test('who agreed still knows the page after its text was changed', async () => {
    const s = await scene()
    await member(s, Q.dan, 'admin')
    await approve(s, Q.dan)
    const at = now()
    w.clock.now += 60_000
    expect((await app.call(P.owner, 'POST', `${org()}/specs/${s.specId}/phases/requirements/reopen`, { reason: 'One word' })).status).toBe(200)
    await write(s.requirements, REQUIREMENTS('90 days', '\nMore words.\n'))
    expect(first(await found(s))).toEqual(['dan', 'agreed', 'requirements', at])
  })

  test('the design’s approver goes before the writer of the requirement; at one step the requirement goes first', async () => {
    const agreed = async () => {
      const s = await scene()
      await member(s, Q.dan, 'admin')
      await member(s, P.admin, 'admin')
      await approve(s, Q.dan)
      w.clock.now += 60_000
      await approve(s, P.admin, 'design')
      return s
    }
    expect(first(await found(await agreed()))?.slice(0, 3)).toEqual(['dan', 'agreed', 'requirements'])
    // only the design is a side of this one
    const s = await agreed()
    await record(s, byPullRequest(s), basket(s, { passages: [design(s)] }))
    expect(first(await one(s))?.slice(0, 3)).toEqual(['admin', 'agreed', 'design'])
  })

  test('who looks after the page goes before everybody', async () => {
    // a spec is one thing: it is the same person for its design
    for (const side of ['requirements', 'design'] as const) {
      const s = await scene()
      await member(s, Q.mia, 'editor')
      await approve(s, P.owner)
      w.clock.now += 1000
      expect((await choose(s.requirements, P.owner, Q.mia.userId)).status).toBe(200)
      await record(s, byPullRequest(s), basket(s, { passages: [side === 'design' ? design(s) : requirement(s)] }))
      expect(first(await one(s))).toEqual(['mia', 'looks_after', side, now()])
    }
  })

  test.each([
    ['is a Viewer now', (s: Scene) => member(s, Q.dan, 'viewer')],
    ['is a Commenter now', (s: Scene) => member(s, Q.dan, 'commenter')],
    ['is not in the project any more', (s: Scene) => removeMember(s, Q.dan)],
    ['is out of the organisation', () => w.t.admin`delete from memberships where org_id = ${A} and user_id = ${Q.dan.userId}`],
  ])('who agreed %s: the next one who fits', async (_name, leaves) => {
    const s = await scene()
    await member(s, Q.mia, 'editor')
    await member(s, Q.dan, 'admin')
    await wrote(s, Q.mia)
    await approve(s, Q.dan)
    await leaves(s)
    try {
      expect(first(await found(s))?.slice(0, 3)).toEqual(['mia', 'wrote', 'requirements'])
    } finally {
      await w.t.admin`insert into memberships (org_id, user_id, role) values (${A}, ${Q.dan.userId}, 'editor') on conflict do nothing`
    }
  })

  test('a guest and somebody with a role on a part of the project are never asked, though they wrote it', async () => {
    const s = await scene()
    const guest = await w.signIn(uniqueEmail('guest', 'customer.test'))
    await guestRows(w.t.admin, { orgId: A, projectId: s.projectId, by: P.owner.userId, userId: guest.userId, email: guest.email, specId: s.specId, role: 'commenter', now: w.clock.now })
    await wrote(s, guest)
    const d = await found(s)
    expect(d.places[0]!.by?.userId).toBe(guest.userId)
    expect(first(d)).toEqual(['owner', 'drift_settings', null, null])
    expect(failure(await handOver(s, P.owner, guest.userId))).toEqual([400, 'validation_failed'])
    expect(failure(await choose(s.requirements, P.owner, guest.userId))).toEqual([400, 'validation_failed'])
  })

  test('nobody fits: the project’s Admins have it at once, and hear of it', async () => {
    const s = await scene()
    await member(s, Q.dan, 'admin')
    await member(s, P.admin, 'admin')
    // whom the drift settings name may only view
    await w.t.admin`update spec_projects set drift_settings_updated_by = ${P.viewer.userId} where id = ${s.projectId}`
    const d = await found(s)
    expect([d.responsible, d.next]).toEqual([null, null])
    expect(d.askedToo.map((a) => [nameOf(a.person.userId!), a.why]).sort()).toEqual([['admin', 'admin'], ['dan', 'admin'], ['owner', 'admin']])
    expect(await told()).toEqual([{ who: 'admin', differences: 1, number: 1 }, { who: 'dan', differences: 1, number: 1 }, { who: 'owner', differences: 1, number: 1 }])
    for (const who of [P.admin, Q.dan]) expect((await list(s, 'mine=true', who)).map((x) => x.number)).toEqual([1])
    expect((await decide(s, Q.dan, { answer: 'code_wrong' })).status).toBe(200)
    for (const who of [P.admin, Q.dan]) expect(await list(s, 'mine=true', who)).toEqual([])
  })

  test('a project with one person: they are asked, and nobody comes after them', async () => {
    const s = await scene()
    for (const who of [P.editor, P.commenter, P.viewer]) await removeMember(s, who)
    await record(s, byPullRequest(s), basket(s))
    const d = await one(s, 1, P.owner)
    expect([first(d), d.next, d.askedToo]).toEqual([['owner', 'drift_settings', null, null], null, []])
  })
})

// ── "Looks after this" ──────────────────────────────────────────────────────

const page = (s: Scene, kind: 'feature' | 'system_design' | 'product', name: string) =>
  w.t.db.withOrg(A, (tx) => createProjectDoc(tx, sctx, actor(), s.projectId, { kind, name, title: `The ${name}`, ...(kind === 'system_design' ? { scope: 'overview' } : {}) } as never), { userId: P.owner.userId })

describe('who looks after a page', () => {
  test('a spec, a feature and a design page: who made it, until somebody agrees or is chosen', async () => {
    const s = await scene()
    await member(s, Q.mia, 'editor')
    expect(await lookedAfter(s.requirements)).toEqual({ of: 'spec', person: { userId: P.owner.userId, name: expect.any(String) }, why: 'made', at: expect.any(String), by: null, mayChange: false })
    await approve(s, P.owner)
    expect(await lookedAfter(s.requirements)).toMatchObject({ why: 'agreed', at: now(), person: { userId: P.owner.userId } })
    // nobody agreed to the design yet, and it is the same spec
    expect(await lookedAfter(s.design)).toMatchObject({ of: 'spec', why: 'made' })
    w.clock.now += 1000
    const res = await choose(s.design, P.editor, Q.mia.userId)
    expect([res.status, res.body]).toMatchObject([200, { of: 'spec', why: 'chosen', at: now(), person: { userId: Q.mia.userId }, by: { userId: P.editor.userId }, mayChange: true }])
    // an approved page is locked for its text, not for who looks after it
    expect(await lookedAfter(s.requirements)).toMatchObject({ why: 'chosen', person: { userId: Q.mia.userId } })
    for (const [kind, of] of [['feature', 'feature'], ['system_design', 'design']] as const) {
      const { id } = await page(s, kind, `page-${of}`)
      expect((await choose(id, P.editor, Q.mia.userId)).body).toMatchObject({ of, why: 'chosen', person: { userId: Q.mia.userId } })
      expect((await choose(id, P.editor, null)).body.why).not.toBe('chosen')
    }
  })

  test('the differences of the page go to whom is chosen, who hears of it at once; one that somebody was given stays', async () => {
    const s = await scene()
    await member(s, Q.mia, 'editor')
    await member(s, Q.dan, 'editor')
    await record(s, byPullRequest(s), basket(s), basket(s, { question: 'And in the app?', passages: [requirement(s, '1.1', { value: '30 minutes' })] }))
    expect(await told()).toEqual([{ who: 'owner', differences: 2, number: null }])
    await handOver(s, P.owner, Q.dan.userId, 2)
    expect(await toldNow()).toEqual([{ who: 'dan', differences: 1, number: 2 }])
    w.clock.now += 1000
    expect((await choose(s.requirements, P.owner, Q.mia.userId)).status).toBe(200)
    expect(first(await one(s))).toEqual(['mia', 'looks_after', 'requirements', now()])
    expect(first(await one(s, 2))?.slice(0, 2)).toEqual(['dan', 'person'])
    expect(await toldNow()).toEqual([{ who: 'mia', differences: 1, number: 1 }])
    expect([(await counts(s, Q.mia)).mine, (await counts(s, P.owner)).mine]).toEqual([1, 0])
    // nobody is chosen any more: the rule finds the one before, whose own doing it is
    expect((await choose(s.requirements, P.owner, null)).body).toMatchObject({ why: 'made' })
    expect(first(await one(s))?.slice(0, 2)).toEqual(['owner', 'drift_settings'])
    expect(await toldNow()).toEqual([])
    expect((await audited(s)).filter((r) => r.action === 'handed_over').map((r) => [nameOf(r.details.from as string), nameOf(r.details.to as string)])).toEqual([['owner', 'dan'], ['owner', 'mia'], ['mia', 'owner']])
  })

  test('the same choice twice, and two people at one moment: one result', async () => {
    const s = await scene()
    await member(s, Q.mia, 'editor')
    const events = async () => ((await w.t.admin`select details from audit_events where org_id = ${A} and action = 'specs.looked_after.changed' and details ->> 'project_id' = ${s.projectId} order by id`) as Array<{ details: Record<string, unknown> }>).map((r) => [r.details.of, r.details.from, r.details.to])
    expect((await choose(s.requirements, P.owner, Q.mia.userId)).status).toBe(200)
    expect((await choose(s.requirements, P.owner, Q.mia.userId)).status).toBe(200)
    expect(await events()).toEqual([['spec', null, Q.mia.userId]])
    const both = await Promise.all([choose(s.requirements, P.owner, P.editor.userId), choose(s.design, P.editor, P.owner.userId)])
    expect(both.map((r) => r.status)).toEqual([200, 200])
    const all = await events()
    expect(all).toHaveLength(3)
    expect(all[2]![1]).toBe(all[1]![2]!)
    expect((await lookedAfter(s.requirements)).person?.userId).toBe(all[2]![2] as string)
    // nobody twice is nothing
    await choose(s.requirements, P.owner, null)
    await choose(s.requirements, P.owner, null)
    expect(await events()).toHaveLength(4)
  })

  test('who may not: a Viewer, a Commenter, a guest, another organisation; and what is wrong is refused with nothing stored', async () => {
    const s = await scene()
    await choose(s.requirements, P.owner, P.editor.userId)
    for (const who of [P.viewer, P.commenter]) expect(failure(await choose(s.requirements, who, P.owner.userId))).toEqual([403, 'forbidden'])
    const guest = await w.signIn(uniqueEmail('reader', 'customer.test'))
    await guestRows(w.t.admin, { orgId: A, projectId: s.projectId, by: P.owner.userId, userId: guest.userId, email: guest.email, specId: s.specId, role: 'viewer', now: w.clock.now })
    // a guest does not learn who the others are
    for (const call of [app.call(guest, 'GET', lookedAfterPath(s.requirements)), choose(s.requirements, guest, null), app.call(P.outsider, 'GET', lookedAfterPath(s.requirements)), choose(s.requirements, P.outsider, null), app.call(P.owner, 'GET', lookedAfterPath(crypto.randomUUID()))]) expect(failure(await call)).toEqual([404, 'not_found'])
    for (const userId of [P.viewer.userId, P.outsider.userId, crypto.randomUUID()]) {
      const res = await choose(s.requirements, P.owner, userId)
      expect([failure(res), res.body.error.details]).toEqual([[400, 'validation_failed'], [{ path: 'body.userId', message: 'must be a member of the project who may decide' }]])
    }
    for (const body of ['nobody', 7, undefined, { id: 1 }]) expect(failure(await choose(s.requirements, P.owner, body))).toEqual([400, 'validation_failed'])
    expect(await lookedAfter(s.requirements, P.owner)).toMatchObject({ why: 'chosen', person: { userId: P.editor.userId }, mayChange: true })
    // a page that nobody looks after: a product page, the tasks of nothing
    const { id } = await page(s, 'product', 'our-shop')
    for (const call of [app.call(P.owner, 'GET', lookedAfterPath(id)), choose(id, P.owner, P.editor.userId)]) expect(failure(await call)).toEqual([404, 'not_found'])
  })

  test('passed on in the settings (SGN-9): it is the same choice', async () => {
    const s = await scene()
    await member(s, Q.mia, 'editor')
    await member(s, Q.dan, 'editor')
    await choose(s.requirements, P.owner, Q.mia.userId)
    const things = await app.call(P.owner, 'GET', `${org()}/spec-projects/${s.projectId}/handover/${Q.mia.userId}`)
    expect(things.body.groups.map((g: { kind: string; count: number }) => [g.kind, g.count])).toEqual([['spec', 1]])
    expect((await app.call(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/handover/${Q.mia.userId}`, { groups: [{ kind: 'spec', to: Q.dan.userId }] })).status).toBe(200)
    expect(await lookedAfter(s.requirements)).toMatchObject({ why: 'chosen', person: { userId: Q.dan.userId }, by: { userId: P.owner.userId } })
    expect(first(await found(s))?.slice(0, 2)).toEqual(['dan', 'looks_after'])
  })
})

// ── "Ask Mia instead" ───────────────────────────────────────────────────────

describe('asking somebody else instead', () => {
  test('with a line: it is in their list at once and not in mine, and they are told', async () => {
    const s = await withBasket()
    await member(s, Q.mia, 'editor')
    await told()
    expect((await counts(s, P.owner)).mine).toBe(1)
    const res = await handOver(s, P.owner, Q.mia.userId, 1, '  You were there when it was agreed.  ')
    expect(res.status).toBe(200)
    expect(Difference.parse(res.body)).toMatchObject({ waitsForMe: false, responsible: { userId: Q.mia.userId, why: 'person', document: null, at: now(), by: { userId: P.owner.userId }, words: 'You were there when it was agreed.' }, askedToo: [] })
    expect([(await counts(s, Q.mia)).mine, (await counts(s, P.owner)).mine]).toEqual([1, 0])
    expect(await toldNow()).toEqual([{ who: 'mia', differences: 1, number: 1 }])
    // the same again changes nothing; another line does, and is told on the next day
    expect((await handOver(s, P.owner, Q.mia.userId, 1, 'You were there when it was agreed.')).body.version).toBe(res.body.version)
    expect((await handOver(s, P.owner, Q.mia.userId, 1, 'Please by Friday.')).body.responsible.words).toBe('Please by Friday.')
    expect((await audited(s)).filter((r) => r.action === 'handed_over')).toHaveLength(2)
    expect(JSON.stringify(await audited(s))).not.toContain('Friday')
  })

  test('whoever gave it away, has it or was asked is not proposed as "Ask a person"', async () => {
    const s = await withBasket()
    await member(s, Q.mia, 'editor')
    await member(s, Q.dan, 'admin')
    const proposed = async (who: Person) => nameOf((await one(s, 1, who)).plan!.ask?.userId ?? 'nobody')
    expect(await proposed(Q.mia)).toBe('owner')
    await handOver(s, P.owner, Q.mia.userId)
    expect([await proposed(Q.mia), await proposed(P.editor)]).toEqual(['dan', 'mia'])
    await decide(s, Q.mia, { answer: 'asked', userId: Q.dan.userId })
    expect([await proposed(Q.dan), await proposed(P.editor), await proposed(Q.mia)]).toEqual(['mia', 'mia', 'nobody'])
  })

  test('of what somebody was asked: the question goes on, and is not with them any more', async () => {
    const s = await withBasket()
    await member(s, Q.mia, 'editor')
    await decide(s, P.owner, { answer: 'asked', userId: P.editor.userId, words: 'You know it.' })
    expect((await counts(s, P.editor)).mine).toBe(1)
    const res = await handOver(s, P.editor, Q.mia.userId)
    expect(res.body).toMatchObject({ state: 'open', asked: null, responsible: { userId: Q.mia.userId, by: { userId: P.editor.userId }, words: null } })
    expect([(await counts(s, P.editor)).mine, (await counts(s, Q.mia)).mine, (await counts(s, P.owner)).mine]).toEqual([0, 1, 0])
  })

  test('to nobody: whoever fits by the rule; the same person keeps it without a new message', async () => {
    const s = await withBasket()
    await told()
    await handOver(s, P.owner, P.editor.userId, 1, 'Yours?')
    expect(await toldNow()).toEqual([{ who: 'editor', differences: 1, number: 1 }])
    expect((await handOver(s, P.editor, null)).body.responsible).toMatchObject({ userId: P.owner.userId, why: 'drift_settings', by: null, words: null })
    expect(await toldNow()).toEqual([{ who: 'owner', differences: 1, number: 1 }])
    const before = await one(s)
    expect((await handOver(s, P.editor, null)).body.version).toBe(before.version)
    expect(await toldNow()).toEqual([])
  })

  test('to oneself, or a page that one takes over oneself: nobody is told what they did themselves', async () => {
    const s = await withBasket()
    await member(s, Q.mia, 'editor')
    await told()
    expect((await handOver(s, Q.mia, Q.mia.userId)).body).toMatchObject({ waitsForMe: true, responsible: { userId: Q.mia.userId, by: { userId: Q.mia.userId } } })
    expect(await toldNow()).toEqual([])
    await handOver(s, P.owner, null)
    // back with Olivia, who did that; then Mia chooses herself for the page
    expect(await toldNow()).toEqual([])
    expect((await choose(s.requirements, Q.mia, Q.mia.userId)).status).toBe(200)
    expect([(await one(s, 1, Q.mia)).waitsForMe, await toldNow()]).toEqual([true, []])
    // somebody else's doing is told
    w.clock.now += 1000
    expect((await choose(s.requirements, Q.mia, P.editor.userId)).status).toBe(200)
    expect(await toldNow()).toEqual([{ who: 'editor', differences: 1, number: 1 }])
  })

  test('two people at one moment ask two others: one of them has it, and nothing breaks', async () => {
    for (let i = 0; i < 5; i++) {
      const s = await withBasket()
      await member(s, Q.mia, 'editor')
      await member(s, Q.dan, 'editor')
      const both = await Promise.all([handOver(s, P.owner, Q.mia.userId, 1, 'Mia?'), handOver(s, P.editor, Q.dan.userId, 1, 'Dan?'), choose(s.requirements, P.owner, P.editor.userId)])
      expect(both.map((r) => r.status)).toEqual([200, 200, 200])
      const d = await one(s)
      expect([Q.mia.userId, Q.dan.userId]).toContain(d.responsible!.userId!)
      expect(d.responsible!.words).toBe(d.responsible!.userId === Q.mia.userId ? 'Mia?' : 'Dan?')
      expect((await counts(s, Q.mia)).mine + (await counts(s, Q.dan)).mine).toBe(1)
    }
  })

  test('a line that is too long, one without words, an address, another organisation: refused with nothing stored', async () => {
    const s = await withBasket()
    const send = (body: unknown, who = P.owner) => app.call(who, 'POST', path(s, '/1/hand-over'), body)
    for (const body of [{ userId: P.editor.userId, words: 'x'.repeat(1001) }, { words: 'To whom?' }, { userId: 'mia@a.test' }, { userId: P.editor.userId, words: '   ' }, { userId: P.editor.userId, note: 'x' }, [], 'x']) expect(failure(await send(body))).toEqual([400, 'validation_failed'])
    expect(failure(await send({ userId: P.editor.userId }, P.outsider))).toEqual([404, 'not_found'])
    expect((await one(s)).responsible?.userId).toBe(P.owner.userId)
    expect((await send({ userId: P.editor.userId, words: 'x'.repeat(1000) })).status).toBe(200)
  })

  test('one that is decided: who looks after it changes, nobody is asked anything', async () => {
    const s = await withBasket()
    await member(s, Q.mia, 'editor')
    await told()
    await decide(s, P.owner, { answer: 'text_wrong' })
    expect((await handOver(s, P.owner, Q.mia.userId)).body).toMatchObject({ state: 'text_wrong', responsible: { userId: Q.mia.userId }, waits: false })
    expect(await toldNow()).toEqual([])
    // opened again it is with her
    await reopen(s, P.owner)
    expect(await told()).toEqual([{ who: 'mia', differences: 1, number: 1 }])
  })
})

// ── somebody left ───────────────────────────────────────────────────────────

interface Left {
  personName: string | null
  differences: number
  pages: number
}
const left = () => messages<Left>('specs.drift.person_left')

describe('somebody left', () => {
  test('the project: the rule finds the next one at once, who is told; the Admins hear of it once', async () => {
    const s = await scene()
    await member(s, Q.mia, 'editor')
    await member(s, Q.dan, 'admin')
    await choose(s.requirements, P.owner, Q.mia.userId)
    await record(s, byPullRequest(s), basket(s), basket(s, { question: 'And in the app?', passages: [requirement(s, '1.1', { value: '30 minutes' })] }))
    expect(await told()).toEqual([{ who: 'mia', differences: 2, number: null }])
    await removeMember(s, Q.mia)
    await follows()
    expect(first(await one(s))?.slice(0, 2)).toEqual(['owner', 'drift_settings'])
    expect(await toldNow()).toEqual([{ who: 'owner', differences: 2, number: null }])
    const name = (await w.t.admin`select display_name from users where id = ${Q.mia.userId}`)[0].display_name
    expect(await left()).toEqual([{ who: 'dan', payload: { projectId: s.projectId, projectKey: expect.any(String), personName: name, differences: 2, pages: 0 } }, { who: 'owner', payload: expect.objectContaining({ differences: 2, pages: 0 }) }] as never)
    // the page she looked after is on the list of what nobody looks after now (SGN-9), whose message counts it: not a second time here
    expect(await run(HANDOVER_LEFT_JOB)).toEqual([null])
    expect(await messages('handover.left')).toMatchObject([{ who: 'dan', payload: { personName: name, count: 1 } }, { who: 'owner', payload: { personName: name, count: 1 } }])
    // the page is with nobody any more, also when she comes back
    await member(s, Q.mia, 'editor')
    await follows()
    await told()
    expect((await lookedAfter(s.requirements)).why).toBe('made')
    expect(await left()).toHaveLength(2)
    expect((await audited(s)).filter((r) => r.action === 'handed_over').map((r) => [r.actor, r.details.from, r.details.to])).toEqual([[null, Q.mia.userId, P.owner.userId], [null, Q.mia.userId, P.owner.userId]])
  })

  test('a page of theirs that no list took up, as with a role that changed outside of the list of members: it is with nobody, and the message counts it', async () => {
    const s = await scene()
    await member(s, Q.mia, 'editor')
    await choose(s.requirements, P.owner, Q.mia.userId)
    await member(s, Q.mia, 'viewer')
    await follows()
    expect((await lookedAfter(s.requirements)).why).toBe('made')
    expect(await left()).toMatchObject([{ who: 'owner', payload: { differences: 0, pages: 1 } }])
    expect(await run(HANDOVER_LEFT_JOB)).toEqual([])
  })

  test('while somebody chooses nobody for the page of whoever left: neither waits for the other (#2487)', async () => {
    const s = await scene()
    await member(s, Q.mia, 'editor')
    await choose(s.requirements, P.owner, Q.mia.userId)
    await record(s, byPullRequest(s), basket(s))
    await told()
    await member(s, Q.mia, 'viewer')
    let after: ReturnType<typeof follows>
    await w.t.admin.begin(async (tx) => {
      await tx`set local lock_timeout = '500ms'`
      // as whoever chooses: the page, and then its differences
      await tx`select pg_advisory_xact_lock(hashtextextended(${`drift_differences:${s.projectId}`}, 0))`
      expect(await tx`delete from handover_things where owner_user_id = ${Q.mia.userId} and project_id = ${s.projectId} returning 1`).toHaveLength(1)
      after = follows()
      expect(await answeredOrWaiting(w, after)).toBe('waiting')
      await tx`select 1 from drift_differences where project_id = ${s.projectId} for no key update`
    })
    await after!
    expect(first(await one(s))?.slice(0, 2)).toEqual(['owner', 'drift_settings'])
  })

  test('whom somebody had asked: the question is with who looks after it again', async () => {
    const s = await withBasket()
    await member(s, Q.mia, 'editor')
    await told()
    await decide(s, P.owner, { answer: 'asked', userId: Q.mia.userId, words: 'You know it.' })
    await toldNow()
    await member(s, Q.mia, 'viewer')
    await follows()
    expect(await one(s, 1, P.owner)).toMatchObject({ state: 'open', asked: null, waitsForMe: true, responsible: { userId: P.owner.userId } })
    expect(await toldNow()).toEqual([{ who: 'owner', differences: 1, number: 1 }])
    expect(await left()).toMatchObject([{ who: 'owner', payload: { differences: 1, pages: 0 } }])
  })

  test('somebody whom nobody asked, or who had nothing: no message', async () => {
    const s = await withBasket()
    await member(s, Q.mia, 'editor')
    await told()
    await removeMember(s, Q.mia)
    await follows()
    expect([await left(), await toldNow()]).toEqual([[], []])
  })

  test('a decided one gets its next person too, and nobody is asked anything', async () => {
    const s = await withBasket()
    await member(s, Q.mia, 'editor')
    await handOver(s, P.owner, Q.mia.userId)
    await toldNow()
    await decide(s, Q.mia, { answer: 'code_wrong' })
    await removeMember(s, Q.mia)
    await follows()
    expect(await one(s)).toMatchObject({ state: 'code_wrong', responsible: { userId: P.owner.userId }, askedToo: [] })
    expect(await toldNow()).toEqual([])
    // the code says 90 now: nothing of it is left with anybody
    await push(s, { [s.file]: CODE(90) })
    expect((await one(s)).state).toBe('gone')
  })
})

test('the code of a side is another one: nobody is asked again (DFT-1), and the person stays', async () => {
  const s = await withBasket()
  await told()
  const at = await push(s, { [s.file]: CODE(45) })
  expect(first(await one(s))?.slice(0, 2)).toEqual(['owner', 'drift_settings'])
  expect((await record(s, byPullRequest(s, { commit: at, number: 215 }), basket(s, { code: [code(s, { commit: at, value: '45 days' })] }))).map((r) => r.is)).toEqual(['known'])
  expect(await told()).toEqual([])
})
