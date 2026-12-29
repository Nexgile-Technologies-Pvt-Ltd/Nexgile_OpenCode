/**
 * REG-1 on PostgreSQL, through the routes: open points added by hand with two to six sides, who may do what, the same
 * passages once, a decision and two people who take one at once, what a decision does to the criteria the point concerns,
 * opening again, what a reader without the right on a side's file sees, search, the reminder of a date, the limits, and
 * the kill switch. What an agent proposes is open-points-agent.integration.ts. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { OPEN_POINT_LIMITS, OpenPointDetail, OpenPointList, PERSONAL_DATA_KINDS, RequirementSourceList, VersionRequirementSources, type OpenPoint, type RequirementSource } from '@nexgile/platform-client'
import { addKnowledgeFile } from '../../../test/helpers/knowledge-file.ts'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { deleteFile } from '../../knowledge/files.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { applyServerChange, startCollab, type CollabService } from '../collab/index.ts'
import { openPointRemindersEnv, runDuePoints } from '../open-points/reminders.ts'
import { indexForActivity } from '../search/index.ts'
import type { SpecsActivityEntry } from '../activity.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, deleteSpec, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(30_000)

const DAY = 86_400_000
let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let service: CollabService
let sctx: SpecsContext
let A = ''
let projectId = ''
let otherProject = ''
const P = {} as Record<'owner' | 'editor' | 'commenter' | 'viewer' | 'guest' | 'outsider', Person>
const files = {} as Record<'operations' | 'legal' | 'elsewhere', string>

/** Texts that must never reach a log line, an audit row, the activity or a notification. */
const SECRET = {
  title: 'How long may a refund take?',
  operations: 'Refunds are paid within 5 working days',
  legal: 'A refund must reach the buyer within 2 working days',
  decision: 'Two working days hold, also for cards from abroad',
  reason: 'The law of the country of sale says so',
  comment: 'The bank confirmed it on the phone',
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'opn')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.commenter = await w.signIn(`opn-commenter-${Date.now().toString(36)}@a.test`)
  P.guest = await w.signIn(`opn-guest-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.commenter, 'editor')
  await addMember(w, A, P.guest, 'editor')
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const actor = { userId: P.owner.userId, source: 'person' as const }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      projectId = (await createProject(tx, sctx, actor, { name: 'Points', key: 'OPN', description: 'REG-1', visibility: 'private' })).id
      otherProject = (await createProject(tx, sctx, actor, { name: 'Elsewhere', key: 'ELO', description: '', visibility: 'private' })).id
      await putMember(tx, sctx, actor, projectId, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, projectId, P.viewer.userId, 'viewer')
      await putMember(tx, sctx, actor, projectId, P.commenter.userId, 'commenter')
    },
    { userId: P.owner.userId },
  )
  files.operations = await file(projectId, 'Operations handbook.md', [{ path: ['Refunds'], text: `General words.\n\n${SECRET.operations}. The buyer gets an email.` }], 2)
  files.legal = await file(projectId, 'Legal notes.md', [{ path: ['Buyers', 'Money back'], text: `${SECRET.legal}. Gifts are paid back to the giver.` }])
  files.elsewhere = await file(otherProject, 'Elsewhere.md', [{ path: [], text: 'Nobody outside this project reads these words.' }])
  app = w.app({ config: { port: 0, internalPort: 0 } })
  service = await startCollab({
    db: w.t.db,
    config: { ...app.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: app.deps.logger,
    authenticator: app.deps.authenticator,
    audit: app.deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })
}, 120_000)

afterAll(async () => {
  await service?.close()
  const logs = [...(app?.lines ?? []), ...(w?.lines ?? [])].join('\n')
  const audits = JSON.stringify(await w.t.admin`select details from audit_events where action like 'specs.open_point.%'`)
  const activity = JSON.stringify(await w.t.admin`select data from spec_activity where verb like 'specs.open_point.%'`)
  const told = JSON.stringify(await w.t.admin`select payload from notifications where type like 'specs.open_point.%'`)
  for (const text of Object.values(SECRET)) for (const place of [logs, audits, activity, told]) expect(place.includes(text)).toBe(false)
  await w?.close()
}, 60_000)

const file = (project: string | null, name: string, chunks: Array<{ path: string[]; text: string }>, version = 1): Promise<string> =>
  addKnowledgeFile(w.t.admin, { orgId: A, projectId: project, name, createdBy: P.owner.userId, chunks, versions: [{ version }] })

const CRITERION = 'WHEN a refund is accepted THE SYSTEM SHALL pay it to the original card.'
const requirements = `# Requirements: Refunds\n\n## Introduction\n\nWords.\n\n## Requirements\n\n### Requirement 1: Pay a refund\n\n#### Acceptance Criteria\n\n1. ${CRITERION}\n2. WHEN the order is a gift THE SYSTEM SHALL ask for the giver.\n`
let specs = 0
async function newSpec(project = projectId): Promise<{ specId: string; documentId: string; title: string }> {
  const title = `Refunds ${++specs}`
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const made = await createSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, project, { name: title, type: 'feature', description: '', markdown: { requirements } })
      return { specId: made.spec.id, documentId: made.documents.find((d) => d.kind === 'requirements')!.id, title }
    },
    { userId: P.owner.userId },
  )
}

const base = (project = projectId) => `/api/v1/orgs/${A}/spec-projects/${project}/open-points`
const knowledge = (fileId: string, quote: string) => ({ target: { kind: 'knowledge', fileId, quote } })
const said = (statement: string, datedOn?: string) => ({ target: { kind: 'statement', statement }, ...(datedOn ? { datedOn } : {}) })
let words = 0
/** Two sides nobody named before, so that a test's point is its own. */
const sides = () => [said(`Refunds take ${++words} days, says one`), said(`Refunds take ${++words} days, says another`)]
const create = (who: Person | null, body: Record<string, unknown> = {}, headers?: Record<string, string>) => w.call(who, 'POST', base(), { title: SECRET.title, sides: sides(), ...body }, headers)
const answer = (res: { status: number; body: any }) => [res.status, res.body?.error?.code ?? null]
async function made(who: Person, body: Record<string, unknown> = {}): Promise<OpenPoint> {
  const res = await create(who, body)
  expect([...answer(res), res.body?.error?.details ?? null]).toEqual([201, null, null])
  return OpenPointDetail.parse(res.body).point
}
async function get(who: Person, number: number): Promise<OpenPointDetail> {
  const res = await w.call(who, 'GET', `${base()}/${number}`)
  expect(res.status).toBe(200)
  return OpenPointDetail.parse(res.body)
}
async function list(who: Person, query = ''): Promise<OpenPointList> {
  const res = await w.call(who, 'GET', `${base()}${query}`)
  expect(res.status).toBe(200)
  return OpenPointList.parse(res.body)
}
const patch = (who: Person | null, p: OpenPoint, body: Record<string, unknown>) => w.call(who, 'PATCH', `${base()}/${p.number}`, { updatedAt: p.updatedAt, ...body })
const decide = (who: Person | null, p: OpenPoint, body: Record<string, unknown>, headers?: Record<string, string>) => w.call(who, 'POST', `${base()}/${p.number}/decisions`, { updatedAt: p.updatedAt, ...body }, headers)
const decided = (more: Record<string, unknown> = {}) => ({ outcome: 'decided', decision: SECRET.decision, reason: SECRET.reason, ...more })
const link = (who: Person | null, p: OpenPoint, body: Record<string, unknown>) => w.call(who, 'POST', `${base()}/${p.number}/links`, body)
const lines = (d: OpenPointDetail) => d.history.map((h) => h.event)
const sourcesOf = async (who: Person, documentId: string): Promise<RequirementSource[]> => RequirementSourceList.parse((await w.call(who, 'GET', `/api/v1/orgs/${A}/documents/${documentId}/sources`)).body).items
const told = async (type: string, pointKey: string): Promise<Array<Record<string, unknown>>> =>
  ((await w.t.admin`select user_id, payload from notifications where type = ${`specs.open_point.${type}`} and payload ->> 'pointKey' = ${pointKey} order by created_at, id`) as Array<{ user_id: string; payload: Record<string, unknown> }>).map((n) => ({ to: n.user_id, ...n.payload }))
async function flag(enabled: boolean): Promise<void> {
  await changeFlag(w.t.db, 'specs.open_points', () => ({ enabled }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `REG-1 test: ${enabled ? 'on' : 'off'}` })
  await w.deps.flags.refresh()
}

describe('adding a point', () => {
  test('two files that disagree: each side has the words of its file, its headings, version and date, and the point its number', async () => {
    const spec = await newSpec()
    const p = await made(P.editor, {
      note: 'Support asks every week.',
      sides: [knowledge(files.operations, 'refunds are paid within 5 working days'), { ...knowledge(files.legal, `“${SECRET.legal}”`), datedOn: '2026-03-01' }],
      ownerId: P.editor.userId,
      dueOn: new Date(w.clock.now + 10 * DAY).toISOString().slice(0, 10),
      links: [{ specId: spec.specId }],
    })
    expect(p).toMatchObject({ key: `OP-${p.number}`, kind: 'contradiction', state: 'open', title: SECRET.title, note: 'Support asks every week.', ownerId: P.editor.userId, decision: null, source: 'person', createdBy: P.editor.userId })
    expect(p.sides.map((s) => [s.kind, s.readable, s.says, s.name, s.fileVersion, s.headingPath])).toEqual([
      ['knowledge', true, SECRET.operations, 'Operations handbook.md', 2, ['Refunds']],
      ['knowledge', true, SECRET.legal, 'Legal notes.md', 1, ['Buyers', 'Money back']],
    ])
    expect(p.sides[0]!.date).toMatch(/^\d{4}-\d\d-\d\d$/)
    expect(p.sides[1]!.date).toBe('2026-03-01')
    expect(p.links.map((l) => [l.kind, l.spec?.id])).toEqual([['spec', spec.specId]])
    expect(lines(await get(P.viewer, p.number))).toEqual(['created', 'assigned', 'due'])
    // the project's event stream hears of it, with ids, codes and counts only
    const [event] = (await w.t.admin`select verb, object_type, data from spec_activity where object_id = ${p.id}`) as Array<Record<string, unknown>>
    expect(event).toEqual({ verb: 'specs.open_point.created', object_type: 'open_point', data: { project_id: projectId, point: p.key, kind: 'contradiction', state: 'open', sides: 2, links: 1 } })
  })

  test('a source and a document, a comment, a work item with what it says, a page: every kind of side', async () => {
    const spec = await newSpec()
    const thread = await w.call(P.commenter, 'POST', `/api/v1/orgs/${A}/documents/${spec.documentId}/comment-threads`, { anchor: { type: 'document' }, body: 'It took nine days for me.' })
    expect(thread.status).toBe(201)
    const commentId = ((await w.t.admin`select c.id from spec_comments c join spec_comment_threads t on t.id = c.thread_id where t.document_id = ${spec.documentId}`) as Array<{ id: string }>)[0]!.id
    const item = await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/work-items`, { title: 'Pay refunds faster' })
    expect(item.status).toBe(201)
    const itemId = ((await w.t.admin`select id from work_items where project_id = ${projectId} order by number desc limit 1`) as Array<{ id: string }>)[0]!.id
    const p = await made(P.commenter, {
      sides: [
        { target: { kind: 'document', documentId: spec.documentId, quote: 'pay it to the original card' } },
        { target: { kind: 'comment', commentId } },
        { target: { kind: 'work_item', workItemId: itemId }, says: 'Refunds go out the same day' },
        { target: { kind: 'web', url: 'https://rules.example.test/refunds', title: 'The law', quote: 'Refunds within 14 days' } },
      ],
    })
    expect(p.sides.map((s) => [s.kind, s.says, s.name])).toEqual([
      ['document', 'pay it to the original card', 'Requirements'],
      ['comment', 'It took nine days for me.', expect.any(String)],
      ['work_item', 'Refunds go out the same day', expect.stringContaining('Pay refunds faster')],
      ['web', 'Refunds within 14 days', 'The law'],
    ])
    expect(p.sides[0]!.document).toMatchObject({ id: spec.documentId, kind: 'requirements', specTitle: spec.title })
  })

  test('a quote that is not in its file is refused with the side it is on, and nothing is written', async () => {
    const before = (await list(P.viewer, '?state=all')).counts
    const refused = async (list: unknown[], who = P.editor) => {
      const res = await create(who, { sides: list })
      return [res.status, res.body.error.code, res.body.error.details]
    }
    expect(await refused([knowledge(files.operations, SECRET.operations), knowledge(files.legal, 'A refund must reach the buyer within 3 working days')])).toEqual([422, 'source_refused', { problem: 'quote_not_found', sides: [{ index: 1, problem: 'quote_not_found' }] }])
    // a file of another project looks like one that is not there
    expect(await refused([knowledge(files.elsewhere, 'Nobody outside this project'), knowledge(crypto.randomUUID(), SECRET.legal)], P.owner)).toEqual([422, 'source_refused', { problem: 'not_found', sides: [{ index: 0, problem: 'not_found' }, { index: 1, problem: 'not_found' }] }])
    // the same words twice are one side
    expect(await refused([knowledge(files.legal, SECRET.legal), knowledge(files.legal, SECRET.legal)])).toEqual([422, 'source_refused', { problem: 'already_there', sides: [{ index: 1, problem: 'already_there' }] }])
    expect(await refused([said('One day'), { target: { kind: 'web', url: 'https://rules.example.test/refunds' } }])).toEqual([422, 'source_refused', { problem: 'quote_missing', sides: [{ index: 1, problem: 'quote_missing' }] }])
    expect((await list(P.viewer, '?state=all')).counts).toEqual(before)
  })

  test('one side, seven sides, no title, a date that is over, a person who cannot open the project', async () => {
    expect(answer(await create(P.editor, { sides: [said('One side only')] }))).toEqual([400, 'validation_failed'])
    expect(answer(await create(P.editor, { sides: Array.from({ length: 7 }, (_, i) => said(`Side number ${i}`)) }))).toEqual([400, 'validation_failed'])
    expect((await made(P.editor, { sides: Array.from({ length: 6 }, (_, i) => said(`Side of six, number ${i}`)) })).sides).toHaveLength(6)
    expect(answer(await create(P.editor, { title: '   ' }))).toEqual([400, 'validation_failed'])
    expect(answer(await create(P.editor, { title: 'x'.repeat(OPEN_POINT_LIMITS.titleChars + 1) }))).toEqual([400, 'validation_failed'])
    expect((await made(P.editor, { title: '返金は何日？ 🧾 ' + 'é'.repeat(280) })).title).toStartWith('返金は何日？ 🧾')
    expect(answer(await create(P.editor, { dueOn: new Date(w.clock.now - 3 * DAY).toISOString().slice(0, 10) }))).toEqual([400, 'validation_failed'])
    expect(answer(await create(P.editor, { dueOn: '2099-01-01' }))).toEqual([400, 'validation_failed'])
    expect(answer(await create(P.editor, { ownerId: P.guest.userId }))).toEqual([400, 'validation_failed'])
    expect(answer(await create(P.editor, { ownerId: P.outsider.userId }))).toEqual([400, 'validation_failed'])
  })

  test('the same passages once, in any order and with more or fewer words of them; a person may add it all the same', async () => {
    const a = await file(projectId, 'Prices.md', [{ path: [], text: 'The price list counts from May. It is checked by finance.' }])
    const b = await file(projectId, 'Shop.md', [{ path: [], text: 'The price list counts from June.' }])
    const text = (id: string) => (id === a ? 'The price list counts from May' : 'The price list counts from June')
    const p = await made(P.editor, { sides: [knowledge(a, text(a)), knowledge(b, text(b))] })
    const again = await create(P.editor, { sides: [knowledge(b, `${text(b)}.`), knowledge(a, `${text(a)}. It is checked by finance.`)] })
    expect([again.status, again.body.error.code, again.body.error.details]).toEqual([409, 'open_point_exists', { number: p.number, state: 'open' }])
    const all = await create(P.editor, { sides: [knowledge(b, text(b)), knowledge(a, text(a))], evenIfThere: true })
    expect(all.status).toBe(201)
    // another sentence of the same file is another point
    expect((await create(P.editor, { sides: [knowledge(a, 'It is checked by finance'), knowledge(b, text(b))] })).status).toBe(201)
  })

  test('a double click adds one', async () => {
    const body = { sides: sides() }
    const key = { 'Idempotency-Key': crypto.randomUUID() }
    const both = [await create(P.editor, body, key), await create(P.editor, body, key)]
    expect(both.map((r) => r.status)).toEqual([201, 201])
    expect(both[1]!.body.point.id).toBe(both[0]!.body.point.id)
    // without the key the passages say it
    const other = { sides: sides() }
    const answers = await Promise.all([create(P.editor, other), create(P.editor, other)])
    expect(answers.map((r) => r.status).sort()).toEqual([201, 409])
  })
})

describe('who may do what', () => {
  test('a Commenter adds, comments and links, and changes their own point; deciding and others’ points need an editor', async () => {
    const spec = await newSpec()
    const mine = await made(P.commenter, { ownerId: P.commenter.userId })
    expect(answer(await create(P.commenter, { ownerId: P.editor.userId }))).toEqual([403, 'forbidden'])
    const renamed = await patch(P.commenter, mine, { title: 'In better words' })
    expect([renamed.status, renamed.body.point.title]).toEqual([200, 'In better words'])
    expect(answer(await patch(P.commenter, renamed.body.point, { ownerId: P.editor.userId }))).toEqual([403, 'forbidden'])
    expect((await w.call(P.commenter, 'POST', `${base()}/${mine.number}/comments`, { body: SECRET.comment })).status).toBe(201)
    expect((await link(P.commenter, mine, { specId: spec.specId })).status).toBe(200)
    for (const outcome of [decided(), { outcome: 'dismissed', reason: 'No' }, { outcome: 'accepted' }]) expect(answer(await decide(P.commenter, renamed.body.point, outcome))).toEqual([403, 'forbidden'])
    const theirs = await made(P.editor, { links: [{ specId: spec.specId }] })
    expect(answer(await patch(P.commenter, theirs, { title: 'Not mine' }))).toEqual([403, 'forbidden'])
    expect(answer(await w.call(P.commenter, 'DELETE', `${base()}/${theirs.number}/links/${theirs.links[0]!.id}`))).toEqual([403, 'forbidden'])
  })

  test('a Viewer reads only; no role, another organisation and a point of another project are 404; signed out 401', async () => {
    const p = await made(P.editor)
    expect((await get(P.viewer, p.number)).point.title).toBe(SECRET.title)
    const writes = (who: Person | null) => [create(who), patch(who, p, { title: 'X' }), decide(who, p, decided()), w.call(who, 'POST', `${base()}/${p.number}/comments`, { body: 'X' }), link(who, p, { specId: crypto.randomUUID() }), w.call(who, 'DELETE', `${base()}/${p.number}/links/${crypto.randomUUID()}`)]
    const reads = (who: Person | null) => [w.call(who, 'GET', base()), w.call(who, 'GET', `${base()}/${p.number}`)]
    const statuses = async (calls: Array<Promise<{ status: number }>>) => [...new Set((await Promise.all(calls)).map((r) => r.status))]
    expect(await statuses(writes(P.viewer))).toEqual([403])
    for (const who of [P.guest, P.outsider]) expect(await statuses([...writes(who), ...reads(who)])).toEqual([404])
    expect(await statuses([...writes(null), ...reads(null)])).toEqual([401])
    expect((await w.call(P.owner, 'GET', `${base(otherProject)}/${p.number}`)).status).toBe(404)
    expect((await w.call(P.owner, 'GET', `${base()}/999999`)).status).toBe(404)
  })
})

describe('deciding', () => {
  test('whoever was to settle it learns that it does not wait for them any more, and who settles it now', async () => {
    let p = await made(P.commenter)
    const give = async (who: Person, ownerId: string | null) => {
      const res = await patch(who, p, { ownerId })
      expect(res.status).toBe(200)
      p = OpenPointDetail.parse(res.body).point
    }
    const gone = async () => ((await w.t.admin`select user_id, payload from notifications where type = 'specs.open_point.unassigned' and payload ->> 'pointKey' = ${p.key} order by created_at, id`) as Array<{ user_id: string; payload: Record<string, unknown> }>).map((n) => [n.user_id, n.payload.to, n.payload.toName])
    await give(P.editor, P.owner.userId)
    expect(await gone()).toEqual([])
    await give(P.editor, P.commenter.userId)
    await give(P.editor, null)
    // they gave themselves a point, and somebody else takes it
    await give(P.commenter, P.commenter.userId)
    await give(P.editor, P.editor.userId)
    // who gives their own away knows it
    await give(P.editor, P.owner.userId)
    expect(await gone()).toEqual([
      [P.owner.userId, 'somebody', expect.any(String)],
      [P.commenter.userId, 'nobody', undefined],
      [P.commenter.userId, undefined, undefined],
    ])
    expect(JSON.stringify(await told('unassigned', p.key))).not.toContain(SECRET.title)
  })

  test('a side is chosen with a reason: who, when and why stay, and the people who took part are told', async () => {
    const p = await made(P.commenter)
    await w.call(P.viewer, 'GET', `${base()}/${p.number}`)
    const owned = OpenPointDetail.parse((await patch(P.editor, p, { ownerId: P.owner.userId })).body).point
    expect(await told('assigned', p.key)).toEqual([{ to: P.owner.userId, projectId, projectKey: 'OPN', pointKey: p.key, actorName: expect.any(String) }])
    const res = await decide(P.editor, owned, decided({ sideId: p.sides[1]!.id }))
    expect(res.status).toBe(200)
    const after = OpenPointDetail.parse(res.body)
    expect(after.point).toMatchObject({ state: 'decided', decision: { sideId: p.sides[1]!.id, decision: SECRET.decision, reason: SECRET.reason, by: P.editor.userId, at: new Date(w.clock.now).toISOString() } })
    expect(after.history.at(-1)).toMatchObject({ event: 'decided', by: P.editor.userId, body: SECRET.decision, reason: SECRET.reason, sideId: p.sides[1]!.id })
    expect((await told('decided', p.key)).map((n) => [n.to, n.outcome]).sort()).toEqual([[P.commenter.userId, 'decided'], [P.owner.userId, 'decided']].sort())
    // decided is decided: nothing but a comment, until it is opened again
    expect(answer(await patch(P.editor, after.point, { title: 'Other words' }))).toEqual([409, 'already_decided'])
    expect(answer(await decide(P.editor, after.point, decided()))).toEqual([409, 'already_decided'])
  })

  test('a third answer; a side of another point, and no reason, are refused', async () => {
    const p = await made(P.editor)
    const other = await made(P.editor)
    expect(answer(await decide(P.editor, p, decided({ sideId: other.sides[0]!.id })))).toEqual([400, 'validation_failed'])
    for (const body of [{ outcome: 'decided', decision: 'Three days' }, { outcome: 'decided', decision: '', reason: 'x' }, { outcome: 'dismissed' }, { outcome: 'reopened', reason: 'x' }, { outcome: 'accepted' }])
      expect([body.outcome, ...answer(await decide(P.editor, p, body))]).toEqual([body.outcome, 400, 'validation_failed'])
    const third = await decide(P.editor, p, decided())
    expect([third.status, third.body.point.decision.sideId]).toEqual([200, null])
  })

  test('two people decide at once: one decision counts, the other sees it and writes nothing over it', async () => {
    const p = await made(P.editor)
    const answers = await Promise.all([decide(P.editor, p, decided({ decision: 'Five days' })), decide(P.owner, p, decided({ decision: 'Two days' }))])
    expect(answers.map((r) => r.status).sort()).toEqual([200, 409])
    const won = answers.find((r) => r.status === 200)!.body.point.decision
    const lost = answers.find((r) => r.status === 409)!.body.error
    expect(lost.code).toBe('version_conflict')
    expect(lost.details.current).toMatchObject({ number: p.number, state: 'decided', decision: won })
    expect((await get(P.viewer, p.number)).point.decision).toEqual(won)
    // the same for a change of the title against a newer owner
    const q = await made(P.editor)
    await patch(P.editor, q, { ownerId: P.owner.userId })
    const stale = await patch(P.owner, q, { title: 'Too late' })
    expect([...answer(stale), stale.body.error.details.current.ownerId]).toEqual([409, 'version_conflict', P.owner.userId])
    // the same request again answers what the first did
    const r = await made(P.editor)
    const key = { 'Idempotency-Key': crypto.randomUUID() }
    expect([(await decide(P.editor, r, decided(), key)).status, (await decide(P.editor, r, decided(), key)).status]).toEqual([200, 200])
    expect(lines(await get(P.editor, r.number)).filter((e) => e === 'decided')).toHaveLength(1)
  })

  test('dismissed with a reason and opened again: the history keeps every line', async () => {
    let p = await made(P.editor)
    const step = async (body: Record<string, unknown>) => {
      const res = await decide(P.editor, p, body)
      expect(answer(res)).toEqual([200, null])
      p = OpenPointDetail.parse(res.body).point
      return p.state
    }
    expect(await step({ outcome: 'dismissed', reason: 'They mean two countries' })).toBe('dismissed')
    expect(p.decision).toMatchObject({ decision: null, sideId: null, reason: 'They mean two countries' })
    expect(await step({ outcome: 'reopened', reason: 'They do not' })).toBe('open')
    expect(p.decision).toBeNull()
    expect(await step(decided())).toBe('decided')
    expect(await step({ outcome: 'reopened', reason: 'The law changed' })).toBe('open')
    const { history } = await get(P.viewer, p.number)
    expect(history.map((h) => [h.event, h.body, h.reason])).toEqual([
      ['created', null, null],
      ['dismissed', null, 'They mean two countries'],
      ['reopened', null, 'They do not'],
      ['decided', SECRET.decision, SECRET.reason],
      ['reopened', null, 'The law changed'],
    ])
  })
})

describe('the decision log', () => {
  const log = (who: Person | null, p: OpenPoint, headers?: Record<string, string>) => w.call(who, 'POST', `${base()}/${p.number}/decision-log`, { updatedAt: p.updatedAt }, headers)
  const decidedPoint = async (body: Record<string, unknown> = {}, more: Record<string, unknown> = {}): Promise<OpenPoint> => {
    const p = await made(P.editor, body)
    return OpenPointDetail.parse((await decide(P.editor, p, decided(more))).body).point
  }
  const markdownOf = async (documentId: string) => ((await w.t.admin`select markdown, design_scope as scope, title, name from spec_documents where id = ${documentId}`) as Array<{ markdown: string; scope: string; title: string; name: string }>)[0]!

  test('one press writes a decision document with the question, the decision, its reason and who took it; its Decision names the point', async () => {
    const p = await decidedPoint({ note: 'The payment job depends on it.', sides: [knowledge(files.operations, SECRET.operations), said('Refunds take a week, says the phone script')] })
    expect((await get(P.viewer, p.number)).log).toBeNull()
    const res = await log(P.editor, p)
    expect([res.status, res.body?.error ?? null]).toEqual([201, null])
    const detail = OpenPointDetail.parse(res.body)
    expect(detail.log).toMatchObject({ kind: 'system_design', title: SECRET.title, name: `op-${p.number}-how-long-may-a-refund-take` })
    const document = await markdownOf(detail.log!.id)
    expect(document.scope).toBe('decision')
    for (const words of ['The payment job depends on it.', `the open point ${p.key}`, SECRET.decision, `Reason: ${SECRET.reason}`, `Decided by ${p.decision!.byName}.`, '## Status\n\nAccepted', `## Date\n\n${p.decision!.at.slice(0, 10)}`]) expect(document.markdown).toContain(words)
    // what a side says is not for everyone who reads the document
    expect(document.markdown).not.toContain(SECRET.operations)
    expect(detail.point.links.map((l) => [l.kind, l.document?.id, l.anchorText])).toEqual([['place', detail.log!.id, 'Decision']])
    expect(lines(detail)).toEqual(['created', 'decided', 'linked'])
    expect((await sourcesOf(P.viewer, detail.log!.id)).map((s) => [s.kind, s.name, s.quote])).toEqual([['statement', p.key, SECRET.decision]])
    // pressed again, by hand or by a retry: the document there is
    const again = OpenPointDetail.parse((await log(P.owner, p)).body)
    expect([again.log!.id, again.point.links.length]).toEqual([detail.log!.id, 1])
  })

  test('two people press at once: one document', async () => {
    const p = await decidedPoint({ title: 'Which currency on the invoice?' })
    const both = await Promise.all([log(P.editor, p), log(P.owner, p)])
    expect(both.map((r) => r.status)).toEqual([201, 201])
    expect(new Set(both.map((r) => r.body.log.id)).size).toBe(1)
  })

  test('decided anew, the new decision gets a document of its own; a decision document a person linked counts; a deleted one does not', async () => {
    const title = '退款期限 🎁'
    const p = await decidedPoint({ title })
    const first = OpenPointDetail.parse((await log(P.editor, p)).body)
    expect(first.log).toMatchObject({ title, name: `op-${p.number}` })
    w.clock.now += 60_000
    const reopened = OpenPointDetail.parse((await decide(P.editor, first.point, { outcome: 'reopened', reason: SECRET.reason })).body)
    expect(reopened.log).toBeNull()
    expect(answer(await log(P.editor, reopened.point))).toEqual([400, 'validation_failed'])
    const anew = OpenPointDetail.parse((await decide(P.editor, reopened.point, decided({ decision: 'Seven days' }))).body)
    expect(anew.log).toBeNull()
    const second = OpenPointDetail.parse((await log(P.editor, anew.point)).body)
    expect([second.log!.name, second.log!.id === first.log!.id]).toEqual([`op-${p.number}-2`, false])
    expect((await markdownOf(second.log!.id)).markdown).toContain('Seven days')
    expect((await w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/documents/${second.log!.id}`)).status).toBe(204)
    expect((await get(P.editor, p.number)).log).toBeNull()
    const theirs = await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/documents`, { kind: 'system_design', scope: 'decision', name: 'refund-days', title: 'Refund days' })
    expect(theirs.status).toBe(201)
    expect((await link(P.commenter, anew.point, { documentId: theirs.body.id })).status).toBe(200)
    expect((await get(P.editor, p.number)).log).toMatchObject({ id: theirs.body.id, name: 'refund-days' })
  })

  test('an open or dismissed point, an old version of it, a commenter, a viewer and other people write nothing', async () => {
    const p = await decidedPoint()
    expect(answer(await log(P.commenter, p))).toEqual([403, 'forbidden'])
    expect(answer(await log(P.viewer, p))).toEqual([403, 'forbidden'])
    expect(answer(await log(P.guest, p))).toEqual([404, 'not_found'])
    expect(answer(await log(P.outsider, p))).toEqual([404, 'not_found'])
    expect((await log(null, p)).status).toBe(401)
    expect(answer(await log(P.editor, { ...p, updatedAt: p.createdAt }))).toEqual([409, 'version_conflict'])
    expect(answer(await log(P.editor, await made(P.editor)))).toEqual([400, 'validation_failed'])
    expect((await get(P.editor, p.number)).log).toBeNull()
  })

  test("the project's own template of a decision is what it starts from", async () => {
    const saved = await w.call(P.owner, 'PUT', `/api/v1/orgs/${A}/spec-projects/${projectId}/templates/system-design-decision`, { markdown: '# {{title}}\n\n## Decision\n\n## Who must know\n\nThe support team.\n' })
    expect([saved.status, saved.body?.error ?? null]).toEqual([200, null])
    try {
      const p = await decidedPoint({ title: 'Who signs a refund?' })
      const { markdown } = await markdownOf(OpenPointDetail.parse((await log(P.editor, p)).body).log!.id)
      expect(markdown).toContain(`## Decision\n\n${SECRET.decision}`)
      expect(markdown).toContain('## Who must know\n\nThe support team.')
      expect(markdown).toContain('## Status\n\nAccepted')
    } finally {
      await w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/spec-projects/${projectId}/templates/system-design-decision`)
    }
  })
})

describe('what a point concerns', () => {
  test('a criterion shows the point as its source, then its decision, and the point again once it is open; a version keeps what it had', async () => {
    const spec = await newSpec()
    const p = await made(P.editor, { links: [{ documentId: spec.documentId, anchor: '1.1' }] })
    expect(p.links).toEqual([expect.objectContaining({ kind: 'place', anchor: '1.1', anchorText: CRITERION, anchorGone: false, document: expect.objectContaining({ id: spec.documentId }) })])
    const [asPoint] = await sourcesOf(P.viewer, spec.documentId)
    expect(asPoint).toMatchObject({ kind: 'open_point', anchor: '1.1', readable: true, name: `${p.key} ${SECRET.title}`, refId: p.id, quote: null })
    // it is taken off at the point, not in the document
    expect(answer(await w.call(P.editor, 'DELETE', `/api/v1/orgs/${A}/documents/${spec.documentId}/sources/${asPoint!.id}`))).toEqual([403, 'forbidden'])
    const version = await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/documents/${spec.documentId}/versions`, { name: 'Before the decision' })
    expect(version.status).toBe(201)

    const after = OpenPointDetail.parse((await decide(P.editor, p, decided())).body).point
    const sources = await sourcesOf(P.viewer, spec.documentId)
    expect(sources).toEqual([expect.objectContaining({ kind: 'statement', anchor: '1.1', quote: SECRET.decision, name: p.key, refId: p.id, createdBy: P.editor.userId })])
    expect(after.links.map((l) => [l.kind, l.anchor])).toEqual([['place', '1.1']])
    const versionId = ((await w.t.admin`select id from spec_document_versions where document_id = ${spec.documentId} and name = 'Before the decision'`) as Array<{ id: string }>)[0]!.id
    const was = VersionRequirementSources.parse((await w.call(P.viewer, 'GET', `/api/v1/orgs/${A}/document-versions/${versionId}/sources`)).body).items
    expect(was.map((s) => [s.kind, s.state])).toEqual([['open_point', 'removed']])

    const open = OpenPointDetail.parse((await decide(P.editor, after, { outcome: 'reopened', reason: 'Not yet' })).body).point
    expect((await sourcesOf(P.viewer, spec.documentId)).map((s) => s.kind)).toEqual(['open_point'])
    const bare = await w.call(P.editor, 'DELETE', `${base()}/${open.number}/links/${open.links[0]!.id}`)
    expect([bare.status, bare.body.point.links]).toEqual([200, []])
    expect(await sourcesOf(P.viewer, spec.documentId)).toEqual([])
    expect(lines(await get(P.viewer, p.number)).slice(-2)).toEqual(['reopened', 'unlinked'])
  })

  test('the point follows its criterion when the text moves, also into an approved document', async () => {
    const spec = await newSpec()
    await w.t.admin`update spec_documents set lock = 'approved' where id = ${spec.documentId}`
    const p = await made(P.editor)
    const linked = await link(P.commenter, p, { documentId: spec.documentId, anchor: '1.2' })
    expect(linked.status).toBe(200)
    await w.t.admin`update spec_documents set lock = 'none' where id = ${spec.documentId}`
    await applyServerChange(A, spec.documentId, { kind: 'suggestions', actorUserId: P.editor.userId, ref: 'test' }, ({ doc, adapter }) => adapter.applyMarkdown(doc, requirements.replace(`1. ${CRITERION}\n2.`, '1.'), 'requirements', 'test'))
    for (let i = 0; i < 100 && (await get(P.viewer, p.number)).point.links[0]!.anchor !== '1.1'; i++) await Bun.sleep(50)
    expect((await get(P.viewer, p.number)).point.links[0]).toMatchObject({ anchor: '1.1', anchorGone: false })
  })

  test('a spec, a document and a place; twice is once; what is not of the project or not there is refused', async () => {
    const spec = await newSpec()
    const elsewhere = await newSpec(otherProject)
    const p = await made(P.editor)
    const ok = async (body: Record<string, unknown>) => (await link(P.editor, p, body)).body.point.links.length
    expect([await ok({ specId: spec.specId }), await ok({ specId: spec.specId }), await ok({ documentId: spec.documentId }), await ok({ documentId: spec.documentId, anchor: 'Introduction' }), await ok({ documentId: spec.documentId, anchor: 'Introduction' })]).toEqual([1, 1, 2, 3, 3])
    expect(answer(await link(P.owner, p, { specId: elsewhere.specId }))).toEqual([404, 'not_found'])
    expect(answer(await link(P.owner, p, { documentId: elsewhere.documentId, anchor: '1.1' }))).toEqual([404, 'not_found'])
    const gone = await link(P.editor, p, { documentId: spec.documentId, anchor: '9.9' })
    expect([...answer(gone), gone.body.error.details.problem]).toEqual([422, 'source_refused', 'anchor_not_found'])
    expect(answer(await link(P.editor, p, { specId: spec.specId, documentId: spec.documentId }))).toEqual([400, 'validation_failed'])
    // a deleted spec is not listed any more, and nothing else changes
    await w.t.db.withOrg(A, (tx) => deleteSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, spec.specId), { userId: P.owner.userId })
    expect((await get(P.viewer, p.number)).point.links).toEqual([])
  })

  test('at most 50, places and all', async () => {
    const p = await made(P.editor)
    await w.t.admin`insert into open_point_links (id, org_id, project_id, point_id, spec_id) select gen_random_uuid(), ${A}, ${projectId}, ${p.id}, s.id from specs s where s.project_id = ${projectId} and s.deleted_at is null limit 1`
    const more: string[] = []
    while (more.length < OPEN_POINT_LIMITS.links - 1) more.push((await newSpec()).specId)
    for (const id of more) await w.t.admin`insert into open_point_links (id, org_id, project_id, point_id, spec_id) values (gen_random_uuid(), ${A}, ${projectId}, ${p.id}, ${id}) on conflict do nothing`
    expect((await get(P.editor, p.number)).point.links).toHaveLength(50)
    const over = await link(P.editor, p, { specId: (await newSpec()).specId })
    expect([...answer(over), over.body.error.details]).toEqual([422, 'limit_reached', { limit: 'open_point_links', max: 50 }])
    expect((await get(P.editor, p.number)).point.links).toHaveLength(50)
  })
})

describe('who may read a side', () => {
  test('a file the reader may not open any more: no name, words or date; the point and the other side stay', async () => {
    const id = await file(projectId, 'Board minutes.md', [{ path: ['Money'], text: 'The board wants refunds within 1 day.' }])
    const p = await made(P.owner, { sides: [knowledge(id, 'The board wants refunds within 1 day'), knowledge(files.legal, SECRET.legal)] })
    await w.t.admin`update knowledge_files set project_id = ${otherProject}, folder_id = null where id = ${id}`
    const seen = await get(P.editor, p.number)
    expect(seen.point.title).toBe(SECRET.title)
    expect(seen.point.sides[0]).toEqual({ id: p.sides[0]!.id, kind: 'knowledge', readable: false, says: null, name: null, fileId: null, fileVersion: null, fileCurrentVersion: null, fileState: null, passageRemovedAt: null, refId: null, url: null, headingPath: null, document: null, date: null })
    expect(seen.point.sides[1]).toMatchObject({ readable: true, says: SECRET.legal })
    expect(JSON.stringify(await list(P.editor))).not.toContain('The board wants')
    // who may open it reads it
    expect((await get(P.owner, p.number)).point.sides[0]).toMatchObject({ readable: true, says: 'The board wants refunds within 1 day', name: 'Board minutes.md' })
  })

  test('a deleted file keeps its name and its words at the point; a deleted document too', async () => {
    const id = await file(projectId, 'Old rules.md', [{ path: [], text: 'Refunds are never paid in cash.' }])
    const spec = await newSpec()
    const p = await made(P.editor, { sides: [knowledge(id, 'Refunds are never paid in cash'), { target: { kind: 'document', documentId: spec.documentId, quote: 'ask for the giver' } }] })
    await w.t.db.withOrg(A, (tx) => deleteFile(tx, id), { userId: P.owner.userId })
    await w.t.db.withOrg(A, (tx) => deleteSpec(tx, sctx, { userId: P.owner.userId, source: 'person' }, spec.specId), { userId: P.owner.userId })
    const { point } = await get(P.viewer, p.number)
    expect(point.sides.map((s) => [s.readable, s.name, s.says, s.fileState, s.document])).toEqual([
      [true, 'Old rules.md', 'Refunds are never paid in cash', 'deleted', null],
      [true, 'Requirements', 'ask for the giver', null, null],
    ])
    expect((await decide(P.editor, point, decided({ sideId: point.sides[0]!.id }))).status).toBe(200)
  })
})

describe('the list', () => {
  test('by state, owner, spec and document, the next date first, page by page', async () => {
    const spec = await newSpec()
    const other = await newSpec()
    const day = (n: number) => new Date(w.clock.now + n * DAY).toISOString().slice(0, 10)
    const points = [
      await made(P.editor, { dueOn: day(20), links: [{ specId: spec.specId }] }),
      await made(P.editor, { links: [{ documentId: spec.documentId }], ownerId: P.owner.userId }),
      await made(P.editor, { dueOn: day(5), links: [{ documentId: spec.documentId, anchor: '1.1' }] }),
      await made(P.editor, { links: [{ specId: other.specId }] }),
    ]
    const numbers = async (query: string) => (await list(P.viewer, query)).items.map((p) => p.number)
    const ofSpec = `specId=${spec.specId}`
    expect(await numbers(`?${ofSpec}`)).toEqual([points[2]!.number, points[0]!.number, points[1]!.number])
    expect((await numbers(`?documentId=${spec.documentId}`)).sort()).toEqual([points[1]!.number, points[2]!.number].sort())
    expect(await numbers(`?${ofSpec}&owner=${P.owner.userId}`)).toEqual([points[1]!.number])
    expect(await numbers(`?${ofSpec}&owner=none`)).toEqual([points[2]!.number, points[0]!.number])
    expect((await list(P.owner, `?${ofSpec}&owner=me`)).items.map((p) => p.number)).toEqual([points[1]!.number])
    // page by page, every one once
    const first = await list(P.viewer, `?${ofSpec}&limit=2`)
    expect(first.counts).toEqual({ proposed: 0, open: 3, decided: 0, confirmed: 0, wrong: 0, dismissed: 0 })
    const second = await list(P.viewer, `?${ofSpec}&limit=2&cursor=${first.nextCursor}`)
    expect([...first.items, ...second.items].map((p) => p.number)).toEqual([points[2]!.number, points[0]!.number, points[1]!.number])
    expect(second.nextCursor).toBeNull()
    await decide(P.editor, points[0]!, decided())
    expect(await numbers(`?${ofSpec}`)).toEqual([points[2]!.number, points[1]!.number])
    expect(await numbers(`?${ofSpec}&state=decided`)).toEqual([points[0]!.number])
    expect(await numbers(`?${ofSpec}&state=all`)).toEqual([points[2]!.number, points[1]!.number, points[0]!.number])
    expect((await w.call(P.viewer, 'GET', `${base()}?cursor=nonsense`)).status).toBe(400)
    expect((await w.call(P.viewer, 'GET', `${base()}?state=nonsense`)).status).toBe(400)
  })

  test('QAL: by words, in any order, of all that a point says, or by its key; with the other filters, page by page; never by the words of a side', async () => {
    const spec = await newSpec()
    const points = [
      await made(P.editor, { title: 'Quince export of the ledger', note: 'Asked the medlar team', links: [{ specId: spec.specId }], sides: [said('Rowan berries come first'), said('Rowan berries come last')] }),
      await made(P.editor, { title: 'Quince import at 100% load', note: 'Lines\nof a "note"' }),
      await made(P.editor, { title: 'The ledger of the quince', ownerId: P.owner.userId }),
      await made(P.editor, { title: 'Is a quince a fruit?', kind: 'assumption', sides: [], assumed: 'It is one, says the damson board', howToCheck: 'Ask the sloe desk', ifWrong: 'Two bullace screens change' }),
    ]
    const find = async (q: string, more = '') => (await list(P.viewer, `?${new URLSearchParams({ q })}${more}`)).items.map((p) => points.findIndex((one) => one.id === p.id)).sort()
    expect(await find('quince')).toEqual([0, 1, 2, 3])
    expect(await find('LEDGER  quince')).toEqual([0, 2])
    expect(await find('  ledg quin ')).toEqual([0, 2])
    // each text that the page shows of a point; one word may stand in one text and the next in another
    expect([await find('medlar'), await find('damson'), await find('sloe desk'), await find('bullace'), await find('fruit damson')]).toEqual([[0], [3], [3], [3], [3]])
    // a side may come from a file that this reader cannot open
    expect(await find('rowan')).toEqual([])
    // the signs of a pattern are what somebody typed
    expect([await find('100%'), await find('10_%'), await find('%'), await find('quince_'), await find('"note"'), await find('\\')]).toEqual([[1], [], [1], [], [1], []])
    // a NUL is no text the database takes, and no reason to fail
    expect(await find('quince\0 ledger')).toEqual([0, 2])
    // the key, or the number alone; a number in a title is found as well
    const { key, number } = points[1]!
    expect([await find(key), await find(key.toLowerCase()), await find(`#${number}`)]).toEqual([[1], [1], [1]])
    expect(await find(String(number))).toContain(1)
    expect(await find('OP-999999999')).toEqual([])
    // with the other filters, and the counts are of what was found
    expect([await find('quince', `&specId=${spec.specId}`), await find('quince', `&owner=${P.owner.userId}`), await find('quince', '&kind=assumption')]).toEqual([[0], [2], [3]])
    const first = await list(P.viewer, '?q=quince&limit=3')
    expect(first.counts).toEqual({ proposed: 0, open: 4, decided: 0, confirmed: 0, wrong: 0, dismissed: 0 })
    const second = await list(P.viewer, `?q=quince&limit=3&cursor=${first.nextCursor}`)
    expect([...first.items, ...second.items].map((p) => p.number)).toEqual([...points].reverse().map((p) => p.number))
    // the decision and its reason are found too, in their state
    await decide(P.editor, points[0]!, decided({ decision: 'The loquat ledger wins', reason: 'As the citron contract says' }))
    expect([await find('loquat'), await find('loquat', '&state=decided'), await find('citron quince', '&state=all')]).toEqual([[], [0], [0]])
    // white space alone asks for nothing; more than the longest search is refused
    expect((await list(P.viewer, '?q=%20%20&limit=1')).counts).toEqual((await list(P.viewer, '?limit=1')).counts)
    expect((await w.call(P.viewer, 'GET', `${base()}?q=${'x'.repeat(201)}`)).status).toBe(400)
    expect(answer(await w.call(P.outsider, 'GET', `${base()}?q=quince`))).toEqual([404, 'not_found'])
    // what somebody looked for stays out of the log (`afterAll`)
    expect(await find(SECRET.comment)).toEqual([])
  })
})

describe('search', () => {
  test('a point is found by its key, title and decision, never by the words of a side; not without a role, nor switched off', async () => {
    const p = await made(P.editor, { title: 'Kumquat returns', note: 'Asked the shop about tangelos', sides: [said('Pomelos go back within a week'), said('Pomelos stay with the buyer')] })
    const index = async () => {
      const rows = (await w.t.admin`select id::text as id, verb, object_type as "objectType", object_id as "objectId", data, at, source from spec_activity where org_id = ${A} and object_id = ${p.id} order by id`) as Array<Record<string, unknown>>
      for (const e of rows) await indexForActivity({ db: w.t.db, logger: w.deps.logger }, { ...e, orgId: A, projectId } as unknown as SpecsActivityEntry)
    }
    const search = async (who: Person, q: string) => (await w.call(who, 'GET', `/api/v1/orgs/${A}/specs-search?${new URLSearchParams({ q })}`)).body.items as Array<Record<string, any>>
    await index()
    expect((await search(P.viewer, p.key))[0]).toMatchObject({ objectType: 'open_point', objectId: p.id, title: 'Kumquat returns', anchor: { key: p.key }, url: `/o/${c.orgA.slug}/specs/OPN/open-points/${p.key}` })
    expect((await search(P.viewer, 'in:points tangelos')).map((i) => i.objectId)).toEqual([p.id])
    expect(await search(P.viewer, 'in:items tangelos')).toEqual([])
    expect(await search(P.viewer, 'pomelos')).toEqual([])
    expect(await search(P.guest, 'tangelos')).toEqual([])
    expect((await search(P.outsider, 'tangelos')) ?? []).toEqual([])
    // the decision is found once it is made, and gone from search once the point is open again
    const res = await decide(P.editor, p, decided({ decision: 'Mandarins stay with the buyer' }))
    await index()
    expect((await search(P.viewer, 'mandarins')).map((i) => i.objectId)).toEqual([p.id])
    await decide(P.editor, OpenPointDetail.parse(res.body).point, { outcome: 'reopened', reason: 'A new contract' })
    await index()
    expect(await search(P.viewer, 'mandarins')).toEqual([])
    await flag(false)
    try {
      expect(await search(P.viewer, 'tangelos')).toEqual([])
    } finally {
      await flag(true)
    }
    expect(await search(P.viewer, 'tangelos')).toHaveLength(1)
  })
})

describe('the date of a point', () => {
  test('its owner is reminded two days before, once for each date; an archived project and a point that is decided are left alone', async () => {
    const env = openPointRemindersEnv(w.deps)
    const day = (n: number) => new Date(w.clock.now + n * DAY).toISOString().slice(0, 10)
    const soon = await made(P.editor, { dueOn: day(2), ownerId: P.owner.userId })
    const unowned = await made(P.commenter, { dueOn: day(1) })
    const later = await made(P.editor, { dueOn: day(3), ownerId: P.owner.userId })
    const done = await made(P.editor, { dueOn: day(1), ownerId: P.owner.userId })
    await decide(P.editor, done, decided())
    const run = async () => runDuePoints({ ...env, db: w.t.db, now: () => w.clock.now }, { batch: 1 })
    expect(await run()).toMatchObject({ failed: 0 })
    expect(await run()).toEqual({ reminded: 0, overdue: 0, failed: 0 })
    expect((await told('due', soon.key)).map((n) => [n.to, n.dueOn])).toEqual([[P.owner.userId, soon.dueOn]])
    expect((await told('due', unowned.key)).map((n) => n.to)).toEqual([P.commenter.userId])
    expect([await told('due', later.key), await told('due', done.key)]).toEqual([[], []])
    // another date is another reminder, and a reminder is no change that another person's edit would run into
    const now = (await get(P.editor, soon.number)).point
    expect(now.updatedAt).toBe(soon.updatedAt)
    const moved = OpenPointDetail.parse((await patch(P.editor, now, { dueOn: day(1) })).body).point
    expect(await run()).toEqual({ reminded: 1, overdue: 0, failed: 0 })
    expect(await told('due', soon.key)).toHaveLength(2)
    expect(moved.dueOn).toBe(day(1))
  })
})

describe('personal data in what people write (DSI-6)', () => {
  const policy = (email: string) => w.call(P.owner, 'PUT', `/api/v1/orgs/${A}/settings/personal-data`, { policy: { ...Object.fromEntries(PERSONAL_DATA_KINDS.map((k) => [k, 'ask'])), email } })
  const MAIL = 'anna.brandtner@web-post.net'

  test('hidden, or refused, by the policy: in a note, a comment, a decision and each reason', async () => {
    try {
      expect((await policy('mask')).status).toBe(200)
      let p = await made(P.editor, { note: `Ask ${MAIL}` })
      const text = JSON.stringify(await get(P.editor, p.number))
      expect([text.includes('[email address hidden]'), text.includes(MAIL)]).toEqual([true, false])
      p = OpenPointDetail.parse((await patch(P.editor, p, { note: `Or ${MAIL}` })).body).point
      expect((await w.call(P.commenter, 'POST', `${base()}/${p.number}/comments`, { body: `I wrote to ${MAIL}` })).status).toBe(201)
      p = OpenPointDetail.parse((await decide(P.editor, p, decided({ decision: `${MAIL} is right`, reason: `${MAIL} said so` }))).body).point
      p = OpenPointDetail.parse((await decide(P.editor, p, { outcome: 'reopened', reason: `${MAIL} was wrong` })).body).point
      p = OpenPointDetail.parse((await decide(P.editor, p, { outcome: 'dismissed', reason: `${MAIL} agrees` })).body).point
      const all = JSON.stringify(await get(P.editor, p.number))
      expect(all).not.toContain(MAIL)
      // the note twice (before and after), the comment, the decision and three reasons, in the point or its history
      expect(all.split('[email address hidden]').length - 1).toBeGreaterThanOrEqual(7)

      expect((await policy('refuse')).status).toBe(200)
      const q = await made(P.editor)
      const refused = await Promise.all([create(P.editor, { note: `Ask ${MAIL}` }), patch(P.editor, q, { note: `Ask ${MAIL}` }), w.call(P.editor, 'POST', `${base()}/${q.number}/comments`, { body: MAIL }), decide(P.editor, q, decided({ decision: MAIL })), decide(P.editor, q, decided({ reason: MAIL }))])
      for (const res of refused) expect(answer(res)).toEqual([422, 'personal_data_refused'])
      expect((await get(P.editor, q.number)).point).toEqual(q)
    } finally {
      expect((await policy('ask')).status).toBe(200)
    }
  })
})

describe('limits and the switch', () => {
  test('a project holds 2,000 points, and a point 1,000 lines of history; a decision still goes in', async () => {
    const p = await made(P.editor)
    await w.t.admin`insert into open_point_events (id, org_id, project_id, point_id, event, body, source, created_at) select gen_random_uuid(), ${A}, ${projectId}, ${p.id}, 'comment', 'x', 'person', now() - interval '1 day' from generate_series(1, 1000)`
    const comment = await w.call(P.editor, 'POST', `${base()}/${p.number}/comments`, { body: 'One more' })
    expect([...answer(comment), comment.body.error.details]).toEqual([422, 'limit_reached', { limit: 'open_point_history', max: 1000 }])
    const res = OpenPointDetail.parse((await decide(P.editor, p, decided())).body)
    expect([res.history.length, res.history.at(-1)!.event]).toEqual([1000, 'decided'])

    const [{ n }] = (await w.t.admin`select max(number)::int as n from open_points where project_id = ${projectId}`) as [{ n: number }]
    const [{ have }] = (await w.t.admin`select count(*)::int as have from open_points where project_id = ${projectId}`) as [{ have: number }]
    await w.t.admin`insert into open_points (id, org_id, project_id, number, kind, state, title, source) select gen_random_uuid(), ${A}, ${projectId}, ${n} + g, 'contradiction', 'open', 'Filler', 'person' from generate_series(1, ${OPEN_POINT_LIMITS.perProject} - ${have}) g`
    const over = await create(P.editor)
    expect([...answer(over), over.body.error.details]).toEqual([422, 'limit_reached', { limit: 'open_points', max: 2000 }])
    await w.t.admin`delete from open_points where project_id = ${projectId} and title = 'Filler'`
  })

  test('switched off: every route answers feature_disabled and nobody is reminded; back on, everything is there', async () => {
    const p = await made(P.editor, { dueOn: new Date(w.clock.now + DAY).toISOString().slice(0, 10) })
    await flag(false)
    try {
      const calls = [w.call(P.editor, 'GET', base()), w.call(P.editor, 'GET', `${base()}/${p.number}`), create(P.editor), patch(P.editor, p, { title: 'X' }), decide(P.editor, p, decided()), w.call(P.editor, 'POST', `${base()}/${p.number}/comments`, { body: 'X' }), link(P.editor, p, { specId: crypto.randomUUID() }), w.call(P.editor, 'DELETE', `${base()}/${p.number}/links/${crypto.randomUUID()}`)]
      for (const res of await Promise.all(calls)) expect(answer(res)).toEqual([403, 'feature_disabled'])
      expect((await runDuePoints({ ...openPointRemindersEnv(w.deps), db: w.t.db, now: () => w.clock.now })).reminded).toBe(0)
    } finally {
      await flag(true)
    }
    expect((await get(P.viewer, p.number)).point).toEqual(p)
  })
})
