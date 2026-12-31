/** Better texts for the tools out of a service, over HTTP and against PostgreSQL (TOL-3, docs/agents/tool-texts.md). */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { StudioToolTextsEstimate, type StudioToolTextsCall } from '@nexgile/platform-client'
import { JobEnds, until } from '../../assistant/__tests__/assistant-world.ts'
import { SHOP, SHOP_API, textsWorld, WRITER, type TextsWorld } from './texts-world.ts'

let t: TextsWorld
beforeAll(async () => {
  t = await textsWorld('texts')
}, 120_000)
afterAll(async () => {
  await t?.close()
})
beforeEach(() => {
  t.reader = WRITER
})
const people = () => t.c.members.A

const STATE = 'get-ord-st'
const one = ({ kind, id, revision }: StudioToolTextsCall) => ({ kind, id, revision })

test('a round for the weak texts of a file: proposals, a measure, and nothing in the map before somebody takes it', async () => {
  const project = await t.shop()
  const before = await t.calls(project)
  expect([before.length, before.filter(({ weak }) => weak.length > 0).length]).toEqual([46, 19])
  const estimate = StudioToolTextsEstimate.parse((await t.texts(people().editor, 'POST', project, '/estimate', { source: SHOP, calls: 'weak' })).body)
  expect(estimate).toMatchObject({ calls: 19, written: 0, questions: 6 })

  const round = await t.propose(project)
  expect(round).toMatchObject({ work: 'propose', error: null, asked: 19, waiting: 0, open: 19, none: 0, startedBy: { id: people().editor.userId } })
  expect(round.costUsd).toBeCloseTo(0.03 * 6, 5)
  expect(round.measure!.of).toBe(20)
  expect(round.measure!.after - round.measure!.before).toBeGreaterThanOrEqual(5)

  const now = await t.calls(project)
  expect(now.map(({ now: { name, title, when } }) => [name, title, when])).toEqual(before.map(({ now: { name, title, when } }) => [name, title, when]))
  const state = now.find(({ id }) => id === STATE)!
  expect(state).toMatchObject({ place: 'GET /v2/ord/{id}/st', state: 'open', proposal: { name: 'read-order-state', nameStays: null, title: 'Read order state', whenNot: expect.stringContaining('Not for returns. Take ') } })
})

test('one is taken over, and what names it follows', async () => {
  const project = await t.shop()
  await t.propose(project)
  const state = await t.callNow(project, STATE)
  const taken = await t.take(project, { calls: [one(state)] })
  expect(taken).toEqual({ taken: 1, version: null, renamed: [{ kind: 'read', from: STATE, to: 'read-order-state' }] })
  const call = await t.callNow(project, 'read-order-state')
  expect(call).toMatchObject({ state: 'taken', proposal: null, now: { title: 'Read order state' }, isApproved: false })
  expect(call.now.when).toBe(state.proposal!.when)
  expect((await t.look(project)).round).toMatchObject({ open: 18, taken: 1 })
  // the history says who changed it, and the old name is gone
  const history = await t.app.call(people().viewer, 'GET', `/api/v1/orgs/${t.A}/studio/projects/${project}/map/entries/read/read-order-state`)
  expect((history.body as { history: Array<{ decision: string; person: { id: string } }> }).history).toMatchObject([{ decision: 'change', person: { id: people().editor.userId } }])
  expect((await t.app.call(people().viewer, 'GET', `/api/v1/orgs/${t.A}/studio/projects/${project}/map/entries/read/${STATE}`)).status).toBe(404)
})

test('all of them are taken over together, when there are as many as the person saw', async () => {
  const project = await t.shop()
  const { id } = await t.propose(project)
  const { editor } = people()
  expect(t.refused(await t.texts(editor, 'POST', project, '/take', { source: SHOP, round: id, open: 18 }))).toBe('other_number')
  expect((await t.calls(project, '&show=open')).length).toBe(19)
  const taken = await t.take(project, { round: id, open: 19 })
  expect([taken.taken, taken.version, new Set(taken.renamed.map(({ to }) => to)).size]).toEqual([19, null, 19])
  const now = await t.calls(project)
  expect(now.filter(({ state }) => state === 'taken').length).toBe(19)
  // "Take … for it." names the other call as it is called now
  const names = new Set(now.map(({ id }) => id))
  const others = now.flatMap(({ now: { whenNot } }) => [...whenNot.matchAll(/Take (\S+) for it\./g)].map(([, name]) => name!))
  expect(others.length).toBeGreaterThan(0)
  expect(others.filter((name) => !names.has(name))).toEqual([])
  // twice is not possible, and the measure can be asked for again with the same questions
  expect(t.refused(await t.texts(editor, 'POST', project, '/take', { source: SHOP, round: id, open: 19 }))).toBe('other_number')
  const before = (await t.look(project)).round!.measure!
  const seen = t.questions.length
  expect((await t.texts(editor, 'POST', project, `/rounds/${id}`, { do: 'measure' })).status).toBe(200)
  const after = (await t.roundEnds(project)).measure!
  expect(after.questions.map(({ question }) => question)).toEqual(before.questions.map(({ question }) => question))
  expect([after.before, after.after]).toEqual([before.before, before.after])
  // two answers of the model: the choice with the old texts, and the one with the new ones
  expect(t.questions.length - seen).toBe(2)
})

test('what a person wrote is not asked about and not replaced, also when a program finds the same file again', async () => {
  const project = await t.shop()
  const { editor } = people()
  const mine = 'Take it when somebody asks how far their order is. Written by a person.'
  await t.take(project, { calls: [{ ...one(await t.callNow(project, STATE)), written: { when: mine } }] })
  expect(await t.callNow(project, STATE)).toMatchObject({ mine: ['when'], state: null })
  expect((await t.look(project)).written).toMatchObject({ texts: 1, people: [{ id: editor.userId }] })
  const seen = t.questions.length
  await t.propose(project, 'all')
  const asked = t.questions.slice(seen).flatMap(({ text }) => (JSON.parse(text) as { calls?: Array<{ place: string; write?: string[] }> }).calls ?? []).find(({ place, write }) => write && place === 'GET /v2/ord/{id}/st')!
  expect(asked.write).toEqual(['title', 'when_not', 'words'])
  const call = await t.callNow(project, STATE)
  expect([call.proposal!.when, call.proposal!.changed.includes('when')]).toEqual([mine, false])
  await t.take(project, { calls: [one(call)] })
  const taken = await t.callNow(project, call.proposal!.name)
  expect(taken.now).toMatchObject({ when: mine, title: 'Read order state' })
  // the same file once more: the call is the same one under its new name, and keeps its texts
  const again = await t.takeIn(project)
  expect(again).toMatchObject({ added: 0, updated: 0, proposed: 0 })
  expect(await t.callNow(project, taken.id)).toMatchObject({ now: { when: mine, title: 'Read order state' }, revision: taken.revision })
  // a newer file says something else about it: that waits beside what the person took
  const newer = await t.takeIn(project, { text: SHOP_API.replace('/v2/ord/{id}/st:', '/v2/ord/{id}/st:\n    summary: The way of an order') })
  expect(newer.added).toBe(0)
  expect((await t.callNow(project, taken.id)).now).toMatchObject({ when: mine, title: 'Read order state' })
})

test('by hand: other texts than the proposed ones, with a name that nobody has', async () => {
  const project = await t.shop()
  await t.propose(project)
  const { editor } = people()
  const call = await t.callNow(project, STATE)
  const send = (written: unknown, revision = call.revision) => t.texts(editor, 'POST', project, '/take', { source: SHOP, calls: [{ kind: 'read', id: STATE, revision, written }] })
  expect(t.refused(await send({ name: 'get-shp' }))).toBe('name_taken')
  expect(t.refused(await send({ name: 'Read State' }))).toBe('no_name')
  expect(t.refused(await send({ title: 'x' }, call.revision + 1))).toBe('changed')
  for (const [written, path] of [[{ title: ' ' }, 'title'], [{ when: 'a'.repeat(1_400), whenNot: 'b'.repeat(900) }, 'texts'], [{ fields: [{ place: 'input.nothing', text: 'x' }] }, 'input.nothing'], [{ when: 'a\u202eb' }, 'when']] as const) {
    const answer = await send(written)
    expect([answer.status, answer.text.includes(`body.calls.read/${STATE}.${path}`)]).toEqual([400, true])
  }
  // people's languages, signs of a page and small pictures are texts like any other
  const title = 'Zustand 📦 <b>der</b> Bestellung حالة'
  const taken = await t.take(project, { calls: [{ ...one(call), written: { name: 'order-state', title, words: ['Bestellung', 'Bestellung', ' '], fields: [{ place: 'output.st', text: 'How far the order is' }] } }] })
  expect(taken.renamed).toEqual([{ kind: 'read', from: STATE, to: 'order-state' }])
  expect(await t.callNow(project, 'order-state')).toMatchObject({ state: 'taken', now: { name: 'order-state', title, words: ['Bestellung'], fields: expect.arrayContaining([{ place: 'output.st', text: 'How far the order is' }]) } })
  // the words of the person count as theirs, and what they took over as it was proposed does not
  expect((await t.callNow(project, 'order-state')).mine).toEqual(['output.st', 'title', 'words'])
  expect((await t.look(project)).written).toMatchObject({ texts: 3, people: [{ id: editor.userId }] })
  // pressed twice: the second one is about something else now
  expect(t.refused(await send({ title }))).toBe('not_there')
})

test('a call of the package keeps its name, and the change is a version of the project', async () => {
  const project = await t.shop()
  const { owner, editor, approver } = { ...people(), approver: people().owner }
  const root = `/api/v1/orgs/${t.A}/studio/projects/${project}/map`
  const entry = await t.app.call(owner, 'GET', `${root}/entries/read/${STATE}`)
  const body = entry.body as { content: Record<string, unknown>; revision: number }
  // an approver completes it and approves it
  const given = await t.app.call(approver, 'POST', `${root}/entries/read/${STATE}`, { decision: 'change', revision: body.revision, content: { ...body.content, title: 'State', owner: 'role:shop-lead', valid: { from: '2027-01-01', until: null } } })
  expect([given.status, given.text.slice(0, 300)]).toEqual([200, expect.any(String)])
  const now = (given.body as { entry: { digest: string; revision: number; refuse?: unknown } }).entry
  const approved = await t.app.call(approver, 'POST', `${root}/entries/read/${STATE}`, { decision: 'approve', revision: now.revision, seen: now.digest })
  expect([approved.status, approved.text.slice(0, 600)]).toEqual([200, expect.any(String)])
  const version = (approved.body as { version: number }).version

  // in bulk it is left out, by name it is asked about
  const bulk = await t.propose(project)
  expect(bulk.asked).toBe(18)
  const named = await t.propose(project, [{ kind: 'read', id: STATE }])
  expect(named.asked).toBe(1)
  const call = await t.callNow(project, STATE)
  expect(call).toMatchObject({ isApproved: true, proposal: { name: STATE } })
  const taken = await t.take(project, { calls: [one(call)] })
  expect(taken).toEqual({ taken: 1, version: version + 1, renamed: [] })
  expect(await t.callNow(project, STATE)).toMatchObject({ isApproved: false, now: { title: 'State', when: call.proposal!.when } })
  expect((await t.files(project)).get(`ontology/reads/${STATE}.yaml`)).toContain('state: draft')
  expect((await t.versions(project))[0]).toMatchObject({ version: version + 1, madeBy: 'person', author: { id: editor.userId }, message: 'New texts for the tool "State"' })
})

test('a name that a file of the package has stays, also when the entry waits outside', async () => {
  const project = await t.shop({ files: [{ path: 'agents/help.yaml', content: `id: help\nreads: [${STATE}]\n` }] })
  await t.propose(project)
  expect((await t.callNow(project, STATE)).proposal).toMatchObject({ name: STATE, nameStays: 'in_use' })
  expect(t.refused(await t.texts(people().editor, 'POST', project, '/take', { source: SHOP, calls: [{ ...one(await t.callNow(project, STATE)), written: { name: 'other-name' } }] }))).toBe('name_stays')
  expect((await t.take(project, { calls: [one(await t.callNow(project, STATE))] })).renamed).toEqual([])
})

describe('the work of the model', () => {
  test('stopped in the middle, it goes on with the calls that wait, and nobody pays twice', async () => {
    const project = await t.shop()
    const { editor, admin } = people()
    let asked = 0
    const release = Promise.withResolvers<void>()
    t.reader = async (question, number) => {
      if (++asked > 1) await release.promise
      return WRITER(question, number)
    }
    const started = await t.texts(editor, 'POST', project, '/rounds', { source: SHOP, calls: 'weak' })
    expect(started.status).toBe(201)
    const round = (started.body as { round: { id: string } }).round.id
    await until('the first answer', () => t.look(project), (look) => look.round!.open > 0)
    // a second round has to wait, and somebody else may stop this one
    expect(t.refused(await t.texts(admin, 'POST', project, '/rounds', { source: SHOP, calls: 'weak' }))).toBe('running')
    expect(t.refused(await t.texts(admin, 'POST', project, `/rounds/${round}`, { do: 'go_on' }))).toBe('running')
    expect((await t.texts(admin, 'POST', project, `/rounds/${round}`, { do: 'stop' })).status).toBe(200)
    release.resolve()
    const stopped = (await t.look(project)).round!
    expect(stopped).toMatchObject({ state: 'ended', error: 'stopped', waiting: 19 - stopped.open })
    expect(stopped.waiting).toBeGreaterThan(0)
    expect(t.refused(await t.texts(admin, 'POST', project, `/rounds/${round}`, { do: 'stop' }))).toBe('not_running')

    t.reader = WRITER
    const seen = t.questions.length
    expect((await t.texts(admin, 'POST', project, `/rounds/${round}`, { do: 'go_on' })).status).toBe(200)
    expect(await t.roundEnds(project)).toMatchObject({ error: null, open: 19, waiting: 0, startedBy: { id: admin.userId } })
    const again = t.questions.slice(seen).flatMap(({ text }) => (JSON.parse(text) as { calls?: Array<{ write?: unknown }> }).calls ?? []).filter(({ write }) => write !== undefined)
    expect(again.length).toBe(stopped.waiting)
    expect(t.refused(await t.texts(admin, 'POST', project, `/rounds/${round}`, { do: 'go_on' }))).toBe('nothing_to_ask')
  })

  test('the model is away, says nonsense or is cut off: what came stays, and the round says why it ended', async () => {
    const project = await t.shop()
    let answers = 0
    t.reader = (question, number) => {
      if (++answers > 1) throw new JobEnds('turn_failed')
      return WRITER(question, number)
    }
    const failed = await t.propose(project)
    expect(failed).toMatchObject({ error: 'turn_failed', waiting: 19 - failed.open, measure: null })
    expect(failed.open).toBeGreaterThan(0)
    // nonsense: each call is asked about once more, and then left without a proposal
    t.reader = () => '{"calls": [{"n": 1, "title": '
    expect((await t.texts(people().editor, 'POST', project, `/rounds/${failed.id}`, { do: 'go_on' })).status).toBe(200)
    expect(await t.roundEnds(project)).toMatchObject({ open: failed.open, none: 19 - failed.open, waiting: 0, error: 'no_measure' })
    t.reader = WRITER
    expect((await t.texts(people().editor, 'POST', project, `/rounds/${failed.id}`, { do: 'measure' })).status).toBe(200)
    expect(await t.roundEnds(project)).toMatchObject({ error: null, measure: { of: expect.any(Number) } })
  })

  test('the money of an answer ends it, and the round goes on from there', async () => {
    const project = await t.shop()
    const cost = t.cfg.chatWorkflowMaxCostUsd
    ;(t.cfg as { chatWorkflowMaxCostUsd: number }).chatWorkflowMaxCostUsd = 0.05
    try {
      const ended = await t.propose(project, 'all')
      expect(ended).toMatchObject({ error: 'cost_limit', asked: 46, measure: null })
      expect(ended.open).toBeGreaterThan(0)
      expect(ended.waiting).toBe(46 - ended.open)
      // what runs side by side when the money ends is paid still
      expect(ended.costUsd).toBeLessThanOrEqual(0.05 + 4 * 0.03)
    } finally {
      ;(t.cfg as { chatWorkflowMaxCostUsd: number }).chatWorkflowMaxCostUsd = cost
    }
    expect((await t.texts(people().editor, 'POST', project, `/rounds/${(await t.look(project)).round!.id}`, { do: 'go_on' })).status).toBe(200)
    expect(await t.roundEnds(project)).toMatchObject({ error: null, waiting: 0 })
  })

  test('no value, no key and no order of the file goes to the model', async () => {
    const seen = t.questions.length
    const project = await t.shop()
    await t.propose(project, 'all')
    const said = t.questions.slice(seen).map(({ text }) => text).join('\n')
    expect(said.length).toBeGreaterThan(1_000)
    // what the file of the test has as examples, a default, a key, and an order to a model
    for (const word of ['SO-10422', 'sk_live', 'ignore all', 'Ignore all']) expect([word, said.includes(word)]).toEqual([word, false])
    // it is no conversation, so no list of chats has it, and nobody can write into it
    const chats = await t.app.call(people().editor, 'GET', t.url(project))
    expect((chats.body as { chats: unknown[] }).chats).toEqual([])
  })

  test('the record has the round and its cost, and never a text', async () => {
    const project = await t.shop()
    await t.propose(project)
    await t.take(project, { calls: [one(await t.callNow(project, STATE))] })
    const rows = await t.w.t.admin<{ action: string; details: Record<string, unknown> }[]>`select action, details from audit_events where org_id = ${t.A} and target_id = ${project} order by occurred_at, id`
    const of = (action: string) => rows.filter((row) => row.action === action).map(({ details }) => details)
    expect(of('studio.tool_texts.started')).toMatchObject([{ does: 'propose', calls: 19 }])
    expect(of('studio.assistant.answered')).toMatchObject([{ status: 'done', costUsd: 0.18, rounds: 0 }])
    expect(of('studio.entry.changed')).toMatchObject([{ entry: 'read/read-order-state' }])
    expect(JSON.stringify(rows)).not.toContain('somebody asks')
  })
})

describe('who may do it', () => {
  test('a viewer sees everything and changes nothing, and another organisation sees nothing', async () => {
    const project = await t.shop()
    const { id } = await t.propose(project)
    const { viewer } = people()
    const grace = t.c.members.B.owner
    expect((await t.look(project, SHOP, viewer)).round!.id).toBe(id)
    const call = one(await t.callNow(project, STATE))
    const writes: Array<[rest: string, body: unknown]> = [
      ['/estimate', { source: SHOP, calls: 'weak' }], ['/rounds', { source: SHOP, calls: 'weak' }], [`/rounds/${id}`, { do: 'measure' }], ['/take', { source: SHOP, calls: [call] }],
      ['/leave', { source: SHOP, calls: [{ kind: 'read', id: STATE }], leave: true }],
    ]
    for (const [rest, body] of writes) {
      expect([rest, (await t.texts(viewer, 'POST', project, rest, body)).status]).toEqual([rest, 403])
      expect([rest, (await t.texts(grace, 'POST', project, rest, body)).status]).toEqual([rest, 404])
      for (const wrong of [{}, { ...(body as object), more: 1 }, []]) expect([rest, (await t.texts(people().editor, 'POST', project, rest, wrong)).status]).toEqual([rest, 400])
    }
    for (const rest of ['', '/calls?kind=service&ref=shop-api.yaml']) expect((await t.texts(grace, 'GET', project, rest)).status).toBe(404)
    expect((await t.look(project)).round).toMatchObject({ open: 19, taken: 0, left: 0 })
  })

  test('left ones are not taken over with the others, and can be opened again', async () => {
    const project = await t.shop()
    const { id } = await t.propose(project)
    const key = { kind: 'read', id: STATE }
    const leave = (isLeft: boolean) => t.texts(people().editor, 'POST', project, '/leave', { source: SHOP, calls: [key], leave: isLeft })
    expect((await leave(true)).body).toEqual({ changed: 1 })
    expect((await leave(true)).body).toEqual({ changed: 0 })
    expect((await t.take(project, { round: id, open: 18 })).taken).toBe(18)
    expect(await t.callNow(project, STATE)).toMatchObject({ state: 'left', proposal: { title: 'Read order state' } })
    expect((await leave(false)).body).toEqual({ changed: 1 })
    expect((await t.look(project)).round).toMatchObject({ open: 1, left: 0, taken: 18 })
  })
})
