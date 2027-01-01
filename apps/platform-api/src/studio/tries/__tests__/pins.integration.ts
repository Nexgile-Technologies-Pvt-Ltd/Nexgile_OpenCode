/**
 * Pinned answers for tries (FLW-10) on PostgreSQL through platform-api: an answer of a try is copied, kept for one person or for the project, and
 * goes with the order of the next try. That the Runtime does no step and asks no system that has one is
 * apps/agent-runtime/src/__tests__/tries.integration.ts. Run by `bun run test:platform studio/tries/__tests__/pins` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { StudioLinkOrder } from '@nexgile/agent-spec/studio-link'
import { ORG_ROLES, STUDIO_TRIES_ROUTES, STUDIO_TRY_PIN_LIMITS as L, STUDIO_TRY_PIN_ROUTES, StudioRuntimeMade, StudioRuntimeList, type StudioNewTry, type StudioNewTryPin, type StudioTryPin } from '@nexgile/platform-client'
import { oneAfterTheOther } from '../../../../test/helpers/at-once.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { rotateOrg } from '../../../modules/keys/rotation.ts'
import { MadeUpRuntime, madeUpResult, TEST_AREA } from '../../runtimes/__tests__/made-up-runtime.ts'
import { watchRuntimes } from '../../runtimes/jobs.ts'

setDefaultTimeout(120_000)

const FLAG = 'studio.gaps.flw'
const DAY = 86_400_000
let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let program: MadeUpRuntime
let projectId = ''
let n = 0

type Sent = { status: number; body: any; text: string }
const at = (what: string, rest = '', project = projectId, orgId = A) => `/api/v1/orgs/${orgId}/studio/projects/${project}/${what}${rest}`
const refusal = ({ status, body }: Sent) => [status, body?.error?.code, body?.error?.details?.reason ?? body?.error?.details?.limit ?? null]
const editor = () => c.members.A.editor

async function connected(link: number): Promise<MadeUpRuntime> {
  const { pairing } = StudioRuntimeMade.parse((await w.call(c.members.A.admin, 'POST', `/api/v1/orgs/${A}/studio/runtimes`, { name: `Plant ${++n}` })).body)
  const made = new MadeUpRuntime(w, w.clock)
  made.link = link
  expect((await made.pair(pairing.code, {}, `10.9.1.${n}`)).status).toBe(200)
  await made.news()
  return made
}
async function newProject(orgId = A, who: Person = editor()): Promise<string> {
  const res = await w.call(who, 'POST', `/api/v1/orgs/${orgId}/studio/projects`, { title: 'Refunds', files: [{ path: 'agents/reader.yaml', content: 'id: reader\n' }] })
  expect(res.status).toBe(201)
  return res.body.id
}
const begin = (over: Partial<StudioNewTry> = {}, who: Person = editor()): Promise<Sent> =>
  w.call(who, 'POST', at('tries'), { runtimeId: program.id, area: TEST_AREA.id, version: 1, start: { kind: 'workflow', id: 'refund' }, models: [null], input: { invoice: 'R-17' }, ...over })
async function orderOf(sent: Sent): Promise<Extract<StudioLinkOrder, { do: 'try' }>> {
  expect([sent.status, sent.status === 201 ? '' : sent.text]).toEqual([201, ''])
  const { id } = STUDIO_TRIES_ROUTES['studio.tries.start'].response.parse(sent.body).tries[0]!
  const order = (await program.news()).orders.find((one) => one.id === id)
  if (order?.do !== 'try') throw new Error('no order')
  return order
}

const DONE = { state: 'done', endedAt: '2026-12-26T10:00:05.000Z' } as const
/** A try that is over, with each kind of answer in it. */
async function tried(over: Partial<StudioNewTry> = {}, letter: unknown = { invoice: 'R-17', amount: '40.00' }): Promise<string> {
  const { id } = await orderOf(await begin(over))
  await program.progress(id, {
    steps: [
      {
        key: 'read-letter', kind: 'agent', ...DONE, output: { value: letter },
        tools: [
          { key: 'read-letter/tool-1', kind: 'read', id: 'get-invoice', input: { value: { id: 'R-17' } }, state: 'done', output: { value: { id: 'R-17', total: '40.00' } }, problem: null },
          { key: 'read-letter/tool-2', kind: 'read', id: 'get-customer', input: { value: {} }, state: 'refused', output: null, problem: { code: 'not_named', message: 'The agent may not read this.' } },
          { key: 'read-letter/tool-3', kind: 'action', id: 'book-refund', input: { value: {} }, state: 'done', output: { value: { booked: true } }, problem: null },
          { key: 'read-letter/tool-4', kind: 'read', id: 'list-invoices', input: { value: {} }, state: 'done', output: { cut: '[{"id":', bytes: 90_000 }, problem: null },
        ],
      },
      { key: 'read-letter/clerk/1', id: 'clerk', kind: 'agent', ...DONE, output: { value: { found: true } } },
      { key: 'check/back-2', id: 'check', kind: 'rule', ...DONE, output: { value: { row: 1 } } },
      { key: 'pay>look/3', id: 'look', kind: 'read', ...DONE, output: { value: { open: false } } },
      { key: 'long', kind: 'agent', ...DONE, output: { cut: '{"text":"…', bytes: 200_000 } },
      { key: 'book', kind: 'action', ...DONE, output: { value: { booked: true } } },
      { key: 'later', kind: 'wait', ...DONE, output: null },
      { key: 'letter', kind: 'wait', ...DONE, output: { value: { text: 'hello' } } },
      { key: 'last', kind: 'agent', state: 'running' },
    ],
  })
  await program.answer(id, { result: madeUpResult() })
  return id
}
const add = (body: Partial<StudioNewTryPin> & { tryId: string }, who: Person = editor()): Promise<Sent> => w.call(who, 'POST', at('try-pins'), { step: 'read-letter', for: 'me', ...body })
async function pin(body: Partial<StudioNewTryPin> & { tryId: string }, who: Person = editor()): Promise<StudioTryPin> {
  const res = await add(body, who)
  expect([res.status, res.status === 201 ? '' : res.text]).toEqual([201, ''])
  return STUDIO_TRY_PIN_ROUTES['studio.tryPins.add'].response.parse(res.body)
}
const list = async (who: Person = editor()): Promise<StudioTryPin[]> => STUDIO_TRY_PIN_ROUTES['studio.tryPins.list'].response.parse((await w.call(who, 'GET', at('try-pins'))).body).pins

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'flw10')
  A = c.orgA.id
  program = await connected(5)
  projectId = await newProject()
}, 120_000)
beforeEach(async () => {
  w.clock.now += 61_000
  await w.t.admin`delete from studio_try_pins`
  await w.t.admin`delete from studio_runtime_orders`
  await program?.news()
})
afterAll(async () => {
  await w?.deps.studioLink.close()
  await w?.close()
}, 60_000)

test('who may do what: every member sees the list, a viewer changes nothing, and nobody else hears of it', async () => {
  const theirs = await newProject(c.orgB.id, c.members.B.editor)
  for (const role of ORG_ROLES) {
    const tryId = await tried()
    const { id } = await pin({ tryId, for: 'project' })
    const calls = [['GET', '', undefined, 200], ['POST', '', { tryId, step: 'check/back-2', for: 'project' }, 201], ['DELETE', `/${id}`, undefined, 200]] as const
    for (const [method, rest, body, ok] of calls) {
      const before = await w.t.admin`select id from studio_try_pins order by id`
      for (const path of [at('try-pins', rest), ...(rest === '' ? [] : [at('try-pins', rest, theirs, c.orgB.id)])]) {
        const foreign = await w.call(c.members.B[role], method, path, body)
        expect([role, method, foreign.status]).toEqual([role, method, method !== 'GET' && role === 'viewer' && path.includes(c.orgB.id) ? 403 : 404])
      }
      expect((await w.call(null, method, at('try-pins', rest), body)).status).toBe(401)
      expect(await w.t.admin`select id from studio_try_pins order by id`).toEqual(before)
      const res = await w.call(c.members.A[role], method, at('try-pins', rest), body)
      expect([role, method, res.status]).toEqual([role, method, method !== 'GET' && role === 'viewer' ? 403 : ok])
      if (res.status === 200 && method === 'DELETE') expect(STUDIO_TRY_PIN_ROUTES['studio.tryPins.delete'].response.parse(res.body)).toEqual({})
    }
    w.clock.now += 61_000
    await w.t.admin`delete from studio_try_pins`
    await program.news()
  }
})

describe('an answer is pinned', () => {
  test('the service copies what the step or the system gave, and says where it is from; the same again takes its place', async () => {
    const tryId = await tried()
    const first = await pin({ tryId })
    expect(first).toEqual({
      id: first.id, for: 'me', what: { kind: 'step', workflow: 'refund', step: 'read-letter' }, output: { invoice: 'R-17', amount: '40.00' }, from: { tryId, at: DONE.endedAt },
      pinnedBy: { id: editor().userId, name: expect.any(String) }, pinnedAt: new Date(w.clock.now).toISOString(),
    } as StudioTryPin)
    const read = await pin({ tryId, read: 'read-letter/tool-1' })
    expect([read.what, read.output]).toEqual([{ kind: 'read', read: 'get-invoice' }, { id: 'R-17', total: '40.00' }])
    // of a step that was done again, its place; and one in a loop of a workflow that a step started
    expect((await pin({ tryId, step: 'check/back-2' })).what).toEqual({ kind: 'step', workflow: 'refund', step: 'check' })
    expect((await pin({ tryId, step: 'pay>look/3' })).what).toEqual({ kind: 'step', workflow: 'refund', step: 'pay>look/3' })
    expect((await pin({ tryId, step: 'letter' })).output).toEqual({ text: 'hello' })
    w.clock.now += 1_000
    const again = await pin({ tryId })
    expect(again.id).not.toBe(first.id)
    expect((await list()).map(({ id }) => id)).toHaveLength(5)
    expect((await list())[0]!.id).toBe(again.id)
  })

  test('what changes something, gave nothing, is too long or is no step of the workflow has no pin', async () => {
    const tryId = await tried()
    const refused: Array<[Partial<StudioNewTryPin>, unknown[]]> = [
      [{ step: 'book' }, [409, 'conflict', 'not_pinnable']],
      [{ read: 'read-letter/tool-3' }, [409, 'conflict', 'not_pinnable']],
      [{ step: 'read-letter/clerk/1' }, [409, 'conflict', 'not_pinnable']],
      [{ step: 'later' }, [409, 'conflict', 'not_pinnable']],
      [{ step: 'last' }, [409, 'conflict', 'nothing_to_pin']],
      [{ read: 'read-letter/tool-2' }, [409, 'conflict', 'nothing_to_pin']],
      [{ step: 'long' }, [409, 'conflict', 'pin_too_large']],
      [{ read: 'read-letter/tool-4' }, [409, 'conflict', 'pin_too_large']],
      [{ step: 'nowhere' }, [404, 'not_found', null]],
      [{ read: 'nowhere' }, [404, 'not_found', null]],
      [{ tryId: Bun.randomUUIDv7() }, [404, 'not_found', null]],
      [{ step: '' }, [400, 'validation_failed', null]],
    ]
    for (const [body, why] of refused) expect([body, refusal(await add({ tryId, ...body }))]).toEqual([body, why])
    // an answer is never taken from the request
    expect(refusal(await add({ tryId, output: { total: '1.00' } } as never))).toEqual([400, 'validation_failed', null])
    expect(await list()).toEqual([])
    // a try of one agent alone has no step of a workflow, but its systems answered all the same
    const alone = await tried({ start: { kind: 'agent', id: 'reader' } })
    expect(refusal(await add({ tryId: alone }))).toEqual([409, 'conflict', 'not_pinnable'])
    expect((await pin({ tryId: alone, read: 'read-letter/tool-1' })).what).toEqual({ kind: 'read', read: 'get-invoice' })
    // a try of another project
    const here = projectId
    projectId = await newProject()
    expect(refusal(await add({ tryId }))).toEqual([404, 'not_found', null])
    projectId = here
  })

  test('mine are told to nobody else and taken out by nobody else; those of the project are everybody\'s', async () => {
    const tryId = await tried()
    const mine = await pin({ tryId })
    const shared = await pin({ tryId, for: 'project' })
    const admin = c.members.A.admin
    expect((await list()).map(({ id }) => id).toSorted()).toEqual([mine.id, shared.id].toSorted())
    expect((await list(admin)).map(({ id }) => id)).toEqual([shared.id])
    expect((await w.call(admin, 'DELETE', at('try-pins', `/${mine.id}`))).status).toBe(404)
    expect((await w.call(admin, 'DELETE', at('try-pins', `/${shared.id}`))).status).toBe(200)
    expect((await list()).map(({ id }) => id)).toEqual([mine.id])
    // a colleague cannot begin a try with it either
    expect(refusal(await begin({ pins: [mine.id] }, admin))).toEqual([409, 'conflict', 'pin_gone'])
  })

  test('at the same moment from two windows: one is left', async () => {
    const tryId = await tried()
    const all = await Promise.all(Array.from({ length: 6 }, () => add({ tryId })))
    expect(all.map(({ status }) => status)).toEqual(all.map(() => 201))
    expect(await list()).toHaveLength(1)
  })

  test('pinned once more while somebody takes me out, or the try goes: neither stops the other', async () => {
    const tryId = await tried()
    await pin({ tryId })
    const me = editor().userId
    const withMember = await oneAfterTheOther(w, (tx) => tx`select 1 from memberships where org_id = ${A} and user_id = ${me} for update`, () => add({ tryId }), (tx) => tx`delete from studio_try_pins where org_id = ${A} and user_id = ${me}`)
    expect(withMember.status).toBe(201)
    const withTry = await oneAfterTheOther(w, (tx) => tx`select 1 from studio_tries where org_id = ${A} and id = ${tryId} for update`, () => add({ tryId }), (tx) => tx`update studio_try_pins set from_try = null where org_id = ${A} and from_try = ${tryId}`)
    expect(withTry.status).toBe(201)
    expect(await list()).toHaveLength(1)
  })

  test('there is an end to how many and how much, for each holder', async () => {
    const tryId = await tried()
    const { userId } = editor()
    const fill = (count: number, bytes: number) => w.t.admin`
      insert into studio_try_pins (org_id, id, project_id, user_id, place_hash, pin_encrypted, bytes, answered_at, pinned_at, used_at)
      select ${A}, gen_random_uuid(), ${projectId}, ${userId}, sha256(i::text::bytea), 'x', ${bytes}, now(), now(), now() from generate_series(1, ${count}::int) i`
    await fill(L.each, 1)
    expect(refusal(await add({ tryId }))).toEqual([422, 'limit_reached', 'studio_try_pins'])
    await w.t.admin`delete from studio_try_pins`
    await fill(6, Math.floor(L.allBytes / 6))
    expect(refusal(await add({ tryId }))).toEqual([422, 'limit_reached', 'studio_try_pins_bytes'])
    // the project has a room of its own
    expect((await add({ tryId, for: 'project' }, c.members.A.admin)).status).toBe(201)
    await w.t.admin`delete from studio_try_pins`
  })

  test('one answer can be as long as the limit says, and not a byte longer', async () => {
    const long = (bytes: number) => ({ text: 'a'.repeat(bytes - JSON.stringify({ text: '' }).length) })
    expect((await pin({ tryId: await tried({}, long(L.bytes)) })).output).toEqual(long(L.bytes))
    w.clock.now += 61_000
    const over = await add({ tryId: await tried({}, long(L.bytes + 1)) })
    expect([...refusal(over), over.body.error.details.max]).toEqual([422, 'limit_reached', 'studio_try_pin_bytes', L.bytes])
    expect(over.body.error.message).toContain('100 KB')
    // the one before is still there
    expect(await list()).toHaveLength(1)
  })
})

describe('the next try', () => {
  test('gets the ones that were named for it, and says how many; without a name it gets none', async () => {
    const tryId = await tried()
    const [step, read] = [await pin({ tryId, step: 'pay>look/3' }), await pin({ tryId, read: 'read-letter/tool-1', for: 'project' })]
    const sent = await begin({ pins: [step.id, read.id], models: [null, 'main'] })
    expect(sent.body.tries.map(({ pins }: { pins: number }) => pins)).toEqual([2, 2])
    const order = await orderOf(sent)
    expect(order.link).toBe(5)
    expect(order.pins).toEqual({ steps: [{ step: 'pay>look/3', output: { open: false } }], reads: [{ read: 'get-invoice', output: { id: 'R-17', total: '40.00' } }] })
    await w.t.admin`delete from studio_runtime_orders`
    const plain = await orderOf(await begin())
    expect([plain.link, plain.pins]).toEqual([1, undefined])
  })

  test('goes on from the one before with pins too', async () => {
    const tryId = await tried()
    const { id } = await pin({ tryId, read: 'read-letter/tool-1' })
    const order = await orderOf(await begin({ input: undefined, from: { tryId, step: 'check' }, pins: [id] }))
    expect([order.from?.step, order.pins?.reads.length]).toEqual(['check', 1])
  })

  test('begins while somebody removes the Runtime: neither stops the other', async () => {
    const { id } = await pin({ tryId: await tried() })
    const sent = await oneAfterTheOther(w, (tx) => tx`select 1 from studio_runtimes where org_id = ${A} and id = ${program.id} for update`, () => begin({ pins: [id] }), (tx) => tx`update studio_try_pins set from_try = null where org_id = ${A} and id = ${id}`)
    expect(sent.status).toBe(201)
  })

  test('is refused with a sentence where a pin has no place', async () => {
    const tryId = await tried()
    const [step, read, both] = [await pin({ tryId }), await pin({ tryId, read: 'read-letter/tool-1' }), await pin({ tryId, for: 'project' })]
    expect(refusal(await begin({ pins: [Bun.randomUUIDv7()] }))).toEqual([409, 'conflict', 'pin_gone'])
    expect(refusal(await begin({ pins: [step.id, both.id] }))).toEqual([409, 'conflict', 'pin_twice'])
    expect(refusal(await begin({ pins: [step.id, step.id] }))).toEqual([400, 'validation_failed', null])
    expect(refusal(await begin({ pins: [step.id], start: { kind: 'workflow', id: 'other' } }))).toEqual([409, 'conflict', 'pin_elsewhere'])
    expect(refusal(await begin({ pins: [step.id], start: { kind: 'agent', id: 'reader' } }))).toEqual([409, 'conflict', 'pin_elsewhere'])
    expect(refusal(await begin({ pins: [read.id], start: { kind: 'step', id: 'refund', step: 'sums' } }))).toEqual([409, 'conflict', 'pin_elsewhere'])
    expect((await begin({ pins: [read.id], start: { kind: 'agent', id: 'reader' } })).status).toBe(201)
  })

  test('an older Runtime takes tries without pins, and the page knows it before', async () => {
    const older = await connected(4)
    const { id } = await pin({ tryId: await tried() })
    expect(refusal(await begin({ runtimeId: older.id, pins: [id] }))).toEqual([409, 'conflict', 'runtime_too_old'])
    expect((await begin({ runtimeId: older.id })).status).toBe(201)
    const { runtimes } = StudioRuntimeList.parse((await w.call(editor(), 'GET', `/api/v1/orgs/${A}/studio/runtimes`)).body)
    const pins = (runtimeId: string) => Object.fromEntries(runtimes.find((one) => one.id === runtimeId)!.areas.map((area) => [area.id, area.pins]))
    expect(pins(older.id)).toEqual({ finance: false, 'try-out': false })
    expect(pins(program.id)).toEqual({ finance: false, 'try-out': true })
  })
})

describe('how long it stays, and who can read it', () => {
  test('longer than its try, until no try had it for 90 days', async () => {
    const tryId = await tried()
    const { id } = await pin({ tryId })
    await watchRuntimes(w.t.db, w.clock.now + 31 * DAY)
    expect((await list())[0]!.from).toEqual({ tryId: null, at: DONE.endedAt })
    // it was pinned 80 days ago, and now a try has it
    await w.t.admin`update studio_try_pins set used_at = used_at - interval '80 days', pinned_at = pinned_at - interval '80 days'`
    await orderOf(await begin({ pins: [id] }))
    await watchRuntimes(w.t.db, w.clock.now + L.days * DAY - 1)
    expect(await list()).toHaveLength(1)
    await watchRuntimes(w.t.db, w.clock.now + L.days * DAY + 1)
    expect(await list()).toEqual([])
  })

  test('the database has no word of it that somebody can read, also not of its place, and a new key opens it', async () => {
    const tryId = await tried()
    await pin({ tryId, step: 'pay>look/3', for: 'project' })
    const [row] = await w.t.admin`select studio_try_pins::text as text, encode(pin_encrypted, 'escape') as sealed from studio_try_pins`
    for (const word of ['look', 'open', 'refund']) expect(`${row.text} ${row.sealed}`).not.toContain(word)
    const before = await list()
    expect((await rotateOrg(w.deps.db, w.deps.keys.keyring, A)).failures).toEqual([])
    expect(await list()).toEqual(before)
  })

  test('mine go when I leave the organisation; one that I pinned for the project stays, without my name', async () => {
    const tryId = await tried()
    const member = c.members.A.admin
    await pin({ tryId }, member)
    const shared = await pin({ tryId, for: 'project' }, member)
    await w.t.admin.begin(async (tx) => {
      await tx`create temp table left_one on commit drop as select * from memberships where org_id = ${A} and user_id = ${member.userId}`
      await tx`delete from memberships where org_id = ${A} and user_id = ${member.userId}`
      expect((await tx`select id from studio_try_pins`).map(({ id }: { id: string }) => id)).toEqual([shared.id])
      await tx`insert into memberships select * from left_one`
    })
  })
})

test('while the part is off, there are no pins, and a try without them begins as before', async () => {
  const setFlag = async (on: boolean) => {
    await w.t.admin`delete from feature_flags where key = ${FLAG}`
    await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${FLAG}, ${{ enabled: on, ...(on && { percent: 100 }) }}::jsonb, now(), 'test')`
    await w.deps.flags.refresh()
  }
  const tryId = await tried()
  const { id } = await pin({ tryId })
  await setFlag(false)
  try {
    const off = [403, 'feature_disabled', FLAG]
    const seen = ({ status, body }: Sent) => [status, body?.error?.code, body?.error?.details?.flag]
    expect(seen(await w.call(editor(), 'GET', at('try-pins')))).toEqual(off)
    expect(seen(await add({ tryId }))).toEqual(off)
    expect(seen(await w.call(editor(), 'DELETE', at('try-pins', `/${id}`)))).toEqual(off)
    expect(seen(await begin({ pins: [id] }))).toEqual(off)
    expect((await orderOf(await begin())).pins).toBeUndefined()
  } finally {
    await setFlag(true)
  }
  expect((await list()).map((one) => one.id)).toEqual([id])
})
