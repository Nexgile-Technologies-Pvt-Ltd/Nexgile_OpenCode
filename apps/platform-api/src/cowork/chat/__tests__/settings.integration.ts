/**
 * DOR-4 (#2309): the routes of the page Settings, Chat programs: who may, wrong bodies, another organisation, twice at the same time, what the audit log
 * and the logs keep, and how fast it is with 1,000 entries. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API_TOKEN_SCOPES, ASK_NUMBERS_SCOPE, ChatPeopleList, ChatProgramList, ChatRoomDetails, ChatRoomList } from '@nexgile/platform-client'
import { chatWorld, madeUpChat, type ChatWorld } from '../../../../test/helpers/chat-world.ts'

setDefaultTimeout(60_000)
let W: ChatWorld<ReturnType<typeof madeUpChat>>
beforeAll(async () => {
  W = await chatWorld('chatset', madeUpChat)
}, 120_000)
afterAll(() => W?.close())

const TOKEN = () => (W.fake.fields as () => { token: string })()
/** The form with the login of the program that is there, or with something wrong in it. */
const form = (fields: Record<string, string> = TOKEN(), more: Record<string, unknown> = {}) => ({ kind: 'made_up', way: 'token', programId: W.programId, fields, ...more })
const wrong = (a: { status: number; body: any }) => [a.status, a.body.error?.code]
const audits = async () => [...(await W.T.w.t.admin`select action, actor_id as by, target_id as target, details from audit_events where org_id = ${W.T.A} and action like 'cowork_chat.%' order by occurred_at, id`)] as Array<{ action: string; by: string; target: string; details: Record<string, unknown> }>
const list = async (who = W.T.P.admin) => ChatProgramList.parse((await W.api(who, 'GET', '/chat-programs')).body)

describe('a program', () => {
  test('everybody sees what is connected; the address, the fields and the changes are for whoever may connect', async () => {
    const admin = await list()
    expect(admin).toMatchObject({ mayChange: true, items: [{ id: W.programId, title: 'Made-up chat', name: 'acme-dev', botName: 'Finance agents', state: 'works', word: null, rooms: 0, linked: 0, version: 1 }], mine: [] })
    expect(admin.items[0]!.address).toEndWith(`/api/v1/webhooks/chat/${W.programId}`)
    expect(admin.kinds.find(({ kind }) => kind === 'made_up')).toEqual({
      kind: 'made_up', title: 'Made-up chat', guide: 'chat-programs.md', ways: [{ way: 'token', fields: [{ name: 'token', label: "The bot's token", hint: null, isSecret: true }], rights: [], hasFile: false, fileAfter: false, asksThere: false }],
    })
    expect(admin.items[0]).toMatchObject({ way: 'token', missing: [], appPage: null })
    const viewer = await list(W.T.P.viewer)
    expect(viewer).toMatchObject({ mayChange: false, items: [{ id: W.programId, address: null }] })
    expect(viewer.kinds.map(({ ways }) => ways)).toEqual(viewer.kinds.map(() => []))
  })

  test('an organisation connects 20, and the 20th still gets a new login', async () => {
    const { admin } = W.T.P
    const sql = W.T.w.t.admin
    const others = async (n: number) => void (await sql`insert into cowork_chat_programs (id, org_id, kind, outside_id, name, created_at, updated_at) select gen_random_uuid(), ${W.T.A}, 'filler', 'f' || i, 'filler', now(), now() from generate_series(1, ${n}) i`)
    await others(19)
    expect((await W.api(admin, 'POST', '/chat-programs', form())).body.item).toMatchObject({ id: W.programId, state: 'works' })
    await sql`delete from cowork_chat_programs where kind = 'filler'`
    await others(20)
    await sql`update cowork_chat_programs set outside_id = outside_id || '-old' where id = ${W.programId}`
    const { programId } = (await W.api(admin, 'POST', '/chat-programs/prepare', { kind: 'made_up', way: 'token' })).body
    expect(programId).not.toBe(W.programId)
    const full = await W.api(admin, 'POST', '/chat-programs', form(TOKEN(), { programId }))
    expect([...wrong(full), full.body.error.details]).toEqual([402, 'quota_exceeded', { limitKey: 'cowork_chat.programs', limit: 20 }])
    await sql`update cowork_chat_programs set outside_id = replace(outside_id, '-old', ''), version = 1 where id = ${W.programId}`
    await sql`delete from cowork_chat_programs where kind = 'filler'`
    // one person connects ten times a minute at most
    W.T.w.clock.now += 180_000
  })

  test('nobody without the right, nobody of another organisation, and nobody without a sign-in changes or reads what is not theirs', async () => {
    const { P, WS } = W.T
    const room = { id: 'C-rights', name: 'rights' }
    await W.hear(W.fake.added(room))
    const { id: roomId } = await W.room(room)
    const calls: Array<[string, string, unknown?]> = [
      ['POST', '/chat-programs', form()],
      ['POST', '/chat-programs/prepare', { kind: 'made_up', way: 'token' }],
      ['PATCH', `/chat-programs/${W.programId}`, { paused: true, version: 1 }],
      ['POST', `/chat-programs/${W.programId}/check`],
      ['GET', `/chat-programs/${W.programId}/problems`],
      ['DELETE', `/chat-programs/${W.programId}`],
      ['GET', `/chat-rooms/${roomId}`],
      ['PATCH', `/chat-rooms/${roomId}`, { who: 'editors', version: 1 }],
      ['GET', '/chat-people'],
    ]
    for (const [method, path, body] of calls) {
      for (const who of [P.viewer, P.dana]) expect([path, ...wrong(await W.api(who, method, path, body))]).toEqual([path, 403, 'forbidden'])
      expect([path, (await W.api(P.outsider, method, path, body)).status]).toEqual([path, 404])
      expect([path, (await W.api(null, method, path, body)).status]).toEqual([path, 401])
    }
    // a token of a person or of a service opens none of it, whatever it may do elsewhere; one that asks named numbers needs these chosen (company-map/numbers)
    const scopes = API_TOKEN_SCOPES.filter(({ scope, minRole, madeElsewhere, mostDays }) => minRole !== 'owner' && !madeElsewhere && mostDays === undefined && scope !== ASK_NUMBERS_SCOPE).map(({ scope }) => scope)
    const own = await W.api(P.admin, 'POST', '/me/api-tokens', { name: 'everything', scopes })
    const service = await W.api(P.admin, 'POST', '/api-tokens', { name: 'service', role: 'admin', scopes: ['org:read', 'workspaces:write'] })
    for (const { body } of [own, service]) {
      const bearer = { authorization: `Bearer ${body.token}` }
      expect((await W.T.w.call(null, 'GET', `/api/v1/orgs/${W.T.A}`, undefined, bearer)).status).toBe(200)
      for (const [method, path, sent] of calls) expect([path, (await W.T.w.call(null, method, `/api/v1/orgs/${W.T.A}${path}`, sent, bearer)).status]).toEqual([path, 401])
    }
    // the owner of another organisation, in theirs
    const B = `/api/v1/orgs/${W.T.c.orgB.id}`
    for (const [method, path, body] of calls.filter(([, path]) => /\/[0-9a-f-]{36}/.test(path))) expect([path, ...wrong(await W.T.w.call(P.outsider, method, `${B}${path}`, body))]).toEqual([path, 404, 'not_found'])
    expect((await W.T.w.call(P.outsider, 'GET', `${B}/chat-programs`)).body.items).toEqual([])
    expect(WS.dana).toBeString()
    expect((await list()).items[0]).toMatchObject({ state: 'works', version: 1 })
  })

  test('a wrong body is refused with its field, and changes nothing', async () => {
    const { admin } = W.T.P
    const { id } = await W.room({ id: 'C-rights', name: 'rights' })
    const room = `/chat-rooms/${id}`
    const bodies: Array<[string, string, unknown, string]> = [
      ['POST', '/chat-programs', form({}, { kind: 'fax' }), 'body.kind'],
      ['POST', '/chat-programs', form({}, { way: 'pigeon' }), 'body.way'],
      ['POST', '/chat-programs', form({}, { programId: 'mine' }), 'body.programId'],
      ['POST', '/chat-programs', { kind: 'made_up', way: 'token', fields: {} }, 'body.programId'],
      ['POST', '/chat-programs', form({ token: 'x'.repeat(8_001) }), 'body.fields.token'],
      ['POST', '/chat-programs', form({ password: 'x' }), 'body.fields.password'],
      ['POST', '/chat-programs/prepare', { kind: 'fax', way: 'token' }, 'body.kind'],
      ['POST', '/chat-programs/prepare', { kind: 'made_up', way: 'pigeon' }, 'body.way'],
      ['PATCH', room, { version: 1 }, 'body'],
      ['PATCH', room, { who: 'everybody', version: 1 }, 'body.who'],
      ['PATCH', room, { repositoryId: 'app', version: 1 }, 'body.repositoryId'],
      ['PATCH', room, { repositoryId: Bun.randomUUIDv7(), version: 1 }, 'body.repositoryId'],
      ['PATCH', room, { who: 'people', version: 1 }, 'body.people'],
      ['PATCH', room, { who: 'people', people: [W.T.P.outsider.userId], version: 1 }, 'body.people'],
      ['PATCH', room, { shows: { secrets: true }, version: 1 }, 'body.shows'],
      ['GET', '/chat-rooms?cursor=abc', undefined, 'query.cursor'],
      ['GET', '/chat-people?cursor=WyIwIl0', undefined, 'query.cursor'],
      ['POST', '/chat-links/look', { token: '../../x' }, 'body.token'],
    ]
    for (const [method, path, body, field] of bodies) {
      const a = await W.api(admin, method, path, body)
      expect([path, ...wrong(a)]).toEqual([path, 400, 'validation_failed'])
      expect(JSON.stringify(a.body.error.details)).toContain(field)
    }
    expect((await W.room({ id: 'C-rights', name: 'rights' })).version).toBe(1)
  })

  test('a login that the chat program does not take is not kept; what is left out stays as it was; twice at the same time is one program', async () => {
    const { admin } = W.T.P
    const send = (fields: Record<string, string>, more?: Record<string, unknown>) => W.api(admin, 'POST', '/chat-programs', form(fields, more))
    const refused = await send({ token: 'another' })
    expect(refused.body.error).toMatchObject({ code: 'conflict', message: 'Made-up chat did not take this (invalid_auth). Nothing was changed.', details: { reason: 'login', word: 'invalid_auth' } })
    W.fake.fail('away')
    expect((await send(TOKEN())).body.error.details.reason).toBe('away')
    const both = await Promise.all([1, 2].map(() => send({ token: '  ' })))
    expect(both.map((a) => [a.status, a.body.item?.id ?? a.body.error, a.body.open])).toEqual([[200, W.programId, null], [200, W.programId, null]])
    expect((await list()).items).toHaveLength(1)

    W.T.w.clock.now += 120_000
    // a new one has no login to keep, and its number is the same each time until somebody has connected it
    const prepare = async (more = {}) => (await W.api(admin, 'POST', '/chat-programs/prepare', { kind: 'made_up', way: 'token', ...more })).body
    const { programId, ...rest } = await prepare()
    expect(rest).toEqual({ address: expect.stringMatching(new RegExp(`/api/v1/webhooks/chat/${programId}$`)), file: null, link: null })
    expect((await prepare()).programId).toBe(programId)
    expect((await prepare({ programId: W.programId })).programId).toBe(W.programId)
    expect(wrong(await send({}, { programId }))).toEqual([400, 'validation_failed'])
    // the workspace is connected already: a second program for it would answer everything twice
    expect((await send(TOKEN(), { programId })).body.error).toMatchObject({ code: 'conflict', details: { reason: 'other_workspace' } })
    // a number that nobody has given
    expect((await send(TOKEN(), { programId: Bun.randomUUIDv7() })).body.error).toMatchObject({ code: 'conflict', details: { reason: 'changed_meanwhile' } })
    expect((await list()).items).toHaveLength(1)
  })

  test('paused it takes no work and says so once; it goes on where it was; two who change it at once do not overwrite each other', async () => {
    const { admin, dana } = W.T.P
    await W.link(W.who.dana, dana)
    const { version } = (await list()).items[0]!
    const both = await Promise.all([true, true].map((paused) => W.api(admin, 'PATCH', `/chat-programs/${W.programId}`, { paused, version })))
    expect(both.map((a) => a.status).sort()).toEqual([200, 409])
    expect(both.find((a) => a.status === 409)!.body.error).toMatchObject({ code: 'conflict', details: { reason: 'version_conflict' } })
    const own = W.fake.own(W.who.dana)
    const before = W.T.at.size
    for (const text of ['Repair the cart', 'Hello?']) await W.hear(W.fake.write({ by: W.who.dana, in: own, text }))
    expect(W.fake.shown(own).map((m) => m.text)).toEqual(['I take no work now: somebody has paused this in the settings.'])
    expect((await list()).items[0]).toMatchObject({ state: 'paused' })
    expect((await W.api(admin, 'PATCH', `/chat-programs/${W.programId}`, { paused: false, version: version + 1 })).body.item).toMatchObject({ state: 'works', version: version + 2 })
    await W.hear(W.fake.write({ by: W.who.dana, in: own, text: 'Repair the cart now' }))
    expect(W.T.at.size + (await W.results(own.id)).filter((r) => r.endsWith('waits_repository')).length).toBeGreaterThan(before)
  })

  test('the login ends: the page says so, "Check again" asks the program, and what was not sent is named', async () => {
    const { admin } = W.T.P
    const own = W.fake.own(W.who.dana)
    W.fake.fail('login')
    await W.hear(W.fake.write({ by: W.who.dana, in: own, text: 'help' }))
    expect((await list()).items[0]).toMatchObject({ state: 'login', word: 'made_up_login' })
    const { items } = (await W.api(admin, 'GET', `/chat-programs/${W.programId}/problems`)).body
    expect(items[0]).toMatchObject({ code: 'login', word: 'made_up_login', room: null })
    W.fake.fail('login')
    expect((await W.api(admin, 'POST', `/chat-programs/${W.programId}/check`)).body.item).toMatchObject({ state: 'login' })
    W.fake.channel.inRooms.set('C-found', { id: 'C-found', name: 'found-by-the-check' })
    expect((await W.api(admin, 'POST', `/chat-programs/${W.programId}/check`)).body.item).toMatchObject({ state: 'works', word: null })
    expect((await W.api(admin, 'GET', '/chat-rooms?q=found-by')).body.items).toHaveLength(1)
    await W.later(10 * 60_000)
    expect(W.fake.shown(own).at(-1)!.text).toContain('status')
  })
})

describe('channels and people', () => {
  test('two change a channel at once: the second hears that it changed; the audit log has ids only', async () => {
    const { admin, owner } = W.T.P
    const room = { id: 'C-both', name: 'both' }
    await W.hear(W.fake.added(room))
    const { id } = await W.room(room)
    const before = (await audits()).length
    const both = await Promise.all([W.api(admin, 'PATCH', `/chat-rooms/${id}`, { who: 'editors', version: 1 }), W.api(owner, 'PATCH', `/chat-rooms/${id}`, { shows: { cost: true }, version: 1 })])
    expect(both.map((a) => a.status).sort()).toEqual([200, 409])
    expect((await audits()).slice(before)).toEqual([expect.objectContaining({ action: 'cowork_chat.room_changed', target: id, details: expect.objectContaining({ programId: W.programId, kind: 'made_up', repositoryId: null }) })])
    const details = ChatRoomDetails.parse((await W.api(admin, 'GET', `/chat-rooms/${id}`)).body)
    expect(details.repositories.map((r) => r.id).sort()).toEqual([W.T.repos.app.id, W.T.repos.api.id].sort())
    expect(details.people.length).toBeGreaterThanOrEqual(5)
    // a repository that is not connected any more is no default any more
    expect((await W.api(admin, 'PATCH', `/chat-rooms/${id}`, { repositoryId: W.T.repos.api.id, version: 2 })).body.item.repository).toEqual({ id: W.T.repos.api.id, fullName: W.T.repos.api.name })
    await W.T.w.t.admin`update repositories set removed_at = now() where id = ${W.T.repos.api.id}`
    expect((await W.api(admin, 'GET', `/chat-rooms/${id}`)).body.item.repository).toBeNull()
    await W.T.w.t.admin`update repositories set removed_at = null where id = ${W.T.repos.api.id}`
  })

  test('the name of a private channel is for whoever looks after the programs, and is in no thread', async () => {
    const room = { id: 'C-closed', name: 'the-merger', isClosed: true }
    await W.hear(W.fake.added(room))
    expect((await W.api(W.T.P.admin, 'GET', '/chat-rooms?q=merger')).body.items).toHaveLength(1)
    expect((await W.api(W.T.P.dana, 'GET', '/chat-rooms?q=merger')).body).toMatchObject({ items: [], total: 0 })
    await W.link(W.who.dana, W.T.P.dana)
    const at = W.fake.thread(room, 't1')
    await W.hear(W.fake.write({ by: W.who.dana, in: at, text: `repo ${W.T.repos.app.name}` }))
    await W.hear(W.fake.write({ by: W.who.dana, in: at, text: 'Repair the cart' }))
    expect((await W.T.row(W.last().outside.id)).fromName).toBe('a private channel of Made-up chat')
  })

  test('one ends their own link; only whoever looks after the programs ends that of somebody else', async () => {
    const { admin, dana, ravi } = W.T.P
    await W.link(W.who.dana, dana)
    await W.link(W.who.ravi, ravi)
    const account = (await list(dana)).mine[0]!
    expect(account).toMatchObject({ programId: W.programId, name: W.who.dana.name })
    expect(wrong(await W.api(ravi, 'DELETE', `/chat-accounts/${account.accountId}/link`))).toEqual([404, 'not_found'])
    expect((await list(dana)).mine).toHaveLength(1)
    expect((await W.api(dana, 'DELETE', `/chat-accounts/${account.accountId}/link`)).status).toBe(200)
    expect((await list(dana)).mine).toEqual([])
    const theirs = (await list(ravi)).mine[0]!.accountId
    const before = (await audits()).length
    expect((await W.api(admin, 'DELETE', `/chat-accounts/${theirs}/link`)).status).toBe(200)
    expect((await W.api(admin, 'DELETE', `/chat-accounts/${theirs}/link`)).status).toBe(200)
    expect((await audits()).slice(before)).toEqual([{ action: 'cowork_chat.account_unlinked', by: admin.userId, target: theirs, details: { programId: W.programId, kind: 'made_up', userId: ravi.userId } }])
    // the page has both: people with a link, and accounts of which nobody knows whose they are
    await W.link(W.who.dana, dana)
    await W.hear(W.fake.write({ by: { id: 'U-new', name: W.who.dana.name }, in: W.fake.own({ id: 'U-new', name: 'x' }), text: 'Hello' }))
    const people = ChatPeopleList.parse((await W.api(admin, 'GET', `/chat-people?q=${encodeURIComponent('Dana D')}`)).body)
    // the same name twice: the number tells them apart
    expect(people.items.map((p) => [p.person?.userId ?? null, p.accounts.map((a) => [a.outsideId, a.state])])).toEqual([[dana.userId, [[W.who.dana.id, 'linked']]], [null, [['U-new', 'asked']]]])
  })

  test('1,000 channels and 1,000 accounts: each page is there within a second, in order, each once', async () => {
    const { w, A, P } = W.T
    await w.t.admin`
      insert into cowork_chat_rooms (id, org_id, program_id, outside_id, name, is_archived, repository_id, created_at, updated_at)
      select gen_random_uuid(), ${A}, ${W.programId}, 'C-many-' || n, 'many-' || lpad((n * 7919 % 1000)::text, 4, '0'), n % 10 = 0, ${W.T.repos.app.id}, now(), now() from generate_series(1, 1000) n`
    await w.t.admin`
      insert into cowork_chat_accounts (id, org_id, program_id, outside_id, name, last_message_at, created_at, updated_at)
      select gen_random_uuid(), ${A}, ${W.programId}, 'U-many-' || n, 'Many ' || lpad((n * 7919 % 1000)::text, 4, '0'), now(), now(), now() from generate_series(1, 1000) n`
    const read = async (path: string) => {
      const began = performance.now()
      const a = await W.api(P.admin, 'GET', path)
      expect(a.status).toBe(200)
      expect(performance.now() - began).toBeLessThan(1_000)
      return a.body
    }
    for (const [path, parse, nameOf] of [
      ['/chat-rooms?q=many-&limit=100', (b: unknown) => ChatRoomList.parse(b), (i: any) => `${i.isArchived} ${i.name}`],
      ['/chat-people?q=Many&limit=100', (b: unknown) => ChatPeopleList.parse(b), (i: any) => i.accounts[0].name],
    ] as const) {
      const names: string[] = []
      let cursor: string | null = null
      do {
        const page: { items: unknown[]; nextCursor: string | null; total: number } = parse(await read(`${path}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`))
        expect(page.total).toBe(1_000)
        names.push(...page.items.map(nameOf))
        cursor = page.nextCursor
      } while (cursor)
      expect(names).toHaveLength(1_000)
      expect(new Set(names).size).toBe(1_000)
      expect(names).toEqual([...names].sort())
    }
    await read('/chat-programs')
  })
})

test('removed: everything of it goes, the thread goes on, and the audit log says who did it', async () => {
  const { admin } = W.T.P
  const thread = W.last()
  expect((await W.api(admin, 'DELETE', `/chat-programs/${W.programId}`)).status).toBe(200)
  expect(wrong(await W.api(admin, 'DELETE', `/chat-programs/${W.programId}`))).toEqual([404, 'not_found'])
  expect(await W.post(W.fake.write({ by: W.who.dana, in: W.fake.own(W.who.dana), text: 'Hello' }))).toMatchObject({ status: 404 })
  for (const table of ['rooms', 'accounts', 'conversations', 'events', 'messages']) expect([...(await W.T.w.t.admin.unsafe(`select 1 from cowork_chat_${table} where org_id = '${W.T.A}'`))]).toEqual([])
  await W.says(W.T.report('finished', 'Done.'), thread)
  expect((await W.T.row(thread.outside.id)).state).toBe('finished')
  const all = await audits()
  expect(all.at(-1)).toMatchObject({ action: 'cowork_chat.program_removed', by: admin.userId, target: W.programId, details: { kind: 'made_up' } })
  // no login, no name and no word of anybody
  expect(JSON.stringify(all)).not.toMatch(new RegExp(`${TOKEN().token}|merger|Dana|Repair`))
  expect(W.errors).toEqual([])
})
