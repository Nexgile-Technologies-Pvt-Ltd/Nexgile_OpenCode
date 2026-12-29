/**
 * Studio asks which fields a company has in its systems, through a connected Runtime (CNX-8): which systems there are, the kinds of records, the
 * fields of one, what is kept of an answer, and who may ask. Run by `bun run test:platform studio-systems` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { FIELDS_LIMITS, type StudioLinkOrder } from '@nexgile/agent-spec/studio-link'
import { STUDIO_SYSTEMS_LIMITS, StudioRuntimeList, StudioSystemsPlaces, StudioSystemsWork, type StudioSystemsAsk } from '@nexgile/platform-client'
import type { FlagService } from '../../../flags/flags.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { mapWorld, type MapWorld } from '../../ontology/__tests__/map-world.ts'
import { MadeUpRuntime, REAL_AREA, TEST_AREA } from '../../runtimes/__tests__/made-up-runtime.ts'
import { watchRuntimes } from '../../runtimes/jobs.ts'
import { ORDER_DAYS, WAITS_MS } from '../../runtimes/orders.ts'

setDefaultTimeout(120_000)

type FieldsOrder = Extract<StudioLinkOrder, { do: 'fields' }>
const KINDS = { system: 'Salesforce', kinds: [{ kind: 'Case', title: 'Case' }, { kind: 'Machine__c', title: 'Maschine “groß”' }], more: 0 }
const FIELDS = {
  system: 'Salesforce', kind: 'Machine__c', title: 'Machine', more: 1,
  fields: [{ name: 'Name', title: 'Name', type: 'text', most: 80, isNeeded: true }, { name: 'Level__c', title: 'Contract level', type: 'choice', choices: [{ value: 'gold', title: 'Gold' }], about: 'What the customer pays for' }],
}
// the first two come from a program that knows only fields
const AREA = { ...TEST_AREA, systems: [{ connection: 'salesforce', app: 'salesforce' }, { connection: 'service-desk', app: 'zendesk', choices: 7 }, { connection: 'tracker', app: 'jira', choices: ['project', 'state'] }] }
const STATES = { system: 'Jira', of: 'state', within: { project: 'PAY' }, choices: [{ value: 'To Do', title: 'To Do' }, { value: '17', title: 'In progress', about: 'Shop' }], more: 2 }
const STATES_OF = { do: 'choices', of: 'state', within: { project: 'PAY' } } as const

let m: MapWorld
let A: MapWorld['c']['members']['A']
let crm: MadeUpRuntime
beforeAll(async () => {
  m = await mapWorld('systems')
  A = m.c.members.A
  crm = await runtime('Plant Nürnberg')
}, 120_000)
beforeEach(() => {
  m.w.clock.now += 130_000
})
afterAll(() => m?.w.close(), 60_000)

async function runtime(name: string, { takes = ['releases', 'fields'], link = 10, areas = [REAL_AREA, AREA] as object[] } = {}): Promise<MadeUpRuntime> {
  const made = await m.w.call(A.owner, 'POST', `/api/v1/orgs/${m.c.orgA.id}/studio/runtimes`, { name })
  expect(made.status).toBe(201)
  const program = new MadeUpRuntime(m.w, m.w.clock)
  Object.assign(program, { takes, link, areas })
  expect((await program.pair(made.body.pairing.code)).status).toBe(200)
  await program.news()
  return program
}
const url = (id: string, rest = '', org = m.c.orgA.id) => `/api/v1/orgs/${org}/studio/projects/${id}/systems${rest}`
const at = () => ({ runtimeId: crm.id, area: AREA.id, connection: 'salesforce' })
const FIELDS_OF = { do: 'fields', kind: 'Machine__c' } as const
async function ask(id: string, body: StudioSystemsAsk, who: Person = A.editor): Promise<StudioSystemsWork> {
  // a Runtime that is asked for something has to be heard of
  await crm.news()
  const answer = await m.w.call(who, 'POST', url(id, '/work'), body)
  expect([answer.status, answer.text.slice(0, 500)]).toEqual([201, expect.any(String)])
  return StudioSystemsWork.parse(answer.body)
}
async function refused(id: string, body: object, who: Person = A.editor) {
  await crm.news()
  const answer = await m.w.call(who, 'POST', url(id, '/work'), body)
  return [answer.status, answer.body.error?.code, answer.body.error?.details?.reason ?? null]
}
const work = async (id: string, workId: string, who: Person = A.viewer) => StudioSystemsWork.parse((await m.w.call(who, 'GET', url(id, `/work/${workId}`))).body)
const places = async (id: string, who: Person = A.editor) => StudioSystemsPlaces.parse((await m.w.call(who, 'GET', url(id))).body)
async function taken(): Promise<FieldsOrder> {
  const { orders } = await crm.news()
  expect(orders).toHaveLength(1)
  return orders[0] as FieldsOrder
}

describe('which systems can be asked', () => {
  test('those of areas for tests whose Runtime takes it; the others say why not', async () => {
    const id = await m.project([])
    const old = await runtime('Old', { link: 7 })
    const shy = await runtime('Shy', { takes: ['releases', 'tables'] })
    const bare = await runtime('Bare', { areas: [{ ...REAL_AREA, systems: AREA.systems }, TEST_AREA] })
    const { systems, others } = await places(id, A.viewer)
    expect(systems).toEqual(['salesforce', 'service-desk', 'tracker'].map((connection, n) => ({ ...at(), connection, app: ['salesforce', 'zendesk', 'jira'][n]!, choices: n === 2 ? ['project', 'state'] : [], runtime: 'Plant Nürnberg', isThere: true })))
    expect(others).toEqual([{ runtimeId: bare.id, runtime: 'Bare', why: 'no_system' }, { runtimeId: old.id, runtime: 'Old', why: 'too_old' }, { runtimeId: shy.id, runtime: 'Shy', why: 'not_taken' }])
    // the page of the Runtimes says that it takes this
    const list = await m.w.call(A.viewer, 'GET', `/api/v1/orgs/${m.c.orgA.id}/studio/runtimes`)
    expect(StudioRuntimeList.parse(list.body).runtimes.find(({ name }) => name === 'Plant Nürnberg')?.takes).toEqual(['releases', 'fields'])
    m.w.clock.now += 10 * 60_000
    expect((await places(id)).systems[0]!.isThere).toBe(false)
    expect(await m.w.call(A.editor, 'POST', url(id, '/work'), { do: 'kinds', ...at() })).toMatchObject({ status: 409, body: { error: { details: { reason: 'runtime_silent' } } } })
  })

  test('the limits of the page are those of the message', () => {
    expect([STUDIO_SYSTEMS_LIMITS.name, STUDIO_SYSTEMS_LIMITS.value, STUDIO_SYSTEMS_LIMITS.within]).toEqual([FIELDS_LIMITS.name, FIELDS_LIMITS.value, FIELDS_LIMITS.within])
  })
})

describe('the kinds of records and their fields', () => {
  test('are asked for, taken by the Runtime, and come back to everybody of the project, and nothing else that it sends', async () => {
    const id = await m.project([])
    const asked = await ask(id, { do: 'kinds', ...at() })
    expect(asked).toMatchObject({ do: 'kinds', kind: null, of: null, within: null, state: 'waiting', runtime: 'Plant Nürnberg', connection: 'salesforce', startedBy: { id: A.editor.userId }, message: null, result: null })
    expect(await taken()).toEqual({ do: 'fields', id: asked.id, link: 10, area: AREA.id, connection: 'salesforce', work: { do: 'kinds' } })
    expect((await work(id, asked.id)).state).toBe('running')
    expect((await crm.answer(asked.id, { result: { ...KINDS, records: [{ Name: 'a customer' }] } })).status).toBe(200)
    const done = await work(id, asked.id)
    expect(done).toMatchObject({ state: 'done', result: KINDS, endedAt: expect.any(String) })
    expect(done.result).not.toHaveProperty('records')

    const fields = await ask(id, { ...FIELDS_OF, ...at() })
    expect((await taken()).work).toEqual(FIELDS_OF)
    await crm.answer(fields.id, { result: { ...FIELDS, fields: FIELDS.fields.map((one) => ({ ...one, value: 'a customer' })) } })
    expect(await work(id, fields.id)).toMatchObject({ do: 'fields', kind: 'Machine__c', state: 'done', result: FIELDS })
    expect(JSON.stringify(await work(id, fields.id))).not.toContain('a customer')
  })

  test('what the Runtime says when it cannot, one that nobody takes, and an answer that nobody can read', async () => {
    const id = await m.project([])
    const first = await ask(id, { do: 'kinds', ...at() })
    await taken()
    await crm.answer(first.id, { failed: 'could_not_run', message: 'Salesforce takes no more calls today.' })
    expect(await work(id, first.id)).toMatchObject({ state: 'failed', message: 'Salesforce takes no more calls today.', result: null })

    // the answer to another question than the one that was asked
    for (const wrong of [{ fields: 'all' }, KINDS]) {
      const second = await ask(id, { ...FIELDS_OF, ...at() })
      await taken()
      await crm.answer(second.id, { result: wrong })
      expect(await work(id, second.id)).toMatchObject({ state: 'failed', message: expect.stringContaining('sent no result that Studio can read') })
    }

    const third = await ask(id, { do: 'kinds', ...at() })
    m.w.clock.now += WAITS_MS + 60_000
    await watchRuntimes(m.w.t.db, m.w.clock.now)
    expect(await work(id, third.id)).toMatchObject({ state: 'failed', message: expect.stringContaining('within 15 minutes') })
  })

  test('stopping ends it, twice too, and what comes later is not kept', async () => {
    const id = await m.project([])
    const { id: workId } = await ask(id, { do: 'kinds', ...at() })
    await taken()
    const stop = () => m.w.call(A.editor, 'POST', url(id, `/work/${workId}/stop`), {})
    expect((await stop()).body).toMatchObject({ state: 'stopped' })
    expect((await stop()).body).toMatchObject({ state: 'stopped' })
    await crm.answer(workId, { result: KINDS })
    expect(await work(id, workId)).toMatchObject({ state: 'stopped', result: null })
  })

  test('the same request twice makes one order', async () => {
    const id = await m.project([])
    await crm.news()
    const send = () => m.w.call(A.editor, 'POST', url(id, '/work'), { do: 'kinds', ...at() }, { 'idempotency-key': 'twice-the-same-request' })
    const [one, two] = [await send(), await send()]
    expect([one.status, two.body.id]).toEqual([201, one.body.id])
    await taken()
    await m.w.call(A.editor, 'POST', url(id, `/work/${one.body.id}/stop`), {})
  })
})

describe('what a company has set up there', () => {
  const tracker = () => ({ ...at(), connection: 'tracker' })
  test('is asked for within what is known, and comes back with names and numbers, and nothing else that the Runtime sends', async () => {
    const id = await m.project([])
    const asked = await ask(id, { ...STATES_OF, ...tracker() })
    expect(asked).toMatchObject({ ...STATES_OF, kind: null, state: 'waiting', connection: 'tracker', result: null })
    expect(await taken()).toEqual({ do: 'fields', id: asked.id, link: 10, area: AREA.id, connection: 'tracker', work: STATES_OF })
    expect((await crm.answer(asked.id, { result: { ...STATES, issues: ['a customer'], choices: STATES.choices.map((one) => ({ ...one, lead: 'a customer' })) } })).status).toBe(200)
    const done = await work(id, asked.id)
    expect(done).toMatchObject({ ...STATES_OF, state: 'done', result: STATES })
    expect(JSON.stringify(done)).not.toContain('a customer')
    // without anything that it is within
    const all = await ask(id, { do: 'choices', of: 'project', within: {}, ...tracker() })
    expect((await taken()).work).toEqual({ do: 'choices', of: 'project', within: {} })
    await crm.answer(all.id, { result: { system: 'Jira', of: 'project', within: {}, choices: [], more: 0 } })
    expect((await work(id, all.id)).result).toEqual({ system: 'Jira', of: 'project', within: {}, choices: [], more: 0 })
  })

  test('is not ordered from a program or a system that cannot say it', async () => {
    const id = await m.project([])
    const seen = [
      await refused(id, { ...STATES_OF, ...tracker(), of: 'board', within: {} }), await refused(id, { ...STATES_OF, ...at() }), await refused(id, { ...STATES_OF, ...at(), connection: 'service-desk' }),
      await refused(id, { ...STATES_OF, ...tracker(), connection: 'ledger' }),
    ]
    expect(seen.map(([status, , reason]) => `${status} ${reason}`)).toEqual(['409 choice_unknown', '409 choice_unknown', '409 choice_unknown', '409 no_system'])
    expect((await m.w.call(A.viewer, 'POST', url(id, '/work'), { ...STATES_OF, ...tracker() })).status).toBe(403)
    expect((await crm.news()).orders).toEqual([])
  })

  test('is no longer than the message allows, and a request of another form is refused before anything happens', async () => {
    const id = await m.project([])
    const many = Object.fromEntries(Array.from({ length: FIELDS_LIMITS.within + 1 }, (_, n) => [`w${n}`, 'x']))
    const bad = [{ of: '' }, { of: 'State' }, { of: 7 }, { within: undefined }, { within: 'PAY' }, { within: { project: '' } }, { within: { project: 7 } }, { within: { Project: 'PAY' } }, { within: { project: 'x'.repeat(FIELDS_LIMITS.value + 1) } }, { within: many }, { kind: 'Case' }]
    for (const wrong of bad) expect([JSON.stringify(wrong).slice(0, 80), (await refused(id, { ...STATES_OF, ...tracker(), ...wrong }))[0]]).toEqual([JSON.stringify(wrong).slice(0, 80), 400])
    const project = `<b>"PAY' or 1=1 🌍${'ü'.repeat(FIELDS_LIMITS.value - 30)}`
    const one = await ask(id, { ...STATES_OF, ...tracker(), within: { project } })
    expect((await taken()).work).toEqual({ ...STATES_OF, within: { project } })
    const choices = Array.from({ length: FIELDS_LIMITS.listed + 1 }, (_, n) => ({ value: `v${n}`, title: `Title ${n}` }))
    await crm.answer(one.id, { result: { ...STATES, within: { project }, choices } })
    expect(await work(id, one.id)).toMatchObject({ state: 'failed', message: expect.stringContaining('sent no result that Studio can read') })
    const two = await ask(id, { ...STATES_OF, ...tracker() })
    await taken()
    await crm.answer(two.id, { result: { ...STATES, choices: choices.slice(1) } })
    expect(((await work(id, two.id)).result as { choices: unknown[] }).choices).toHaveLength(FIELDS_LIMITS.listed)
  })
})

describe('who may, and what is no request', () => {
  test('a viewer sees and asks nothing, another organisation finds nothing, and neither does another project', async () => {
    const id = await m.project([])
    const { id: workId } = await ask(id, { do: 'kinds', ...at() })
    await taken()
    for (const [method, rest, body] of [['POST', '/work', { do: 'kinds', ...at() }], ['POST', `/work/${workId}/stop`, {}]] as const) expect((await m.w.call(A.viewer, method, url(id, rest), body)).status).toBe(403)
    const { B } = m.c.members
    for (const [method, rest, body] of [['GET', '', undefined], ['GET', `/work/${workId}`, undefined], ['POST', '/work', { do: 'kinds', ...at() }], ['POST', `/work/${workId}/stop`, {}]] as const) {
      expect((await m.w.call(B.owner, method, url(id, rest), body)).status).toBe(404)
      expect((await m.w.call(B.owner, method, url(id, rest, m.c.orgB.id), body)).status).toBe(404)
    }
    const other = await m.project([])
    expect((await m.w.call(A.editor, 'GET', url(other, `/work/${workId}`))).status).toBe(404)
    expect((await m.w.call(A.editor, 'POST', url(other, `/work/${workId}/stop`), {})).status).toBe(404)
    // and it is no work with a database
    expect((await m.w.call(A.editor, 'GET', m.url(id, `/databases/work/${workId}`))).status).toBe(404)
    expect((await work(id, workId)).state).toBe('running')
    await crm.answer(workId, { result: KINDS })
  })

  test('another connection, a real area and a Runtime that does not take it are refused with a reason', async () => {
    const id = await m.project([])
    const shy = await runtime('Shy again', { takes: ['releases', 'tables'] })
    const old = await runtime('Old again', { link: 7 })
    const kinds = { do: 'kinds', ...at() }
    const seen = [
      await refused(id, { ...kinds, connection: 'ledger' }), await refused(id, { ...kinds, area: REAL_AREA.id }), await refused(id, { ...kinds, area: 'nowhere' }),
      await refused(id, { ...kinds, runtimeId: shy.id }), await refused(id, { ...kinds, runtimeId: old.id }), await refused(id, { ...kinds, runtimeId: Bun.randomUUIDv7() }),
    ]
    expect(seen.map(([status, , reason]) => `${status} ${reason}`)).toEqual(['409 no_system', '409 area_not_for_tests', '409 area_unknown', '409 order_not_taken', '409 runtime_too_old', '404 null'])
    // nothing of it was ordered
    expect((await crm.news()).orders).toEqual([])
  })

  test('a body that is empty, too large, of another type or with a field too many is refused before anything happens', async () => {
    const id = await m.project([])
    const bad = [{}, { do: 'records', ...at() }, { do: 'fields', ...at() }, { ...FIELDS_OF, ...at(), kind: '' }, { ...FIELDS_OF, ...at(), kind: 'x'.repeat(301) }, { ...FIELDS_OF, ...at(), kind: 7 }, { do: 'kinds', ...at(), kind: 'Case' }, { ...FIELDS_OF, ...at(), query: 'SELECT Id' }, { do: 'kinds', ...at(), area: '' }]
    for (const body of bad) expect([JSON.stringify(body).slice(0, 120), (await refused(id, body))[0]]).toEqual([JSON.stringify(body).slice(0, 120), 400])
    // the longest name goes through as it is, whatever stands in it
    const kind = `Case' OR "1"="1 <b>🌍${'ü'.repeat(270)}`
    const { id: workId } = await ask(id, { do: 'fields', ...at(), kind })
    expect((await taken()).work).toEqual({ do: 'fields', kind })
    await m.w.call(A.editor, 'POST', url(id, `/work/${workId}/stop`), {})
  })

  test('while studio.gaps.cnx is off, nobody asks', async () => {
    const id = await m.project([])
    const { flags } = m.w.deps
    const firstDisabled = flags.firstDisabled.bind(flags)
    flags.firstDisabled = ((keys, subject) => (keys.includes('studio.gaps.cnx') ? 'studio.gaps.cnx' : firstDisabled(keys, subject))) satisfies FlagService['firstDisabled']
    try {
      for (const [method, rest, body] of [['GET', '', undefined], ['POST', '/work', { do: 'kinds', ...at() }], ['GET', `/work/${Bun.randomUUIDv7()}`, undefined], ['POST', `/work/${Bun.randomUUIDv7()}/stop`, {}]] as const) {
        expect((await m.w.call(A.owner, method, url(id, rest), body)).body.error).toMatchObject({ code: 'feature_disabled', details: { flag: 'studio.gaps.cnx' } })
      }
    } finally {
      flags.firstDisabled = firstDisabled
    }
  })

  test('what was asked and what came back stand encrypted, are written down as asked, and go after 30 days', async () => {
    const id = await m.project([])
    const { id: workId } = await ask(id, { do: 'fields', ...at(), kind: 'a_name_nobody_else_may_read' })
    await taken()
    await crm.answer(workId, { result: { ...FIELDS, title: 'a_name_nobody_else_may_read' } })
    const [row] = await m.w.t.admin`select encode(order_encrypted, 'escape') || encode(answer_encrypted, 'escape') as text from studio_runtime_orders where id = ${workId}`
    expect(row!.text).not.toContain('a_name_nobody')
    const events = await m.w.t.admin<Array<{ action: string; details: Record<string, unknown> }>>`select action, details from audit_events where org_id = ${m.c.orgA.id} and details->>'orderId' = ${workId}`
    expect(events.map(({ action, details }) => [action, details.kind, details.projectId])).toEqual([['studio.runtime.ordered', 'fields', id]])
    expect(JSON.stringify(events)).not.toContain('a_name_nobody')
    m.w.clock.now += (ORDER_DAYS + 1) * 86_400_000
    await watchRuntimes(m.w.t.db, m.w.clock.now)
    expect(await m.w.t.admin`select 1 from studio_runtime_orders where id = ${workId}`).toHaveLength(0)
  })
})
