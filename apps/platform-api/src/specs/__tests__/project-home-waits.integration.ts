/**
 * SHL-3 on PostgreSQL: "Waits for you" of a project's home. One of each kind for one person: the order, the word on
 * the button, and that the list has exactly the things of the twelve lists of `needsAttention`, of the differences and of the chats that
 * wait for an answer, for seven people; who gets what (a Viewer, a guest, somebody with a part of the project, a deputy, another organisation); "Not today" at
 * 23:59 and 00:01 in two time zones; who did it when somebody was faster; 300 entries in pages; a kind that cannot be read; and the
 * time of the home. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { PROJECT_HOME_LIMITS, PROJECT_WAIT_KINDS, PROJECT_WAIT_WEIGHTS, ProjectHome, ProjectWaitList, ProjectWaitState, PutOffResult, type ProjectWait, type ProjectWaitKind, type ProjectWaits } from '@nexgile/platform-client'
import { guestRows } from '../../../test/helpers/guests.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { aBlockedItem, aCall, aChatQuestion, aComment, aDifference, aLateItem, aLongRun, aMessage, anApproval, anOldSystem, anOpenPoint, aPastReading, aSkillProposal, aSuggestion, aWrittenPage, aWrongCode, aWrongRule, dayAt, IN_ORDER, oneOfEach, type WaitsFor } from '../home-waits/__tests__/world.ts'
import { createProjectDoc } from '../project-docs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'
import { seedLargeProject } from '../work-items/seed-large.ts'

setDefaultTimeout(60_000)

const MINUTE = 60_000
const DAY = 86_400_000

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'mia' | 'commenter' | 'viewer' | 'stranger' | 'outsider', Person>

/** One of each kind waits. */
const ALL = IN_ORDER.length

const flag = async (key: string, on: boolean) => {
  await changeFlag(w.t.db, key, () => (on ? { enabled: true, percent: 100 } : { enabled: false }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `SHL-3 test: ${key}` })
  await w.deps.flags.refresh()
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'waits')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  for (const who of ['mia', 'commenter', 'stranger'] as const) {
    P[who] = await w.signIn(uniqueEmail(who))
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxDocumentsPerProject: 5000 }, now: () => w.clock.now }
  await flag('specs.full_depth', true)
}, 120_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

// each test has its own minute, which the limits on calls count in
beforeEach(() => {
  w.clock.now += 61_000
})

const by = () => ({ userId: P.owner.userId, source: 'person' as const })
const inA = <T>(fn: Parameters<OrgsWorld['t']['db']['withOrg']>[1]) => w.t.db.withOrg(A, fn, { userId: P.owner.userId }) as Promise<T>
const at = (projectId: string, rest = '') => `/api/v1/orgs/${A}/spec-projects/${projectId}${rest}`
const ok = async (call: Promise<{ status: number; body: any }>, status = 200) => {
  const res = await call
  expect([res.status, res.body?.error?.code]).toEqual([status, undefined])
  return res.body
}

let keys = 0
async function newProject(): Promise<string> {
  const key = `WT${(++keys).toString(36).toUpperCase().padStart(2, '0')}`
  return inA(async (tx) => {
    const project = await createProject(tx, sctx, by(), { name: `Waits ${key}`, key, visibility: 'private' })
    for (const [who, role] of [['admin', 'admin'], ['editor', 'editor'], ['mia', 'editor'], ['commenter', 'commenter'], ['viewer', 'viewer']] as const) await putMember(tx, sctx, by(), project.id, P[who].userId, role)
    return project.id
  })
}
const forMia = (projectId: string): WaitsFor => ({ orgId: A, projectId, person: P.mia.userId, other: P.owner.userId, now: w.clock.now })
const newSpec = (projectId: string, name: string) =>
  inA<{ id: string; slug: string; docs: Record<string, string> }>(async (tx) => {
    const made = await createSpec(tx, sctx, by(), projectId, { name, type: 'feature', flow: 'requirements-first' } as never)
    return { id: made.spec.id, slug: made.spec.slug, docs: Object.fromEntries(made.documents.map((d) => [d.kind, d.id])) }
  })

const homeOf = async (who: Person, projectId: string) => ProjectHome.parse(await ok(w.call(who, 'GET', at(projectId, '/home'))))
async function waitsOf(who: Person, projectId: string): Promise<ProjectWaits> {
  const { waits } = await homeOf(who, projectId)
  expect(waits).toBeDefined()
  return waits!
}
const listOf = async (who: Person, projectId: string, query = '') => ProjectWaitList.parse(await ok(w.call(who, 'GET', at(projectId, `/waits${query}`))))
/** The whole list, in pages of `limit`. */
async function allOf(who: Person, projectId: string, limit = 100, query = ''): Promise<ProjectWait[]> {
  const items: ProjectWait[] = []
  for (let cursor: string | null = ''; cursor !== null; ) {
    const page: ProjectWaitList = await listOf(who, projectId, `?limit=${limit}${query}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
    items.push(...page.items)
    cursor = page.nextCursor
  }
  return items
}
const stateOf = async (who: Person, projectId: string, entry: string) => ProjectWaitState.parse(await ok(w.call(who, 'GET', at(projectId, `/waits/${entry.replace(':', '/')}`))))
const putOff = (who: Person, projectId: string, entry: string, body: unknown = { putOff: true, timeZone: 'UTC' }) => w.call(who, 'PUT', at(projectId, `/waits/${entry.replace(':', '/')}/put-off`), body)
async function changeItem(who: Person, id: string, change: Record<string, unknown>): Promise<void> {
  const url = `/api/v1/orgs/${A}/work-items/${id}`
  await ok(w.call(who, 'PATCH', url, { version: (await ok(w.call(who, 'GET', url))).version, ...change }))
}
const ids = (list: ReadonlyArray<{ id: string }>) => list.map((i) => i.id)
const kindsOf = (list: readonly ProjectWait[]) => list.map((i) => i.kind)

describe('the list', () => {
  test('one of each kind: the heaviest first, five on the home, each with its word; the whole list has the counts by kind', async () => {
    const p = await newProject()
    expect(await waitsOf(P.mia, p)).toEqual({ total: 0, items: [], putOff: 0, missing: [] })
    const made = await oneOfEach(w.t.admin, forMia(p))
    const waits = await waitsOf(P.mia, p)
    expect([waits.total, waits.putOff, waits.missing]).toEqual([ALL, 0, []])
    expect(ids(waits.items)).toEqual(IN_ORDER.slice(0, 5).map((kind) => `${kind}:${made[kind]}`))
    const list = await listOf(P.mia, p)
    expect(ids(list.items)).toEqual(IN_ORDER.map((kind) => `${kind}:${made[kind]}`))
    expect(list).toMatchObject({ total: ALL, putOff: 0, nextCursor: null, missing: [], counts: PROJECT_WAIT_KINDS.map((kind) => ({ kind, count: 1 })) })
    expect(list.items.map((i) => [i.kind, i.weight, i.action])).toEqual([
      ['urgent_fix', 'urgent', 'settle'],
      ['late_items', 'urgent', 'finish'],
      ['contract_clause', 'stops_others', 'read'],
      ['restricted_text', 'stops_others', 'decide'],
      ['expert_question', 'stops_others', 'answer'],
      ['sent_page', 'stops_others', 'read'],
      ['rule_check', 'stops_others', 'answer'],
      ['rule_sample', 'stops_others', 'answer'],
      ['question_set', 'stops_others', 'answer'],
      ['automation_call', 'stops_others', 'decide'],
      ['blocked_item', 'stops_others', 'unblock'],
      ['comment', 'stops_others', 'answer'],
      ['approval', 'stops_others', 'review'],
      ['open_point', 'stops_others', 'decide'],
      ['refused_feedback', 'stops_others', 'decide'],
      ['wrong_code', 'differs', 'begin'],
      ['difference', 'differs', 'decide'],
      ['reworded_item', 'differs', 'read'],
      ['long_run', 'unfinished', 'read'],
      ['chat_question', 'unfinished', 'answer'],
      ['page_alert', 'unfinished', 'draft_tests'],
      ['old_system', 'unfinished', 'go_on'],
      ['status_proposal', 'proposed', 'review'],
      ['suggestion', 'proposed', 'review'],
      ['meeting', 'proposed', 'review'],
      ['skill_proposal', 'proposed', 'read'],
      ['proposed_point', 'proposed', 'review'],
      ['written_page', 'proposed', 'read'],
      ['past_work', 'proposed', 'read'],
    ])
    const of = Object.fromEntries(list.items.map((i) => [i.kind, i])) as { [K in ProjectWaitKind]: Extract<ProjectWait, { kind: K }> }
    expect(of.approval).toMatchObject({ title: 'Pay by card', phase: 'requirements', byAgent: false, standsInFor: null, comments: { open: 0, settled: 0 }, document: { kind: 'requirements', specName: 'Pay by card' } })
    expect(of.approval.person?.name).toEqual(expect.any(String))
    expect(of.comment).toMatchObject({ title: 'How long does the basket stay?', quote: 'the basket', finding: null, threadId: made.comment, document: { specName: 'The basket' } })
    expect(of.blocked_item).toMatchObject({ title: 'Send the receipt', reason: 'The bank has not answered.', key: expect.stringMatching(/^WT\w+-\d+$/), dueOn: null })
    expect(of.automation_call).toMatchObject({ tool: 'triage_feedback', about: null, test: false, byAgent: true, title: expect.stringContaining('Read what people say') })
    expect(of.late_items).toMatchObject({ title: 'Print the receipt', key: expect.stringMatching(/^WT\w+-\d+$/), waiting: 1, dueOn: dayAt(w.clock.now, -1), byAgent: false, person: null, since: `${dayAt(w.clock.now, 0)}T00:00:00.000Z` })
    expect(of.urgent_fix).toMatchObject({ title: 'The server was down', dueOn: dayAt(w.clock.now, -2), fixId: made.urgent_fix, key: null })
    expect(of.contract_clause).toMatchObject({ title: 'The shop hands over its data.', number: '2.4', dueOn: dayAt(w.clock.now, 13), delivery: 'not_started' })
    expect(of.reworded_item).toMatchObject({ title: 'Keep the basket for thirty days', key: expect.stringMatching(/^WT\w+-\d+$/), criteria: ['1.1'], count: 1, dueOn: null, person: null, byAgent: false })
    expect(of.question_set).toMatchObject({ title: 'Before we build the basket', waiting: 1, setId: made.question_set })
    expect([of.sent_page.waiting, of.sent_page.person]).toEqual([1, { name: expect.any(String) }])
    expect(of.written_page).toMatchObject({ title: 'The shelves of the shop', chatId: made.written_page, waiting: 1, byAgent: true, person: null })
    expect([of.rule_check.waiting, of.expert_question.waiting, of.expert_question.toRead, of.restricted_text.waiting]).toEqual([1, 2, 0, 1])
    expect(of.rule_sample).toMatchObject({ title: 'The old till', systemId: made.old_system, waiting: 3, byAgent: false, person: { name: expect.any(String) } })
    expect(of.difference).toMatchObject({ title: 'How long is a basket kept?', sides: [{ kind: 'requirement', value: '30 days' }, { kind: 'code', value: '90 days' }], document: { kind: 'requirements' }, anchor: '1.1', threadId: null })
    expect(of.wrong_code).toMatchObject({ title: 'The basket is emptied after 90 days', key: expect.stringMatching(/^WT\w+-\d+$/), place: 'item', isMine: true, byAgent: false, dueOn: null, person: { name: expect.any(String) } })
    expect(of.open_point).toMatchObject({ title: 'Is a basket kept for 30 or for 90 days?', pointKind: 'contradiction', number: 2, dueOn: null, byAgent: false, standsInFor: null, person: { name: expect.any(String) } })
    expect(of.proposed_point).toMatchObject({ title: 'Who may empty a basket?', waiting: 1, number: 1, byAgent: true, person: null })
    expect(of.refused_feedback).toMatchObject({ title: expect.stringMatching(/^The shop \d+$/), from: 'https://shop.example', senderId: made.refused_feedback, byAgent: false, person: null })
    expect(of.chat_question).toMatchObject({ title: 'A basket on every device', chatId: made.chat_question, waiting: 2, byAgent: true, person: null })
    expect(of.page_alert).toMatchObject({ title: null, person: null, byAgent: false, alert: 'untested', count: 2, document: { kind: 'requirements', specName: 'Count the stock' } })
    expect(of.long_run).toMatchObject({ title: null, runId: made.long_run, needs: 'pages', waiting: 1, byAgent: true, person: null })
    expect(of.past_work).toMatchObject({ title: null, needs: 'items', byAgent: true, person: null })
    expect(of.old_system).toMatchObject({ title: 'The old till', systemId: made.old_system, step: 'read', person: null, byAgent: false })
    expect(of.suggestion).toMatchObject({ title: 'The basket', pending: 1, byAgent: true, document: { kind: 'design' } })
    expect(of.meeting).toMatchObject({ title: expect.stringMatching(/^Weekly \d+$/), waiting: 1, fileId: expect.any(String), byAgent: true, person: null })
    expect(of.status_proposal).toMatchObject({ title: 'Keep the basket', verdict: 'done', proposalId: made.status_proposal })
    expect(of.skill_proposal).toMatchObject({ title: 'Write requirements', change: 'change_skill', saw: 'People asked for the case that it fails.', seen: [{ kind: 'chat', places: 8, of: 11 }, { kind: 'rating', places: 2, of: 5 }], byAgent: true, person: null, proposalId: made.skill_proposal })
  })

  test('nothing of the twelve lists is lost, and nothing is there twice: seven people get the same things in both', async () => {
    const p = await newProject()
    const other = await newProject()
    await oneOfEach(w.t.admin, forMia(p))
    await oneOfEach(w.t.admin, { ...forMia(p), person: P.owner.userId, other: P.editor.userId })
    await oneOfEach(w.t.admin, { ...forMia(p), person: P.commenter.userId, other: P.editor.userId })
    await oneOfEach(w.t.admin, forMia(other))
    const spec = await newSpec(p, 'Two in one document')
    for (const minutes of [3, 2, 1]) await aComment(w.t.admin, forMia(p), spec.docs.requirements!, { at: new Date(w.clock.now - minutes * MINUTE), mentions: [P.mia.userId, P.viewer.userId] })
    const guest = await w.signIn(uniqueEmail('gina', 'partner.test'))
    await guestRows(w.t.admin, { orgId: A, projectId: p, by: P.owner.userId, userId: guest.userId, email: guest.email, role: 'editor', now: w.clock.now })
    for (const [name, who] of Object.entries({ owner: P.owner, admin: P.admin, editor: P.editor, mia: P.mia, commenter: P.commenter, viewer: P.viewer, guest })) {
      const { needsAttention: old, waits } = await homeOf(who, p)
      const list = await allOf(who, p, 7)
      const idsOf = (kind: ProjectWaitKind) => list.flatMap((i) => (i.kind === kind ? [i.id.slice(kind.length + 1)] : [])).toSorted()
      const same = (kind: ProjectWaitKind, before: string[]) => expect([name, kind, idsOf(kind)]).toEqual([name, kind, before.toSorted()])
      same('approval', old.approvals.items.map((i) => i.requestId))
      same('suggestion', old.suggestions.items.map((i) => i.documentId))
      same('status_proposal', old.statusProposals.items.map((i) => i.proposalId))
      same('blocked_item', old.blockedItems.items.map((i) => i.workItemId))
      same('automation_call', old.automationCalls.items.map((i) => i.callId))
      same('urgent_fix', old.urgentFixes.items.map((i) => i.fixId))
      // as many as the list of the work shows behind the line, for who may change it
      const late = await w.call(who, 'GET', at(p, '/work-items?status=backlog,ready,in_progress,in_review&assignee=me&due=overdue'))
      const lateOnes = late.status === 200 && !['commenter', 'viewer'].includes(name) ? late.body.items.length : 0
      expect([name, list.flatMap((i) => (i.kind === 'late_items' ? [i.waiting] : []))]).toEqual([name, lateOnes ? [lateOnes] : []])
      same('contract_clause', old.contractClauses.items.map((i) => i.demandId))
      same('question_set', old.questionSets.items.map((i) => i.setId))
      const comments = list.filter((i) => i.kind === 'comment')
      expect([name, comments.length]).toEqual([name, old.comments.items.reduce((sum, i) => sum + i.threads, 0)])
      expect([name, [...new Set(comments.map((i) => i.document.documentId))].toSorted()]).toEqual([name, old.comments.items.map((i) => i.documentId).toSorted()])
      for (const [kind, before] of [['rule_check', old.ruleChecks], ['expert_question', old.expertQuestions], ['restricted_text', old.restrictedTexts]] as const) {
        const now = list.flatMap((i) => (i.kind === kind && 'waiting' in i ? [i.waiting] : []))
        expect([name, kind, now]).toEqual([name, kind, before.items.map((i) => i.waiting)])
      }
      const mine = await w.call(who, 'GET', at(p, '/differences?mine=true&limit=50'))
      const learned = await w.call(who, 'GET', at(p, '/skill-proposals?state=waits'))
      same('skill_proposal', learned.status === 200 ? learned.body.items.flatMap((l: { id: string; canAccept: boolean }) => (l.canAccept ? [l.id] : [])) : [])
      const chats = await ok(w.call(who, 'GET', at(p, '/agent-chats')))
      same('chat_question', chats.items.flatMap((c: { id: string; needsInput: boolean }) => (c.needsInput ? [c.id] : [])))
      const points = async (query: string) => ((await w.call(who, 'GET', at(p, `/open-points?${query}`))).body.items ?? []) as Array<{ id: string; createdBy: string | null }>
      same('open_point', name === 'viewer' ? [] : (await points('state=open&owner=me')).map((i) => i.id))
      const proposed = ['commenter', 'viewer'].includes(name) ? 0 : (await points('state=proposed')).filter((i) => i.createdBy === who.userId).length
      expect([name, list.flatMap((i) => (i.kind === 'proposed_point' ? [i.waiting] : []))]).toEqual([name, proposed ? [proposed] : []])
      // for who may allow the address; the project's list of senders has the same for everybody who sees it
      const senders = await w.call(who, 'GET', at(p, '/feedback-senders'))
      same('refused_feedback', ['commenter', 'viewer', 'guest'].includes(name) ? [] : senders.body.senders.flatMap((s: { id: string; refusedFrom: string | null }) => (s.refusedFrom ? [s.id] : [])))
      same('difference', mine.status === 200 ? mine.body.items.map((d: { id: string }) => d.id) : [])
      expect([name, new Set(ids(list)).size, waits!.total]).toEqual([name, list.length, list.length])
      expect(ids(waits!.items)).toEqual(ids(list).slice(0, 5))
    }
    expect(kindsOf(await allOf(P.viewer, p))).toEqual(['comment', 'comment', 'comment'])
    // nothing waits for a person whom nothing asks, and the other project has its own
    expect((await allOf(P.mia, other)).length).toBe(ALL)
  })

  test('of the same weight the one that waits longest is first; two for one document are two; a flag of the agent is no question, an item that is late is urgent', async () => {
    const p = await newProject()
    const o = forMia(p)
    const spec = await newSpec(p, 'Order')
    const ago = (minutes: number) => new Date(w.clock.now - minutes * MINUTE)
    const young = await aComment(w.t.admin, o, spec.docs.requirements!, { at: ago(5) })
    const old = await aComment(w.t.admin, o, spec.docs.requirements!, { at: ago(50), body: '> quoted\n\n**Which** [bank](https://bank.test)?' })
    const finding = await aComment(w.t.admin, o, spec.docs.design!, { at: ago(500), kind: 'contradicts', source: 'agent', body: 'Says 90 days, the requirement says 30.' })
    const byHand = await aComment(w.t.admin, o, spec.docs.design!, { at: ago(20), kind: 'unclear' })
    const waiting = await aBlockedItem(w.t.admin, o, { at: ago(30) })
    const late = await aBlockedItem(w.t.admin, o, { at: ago(1), dueOn: dayAt(w.clock.now, -1) })
    const today = await aBlockedItem(w.t.admin, o, { at: ago(40), dueOn: dayAt(w.clock.now, 0) })
    const urgent = await aBlockedItem(w.t.admin, o, { at: ago(2), priority: 'urgent' })
    const lastDay = await aCall(w.t.admin, o, { at: ago(3), expiresAt: new Date(w.clock.now + 23 * 3_600_000) })
    const between = await aDifference(w.t.admin, o, { requirement: spec.docs.requirements!, design: spec.docs.design! }, { at: ago(600) })
    const list = await allOf(P.mia, p, 4)
    expect(ids(list)).toEqual([
      `automation_call:${lastDay}`, `blocked_item:${urgent}`, `blocked_item:${late}`,
      `comment:${old}`, `blocked_item:${today}`, `blocked_item:${waiting}`, `comment:${byHand}`, `comment:${young}`,
      `difference:${between}`, `comment:${finding}`,
    ])
    expect(list.find((i) => i.id === `comment:${old}`)?.title).toBe('Which bank?')
    expect(list.find((i) => i.id === `comment:${finding}`)).toMatchObject({ weight: 'differs', action: 'settle', finding: 'contradicts', byAgent: true })
    expect(list.find((i) => i.id === `difference:${between}`)).toMatchObject({ action: 'settle', sides: [{ value: '30 days' }, { value: '90 days' }] })
    const places = list.map((i) => PROJECT_WAIT_WEIGHTS.indexOf(i.weight))
    expect(places).toEqual(places.toSorted((a, b) => a - b))
  })

  test('SWI-2: a call of an automation says which message or page started its run, so that three of one automation can be told apart; nothing that is gone or stands in another project', async () => {
    const p = await newProject()
    const other = await newProject()
    const o = forMia(p)
    const spec = await newSpec(p, 'The basket')
    const [phone, tablet] = [await aMessage(w.t.admin, o, { number: 1, title: 'My list is gone on the phone' }), await aMessage(w.t.admin, o, { number: 2, title: 'The list on the tablet is empty' })]
    const elsewhere = await aMessage(w.t.admin, { orgId: o.orgId, projectId: other }, { number: 1, title: 'Of another project' })
    const of = (summary: Record<string, unknown>) => aCall(w.t.admin, o, { summary })
    const made = {
      phone: await of({ type: 'feedback_created', objectType: 'feedback_item', objectId: phone, feedback: 'FB-1' }),
      tablet: await of({ type: 'feedback_created', objectType: 'feedback_item', objectId: tablet, feedback: 'FB-2' }),
      page: await of({ type: 'document_edited', documentId: spec.docs.requirements!, lastEditAt: '2026-12-03T09:00:00.000Z' }),
      event: await of({ type: 'document_approved', objectType: 'spec_document', objectId: spec.docs.requirements! }),
      gone: await of({ type: 'feedback_created', objectType: 'feedback_item', objectId: Bun.randomUUIDv7(), feedback: 'FB-9' }),
      elsewhere: await of({ type: 'feedback_created', objectType: 'feedback_item', objectId: elsewhere, feedback: 'FB-1' }),
      work: await of({ type: 'work_item_created', objectType: 'work_item', objectId: phone }),
      push: await of({ type: 'code_push', repositoryId: Bun.randomUUIDv7(), commit: 'c0ffee' }),
    }
    const list = await allOf(P.mia, p)
    const about = (call: string) => (list.find((i) => i.id === `automation_call:${call}`) as Extract<ProjectWait, { kind: 'automation_call' }>).about
    const page = { key: null, title: about(made.page)!.title }
    expect(page.title).toBeTruthy()
    expect(Object.fromEntries(Object.entries(made).map(([name, call]) => [name, about(call)]))).toEqual({
      phone: { key: 'FB-1', title: 'My list is gone on the phone' },
      tablet: { key: 'FB-2', title: 'The list on the tablet is empty' },
      page,
      event: page,
      gone: null,
      elsewhere: null,
      work: null,
      push: null,
    })
  })

  test('late work is one line, however much it is: not what is due today, done, canceled, of somebody else or of a deleted spec; what is blocked says it itself', async () => {
    const p = await newProject()
    const o = forMia(p)
    const lateOf = async (who = P.mia) => (await allOf(who, p)).flatMap((i) => (i.kind === 'late_items' ? [[i.title, i.key === null, i.waiting, i.dueOn, i.weight]] : []))
    for (const status of ['done', 'canceled']) await aLateItem(w.t.admin, o, { status })
    await aLateItem(w.t.admin, o, { dueOn: dayAt(w.clock.now, 0) })
    await aLateItem(w.t.admin, o, { dueOn: null })
    const blocked = await aBlockedItem(w.t.admin, o, { dueOn: dayAt(w.clock.now, -1) })
    expect(ids(await allOf(P.mia, p))).toEqual([`blocked_item:${blocked}`])
    const gone = await newSpec(p, 'Taken away')
    const ofGone = await aLateItem(w.t.admin, o, { title: 'Of a deleted spec' })
    await w.t.admin`update work_items set spec_id = ${gone.id} where id in (${ofGone}, ${blocked})`
    await w.t.admin`update specs set deleted_at = now() where id = ${gone.id}`
    // nor is the blocked one of that spec there, whose page nobody can open
    expect(await allOf(P.mia, p)).toEqual([])
    const first = await aLateItem(w.t.admin, o, { title: 'Print the receipt', status: 'backlog', dueOn: dayAt(w.clock.now, -3) })
    expect(await lateOf()).toEqual([['Print the receipt', false, 1, dayAt(w.clock.now, -3), 'urgent']])
    for (const status of ['ready', 'in_review']) await aLateItem(w.t.admin, o, { status })
    await aLateItem(w.t.admin, { ...o, person: P.editor.userId })
    expect([await lateOf(), await lateOf(P.editor)]).toEqual([[[null, true, 3, dayAt(w.clock.now, -3), 'urgent']], [['Print the receipt', false, 1, dayAt(w.clock.now, -1), 'urgent']]])
    // who may not change work items any more is not asked to
    await aLateItem(w.t.admin, { ...o, person: P.viewer.userId })
    expect(await lateOf(P.viewer)).toEqual([])
    // put off until tomorrow it is no line, and comes back with what is late then
    await ok(putOff(P.mia, p, `late_items:${p}`))
    expect([await lateOf(), (await listOf(P.mia, p)).putOff]).toEqual([[], 1])
    await w.t.admin`delete from spec_put_offs where project_id = ${p}`
    await w.t.admin`update work_items set due_date = ${dayAt(w.clock.now, 5)}::date where id = ${first}`
    expect(await lateOf()).toEqual([[null, true, 2, dayAt(w.clock.now, -1), 'urgent']])
    expect(await stateOf(P.mia, p, `late_items:${p}`)).toEqual({ waits: true, done: null })
  })

  test('late is what the day of the reader says, on the home and in the list, as on the page Work; without a time zone it is UTC', async () => {
    const start = w.clock.now
    const evening = Date.parse(`${dayAt(start, 2)}T23:30:00Z`)
    const p = await newProject()
    const o = { ...forMia(p), now: evening }
    await aLateItem(w.t.admin, o, { dueOn: dayAt(evening, 0) })
    await aBlockedItem(w.t.admin, o, { dueOn: dayAt(evening, 0) })
    try {
      w.clock.now = evening
      const signedIn = await w.signIn(P.mia.email)
      const seen = async (tz: string | null) => {
        const query = tz ? `tz=${encodeURIComponent(tz)}` : ''
        const inWork = await ok(w.call(signedIn, 'GET', at(p, `/work-items?assignee=me&due=overdue&${query}`)))
        const home = ProjectHome.parse(await ok(w.call(signedIn, 'GET', at(p, `/home?${query}`)))).waits!.items
        const list = (await listOf(signedIn, p, `?${query}`)).items
        expect([tz, ids(list)]).toEqual([tz, ids(home)])
        const one = ProjectWaitState.parse(await ok(w.call(signedIn, 'GET', at(p, `/waits/late_items/${p}?${query}`))))
        return [inWork.items.length, home.map((i) => `${i.kind} ${i.weight}`), one.waits]
      }
      const [late, notYet] = [[2, ['blocked_item urgent', 'late_items urgent'].toSorted(), true], [0, ['blocked_item stops_others'], false]]
      const sorted = async (tz: string | null) => (await seen(tz)).map((v) => (Array.isArray(v) ? v.toSorted() : v))
      for (const [now, tz, expected] of [
        [evening, null, notYet],
        [evening, 'America/New_York', notYet],
        [evening, 'Asia/Kolkata', late],
        [evening + 60 * MINUTE, null, late],
        [evening + 60 * MINUTE, 'America/New_York', notYet],
      ] as const) {
        w.clock.now = now
        expect([tz, await sorted(tz)]).toEqual([tz, expected])
      }
      for (const path of ['/home', '/waits', `/waits/late_items/${p}`]) expect([path, (await w.call(signedIn, 'GET', at(p, `${path}?tz=Mars/Olympus`))).status]).toEqual([path, 400])
    } finally {
      w.clock.now = start
    }
  })

  test('a blocked item of somebody who may not change work items, after another role for example: they read why, and no button promises more', async () => {
    const p = await newProject()
    const said = async (who: Person) => {
      const id = await aBlockedItem(w.t.admin, { ...forMia(p), person: who.userId })
      return (await allOf(who, p)).flatMap((i) => (i.id === `blocked_item:${id}` ? [`${i.weight} ${i.action}`] : []))
    }
    expect([await said(P.mia), await said(P.commenter), await said(P.viewer)]).toEqual([['stops_others unblock'], ['stops_others read'], ['stops_others read']])
  })

  test('what an agent wrote in the name of the person waits for them too, and their own words do not', async () => {
    const p = await newProject()
    const o = forMia(p)
    const [own, drafted] = [await newSpec(p, 'Typed by Mia'), await newSpec(p, 'Drafted for Mia')]
    await aSuggestion(w.t.admin, o, own.docs.requirements!, { author: P.mia.userId })
    await aSuggestion(w.t.admin, o, drafted.docs.requirements!, { author: P.mia.userId })
    await aSuggestion(w.t.admin, o, drafted.docs.requirements!, { author: P.mia.userId, source: 'agent' })
    const mine = await waitsOf(P.mia, p)
    expect(mine.total).toBe(1)
    expect(mine.items[0]).toMatchObject({ kind: 'suggestion', title: 'Drafted for Mia', pending: 1, byAgent: true })
    // for everybody else who decides, nothing changed
    expect((await waitsOf(P.editor, p)).total).toBe(2)
  })

  test('a question that names nobody waits for who looks after the page, until somebody answers it', async () => {
    const p = await newProject()
    const spec = await newSpec(p, 'Looked after')
    const page = spec.docs.requirements!
    const byMia = { ...forMia(p), other: P.mia.userId, person: P.owner.userId }
    const asked = await aComment(w.t.admin, byMia, page, { body: 'Does this count for a guest too?', mentions: [], at: new Date(w.clock.now - 30 * MINUTE) })
    // not: one that names somebody, what an agent found, and the person's own
    const named = await aComment(w.t.admin, byMia, page, { mentions: [P.editor.userId] })
    await aComment(w.t.admin, byMia, page, { source: 'agent', kind: 'contradicts', mentions: [] })
    const own = await aComment(w.t.admin, { ...byMia, other: P.owner.userId }, page, { mentions: [] })
    const mine = await allOf(P.owner, p)
    expect(ids(mine)).toEqual([`comment:${asked}`])
    expect(mine[0]).toMatchObject({ title: 'Does this count for a guest too?', document: { specName: 'Looked after' } })
    const old = (await homeOf(P.owner, p)).needsAttention.comments
    expect(old.items.map((i) => [i.documentId, i.threadId, i.threads])).toEqual([[page, asked, 1]])
    expect((await ok(w.call(P.owner, 'GET', at(p, '/menu-counts')))).requirements).toBe(1)
    // it is nobody else's
    for (const who of [P.admin, P.mia, P.commenter, P.viewer]) expect(ids(await allOf(who, p))).toEqual([])

    // an answer of an agent leaves it; that of a colleague takes it away
    const answer = (by: string, source: string, minutes: number) => w.t.admin`
      insert into spec_comments (id, org_id, thread_id, author_user_id, source, body, mentions, created_at)
      values (${Bun.randomUUIDv7()}, ${A}, ${asked}, ${by}, ${source}, 'Only with an account.', '{}', ${new Date(w.clock.now - minutes * MINUTE)})`
    await answer(P.editor.userId, 'agent', 20)
    expect(ids(await allOf(P.owner, p))).toEqual([`comment:${asked}`])
    await answer(P.editor.userId, 'person', 10)
    expect(ids(await allOf(P.owner, p))).toEqual([])
    expect(ids(await allOf(P.mia, p))).toEqual([`comment:${asked}`])

    // who gets the page to look after gets its questions with it, and reading one is enough
    const second = await aComment(w.t.admin, byMia, page, { body: 'And on the phone?', mentions: [] })
    expect(ids(await allOf(P.owner, p))).toEqual([`comment:${second}`])
    await w.t.admin`insert into handover_things (id, org_id, project_id, kind, object_id, state, owner_user_id) values (gen_random_uuid(), ${A}, ${p}, 'spec', ${spec.id}, 'kept', ${P.editor.userId})`
    const ofEditor = async () => ids(await allOf(P.editor, p)).toSorted()
    expect(ids(await allOf(P.owner, p))).toEqual([])
    expect(await ofEditor()).toEqual([named, own, second].map((thread) => `comment:${thread}`).toSorted())
    w.clock.now += 5_000
    expect((await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/comment-threads/${second}/read`)).status).toBe(204)
    expect(await ofEditor()).toEqual([named, own].map((thread) => `comment:${thread}`).toSorted())
  })

  test('a chat whose last answer ended with questions waits for its person alone, until they answered, skipped, archived or left it for two weeks', async () => {
    const p = await newProject()
    const o = forMia(p)
    const DAYS = PROJECT_HOME_LIMITS.chatQuestionDays
    const mine = async () => ids(await allOf(P.mia, p)).map((entry) => entry.replace('chat_question:', ''))
    const say = (chat: string, role: 'person' | 'agent', status: string, more: { text?: string; at?: number } = {}) => w.t.admin`
      insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, delivery, queued_at, text, created_at, finished_at)
      values (${Bun.randomUUIDv7()}, ${A}, ${chat}, ${role}, ${status}, ${status === 'queued' ? 'queue' : null}, ${status === 'queued' ? new Date(w.clock.now) : null}, ${more.text ?? 'Thirty days.'}, ${new Date(w.clock.now + (more.at ?? 0))}, ${status === 'streaming' ? null : new Date(w.clock.now + (more.at ?? 0))})`
    const old = await aChatQuestion(w.t.admin, o, { at: new Date(w.clock.now - (DAYS * DAY - MINUTE)), title: '', questions: 1 })
    const chat = await aChatQuestion(w.t.admin, o)
    await aChatQuestion(w.t.admin, o, { at: new Date(w.clock.now - DAYS * DAY - MINUTE), title: 'Forgotten' })
    const other = await aChatQuestion(w.t.admin, { ...o, person: P.editor.userId }, { title: 'Of Eddie' })
    expect(await mine()).toEqual([old, chat])
    expect((await listOf(P.mia, p)).items).toMatchObject([{ title: null, waiting: 1 }, { title: 'A basket on every device', waiting: 2, weight: 'unfinished', action: 'answer', byAgent: true, person: null, dueOn: null }])
    // a chat is its person's own: nobody else has it, not even an Owner, and nobody hears of it
    expect(ids(await allOf(P.editor, p))).toEqual([`chat_question:${other}`])
    expect(ids(await allOf(P.owner, p))).toEqual([])
    expect(await stateOf(P.owner, p, `chat_question:${chat}`)).toEqual({ waits: false, done: null })
    expect((await putOff(P.owner, p, `chat_question:${chat}`)).status).toBe(404)

    // a message that waits until the answer is over is no answer yet; what the person sent is, and so is the agent's next answer
    await say(chat, 'person', 'queued')
    expect(await mine()).toEqual([old, chat])
    await say(chat, 'person', 'done', { at: 1000 })
    expect(await mine()).toEqual([old])
    expect(await stateOf(P.mia, p, `chat_question:${chat}`)).toEqual({ waits: false, done: null })
    await say(chat, 'agent', 'streaming', { at: 2000 })
    expect(await mine()).toEqual([old])

    const [archived, deleted] = [await aChatQuestion(w.t.admin, o, { title: 'Put away' }), await aChatQuestion(w.t.admin, o, { title: 'Deleted' })]
    expect(await mine()).toEqual([old, archived, deleted])
    await ok(w.call(P.mia, 'PATCH', `/api/v1/orgs/${A}/agent-chats/${archived}`, { archived: true }))
    await ok(w.call(P.mia, 'DELETE', `/api/v1/orgs/${A}/agent-chats/${deleted}`), 204)
    expect(await mine()).toEqual([old])
    await ok(w.call(P.mia, 'PATCH', `/api/v1/orgs/${A}/agent-chats/${archived}`, { archived: false }))
    expect(await mine()).toEqual([old, archived])
    expect((await putOff(P.mia, p, `chat_question:${archived}`)).status).toBe(200)
    expect(await mine()).toEqual([old])

    // the agent that goes through this list with the person asks about what is in it: that is no line of its own
    const walk = await aChatQuestion(w.t.admin, o, { title: 'Go through what waits for me' })
    expect(await mine()).toEqual([old, walk])
    await w.t.admin`
      insert into spec_agent_chat_steps (org_id, message_id, position, kind, tool, state, started_seq, ended_seq, started_at, ended_at)
      select org_id, id, 1, 'read', 'read_what_waits', 'done', 1, 2, created_at, finished_at from spec_agent_chat_messages where chat_id = ${walk} and role = 'agent'`
    expect(await mine()).toEqual([old])

    await flag('specs.agent_chat', false)
    try {
      expect(await mine()).toEqual([])
      expect((await waitsOf(P.mia, p)).missing).toEqual([])
    } finally {
      await flag('specs.agent_chat', true)
    }
  })

  test('PAS-2: the work already done waits for the person who had it read, while finished items of it are nobody\'s, or while its reading is paused; nothing without the switch', async () => {
    const p = await newProject()
    const o = forMia(p)
    const mine = async (who = P.mia) => (await allOf(who, p, 100, '&kind=past_work')).map((e) => (e.kind === 'past_work' ? [e.id, e.needs, e.weight, e.action] : []))
    const past = await aPastReading(w.t.admin, o, { items: 3 })
    const items = [[`past_work:${past}`, 'items', 'proposed', 'read']]
    const set = (state: string, pause: string | null = null, at = new Date(w.clock.now)) => w.t.admin`update past_work set state = ${state}, pause = ${pause}, ended_at = ${state === 'done' ? at : null}, updated_at = ${at} where id = ${past}`
    expect((await listOf(P.mia, p)).items).toMatchObject([{ id: `past_work:${past}`, title: null, person: null, byAgent: true, dueOn: null, since: new Date(w.clock.now - MINUTE).toISOString() }])
    // its person alone: not an Owner either
    expect([await mine(), await mine(P.owner)]).toEqual([items, []])
    // while it is read nobody is waited for, nor while it goes on by itself the next day; paused for another reason, somebody has to let it go on
    await set('reading')
    expect(await mine()).toEqual([])
    await set('paused', 'daily_limit')
    expect(await mine()).toEqual([])
    for (const why of ['budget', 'failures', 'agent_unavailable']) {
      await set('paused', why)
      expect([why, await mine()]).toEqual([why, [[`past_work:${past}`, 'go_on', 'unfinished', 'go_on']]])
    }
    // stopped: what was found until then is there
    await set('stopped')
    expect(await mine()).toEqual(items)
    // forgotten after five weeks
    await set('done', null, new Date(w.clock.now - PROJECT_HOME_LIMITS.writtenPageDays * DAY - MINUTE))
    expect(await mine()).toEqual([])
    await set('done')

    // not today, and back
    expect((await putOff(P.mia, p, `past_work:${past}`)).status).toBe(200)
    expect(await mine()).toEqual([])
    expect((await putOff(P.mia, p, `past_work:${past}`, { putOff: false, timeZone: 'UTC' })).status).toBe(200)
    expect(await mine()).toEqual(items)

    // one that somebody took out does not wait; taken over nothing does; taken back they wait again
    const listed = (await ok(w.call(P.mia, 'GET', at(p, '/past-work/items')))).items as Array<{ id: string; version: number }>
    expect(listed.length).toBe(3)
    await ok(w.call(P.mia, 'POST', at(p, '/past-work/corrections'), { change: 'take_out', items: [{ id: listed[0]!.id, version: listed[0]!.version }] }))
    expect(await mine()).toEqual(items)
    expect(await ok(w.call(P.mia, 'POST', at(p, '/past-work/take-over'), { tz: 'UTC' }))).toMatchObject({ items: 2 })
    expect(await mine()).toEqual([])
    expect(await stateOf(P.mia, p, `past_work:${past}`)).toEqual({ waits: false, done: null })

    // who may not make work items any more has nothing to do there; and without the switch the home is what it was before
    await ok(w.call(P.mia, 'POST', at(p, '/past-work/take-back'), {}))
    expect(await mine()).toEqual(items)
    await inA((tx) => putMember(tx, sctx, by(), p, P.mia.userId, 'commenter'))
    expect(await mine()).toEqual([])
    await inA((tx) => putMember(tx, sctx, by(), p, P.mia.userId, 'editor'))
    await flag('specs.full_depth', false)
    try {
      expect(await mine()).toEqual([])
    } finally {
      await flag('specs.full_depth', true)
    }
  })

  test('WLK-1: a long run waits for its person: its tree, a pause that a person ends, and the pages that nobody took over; not that of an old system, and nothing without the switch', async () => {
    const p = await newProject()
    const o = forMia(p)
    const DAYS = PROJECT_HOME_LIMITS.writtenPageDays
    const mine = async (who = P.mia) => (await allOf(who, p, 100, '&kind=long_run')).map((e) => (e.kind === 'long_run' ? [e.runId, e.needs, e.action, e.waiting] : []))
    const tree = await aLongRun(w.t.admin, o)
    expect((await listOf(P.mia, p)).items).toMatchObject([{ id: `long_run:${tree}`, kind: 'long_run', needs: 'tree', weight: 'unfinished', action: 'decide', title: null, byAgent: true, person: null, dueOn: null, since: new Date(w.clock.now - MINUTE).toISOString() }])
    // its person alone: not an Owner either
    expect(await mine(P.owner)).toEqual([])
    // approved: it writes, and nobody is waited for
    await w.t.admin`update recovery_runs set state = 'running', started_by = created_by, started_at = now() where id = ${tree}`
    expect(await mine()).toEqual([])
    expect(await stateOf(P.mia, p, `long_run:${tree}`)).toEqual({ waits: false, done: null })
    // paused: somebody has to let it go on, but not where it goes on by itself the next day
    await w.t.admin`update recovery_runs set state = 'paused', pause = 'failures' where id = ${tree}`
    expect(await mine()).toEqual([[tree, 'go_on', 'go_on', 0]])
    await w.t.admin`update recovery_runs set pause = 'daily_limit' where id = ${tree}`
    expect(await mine()).toEqual([])
    // stopped before it wrote a page: nothing is left to do
    await w.t.admin`update recovery_runs set state = 'stopped', pause = null, ended_at = ${new Date(w.clock.now)} where id = ${tree}`
    expect(await mine()).toEqual([])

    // over, with three pages; one of them is with somebody else, who has it as a page that was sent
    const over = await aLongRun(w.t.admin, o, { state: 'done', pages: 3 })
    expect(await mine()).toEqual([[over, 'pages', 'read', 3]])
    const [{ id: answer }] = (await w.t.admin`select message_id as id from recovery_documents where run_id = ${over} limit 1`) as [{ id: string }]
    const listed = async () => (await ok(w.call(P.mia, 'GET', at(p, `/recovery-runs/${over}/pages`)))).items.filter((page: { state: string }) => page.state === 'waits').length
    expect(await listed()).toBe(3)
    await w.t.admin`insert into page_sends (id, org_id, project_id, message_id, proposal_id, sent_by, sent_to, sent_at) values (${Bun.randomUUIDv7()}, ${A}, ${p}, ${answer}, 'p3', ${P.mia.userId}, ${P.editor.userId}, ${new Date(w.clock.now)})`
    expect(await mine()).toEqual([[over, 'pages', 'read', 2]])
    const [{ chat }] = (await w.t.admin`select chat_id as chat from spec_agent_chat_messages where id = ${answer}`) as [{ chat: string }]
    for (const left of [1, 0]) {
      await ok(w.call(P.mia, 'POST', `/api/v1/orgs/${A}/agent-chats/${chat}/messages/${answer}/apply`, { proposalId: `p${2 - left}` }))
      expect(await mine()).toEqual(left > 0 ? [[over, 'pages', 'read', left]] : [])
    }
    // all of hers are in the project: what stands open in them is next, which is a comment that says what is wrong and nothing else
    const [{ id: made }] = (await w.t.admin`select document_id as id from recovery_documents where run_id = ${over} and document_id is not null limit 1`) as [{ id: string }]
    const thread = async (kind: string | null) => {
      const row = Bun.randomUUIDv7()
      await w.t.admin`insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, kind, created_by, updated_at) values (${row}, ${A}, ${p}, ${made}, '{}'::jsonb, ${kind}, ${P.mia.userId}, ${new Date(w.clock.now)})`
      return row
    }
    await thread(null)
    expect(await mine()).toEqual([])
    const flags = [await thread('missing'), await thread('contradicts')]
    expect(await mine()).toEqual([[over, 'decisions', 'decide', 2]])
    expect(await mine(P.owner)).toEqual([])
    await w.t.admin`update spec_comment_threads set status = 'resolved', resolved_at = now(), resolved_by = ${P.mia.userId} where id = ${flags[0]!}`
    expect(await mine()).toEqual([[over, 'decisions', 'decide', 1]])
    // a page that somebody deleted leaves nothing to decide
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${made}`
    expect(await mine()).toEqual([])
    await w.t.admin`update spec_documents set deleted_at = null where id = ${made}`
    await w.t.admin`update spec_comment_threads set status = 'resolved', resolved_at = now(), resolved_by = ${P.mia.userId} where id = ${flags[1]!}`
    expect(await mine()).toEqual([])
    // an open point that two of its pages rest on is one thing to decide, until it is decided
    const point = Bun.randomUUIDv7()
    await w.t.admin`insert into open_points (id, org_id, project_id, number, kind, state, title, source, created_by) values (${point}, ${A}, ${p}, 1, 'contradiction', 'open', 'Two days or three', 'person', ${P.mia.userId})`
    const pagesOf = (await w.t.admin`select document_id as id from recovery_documents where run_id = ${over} and document_id is not null`) as { id: string }[]
    expect(pagesOf).toHaveLength(2)
    for (const { id } of pagesOf) {
      await w.t.admin`insert into requirement_sources (id, org_id, project_id, document_id, anchor, kind, ref_id, source, created_by, activated_at)
        values (${Bun.randomUUIDv7()}, ${A}, ${p}, ${id}, 'REQ-1', 'open_point', ${point}, 'person', ${P.mia.userId}, now())`
    }
    expect(await mine()).toEqual([[over, 'decisions', 'decide', 1]])
    await w.t.admin`update open_points set state = 'decided', decision = 'Three', decided_at = now(), decided_by = ${P.mia.userId} where id = ${point}`
    expect(await mine()).toEqual([])
    // no flag is open, and the report still has what the documents contradict each other about in a feature: the home says so until somebody decided it there
    await w.t.admin`update recovery_runs set tree_version = 1, started_at = created_at where id = ${over}`
    expect(await mine()).toEqual([])
    const differences = [{ kind: 'contradicts', short: 'two days or three', text: 'brief.md says two days, minutes.md says three' }]
    await w.t.admin`insert into recovery_features (id, org_id, project_id, run_id, position, code, name, sentence, differences, document_id, approved_at)
      values (${Bun.randomUUIDv7()}, ${A}, ${p}, ${over}, 1, 'ROO', 'Room 1', 'A room is booked.', (${{ differences }}::jsonb) -> 'differences', ${made}, now())`
    expect(await mine()).toEqual([[over, 'decisions', 'decide', 1]])
    expect(await mine(P.owner)).toEqual([])
    const { lines } = await ok(w.call(P.mia, 'GET', at(p, `/recovery-runs/${over}/report`)))
    const asks = lines.filter((line: { state: string }) => line.state === 'open')
    expect(asks).toHaveLength(1)
    await ok(w.call(P.mia, 'POST', at(p, `/recovery-runs/${over}/report/decisions`), { line: asks[0].id, seen: asks[0].seen, choice: 'other', text: 'Three days', why: 'The minutes are newer' }))
    expect(await mine()).toEqual([])

    // not today, forgotten after five weeks, of a colleague
    const again = await aLongRun(w.t.admin, o, { state: 'done', pages: 1 })
    await aLongRun(w.t.admin, o, { state: 'done', pages: 1, at: new Date(w.clock.now - DAYS * DAY - MINUTE) })
    const theirs = await aLongRun(w.t.admin, o, { state: 'done', pages: 1, person: P.editor.userId })
    expect([await mine(), await mine(P.editor)]).toEqual([[[again, 'pages', 'read', 1]], [[theirs, 'pages', 'read', 1]]])
    expect((await putOff(P.mia, p, `long_run:${again}`)).status).toBe(200)
    expect(await mine()).toEqual([])
    expect((await putOff(P.mia, p, `long_run:${again}`, { putOff: false, timeZone: 'UTC' })).status).toBe(200)

    // the old system has a line of its own, with the step that is next
    const system = await anOldSystem(w.t.admin, o)
    const [{ repository }] = (await w.t.admin`select repository_id as repository from old_system_repositories where system_id = ${system}`) as [{ repository: string }]
    await aLongRun(w.t.admin, o, { repositories: [repository] })
    expect(await mine()).toEqual([[again, 'pages', 'read', 1]])

    // who may write no page any more has nothing to do there, and without the switch the home is what it was before
    await inA((tx) => putMember(tx, sctx, by(), p, P.mia.userId, 'commenter'))
    expect(await mine()).toEqual([])
    await inA((tx) => putMember(tx, sctx, by(), p, P.mia.userId, 'editor'))
    await flag('specs.full_depth', false)
    try {
      expect(await mine()).toEqual([])
    } finally {
      await flag('specs.full_depth', true)
    }
  })

  test('a chat with pages of the agent waits for its person until none is left that they could take over: as many as Take over lists, without what is no page, what is with somebody else and what a long run wrote', async () => {
    const p = await newProject()
    const o = forMia(p)
    const DAYS = PROJECT_HOME_LIMITS.writtenPageDays
    const mine = async () => (await allOf(P.mia, p, 100, '&kind=written_page')).map((entry) => [entry.id.replace('written_page:', ''), entry.kind === 'written_page' ? entry.waiting : 0])
    const old = await aWrittenPage(w.t.admin, o, { at: new Date(w.clock.now - (DAYS * DAY - MINUTE)), title: '', pages: 2 })
    const chat = await aWrittenPage(w.t.admin, o, { pages: 3 })
    await aWrittenPage(w.t.admin, o, { at: new Date(w.clock.now - DAYS * DAY - MINUTE), title: 'Forgotten' })
    const other = await aWrittenPage(w.t.admin, { ...o, person: P.editor.userId }, { title: 'Of Eddie' })
    expect(await mine()).toEqual([[old, 2], [chat, 3]])
    expect((await listOf(P.mia, p)).items).toMatchObject([{ title: null }, { kind: 'written_page', title: 'The shelves of the shop', weight: 'proposed', action: 'read', byAgent: true, person: null, dueOn: null, since: new Date(w.clock.now - MINUTE).toISOString() }])
    // its person alone: not an Owner either
    expect(ids(await allOf(P.editor, p))).toEqual([`written_page:${other}`])
    expect(ids(await allOf(P.owner, p))).toEqual([])
    expect(await stateOf(P.owner, p, `written_page:${chat}`)).toEqual({ waits: false, done: null })

    // a second answer of the chat: what is no page with its text does not count, nor one that is still being written, nor one that is with somebody else
    const [answer] = (await w.t.admin`select id from spec_agent_chat_messages where chat_id = ${chat}`) as [{ id: string }]
    const card = (id: string, more: Record<string, unknown>) => ({ id, kind: 'document', summary: 'A new page', documentType: 'feature', title: `Page ${id}`, name: `page-${id}`, specType: null, flow: null, scope: null, markdown: '## Overview\n\nWhat it is.\n', applied: null, ...more })
    const cards = [card('p1', { documentType: 'note' }), card('p2', { onePage: true }), card('p3', { documentType: 'spec', change: { id: 'x' } }), card('p4', {})]
    const second = Bun.randomUUIDv7()
    await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, text, proposals, created_at, finished_at) values (${second}, ${A}, ${chat}, 'agent', 'streaming', 'More pages.', ${cards}::jsonb, ${new Date(w.clock.now)}, null)`
    expect(await mine()).toEqual([[old, 2], [chat, 3]])
    await w.t.admin`update spec_agent_chat_messages set status = 'canceled', finished_at = ${new Date(w.clock.now)} where id = ${second}`
    expect(await mine()).toEqual([[old, 2], [chat, 4]])
    await w.t.admin`insert into page_sends (id, org_id, project_id, message_id, proposal_id, sent_by, sent_to, sent_at) values (${Bun.randomUUIDv7()}, ${A}, ${p}, ${second}, 'p4', ${P.mia.userId}, ${P.editor.userId}, ${new Date(w.clock.now)})`
    expect(await mine()).toEqual([[old, 2], [chat, 3]])
    expect((await allOf(P.editor, p)).map((entry) => entry.kind)).toEqual(['sent_page', 'written_page'])

    // taken over one by one, and gone with the last
    const listed = async () => (await ok(w.call(P.mia, 'GET', `/api/v1/orgs/${A}/agent-chats/${chat}/pages?messageId=${answer.id}`))).items.filter((page: { state: string }) => page.state === 'waits').length
    for (const left of [2, 1, 0]) {
      await ok(w.call(P.mia, 'POST', `/api/v1/orgs/${A}/agent-chats/${chat}/messages/${answer.id}/apply`, { proposalId: `p${3 - left}` }))
      expect([left, await listed(), await mine()]).toEqual([left, left, [[old, 2], ...(left > 0 ? [[chat, left]] : [])]])
    }
    expect(await stateOf(P.mia, p, `written_page:${chat}`)).toEqual({ waits: false, done: null })

    // put away, deleted, of a long run (it has a page of its own), and not today
    const [archived, deleted, ofRun] = [await aWrittenPage(w.t.admin, o, { title: 'Put away' }), await aWrittenPage(w.t.admin, o, { title: 'Deleted' }), await aWrittenPage(w.t.admin, o, { title: 'Of a run' })]
    const run = Bun.randomUUIDv7()
    await w.t.admin`insert into recovery_runs (id, org_id, project_id, state, files_per_area, kind, ended_at) values (${run}, ${A}, ${p}, 'done', 10, 'check', now())`
    await w.t.admin`insert into recovery_jobs (id, org_id, project_id, run_id, kind, message_id, chat_id, state, max_cost_usd, cost_usd, lease_until, finished_at)
      select ${Bun.randomUUIDv7()}, ${A}, ${p}, ${run}, 'area', id, chat_id, 'done', 0.01, 0, now(), now() from spec_agent_chat_messages where chat_id = ${ofRun}`
    expect(await mine()).toEqual([[old, 2], [archived, 1], [deleted, 1]])
    await ok(w.call(P.mia, 'PATCH', `/api/v1/orgs/${A}/agent-chats/${archived}`, { archived: true }))
    await ok(w.call(P.mia, 'DELETE', `/api/v1/orgs/${A}/agent-chats/${deleted}`), 204)
    expect(await mine()).toEqual([[old, 2]])
    expect((await putOff(P.mia, p, `written_page:${old}`)).status).toBe(200)
    expect(await mine()).toEqual([])
    expect((await putOff(P.mia, p, `written_page:${old}`, { putOff: false, timeZone: 'UTC' })).status).toBe(200)

    // who may make no page any more has nothing to do there, and without the switch a proposal is what it was before
    await inA((tx) => putMember(tx, sctx, by(), p, P.mia.userId, 'commenter'))
    expect(await mine()).toEqual([])
    await inA((tx) => putMember(tx, sctx, by(), p, P.mia.userId, 'editor'))
    expect(await mine()).toEqual([[old, 2]])
    await flag('specs.full_depth', false)
    try {
      expect(await mine()).toEqual([])
    } finally {
      await flag('specs.full_depth', true)
    }
  })

  test('an open point waits for whoever is to decide it, is urgent once its day is over, and goes when somebody decided it', async () => {
    const p = await newProject()
    const o = forMia(p)
    const ago = (minutes: number) => new Date(w.clock.now - minutes * MINUTE)
    const given = await anOpenPoint(w.t.admin, o, { at: ago(30), dueOn: dayAt(w.clock.now, 0) })
    const taken = await anOpenPoint(w.t.admin, { ...o, other: P.mia.userId }, { at: ago(40), kind: 'assumption', title: 'We keep it for 30 days' })
    const late = await anOpenPoint(w.t.admin, o, { at: ago(5), dueOn: dayAt(w.clock.now, -1), title: 'Who pays the bank?' })
    const ofEditor = await anOpenPoint(w.t.admin, o, { owner: P.editor.userId, title: 'Of Eddie' })
    // a Commenter is asked what they know; a Viewer can say nothing there, though it is theirs
    const ofCommenter = await anOpenPoint(w.t.admin, o, { owner: P.commenter.userId })
    await anOpenPoint(w.t.admin, o, { owner: P.viewer.userId })
    const list = await allOf(P.mia, p, 2)
    expect(ids(list)).toEqual([late, taken, given].map((point) => `open_point:${point}`))
    expect(list).toMatchObject([
      { title: 'Who pays the bank?', weight: 'urgent', action: 'decide', dueOn: dayAt(w.clock.now, -1), person: { name: expect.any(String) }, since: ago(5).toISOString() },
      { title: 'We keep it for 30 days', weight: 'stops_others', pointKind: 'assumption', dueOn: null, person: null },
      { weight: 'stops_others', dueOn: dayAt(w.clock.now, 0), since: ago(30).toISOString() },
    ])
    // a question only as long as nobody wrote what the team goes on with
    expect(list.map((wait) => 'isQuestion' in wait)).toEqual([false, false, false])
    await w.t.admin`update open_points set assumed = null where id = ${taken}`
    expect((await allOf(P.mia, p)).map((wait) => ('isQuestion' in wait ? wait.isQuestion : null))).toEqual([null, true, null])
    expect(ids(await allOf(P.editor, p))).toEqual([`open_point:${ofEditor}`])
    expect(await allOf(P.commenter, p)).toMatchObject([{ id: `open_point:${ofCommenter}`, action: 'answer', weight: 'stops_others' }])
    for (const who of [P.owner, P.viewer]) expect(ids(await allOf(who, p))).toEqual([])
    expect(await stateOf(P.viewer, p, `open_point:${given}`)).toEqual({ waits: false, done: null })

    // once they said it, it waits for an editor and not for them; an editor's own comment leaves it where it is
    const say = async (who: Person, point: string) => {
      const [row] = (await w.t.admin`select number from open_points where id = ${point}`) as Array<{ number: number }>
      expect((await w.call(who, 'POST', at(p, `/open-points/${row!.number}/comments`), { body: 'The bank keeps it for 30 days.' })).status).toBeLessThan(300)
    }
    await say(P.commenter, ofCommenter)
    expect(ids(await allOf(P.commenter, p))).toEqual([])
    await say(P.mia, given)
    expect((await allOf(P.mia, p)).length).toBe(3)

    // it goes to somebody else, and the time that it waits begins again
    const numberOf = async (point: string) => ((await w.t.admin`select number, updated_at as "updatedAt" from open_points where id = ${point}`) as Array<{ number: number; updatedAt: Date }>)[0]!
    const change = async (who: Person, method: string, point: string, rest: string, body: object) => {
      const { number, updatedAt } = await numberOf(point)
      return ok(w.call(who, method, at(p, `/open-points/${number}${rest}`), { ...body, updatedAt: updatedAt.toISOString() }))
    }
    await change(P.mia, 'PATCH', given, '', { ownerId: P.editor.userId })
    expect(ids(await allOf(P.mia, p))).toEqual([late, taken].map((point) => `open_point:${point}`))
    expect(await allOf(P.editor, p)).toMatchObject([{ id: `open_point:${ofEditor}` }, { id: `open_point:${given}`, since: new Date(w.clock.now).toISOString() }])

    // put off by one, decided by the other: gone for both, and the first is told who was faster
    await ok(putOff(P.mia, p, `open_point:${late}`))
    expect(ids(await allOf(P.mia, p))).toEqual([`open_point:${taken}`])
    await change(P.editor, 'POST', late, '/decisions', { outcome: 'decided', decision: 'The shop pays.', reason: 'It is in the contract.' })
    expect(await stateOf(P.mia, p, `open_point:${late}`)).toMatchObject({ waits: false, done: { byMe: false, by: expect.any(String) } })
    expect((await listOf(P.mia, p)).putOff).toBe(0)

    // who stands in for them gets it too, and is told for whom
    const day = (n: number) => dayAt(w.clock.now, n)
    const away = await ok(w.call(P.mia, 'POST', `/api/v1/orgs/${A}/spec-deputies`, { deputyUserId: P.owner.userId, from: day(0), until: day(3), timeZone: 'UTC', projectIds: null }), 201)
    expect(await allOf(P.owner, p)).toMatchObject([{ id: `open_point:${taken}`, standsInFor: { name: expect.any(String) } }])
    expect(away).toBeDefined()

    await flag('specs.open_points', false)
    try {
      expect(await waitsOf(P.mia, p)).toEqual({ total: 0, items: [], putOff: 0, missing: [] })
    } finally {
      await flag('specs.open_points', true)
    }
  })

  test('what the agent proposed is one entry for the person whose agent it was: with its name when it is one, and as many as the list of the open points shows', async () => {
    const p = await newProject()
    const o = forMia(p)
    const first = await anOpenPoint(w.t.admin, o, { by: P.mia.userId, at: new Date(w.clock.now - 3 * DAY), title: 'Who may empty a basket?' })
    await anOpenPoint(w.t.admin, o, { by: P.editor.userId, title: 'Of Eddie' })
    // an oddity has a page of its own until it is old
    await anOpenPoint(w.t.admin, o, { by: P.mia.userId, kind: 'oddity', title: 'It adds the tax twice' })
    const [one] = (await listOf(P.mia, p)).items
    expect(one).toMatchObject({ id: `proposed_point:${p}`, title: 'Who may empty a basket?', number: 1, waiting: 1, weight: 'proposed', action: 'review', byAgent: true, person: null, since: new Date(w.clock.now - 3 * DAY).toISOString() })
    await anOpenPoint(w.t.admin, o, { by: P.mia.userId, kind: 'assumption', title: 'It is kept for 30 days' })
    expect((await listOf(P.mia, p)).items).toMatchObject([{ title: null, number: null, waiting: 2, since: new Date(w.clock.now - 3 * DAY).toISOString() }])
    expect((await listOf(P.editor, p)).items).toMatchObject([{ title: 'Of Eddie', waiting: 1 }])
    for (const who of [P.owner, P.commenter, P.viewer]) expect(ids(await allOf(who, p))).toEqual([])

    // accepted by a colleague, the other dismissed by the person: the entry is gone, and an accepted one waits for whom it was given to
    const decide = async (who: Person, title: string, body: object) => {
      const [point] = (await w.t.admin`select number, updated_at as "updatedAt" from open_points where project_id = ${p} and title = ${title}`) as Array<{ number: number; updatedAt: Date }>
      await ok(w.call(who, 'POST', at(p, `/open-points/${point!.number}/decisions`), { ...body, updatedAt: point!.updatedAt.toISOString() }))
    }
    await decide(P.editor, 'Who may empty a basket?', { outcome: 'accepted', ownerId: P.mia.userId, dueOn: null })
    expect((await listOf(P.mia, p)).items).toMatchObject([{ id: `open_point:${first}`, weight: 'stops_others' }, { kind: 'proposed_point', title: 'It is kept for 30 days', waiting: 1 }])
    await ok(putOff(P.mia, p, `proposed_point:${p}`))
    expect(ids(await allOf(P.mia, p))).toEqual([`open_point:${first}`])
    expect((await listOf(P.mia, p)).putOff).toBe(1)
    await decide(P.mia, 'It is kept for 30 days', { outcome: 'dismissed' })
    expect((await listOf(P.mia, p)).putOff).toBe(0)
    expect(await stateOf(P.mia, p, `proposed_point:${p}`)).toEqual({ waits: false, done: null })
  })

  test('an entry goes when it is done, for the person who did it and for everybody else', async () => {
    const p = await newProject()
    const o = forMia(p)
    const spec = await newSpec(p, 'Done soon')
    const thread = await aComment(w.t.admin, o, spec.docs.requirements!)
    await aSuggestion(w.t.admin, o, spec.docs.design!)
    expect(kindsOf((await waitsOf(P.mia, p)).items)).toEqual(['comment', 'suggestion'])
    w.clock.now += 5_000
    expect((await w.call(P.mia, 'POST', `/api/v1/orgs/${A}/comment-threads/${thread}/read`)).status).toBe(204)
    expect(kindsOf((await waitsOf(P.mia, p)).items)).toEqual(['suggestion'])
    await w.t.admin`update spec_suggestions set status = 'accepted', decided_at = now(), decided_by = ${P.editor.userId} where document_id = ${spec.docs.design!}`
    for (const who of [P.mia, P.editor, P.admin]) expect((await waitsOf(who, p)).total).toBe(0)
    // of a deleted spec nothing waits
    await aComment(w.t.admin, forMia(p), spec.docs.requirements!, { at: new Date(w.clock.now) })
    expect((await waitsOf(P.mia, p)).total).toBe(1)
    await ok(w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/specs/${spec.id}`), 204)
    expect((await waitsOf(P.mia, p)).total).toBe(0)
  })

  test('six are five on the home and a number; three hundred come in pages, each once and in order', async () => {
    const p = await newProject()
    const o = forMia(p)
    for (let i = 0; i < 6; i++) await aBlockedItem(w.t.admin, o, { at: new Date(w.clock.now - i * MINUTE), title: `Item ${i}` })
    const six = await waitsOf(P.mia, p)
    expect([six.total, six.items.map((i) => i.title)]).toEqual([6, ['Item 5', 'Item 4', 'Item 3', 'Item 2', 'Item 1']])
    const spec = await newSpec(p, 'Many')
    await w.t.admin`
      with made as (insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, created_by, created_at, updated_at)
        select gen_random_uuid(), ${A}, ${p}, ${spec.docs.requirements!}, '{"type": "document"}'::jsonb, ${P.owner.userId}, ${new Date(w.clock.now)}::timestamptz - make_interval(hours => g / 2), now() from generate_series(1, 294) g returning id, created_at)
      insert into spec_comments (id, org_id, thread_id, author_user_id, source, body, mentions, created_at)
      select gen_random_uuid(), ${A}, id, ${P.owner.userId}, 'person', 'Which one?', array[${P.mia.userId}::uuid], created_at from made`
    const list = await allOf(P.mia, p, 37)
    expect([list.length, new Set(ids(list)).size, (await waitsOf(P.mia, p)).total]).toEqual([300, 300, 300])
    expect(list.map((i) => i.since)).toEqual(list.map((i) => i.since).toSorted())
    expect((await allOf(P.mia, p, 100, '&kind=blocked_item')).map((i) => i.title)).toEqual(['Item 5', 'Item 4', 'Item 3', 'Item 2', 'Item 1', 'Item 0'])
    // an entry that is done between two pages moves none of the others
    const first = await listOf(P.mia, p, '?limit=10')
    await w.t.admin`delete from spec_comment_threads where id = ${first.items[4]!.id.slice('comment:'.length)}`
    const second = await listOf(P.mia, p, `?limit=10&cursor=${first.nextCursor}`)
    expect(ids(second.items)).toEqual(ids(list).slice(10, 20))
  })
})

describe('who gets what', () => {
  test('a guest of the project whom a difference waits for: that it is in the code, and not what the code says', async () => {
    const p = await newProject()
    const spec = await newSpec(p, 'Baskets')
    const guest = await w.signIn(uniqueEmail('gail', 'partner.test'))
    await guestRows(w.t.admin, { orgId: A, projectId: p, by: P.owner.userId, userId: guest.userId, email: guest.email, role: 'editor', now: w.clock.now })
    const difference = await aDifference(w.t.admin, { ...forMia(p), person: guest.userId }, { requirement: spec.docs.requirements! })
    const lists = [(await listOf(guest, p)).items, (await waitsOf(guest, p)).items]
    for (const list of lists) expect(list).toMatchObject([{ id: `difference:${difference}`, sides: [{ kind: 'requirement', value: '30 days' }, { kind: 'code', value: null }] }])
  })

  test('somebody with a part of the project: what is of that part, and no word of the rest', async () => {
    const p = await newProject()
    const feature = (title: string) => inA<string>(async (tx) => (await createProjectDoc(tx, sctx, by(), p, { kind: 'feature', name: title.toLowerCase().replaceAll(' ', '-'), title } as never)).id)
    const [theirs, hidden] = [await feature('Theirs'), await feature('Secret plan')]
    await ok(w.call(P.owner, 'PUT', at(p, `/area-members/${P.stranger.userId}`), { role: 'editor', documentIds: [theirs] }))
    const o = { ...forMia(p), person: P.stranger.userId }
    const [seen] = [await aComment(w.t.admin, o, theirs), await aComment(w.t.admin, o, hidden)]
    await aSuggestion(w.t.admin, o, theirs)
    await aSuggestion(w.t.admin, o, hidden)
    await aDifference(w.t.admin, o, { requirement: hidden, design: hidden })
    const code = await aDifference(w.t.admin, o, { requirement: theirs })
    const res = await w.call(P.stranger, 'GET', at(p, '/waits'))
    const list = ProjectWaitList.parse(res.body)
    expect(ids(list.items).toSorted()).toEqual([`comment:${seen}`, `suggestion:${theirs}`, ...(list.items.some((i) => i.kind === 'difference') ? [`difference:${code}`] : [])].toSorted())
    for (const i of list.items) if (i.kind === 'difference') expect(i.sides).toEqual([{ kind: 'requirement', value: '30 days' }, { kind: 'code', value: null }])
    const text = res.text + JSON.stringify((await homeOf(P.stranger, p)).waits)
    for (const secret of ['Secret plan', 'secret-plan', hidden]) expect(text).not.toContain(secret)
    // and asked for one by one they are not there either
    expect(await stateOf(P.stranger, p, `suggestion:${hidden}`)).toEqual({ waits: false, done: null })
    expect((await putOff(P.stranger, p, `suggestion:${hidden}`)).status).toBe(404)
  })

  test('what the agents learned waits for who may accept it: a new automation only for the person it is for; no word of it for a Commenter, a guest or somebody with a part', async () => {
    const p = await newProject()
    const o = forMia(p)
    const line = await aSkillProposal(w.t.admin, o, { at: new Date(o.now - 3 * MINUTE), saw: 'Secret words of a chat.' })
    const forMe = await aSkillProposal(w.t.admin, o, { at: new Date(o.now - 2 * MINUTE), name: 'Secret weekly list', forUser: P.mia.userId })
    const feature = await inA<string>(async (tx) => (await createProjectDoc(tx, sctx, by(), p, { kind: 'feature', name: 'theirs', title: 'Theirs' } as never)).id)
    await ok(w.call(P.owner, 'PUT', at(p, `/area-members/${P.stranger.userId}`), { role: 'editor', documentIds: [feature] }))
    const guest = await w.signIn(uniqueEmail('gwen', 'partner.test'))
    await guestRows(w.t.admin, { orgId: A, projectId: p, by: P.owner.userId, userId: guest.userId, email: guest.email, role: 'editor', now: w.clock.now })

    expect(ids(await allOf(P.mia, p))).toEqual([`skill_proposal:${line}`, `skill_proposal:${forMe}`])
    for (const who of [P.owner, P.admin, P.editor]) expect(ids(await allOf(who, p))).toEqual([`skill_proposal:${line}`])
    for (const who of [P.commenter, P.viewer, P.stranger, guest]) {
      const list = await w.call(who, 'GET', at(p, '/waits'))
      const home = await w.call(who, 'GET', at(p, '/home'))
      expect([list.status, list.body.total, home.status, (list.text + home.text).includes('Secret')]).toEqual([200, 0, 200, false])
      expect(await stateOf(who, p, `skill_proposal:${line}`)).toEqual({ waits: false, done: null })
      expect((await putOff(who, p, `skill_proposal:${line}`)).status).toBe(404)
    }
    // for the one for whom it is not, neither by its id
    expect(await stateOf(P.editor, p, `skill_proposal:${forMe}`)).toEqual({ waits: false, done: null })

    // put off by one person, rejected by another: gone for both, and the first is told who was faster
    await ok(putOff(P.mia, p, `skill_proposal:${line}`))
    expect(ids(await allOf(P.mia, p))).toEqual([`skill_proposal:${forMe}`])
    await ok(w.call(P.editor, 'POST', at(p, `/skill-proposals/${line}/reject`), { reason: 'We say it already.' }))
    expect((await waitsOf(P.owner, p)).total).toBe(0)
    expect(await stateOf(P.mia, p, `skill_proposal:${line}`)).toMatchObject({ waits: false, done: { byMe: false } })
  })

  test('a difference leads to the passage whose mark is open, and without one to its first passage', async () => {
    const p = await newProject()
    const o = forMia(p)
    const spec = await newSpec(p, 'Differs')
    const difference = await aDifference(w.t.admin, o, { requirement: spec.docs.requirements!, design: spec.docs.design! })
    const read = async () => (await allOf(P.mia, p)).find((i) => i.kind === 'difference')
    expect(await read()).toMatchObject({ document: { kind: 'requirements' }, anchor: '1.1', threadId: null })
    const mark = await aComment(w.t.admin, o, spec.docs.design!, { kind: 'differs', source: 'agent', mentions: [] })
    await w.t.admin`update drift_difference_places set thread_id = ${mark} where difference_id = ${difference} and position = 2`
    expect(await read()).toMatchObject({ document: { kind: 'design' }, anchor: 'overview', threadId: mark })
    await w.t.admin`update spec_comment_threads set status = 'resolved', resolved_at = now() where id = ${mark}`
    expect(await read()).toMatchObject({ document: { kind: 'requirements' }, anchor: '1.1', threadId: null })
  })

  test('code that was decided to be wrong: the bug waits for who has it, and one that nobody has for who runs the project and for who decided; once it is begun, for nobody', async () => {
    const p = await newProject()
    const o = forMia(p)
    const ago = (minutes: number) => new Date(w.clock.now - minutes * MINUTE)
    const mine = await aWrongCode(w.t.admin, o, { at: ago(9), title: 'The reminder goes out after 45 days' })
    // two differences about one mistake, of which Eddie decided the first
    const nobodys = await aWrongCode(w.t.admin, o, { at: ago(8), assignee: null, decidedBy: P.editor.userId, title: 'The fee is 5 euros' })
    await aWrongCode(w.t.admin, o, { at: ago(7), same: nobodys })
    const others = await aWrongCode(w.t.admin, o, { at: ago(6), assignee: P.owner.userId })
    const urgent = await aWrongCode(w.t.admin, o, { at: ago(5), priority: 'urgent' })
    const late = await aWrongCode(w.t.admin, o, { at: ago(4), dueOn: dayAt(w.clock.now, -1) })
    for (const status of ['in_progress', 'in_review']) await aWrongCode(w.t.admin, o, { status, assignee: null })
    await aWrongCode(w.t.admin, o, { same: await aBlockedItem(w.t.admin, o) })
    // the same decision about a rule of today: a bug under Tests, until somebody made a work item of it
    const rule = await aWrongRule(w.t.admin, o, { at: ago(3) })
    const ruleOfNobody = await aWrongRule(w.t.admin, o, { at: ago(2), assignee: null, title: 'A card is charged twice' })
    for (const status of ['planned', 'declined']) await aWrongRule(w.t.admin, o, { status, assignee: null })
    const card = (await ok(w.call(P.owner, 'POST', at(p, '/work-items'), { title: 'Charge a card once', type: 'bug', assigneeId: P.mia.userId }), 201)).id
    await aWrongRule(w.t.admin, o, { at: ago(1), item: card })

    const read = async (who: Person) => (await allOf(who, p)).flatMap((i) => (i.kind === 'wrong_code' ? [[i.id.slice('wrong_code:'.length), i.weight, i.action, i.isMine]] : []))
    const [urgentOnes, own] = [[late, urgent].map((id) => [id, 'urgent', 'begin', true]), [mine, rule, card].map((id) => [id, 'differs', 'begin', true])]
    expect((await read(P.mia)).toSorted()).toEqual([...urgentOnes, ...own].toSorted())
    expect(await read(P.editor)).toEqual([[nobodys, 'differs', 'assign', false]])
    expect(await read(P.owner)).toEqual([[nobodys, 'differs', 'assign', false], [others, 'differs', 'begin', true], [ruleOfNobody, 'differs', 'assign', false]])
    expect(await read(P.admin)).toEqual([[nobodys, 'differs', 'assign', false], [ruleOfNobody, 'differs', 'assign', false]])
    // who may only comment or read hands nothing out
    for (const who of [P.commenter, P.viewer]) expect(await read(who)).toEqual([])

    const of = new Map((await allOf(P.owner, p)).map((i) => [i.id, i]))
    expect([nobodys, ruleOfNobody].map((id) => (of.get(`wrong_code:${id}`) as { priority?: string }).priority)).toEqual(['high', undefined])
    expect(of.get(`wrong_code:${nobodys}`)).toMatchObject({ title: 'The fee is 5 euros', since: ago(8).toISOString(), place: 'item', person: { name: expect.any(String) } })
    expect(of.get(`wrong_code:${ruleOfNobody}`)).toMatchObject({ title: 'A card is charged twice', key: expect.stringMatching(/^BUG-\d+$/), place: 'bug' })
    // a bug without a title is called after the first line of its text
    expect((await allOf(P.mia, p)).find((i) => i.id === `wrong_code:${rule}`)).toMatchObject({ title: 'Cards are charged twice' })

    // given to somebody, it waits for them alone, and who had it in the list reads who was faster
    await changeItem(P.admin, nobodys, { assigneeId: P.mia.userId })
    expect((await read(P.owner)).map(([id]) => id)).toEqual([others, ruleOfNobody])
    expect((await read(P.mia)).map(([id]) => id)).toContain(nobodys)
    expect(await stateOf(P.editor, p, `wrong_code:${nobodys}`)).toMatchObject({ waits: false, done: { byMe: false, at: expect.any(String) } })
    // and begun, for nobody
    await changeItem(P.mia, nobodys, { status: 'in_progress' })
    expect((await read(P.mia)).map(([id]) => id)).not.toContain(nobodys)
    expect((await stateOf(P.mia, p, `wrong_code:${nobodys}`)).done).toMatchObject({ byMe: true })
    // a decision that was taken back is none
    await w.t.admin`update drift_differences set state = 'open', decided_at = null, decided_by = null, work_item_id = null where work_item_id = ${mine}`
    expect((await read(P.mia)).map(([id]) => id)).not.toContain(mine)
  })

  test('code that was decided to be wrong: what is deleted, closed or switched off does not wait, and nothing waits for who may only read', async () => {
    const p = await newProject()
    const o = forMia(p)
    const read = async (who: Person) => (await allOf(who, p)).flatMap((i) => (i.kind === 'wrong_code' ? [i.id.slice('wrong_code:'.length)] : []))
    const [item, bug] = [await aWrongCode(w.t.admin, o), await aWrongRule(w.t.admin, o)]
    const theirs = [await aWrongCode(w.t.admin, o, { assignee: P.viewer.userId }), await aWrongRule(w.t.admin, o, { assignee: P.commenter.userId })]
    expect((await read(P.mia)).toSorted()).toEqual([item, bug].toSorted())
    // they had it before they became somebody who only reads, or comments
    for (const who of [P.viewer, P.commenter]) expect(await read(who)).toEqual([])
    expect((await read(P.owner)).filter((id) => theirs.includes(id))).toEqual([])

    // the work item that somebody made of a bug was closed without being done: the bug itself waits again
    const card = (await ok(w.call(P.owner, 'POST', at(p, '/work-items'), { title: 'Charge a card once', type: 'bug', assigneeId: P.mia.userId }), 201)).id
    const other = await aWrongRule(w.t.admin, o, { item: card })
    expect((await read(P.mia)).toSorted()).toEqual([item, bug, card].toSorted())
    await changeItem(P.mia, card, { status: 'canceled' })
    expect((await read(P.mia)).toSorted()).toEqual([item, bug, other].toSorted())

    // a work item goes with its spec, and a bug that was deleted is none
    const spec = await newSpec(p, 'Reminders')
    await w.t.admin`update work_items set spec_id = ${spec.id} where id = ${item}`
    expect(await read(P.mia)).toContain(item)
    await w.t.admin`update specs set deleted_at = now() where id = ${spec.id}`
    await w.t.admin`update test_bugs set deleted_at = now() where id = ${other}`
    expect(await read(P.mia)).toEqual([bug])

    // without the page of Tests there is no place to open the bug at
    await flag('specs.tests', false)
    try {
      expect(await read(P.mia)).toEqual([])
    } finally {
      await flag('specs.tests', true)
    }
    expect(await read(P.mia)).toEqual([bug])
  })

  test('a deputy gets what waits for the person who is away, and whose it is', async () => {
    const p = await newProject()
    const o = forMia(p)
    const asked = await anApproval(w.t.admin, o)
    const spec = await newSpec(p, 'Differs')
    const difference = await aDifference(w.t.admin, o, { requirement: spec.docs.requirements!, design: spec.docs.design! })
    expect((await waitsOf(P.editor, p)).total).toBe(0)
    const day = (n: number) => dayAt(w.clock.now, n)
    await ok(w.call(P.mia, 'POST', `/api/v1/orgs/${A}/spec-deputies`, { deputyUserId: P.editor.userId, from: day(0), until: day(3), timeZone: 'UTC', projectIds: null }), 201)
    const list = await allOf(P.editor, p)
    expect(ids(list)).toEqual([`approval:${asked.id}`, `difference:${difference}`])
    expect(list[0]).toMatchObject({ standsInFor: { name: expect.any(String) } })
    expect((await waitsOf(P.mia, p)).total).toBe(2)
    w.clock.now += 4 * DAY
    expect((await waitsOf(P.editor, p)).total).toBe(0)
  })

  test('another organisation, a stranger to a private project, an unknown project and signed out get nothing, from any of the three', async () => {
    const p = await newProject()
    const made = await oneOfEach(w.t.admin, forMia(p))
    const entry = `/waits/comment/${made.comment}`
    const body = { putOff: true, timeZone: 'UTC' }
    for (const [method, path, sent] of [['GET', '/waits', undefined], ['GET', entry, undefined], ['PUT', `${entry}/put-off`, body]] as const) {
      expect((await w.call(null, method, at(p, path), sent)).status).toBe(401)
      for (const who of [P.outsider, P.stranger]) {
        const res = await w.call(who, method, at(p, path), sent)
        expect([method, path, res.status, res.text.includes('basket')]).toEqual([method, path, 404, false])
      }
      expect((await w.call(P.mia, method, at(Bun.randomUUIDv7(), path), sent)).status).toBe(404)
      // the project asked for under the other organisation
      expect((await w.call(P.outsider, method, `/api/v1/orgs/${c.orgB.id}/spec-projects/${p}${path}`, sent)).status).toBe(404)
    }
  })
})

describe('"Not today"', () => {
  test('the entry is gone until the next day begins where the person is, on all of their devices and for nobody else; it can be taken back', async () => {
    const p = await newProject()
    const spec = await newSpec(p, 'Put off')
    const thread = await aComment(w.t.admin, forMia(p), spec.docs.requirements!, { mentions: [P.mia.userId, P.editor.userId] })
    const item = await aBlockedItem(w.t.admin, forMia(p))
    const entry = `comment:${thread}`
    const { until } = PutOffResult.parse(await ok(putOff(P.mia, p, entry)))
    expect(until).toBe(`${dayAt(w.clock.now, 1)}T00:00:00.000Z`)
    const again = await w.signIn(P.mia.email)
    for (const device of [P.mia, again]) {
      const waits = await waitsOf(device, p)
      expect([ids(waits.items), waits.total, waits.putOff]).toEqual([[`blocked_item:${item}`], 1, 1])
    }
    expect(ids((await waitsOf(P.editor, p)).items)).toEqual([entry])
    const away = await listOf(P.mia, p, '?show=put_off')
    expect([ids(away.items), away.total, away.putOff, away.counts]).toEqual([[entry], 1, 1, [{ kind: 'comment', count: 1 }]])
    // it still waits: its button leads to it
    expect(await stateOf(P.mia, p, entry)).toEqual({ waits: true, done: null })
    expect(PutOffResult.parse(await ok(putOff(P.mia, p, entry, { putOff: false, timeZone: 'UTC' })))).toEqual({ until: null })
    expect((await waitsOf(P.mia, p)).total).toBe(2)
    // done while it was put off: it does not come back
    await ok(putOff(P.mia, p, entry))
    await w.t.admin`update spec_comment_threads set status = 'resolved', resolved_at = now(), resolved_by = ${P.editor.userId} where id = ${thread}`
    const waits = await waitsOf(P.mia, p)
    expect([waits.total, waits.putOff]).toEqual([1, 0])
  })

  test('at 23:59 and 00:01 in Kolkata and in San Francisco', async () => {
    const p = await newProject()
    const start = w.clock.now
    for (const [timeZone, midnight] of [['Asia/Kolkata', '2027-03-09T18:30:00.000Z'], ['America/Los_Angeles', '2027-03-10T08:00:00.000Z'], ['America/Los_Angeles', '2027-03-15T07:00:00.000Z']] as const) {
      const at0 = Date.parse(midnight)
      const item = `blocked_item:${await aBlockedItem(w.t.admin, { ...forMia(p), now: at0 - DAY })}`
      const me = await signedInAt(at0 - MINUTE)
      // a minute before midnight it is a minute
      expect([timeZone, PutOffResult.parse(await ok(putOff(me, p, item, { putOff: true, timeZone })))]).toEqual([timeZone, { until: midnight }])
      expect(ids((await waitsOf(me, p)).items)).not.toContain(item)
      w.clock.now = at0
      expect(ids((await waitsOf(me, p)).items)).toContain(item)
      // a minute after it the whole day, also the one of 23 hours in which the clocks go forward
      w.clock.now = at0 + MINUTE
      const { until } = PutOffResult.parse(await ok(putOff(me, p, item, { putOff: true, timeZone })))
      const hours = (Date.parse(until!) - at0) / 3_600_000
      expect([timeZone, midnight, hours]).toEqual([timeZone, midnight, 24])
      await w.t.admin`delete from work_items where id = ${item.slice('blocked_item:'.length)}`
    }
    w.clock.now = start
  })
  const signedInAt = async (now: number): Promise<Person> => {
    w.clock.now = now
    return w.signIn(P.mia.email)
  }

  test('twice, and from two devices at once: one row; what does not wait, or waits for somebody else, is not there; the rows of days that are over go', async () => {
    const p = await newProject()
    const o = forMia(p)
    const [mine, theirs] = [`blocked_item:${await aBlockedItem(w.t.admin, o)}`, `blocked_item:${await aBlockedItem(w.t.admin, { ...o, person: P.editor.userId })}`]
    const answers = await Promise.all(Array.from({ length: 8 }, () => putOff(P.mia, p, mine)))
    expect(answers.map((a) => a.status)).toEqual(Array.from({ length: 8 }, () => 200))
    const rows = async () => ((await w.t.admin`select kind, subject_id::text as id from spec_put_offs where project_id = ${p} order by created_at`) as Array<{ kind: string; id: string }>).map((r) => `${r.kind}:${r.id}`)
    expect(await rows()).toEqual([mine])
    for (const entry of [theirs, `comment:${Bun.randomUUIDv7()}`, `approval:${mine.slice('blocked_item:'.length)}`]) expect([entry, (await putOff(P.mia, p, entry)).status]).toEqual([entry, 404])
    expect(await rows()).toEqual([mine])
    const later = `blocked_item:${await aBlockedItem(w.t.admin, o, { title: 'Later' })}`
    w.clock.now += 2 * DAY
    const me = await w.signIn(P.mia.email)
    expect((await waitsOf(me, p)).total).toBe(2)
    await ok(putOff(me, p, later))
    expect(await rows()).toEqual([later])
  })
})

describe('somebody was faster', () => {
  test('the page can say who did it, for each kind that another person can do', async () => {
    const p = await newProject()
    const o = forMia(p)
    const made = await oneOfEach(w.t.admin, o)
    const entries = Object.entries(made).map(([kind, id]) => `${kind}:${id}`)
    for (const entry of entries) expect([entry, await stateOf(P.mia, p, entry)]).toEqual([entry, { waits: true, done: null }])
    const e = P.editor.userId
    const [approval] = (await w.t.admin`select spec_id as "specId" from spec_review_requests where id = ${made.approval}`) as Array<{ specId: string }>
    await w.t.admin`update specs set approval_policy = approval_policy || ${{ approvers: [P.mia.userId, e] }}::jsonb where id = ${approval!.specId}`
    const approve = (revision: number) => w.call(P.editor, 'POST', `/api/v1/orgs/${A}/specs/${approval!.specId}/phases/requirements/approve`, { revision })
    await ok(approve((await approve(99)).body.error.details.revision))
    await w.t.admin`update spec_comment_threads set status = 'resolved', resolved_at = now(), resolved_by = ${e} where id = ${made.comment}`
    await w.t.admin`update spec_suggestions set status = 'accepted', decided_at = now(), decided_by = ${e} where document_id = ${made.suggestion}`
    await w.t.admin`update work_item_status_proposals set state = 'accepted', decided_at = now(), decided_by = ${e} where id = ${made.status_proposal}`
    const [item] = (await w.t.admin`select sp.key || '-' || i.number as key, i.version from work_items i join spec_projects sp on sp.id = i.project_id where i.id = ${made.blocked_item}`) as Array<{ key: string; version: number }>
    await ok(w.call(P.editor, 'PATCH', `/api/v1/orgs/${A}/work-items/${item!.key}`, { version: item!.version, status: 'in_progress' }))
    await w.t.admin`update automation_pending_calls set status = 'approved', decided_at = now(), decided_by = ${e} where id = ${made.automation_call}`
    await w.t.admin`update urgent_fixes set state = 'done', closed_at = now(), closed_by = ${e} where id = ${made.urgent_fix}`
    await w.t.admin`update demand_answers set accepted_on = current_date, accepted_at = now(), accepted_by = ${e}, accepted_proof = 'Protocol 7' where demand_id = ${made.contract_clause}`
    await w.t.admin`update question_sets set state = 'closed', closed_at = now(), closed_by = ${e} where id = ${made.question_set}`
    await w.t.admin`update spec_meeting_points set state = 'done', done_at = now(), done_by = ${e} where reading_id = ${made.meeting}`
    await w.t.admin`update skill_proposals set state = 'accepted', decided_at = now(), decided_by = ${e} where id = ${made.skill_proposal}`
    await w.t.admin`update open_points set state = 'decided', decision = 'For 90 days.', decided_at = now(), decided_by = ${e} where id = ${made.open_point}`
    await w.t.admin`update feedback_senders set addresses = array['https://shop.example'] where id = ${made.refused_feedback}`
    await w.t.admin`update open_points set state = 'dismissed', decided_at = now(), decided_by = ${e} where project_id = ${p} and state = 'proposed'`
    await w.t.admin`update drift_differences set state = 'code_wrong', decided_at = now(), decided_by = ${e} where id = ${made.difference}`
    await changeItem(P.editor, made.wrong_code, { status: 'in_progress' })
    await changeItem(P.editor, made.reworded_item, { status: 'done' })
    await w.t.admin`update work_items set status = 'done' where project_id = ${p} and title = 'Print the receipt'`
    // an alert of a page has no name on it: it is gone because its cause is
    await w.t.admin`update spec_documents set criterion_ids = '{}' where kind = 'requirements' and spec_id in (select id from specs where project_id = ${p} and title = 'Count the stock')`
    // neither has an address that somebody allowed, nor the step of an old system or a sample of its rules: here somebody took the system away; nor the points that an agent proposed, which are one entry
    await ok(w.call(P.editor, 'DELETE', at(p, `/old-system/${made.old_system}`)), 204)
    const [{ name }] = (await w.t.admin`select display_name as name from users where id = ${e}`) as [{ name: string }]
    for (const entry of entries) {
      const state = await stateOf(P.mia, p, entry)
      const isOwn = ['sent_page', 'rule_check', 'expert_question', 'restricted_text', 'chat_question', 'written_page', 'long_run', 'past_work'].includes(entry.split(':')[0]!)
      expect([entry, state]).toEqual([entry, isOwn ? { waits: true, done: null } : { waits: false, done: /^(?:page_alert|old_system|rule_sample|proposed_point|refused_feedback|late_items):/.test(entry) ? null : { by: name, byMe: false, at: expect.any(String) } }])
    }
    expect((await allOf(P.mia, p)).length).toBe(8)
    // the editor did it, and is told so
    expect((await stateOf(P.editor, p, `comment:${made.comment}`)).done).toMatchObject({ byMe: true })
    // a thing that never was
    expect(await stateOf(P.mia, p, `comment:${Bun.randomUUIDv7()}`)).toEqual({ waits: false, done: null })
  })
})

describe('when something is wrong', () => {
  test('one kind that cannot be read is named, on the home and in the list; the rest is there, and the next answer has all', async () => {
    const p = await newProject()
    await oneOfEach(w.t.admin, forMia(p))
    for (const [table, ...kinds] of [['work_item_status_proposals', 'status_proposal'], ['automation_pending_calls', 'automation_call'], ['urgent_fixes', 'urgent_fix'], ['question_sets', 'question_set'], ['demand_answers', 'contract_clause'], ['drift_differences', 'difference', 'wrong_code', 'page_alert'], ['test_bugs', 'wrong_code'], ['spec_alert_answers', 'page_alert']] as const) {
      await w.t.admin.unsafe(`revoke select on ${table} from nexgile_app`)
      try {
        const { waits, needsAttention } = await homeOf(P.mia, p)
        expect([table, waits!.missing, waits!.total]).toEqual([table, kinds, ALL - kinds.length])
        expect(needsAttention.comments.count).toBe(1)
        const list = await listOf(P.mia, p)
        expect([table, list.missing, list.items.length]).toEqual([table, kinds, ALL - kinds.length])
      } finally {
        await w.t.admin.unsafe(`grant select on ${table} to nexgile_app`)
      }
    }
    expect((await waitsOf(P.mia, p)).total).toBe(ALL)
    // what a person put off cannot be read: the home is there, and says that the list is not
    await w.t.admin`revoke select on spec_put_offs from nexgile_app`
    try {
      const home = await homeOf(P.mia, p)
      expect([home.waits!.items, home.waits!.missing.length, home.stages !== undefined, home.needsAttention.comments.count]).toEqual([[], ALL, true, 1])
    } finally {
      await w.t.admin`grant select on spec_put_offs to nexgile_app`
    }
  })

  test('wrong, empty and too large questions are refused with a sentence, and nothing is kept', async () => {
    const p = await newProject()
    const item = await aBlockedItem(w.t.admin, forMia(p))
    const refused = async (call: ReturnType<OrgsWorld['call']>) => {
      const res = await call
      expect([res.status, res.body.error?.message]).toEqual([expect.any(Number), expect.stringMatching(/.{5}/)])
      return res.status
    }
    for (const query of ['?kind=secrets', '?show=all', '?limit=0', '?limit=101', '?limit=x', '?cursor=nonsense', '?cursor=', `?cursor=${'a'.repeat(600)}`, `?cursor=${Buffer.from('[9,"x","y"]').toString('base64url')}`, '?more=1']) {
      expect([query, await refused(w.call(P.mia, 'GET', at(p, `/waits${query}`)))]).toEqual([query, 400])
    }
    for (const path of ['/waits/comment/none', `/waits/secrets/${item}`, '/waits/comment/%27%3B--']) expect([path, await refused(w.call(P.mia, 'GET', at(p, path)))]).toEqual([path, 400])
    for (const body of [null, [], {}, { putOff: true }, { putOff: 'yes', timeZone: 'UTC' }, { putOff: true, timeZone: 'Mars/Olympus' }, { putOff: true, timeZone: '' }, { putOff: true, timeZone: 'UTC', until: '2099-01-01' }]) {
      expect([body, await refused(putOff(P.mia, p, `blocked_item:${item}`, body))]).toEqual([body, 400])
    }
    expect([400, 413]).toContain(await refused(putOff(P.mia, p, `blocked_item:${item}`, { putOff: true, timeZone: 'x'.repeat(2_000_000) })))
    expect(await w.t.admin`select 1 from spec_put_offs where project_id = ${p}`).toHaveLength(0)
  })

  test('a title that is HTML, and one that is very long, are text', async () => {
    const p = await newProject()
    await aBlockedItem(w.t.admin, forMia(p), { title: '<img src=x onerror=alert(1)>', reason: `${'Long words '.repeat(100)}` })
    const spec = await newSpec(p, 'Text')
    await aComment(w.t.admin, forMia(p), spec.docs.requirements!, { body: `# ${'word '.repeat(700)}` })
    const [a, b] = (await waitsOf(P.mia, p)).items
    const [item, comment] = a!.kind === 'blocked_item' ? [a!, b!] : [b!, a!]
    expect(item.title).toBe('<img src=x onerror=alert(1)>')
    expect((item as { reason: string }).reason.length).toBeLessThanOrEqual(200)
    expect(comment.title!.length).toBeLessThanOrEqual(160)
    expect(comment.title!.startsWith('word word')).toBe(true)
  })
})

describe('time', () => {
  test('200 features, 2,000 items, 300 things that wait: the home answers within 300 ms at the 95th percentile', async () => {
    const { projectId: p } = await seedLargeProject(w.t.db, { audit: w.deps.auditSink, now: () => w.clock.now, specs: sctx }, { orgId: A, projectKey: 'WTLOAD', items: 2000, seed: 20_261_228 })
    const docs = await inA<string[]>(async (tx) => {
      const out: string[] = []
      for (let i = 0; i < 200; i++) out.push((await createProjectDoc(tx, sctx, by(), p, { kind: 'feature', name: `feature-${i}`, title: `Feature ${i}`, markdown: `# Feature ${i}\n\nWhat it does.\n` } as never)).id)
      return out
    })
    const o = { ...forMia(p), person: P.owner.userId, other: P.editor.userId }
    await oneOfEach(w.t.admin, o)
    for (let i = 0; i < 100; i++) {
      await aComment(w.t.admin, o, docs[i]!, { at: new Date(w.clock.now - i * MINUTE) })
      await aSuggestion(w.t.admin, o, docs[i]!, { at: new Date(w.clock.now - i * MINUTE) })
      await aBlockedItem(w.t.admin, o, { at: new Date(w.clock.now - i * MINUTE) })
    }
    await w.t.admin`analyze`
    expect((await waitsOf(P.owner, p)).total).toBeGreaterThanOrEqual(313)
    const timed = async (path: string) => {
      const times: number[] = []
      for (let i = 0; i < 40; i++) {
        const t0 = performance.now()
        await ok(w.call(P.owner, 'GET', at(p, path)))
        times.push(performance.now() - t0)
      }
      times.sort((a, b) => a - b)
      return { median: times[20]!, p95: times[Math.ceil(times.length * 0.95) - 1]! }
    }
    for (const path of ['/home', '/waits']) {
      const { median, p95 } = await timed(path)
      console.log(`[shl3-waits] ${path}: median ${median.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms`)
      expect(p95).toBeLessThan(300)
    }
  }, 600_000)
})
