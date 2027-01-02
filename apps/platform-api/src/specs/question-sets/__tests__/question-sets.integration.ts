/**
 * SCP-6 on PostgreSQL, through HTTP: sets for eight people in eight roles sent in one step, each of whom sees only their
 * own; answers of every kind, changed, given back and passed on; two different answers that become one open point with
 * both names, the same ones a suggestion that changes nothing until somebody accepts it; people outside the
 * organisation, whose link shows the questions only and ends with them; the last day, its reminders and closing by a
 * clock the test moves; who may do what, the switch, and the records, which never have a word of a question.
 * Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import {
  GuestDocuments,
  GuestInvitationLookup,
  GuestOrgs,
  GuestQuestionSetList,
  MergedQuestion,
  MergedQuestions,
  MyQuestion,
  MyQuestionSet,
  OpenPointDetail,
  ProjectGuests,
  ProjectHome,
  QUESTION_SET_LIMITS,
  QuestionSet,
  QuestionSetList,
  SpecProjectDetail,
  SentQuestionSets,
  type QuestionInput,
} from '@nexgile/platform-client'
import { HOME, OFFICE, onlyFromOffice } from '../../../../test/helpers/address-list.ts'
import { answeredOrWaiting } from '../../../../test/helpers/at-once.ts'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { TOO_OLD_MS } from '../../../modules/address-lists/address-lists.ts'
import { changeFlag } from '../../../flags/store.ts'
import { MemoryEmailProvider } from '../../../notifications/email/providers/memory.ts'
import { createEmailSender } from '../../../notifications/email/sender.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { startCollab, type CollabService } from '../../collab/index.ts'
import { expireGuests, guestExpiryEnv } from '../../guests/expiry.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { indexOpenPoint } from '../../search/indexer.ts'
import { archiveProject, createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { reminderDue, runQuestionSets, workingDayBefore } from '../daily.ts'
import { questionSetsEnv } from '../env.ts'
import { forgetAnswerer } from '../privacy.ts'
import { raiseDifferences } from '../settle.ts'

setDefaultTimeout(60_000)

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let service: CollabService
let A = ''
let sctx: SpecsContext
/** `lead` may invite guests, `ed` may not; the others of the eight have no role on the project at all. */
const P = {} as Record<'owner' | 'lead' | 'ed' | 'com' | 'viewer' | 'outsider', Person>
const ROLES = ['Dispatch', 'Sales', 'Accounting', 'Warehouse', 'Legal', 'Support', 'Purchasing', 'Production'] as const
const people: Person[] = []
const DAY = 86_400_000
const HOUR = DAY / 24
/** The day on which the tests begin. */
let MONDAY = 0
const mailbox = new MemoryEmailProvider()

beforeAll(async () => {
  w = await orgsWorld({ config: { rateLimitFactor: 100 } })
  c = await twoOrgs(w, 'qs')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  // a Monday morning to come: the reminders count working days, and the rights of a guest end by the clock of the database too
  const soon = Math.floor(w.clock.now / DAY) + 21
  MONDAY = (soon + ((8 - new Date(soon * DAY).getUTCDay()) % 7)) * DAY
  w.clock.now = MONDAY + 9 * HOUR + (w.clock.now % 1000)
  for (const who of ['lead', 'ed', 'com', 'viewer'] as const) P[who] = await member(who, who === 'lead' ? 'Lena Lead' : `Person ${who}`)
  for (const role of ROLES) people.push(await member(role.toLowerCase(), `${role} Person`))
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1000 }, now: () => w.clock.now }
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

async function member(who: string, name: string): Promise<Person> {
  const p = await w.signIn(uniqueEmail(`qs-${who}`, 'a.test'))
  await addMember(w, A, p, 'editor')
  await w.t.admin`update users set display_name = ${name} where id = ${p.userId}`
  return p
}

/** A call by somebody who signs in again when their session ended with the clock that a test moved. */
async function call(who: Person | null, method: string, path: string, body?: unknown): Promise<Answer> {
  const res = await w.call(who, method, path, body)
  if (res.status !== 401 || !who) return res
  Object.assign(who, await w.signIn(who.email))
  return w.call(who, method, path, body)
}
/** The switch for organisation A. */
async function flip(on: boolean, key: 'specs.question_sets' | 'specs.open_points' = 'specs.question_sets'): Promise<void> {
  await changeFlag(w.t.db, key, () => ({ enabled: true, ...(on ? {} : { denyOrgs: [A] }) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'SCP-6 test' })
  await w.deps.flags.refresh()
}

const inA = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, fn, { userId: P.owner.userId })
const env = () => questionSetsEnv(w.deps)
const daily = () => runQuestionSets(env())
const dayFrom = (days: number, from = w.clock.now) => new Date(from + days * DAY).toISOString().slice(0, 10)

interface Project {
  id: string
  key: string
  documentId: string
}
let keys = 0
async function aProject(requirements = '# Requirements Document\n\n## Introduction\n\nWe sell things. A secret plan.\n\n## Requirements\n\n### Requirement 1: Pay by card\n\n**User Story:** As a customer, I want to pay.\n\n#### Acceptance Criteria\n\n1. WHEN a customer pays THEN THE system SHALL say thanks.\n'): Promise<Project> {
  return inA(async (tx) => {
    const actor = { userId: P.owner.userId, source: 'person' as const }
    const key = `Q${(++keys).toString(36).toUpperCase().padStart(3, '0')}`
    const project = await createProject(tx, sctx, actor, { name: `Zarquon ${key}`, key, description: '', visibility: 'private' }, { builtinSkills: false })
    for (const [who, role] of [['lead', 'admin'], ['ed', 'editor'], ['com', 'commenter'], ['viewer', 'viewer']] as const) await putMember(tx, sctx, actor, project.id, P[who].userId, role)
    const made = await createSpec(tx, sctx, actor, project.id, { name: `Orders ${key}`, type: 'feature', description: '', markdown: { requirements } })
    return { id: project.id, key, documentId: made.documents.find((d) => d.kind === 'requirements')!.id }
  })
}

const setsUrl = (p: { id: string }, more = '', orgId = A) => `/api/v1/orgs/${orgId}/spec-projects/${p.id}/question-sets${more}`
const answersUrl = (p: { id: string }, more = '') => `/api/v1/orgs/${A}/spec-projects/${p.id}/question-answers${more}`
const ok = (res: Answer, status = 200) => {
  expect({ status: res.status, error: res.body?.error }).toEqual({ status, error: undefined })
  return res.body
}
const errorOf = (res: Answer) => ({ status: res.status, code: res.body?.error?.code, reason: res.body?.error?.details?.reason })

const CHANGE = 'How long may an order be changed?'
const change: QuestionInput = { kind: 'choice', text: CHANGE, options: ['Until it is sent', 'For 24 hours', 'Never'] }
const days: QuestionInput = { kind: 'number', text: 'After how many days is a reminder sent?', unit: 'days', becomes: 'WHEN an invoice is unpaid for {answer} THEN THE system SHALL send a reminder.' }
const free: QuestionInput = { kind: 'text', text: 'What happens when a parcel comes back?' }

const create = async (p: Project, body: Record<string, unknown>, who: Person = P.lead) => QuestionSet.parse(ok(await call(who, 'POST', setsUrl(p), { title: 'Questions', ...body }), 201))
const get = async (p: Project, setId: string, who: Person = P.ed) => QuestionSet.parse(ok(await call(who, 'GET', setsUrl(p, `/${setId}`))))
const send = (p: Project, sets: readonly QuestionSet[], more: Record<string, unknown> = {}, who: Person = P.lead) => call(who, 'POST', setsUrl(p, '/send'), { sets: sets.map((s) => ({ id: s.id, updatedAt: s.updatedAt })), ...more })
const list = async (p: Project, who: Person = P.ed) => QuestionSetList.parse(ok(await call(who, 'GET', setsUrl(p))))
/** A set that is sent to these people, open for a week. */
async function sent(p: Project, questions: readonly QuestionInput[], to: ReadonlyArray<Person | string>, more: Record<string, unknown> = {}, who: Person = P.lead): Promise<QuestionSet> {
  const set = await create(p, { questions, people: to.map((x) => (typeof x === 'string' ? { email: x } : { userId: x.userId })), dueOn: dayFrom(7), ...more }, who)
  ok(await send(p, [set], {}, who))
  return get(p, set.id)
}
const mine = async (who: Person, setId: string) => {
  const res = await call(who, 'GET', `/api/v1/orgs/${A}/question-sets/${setId}/mine`)
  return res.status === 200 ? MyQuestionSet.parse(res.body) : res.status
}
const mySet = async (who: Person, setId: string) => (await mine(who, setId)) as MyQuestionSet
const answer = (who: Person | null, askId: string, body: Record<string, unknown>, guest = false) => call(who, 'PUT', `/api/v1/orgs/${A}/${guest ? 'guest/' : ''}question-asks/${askId}`, body)
/** Answers the nth question of somebody's set. */
const says = async (who: Person, setId: string, body: Record<string, unknown>, nth = 0) => MyQuestion.parse(ok(await answer(who, (await mySet(who, setId)).items[nth]!.askId, body)))
const merged = async (p: Project, query = '', who: Person = P.ed) => MergedQuestions.parse(ok(await call(who, 'GET', answersUrl(p, query))))
const settle = (p: Project, q: { key: string; answersKey: string }, outcome: Record<string, unknown>, who: Person = P.ed) => call(who, 'POST', answersUrl(p, '/outcomes'), { key: q.key, answersKey: q.answersKey, outcome })
const points = async (p: Project) => (await w.t.admin`select number, kind, state, title, note, owner_user_id::text as owner from open_points where org_id = ${A} and project_id = ${p.id} order by number`) as Array<{ number: number; kind: string; state: string; title: string; note: string | null; owner: string | null }>
const audits = async (p: { id: string }, action: string) => ((await w.t.admin`select details from audit_events where org_id = ${A} and action = ${action} and details->>'project_id' = ${p.id} order by id`) as Array<{ details: Record<string, unknown> }>).map((r) => r.details)
const told = async (who: Person, type: string) => ((await w.t.admin`select payload from notifications where org_id = ${A} and user_id = ${who.userId} and type = ${type} order by created_at, id`) as Array<{ payload: Record<string, unknown> }>).map((r) => r.payload)

/** Sends the outbox now and returns what went out. */
async function mail(): Promise<Array<{ to: string; subject: string; text: string }>> {
  mailbox.clear()
  await w.t.admin`update email_outbox set created_at = ${new Date(w.clock.now)} where status = 'pending'`
  await createEmailSender({
    db: w.t.db,
    provider: mailbox,
    authorizer: w.deps.authorizer,
    decryptForOrg: (tx, x, v) => w.deps.keys.decryptForOrg(tx, x, v),
    auditSink: w.deps.auditSink,
    log: w.deps.logger,
    from: 'Nexgile <no-reply@nexgile.test>',
    replyTo: null,
    publicUrl: w.config.publicUrl,
    maxPerMinute: 6000,
    now: () => new Date(w.clock.now + 60_000),
  }).run()
  return mailbox.messages.map((m) => ({ to: m.to, subject: m.subject, text: m.text }))
}
const linkIn = (text: string) => /#token=([A-Za-z0-9_-]+)/.exec(text)?.[1] ?? ''

/** Somebody outside the organisation with an account of their own. */
async function outsidePerson(name: string): Promise<Person> {
  const p = await w.signIn(uniqueEmail('client', 'client.test'))
  await w.t.admin`update users set display_name = ${name} where id = ${p.userId}`
  return p
}
const accept = (who: Person, token: string) => call(who, 'POST', '/api/v1/guest-invitations/accept', { token })
/** Takes the link of the newest email to this person, and comes. */
async function comes(who: Person): Promise<void> {
  const got = (await mail()).filter((m) => m.to === who.email)
  expect(got.length).toBeGreaterThan(0)
  ok(await accept(who, linkIn(got.at(-1)!.text)))
}
const guestSets = async (who: Person) => {
  const res = await call(who, 'GET', `/api/v1/orgs/${A}/guest/question-sets`)
  return res.status === 200 ? GuestQuestionSetList.parse(res.body).items : res.status
}
const guestSet = async (who: Person, setId: string) => {
  const res = await call(who, 'GET', `/api/v1/orgs/${A}/guest/question-sets/${setId}`)
  return res.status === 200 ? MyQuestionSet.parse(res.body) : res.status
}

describe('sending', () => {
  test('sets for eight people in eight roles go out in one step, and each person sees only their own', async () => {
    const p = await aProject()
    const sets: QuestionSet[] = []
    for (const [i, role] of ROLES.entries()) {
      sets.push(await create(p, { title: `For ${role}`, forRole: role, intro: `Hello ${role}`, questions: [change, { kind: 'text', text: `Only ${role} knows this` }], people: [{ userId: people[i]!.userId }] }))
    }
    expect(sets.map((s) => [s.state, s.gaps, s.questions, s.people])).toEqual(ROLES.map(() => ['draft', ['no_date'], 2, 1]))
    expect(SentQuestionSets.parse(ok(await send(p, sets, { dueOn: dayFrom(7) })))).toEqual({ sets: 8, people: 8, outside: 0 })
    for (const [i, role] of ROLES.entries()) {
      const own = await mySet(people[i]!, sets[i]!.id)
      expect({ title: own.title, intro: own.intro, by: own.askedByName, open: own.open, texts: own.items.map((q) => q.text) }).toEqual({ title: `For ${role}`, intro: `Hello ${role}`, by: 'Lena Lead', open: true, texts: [CHANGE, `Only ${role} knows this`] })
      // nothing of the project, and nobody else who is asked
      expect(JSON.stringify(own)).not.toContain('Zarquon')
      expect(JSON.stringify(own)).not.toContain('becomes')
      expect(await mine(people[(i + 1) % 8]!, sets[i]!.id)).toBe(404)
      const inbox = await told(people[i]!, 'specs.question_set.sent')
      expect(inbox).toEqual([{ setId: sets[i]!.id, count: 2, dueOn: dayFrom(7), actorName: 'Lena Lead' }])
    }
    // who sent them may not read the page of somebody else, only the answers in the project
    expect(await mine(P.lead, sets[0]!.id)).toBe(404)
    const all = await list(p)
    expect(all.items.map((s) => [s.state, s.people, s.done, s.answers, s.asked])).toEqual(ROLES.map(() => ['open', 1, 0, 0, 2]))
    expect(await audits(p, 'specs.question_set.sent')).toEqual(ROLES.map(() => ({ project_id: p.id, questions: 2, people: 1, outside: 0, due_on: dayFrom(7) })))
  })

  test('all of them or none: what is missing in which is said, and nobody is asked', async () => {
    const p = await aProject()
    const good = await create(p, { questions: [change], people: [{ userId: people[0]!.userId }], dueOn: dayFrom(3) })
    const empty = await create(p, { title: 'Nothing yet' })
    const res = await send(p, [good, empty])
    expect(errorOf(res)).toEqual({ status: 409, code: 'conflict', reason: 'not_ready' })
    expect(res.body.error.details.sets).toEqual([{ id: empty.id, gaps: ['no_questions', 'no_people', 'no_date'] }])
    expect((await get(p, good.id)).state).toBe('draft')
    expect(await mine(people[0]!, good.id)).toBe(404)
    // a set somebody else changed meanwhile, one of another project, one that was sent, and the same one twice at once
    ok(await call(P.ed, 'PUT', setsUrl(p, `/${good.id}`), { title: 'Changed', questions: [change], people: [{ userId: people[0]!.userId }], dueOn: dayFrom(3), updatedAt: good.updatedAt }))
    expect(errorOf(await send(p, [good]))).toMatchObject({ status: 409, code: 'version_conflict' })
    expect(errorOf(await send(await aProject(), [good]))).toMatchObject({ status: 404 })
    const now = await get(p, good.id)
    const both = await Promise.all([send(p, [now]), send(p, [now])])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    expect(await told(people[0]!, 'specs.question_set.sent').then((n) => n.filter((x) => x.setId === good.id).length)).toBe(1)
    expect(errorOf(await call(P.ed, 'PUT', setsUrl(p, `/${good.id}`), { title: 'x', updatedAt: now.updatedAt }))).toEqual({ status: 409, code: 'conflict', reason: 'already_sent' })
    expect(errorOf(await call(P.ed, 'DELETE', setsUrl(p, `/${good.id}`)))).toEqual({ status: 409, code: 'conflict', reason: 'already_sent' })
  })

  test('a draft keeps what was written, and refuses what cannot be asked', async () => {
    const p = await aProject()
    const point = OpenPointDetail.parse(ok(await call(P.ed, 'POST', `/api/v1/orgs/${A}/spec-projects/${p.id}/open-points`, { title: 'Which day?', sides: [{ target: { kind: 'statement', statement: 'Monday' } }, { target: { kind: 'statement', statement: 'Friday' } }] }), 201))
    const set = await create(p, { questions: [{ ...days, help: 'Think of last year.', documentId: p.documentId, openPoint: point.point.number }, { kind: 'choices', text: 'Wie wird bezahlt? 💶', options: ['Überweisung', 'بطاقة'] }], people: [{ email: people[1]!.email.toUpperCase() }, { userId: people[1]!.userId }, { email: 'new@client.test' }] })
    expect(set.items[0]).toMatchObject({ kind: 'number', unit: 'days', help: 'Think of last year.', becomes: days.becomes, document: { id: p.documentId }, openPoint: point.point.number })
    expect(set.items[1]).toMatchObject({ text: 'Wie wird bezahlt? 💶', options: ['Überweisung', 'بطاقة'] })
    // an address of a member is that member, once
    expect(set.asks.map((a) => [a.userId, a.email, a.outside, a.state])).toEqual([[people[1]!.userId, null, false, 'not_asked'], [null, 'new@client.test', true, 'not_asked']])
    const bad = async (body: Record<string, unknown>) => {
      const res = await call(P.ed, 'POST', setsUrl(p), { title: 'x', ...body })
      return [res.status, res.body.error?.code]
    }
    expect(await bad({ questions: [{ kind: 'choice', text: 'x', options: ['One'] }] })).toEqual([400, 'validation_failed'])
    expect(await bad({ questions: [{ kind: 'choice', text: 'x', options: ['One', ' one '] }] })).toEqual([400, 'validation_failed'])
    expect(await bad({ questions: [{ kind: 'text', text: 'x', options: ['One', 'Two'] }] })).toEqual([400, 'validation_failed'])
    expect(await bad({ questions: [{ kind: 'text', text: 'x', unit: 'days' }] })).toEqual([400, 'validation_failed'])
    expect(await bad({ questions: [{ kind: 'number', text: 'x', becomes: 'No place for it' }] })).toEqual([400, 'validation_failed'])
    expect(await bad({ questions: [free, { ...free, text: ` ${free.text!.toUpperCase()} ` }] })).toEqual([400, 'validation_failed'])
    expect(await bad({ questions: Array.from({ length: 31 }, (_, i) => ({ kind: 'text', text: `q${i}` })) })).toEqual([400, 'validation_failed'])
    expect(await bad({ questions: [{ ...free, documentId: crypto.randomUUID() }] })).toEqual([400, 'validation_failed'])
    expect(await bad({ questions: [{ ...free, openPoint: 999 }] })).toEqual([400, 'validation_failed'])
    expect(await bad({ people: [{ userId: P.outsider.userId }] })).toEqual([400, 'validation_failed'])
    // no mail goes to an address with more than 64 letters before the @
    expect(await bad({ people: [{ email: `${'m'.repeat(65)}@partner.test` }] })).toEqual([400, 'validation_failed'])
    expect(await bad({ title: 'a‮b' })).toEqual([400, 'validation_failed'])
    expect(await bad({ dueOn: dayFrom(-1) })).toEqual([400, 'validation_failed'])
    expect(await bad({ dueOn: dayFrom(400) })).toEqual([400, 'validation_failed'])
    // a member who leaves before it is sent
    const leaver = await member('leaver', 'Lee Ver')
    const theirs = await create(p, { questions: [free], people: [{ userId: leaver.userId }], dueOn: dayFrom(3) })
    await w.t.admin`delete from memberships where org_id = ${A} and user_id = ${leaver.userId}`
    expect((await send(p, [theirs])).body.error.details.sets).toEqual([{ id: theirs.id, gaps: ['person_left'] }])
    expect((await call(P.ed, 'DELETE', setsUrl(p, `/${theirs.id}`))).status).toBe(204)
    expect((await call(P.ed, 'GET', setsUrl(p, `/${theirs.id}`))).status).toBe(404)
  })
})

describe('answering', () => {
  test('every kind of answer is kept at once, can be changed, and must fit its question', async () => {
    const p = await aProject()
    const who = people[0]!
    const set = await sent(p, [change, { kind: 'choices', text: 'How is it paid?', options: ['Card', 'Cash', 'Invoice'] }, days, free], [who])
    const at = async (nth: number) => (await mySet(who, set.id)).items[nth]!
    expect((await says(who, set.id, { answer: 'given', chosen: [1], note: 'Since 2024' })).given).toEqual({ chosen: [1], other: null, number: null, words: null })
    expect(await at(0)).toMatchObject({ state: 'answered', note: 'Since 2024', given: { chosen: [1] } })
    await says(who, set.id, { answer: 'given', chosen: [2, 0], other: 'Voucher' }, 1)
    expect((await at(1)).given).toEqual({ chosen: [0, 2], other: 'Voucher', number: null, words: null })
    await says(who, set.id, { answer: 'given', number: 14.5 }, 2)
    expect((await at(2)).given?.number).toBe(14.5)
    // stopped here: what was answered is there when they come back
    const back = await get(p, set.id)
    expect(back.asks[0]).toMatchObject({ state: 'started', answered: 3, questions: 4 })
    await says(who, set.id, { answer: 'given', words: 'Wir rufen an.\nDann warten wir. 📦' }, 3)
    expect((await at(3)).given?.words).toBe('Wir rufen an.\nDann warten wir. 📦')
    // changed: the note goes when it is not said again
    await says(who, set.id, { answer: 'given', other: 'Two weeks' })
    expect(await at(0)).toMatchObject({ note: null, given: { chosen: [], other: 'Two weeks' } })
    const ask = (await at(0)).askId
    const bad = async (askId: string, body: Record<string, unknown>) => (await answer(who, askId, body)).status
    expect(await bad(ask, { answer: 'given' })).toBe(400)
    expect(await bad(ask, { answer: 'given', chosen: [7] })).toBe(400)
    expect(await bad(ask, { answer: 'given', chosen: [0, 1] })).toBe(400)
    expect(await bad(ask, { answer: 'given', chosen: [0], other: 'both' })).toBe(400)
    expect(await bad(ask, { answer: 'given', number: 3 })).toBe(400)
    expect(await bad((await at(2)).askId, { answer: 'given', words: 'fourteen' })).toBe(400)
    expect(await bad((await at(2)).askId, { answer: 'given', number: 1.23456789 })).toBe(400)
    expect(await bad((await at(3)).askId, { answer: 'given', words: 'x'.repeat(QUESTION_SET_LIMITS.wordsChars + 1) })).toBe(400)
    expect(await bad(crypto.randomUUID(), { answer: 'unknown' })).toBe(404)
    expect((await answer(people[1]!, ask, { answer: 'unknown' })).status).toBe(404)
    expect((await answer(null, ask, { answer: 'unknown' })).status).toBe(401)
    // who sent it hears once that everything is answered, however often an answer is changed after that
    expect(await told(P.lead, 'specs.question_set.done').then((n) => n.filter((x) => x.setId === set.id))).toEqual([{ projectId: p.id, projectKey: p.key, setId: set.id, reason: 'answered', missing: 0 }])
    // the event for whoever has the answers open: when they were done, and for the answer they changed after that; the same words once more change nothing
    await says(who, set.id, { answer: 'given', other: 'Two weeks' })
    expect(await audits(p, 'specs.question_set.answered')).toEqual([{ project_id: p.id, again: false }, { project_id: p.id, again: true }])
    expect((await get(p, set.id)).asks[0]!.state).toBe('done')
  })

  test('"I do not know" and "somebody else knows this": a member is asked the question at once, once', async () => {
    const p = await aProject()
    const [first, second] = [people[2]!, people[3]!]
    const set = await sent(p, [change, free], [first])
    await says(first, set.id, { answer: 'unknown', note: 'Not my table' })
    await says(first, set.id, { answer: 'passed', to: second.userId }, 1)
    // whoever hands it on reads whom they chose; there is nothing left for the sender to do
    expect((await mySet(first, set.id)).items[1]).toMatchObject({ state: 'passed', who: 'Warehouse Person' })
    expect((await get(p, set.id)).passed).toEqual([])
    const theirs = await mySet(second, set.id)
    expect(theirs.items.map((q) => q.text)).toEqual([free.text!])
    expect((await told(second, 'specs.question_set.sent')).at(-1)).toMatchObject({ setId: set.id, count: 1, actorName: 'Accounting Person' })
    // pressed twice: nobody is asked twice, and nobody hears of it twice
    await says(first, set.id, { answer: 'passed', to: second.userId }, 1)
    expect((await told(second, 'specs.question_set.sent')).filter((n) => n.setId === set.id).length).toBe(1)
    const now = await get(p, set.id)
    expect(now.asks.map((a) => [a.name, a.state, a.passedByName, a.questions])).toEqual([['Accounting Person', 'done', null, 2], ['Warehouse Person', 'waiting', 'Accounting Person', 1]])
    expect(now.passed).toEqual([])
    // the set waits for the second person, so nobody is told that it is done
    expect(await told(P.lead, 'specs.question_set.done').then((n) => n.some((x) => x.setId === set.id))).toBe(false)
    const ask = (await mySet(first, set.id)).items[1]!.askId
    expect((await answer(first, ask, { answer: 'passed', to: first.userId })).status).toBe(400)
    expect((await answer(first, ask, { answer: 'passed', to: P.outsider.userId })).status).toBe(400)
    // in words, for the person who sent it to find them
    await says(first, set.id, { answer: 'passed', who: 'The night shift' }, 1)
    expect((await get(p, set.id)).passed.map((x) => [x.questionId, x.who])).toEqual([[set.items[1]!.id, 'The night shift']])
    ok(await call(P.ed, 'POST', setsUrl(p, `/${set.id}/people`), { userId: people[4]!.userId, questionIds: [set.items[1]!.id] }))
    expect((await mySet(people[4]!, set.id)).items.length).toBe(1)
    await says(second, set.id, { answer: 'given', words: 'It is sent again.' })
    await says(people[4]!, set.id, { answer: 'given', words: ' it is SENT again ' })
    expect(await told(P.lead, 'specs.question_set.done').then((n) => n.filter((x) => x.setId === set.id).length)).toBe(1)
    const [q1, q2] = (await merged(p)).items
    expect([q1!.verdict, q2!.verdict]).toEqual(['nobody', 'same'])
  })

  test('#1118: somebody is asked only questions of this set; another set\'s question adds nobody', async () => {
    const p = await aProject()
    const set = await sent(p, [change, free], [people[0]!])
    const other = await sent(p, [{ ...free, text: 'What is missing in the other list?' }], [people[1]!])
    // a question of another set, alone or beside one of this set: refused, and nobody is added with nothing to answer
    for (const questionIds of [[other.items[0]!.id], [set.items[0]!.id, other.items[0]!.id]]) {
      const res = await call(P.ed, 'POST', setsUrl(p, `/${set.id}/people`), { userId: people[2]!.userId, questionIds })
      expect(res.status).toBe(400)
      expect(JSON.stringify(res.body)).toContain('must be a question of this set')
    }
    expect((await get(p, set.id)).asks.length).toBe(1)
    expect(await mine(people[2]!, set.id)).toBe(404)
    expect((await told(people[2]!, 'specs.question_set.sent')).some((n) => n.setId === set.id)).toBe(false)
    // its own question still works
    ok(await call(P.ed, 'POST', setsUrl(p, `/${set.id}/people`), { userId: people[2]!.userId, questionIds: [set.items[1]!.id] }))
    expect((await mySet(people[2]!, set.id)).items.map((q) => q.text)).toEqual([free.text!])
  })

  test('people are added and taken out while it is open, and what they said stays', async () => {
    const p = await aProject()
    const set = await sent(p, [change], [people[0]!, people[1]!])
    await says(people[0]!, set.id, { answer: 'given', chosen: [0] })
    ok(await call(P.ed, 'DELETE', setsUrl(p, `/${set.id}/people/${set.asks[1]!.id}`)))
    expect(await mine(people[1]!, set.id)).toBe(404)
    // nobody is left to wait for
    expect(await told(P.lead, 'specs.question_set.done').then((n) => n.some((x) => x.setId === set.id))).toBe(true)
    const gone = await get(p, set.id)
    expect(gone.asks.map((a) => a.name)).toEqual(['Dispatch Person'])
    ok(await call(P.ed, 'DELETE', setsUrl(p, `/${set.id}/people/${set.asks[0]!.id}`)))
    expect((await merged(p)).items[0]!.answers.map((a) => [a.personName, a.given?.chosen])).toEqual([['Dispatch Person', [0]]])
    expect(await mine(people[0]!, set.id)).toBe(404)
    // and back again, with what they said
    const back = QuestionSet.parse(ok(await call(P.ed, 'POST', setsUrl(p, `/${set.id}/people`), { userId: people[0]!.userId })))
    expect(back.asks.map((a) => [a.name, a.state])).toEqual([['Dispatch Person', 'done']])
    expect((await mySet(people[0]!, set.id)).items[0]!.given?.chosen).toEqual([0])
  })
})

describe('the answers side by side', () => {
  test('two different answers to one question make one open point with both names', async () => {
    const p = await aProject()
    const point = async () => (await points(p)).map((x) => ({ ...x, note: x.note?.split('\n') }))
    const [a, b] = [await sent(p, [change], [people[0]!], { forRole: 'Dispatch' }), await sent(p, [{ ...change, text: ' how long may an order be CHANGED ' }], [people[1]!], { forRole: 'Sales' })]
    await says(people[0]!, a.id, { answer: 'given', chosen: [0], note: 'The truck leaves at six.' })
    expect((await merged(p)).items.map((q) => [q.verdict, q.toSettle, q.sets.length])).toEqual([['waiting', false, 2]])
    expect(await points(p)).toEqual([])
    await says(people[1]!, b.id, { answer: 'given', chosen: [1] })
    expect(await point()).toEqual([
      { number: 1, kind: 'contradiction', state: 'open', title: `People answered differently: ${(await merged(p)).items[0]!.text}`, note: expect.any(Array), owner: P.lead.userId },
    ])
    const note = (await points(p))[0]!.note!
    expect(note).toContain('Dispatch Person (Dispatch): Until it is sent')
    expect(note).toContain('Sales Person (Sales): For 24 hours')
    expect(note).toContain('Note of Dispatch Person (Dispatch): The truck leaves at six.')
    const q = (await merged(p)).items[0]!
    expect({ verdict: q.verdict, kind: q.outcome?.kind, by: q.outcome?.byName, point: q.outcome?.openPoint, toSettle: q.toSettle, groups: q.answers.map((x) => x.group).sort() }).toEqual({ verdict: 'differ', kind: 'open_point', by: null, point: { number: 1, state: 'open' }, toSettle: false, groups: [1, 2] })
    const detail = OpenPointDetail.parse(ok(await call(P.ed, 'GET', `/api/v1/orgs/${A}/spec-projects/${p.id}/open-points/1`)))
    expect(detail.point.sides.length).toBe(2)
    // said again, and pressed by hand: it stays one point
    await says(people[1]!, b.id, { answer: 'given', chosen: [1] })
    ok(await settle(p, q, { kind: 'open_point' }))
    expect((await points(p)).length).toBe(1)
    // another answer while the point waits is a comment on it
    await says(people[1]!, b.id, { answer: 'given', chosen: [2] })
    expect((await points(p)).length).toBe(1)
    const events = (await w.t.admin`select e.body from open_point_events e join open_points o on o.id = e.point_id where o.project_id = ${p.id} and e.event = 'comment'`) as Array<{ body: string }>
    expect(events.map((e) => e.body)).toEqual([expect.stringContaining('Sales Person (Sales): Never')])
    expect(await audits(p, 'specs.question.settled')).toEqual([1, 2].map(() => ({ project_id: p.id, outcome: 'open_point', answers: 2, by_itself: true })))

    // when the account of one of them is deleted, their name goes out of the note, the comment and the search; what they said stays
    const [{ id: pointId }] = (await w.t.admin`select id from open_points where project_id = ${p.id}`) as [{ id: string }]
    await w.t.db.withOrg(A, (tx) => indexOpenPoint(tx, pointId))
    const found = async () => ((await w.t.admin`select text from spec_search_chunks where object_id = ${pointId}`) as Array<{ text: string }>)[0]!.text
    expect(await found()).toContain('Dispatch Person (Dispatch)')
    const texts = async () => ((await w.t.admin`select o.note, e.body from open_points o join open_point_events e on e.point_id = o.id where o.project_id = ${p.id} and e.event = 'comment'`) as Array<{ note: string; body: string }>)[0]!
    // the history keeps the note as it was before somebody added to it
    const address = `/api/v1/orgs/${A}/spec-projects/${p.id}/open-points/${(await points(p))[0]!.number}`
    const made = OpenPointDetail.parse(ok(await call(P.ed, 'GET', address))).point
    ok(await call(P.ed, 'PATCH', address, { note: `${made.note}\nWe ask the shop.`, updatedAt: made.updatedAt }))
    const kept = async () => ((await w.t.admin`select e.body from open_point_events e join open_points o on o.id = e.point_id where o.project_id = ${p.id} and e.event = 'edited'`) as Array<{ body: string }>).map((e) => e.body).join()
    expect(await kept()).toContain('Dispatch Person (Dispatch)')
    const was = await texts()
    // one of them has another name for a moment: it stands there, and in the search
    const call1 = async (from: string, now: string) => {
      await w.t.admin`update users set display_name = ${now} where id = ${people[0]!.userId}`
      return forgetAnswerer(w.t.db, people[0]!.userId, { was: [from], now })
    }
    expect(await call1('Dispatch Person', 'Dora $& New')).toBeGreaterThanOrEqual(2)
    const newly = (text: string) => text.replaceAll('Dispatch Person (Dispatch)', () => 'Dora $& New (Dispatch)')
    expect(await texts()).toEqual({ note: newly(was.note), body: newly(was.body) })
    expect(await kept()).not.toContain('Dispatch Person')
    expect(await found()).toContain('Dora $& New (Dispatch)')
    expect(await call1('Dora $& New', 'Dispatch Person')).toBeGreaterThanOrEqual(2)
    expect(await texts()).toEqual(was)
    expect(await forgetAnswerer(w.t.db, Bun.randomUUIDv7())).toBe(0)
    expect(await texts()).toEqual(was)
    expect(await forgetAnswerer(w.t.db, people[0]!.userId)).toBeGreaterThanOrEqual(2)
    const gone = (text: string) => text.replaceAll('Dispatch Person (Dispatch)', 'Someone who has left (Dispatch)')
    expect(await texts()).toEqual({ note: gone(was.note), body: gone(was.body) })
    expect(gone(was.body)).not.toBe(was.body)
    expect(await kept()).not.toContain('Dispatch Person')
    expect(await kept()).toContain('Someone who has left (Dispatch)')
    expect(await found()).not.toContain('Dispatch Person')
    expect(await found()).toContain('Sales Person (Sales)')
    expect(await forgetAnswerer(w.t.db, people[0]!.userId)).toBe(0)

    // Sales has another name since the answer; a notice they caused knows the one of that day
    const rename = (who: Person, name: string) => w.t.admin`update users set display_name = ${name} where id = ${who.userId}`
    await rename(people[1]!, 'Sally Since')
    await w.t.admin`
      insert into notifications (id, org_id, user_id, type, payload, actor_id, actor_name, created_at)
      values (${Bun.randomUUIDv7()}, ${A}, ${P.owner.userId}, 'specs.work_item.assigned', '{}', ${people[1]!.userId}, 'Sales Person', now())`
    expect(await forgetAnswerer(w.t.db, people[1]!.userId)).toBeGreaterThanOrEqual(1)
    expect(JSON.stringify(await texts())).not.toContain('Sales Person')
    expect(await found()).not.toContain('Sales Person')
    await rename(people[1]!, 'Sales Person')
  })

  test('two people who answer at the same moment make one point', async () => {
    const p = await aProject()
    const set = await sent(p, [days], [people[0]!, people[1]!, people[2]!])
    const asks = await Promise.all([0, 1, 2].map(async (i) => (await mySet(people[i]!, set.id)).items[0]!.askId))
    const res = await Promise.all(asks.map((ask, i) => answer(people[i]!, ask, { answer: 'given', number: [14, 14, 30][i] })))
    expect(res.map((r) => r.status)).toEqual([200, 200, 200])
    const made = await points(p)
    expect(made.length).toBe(1)
    expect(made[0]!.note).toContain('30 days')
  })

  test('what follows from one question is worked out once at a time', async () => {
    const p = await aProject()
    const set = await sent(p, [days], [people[0]!, people[1]!])
    // while there are no open points the answers wait; then six requests find them at once
    await flip(false, 'specs.open_points')
    await says(people[0]!, set.id, { answer: 'given', number: 14 })
    await says(people[1]!, set.id, { answer: 'given', number: 30 })
    await flip(true, 'specs.open_points')
    expect(await points(p)).toEqual([])
    const q = (await merged(p)).items[0]!
    expect([q.verdict, q.toSettle]).toEqual(['differ', true])
    const made = await Promise.all(Array.from({ length: 6 }, () => raiseDifferences(env(), A, p.id, [q.key])))
    expect(made.sort()).toEqual([0, 0, 0, 0, 0, 1])
    expect((await points(p)).length).toBe(1)
  })

  test('somebody who was asked twice counts once, with what they said last', async () => {
    const p = await aProject()
    const [first, second] = [await sent(p, [change], [people[0]!, people[1]!]), await sent(p, [change], [people[0]!])]
    await says(people[0]!, first.id, { answer: 'given', chosen: [0] })
    await says(people[1]!, first.id, { answer: 'given', chosen: [1] })
    w.clock.now += 1000
    await says(people[0]!, second.id, { answer: 'given', chosen: [1] })
    const q = (await merged(p)).items[0]!
    expect([q.verdict, q.answers.filter((a) => a.group !== null).map((a) => [a.setId === second.id, a.personName, a.given?.chosen]).sort()]).toEqual(['same', [[false, 'Sales Person', [1]], [true, 'Dispatch Person', [1]]]])
    expect(await points(p)).toEqual([])
  })

  test('a question from an open point gives its answers back to that point', async () => {
    const p = await aProject()
    const made = OpenPointDetail.parse(ok(await call(P.ed, 'POST', `/api/v1/orgs/${A}/spec-projects/${p.id}/open-points`, { title: 'Which day?', sides: [{ target: { kind: 'statement', statement: 'Monday' } }, { target: { kind: 'statement', statement: 'Friday' } }] }), 201))
    const set = await sent(p, [{ ...change, openPoint: made.point.number }], [people[0]!, people[1]!])
    await says(people[0]!, set.id, { answer: 'given', chosen: [0] })
    await says(people[1]!, set.id, { answer: 'given', chosen: [2] })
    expect((await points(p)).map((x) => x.title)).toEqual(['Which day?'])
    expect((await merged(p)).items[0]!.outcome?.openPoint).toEqual({ number: made.point.number, state: 'open' })
  })

  test('two texts wait for a person, who says whether they mean the same', async () => {
    const p = await aProject()
    const set = await sent(p, [free], [people[0]!, people[1]!])
    await says(people[0]!, set.id, { answer: 'given', words: 'We send it again.' })
    await says(people[1]!, set.id, { answer: 'given', words: 'The customer gets their money back.' })
    const q = (await merged(p)).items[0]!
    expect([q.verdict, q.toSettle, q.outcome, (await points(p)).length]).toEqual(['compare', true, null, 0])
    expect((await list(p)).toSettle).toBe(1)
    const done = MergedQuestion.parse(ok(await settle(p, q, { kind: 'open_point' })))
    expect([done.outcome?.byName, done.outcome?.openPoint?.number, done.toSettle]).toEqual(['Person ed', 1, false])
    expect((await list(p)).toSettle).toBe(0)
    // one more answer comes: somebody has to look again, and a page that shows the old ones is refused
    await says(people[1]!, set.id, { answer: 'given', words: 'It depends.' })
    const later = (await merged(p)).items[0]!
    expect([later.toSettle, later.outcome?.changedSince]).toEqual([true, true])
    expect(errorOf(await settle(p, q, { kind: 'settled', note: 'Fine' }))).toMatchObject({ status: 409, code: 'stale_revision' })
    const settled = MergedQuestion.parse(ok(await settle(p, later, { kind: 'settled', note: 'We talked about it: money back.' })))
    expect([settled.outcome?.kind, settled.outcome?.note, settled.toSettle]).toEqual(['settled', 'We talked about it: money back.', false])
  })

  test('the same answer becomes a suggestion with these people as its source, and changes nothing until it is accepted', async () => {
    const p = await aProject()
    const text = async () => ((await w.t.admin`select markdown from spec_documents where id = ${p.documentId}`) as [{ markdown: string }])[0].markdown
    const before = await text()
    const set = await sent(p, [{ ...days, documentId: p.documentId }], [people[2]!, people[3]!], { forRole: 'Accounting' })
    await says(people[2]!, set.id, { answer: 'given', number: 14 })
    await says(people[3]!, set.id, { answer: 'given', number: 14 })
    expect(await points(p)).toEqual([])
    const q = (await merged(p, `?setId=${set.id}`)).items[0]!
    expect([q.verdict, q.toSettle, q.becomes, q.document?.id]).toEqual(['same', true, days.becomes!, p.documentId])
    const outcome = { kind: 'requirement', documentId: p.documentId, title: 'Reminders', text: 'WHEN an invoice is unpaid for 14 days THEN THE system SHALL send a reminder.' }
    expect(errorOf(await settle(p, q, outcome, P.viewer))).toMatchObject({ status: 403 })
    // pressed twice at once: one suggestion
    const both = await Promise.all([settle(p, q, outcome), settle(p, q, outcome)])
    expect(both.map((r) => r.status).sort().slice(0, 1)).toEqual([200])
    const made = (await w.t.admin`select id, status, after_text from spec_suggestions where org_id = ${A} and document_id = ${p.documentId}`) as Array<{ id: string; status: string; after_text: string }>
    expect(made.map((s) => s.status)).toEqual(['pending'])
    expect(made[0]!.after_text).toContain('Requirement 2: Reminders')
    expect(await text()).toBe(before)
    const sources = async () => (await w.t.admin`select anchor, kind, quote, activated_at is not null as active from requirement_sources where org_id = ${A} and document_id = ${p.documentId}`) as Array<{ anchor: string; kind: string; quote: string; active: boolean }>
    expect(await sources()).toEqual([{ anchor: '2', kind: 'statement', quote: `Answers to "${days.text}", ${dayFrom(0)}: 14 days (Accounting Person (Accounting), Warehouse Person (Accounting))`, active: false }])
    const now = (await merged(p)).items[0]!
    expect(now.outcome).toMatchObject({ kind: 'requirement', byName: 'Person ed', suggestion: { id: made[0]!.id, status: 'pending', documentId: p.documentId } })
    expect(await audits(p, 'specs.question.settled')).toEqual([{ project_id: p.id, outcome: 'requirement', answers: 2, by_itself: false }])
    // a person accepts it: now it is in the document, with its source
    ok(await call(P.ed, 'POST', `/api/v1/orgs/${A}/suggestions/${made[0]!.id}/accept`, {}))
    for (let i = 0; i < 100 && !(await text()).includes('Requirement 2: Reminders'); i++) await Bun.sleep(50)
    expect(await text()).toContain('WHEN an invoice is unpaid for 14 days THEN THE system SHALL send a reminder.')
    expect((await sources()).map((s) => s.active)).toEqual([true])
    // the account of one of them is deleted: the source says so, and still what they answered
    const [{ user_id: answered }] = (await w.t.admin`
      select p.user_id::text from question_set_people p join question_sets s on s.id = p.set_id join users u on u.id = p.user_id where s.project_id = ${p.id} and u.display_name = 'Warehouse Person' limit 1`) as [{ user_id: string }]
    // as long as somebody else of that name was asked the same for the same role, it stays
    await w.t.admin`update users set display_name = 'Warehouse Person' where display_name = 'Accounting Person'`
    expect(await forgetAnswerer(w.t.db, answered)).toBe(0)
    await w.t.admin`update users set display_name = 'Accounting Person' where display_name = 'Warehouse Person' and id <> ${answered}`
    expect(await forgetAnswerer(w.t.db, answered)).toBeGreaterThanOrEqual(1)
    const quote = `Answers to "${days.text}", ${dayFrom(0)}: 14 days (Accounting Person (Accounting), Someone who has left (Accounting))`
    expect(await sources()).toEqual([{ anchor: '2', kind: 'statement', quote, active: true }])
    expect((await w.t.admin`select quote_sha256 = encode(sha256(convert_to(quote, 'UTF8')), 'hex') as same from requirement_sources where org_id = ${A} and document_id = ${p.documentId}`) as Array<{ same: boolean }>).toEqual([{ same: true }])
    expect((await merged(p)).items[0]!.toSettle).toBe(false)
  })

  test('nobody knows: an assumption that somebody looks into, and nothing to make a requirement of', async () => {
    const p = await aProject()
    const set = await sent(p, [change], [people[0]!])
    await says(people[0]!, set.id, { answer: 'unknown' })
    const q = (await merged(p)).items[0]!
    expect(q.verdict).toBe('nobody')
    expect(errorOf(await settle(p, q, { kind: 'requirement', documentId: p.documentId, title: 'x', text: 'y' }))).toEqual({ status: 409, code: 'conflict', reason: 'nothing_said' })
    ok(await settle(p, q, { kind: 'open_point' }))
    expect((await points(p)).map((x) => [x.kind, x.title, x.note])).toEqual([['assumption', CHANGE, 'Dispatch Person: does not know.']])
    expect(errorOf(await settle(p, { ...q, key: 'a'.repeat(64) }, { kind: 'settled', note: 'x' }))).toMatchObject({ status: 404 })
  })
})

describe('somebody outside the organisation', () => {
  test('gets a link to their questions, and nothing of the project but the introduction', async () => {
    const p = await aProject()
    const dana = await outsidePerson('Dana Client')
    const set = await sent(p, [change, free], [dana.email, people[0]!], { title: 'Questions for the carrier', intro: 'We build a shop.', forRole: 'Carrier', dueOn: dayFrom(3) })
    expect(set.asks.map((a) => [a.name ?? a.email, a.outside, a.state])).toEqual([[dana.email, true, 'invited'], ['Dispatch Person', false, 'waiting']])
    const [got] = (await mail()).filter((m) => m.to === dana.email)
    expect(got!.subject).toBe('Lena Lead has 2 questions for you')
    // the link says no later end than the questions have
    expect(/link works until (.+?) \(UTC\)/.exec(got!.text)![1]).toBe(/answer until (.+?)\./.exec(got!.text)![1]!)
    for (const word of ['Zarquon', CHANGE, 'Questions for the carrier', 'We build a shop', p.key]) expect(got!.text).not.toContain(word)
    // whoever opens the link and is somebody else reads neither the title nor a question
    const token = linkIn(got!.text)
    const other = await outsidePerson('Otto Other')
    const seen = GuestInvitationLookup.parse(ok(await call(other, 'POST', '/api/v1/guest-invitations/lookup', { token })))
    expect([seen.emailMatches, seen.titles, seen.questions]).toEqual([false, [], 2])
    expect((await accept(other, token)).status).toBe(403)
    expect(await guestSet(dana, set.id)).toBe(404)
    const came = ok(await accept(dana, token))
    expect(came).toMatchObject({ documentId: null, questionSetId: set.id })
    const own = (await guestSet(dana, set.id)) as MyQuestionSet
    expect(own).toMatchObject({ title: 'Questions for the carrier', intro: 'We build a shop.', askedByName: 'Lena Lead' })
    expect(Object.keys(own).sort()).toEqual(['askedByName', 'dueOn', 'id', 'intro', 'items', 'open', 'title'])
    expect(JSON.stringify(own)).not.toContain('Zarquon')
    expect(await guestSets(dana)).toEqual([{ id: set.id, title: 'Questions for the carrier', dueOn: dayFrom(3), questions: 2, answered: 0 }])
    // no document, no project, no list of people, and not the page of a member
    expect(GuestDocuments.parse(ok(await call(dana, 'GET', `/api/v1/orgs/${A}/guest/documents`))).items).toEqual([])
    for (const url of [setsUrl(p), setsUrl(p, `/${set.id}`), answersUrl(p), `/api/v1/orgs/${A}/question-sets/${set.id}/mine`, `/api/v1/orgs/${A}/documents/${p.documentId}`, `/api/v1/orgs/${A}/members`]) {
      expect({ url, status: [403, 404].includes((await call(dana, 'GET', url)).status) }).toEqual({ url, status: true })
    }
    expect(await guestSet(people[0]!, set.id)).toBe(404)
    // they answer, and say in words who else knows; a member of the organisation is not theirs to name
    ok(await answer(dana, own.items[0]!.askId, { answer: 'given', chosen: [1] }, true))
    expect((await answer(dana, own.items[1]!.askId, { answer: 'passed', to: people[0]!.userId }, true)).status).toBe(400)
    ok(await answer(dana, own.items[1]!.askId, { answer: 'passed', who: 'Our depot' }, true))
    expect((await answer(dana, own.items[0]!.askId, { answer: 'unknown' })).status).toBeGreaterThanOrEqual(403)
    expect((await answer(dana, (await mySet(people[0]!, set.id)).items[0]!.askId, { answer: 'unknown' }, true)).status).toBe(404)
    await says(people[0]!, set.id, { answer: 'given', chosen: [0] })
    await says(people[0]!, set.id, { answer: 'unknown' }, 1)
    expect((await points(p))[0]!.note).toContain('Dana Client (Carrier): For 24 hours')
    const now = await get(p, set.id)
    expect(now.asks[0]).toMatchObject({ name: 'Dana Client', email: dana.email, outside: true, state: 'done' })
    // the address is kept with their account alone
    expect((await w.t.admin`select email from question_set_people where org_id = ${A} and set_id = ${set.id} and outside`) as unknown[]).toEqual([{ email: null }])
  })

  test('the link ends: with closing, with the last day, when it is taken back, and with the switch', async () => {
    const p = await aProject()
    const dana = await outsidePerson('Dana Ends')
    const set = await sent(p, [change], [dana.email])
    await comes(dana)
    expect(typeof (await guestSet(dana, set.id))).toBe('object')
    const ask = ((await guestSet(dana, set.id)) as MyQuestionSet).items[0]!.askId
    // closed by a person: nothing is there any more, and the stay ends when it gave nothing else
    ok(await call(P.lead, 'POST', setsUrl(p, `/${set.id}/close`)))
    expect([await guestSet(dana, set.id), (await answer(dana, ask, { answer: 'unknown' }, true)).status]).toEqual([404, 404])
    // opened again with another day: a new link, for the same person of the set
    ok(await call(P.lead, 'PUT', setsUrl(p, `/${set.id}/until`), { dueOn: dayFrom(2) }))
    await comes(dana)
    expect(((await guestSet(dana, set.id)) as MyQuestionSet).dueOn).toBe(dayFrom(2))
    expect((await get(p, set.id)).asks.length).toBe(1)
    // the last day is over: from that moment on, before any job ran
    const before = w.clock.now
    w.clock.now = Date.parse(`${dayFrom(3)}T00:00:01Z`)
    expect([await guestSet(dana, set.id), (await answer(dana, ask, { answer: 'unknown' }, true)).status]).toEqual([404, 404])
    w.clock.now = before
    // taken back on the page of the guests: they are asked no more, and another last day does not bring it back
    const guests = ok(await call(P.lead, 'GET', `/api/v1/orgs/${A}/spec-projects/${p.id}/guests`)) as { items: Array<{ grants: Array<{ id: string; questions: unknown }> }> }
    const grant = guests.items.flatMap((g) => g.grants).find((g) => g.questions !== null)!
    expect(grant.questions).toEqual({ setId: set.id, title: 'Questions' })
    expect(errorOf(await call(P.lead, 'PATCH', `/api/v1/orgs/${A}/spec-projects/${p.id}/guest-grants/${grant.id}`, { role: 'approver' }))).toEqual({ status: 409, code: 'conflict', reason: 'question_set' })
    expect((await call(P.lead, 'DELETE', `/api/v1/orgs/${A}/spec-projects/${p.id}/guest-grants/${grant.id}`)).status).toBe(204)
    expect([await guestSet(dana, set.id), (await get(p, set.id)).asks[0]!.state]).toEqual([404, 'gone'])
    ok(await call(P.lead, 'POST', setsUrl(p, `/${set.id}/close`)))
    ok(await call(P.lead, 'PUT', setsUrl(p, `/${set.id}/until`), { dueOn: dayFrom(5) }))
    expect((await mail()).filter((m) => m.to === dana.email)).toEqual([])
    // guests are switched off for the organisation
    const eve = await outsidePerson('Eve Ends')
    const more = await sent(p, [free], [eve.email])
    await comes(eve)
    ok(await call(P.owner, 'PUT', `/api/v1/orgs/${A}/guest-settings`, { enabled: false, allowedDomains: [], allowWithSso: false }))
    try {
      expect(await guestSet(eve, more.id)).toBeOneOf([403, 404])
      expect((await list(p, P.lead)).outside).toBe('off')
      const draft = await create(p, { questions: [free], people: [{ email: 'x@client.test' }], dueOn: dayFrom(3) })
      expect(errorOf(await send(p, [draft]))).toMatchObject({ status: 403, code: 'guest_not_allowed' })
      expect((await get(p, draft.id)).state).toBe('draft')
    } finally {
      ok(await call(P.owner, 'PUT', `/api/v1/orgs/${A}/guest-settings`, { enabled: true, allowedDomains: [], allowWithSso: false }))
    }
    expect(typeof (await guestSet(eve, more.id))).toBe('object')
  })

  test('opened again, or reminded, at the moment in which somebody’s access is taken back: neither waits for the other', async () => {
    const p = await aProject()
    const start = w.clock.now
    /** Whoever changes a guest has the organisation's guests first and comes to the person of the set then. */
    const whileGuestsAreChanged = async (setId: string, mine: () => Promise<unknown>) => {
      let sent: Promise<unknown> | undefined
      await w.t.admin.begin(async (theirs) => {
        await theirs`select pg_advisory_xact_lock(hashtextextended(${`guests:${A}`}, 0))`
        sent = mine()
        expect(await answeredOrWaiting(w, sent)).toBe('waiting')
        await theirs`set local lock_timeout = '2s'`
        await theirs`update question_set_people set ended_at = ended_at where set_id = ${setId}`
      })
      return sent!
    }
    try {
      const never = await outsidePerson('Nora Meanwhile')
      const set = await sent(p, [change], [never.email])
      ok(await call(P.lead, 'POST', setsUrl(p, `/${set.id}/close`)))
      ok((await whileGuestsAreChanged(set.id, () => call(P.lead, 'PUT', setsUrl(p, `/${set.id}/until`), { dueOn: dayFrom(7, MONDAY) }))) as Answer)
      await mail()
      // the working day before the last one: who never opened their link gets a new one
      w.clock.now = MONDAY + 4 * DAY + 6 * HOUR + 1 * 60_000
      await whileGuestsAreChanged(set.id, daily)
      expect((await mail()).filter((m) => m.to === never.email).map((m) => linkIn(m.text) !== '')).toEqual([true])
    } finally {
      w.clock.now = start
    }
  })

  test('a guest who is there already hears of new questions by email, and their documents stay after the set', async () => {
    const p = await aProject()
    const dana = await outsidePerson('Dana Reads')
    ok(await call(P.lead, 'POST', `/api/v1/orgs/${A}/spec-projects/${p.id}/guests`, { email: dana.email, role: 'viewer', documentIds: [p.documentId] }), 201)
    await comes(dana)
    const set = await sent(p, [change], [dana.email])
    const got = (await mail()).filter((m) => m.to === dana.email)
    expect(got.map((m) => m.subject)).toEqual(['Lena Lead has a question for you'])
    expect(got[0]!.text).toContain(`/questions/${set.id}`)
    expect(set.asks[0]).toMatchObject({ name: 'Dana Reads', state: 'waiting' })
    expect((await guestSets(dana)) as unknown[]).toHaveLength(1)
    ok(await call(P.lead, 'POST', setsUrl(p, `/${set.id}/close`)))
    expect(await guestSets(dana)).toEqual([])
    expect(GuestDocuments.parse(ok(await call(dana, 'GET', `/api/v1/orgs/${A}/guest/documents`))).items.length).toBe(1)
  })

  test('being asked is no access to the project (SGN-10), and nobody is asked whether it is still right', async () => {
    const p = await aProject()
    const [asked, whole] = [await outsidePerson('Dana Asked'), await outsidePerson('Wanda Whole')]
    const set = await sent(p, [change], [asked.email], { dueOn: dayFrom(5) })
    const [got] = (await mail()).filter((m) => m.to === asked.email)
    const seen = GuestInvitationLookup.parse(ok(await call(asked, 'POST', '/api/v1/guest-invitations/lookup', { token: linkIn(got!.text) })))
    expect([seen.wholeProject, seen.titles, seen.questions]).toEqual([undefined, ['Questions'], 1])
    expect(ok(await accept(asked, linkIn(got!.text)))).toEqual({ orgId: A, orgSlug: expect.any(String), documentId: null, questionSetId: set.id })
    // beside them somebody who has a role on all of it, so that the difference is seen
    ok(await call(P.lead, 'POST', `/api/v1/orgs/${A}/spec-projects/${p.id}/guests`, { email: whole.email, role: 'viewer', wholeProject: true, endsOn: dayFrom(120) }), 201)
    await comes(whole)
    const projects = async (who: Person) => GuestOrgs.parse(ok(await call(who, 'GET', '/api/v1/me/guest-orgs'))).items.flatMap((o) => (o.projects ?? []).map((x) => x.key))
    expect([await projects(asked), await projects(whole)]).toEqual([[], [p.key]])
    // CTL-4: from an address that the organisation did not list, its name alone, so that they find the page which says why
    await onlyFromOffice(w, A, 'on', [w])
    try {
      const from = async (ip: string) => GuestOrgs.parse(ok(await w.call(whole, 'GET', '/api/v1/me/guest-orgs', undefined, { 'x-test-ip': ip }))).items.map((o) => [o.orgId, o.projects?.map((x) => x.key)])
      expect([await from(HOME), await from(OFFICE)]).toEqual([[[A, undefined]], [[A, [p.key]]]])
      // a guest is refused too, also at a copy that has not heard of the lists for a while and asks the database in their name
      const open = async (ip: string) => (await w.call(whole, 'GET', `/api/v1/orgs/${A}/spec-projects/${p.id}`, undefined, { 'x-test-ip': ip })).status
      expect([await open(HOME), await open(OFFICE)]).toEqual([403, 200])
      w.clock.now += TOO_OLD_MS + 1_000
      expect([await open(HOME), await open(OFFICE)]).toEqual([403, 200])
    } finally {
      await onlyFromOffice(w, A, null, [w])
    }
    for (const url of ['', '/home', '/documents', '/open-points', '/activity']) {
      const at = `/api/v1/orgs/${A}/spec-projects/${p.id}${url}`
      expect({ url, status: (await call(asked, 'GET', at)).status }).toEqual({ url, status: 404 })
    }
    expect((await call(whole, 'GET', `/api/v1/orgs/${A}/spec-projects/${p.id}`)).status).toBe(200)
    const roles = (await w.t.admin.begin(async (tx) => {
      await tx`select set_config('app.org_id', ${A}, true)`
      return tx`select user_id::text as id from guests_of_project(${p.id})`
    })) as Array<{ id: string }>
    expect(roles.map((r) => r.id)).toEqual([whole.userId])
    // nor does it hide from them what a guest of single documents may read, such as the names in a discussion
    const limited = (who: Person) =>
      w.t.db.withOrg(A, async (tx) => (await tx.named('test.question_sets.guest_open')<{ open: boolean }>`select guest_open() as open`)[0]!.open, { userId: who.userId }).then((open) => !open)
    expect([await limited(asked), await limited(whole)]).toEqual([false, true])
    // the sets of the project are not for a guest of it, whatever a query of the app leaves out; the asked one reads theirs
    const setsOf = async (who: Person) =>
      (await w.t.db.withOrg(A, async (tx) => tx.named('test.question_sets.of_guest')<{ id: string }>`select id::text from question_sets where org_id = ${A} and project_id = ${p.id}`, { userId: who.userId })).map((s) => s.id)
    expect([await setsOf(asked), await setsOf(whole)]).toEqual([[set.id], []])
    const entries = ProjectGuests.parse(ok(await call(P.lead, 'GET', `/api/v1/orgs/${A}/spec-projects/${p.id}/guests`))).items
    expect(entries.map((g) => [g.name, g.grants.map((x) => [x.wholeProject, x.questions?.setId, x.role])]).toSorted()).toEqual([['Dana Asked', [[undefined, set.id, 'viewer']]], ['Wanda Whole', [[true, undefined, 'viewer']]]])

    // the end of the questions is the set's to say; whether somebody still needs the project is asked, of that access alone
    const guests = { ...guestExpiryEnv(w.deps), now: () => w.clock.now }
    const about = async (type: string) => (await told(P.lead, type)).filter((x) => x.projectKey === p.key || x.projectId === p.id)
    const minute = async () => void (await expireGuests(guests))
    await minute()
    expect(await about('guest.access_ending')).toEqual([])
    const before = w.clock.now
    try {
      await w.t.admin`update org_guest_grants set ends_at = ${new Date(before + 10 * DAY)}, ending_told = null where org_id = ${A} and project_id = ${p.id}`
      await minute()
      expect((await about('guest.access_ending')).map((x) => x.guestName)).toEqual(['Wanda Whole'])
      await w.t.admin`update org_guest_grants set confirmed_at = ${new Date(before - 100 * DAY)}, ends_at = ${new Date(before + 200 * DAY)}, ending_told = null where org_id = ${A} and project_id = ${p.id}`
      await minute()
      expect(await about('guest.review_due')).toMatchObject([{ guests: 1 }])
      await w.t.admin`update org_guest_grants set review_asked_at = ${new Date(before - 15 * DAY)} where org_id = ${A} and project_id = ${p.id}`
      await minute()
      expect((await w.t.admin`select question_person_id is not null as asked, paused_at is not null as paused from org_guest_grants where org_id = ${A} and project_id = ${p.id} order by 1`) as unknown[]).toEqual([{ asked: false, paused: true }, { asked: true, paused: false }])
      expect(typeof (await guestSet(asked, set.id))).toBe('object')
    } finally {
      w.clock.now = before
    }
  })

  test('a guest with a role on a project (SGN-10) is asked there and in another one, and reads and answers both', async () => {
    const [p, q] = [await aProject(), await aProject()]
    const gina = await outsidePerson('Gina Guest')
    // the role and the questions of another project wait together; the link to the questions is the one that is opened
    ok(await call(P.lead, 'POST', `/api/v1/orgs/${A}/spec-projects/${p.id}/guests`, { email: gina.email, role: 'editor', wholeProject: true, endsOn: dayFrom(60) }), 201)
    const there = await sent(q, [change], [gina.email, people[0]!], { title: 'Elsewhere' })
    const links = (await mail()).filter((m) => m.to === gina.email)
    expect(links).toHaveLength(2)
    const came = ok(await accept(gina, linkIn(links.find((m) => m.subject.includes('question'))!.text)))
    expect(came).toMatchObject({ questionSetId: there.id })
    expect((await w.t.admin`select 1 from guest_invitations where org_id = ${A} and email = ${gina.email} and accepted_at is null`) as unknown[]).toEqual([])
    const here = await sent(p, [change, free], [gina.email, people[1]!], { title: 'Here' })
    expect(here.asks[0]).toMatchObject({ name: 'Gina Guest', state: 'waiting' })
    const hers = async () => ((await guestSets(gina)) as Array<{ title: string; answered: number }>).map((s) => [s.title, s.answered]).toSorted()
    expect(await hers()).toEqual([['Elsewhere', 0], ['Here', 0]])
    const home = ProjectHome.parse(ok(await call(gina, 'GET', `/api/v1/orgs/${A}/spec-projects/${p.id}/home`))).needsAttention.questionSets
    expect(home).toEqual({ count: 1, items: [{ setId: here.id, title: 'Here', waiting: 2, dueOn: dayFrom(7) }] })
    expect((await call(gina, 'GET', `/api/v1/orgs/${A}/spec-projects/${q.id}`)).status).toBe(404)

    // the pages where the questions are written and read stay closed, also with the role that edits the project's documents
    for (const url of [setsUrl(p), setsUrl(p, `/${here.id}`), answersUrl(p), `/api/v1/orgs/${A}/question-sets/${here.id}/mine`]) expect({ url, status: (await call(gina, 'GET', url)).status }).toEqual({ url, status: 404 })
    expect((await call(gina, 'POST', setsUrl(p), { title: 'Mine', questions: [free] })).status).toBe(404)

    // what others said counts, though the database shows her none of it
    for (const [at, set, other] of [[p, here, people[1]!], [q, there, people[0]!]] as const) {
      await says(other, set.id, { answer: 'given', chosen: [0] })
      const own = (await guestSet(gina, set.id)) as MyQuestionSet
      ok(await answer(gina, own.items[0]!.askId, { answer: 'given', chosen: [1] }, true))
      const [differs] = (await merged(at)).items.filter((x) => x.text === CHANGE)
      expect([differs!.verdict, differs!.outcome?.kind, differs!.answers.map((a) => a.personName).includes('Gina Guest')]).toEqual(['differ', 'open_point', true])
    }
    expect(await hers()).toEqual([['Elsewhere', 1], ['Here', 1]])
    const rows = await w.t.db.withOrg(
      A,
      async (tx) => (await tx.named('test.question_sets.guest')<{ sets: string[]; people: number; outcomes: number }>`
        select (select coalesce(array_agg(title order by title), '{}') from question_sets) as sets, (select count(*)::int from question_set_people) as people, (select count(*)::int from question_outcomes) as outcomes`)[0],
      { userId: gina.userId },
    )
    expect(rows).toEqual({ sets: ['Elsewhere', 'Here'], people: 2, outcomes: 0 })

    // each of them ends by itself: the questions leave the role, and the role the questions
    ok(await call(P.lead, 'POST', setsUrl(p, `/${here.id}/close`)))
    expect((await call(gina, 'GET', `/api/v1/orgs/${A}/spec-projects/${p.id}`)).status).toBe(200)
    const grants = ProjectGuests.parse(ok(await call(P.lead, 'GET', `/api/v1/orgs/${A}/spec-projects/${p.id}/guests`))).items.flatMap((g) => g.grants)
    expect(grants.map((g) => g.wholeProject)).toEqual([true])
    expect((await call(P.lead, 'DELETE', `/api/v1/orgs/${A}/spec-projects/${p.id}/guest-grants/${grants[0]!.id}`)).status).toBe(204)
    expect((await call(gina, 'GET', `/api/v1/orgs/${A}/spec-projects/${p.id}`)).status).toBe(404)
    expect(await hers()).toEqual([['Elsewhere', 1]])
  })

  test('asking them needs the right to invite guests', async () => {
    const p = await aProject()
    expect([(await list(p, P.ed)).outside, (await list(p, P.lead)).outside]).toEqual(['not_you', 'yes'])
    // an editor may prepare it, for an Admin to send
    const draft = await create(p, { questions: [free], people: [{ email: 'y@client.test' }, { userId: people[0]!.userId }], dueOn: dayFrom(3) }, P.ed)
    expect(errorOf(await send(p, [draft], {}, P.ed))).toEqual({ status: 403, code: 'forbidden', reason: 'outside' })
    expect(await mine(people[0]!, draft.id)).toBe(404)
    ok(await send(p, [draft]))
    expect(errorOf(await call(P.ed, 'POST', setsUrl(p, `/${draft.id}/people`), { email: 'z@client.test' }))).toMatchObject({ status: 403 })
    expect(errorOf(await call(P.ed, 'PUT', setsUrl(p, `/${draft.id}/until`), { dueOn: dayFrom(9) }))).toMatchObject({ status: 403 })
    expect(errorOf(await call(P.ed, 'POST', setsUrl(p, `/${draft.id}/people/${(await get(p, draft.id)).asks[0]!.id}/reminders`)))).toMatchObject({ status: 403 })
    // taken out before they came: their address goes, and their link opens nothing
    const [got] = (await mail()).filter((m) => m.to === 'y@client.test')
    ok(await call(P.ed, 'DELETE', setsUrl(p, `/${draft.id}/people/${(await get(p, draft.id)).asks[0]!.id}`)))
    expect((await call(await outsidePerson('Any One'), 'POST', '/api/v1/guest-invitations/lookup', { token: linkIn(got!.text) })).status).toBe(404)
    expect((await w.t.admin`select 1 from question_set_people where set_id = ${draft.id} and email is not null`) as unknown[]).toEqual([])
  })
})

describe('the last day', () => {
  test('which reminder is due when, over a weekend and on the day', () => {
    expect([workingDayBefore('2027-02-08'), workingDayBefore('2027-02-10'), workingDayBefore('2027-02-07')]).toEqual(['2027-02-05', '2027-02-09', '2027-02-05'])
    expect(['2027-02-04', '2027-02-05', '2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09'].map((day) => reminderDue('2027-02-08', day))).toEqual([0, 1, 1, 1, 2, 0])
  })

  test('who has not answered is reminded on the working day before and on the day, and then it is closed', async () => {
    const p = await aProject()
    const start = w.clock.now
    try {
      const dana = await outsidePerson('Dana Late')
      const never = await outsidePerson('Nina Never')
      // it is a Monday; the last day is the Monday after
      const set = await sent(p, [days], [people[5]!, people[6]!, people[7]!, dana.email, never.email])
      await comes(dana)
      await mail()
      await says(people[5]!, set.id, { answer: 'given', number: 14 })
      await says(people[6]!, set.id, { answer: 'given', number: 30 })
      const reminders = async () => Promise.all([people[5]!, people[6]!, people[7]!].map(async (x) => (await told(x, 'specs.question_set.reminder')).filter((n) => n.setId === set.id).length))
      w.clock.now = MONDAY + 3 * DAY + 12 * HOUR
      await daily()
      expect(await reminders()).toEqual([0, 0, 0])
      // Friday, before six and after it, and twice
      w.clock.now = MONDAY + 4 * DAY + 5 * HOUR + 59 * 60_000
      await daily()
      expect(await reminders()).toEqual([0, 0, 0])
      w.clock.now = MONDAY + 4 * DAY + 6 * HOUR + 1 * 60_000
      await daily()
      await daily()
      expect(await reminders()).toEqual([0, 0, 1])
      const friday = await mail()
      expect(friday.filter((m) => m.to === dana.email).map((m) => m.subject)).toEqual(['A question of ' + c.orgA.name + ' still waits for your answer'])
      // who has not opened their link gets a new one, and it works
      const link = friday.find((m) => m.to === never.email)!
      expect(linkIn(link.text)).not.toBe('')
      // nobody hears of it at the weekend again
      w.clock.now = MONDAY + 5 * DAY + 10 * HOUR
      await daily()
      expect(await reminders()).toEqual([0, 0, 1])
      expect((await mail()).filter((m) => m.to === dana.email || m.to === never.email)).toEqual([])
      // Monday: a person reminded two of them by hand already today, one of whom gets a new link with it
      w.clock.now = MONDAY + 7 * DAY + 7 * HOUR
      const { asks } = await get(p, set.id)
      const [late, notYet] = [asks.find((a) => a.email === dana.email)!, asks.find((a) => a.email === never.email)!]
      for (const { id } of [late, notYet]) ok(await call(P.lead, 'POST', setsUrl(p, `/${set.id}/people/${id}/reminders`)))
      expect(errorOf(await call(P.lead, 'POST', setsUrl(p, `/${set.id}/people/${late.id}/reminders`)))).toEqual({ status: 409, code: 'conflict', reason: 'reminded_today' })
      // whoever does it by hand stands in the log with it; those that go out by themselves are nobody's
      expect(await audits(p, 'specs.question_set.reminded')).toEqual([{ project_id: p.id, outside: true }, { project_id: p.id, outside: true }])
      const byHand = await mail()
      await daily()
      expect(await reminders()).toEqual([0, 0, 2])
      const byItself = await mail()
      expect([byHand, byItself].map((sent) => [dana.email, never.email].map((x) => sent.filter((m) => m.to === x).length))).toEqual([[1, 1], [0, 0]])
      expect((await get(p, set.id)).state).toBe('open')
      expect(await points(p)).toEqual([])
      // Tuesday: closed, with what is missing said to who sent it, and the two answers that differ are an open point
      w.clock.now = MONDAY + 8 * DAY + 30 * 60_000
      expect((await answer(people[7]!, (await mySet(people[7]!, set.id)).items[0]!.askId, { answer: 'unknown' })).body.error.details.reason).toBe('closed')
      // with the sets that the other tests left open
      expect(await daily()).toMatchObject({ closed: expect.any(Number), points: 1, failed: 0 })
      expect(await daily()).toMatchObject({ closed: 0, points: 0 })
      const closed = await get(p, set.id)
      expect([closed.state, closed.closed?.early, closed.done, closed.people]).toEqual(['closed', false, 2, 5])
      expect((await told(P.lead, 'specs.question_set.done')).filter((n) => n.setId === set.id)).toEqual([{ projectId: p.id, projectKey: p.key, setId: set.id, reason: 'closed', missing: 3 }])
      expect((await points(p)).length).toBe(1)
      expect((await audits(p, 'specs.question_set.closed'))[0]).toEqual({ project_id: p.id, early: false, missing: 3 })
      // a member still reads what they said
      expect(await mySet(people[5]!, set.id)).toMatchObject({ open: false, items: [{ given: { number: 14 } }] })
      // open again: whoever has not answered hears of it, and the answers that are there stay
      ok(await call(P.lead, 'PUT', setsUrl(p, `/${set.id}/until`), { dueOn: dayFrom(7) }))
      await says(people[7]!, set.id, { answer: 'given', number: 14 })
      expect((await told(people[5]!, 'specs.question_set.sent')).filter((n) => n.setId === set.id).length).toBe(1)
      expect((await told(people[7]!, 'specs.question_set.sent')).filter((n) => n.setId === set.id).length).toBe(2)
      await expireGuests(guestExpiryEnv(w.deps))
    } finally {
      w.clock.now = start
    }
  })

  test('RPL-9: in a project whose system was switched off nobody answers, neither a member nor somebody from outside; what was asked is read, and waits again when it is opened', async () => {
    const p = await aProject()
    const guest = await outsidePerson('Gina Customer')
    const set = await sent(p, [free], [people[0]!, guest.email])
    await comes(guest)
    const askOf = async (who: Person, outside: boolean) => ((outside ? await guestSet(who, set.id) : await mine(who, set.id)) as MyQuestionSet)
    const asks = [[people[0]!, false], [guest, true]] as const
    const ids = await Promise.all(asks.map(async ([who, outside]) => (await askOf(who, outside)).items[0]!.askId))
    const open = await switchOff(w.t.admin, A, p.id)
    for (const [n, [who, outside]] of asks.entries()) {
      expect([outside, await askOf(who, outside)]).toMatchObject([outside, { open: false, readOnly: true, items: [{ state: 'waiting' }] }])
      expect([outside, errorOf(await answer(who, ids[n]!, { answer: 'given', words: 'It goes back.' }, outside))]).toEqual([outside, { status: 403, code: 'forbidden', reason: 'project_read_only' }])
    }
    expect(await guestSets(guest)).toMatchObject([{ id: set.id, answered: 0, readOnly: true }])
    await open()
    expect(((await guestSets(guest)) as object[])[0]).not.toHaveProperty('readOnly')
    for (const [n, [who, outside]] of asks.entries()) {
      expect([outside, (await askOf(who, outside)).open]).toEqual([outside, true])
      expect([outside, (await answer(who, ids[n]!, { answer: 'given', words: 'It goes back.' }, outside)).status]).toEqual([outside, 200])
    }
  })

  test('#2544: once the system is switched off, whoever read the questions and answers reads them as before, and changes nothing', async () => {
    const p = await aProject()
    const set = await sent(p, [change, free], [people[0]!, people[1]!])
    await says(people[0]!, set.id, { answer: 'given', chosen: [0] })
    await says(people[1]!, set.id, { answer: 'given', chosen: [2] })
    const draft = await create(p, { questions: [days] })
    const readers = [P.owner, P.lead, P.ed]
    const reads = (who: Person) => Promise.all([setsUrl(p), setsUrl(p, `/${set.id}`), setsUrl(p, `/${draft.id}`), answersUrl(p)].map((url) => call(who, 'GET', url)))
    const detail = async (who: Person) => SpecProjectDetail.parse(ok(await call(who, 'GET', `/api/v1/orgs/${A}/spec-projects/${p.id}`)))
    const before = await Promise.all(readers.map(reads))
    expect(before.flat().map((r) => r.status)).toEqual(Array(12).fill(200))
    expect((await detail(P.ed)).readsRecords).toBeUndefined()
    const open = await switchOff(w.t.admin, A, p.id)
    for (const [i, who] of readers.entries()) {
      expect((await reads(who)).map((r) => ({ status: r.status, body: r.body }))).toEqual(before[i]!.map((r) => ({ status: r.status, body: r.body })))
      const { readsRecords, allowed } = await detail(who)
      expect([readsRecords, allowed.includes('document.edit')]).toEqual([true, false])
    }
    // who did not read them does not now
    for (const who of [P.com, P.viewer]) {
      expect((await reads(who)).map((r) => r.status)).toEqual([403, 403, 403, 403])
      expect((await detail(who)).readsRecords).toBeUndefined()
    }
    const [q] = (await merged(p, '', P.lead)).items
    const person = set.asks[0]!.id
    const writes: Array<[string, string, unknown?]> = [
      ['POST', setsUrl(p), { title: 'Questions', questions: [free] }], ['POST', setsUrl(p, '/send'), { sets: [{ id: draft.id, updatedAt: draft.updatedAt }], dueOn: dayFrom(7) }], ['DELETE', setsUrl(p, `/${draft.id}`)],
      ['POST', setsUrl(p, `/${set.id}/close`)], ['POST', setsUrl(p, `/${set.id}/people/${person}/reminders`)], ['DELETE', setsUrl(p, `/${set.id}/people/${person}`)],
      ['POST', answersUrl(p, '/outcomes'), { key: q!.key, answersKey: q!.answersKey, outcome: { kind: 'settled', note: 'Enough' } }],
    ]
    for (const [method, url, body] of writes) expect([method, url, (await call(P.owner, method, url, body)).status]).toEqual([method, url, 403])
    await open()
    expect((await reads(P.ed)).map((r) => r.body)).toEqual(before[2]!.map((r) => r.body))
  })

  test('a project that is archived, and an organisation where it is off, remind nobody', async () => {
    const p = await aProject()
    const start = w.clock.now
    const set = await sent(p, [free], [people[0]!], { dueOn: dayFrom(1) })
    try {
      await flip(false)
      expect(await daily()).toMatchObject({ reminded: 0, failed: 0 })
    } finally {
      await flip(true)
    }
    await inA((tx) => archiveProject(tx, sctx, { userId: P.owner.userId, source: 'person' }, p.id))
    expect(await mine(people[0]!, set.id)).toBe(404)
    expect((await daily()).failed).toBe(0)
    expect((await told(people[0]!, 'specs.question_set.reminder')).filter((n) => n.setId === set.id)).toEqual([])
    w.clock.now = start
  })
})

describe('around it', () => {
  test('the project home has what waits for its reader, with who else is asked left out', async () => {
    const p = await aProject()
    const waits = async (who: Person) => ProjectHome.parse(ok(await call(who, 'GET', `/api/v1/orgs/${A}/spec-projects/${p.id}/home`))).needsAttention.questionSets
    const late = await sent(p, [change, free], [P.viewer, P.ed], { title: 'Later', dueOn: dayFrom(9) })
    const soon = await sent(p, [change], [P.viewer], { title: 'Soon', dueOn: dayFrom(2) })
    // a draft, and a set of another project
    await create(p, { title: 'Not sent', questions: [change], people: [{ userId: P.viewer.userId }] })
    await sent(await aProject(), [change], [P.viewer], { title: 'Elsewhere' })
    expect(await waits(P.viewer)).toEqual({ count: 2, items: [{ setId: soon.id, title: 'Soon', waiting: 1, dueOn: dayFrom(2) }, { setId: late.id, title: 'Later', waiting: 2, dueOn: dayFrom(9) }] })
    expect((await waits(P.ed)).items.map((s) => s.title)).toEqual(['Later'])
    expect(await waits(P.lead)).toEqual({ count: 0, items: [] })
    await says(P.viewer, late.id, { answer: 'unknown' })
    await says(P.viewer, soon.id, { answer: 'given', chosen: [0] })
    expect(await waits(P.viewer)).toEqual({ count: 1, items: [{ setId: late.id, title: 'Later', waiting: 1, dueOn: dayFrom(9) }] })
    ok(await call(P.lead, 'POST', setsUrl(p, `/${late.id}/close`)))
    expect((await waits(P.viewer)).count).toBe(0)
    const again = await sent(p, [change], [P.viewer], { title: 'Taken out' })
    ok(await call(P.lead, 'DELETE', setsUrl(p, `/${again.id}/people/${again.asks[0]!.id}`)))
    expect((await waits(P.viewer)).count).toBe(0)
    const off = await sent(p, [change], [P.viewer], { title: 'Off' })
    expect((await waits(P.viewer)).items.map((s) => s.setId)).toEqual([off.id])
    // RPL-9: nobody answers while the project can only be read, so nothing waits
    const open = await switchOff(w.t.admin, A, p.id)
    expect((await waits(P.viewer)).count).toBe(0)
    await open()
    expect((await waits(P.viewer)).count).toBe(1)
    await flip(false)
    expect((await waits(P.viewer)).count).toBe(0)
    await flip(true)
  })

  test('open pages hear of a change, and the list names the requirements documents with their spec', async () => {
    const p = await aProject()
    const heard = async () => ((await w.t.admin`select 1 from spec_activity where org_id = ${A} and project_id = ${p.id} and event_type = 'question_set.changed'`) as unknown[]).length
    const set = await create(p, { questions: [change], people: [{ userId: people[0]!.userId }], dueOn: dayFrom(3) })
    const before = await heard()
    ok(await send(p, [set]))
    expect(await heard()).toBeGreaterThan(before)
    const { documents } = await list(p)
    expect(documents).toEqual([{ id: p.documentId, title: expect.any(String), specSlug: expect.stringMatching(/^orders-/) }])
    expect((await merged(p)).documents).toEqual(documents)
  })
})

describe('somebody with a role on a part of the project only (SGN-7)', () => {
  test('answers what they are asked, which counts for all of the project, and is shown nothing else of the questions', async () => {
    const p = await aProject()
    const sue = await member('sue', 'Sue Supplier')
    const part = await inA((tx) => createProjectDoc(tx, sctx, { userId: P.owner.userId, source: 'person' }, p.id, { kind: 'feature', name: 'shipping', title: 'Shipping' }))
    ok(await call(P.owner, 'PUT', `/api/v1/orgs/${A}/spec-projects/${p.id}/area-members/${sue.userId}`, { role: 'editor', documentIds: [part.id] }))
    const other = await sent(p, [days], [people[0]!], { title: 'Not hers' })
    const set = await sent(p, [change, free], [people[0]!, sue], { title: 'Hers too' })
    const home = async () => ProjectHome.parse(ok(await call(sue, 'GET', `/api/v1/orgs/${A}/spec-projects/${p.id}/home`))).needsAttention.questionSets
    expect(await home()).toEqual({ count: 1, items: [{ setId: set.id, title: 'Hers too', waiting: 2, dueOn: dayFrom(7) }] })
    expect((await told(sue, 'specs.question_set.sent')).at(-1)).toMatchObject({ setId: set.id, count: 2 })
    expect(await mine(sue, other.id)).toBe(404)
    // the pages of the project's questions are closed to her, as to anybody without a role
    for (const url of [setsUrl(p), setsUrl(p, `/${set.id}`), answersUrl(p)]) expect((await call(sue, 'GET', url)).status).toBe(404)

    // she is not told what the other said, and is not the last to answer because she cannot see who else is asked
    await says(sue, set.id, { answer: 'given', chosen: [1] })
    await says(sue, set.id, { answer: 'given', words: 'It goes back.' }, 1)
    expect(await told(P.lead, 'specs.question_set.done').then((n) => n.some((x) => x.setId === set.id))).toBe(false)
    await says(people[0]!, set.id, { answer: 'given', chosen: [0] })
    // her answer again, now that it differs from another one: the point is made in what follows from her request
    await says(sue, set.id, { answer: 'given', chosen: [2] })
    const [differs] = (await merged(p)).items.filter((q) => q.text === CHANGE)
    expect([differs!.verdict, differs!.outcome?.kind, differs!.answers.map((a) => a.personName).sort()]).toEqual(['differ', 'open_point', ['Dispatch Person', 'Sue Supplier']])
    await says(sue, set.id, { answer: 'passed', to: people[1]!.userId }, 1)
    expect((await mySet(people[1]!, set.id)).items.map((q) => q.text)).toEqual([free.text!])

    // and the database shows her no more, whatever a query forgets
    const seen = (who: Person) =>
      w.t.db.withOrg(
        A,
        async (tx) => {
          const [row] = await tx.named('test.question_sets.seen')<{ sets: string[]; questions: number; people: string[]; asks: number; outcomes: number }>`
            select (select coalesce(array_agg(s.title order by s.title), '{}') from question_sets s where s.project_id = ${p.id}) as sets,
              (select count(*)::int from question_set_questions q join question_sets s on s.id = q.set_id where s.project_id = ${p.id}) as questions,
              (select coalesce(array_agg(x.user_id::text order by x.created_at, x.id), '{}') from question_set_people x join question_sets s on s.id = x.set_id where s.project_id = ${p.id}) as people,
              (select count(*)::int from question_asks a join question_sets s on s.id = a.set_id where s.project_id = ${p.id}) as asks,
              (select count(*)::int from question_outcomes o where o.project_id = ${p.id}) as outcomes`
          return row
        },
        { userId: who.userId },
      )
    expect(await seen(sue)).toEqual({ sets: ['Hers too'], questions: 2, people: [sue.userId], asks: 2, outcomes: 0 })
    expect(await seen(P.lead)).toMatchObject({ sets: ['Hers too', 'Not hers'], questions: 3, asks: 6, outcomes: 2 })
    ok(await call(P.lead, 'DELETE', setsUrl(p, `/${set.id}/people/${set.asks.find((a) => a.name === 'Sue Supplier')!.id}`)))
    expect(await seen(sue)).toMatchObject({ sets: [] })
  })
})

describe('who may do what', () => {
  test('editors write, send and read the answers; everybody else of the project does not, nor another organisation', async () => {
    const p = await aProject()
    const set = await sent(p, [change], [people[0]!], {}, P.ed)
    const q = (await merged(p)).items[0]!
    const calls: Array<[string, string, unknown?]> = [
      ['GET', setsUrl(p)],
      ['POST', setsUrl(p), { title: 'x' }],
      ['POST', setsUrl(p, '/send'), { sets: [{ id: set.id, updatedAt: set.updatedAt }] }],
      ['GET', setsUrl(p, `/${set.id}`)],
      ['PUT', setsUrl(p, `/${set.id}`), { title: 'x', updatedAt: set.updatedAt }],
      ['DELETE', setsUrl(p, `/${set.id}`)],
      ['POST', setsUrl(p, `/${set.id}/close`)],
      ['PUT', setsUrl(p, `/${set.id}/until`), { dueOn: dayFrom(4) }],
      ['POST', setsUrl(p, `/${set.id}/people`), { userId: people[1]!.userId }],
      ['DELETE', setsUrl(p, `/${set.id}/people/${set.asks[0]!.id}`)],
      ['POST', setsUrl(p, `/${set.id}/people/${set.asks[0]!.id}/reminders`)],
      ['GET', answersUrl(p)],
      ['POST', answersUrl(p, '/outcomes'), { key: q.key, answersKey: q.answersKey, outcome: { kind: 'settled', note: 'x' } }],
    ]
    for (const [method, url, body] of calls) {
      const statuses = []
      for (const who of [P.com, P.viewer, people[3]!, P.outsider, null]) statuses.push((await call(who, method, url, body)).status)
      expect({ method, url, statuses }).toEqual({ method, url, statuses: [403, 403, 404, 404, 401] })
    }
    expect((await get(p, set.id)).state).toBe('open')
  })

  test('switched off, every route says so; what was asked stays', async () => {
    const p = await aProject()
    const set = await sent(p, [change], [people[0]!])
    const ask = (await mySet(people[0]!, set.id)).items[0]!.askId
    await flip(false)
    try {
      for (const [who, method, url, body] of [
        [P.ed, 'GET', setsUrl(p), undefined],
        [P.ed, 'POST', setsUrl(p), { title: 'x' }],
        [people[0]!, 'GET', `/api/v1/orgs/${A}/question-sets/${set.id}/mine`, undefined],
        [people[0]!, 'PUT', `/api/v1/orgs/${A}/question-asks/${ask}`, { answer: 'unknown' }],
      ] as const) {
        expect(errorOf(await call(who, method, url, body))).toMatchObject({ status: 403, code: 'feature_disabled' })
      }
    } finally {
      await flip(true)
    }
    await says(people[0]!, set.id, { answer: 'given', chosen: [1] })
  })

  test('no record or notification has a word of a question, an answer, an address or a name', async () => {
    const p = await aProject()
    const dana = await outsidePerson('Dana Words')
    const secret = 'Xylophon'
    const set = await sent(p, [{ kind: 'text', text: `${secret} question` }], [people[0]!, dana.email], { title: `${secret} title`, intro: `${secret} intro`, forRole: `${secret} role` })
    await says(people[0]!, set.id, { answer: 'given', words: `${secret} words`, note: `${secret} note` })
    ok(await call(P.lead, 'POST', setsUrl(p, `/${set.id}/close`)))
    const q = (await merged(p)).items[0]!
    ok(await settle(p, q, { kind: 'settled', note: `${secret} why` }))
    const rows = (await w.t.admin`
      select details::text as text from audit_events where org_id = ${A} and details->>'project_id' = ${p.id}
      union all select data::text from spec_activity where org_id = ${A} and project_id = ${p.id}
      union all select payload::text from notifications where org_id = ${A} and type like 'specs.question_set.%'`) as Array<{ text: string }>
    expect(rows.length).toBeGreaterThan(5)
    for (const { text } of rows) {
      expect(text).not.toContain(secret)
      expect(text).not.toContain(dana.email)
    }
  })
})
