/**
 * Somebody talks with an agent of a draft (CHT-6), on PostgreSQL through platform-api with a made-up Runtime: who may, what each order says of the messages before
 * it, how a conversation is read again, and that nobody writes over the message of somebody else. What the Runtime does with a message is
 * apps/agent-runtime/src/__tests__/tries-chat.integration.ts. Run by `bun run test:platform studio/tries/__tests__/try-chats` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { unpackPackage } from '@nexgile/agent-spec/release'
import { MOST_OF_EMAIL, PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { TRY_LIMITS, TRY_TOLD, trySheetKey } from '@nexgile/agent-spec/studio-link'
import { ORG_ROLES, STUDIO_TRIES_ROUTES, STUDIO_TRY_LIMITS as L, StudioRuntimeList, StudioRuntimeMade, StudioTryChat, StudioTryChats, StudioTryLook, type StudioTry, type StudioTryMessage } from '@nexgile/platform-client'
import { authHeaders } from '../../../../test/helpers/sign-in.ts'
import { BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { MadeUpRuntime, madeUpResult, REAL_AREA, TEST_AREA } from '../../runtimes/__tests__/made-up-runtime.ts'

setDefaultTimeout(120_000)
const FLAG = 'studio.gaps.cht'
const FILES_FLAG = 'studio.gaps.fil'
const CHAT_AREA = { ...TEST_AREA, chat: true, files: true, models: ['main', 'small', 'large', 'other'].map((role) => ({ role, model: `${role}-1` })) }

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let editor: Person
let program: MadeUpRuntime
let projectId = ''
let n = 0

const tries = (rest = '', project = projectId, orgId = A) => `/api/v1/orgs/${orgId}/studio/projects/${project}/tries${rest}`
const refusal = (sent: { status: number; body: any }) => [sent.status, sent.body?.error?.code, sent.body?.error?.details?.reason ?? sent.body?.error?.details?.limit ?? sent.body?.error?.details?.flag ?? sent.body?.error?.details?.[0]?.path ?? null]

async function connected(link = 7, orgId = A, who: Person = c.members.A.admin): Promise<MadeUpRuntime> {
  const { pairing } = StudioRuntimeMade.parse((await w.call(who, 'POST', `/api/v1/orgs/${orgId}/studio/runtimes`, { name: `Plant ${++n}` })).body)
  const made = new MadeUpRuntime(w, w.clock)
  made.link = link
  made.areas = link < 7 ? [REAL_AREA, TEST_AREA] : [REAL_AREA, CHAT_AREA, { ...CHAT_AREA, id: 'without', chat: false }, { ...CHAT_AREA, id: 'second' }]
  expect((await made.pair(pairing.code, {}, `10.9.0.${n}`)).status).toBe(200)
  await made.news()
  return made
}
async function newProject(orgId = A, who = editor): Promise<string> {
  const res = await w.call(who, 'POST', `/api/v1/orgs/${orgId}/studio/projects`, { title: 'Help desk', files: [{ path: 'agents/desk.yaml', content: 'id: desk\n' }] })
  expect(res.status).toBe(201)
  return res.body.id
}
async function flag(key: string, on: boolean): Promise<void> {
  await w.t.admin`delete from feature_flags where key = ${key}`
  await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: on, ...(on && { percent: 100 }) }}::jsonb, now(), 'test')`
  await w.deps.flags.refresh()
}

const AS = { roles: ['employee'] }
const body = (chat: Partial<StudioTryMessage>, over: object = {}) => ({ runtimeId: program.id, area: CHAT_AREA.id, version: 1, start: { kind: 'agent', id: 'desk' }, models: [null], chat, ...over })
const send = (chat: Partial<StudioTryMessage>, over: object = {}, who = editor, project = projectId) => w.call(who, 'POST', tries('', project), body(chat, over))
/** The Runtime has it now. */
async function said(chat: Partial<StudioTryMessage>, over: object = {}, who = editor, project = projectId): Promise<StudioTry[]> {
  const res = await send(chat, over, who, project)
  expect([res.status, res.status === 201 ? '' : res.text]).toEqual([201, ''])
  return STUDIO_TRIES_ROUTES['studio.tries.start'].response.parse(res.body).tries
}
const orders = async () => (await program.news()).orders.flatMap((order) => (order.do === 'try' ? [order] : []))
/** The Runtime takes everything, answers it, and tells what it cost. */
async function answered(...given: Array<Partial<StudioTry> | [Partial<StudioTry>, object]>): Promise<void> {
  await program.news()
  for (const [one, over = {}] of given.map((entry) => (Array.isArray(entry) ? entry : [entry] as [Partial<StudioTry>, object?]))) {
    expect((await program.progress(one.id!, { steps: [{ key: 'answer', kind: 'agent', talk: { text: `To ${one.model}`, by: 'agent', sources: [], firstWordMs: 12, waitedMs: 0 } }, { key: TRY_TOLD, kind: 'agent', input: { value: { instructions: 'You are friendly.' } } }] })).status).toBe(200)
    expect((await program.answer(one.id!, { result: madeUpResult({ output: null, ...over }) })).status).toBe(200)
  }
}
/** One whole message, with its answers. */
async function talk(text: string, over: object = {}, chat: Partial<StudioTryMessage> = { as: AS }): Promise<StudioTry[]> {
  const sent = await said({ text, ...chat }, over)
  await answered(...sent)
  return sent
}
const read = async (id: string, who = c.members.A.viewer) => StudioTryChat.parse((await w.call(who, 'GET', tries(`/chats/${id}`))).body)
const list = async (query = '', who = c.members.A.viewer) => StudioTryChats.parse((await w.call(who, 'GET', tries(`/chats${query}`))).body)

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'cht6')
  A = c.orgA.id
  editor = c.members.A.editor
  await flag(FLAG, true)
  await flag(FILES_FLAG, true)
  program = await connected()
  projectId = await newProject()
}, 120_000)
beforeEach(async () => {
  // a person may start 30 in a minute
  w.clock.now += 61_000
  await w.t.admin`delete from studio_runtime_orders`
  await program?.news()
})
afterAll(async () => {
  await w?.deps.studioLink.close()
  await w?.close()
}, 60_000)

test('its limits are not above those of the Runtime and of a test in a package', () => {
  expect([L.chatText, L.chatFiles, L.chatTurns, L.chatRoles, L.personEmail, L.sheetChanges]).toEqual([PACKAGE_LIMITS.chatMessage, PACKAGE_LIMITS.chatFiles, PACKAGE_LIMITS.talk, TRY_LIMITS.roles, MOST_OF_EMAIL, TRY_LIMITS.sheetChanges])
  // one version of a sheet is one step, and a longer one would come without what stands in it
  expect(TRY_LIMITS.sheetBytes + 10_000).toBeLessThan(L.lookBytes)
})

describe('who may do what', () => {
  test('every member reads the conversations, whoever may change the package writes in them, and nobody of another organisation hears of them', async () => {
    const theirs = await newProject(c.orgB.id, c.members.B.editor)
    for (const role of ORG_ROLES) {
      const [first] = await talk('The secret question')
      const chat = first!.chat!.id
      const mayWrite = role !== 'viewer'
      for (const path of ['/chats', `/chats/${chat}`]) {
        expect([role, path, (await w.call(c.members.A[role], 'GET', tries(path))).status]).toEqual([role, path, 200])
        expect((await w.call(null, 'GET', tries(path))).status).toBe(401)
        for (const address of [tries(path), tries(path, projectId, c.orgB.id), ...(path === '/chats' ? [] : [tries(path, theirs, c.orgB.id)])]) {
          const foreign = await w.call(c.members.B[role], 'GET', address)
          expect([role, address, foreign.status]).toEqual([role, address, 404])
          expect(foreign.text).not.toContain('secret')
        }
      }
      // of another project of the same organisation
      const other = await newProject()
      expect((await w.call(c.members.A.owner, 'GET', tries(`/chats/${chat}`, other))).status).toBe(404)
      expect((await send({ text: 'Hello', after: first!.group }, {}, c.members.A.owner, other)).status).toBe(404)
      expect(await w.call(c.members.B[role], 'POST', tries(), body({ text: 'Hello', after: first!.group })).then(({ status }) => status)).toBe(404)
      const answer = await send({ text: 'Go on', after: first!.group }, {}, c.members.A[role])
      expect([role, answer.status]).toEqual([role, mayWrite ? 201 : 403])
      expect((await read(chat)).turns).toHaveLength(mayWrite ? 2 : 1)
      w.clock.now += 61_000
      await program.news()
    }
  })

  test('while the switch is off nobody writes or reads one, and a try is as before', async () => {
    const [first] = await talk('Hello')
    await flag(FLAG, false)
    try {
      for (const answer of [await send({ text: 'Hello', as: AS }), await send({ text: 'Hello', after: first!.group }), await w.call(editor, 'GET', tries('/chats')), await w.call(editor, 'GET', tries(`/chats/${first!.chat!.id}`))]) {
        expect(refusal(answer).slice(1)).toEqual(['feature_disabled', FLAG])
      }
      const plain = await w.call(editor, 'POST', tries(), { ...body({}), chat: undefined, input: {} })
      expect(plain.status).toBe(201)
      expect(plain.body.tries[0]).not.toHaveProperty('chat')
    } finally {
      await flag(FLAG, true)
    }
  })
})

describe('a message', () => {
  test('goes to each model as an order of its own, and the next one names the order before it of the same model', async () => {
    const first = await said({ text: 'Can I send it back?', as: AS }, { models: ['main', 'small'] })
    expect(first.map(({ model, group, chat }) => [model, group === first[0]!.id, chat])).toEqual([['main', true, { id: first[0]!.id, turn: 1 }], ['small', true, { id: first[0]!.id, turn: 1 }]])
    const [toMain, toSmall] = await orders()
    expect(toMain).toMatchObject({ id: first[0]!.id, link: 7, start: { agent: 'desk' }, input: {}, model: 'main' })
    expect(toMain!.chat).toEqual({ text: 'Can I send it back?', as: AS })
    expect(toSmall!.chat).toEqual(toMain!.chat)
    await answered(...first)

    const second = await said({ text: 'And after 30 days?', after: first[0]!.group }, { models: ['main', 'small'] })
    expect(second.map(({ chat }) => chat)).toEqual([{ id: first[0]!.id, turn: 2 }, { id: first[0]!.id, turn: 2 }])
    // who writes is the person of the first message
    expect((await orders()).map(({ chat }) => chat)).toEqual(first.map(({ id }) => ({ text: 'And after 30 days?', after: id, as: AS })))
  })

  test('says what the made-up person is called, and each later one goes in the name of the same person (FIN-7)', async () => {
    const as = { ...AS, name: 'Mia Member', email: 'mia.member@example.test' }
    const [first] = await said({ text: 'I need a phone', as: { ...as, name: '  Mia Member ' } })
    expect((await orders())[0]!.chat).toEqual({ text: 'I need a phone', as })
    await answered(first!)
    await said({ text: 'A black one', after: first!.group })
    expect((await orders())[0]!.chat).toEqual({ text: 'A black one', after: first!.id, as })
    expect((await read(first!.chat!.id)).as).toEqual(as)
    // it is said in that conversation only, and what is no address goes to no Runtime
    expect((await w.t.admin`select id::text from studio_tries where to_jsonb(studio_tries)::text ilike '%mia.member%'`)).toHaveLength(0)
    for (const email of ['mia', 'mia@example', `${'m'.repeat(65)}@example.test`]) expect((await send({ text: 'x', as: { ...as, email } })).body.error.details[0].path).toBe('body.chat.as.email')
    expect((await send({ text: 'x', as: { ...as, name: ' ' } })).status).toBe(400)
  })

  test('each one runs the version that it names, so a sentence that was changed counts from the next message on', async () => {
    const [first] = await talk('Hello')
    const saved = await w.call(editor, 'POST', `/api/v1/orgs/${A}/studio/projects/${projectId}/versions`, { base: 1, files: [{ path: 'agents/desk.yaml', content: 'id: desk\ntitle: Desk\n' }], deleted: [], message: '' })
    expect([saved.status, saved.body.version.version]).toEqual([200, 2])
    const { turns, newestVersion } = await read(first!.chat!.id)
    expect([turns.map(({ tries: [one] }) => one!.try.version), newestVersion]).toEqual([[1], 2])
    await said({ text: 'Again', after: first!.group }, { version: 2 })
    const [order] = await orders()
    expect(order!.chat!.after).toBe(first!.id)
    const unpacked = unpackPackage((await program.package(order!.id)).bytes)
    expect(unpacked.ok && new TextDecoder().decode(unpacked.files.get('agents/desk.yaml'))).toBe('id: desk\ntitle: Desk\n')
    expect((await send({ text: 'Again', as: AS }, { version: 99 })).status).toBe(404)
  })

  test('to one of the models alone: the others go on with their own last message', async () => {
    const first = await said({ text: 'Hello', as: AS }, { models: ['main', 'small'] })
    await answered([first[0]!, { state: 'failed', problem: { code: 'model_unavailable', message: 'It is away.', step: 'answer' } }], first[1]!)
    const again = await talk('Hello', { models: ['main'] }, { after: first[0]!.group })
    await said({ text: 'And now?', after: again[0]!.group }, { models: ['main', 'small'] })
    expect((await orders()).map(({ chat }) => chat!.after)).toEqual([again[0]!.id, first[1]!.id])
    const { models, turns } = await read(first[0]!.id)
    expect(models).toEqual(['main', 'small'])
    expect(turns.map(({ turn, tries: all }) => [turn, all.map(({ try: { model, state } }) => `${model} ${state}`)])).toEqual([[1, ['main failed', 'small done']], [2, ['main done']], [3, ['main running', 'small running']]])
  })

  test('one that no Runtime began with is no message before the next: that goes on behind the one before it, or begins', async () => {
    const [first] = await said({ text: 'Hello', as: AS })
    await program.news()
    expect((await program.answer(first!.id, { failed: 'input_refused', message: 'This is too long.' })).status).toBe(200)
    const [second] = await said({ text: 'Hello again', after: first!.group })
    expect((await orders())[0]!.chat).toEqual({ text: 'Hello again', as: AS })
    await answered(second!)
    const [third] = await said({ text: 'Too long', after: second!.group })
    await program.news()
    await program.answer(third!.id, { failed: 'input_refused', message: 'This is too long.' })
    await said({ text: 'Short', after: third!.group })
    expect((await orders())[0]!.chat).toEqual({ text: 'Short', after: second!.id, as: AS })
    const { turns } = await read(first!.chat!.id)
    expect(turns.map(({ tries: [one] }) => one!.look!.failure)).toEqual([{ reason: 'input_refused', message: 'This is too long.' }, null, { reason: 'input_refused', message: 'This is too long.' }, null])
  })

  test('with files: a made-up one and one that was handed in, which only the Runtime with this order gets', async () => {
    const handed = await w.fetch(`${BASE}/api/v1/orgs/${A}/studio/projects/${projectId}/try-files?name=note.txt`, { method: 'POST', headers: { ...authHeaders(editor, new URL(BASE).origin), 'content-type': 'application/octet-stream' }, body: 'It came broken.' })
    const file = ((await handed.json()) as { id: string }).id
    const files = [{ name: 'made-up.txt', text: 'I made this up.' }, { name: 'whatever.txt', file }]
    const [first] = await said({ text: '', files, as: AS })
    const [order] = await orders()
    expect(order!.chat!.files).toEqual([{ name: 'made-up.txt', text: 'I made this up.' }, { name: 'note.txt', kept: { id: file, bytes: 15, digest: expect.any(String) } }])
    expect((await program.file(first!.id, file)).status).toBe(200)
    expect(new TextDecoder().decode((await program.file(first!.id, file)).bytes)).toBe('It came broken.')
    const stranger = await connected()
    expect((await stranger.file(first!.id, file)).status).toBe(404)
    const { turns } = await read(first!.chat!.id)
    expect(turns).toMatchObject([{ text: '', files: [{ name: 'made-up.txt', text: 'I made this up.' }, { name: 'note.txt', file }] }])
    expect((await list()).chats[0]).toMatchObject({ title: '' })

    expect(refusal(await send({ text: 'x', files: [{ name: 'gone.txt', file: crypto.randomUUID() }], as: AS }))).toEqual([409, 'conflict', 'file_gone'])
    await flag(FILES_FLAG, false)
    try {
      expect(refusal(await send({ text: 'x', files, as: AS })).slice(1)).toEqual(['feature_disabled', FILES_FLAG])
    } finally {
      await flag(FILES_FLAG, true)
    }
  })

  test('brings what the person did with the sheets of each model to the order of that model alone (TLK-1)', async () => {
    const first = await talk('A chart', { models: [null, 'small'] })
    const own = { open: { sheet: 1, version: 2, view: { search: 'lamp' } }, changes: [{ sheet: 1, change: { from: 1, newest: 1, title: 'Mine' } }] }
    await said({ text: 'Go on', after: first[0]!.group, sheets: [{ model: 'small', ...own }] }, { models: [null, 'small'] })
    const given = await orders()
    expect(given.map(({ model, chat }) => [model ?? null, chat!.sheets])).toEqual([[null, undefined], ['small', own]])
  })

  test('with a sheet that cannot be so is refused, and no order was given', async () => {
    const [first] = await talk('A chart')
    const wrong = async (sheets: unknown, over: object = {}) => {
      const { status, body: { error } } = await send({ text: 'Go on', after: first!.group, sheets } as Partial<StudioTryMessage>, over)
      return [status, error.code, error.details?.[0]?.path]
    }
    expect(await wrong([{ model: 'large' }])).toEqual([400, 'validation_failed', 'chat.sheets.0.model'])
    expect(await wrong([{ model: null }, { model: null }])).toEqual([400, 'validation_failed', 'body.chat.sheets'])
    expect(await wrong([{ model: null, open: { sheet: 0, version: 1 } }])).toEqual([400, 'validation_failed', 'chat.sheets.0.open.sheet'])
    expect(await wrong([{ model: null, changes: [{ sheet: 1, change: { from: 1, newest: 1, text: 'x', cells: [] } }] }])).toEqual([400, 'validation_failed', 'chat.sheets.0.changes.0.change.cells'])
    expect(await wrong([{ model: null, changes: Array.from({ length: L.sheetChanges + 1 }, () => ({ sheet: 1, change: { from: 1, newest: 1 } })) }])).toEqual([400, 'validation_failed', 'body.chat.sheets.0.changes'])
    const { status, body: { error } } = await send({ text: 'Hello', as: AS, sheets: [{ model: null, open: { sheet: 1, version: 1 } }] })
    expect([status, error.details[0].path]).toEqual([400, 'chat.sheets'])
    expect(await orders()).toEqual([])
  })

  test('nobody writes over somebody else: the second of two at the same moment is told, and nothing of theirs is sent', async () => {
    const [first] = await talk('Hello')
    const both = await Promise.all([send({ text: 'One', after: first!.group }), send({ text: 'Two', after: first!.group }, {}, c.members.A.admin)])
    expect(both.map(({ status }) => status).sort()).toEqual([201, 409])
    expect(refusal(both.find(({ status }) => status === 409)!)).toEqual([409, 'conflict', 'chat_went_on'])
    expect((await read(first!.chat!.id)).turns).toHaveLength(2)
    expect(await orders()).toHaveLength(1)
  })

  test('the same request twice is one message', async () => {
    const headers = { 'idempotency-key': crypto.randomUUID() }
    const both = await Promise.all([1, 2].map(() => w.call(editor, 'POST', tries(), body({ text: 'Hello', as: AS }), headers)))
    const again = await w.call(editor, 'POST', tries(), body({ text: 'Hello', as: AS }), headers)
    expect([...both, again].filter(({ status }) => status === 201).map(({ body: { tries: [one] } }) => one.id)).toSatisfy((ids: string[]) => new Set(ids).size === 1)
    expect((await list()).chats).toHaveLength(1)
  })

  test('is refused with a sentence when it cannot be answered, and then no order was given', async () => {
    const first = await said({ text: 'Hello', as: AS }, { models: ['main'] })
    const go = { text: 'Go on', after: first[0]!.group }
    expect(refusal(await send(go, { models: ['main'] }))).toEqual([409, 'conflict', 'chat_busy'])
    await answered(...first)
    const count = async () => (await w.t.admin`select count(*)::int as n from studio_runtime_orders`)[0]!.n
    const before = await count()
    const old = await connected(6)
    const wrong: Array<[string, Promise<{ status: number; body: any }>, unknown[]]> = [
      ['an area without the part', send({ text: 'x', as: AS }, { area: 'without' }), [409, 'conflict', 'chat_not_taken']],
      ['an area with real work', send({ text: 'x', as: AS }, { area: REAL_AREA.id }), [409, 'conflict', 'area_not_for_tests']],
      ['an area that is not there', send({ text: 'x', as: AS }, { area: 'nowhere' }), [409, 'conflict', 'area_unknown']],
      ['an older Runtime', send({ text: 'x', as: AS }, { runtimeId: old.id }), [409, 'conflict', 'runtime_too_old']],
      ['a model that is not there', send({ text: 'x', as: AS }, { models: ['nobody'] }), [409, 'conflict', 'model_unknown']],
      ['another area', send(go, { models: ['main'], area: 'second' }), [409, 'conflict', 'other_place']],
      ['another agent', send(go, { models: ['main'], start: { kind: 'agent', id: 'other' } }), [409, 'conflict', 'other_start']],
      ['a model that has read nothing', send(go, { models: ['main', 'small'] }), [409, 'conflict', 'other_models']],
      ['a message that is not there', send({ ...go, after: crypto.randomUUID() }), [404, 'not_found', null]],
      ['a workflow', send({ text: 'x', as: AS }, { start: { kind: 'workflow', id: 'claim' } }), [400, 'validation_failed', 'start.kind']],
      ['five models', send({ text: 'x', as: AS }, { models: ['main', 'small', 'large', 'other', 'last'] }), [400, 'validation_failed', 'body.models']],
      ['with an input', send({ text: 'x', as: AS }, { input: {} }), [400, 'validation_failed', 'input']],
      ['with files of a case', send({ text: 'x', as: AS }, { files: [{ path: ['letter'], name: 'a.txt', text: 'x' }] }), [400, 'validation_failed', 'files']],
      ['with pins', send({ text: 'x', as: AS }, { pins: [Bun.randomUUIDv7()] }), [400, 'validation_failed', 'pins']],
      ['with a try before it', send({ text: 'x', as: AS }, { from: { tryId: first[0]!.id, step: 'read' } }), [400, 'validation_failed', 'from']],
      ['without a person', send({ text: 'x' }), [400, 'validation_failed', 'body.chat']],
      ['with a person in the middle', send({ ...go, as: AS }), [400, 'validation_failed', 'body.chat']],
      ['without a word', send({ text: ' \n ', as: AS }), [400, 'validation_failed', 'body.chat']],
      ['too long', send({ text: 'x'.repeat(L.chatText + 1), as: AS }), [400, 'validation_failed', 'body.chat.text']],
      ['without a role', send({ text: 'x', as: { roles: [] } }), [400, 'validation_failed', 'body.chat.as.roles']],
      ['with a field that is unknown', send({ text: 'x', as: AS, loud: true } as never), [400, 'validation_failed', 'body.chat.loud']],
      ['with too many files', send({ text: 'x', as: AS, files: Array.from({ length: L.chatFiles + 1 }, () => ({ name: 'a.txt', text: 'x' })) }), [400, 'validation_failed', 'body.chat.files']],
    ]
    for (const [what, sent, expected] of wrong) expect([what, ...refusal(await sent)]).toEqual([what, ...expected])
    expect(await count()).toBe(before)
  })

  test('a conversation has an end, and says so', async () => {
    const [first] = await talk('Hello')
    await w.t.admin`update studio_tries set chat_turn = ${L.chatTurns} where id = ${first!.id}`
    expect(refusal(await send({ text: 'x', after: first!.group }))).toEqual([expect.any(Number), 'limit_reached', 'studio_chat_messages'])
  })
})

describe('reading', () => {
  test('a whole conversation comes in one answer: what was said, what each model did, and what it costs; what the model was told comes with a look', async () => {
    const first = await talk('Hello', { models: ['main', 'small'] })
    const [second] = await said({ text: 'More', after: first[0]!.group }, { models: ['main'] })
    await program.news()
    await program.progress(second!.id, { steps: [{ key: 'answer', kind: 'agent', talk: { text: 'It is', by: 'agent', sources: [], firstWordMs: 5, waitedMs: 0 } }], costUsd: '0.002' })
    const chat = await read(first[0]!.id)
    expect(chat).toMatchObject({ id: first[0]!.id, agent: 'desk', area: CHAT_AREA.id, runtime: { id: program.id }, models: ['main', 'small'], as: AS, newestVersion: 2 })
    expect(chat.turns.map(({ text, group, turn }) => [text, group, turn])).toEqual([['Hello', first[0]!.id, 1], ['More', second!.id, 2]])
    const [[main, small], [now]] = chat.turns.map(({ tries: all }) => all) as [StudioTryChat['turns'][number]['tries'], StudioTryChat['turns'][number]['tries']]
    expect(main).toMatchObject({ try: { state: 'done', costUsd: '0.0123', model: 'main' }, look: { steps: [{ step: { key: 'answer', talk: { text: 'To main' } } }], result: { state: 'done' }, failure: null, said: [], more: false } })
    expect(main!.look!.steps).toHaveLength(1)
    expect(small).toMatchObject({ look: { steps: [{ step: { talk: { text: 'To small' } } }] } })
    expect(now).toMatchObject({ try: { state: 'running', costUsd: '0.002' }, look: { steps: [{ step: { talk: { text: 'It is' } } }], result: null } })
    expect(JSON.stringify(chat)).not.toContain('You are friendly.')

    const look = StudioTryLook.parse((await w.call(c.members.A.viewer, 'GET', tries(`/${first[1]!.id}?after=0`))).body)
    expect(look.steps.map(({ step }) => step.key)).toEqual(['answer', TRY_TOLD])
    expect(look.try.chat).toEqual({ id: first[0]!.id, turn: 1 })
    // the page goes on from there
    const later = StudioTryLook.parse((await w.call(c.members.A.viewer, 'GET', tries(`/${second!.id}?after=${now!.look!.at}`))).body)
    expect(later.steps).toEqual([])
  })

  test('what stands in a sheet does not come with the conversation, only its name, and a look has it (TLK-1)', async () => {
    const [one] = await said({ text: 'A page', as: AS })
    await program.news()
    const about = { sheet: 1, version: 1, kind: 'page', title: 'Plan', by: 'agent' as const, basedOn: null, at: new Date(w.clock.now).toISOString() }
    const talked = { text: 'Here it is.', by: 'agent' as const, sources: [], firstWordMs: 12, waitedMs: 0, sheets: [about, { ...about, version: 2, basedOn: 1 }] }
    const page = (version: number) => ({ key: trySheetKey({ sheet: 1, version }), kind: 'sheet', output: { value: { content: { kind: 'page', html: `<h1>${version}</h1>${'x'.repeat(2_500_000)}`, refused: [] } } } })
    // more than fits into one answer, and the words of the conversation are there all the same
    for (const steps of [[{ key: 'answer', kind: 'agent', talk: talked }], [page(1)], [page(2)]]) expect((await program.progress(one!.id, { steps })).status).toBe(200)
    await program.answer(one!.id, { result: madeUpResult({ output: null }) })
    const res = await w.call(c.members.A.viewer, 'GET', tries(`/chats/${one!.id}`))
    expect(Buffer.byteLength(res.text)).toBeLessThan(20_000)
    const { turns: [turn] } = StudioTryChat.parse(res.body)
    expect(turn!.tries[0]!.look).toMatchObject({ isCut: false, steps: [{ step: { key: 'answer', talk: { sheets: [{ version: 1 }, { version: 2 }] } } }] })
    let after = 0
    const keys: unknown[] = []
    for (let more = true; more; ) {
      const look = StudioTryLook.parse((await w.call(c.members.A.viewer, 'GET', tries(`/${one!.id}?after=${after}`))).body)
      keys.push(...look.steps.map(({ step }) => step.key))
      ;({ at: after, more } = look)
    }
    expect(keys).toEqual(['answer', 'answer@sheet/1/1', 'answer@sheet/1/2'])
  })

  test('what would be too much for one answer is left out of the oldest messages, and a look has it', async () => {
    const [first] = await said({ text: 'Hello', as: AS })
    await program.news()
    const large = { value: 'x'.repeat(3 * 1024 * 1024) }
    await program.progress(first!.id, { steps: [{ key: 'answer', kind: 'agent', output: large }] })
    await program.answer(first!.id, { result: madeUpResult() })
    const [second] = await said({ text: 'More', after: first!.group })
    await program.news()
    await program.progress(second!.id, { steps: [{ key: 'answer', kind: 'agent', output: large }] })
    const res = await w.call(editor, 'GET', tries(`/chats/${first!.id}`))
    expect(Buffer.byteLength(res.text)).toBeLessThan(1.1 * L.lookBytes)
    expect(StudioTryChat.parse(res.body).turns.map(({ tries: [one] }) => one!.look === null)).toEqual([true, false])
    expect(StudioTryLook.parse((await w.call(editor, 'GET', tries(`/${first!.id}?after=0`))).body).steps).toHaveLength(1)
  })

  test('the answer to a question of the agent, and a stop, stand where they were said', async () => {
    const [first] = await said({ text: 'Hello', as: AS })
    await program.news()
    const what = { do: 'decide', ask: 'approval-1', answer: 'yes', reason: null }
    expect((await w.call(editor, 'POST', tries(`/${first!.id}/say`), { what })).status).toBe(201)
    expect((await read(first!.id)).turns[0]!.tries[0]!.look!.said).toMatchObject([{ number: 1, what, by: { id: editor.userId } }])
    expect((await w.call(editor, 'POST', tries(`/${first!.id}/stop`))).body.state).toBe('stopped')
    expect((await read(first!.id)).turns[0]!.tries[0]).toMatchObject({ try: { state: 'stopped' }, look: { result: null, failure: null } })
    // and the conversation goes on
    expect((await send({ text: 'Next', after: first!.group })).status).toBe(201)
  })

  test('the list has a line for each conversation, the newest message first, and none of them among the other tries', async () => {
    const plain = await w.call(editor, 'POST', tries(), { ...body({}), chat: undefined, input: {} })
    const refunds = await talk('Can I send a   lamp\nback?', { models: ['main', 'small'] })
    const [invoice] = await talk('Has the invoice been paid?')
    await answered(...(await said({ text: 'And now?', after: refunds[0]!.group }, { models: ['main'] }, c.members.A.admin)))
    const { chats, more } = await list()
    expect(more).toBeFalse()
    expect(chats).toMatchObject([
      { id: refunds[0]!.id, title: 'Can I send a lamp back?', agent: 'desk', models: ['main', 'small'], messages: 2, isOpen: false, costUsd: '0.0369', area: CHAT_AREA.id },
      { id: invoice!.id, title: 'Has the invoice been paid?', models: [null], messages: 1, costUsd: '0.0123' },
    ])
    expect(chats[0]!.lastAt >= chats[1]!.lastAt && chats[0]!.startedAt <= chats[1]!.startedAt).toBeTrue()
    const listed = STUDIO_TRIES_ROUTES['studio.tries.list'].response.parse((await w.call(editor, 'GET', tries())).body)
    expect(listed.tries.map(({ id }) => id)).toEqual([plain.body.tries[0].id])
    await said({ text: 'Once more', after: invoice!.group })
    expect((await list()).chats[0]).toMatchObject({ id: invoice!.id, isOpen: true })
  })

  test('a search looks into the first message, in every spelling, and finds nothing of another project', async () => {
    await talk('Ist die Rechnung für Müller bezahlt?')
    await talk('Can I send a lamp back?')
    const titles = async (q: string) => (await list(`?q=${encodeURIComponent(q)}`)).chats.map(({ title }) => title)
    expect(await titles('muller RECHNUNG')).toEqual(['Ist die Rechnung für Müller bezahlt?'])
    expect(await titles('lamp')).toEqual(['Can I send a lamp back?'])
    expect(await titles('lamp Rechnung')).toEqual([])
    expect(await titles('  ')).toHaveLength(2)
    expect((await w.call(editor, 'GET', tries(`/chats?q=${'x'.repeat(L.chatTitle + 1)}`))).status).toBe(400)
    expect(StudioTryChats.parse((await w.call(editor, 'GET', tries('/chats?q=lamp', await newProject()))).body).chats).toEqual([])
  })

  test('a thousand conversations: the list and a search come in parts, in order, each once, and fast', async () => {
    const [model] = await talk('Question 0')
    // copies of the first one, and none of them has a title: that one is encrypted for its own try
    const ids = Array.from({ length: 1_000 }, () => Bun.randomUUIDv7())
    await w.t.admin`insert into studio_runtime_orders (id, org_id, runtime_id, kind, link, area, project_id, project_version, order_encrypted, created_by, created_at, expires_at, state, ended_at)
      select x.id, o.org_id, o.runtime_id, o.kind, o.link, o.area, o.project_id, o.project_version, o.order_encrypted, o.created_by, o.created_at, o.expires_at, 'done', o.ended_at from studio_runtime_orders o, unnest(${ids}::uuid[]) as x (id) where o.id = ${model!.id}`
    await w.t.admin`insert into studio_tries (org_id, id, project_id, group_id, start_kind, start_id, ended, cost_usd, chat_id, chat_turn) select t.org_id, x.id, t.project_id, x.id, t.start_kind, t.start_id, t.ended, t.cost_usd, x.id, 1 from studio_tries t, unnest(${ids}::uuid[]) as x (id) where t.id = ${model!.id}`
    const seen: string[] = []
    let before = ''
    const times: number[] = []
    for (;;) {
      const at = performance.now()
      const part = await list(before && `?before=${before}`)
      times.push(performance.now() - at)
      seen.push(...part.chats.map(({ id }) => id))
      if (!part.more) break
      before = part.chats.at(-1)!.last
    }
    expect(seen).toEqual([...ids].sort().reverse().concat(model!.id))
    expect(times.sort((a, b) => a - b)[Math.floor(times.length * 0.95)]!).toBeLessThan(1_000)
    expect((await list('?q=question')).chats.map(({ id }) => id)).toEqual([model!.id])
  })
})

describe('what is kept', () => {
  test('no word of it stands in the database as it was typed, and nothing of it in the log of what was done', async () => {
    const [first] = await talk('My number is Kreisky-4711')
    const tables = await w.t.admin`select coalesce(string_agg(t::text, ' '), '') as text from (select * from studio_tries) t`
    const other = await w.t.admin`select coalesce(string_agg(o::text, ' '), '') as text from studio_runtime_orders o`
    const audit = await w.t.admin`select coalesce(string_agg(a::text, ' '), '') as text from audit_events a where org_id = ${A}`
    for (const [row] of [tables, other, audit]) {
      expect(row!.text).not.toContain('Kreisky')
      // nor as the bytes of it
      expect(row!.text).not.toContain(Buffer.from('Kreisky').toString('hex'))
    }
    expect(audit[0]!.text).toContain(first!.id)
  })

  test('each message goes with its order after 30 days, the oldest first, and what is left can still be read', async () => {
    const [first] = await talk('Hello')
    const [second] = await talk('Later', {}, { after: first!.group })
    await w.t.admin`delete from studio_runtime_orders where id = ${first!.id}`
    const chat = await read(first!.chat!.id)
    expect(chat.turns.map(({ turn, text }) => [turn, text])).toEqual([[2, 'Later']])
    expect((await list()).chats).toMatchObject([{ id: first!.id, title: 'Later', messages: 1 }])
    await w.t.admin`delete from studio_runtime_orders where id = ${second!.id}`
    expect((await w.call(editor, 'GET', tries(`/chats/${first!.id}`))).status).toBe(404)
    expect((await send({ text: 'x', after: second!.group })).status).toBe(404)
  })
})

test('the page hears which area can be talked in', async () => {
  const { runtimes } = StudioRuntimeList.parse((await w.call(editor, 'GET', `/api/v1/orgs/${A}/studio/runtimes`)).body)
  const mine = runtimes.find(({ id }) => id === program.id)!
  expect(mine.areas.map(({ id, chat }) => [id, chat])).toEqual([[REAL_AREA.id, false], [CHAT_AREA.id, true], ['without', false], ['second', true]])
})
