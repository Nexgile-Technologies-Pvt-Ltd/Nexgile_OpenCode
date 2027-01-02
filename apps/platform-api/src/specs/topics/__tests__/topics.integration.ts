/**
 * SCP-12 on PostgreSQL, through HTTP and the co-editing service: how a project's topics stand, what a person says about
 * them, the organisation's own topics, who may do what, the switch, and the records (never a word of a note, a reason or a
 * document). What the agent's tools answer is in apps/platform-api/test/mcp-topics.integration.ts.
 * Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { OwnTopic, OwnTopicList, ProjectTopicList, TOPIC_LIMITS, type OwnTopicContent } from '@nexgile/platform-client'
import { PROJECT_TOPICS, topicsFor } from '@nexgile/spec-model/topic-catalogue'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { addMember, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../../flags/store.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { createProjectDoc, deleteProjectDoc } from '../../project-docs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, deleteSpec, putMember, type SpecsContext } from '../../store.ts'
import type { FoundTopic } from '../judge.ts'
import { recordTopics, topicsToCheck } from '../project.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let service: CollabService
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'orgEditor' | 'outsider', Person>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'topics')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.orgEditor = c.members.A.editor
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) {
    P[who] = await w.signIn(`topics-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], who === 'admin' ? 'admin' : 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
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
  await w?.close()
}, 60_000)

const ownerActor = () => ({ userId: P.owner.userId, source: 'person' as const })
const agent = () => ({ userId: P.editor.userId, source: 'agent' as const })
const inA = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, fn, { userId: P.owner.userId })

let keys = 0
async function aProject(): Promise<string> {
  return inA(async (tx) => {
    const project = await createProject(tx, sctx, ownerActor(), { name: 'Shop', key: `TP${(++keys).toString(36).toUpperCase().padStart(3, '0')}`, description: '', visibility: 'private' }, { builtinSkills: false })
    for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, ownerActor(), project.id, P[who].userId, who)
    return project.id
  })
}

const CRITERIA = {
  keyboard: 'THE SYSTEM SHALL let a customer do every step of the checkout with the keyboard alone.',
  twice: 'WHEN the customer presses Pay twice THE SYSTEM SHALL charge the card once.',
  down: 'IF the payment service does not answer within 10 seconds, THEN THE SYSTEM SHALL keep the cart and say when to try again.',
}
const requirements = (criteria: string[]) =>
  `# Requirements: Checkout\n\n## Introduction\n\nWords.\n\n## Requirements\n\n### Requirement 1: Pay\n\n**User Story:** As a customer, I want to pay.\n\n#### Acceptance Criteria\n\n${criteria.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n`

let specs = 0
async function aSpec(projectId: string, criteria: string[] = Object.values(CRITERIA)): Promise<{ id: string; specId: string; slug: string; title: string }> {
  return inA(async (tx) => {
    const title = `Checkout ${++specs}`
    const made = await createSpec(tx, sctx, ownerActor(), projectId, { name: title, type: 'feature', description: '', markdown: { requirements: requirements(criteria) } })
    return { id: made.documents.find((d) => d.kind === 'requirements')!.id, specId: made.spec.id, slug: made.spec.slug, title }
  })
}
const rewrite = (documentId: string, markdown: string, kind: SpecDocumentKind = 'requirements') =>
  applyServerChange(A, documentId, { kind: 'suggestions', actorUserId: P.editor.userId, ref: 'test' }, ({ doc, adapter }) => adapter.applyMarkdown(doc, markdown, kind, 'test'))

const at = (projectId: string, more = '', orgId = A) => `/api/v1/orgs/${orgId}/spec-projects/${projectId}/topics${more}`
const get = async (projectId: string, who: Person = P.viewer) => {
  const res = await w.call(who, 'GET', at(projectId))
  expect({ status: res.status, error: res.body.error }).toEqual({ status: 200, error: undefined })
  return ProjectTopicList.parse(res.body)
}
const topicOf = (list: ProjectTopicList, id: string) => list.items.find((t) => t.id === id)!
const record = (projectId: string, found: FoundTopic[], systems: Array<'web_shop' | 'api'> = ['web_shop']) => inA(async (tx) => (await recordTopics(tx, sctx, agent(), projectId, systems, found))!)
const say = (projectId: string, topic: string, reason: string, who: Person | null = P.editor) => w.call(who, 'PUT', at(projectId, `/${topic}/excluded`), { reason })
const audits = async (action: string) => (await w.t.admin`select details from audit_events where org_id = ${A} and action = ${action} order by id desc limit 1`)[0]?.details as Record<string, unknown> | undefined

describe('a project that nobody checked', () => {
  test('lists every topic as unchecked, with its question and examples', async () => {
    const list = await get(await aProject())
    expect(list).toMatchObject({ enabled: true, systems: [], isSystemsChosen: false, checkedAt: null, checkedByName: null })
    expect(list.items.map((t) => t.id)).toEqual(PROJECT_TOPICS.map((t) => t.id))
    expect(list.items.every((t) => t.state === 'unchecked' && t.found === null && t.excluded === null && t.point === null && t.examples.length === 2)).toBe(true)
    expect(topicOf(list, 'quality_targets').seeAlso).toBe('quality')
    expect(topicOf(list, 'outages_of_others').seeAlso).toBe('integrations')
  })

  test('shows the topics of its kinds of system once a person chose them', async () => {
    const projectId = await aProject()
    const res = await w.call(P.editor, 'PUT', at(projectId), { systems: ['api'] })
    expect(res.status).toBe(200)
    const list = ProjectTopicList.parse(res.body)
    expect(list.systems).toEqual(['api'])
    expect(list.isSystemsChosen).toBe(true)
    expect(list.items.map((t) => t.id)).toEqual(topicsFor(['api'], PROJECT_TOPICS).map((t) => t.id))
    expect(await audits('specs.topics.systems_set')).toEqual({ project_id: projectId, systems: ['api'] })
    // the agent keeps to the person's choice
    await record(projectId, [{ topic: 'audit', finding: 'missing' }], ['web_shop'])
    expect((await get(projectId)).systems).toEqual(['api'])
    for (const systems of [[], ['web_shop', 'web_shop'], ['spaceship']]) expect((await w.call(P.editor, 'PUT', at(projectId), { systems })).status).toBe(400)
  })
})

describe('what the agent found', () => {
  test('a covered topic leads to its passage, also after the text around it changed; a topic whose words are gone is covered no longer', async () => {
    const projectId = await aProject()
    const doc = await aSpec(projectId)
    const made = await record(projectId, [
      { topic: 'accessibility', finding: 'covered', proofs: [{ documentId: doc.id, quote: 'every step of the checkout with the keyboard alone' }] },
      { topic: 'several_at_once', finding: 'partly', note: 'Nothing about two clerks who change one order.', proofs: [{ documentId: doc.id.toUpperCase(), quote: 'charge the card once' }] },
      { topic: 'printing', finding: 'missing', note: 'Looked for print, PDF and paper.' },
      { topic: 'moving_data', finding: 'not_relevant', note: 'The shop is new.' },
    ])
    expect(made.problems).toEqual([null, null, null, null])
    expect(made.counts).toEqual({ covered: 1, partly: 1, missing: 1, not_relevant: 1 })
    expect(made.left).toHaveLength(PROJECT_TOPICS.length - 4)

    const list = await get(projectId)
    expect(list.checkedAt).toBe(new Date(w.clock.now).toISOString())
    expect(list.checkedByName).toBeTruthy()
    expect(list.isSystemsChosen).toBe(false)
    expect(topicOf(list, 'accessibility')).toMatchObject({
      state: 'covered',
      found: { finding: 'covered', note: null, places: [{ document: { id: doc.id, kind: 'requirements', title: doc.title, name: null, specSlug: doc.slug }, anchor: '1.1', quote: 'every step of the checkout with the keyboard alone', isGone: false }] },
    })
    expect(topicOf(list, 'several_at_once')).toMatchObject({ state: 'partly', found: { note: 'Nothing about two clerks who change one order.', places: [{ anchor: '1.2' }] } })
    expect(topicOf(list, 'printing')).toMatchObject({ state: 'missing', found: { places: [] } })
    // what the agent calls not relevant waits for a person
    expect(topicOf(list, 'moving_data')).toMatchObject({ state: 'to_confirm', excluded: null })
    expect(topicOf(list, 'audit').state).toBe('unchecked')

    await rewrite(doc.id, requirements(['THE SYSTEM SHALL show the total.', CRITERIA.keyboard, CRITERIA.down]))
    const after = await get(projectId)
    expect(topicOf(after, 'accessibility')).toMatchObject({ state: 'covered', found: { places: [{ anchor: '1.2', isGone: false }] } })
    expect(topicOf(after, 'several_at_once')).toMatchObject({ state: 'outdated', found: { finding: 'partly', places: [{ anchor: null, isGone: true, quote: 'charge the card once' }] } })

    await inA((tx) => deleteSpec(tx, sctx, ownerActor(), doc.specId))
    expect(topicOf(await get(projectId), 'accessibility')).toMatchObject({ state: 'outdated', found: { places: [{ document: null, isGone: true }] } })
  })

  test('a document of the project proves a topic too, until it is deleted', async () => {
    const projectId = await aProject()
    const { id } = await inA((tx) => createProjectDoc(tx, sctx, ownerActor(), projectId, { kind: 'steering', name: 'support', title: 'Support' }))
    await rewrite(id, '# Support\n\nThe help desk answers every ticket on the same day.\n', 'steering')
    const proof = { topic: 'support', finding: 'covered' as const, proofs: [{ documentId: id, quote: 'answers every ticket on the same day' }] }
    expect((await record(projectId, [proof])).problems).toEqual([null])
    expect(topicOf(await get(projectId), 'support')).toMatchObject({ state: 'covered', found: { places: [{ document: { kind: 'steering', name: 'support', specSlug: null } }] } })
    expect((await inA((tx) => topicsToCheck(tx, projectId, [])))!.documents).toBe(1)
    await inA((tx) => deleteProjectDoc(tx, sctx, ownerActor(), id))
    expect(topicOf(await get(projectId), 'support')).toMatchObject({ state: 'outdated', found: { places: [{ document: null, isGone: true }] } })
    expect(await inA((tx) => topicsToCheck(tx, projectId, []))).toMatchObject({ documents: 0, unread: 0 })
    expect((await record(projectId, [proof])).problems).toEqual([{ problem: 'document_not_found', proof: 1 }])
  })

  test('what cannot be proved is refused, one by one, and the rest is kept', async () => {
    const projectId = await aProject()
    const doc = await aSpec(projectId)
    const elsewhere = await aSpec(await aProject())
    expect((await say(projectId, 'printing', 'Nothing is printed.')).status).toBe(200)
    const quote = 'charge the card once'
    const made = await record(projectId, [
      { topic: 'warp_drive', finding: 'missing' },
      { topic: 'printing', finding: 'missing' },
      { topic: 'accessibility', finding: 'covered' },
      { topic: 'accessibility', finding: 'covered', proofs: [{ documentId: doc.id, quote: 'works with every screen reader' }] },
      { topic: 'accessibility', finding: 'covered', proofs: [{ documentId: doc.id, quote }, { documentId: elsewhere.id, quote }] },
      { topic: 'accessibility', finding: 'covered', proofs: [{ documentId: 'no id at all', quote }] },
      { topic: 'undo', finding: 'partly', proofs: [{ documentId: doc.id, quote }] },
      { topic: 'export', finding: 'not_relevant' },
      { topic: 'support', finding: 'missing' },
      { topic: 'support', finding: 'missing' },
    ])
    expect(made.problems).toEqual([
      { problem: 'unknown_topic' },
      { problem: 'excluded' },
      { problem: 'no_proof' },
      { problem: 'proof_not_found', proof: 1 },
      { problem: 'document_not_found', proof: 2 },
      { problem: 'document_not_found', proof: 1 },
      { problem: 'no_note' },
      { problem: 'no_note' },
      null,
      { problem: 'twice' },
    ])
    const list = await get(projectId)
    expect(list.items.filter((t) => t.found !== null).map((t) => t.id)).toEqual(['support'])
    // printing matters for a shop only
    const other = await aProject()
    expect((await record(other, [{ topic: 'printing', finding: 'missing' }], ['api'])).problems).toEqual([{ problem: 'other_system' }])
    expect((await get(other)).checkedAt).toBeNull()
  })

  test('a secret in a note is hidden, and a long note is cut', async () => {
    const projectId = await aProject()
    await record(projectId, [{ topic: 'audit', finding: 'missing', note: `key AKIA${'ABCDEFGHIJKLMNOP'} ${'x'.repeat(TOPIC_LIMITS.noteChars)}` }])
    const note = topicOf(await get(projectId), 'audit').found!.note!
    expect(note).not.toContain('AKIAABCDEFGHIJKLMNOP') // gitleaks:allow: a test value, not a secret (OPS-05)
    expect(Array.from(note)).toHaveLength(TOPIC_LIMITS.noteChars)
  })

  test('the topics to check come with their passages, without those a person called not relevant', async () => {
    const projectId = await aProject()
    const doc = await aSpec(projectId)
    expect(await inA((tx) => topicsToCheck(tx, projectId, []))).toBeNull()
    await say(projectId, 'printing', 'Nothing is printed.')
    const found = (await inA((tx) => topicsToCheck(tx, projectId, ['web_shop'])))!
    expect(found).toMatchObject({ systems: ['web_shop'], isChosen: false, unread: 0, excluded: [{ id: 'printing', name: 'Printing', reason: 'Nothing is printed.' }] })
    expect(found.topics.map((t) => t.id)).not.toContain('printing')
    expect(found.topics.find((t) => t.id === 'several_at_once')!.passages).toEqual([
      { documentId: doc.id, anchor: '1.2', headingPath: ['Requirements: Checkout', 'Requirements', 'Requirement 1: Pay', 'Acceptance Criteria'], text: `2. ${CRITERIA.twice}`, title: doc.title },
    ])
    expect(found.topics.find((t) => t.id === 'moving_data')!.passages).toEqual([])
    expect(await inA((tx) => recordTopics(tx, sctx, agent(), projectId, [], [{ topic: 'audit', finding: 'missing' }]))).toBeNull()
    // the kinds a check named are there for the next one
    await record(projectId, [{ topic: 'audit', finding: 'missing' }], ['web_shop'])
    expect((await inA((tx) => topicsToCheck(tx, projectId, [])))!.systems).toEqual(['web_shop'])
    expect((await record(projectId, [{ topic: 'printing', finding: 'missing' }, { topic: 'support', finding: 'missing' }], [])).problems).toEqual([{ problem: 'excluded' }, null])
  })
})

describe('what a person says', () => {
  test('"not relevant" stays with its reason through the next check, and can be taken back', async () => {
    const projectId = await aProject()
    await record(projectId, [{ topic: 'moving_data', finding: 'missing' }])
    const reason = 'The shop is new: there is no old data. 🛒 Größe «ß»'
    const res = await say(projectId, 'moving_data', `  ${reason}  `)
    const said = topicOf(ProjectTopicList.parse(res.body), 'moving_data')
    expect(said).toMatchObject({ state: 'not_relevant', excluded: { reason, at: new Date(w.clock.now).toISOString() }, found: { finding: 'missing' } })
    expect(said.excluded!.byName).toBeTruthy()
    expect(await audits('specs.topic.excluded')).toEqual({ project_id: projectId, topic: 'moving_data' })

    expect((await record(projectId, [{ topic: 'moving_data', finding: 'missing' }])).problems).toEqual([{ problem: 'excluded' }])
    expect(topicOf(await get(projectId), 'moving_data').state).toBe('not_relevant')
    // twice the same changes nothing, another reason is somebody else's
    expect((await say(projectId, 'moving_data', reason)).status).toBe(200)
    const other = await say(projectId, 'moving_data', 'Another reason', P.admin)
    expect({ status: other.status, code: other.body.error.code }).toEqual({ status: 409, code: 'stale_revision' })

    const back = await w.call(P.editor, 'DELETE', at(projectId, '/moving_data/excluded'))
    expect(topicOf(ProjectTopicList.parse(back.body), 'moving_data')).toMatchObject({ state: 'missing', excluded: null })
    expect((await w.call(P.editor, 'DELETE', at(projectId, '/moving_data/excluded'))).status).toBe(200)
    expect(await audits('specs.topic.included')).toEqual({ project_id: projectId, topic: 'moving_data' })
  })

  test('two people at the same moment: one reason counts, the other is told', async () => {
    const projectId = await aProject()
    const [one, two] = await Promise.all([say(projectId, 'audit', 'One', P.editor), say(projectId, 'audit', 'Two', P.admin)])
    expect([one.status, two.status].sort()).toEqual([200, 409])
    const kept = topicOf(await get(projectId), 'audit').excluded!.reason
    expect(kept).toBe(one.status === 200 ? 'One' : 'Two')
  })

  test('needs a reason of one line, at most 500 characters, for a topic there is', async () => {
    const projectId = await aProject()
    for (const reason of ['', '   ', 'x'.repeat(501), 'two\nlines', 'hidden \u202e text']) expect((await say(projectId, 'audit', reason)).status, JSON.stringify(reason.slice(0, 20))).toBe(400)
    expect((await say(projectId, 'audit', '字'.repeat(500))).status).toBe(200)
    expect((await say(projectId, 'warp_drive', 'x')).status).toBe(404)
    expect((await say(projectId, crypto.randomUUID(), 'x')).status).toBe(404)
    expect((await say(projectId, 'Not-an-id', 'x')).status).toBe(400)
  })

  test('a missing topic has the open point somebody made of it', async () => {
    const projectId = await aProject()
    await w.t.admin`insert into open_points (id, org_id, project_id, number, kind, state, title, source) values (${crypto.randomUUID()}, ${A}, ${projectId}, 41, 'assumption', 'open', 'Who reads it?', 'person')`
    const set = (number: number | null, who: Person | null = P.editor) => w.call(who, 'PUT', at(projectId, '/audit/point'), { point: number })
    expect(topicOf(ProjectTopicList.parse((await set(41)).body), 'audit')).toMatchObject({ state: 'unchecked', point: { number: 41, state: 'open' } })
    expect(await audits('specs.topic.point_set')).toEqual({ project_id: projectId, topic: 'audit', point: 41 })
    // a number that no open point has, and one of another project
    await w.t.admin`insert into open_points (id, org_id, project_id, number, kind, state, title, source) values (${crypto.randomUUID()}, ${A}, ${await aProject()}, 42, 'assumption', 'open', 'Elsewhere', 'person')`
    for (const number of [9_999, 42]) {
      const wrong = await set(number)
      expect({ status: wrong.status, path: wrong.body.error?.details[0].path }).toEqual({ status: 400, path: 'point' })
    }
    expect(topicOf(await get(projectId), 'audit').point?.number).toBe(41)
    expect(topicOf(ProjectTopicList.parse((await set(null)).body), 'audit').point).toBeNull()
  })
})

const OWN: OwnTopicContent = { name: 'Age check', question: 'How is the age of a buyer checked?', examples: ['A buyer shows an identity card.', 'Alcohol is sold from 18.'], systems: ['web_shop'], words: ['age', 'identity card'] }
const own = '/api/v1/orgs'
const ownPath = (id = '', orgId = A) => `${own}/${orgId}/spec-topics${id && `/${id}`}`

describe("the organisation's own topics", () => {
  test('are in every project of their kind of system, in passages, findings and reasons, until they are deleted', async () => {
    const made = await w.call(P.owner, 'POST', ownPath(), { topic: OWN })
    expect(made.status).toBe(201)
    const topic = OwnTopic.parse(made.body)
    expect(topic).toMatchObject({ topic: OWN, revision: 1 })
    const listed = OwnTopicList.parse((await w.call(P.viewer, 'GET', ownPath())).body)
    expect(listed.enabled).toBe(true)
    expect(listed.product).toHaveLength(PROJECT_TOPICS.length)
    expect(listed.own.map((t) => t.id)).toContain(topic.id)
    // A later release that was taken back wrote a field that this one does not know: the topic stays
    await w.t.admin`update organization_topics set content = content || '{"ofLater": [1]}'::jsonb where id = ${topic.id}`
    expect(OwnTopicList.parse((await w.call(P.viewer, 'GET', ownPath())).body).own.find((t) => t.id === topic.id)?.topic).toEqual(OWN)

    const projectId = await aProject()
    const doc = await aSpec(projectId, ['THE SYSTEM SHALL ask for an identity card before it sells wine.'])
    const found = (await inA((tx) => topicsToCheck(tx, projectId, ['web_shop'])))!
    expect(found.topics.at(-1)).toMatchObject({ id: topic.id, name: 'Age check', passages: [{ documentId: doc.id, anchor: '1.1' }] })
    expect((await record(projectId, [{ topic: topic.id, finding: 'covered', proofs: [{ documentId: doc.id, quote: 'ask for an identity card' }] }])).problems).toEqual([null])
    expect(topicOf(await get(projectId), topic.id)).toMatchObject({ isOwn: true, state: 'covered', question: OWN.question })
    expect((await inA((tx) => topicsToCheck(tx, projectId, ['api'])))!.topics.map((t) => t.id)).not.toContain(topic.id)

    const put = (body: Record<string, unknown>, who: Person = P.admin) => w.call(who, 'PUT', ownPath(topic.id), body)
    const saved = await put({ topic: { ...OWN, question: 'Who checks the age?' }, revision: 1 })
    expect(OwnTopic.parse(saved.body)).toMatchObject({ revision: 2, topic: { question: 'Who checks the age?' } })
    expect(await audits('specs.own_topic.updated')).toEqual({ fields: ['question'] })
    expect((await put({ topic: OWN, revision: 1 })).body.error.code).toBe('stale_revision')
    // the same words again are no change
    expect(OwnTopic.parse((await put({ topic: { ...OWN, question: 'Who checks the age?' }, revision: 1 })).body).revision).toBe(2)

    expect((await w.call(P.owner, 'DELETE', ownPath(topic.id))).status).toBe(204)
    expect(await audits('specs.own_topic.deleted')).toEqual({ projects: 1 })
    expect((await get(projectId)).items.map((t) => t.id)).not.toContain(topic.id)
    expect((await w.t.admin`select count(*)::int as n from project_topics where topic = ${topic.id}`)[0].n).toBe(0)
    expect((await w.call(P.owner, 'DELETE', ownPath(topic.id))).status).toBe(404)
    expect((await put({ topic: OWN, revision: 2 })).status).toBe(404)
  })

  test('need every part, and there are at most 50', async () => {
    for (const over of [{ name: '' }, { name: 'x'.repeat(81) }, { question: ' ' }, { examples: ['one'] }, { examples: ['a', 'b', 'c'] }, { systems: [] }, { words: Array(21).fill('x') }, { extra: 1 }]) {
      expect((await w.call(P.owner, 'POST', ownPath(), { topic: { ...OWN, ...over } })).status, JSON.stringify(over).slice(0, 40)).toBe(400)
    }
    // without words the name is looked for
    const bare = OwnTopic.parse((await w.call(P.owner, 'POST', ownPath(), { topic: { ...OWN, name: 'Wine', words: [] } })).body)
    const projectId = await aProject()
    await aSpec(projectId, ['THE SYSTEM SHALL sell wine.'])
    expect((await inA((tx) => topicsToCheck(tx, projectId, ['web_shop'])))!.topics.find((t) => t.id === bare.id)!.passages).toHaveLength(1)

    const have = OwnTopicList.parse((await w.call(P.owner, 'GET', ownPath())).body).own.length
    for (let i = have; i < TOPIC_LIMITS.ownPerOrg; i++) await w.t.admin`insert into organization_topics (id, org_id, content) values (${crypto.randomUUID()}, ${A}, ${OWN}::jsonb)`
    const past = await w.call(P.owner, 'POST', ownPath(), { topic: OWN })
    expect({ status: past.status, details: past.body.error.details }).toEqual({ status: 422, details: { limit: 'own_topics_per_org', max: 50 } })
    await w.t.admin`delete from organization_topics where org_id = ${A}`
  })
})

describe('rights and the switch', () => {
  test('a viewer and a commenter read, an editor of the project changes, an owner or admin changes the own topics', async () => {
    const projectId = await aProject()
    const changes: Array<[string, string, unknown]> = [
      ['PUT', at(projectId), { systems: ['web_shop'] }],
      ['PUT', at(projectId, '/audit/excluded'), { reason: 'No.' }],
      ['DELETE', at(projectId, '/audit/excluded'), undefined],
      ['PUT', at(projectId, '/audit/point'), { point: null }],
    ]
    for (const who of [P.viewer, P.commenter]) {
      expect((await get(projectId, who)).items.length).toBeGreaterThan(20)
      for (const [method, path, body] of changes) expect((await w.call(who, method, path, body)).status, `${method} ${path}`).toBe(403)
    }
    for (const [method, path, body] of changes) expect((await w.call(P.editor, method, path, body)).status, `${method} ${path}`).toBe(200)
    // a member of the organisation without a role on the private project, a person of another one, and nobody
    for (const [who, status] of [[P.orgEditor, 404], [P.outsider, 404], [null, 401]] as const) {
      expect((await w.call(who, 'GET', at(projectId))).status).toBe(status)
      for (const [method, path, body] of changes) expect((await w.call(who, method, path, body)).status, `${method} ${path}`).toBe(status)
    }
    for (const who of [P.editor, P.viewer]) {
      expect((await w.call(who, 'GET', ownPath())).status).toBe(200)
      expect((await w.call(who, 'POST', ownPath(), { topic: OWN })).status).toBe(403)
    }
    expect((await w.call(P.outsider, 'GET', ownPath())).status).toBe(404)
    // the project of one organisation through the other
    expect((await w.call(P.outsider, 'GET', at(projectId, '', c.orgB.id))).status).toBe(404)
  })

  test('while off nothing changes, and what was said stays readable', async () => {
    const projectId = await aProject()
    await say(projectId, 'audit', 'Kept.')
    const made = OwnTopic.parse((await w.call(P.owner, 'POST', ownPath(), { topic: OWN })).body)
    const turn = async (on: boolean) => {
      await changeFlag(w.t.db, 'specs.missing_topics', () => ({ enabled: true, ...(on ? {} : { denyOrgs: [A] }) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'SCP-12 test' })
      await w.deps.flags.refresh()
    }
    await turn(false)
    try {
      const list = await get(projectId)
      expect(list.enabled).toBe(false)
      expect(topicOf(list, 'audit').excluded?.reason).toBe('Kept.')
      expect(OwnTopicList.parse((await w.call(P.viewer, 'GET', ownPath())).body)).toMatchObject({ enabled: false })
      const refused = [
        await w.call(P.editor, 'PUT', at(projectId), { systems: ['web_shop'] }),
        await say(projectId, 'undo', 'x'),
        await w.call(P.editor, 'DELETE', at(projectId, '/audit/excluded')),
        await w.call(P.editor, 'PUT', at(projectId, '/audit/point'), { point: null }),
        await w.call(P.owner, 'POST', ownPath(), { topic: OWN }),
        await w.call(P.owner, 'PUT', ownPath(made.id), { topic: OWN, revision: 1 }),
        await w.call(P.owner, 'DELETE', ownPath(made.id)),
      ]
      expect(refused.map((r) => [r.status, r.body.error.code])).toEqual(Array(7).fill([403, 'feature_disabled']))
    } finally {
      await turn(true)
    }
    expect((await get(projectId)).enabled).toBe(true)
    await w.call(P.owner, 'DELETE', ownPath(made.id))
  })

  test('no log line, activity or audit entry has a word of a reason, a note, a quote or an own topic', async () => {
    const projectId = await aProject()
    const doc = await aSpec(projectId)
    await say(projectId, 'undo', 'Zebrareason')
    await record(projectId, [{ topic: 'audit', finding: 'missing', note: 'Zebranote' }, { topic: 'accessibility', finding: 'covered', proofs: [{ documentId: doc.id, quote: 'with the keyboard alone' }] }])
    const made = OwnTopic.parse((await w.call(P.owner, 'POST', ownPath(), { topic: { ...OWN, name: 'Zebratopic' } })).body)
    await w.call(P.owner, 'DELETE', ownPath(made.id))
    const [seen] = await w.t.admin`
      select (select count(*)::int from audit_events where details::text ~ 'Zebra|keyboard') + (select count(*)::int from spec_activity where data::text ~ 'Zebra|keyboard') as n,
        (select data from spec_activity where project_id = ${projectId} and verb = 'specs.topics.checked') as data`
    expect(seen.n).toBe(0)
    expect(seen.data).toEqual({ project_id: projectId, covered: 1, partly: 0, missing: 1, not_relevant: 0 })
  })
})
