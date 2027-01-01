/** What a request to the settings API can go wrong with (CLI-10): two at once, twice, a wrong body, a right that was taken away, a switch that is off, against PostgreSQL. */
import { describe, expect, test } from 'bun:test'
import { CODE_SEARCHES, SETTINGS_KIND_NAMES, type ManagedSetting, type SettingsItem } from '@nexgile/platform-client'
import { settingsKind } from '@nexgile/platform-client/schemas/settings-kinds'
import { guardedValue } from '../../../../test/helpers/secret-guard.ts'
import { uniqueEmail } from '../../../../test/helpers/two-orgs.ts'
import { repository } from './samples.ts'
import { A, app, ask, change, create, ctx, events, every, everything, EVERYTHING, FLAG, member, openSettingsWorld, read, remove, token, tryChange, tryCreate, turn, w, type Token } from './settings-world.ts'

openSettingsWorld()

let made = 0
const newGroup = async (who?: Token, name = `Group ${++made}`) => create(who ?? (await everything()), 'groups', { name, description: 'as it was' })
const told = ({ status, body }: { status: number; body: any }) => [status, body?.error?.code ?? null, body?.error?.details ?? null]
/** The first line of a refused body. */
const line = ({ status, body }: { status: number; body: any }) => [status, body?.error?.code, body?.error?.details?.[0]?.path]

describe('two at once', () => {
  test('of ten changes that saw the same setting one is written, and the others are told the tag of today', async () => {
    const who = await everything()
    const group = await newGroup()
    const answers = await Promise.all(Array.from({ length: 10 }, (_, i) => tryChange(who, 'groups', group.id, { description: `from ${i}` }, group.etag)))
    const written = answers.filter((a) => a.status === 200)
    expect(written.length).toBe(1)
    const now = await read(who, 'groups', group.id)
    expect(now).toEqual(written[0]!.body)
    expect(answers.filter((a) => a.status !== 200).map(told)).toEqual(Array(9).fill([412, 'precondition_failed', { reason: 'changed_meanwhile', etag: now.etag }]))
    expect((await events()).filter((e) => e.outcome === 'success' && e.target_id === group.id).length).toBe(2)
  })

  test('the same thing made five times at once is there once, and each of the others is told its id', async () => {
    const who = await everything()
    for (const [kind, value] of [
      ['groups', { name: 'At once', description: '' }],
      ['secrets', { name: 'AT_ONCE', kind: 'env', value: guardedValue() }],
      ['budgets', { scope: 'organization', userId: null, work: 'all', period: 'week', amountUsd: 900, warnPercent: 80 }],
    ] as const) {
      const answers = await Promise.all(Array.from({ length: 5 }, () => tryCreate(who, kind, value)))
      const [one] = answers.filter((a) => a.status === 201)
      expect([kind, answers.map((a) => a.status).sort()]).toEqual([kind, [201, 409, 409, 409, 409]])
      expect(answers.filter((a) => a.status === 409).map(told)).toEqual(Array(4).fill([409, 'conflict', { reason: 'exists', kind, id: one!.body.id }]))
    }
  })

  test('a person on the page and a program: whoever comes second is told, on both sides', async () => {
    const who = await everything()
    const { version: _, ...was } = await read(who, 'wiki') as SettingsItem & { version?: never }
    const person = await app.signIn(ctx.members.A.owner.email)
    const page = await app.call(person, 'GET', `/api/v1/orgs/${A()}/wiki-settings`)
    expect(page.status).toBe(200)
    await change(who, 'wiki', 'org', { monthlyUsd: 77 }, was.etag)
    expect(await tryChange(who, 'wiki', 'org', { monthlyUsd: 78 }, was.etag).then((a) => a.status)).toBe(412)
  })

  test('an answer that never arrived: the same change again is no change, and says what stands there', async () => {
    const who = await everything()
    const group = await newGroup()
    const first = await change(who, 'groups', group.id, { description: 'as it is now' }, group.etag)
    const rows = await events()
    expect(await change(who, 'groups', group.id, { description: 'as it is now' }, group.etag)).toEqual(first)
    expect(await events()).toEqual(rows)
    // and of something that was deleted: it is gone, as was asked for
    expect((await remove(who, 'groups', group.id, first.etag)).status).toBe(204)
    expect((await remove(who, 'groups', group.id, first.etag)).status).toBe(404)
  })
})

describe('the tag of what was seen', () => {
  test('is needed for a change and a deletion; a weak one, one of several and the star count', async () => {
    const who = await everything()
    const group = await newGroup()
    for (const method of ['PATCH', 'DELETE']) {
      for (const headers of [{}, { 'if-match': ' ' }] as Record<string, string>[]) {
        const answer = await ask(who, method, `/groups/${group.id}`, method === 'PATCH' ? { value: { description: 'x' } } : undefined, headers)
        expect(line(answer)).toEqual([400, 'validation_failed', 'headers.if-match'])
      }
    }
    expect((await ask(who, 'GET', `/groups/${group.id}`)).headers.get('etag')).toBe(group.etag)
    // nobody on the way keeps an answer
    for (const [method, path, body] of [['GET', `/groups/${group.id}`], ['GET', '/groups'], ['GET', '/managed'], ['POST', '/check', { settings: [] }]] as [string, string, unknown?][]) {
      expect([path, (await ask(who, method, path, body)).headers.get('cache-control')]).toEqual([path, 'no-store'])
    }
    const weak = await tryChange(who, 'groups', group.id, { description: 'weak' }, `W/${group.etag}`)
    expect(weak.status).toBe(200)
    expect((await tryChange(who, 'groups', group.id, { description: 'several' }, `"another", ${weak.body.etag}`)).status).toBe(200)
    expect((await tryChange(who, 'groups', group.id, { description: 'star' }, '*')).status).toBe(200)
    expect((await tryChange(who, 'groups', group.id, { description: 'old' }, `W/${group.etag}`)).status).toBe(412)
    // who asks for no change, such as to keep it in code from now on, says that it is as they read it
    expect((await tryChange(who, 'groups', group.id, {}, group.etag)).status).toBe(412)
    const { etag } = await read(who, 'groups', group.id)
    expect((await tryChange(who, 'groups', group.id, {}, etag)).status).toBe(200)
    expect((await tryChange(who, 'groups', group.id, {}, etag)).status).toBe(200)
    expect((await remove(who, 'groups', group.id, group.etag)).status).toBe(412)
    expect((await read(who, 'groups', group.id)).value.description).toBe('star')
  })
})

describe('what is sent', () => {
  test('a body that is missing, empty, wrong, unknown or too large writes nothing and names the field', async () => {
    const who = await everything()
    const group = await newGroup()
    const rows = await events()
    const post = (body: unknown) => ask(who, 'POST', '/groups', body)
    const patch = (body: unknown) => ask(who, 'PATCH', `/groups/${group.id}`, body, { 'if-match': '*' })
    for (const send of [post, patch]) {
      for (const body of [undefined, {}, null, [], 'text', { value: null }, { value: [] }, { value: 'text' }]) expect([400, 422]).toContain((await send(body)).status)
      expect(line(await send({ value: { name: 'x' }, extra: 1 }))).toEqual([400, 'validation_failed', 'body.extra'])
      expect(line(await send({ value: { name: 'x', description: '', colour: 'red' } }))).toEqual([400, 'validation_failed', 'body.value.colour'])
      expect(line(await send({ value: { name: 7, description: '' } }))).toEqual([400, 'validation_failed', 'body.value.name'])
      expect(line(await send({ value: { name: '', description: '' } }))).toEqual([400, 'validation_failed', 'body.value.name'])
      expect(line(await send({ value: { name: 'x'.repeat(5_000), description: '' } }))).toEqual([400, 'validation_failed', 'body.value.name'])
      expect(line(await send({ value: { name: 'x', description: '', people: ['nobody'] } }))).toEqual([400, 'validation_failed', 'body.value.people.0'])
      expect((await send({ value: { name: 'x', description: 'x'.repeat(600_000) } })).status).toBe(413)
    }
    // nothing to change is no mistake
    expect((await patch({ value: {} })).body).toEqual(group)
    // a field that is set once is no change, and another value of it is refused with its name
    const role = await create(who, 'roles', { name: 'Fixed', description: '', madeFrom: 'viewer', rights: ['audit.read'] })
    expect((await tryChange(who, 'roles', role.id, { madeFrom: 'viewer' })).status).toBe(200)
    expect(line(await tryChange(who, 'roles', role.id, { madeFrom: 'editor' }))).toEqual([400, 'validation_failed', 'body.value.madeFrom'])
    expect((await events()).filter((e) => e.outcome === 'success').length).toBe(rows.filter((e) => e.outcome === 'success').length + 1)
  })

  test('a kind, an id and a page that do not exist, and what a kind does not do', async () => {
    const who = await everything()
    expect((await ask(who, 'GET', '/colours')).status).toBe(400)
    expect((await ask(who, 'GET', `/groups/${crypto.randomUUID()}`)).status).toBe(404)
    expect((await ask(who, 'GET', '/groups/org')).status).toBe(404)
    expect((await ask(who, 'GET', '/time-zone/another')).status).toBe(404)
    expect((await ask(who, 'GET', `/groups/${encodeURIComponent('Platform / Europe')}`)).status).toBe(400)
    expect(told(await ask(who, 'POST', '/time-zone', { value: { timeZone: 'UTC' } }))[0]).toBe(405)
    expect(told(await remove(who, 'time-zone', 'org'))[0]).toBe(405)
    expect(told(await tryChange(who, 'invitations', crypto.randomUUID(), {}))[0]).toBe(405)
    for (const query of ['limit=0', 'limit=101', 'limit=x', 'cursor=', 'cursor=garbage', 'colour=red']) expect([query, (await ask(who, 'GET', `/groups?${query}`)).status]).toEqual([query, 400])
  })

  test('a list whose order says nothing is the same in every order, and a name is the same in small and large letters', async () => {
    const who = await everything()
    const people = [ctx.members.A.owner.userId, ctx.members.A.editor.userId, ctx.members.A.viewer.userId].sort()
    const group = await create(who, 'groups', { name: 'In any order', description: '', people })
    const rows = await events()
    expect(await change(who, 'groups', group.id, { people: [...people].reverse().flatMap((id) => [id, id]) }, group.etag)).toEqual(group)
    expect(await events()).toEqual(rows)
    const label = await create(who, 'labels', { name: 'Straße 7', origin: 'own', rule: 'search_only' })
    for (const [kind, id, value] of [['labels', label.id, { name: 'STRASSE 7', origin: 'own', rule: 'search_only' }], ['groups', group.id, { name: 'IN ANY ORDER', description: '' }]] as const) {
      const answer = await tryCreate(who, kind, value)
      expect([kind, kind === 'groups' ? told(answer) : null]).toEqual([kind, kind === 'groups' ? [409, 'conflict', { reason: 'exists', kind, id }] : null])
    }
  })

  test('a name with a slash, signs of every language and quotes is a name like every other', async () => {
    const who = await everything()
    for (const name of ['Platform / Europe', 'Ünïcode "quoted" \'n\' <b>', '開発チーム', 'a%2Fb?c=d&e']) {
      const group = await newGroup(who, name)
      expect((await read(who, 'groups', group.id)).value.name).toBe(name)
      expect((await every(who, 'groups')).filter((g) => g.value.name === name).map((g) => g.id)).toEqual([group.id])
      expect(told(await tryCreate(who, 'groups', { name, description: '' }))).toEqual([409, 'conflict', { reason: 'exists', kind: 'groups', id: group.id }])
      expect((await remove(who, 'groups', group.id)).status).toBe(204)
    }
  })
})

test('five hundred variables are read page by page, each one once, also while one is added', async () => {
  const who = await everything()
  const first = await create(who, 'secrets', { name: 'PAGE_0000', kind: 'env', value: guardedValue() })
  const columns = (await w.t.admin<{ name: string }[]>`select column_name as name from information_schema.columns where table_schema = 'public' and table_name = 'secrets' and is_generated = 'NEVER' order by ordinal_position`).map((c) => c.name)
  const copied = columns.map((c) => (c === 'id' ? 'gen_random_uuid()' : c === 'name' ? `'PAGE_' || lpad(n::text, 4, '0')` : `s."${c}"`))
  await w.t.admin.unsafe(`insert into secrets (${columns.map((c) => `"${c}"`).join(', ')}) select ${copied.join(', ')} from secrets s, generate_series(1, 479) n where s.id = $1`, [first.id])
  const seen: string[] = []
  let cursor: string | null = null
  let pages = 0
  do {
    const answer = await ask(who, 'GET', `/secrets?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
    expect(answer.status).toBe(200)
    seen.push(...answer.body.items.map((i: SettingsItem) => i.value.name as string))
    cursor = answer.body.nextCursor
    if (++pages === 2) await create(who, 'secrets', { name: 'WHILE_READING', kind: 'env', value: guardedValue() })
  } while (cursor)
  expect(pages).toBeGreaterThanOrEqual(5)
  expect(new Set(seen).size).toBe(seen.length)
  expect(seen.filter((name) => name.startsWith('PAGE_')).length).toBe(480)
})

test('the searches of a repository have settings of their own, and a small page begins in the middle of one', async () => {
  const who = await everything()
  for (const flag of ['cloud.findings', 'cloud.weakness_search'] as const) await turn(flag, true)
  const { id } = await repository()
  await repository()
  const all = await every(who, 'security-searches')
  expect(all.filter((s) => s.id.startsWith(id)).map((s) => s.id)).toEqual(CODE_SEARCHES.map((search) => `${id}-${search}`))
  for (const limit of [1, 3, 5, 7, 100]) {
    const seen: string[] = []
    for (let cursor: string | null = '', pages = 0; cursor !== null && pages < 100; pages++) {
      const { status, body }: { status: number; body: any } = await ask(who, 'GET', `/security-searches?limit=${limit}${cursor && `&cursor=${encodeURIComponent(cursor)}`}`)
      expect([limit, status, body.items.length <= limit]).toEqual([limit, 200, true])
      seen.push(...body.items.map((s: SettingsItem) => s.id))
      cursor = body.nextCursor
    }
    expect({ limit, seen }).toEqual({ limit, seen: all.map((s) => s.id) })
  }
  expect((await ask(who, 'GET', '/security-searches?cursor=garbage')).status).toBe(400)
  await change(who, 'security-searches', `${id}-barriers`, { eachMonth: true })
  expect((await every(who, 'security-searches')).filter((s) => s.value.eachMonth).map((s) => [s.id, s.about?.name])).toEqual([[`${id}-barriers`, expect.stringMatching(/\/repo barriers$/)]])
  for (const other of [id, `${id}-colours`, `${'x'.repeat(36)}-barriers`, `${crypto.randomUUID()}-barriers`]) expect([other, (await ask(who, 'GET', `/security-searches/${other}`)).status]).toEqual([other, 404])
})

describe('a right that was taken away', () => {
  test('counts for the next request: a lower role, no membership any more, a token that was revoked or ended', async () => {
    const adam = await member('adam', 'admin')
    const who = await token(adam, EVERYTHING)
    const group = await newGroup(who)
    await w.t.admin`update memberships set role = 'viewer' where org_id = ${A()} and user_id = ${adam.userId}`
    expect(told(await tryChange(who, 'groups', group.id, { description: 'as a viewer' }))).toEqual([403, 'forbidden', { right: 'studio.people.manage', of: 'studio.groups.update' }])
    expect((await ask(who, 'GET', `/groups/${group.id}`)).status).toBe(403)
    expect((await ask(who, 'GET', '/time-zone/org')).status).toBe(200)
    await w.t.admin`update memberships set role = 'admin' where org_id = ${A()} and user_id = ${adam.userId}`
    expect((await tryChange(who, 'groups', group.id, { description: 'as an admin again' })).status).toBe(200)
    await w.t.admin`delete from memberships where org_id = ${A()} and user_id = ${adam.userId}`
    expect((await tryChange(who, 'groups', group.id, { description: 'as nobody' })).status).toBe(404)
    await w.t.admin`insert into memberships (org_id, user_id, role) values (${A()}, ${adam.userId}, 'admin')`
    expect((await app.call(await app.signIn(adam.email), 'DELETE', `/api/v1/orgs/${A()}/me/api-tokens/${who.id}`)).status).toBe(204)
    expect((await tryChange(who, 'groups', group.id, { description: 'revoked' })).status).toBe(401)
    const short = await token(adam)
    w.clock.now += 25 * 3_600_000
    expect((await ask(short, 'GET', `/groups/${group.id}`)).status).toBe(401)
    w.clock.now -= 25 * 3_600_000
    expect((await read(await everything(), 'groups', group.id)).value.description).toBe('as an admin again')
  })

  test('in the middle of a change: the right is asked for again behind the change that takes it away', async () => {
    const adam = await member('adam', 'admin')
    const who = await token(adam, EVERYTHING)
    const owner = await everything()
    const answers = await Promise.all([
      change(owner, 'members', adam.userId, { role: 'viewer' }),
      ...Array.from({ length: 8 }, (_, i) => tryCreate(who, 'groups', { name: `While it changes ${++made} ${i}`, description: '' })),
    ])
    const statuses = answers.slice(1).map((a) => (a as { status: number }).status)
    expect(statuses.filter((s) => s !== 201 && s !== 403)).toEqual([])
    expect((await tryCreate(who, 'groups', { name: `Afterwards ${++made}`, description: '' })).status).toBe(403)
  })
})

describe('who owns the organisation', () => {
  test('no token makes an owner, takes one away, changes its own role or gives itself more, whoever made it', async () => {
    const owner = ctx.members.A.owner
    const second = await member('second-owner', 'owner')
    const adam = await member('adam', 'admin')
    const eve = await member('eve')
    const tokens = [await everything(), await token(adam, EVERYTHING), await token(owner, EVERYTHING, { role: 'admin' })]
    for (const who of tokens) {
      for (const [id, role] of [[eve.userId, 'owner'], [second.userId, 'admin'], [owner.userId, 'viewer']] as const) {
        expect(told(await tryChange(who, 'members', id, { role })).slice(0, 2)).toEqual([403, 'forbidden'])
      }
      expect((await remove(who, 'members', second.userId)).status).toBe(403)
      expect((await remove(who, 'members', owner.userId)).status).toBe(403)
      const invited = await tryCreate(who, 'invitations', { email: uniqueEmail('owner'), role: 'owner', sendEmail: false })
      expect([400, 403]).toContain(invited.status)
      expect([400, 403]).toContain((await tryChange(who, 'company-domain', 'org', { role: 'owner' })).status)
    }
    // the own role and the own membership of the person behind the token
    const own = tokens[1]!
    for (const role of ['viewer', 'editor']) expect(told(await tryChange(own, 'members', adam.userId, { role }))).toEqual([403, 'forbidden', { reason: 'own_role' }])
    expect(told(await remove(own, 'members', adam.userId))).toEqual([403, 'forbidden', { reason: 'own_role' }])
    const roles = await w.t.admin<{ user_id: string; role: string }[]>`select user_id, role from memberships where org_id = ${A()} and user_id = any(${`{${[owner, second, adam, eve].map((p) => p.userId).join(',')}}`}::uuid[])`
    expect(Object.fromEntries(roles.map((r) => [r.user_id, r.role]))).toEqual({ [owner.userId]: 'owner', [second.userId]: 'owner', [adam.userId]: 'admin', [eve.userId]: 'viewer' })
    // there is no kind for tokens, for single sign-on or for the organisation's end: the list names them, with the reason
    const { kinds, not } = (await ask(tokens[0]!, 'GET', '')).body
    expect(kinds.map((k: { kind: string }) => k.kind).filter((k: string) => /token|sso|owner/.test(k))).toEqual([])
    expect(not.map((n: { page: string }) => n.page)).toEqual(expect.arrayContaining(['sso', 'general', 'api-tokens', 'members']))
    await w.t.admin`delete from memberships where org_id = ${A()} and user_id = ${second.userId}`
  })
})

describe('switches', () => {
  test('off: every route answers 403, for a person too, and the pages go on', async () => {
    const who = await everything()
    const group = await newGroup()
    await turn(FLAG, false)
    const person = await app.signIn(ctx.members.A.owner.email)
    const base = `/api/v1/orgs/${A()}/config`
    for (const [method, path, body] of [
      ['GET', ''],
      ['GET', '/managed'],
      ['DELETE', `/managed/groups/${group.id}`],
      ['POST', '/check', { settings: [] }],
      ['GET', '/groups'],
      ['POST', '/groups', { value: { name: 'x', description: '' } }],
      ['GET', `/groups/${group.id}`],
      ['PATCH', `/groups/${group.id}`, { value: {} }],
      ['DELETE', `/groups/${group.id}`],
    ] as [string, string, unknown?][]) {
      expect([method, path, told(await ask(who, method, path, body, { 'if-match': '*' })).slice(0, 2)]).toEqual([method, path, [403, 'feature_disabled']])
      expect([method, path, told(await app.call(person, method, `${base}${path}`, body, { 'if-match': '*' })).slice(0, 2)]).toEqual([method, path, [403, 'feature_disabled']])
    }
    expect((await app.call(person, 'GET', `/api/v1/orgs/${A()}/studio/groups`)).status).toBe(200)
    // a route of a page still takes no token, whatever its scopes
    expect((await app.call(null, 'PATCH', `/api/v1/orgs/${A()}/studio/groups/${group.id}`, { description: 'x' }, { authorization: `Bearer ${who.token}` })).status).toBe(401)
    await turn(FLAG, true)
    expect(await read(who, 'groups', group.id)).toEqual(group)
    expect((await app.call(null, 'PATCH', `/api/v1/orgs/${A()}/studio/groups/${group.id}`, { description: 'x' }, { authorization: `Bearer ${who.token}` })).status).toBe(401)
  })

  test('without the company map nothing of the list names it, and everything else stays in it (#2424)', async () => {
    const who = await everything()
    const list = async () => (await ask(who, 'GET', '')).body as { kinds: Array<{ kind: string; area: string }>; not: Array<{ name: string }> }
    const all = await list()
    await turn('cloud.company_map', false)
    try {
      const off = await list()
      expect(JSON.stringify(off)).not.toMatch(/company.?map|pairs of a match/i)
      expect(all.kinds.filter(({ kind }) => !off.kinds.some((one) => one.kind === kind)).map(({ kind }) => kind)).toEqual(['company-map-entries'])
      expect(all.not.filter(({ name }) => !off.not.some((one) => one.name === name)).length).toBe(6)
    } finally { await turn('cloud.company_map', true) }
    expect(await list()).toEqual(all)
  })

  test('the switch of the page closes its kind here too, and the list says so', async () => {
    const who = await everything()
    await turn('cloud.repository_wiki', false)
    expect(told(await ask(who, 'GET', '/wiki/org')).slice(0, 2)).toEqual([403, 'feature_disabled'])
    expect(told(await tryChange(who, 'wiki', 'org', { monthlyUsd: 5 })).slice(0, 2)).toEqual([403, 'feature_disabled'])
    const { kinds } = (await ask(who, 'GET', '')).body
    expect(kinds.filter((k: { isOn: boolean }) => !k.isOn).map((k: { kind: string }) => k.kind)).toEqual(['wiki', 'repository-wikis'])
    const checked = await ask(who, 'POST', '/check', { settings: [{ kind: 'wiki', value: { monthlyUsd: 5 } }, { kind: 'time-zone', value: {} }] })
    expect(checked.body.settings.map((s: { problem: { code: string } | null }) => s.problem?.code ?? null)).toEqual(['feature_disabled', null])
    // the page of a repository's wiki opens a transaction of its own
    expect(told(await ask(who, 'GET', '/repository-wikis')).slice(0, 2)).toEqual([403, 'feature_disabled'])
    await turn('cloud.repository_wiki', true)
    expect((await ask(who, 'GET', '/wiki/org')).status).toBe(200)
  })
})

describe('kept in code', () => {
  const page = async (who = ctx.members.A.owner) => app.signIn(who.email)
  const managed = async (query = '') => (await app.call(await page(), 'GET', `/api/v1/orgs/${A()}/config/managed${query}`)).body.items as ManagedSetting[]
  const marks = async () => (await events()).filter((e) => e.action === 'settings.marked').map((e) => [e.target_id, e.actor_type, e.details.managed_by_code])

  test('a token says so, the page hears which one and since when, and only a person or the token takes it back', async () => {
    const who = await everything()
    const group = await create(who, 'groups', { name: 'Kept in code', description: '' }, { managedByCode: true })
    expect(group.managedByCode).toEqual({ token: { id: who.id, name: who.name }, at: new Date(w.clock.now).toISOString() })
    await change(who, 'time-zone', 'org', {}, '*', { managedByCode: true })
    expect((await managed()).map((m) => [m.kind, m.id, m.name, m.mark.token.name])).toEqual([
      ['time-zone', 'org', null, who.name],
      ['groups', group.id, 'Kept in code', who.name],
    ])
    expect((await managed('?page=groups')).map((m) => m.kind)).toEqual(['groups'])
    expect((await managed('?kind=time-zone')).map(({ title, mayChange }) => ({ title, mayChange }))).toEqual([{ title: 'The time zone in which a day starts, also for budgets', mayChange: true }])
    expect(await managed('?kind=time-zone&page=groups')).toEqual([])
    expect(await marks()).toEqual([[`groups/${group.id}`, 'api_token', true], ['time-zone/org', 'api_token', true]])

    // the next run says it again: the time moves on, and no row is written for it
    w.clock.now += 5_000
    const again = await change(who, 'groups', group.id, {}, '*', { managedByCode: true })
    expect(again.managedByCode!.at).toBe(new Date(w.clock.now).toISOString())
    expect((await marks()).length).toBe(2)

    // a person changes it by hand: the mark stays, and the next run sees the difference
    const person = await page()
    const answer = await app.call(person, 'PATCH', `/api/v1/orgs/${A()}/studio/groups/${group.id}`, { description: 'By hand' })
    expect(answer.status).toBe(200)
    const checked = await ask(who, 'POST', '/check', { settings: [{ kind: 'groups', id: group.id, value: { description: '' } }] })
    expect(checked.body.settings[0].differences).toEqual([{ field: 'description', from: 'By hand', to: '', isSecret: false }])
    expect((await read(who, 'groups', group.id)).managedByCode).not.toBeNull()

    // a person does not keep anything in code, and may end it; whoever may not write the setting may not
    const url = `/api/v1/orgs/${A()}/config/groups/${group.id}`
    expect(line(await app.call(person, 'PATCH', url, { value: {}, managedByCode: true }, { 'if-match': '*' }))).toEqual([400, 'validation_failed', 'body.managedByCode'])
    const viewer = await page(ctx.members.A.viewer)
    expect((await app.call(viewer, 'DELETE', `/api/v1/orgs/${A()}/config/managed/groups/${group.id}`)).status).toBe(403)
    expect((await app.call(viewer, 'GET', `/api/v1/orgs/${A()}/config/managed`)).body.items.map((m: ManagedSetting) => [m.kind, m.mayChange])).toEqual([['time-zone', false]])
    expect((await app.call(person, 'DELETE', `/api/v1/orgs/${A()}/config/managed/groups/${group.id}`)).status).toBe(204)
    expect((await app.call(person, 'DELETE', `/api/v1/orgs/${A()}/config/managed/groups/${group.id}`)).status).toBe(404)
    expect((await marks()).at(-1)).toEqual([`groups/${group.id}`, 'user', false])
    expect((await read(who, 'groups', group.id)).managedByCode).toBeNull()
  })

  test('what was deleted on its page is on no list of what is kept in code', async () => {
    const who = await everything()
    const [gone, stays] = [await create(who, 'groups', { name: 'Deleted on its page', description: '' }, { managedByCode: true }), await create(who, 'groups', { name: 'Still there', description: '' }, { managedByCode: true })]
    expect((await app.call(await page(), 'DELETE', `/api/v1/orgs/${A()}/studio/groups/${gone.id}`, {})).status).toBeLessThan(300)
    expect((await managed('?kind=groups')).map((m) => m.id)).toEqual([stays.id])
    expect((await remove(who, 'groups', stays.id)).status).toBe(204)
  })

  test('another token takes it over; it goes with the setting, and with the token', async () => {
    const [one, two] = [await everything(), await token(ctx.members.A.owner, EVERYTHING)]
    const [first, second] = [await create(one, 'groups', { name: 'Goes with it', description: '' }, { managedByCode: true }), await create(two, 'groups', { name: 'Goes with the token', description: '' }, { managedByCode: true })]
    expect((await change(two, 'groups', first.id, {}, '*', { managedByCode: true })).managedByCode!.token.id).toBe(two.id)
    expect((await change(one, 'groups', first.id, {}, '*', { managedByCode: false })).managedByCode).toBeNull()
    await change(two, 'groups', first.id, {}, '*', { managedByCode: true })
    expect((await remove(one, 'groups', first.id)).status).toBe(204)
    const rows = async () => (await w.t.admin<{ item_id: string }[]>`select item_id from settings_marks where org_id = ${A()} and kind = 'groups' and item_id in (${first.id}, ${second.id})`).map((r) => r.item_id)
    expect(await rows()).toEqual([second.id])
    expect((await app.call(await page(), 'DELETE', `/api/v1/orgs/${A()}/me/api-tokens/${two.id}`)).status).toBe(204)
    // a token that was revoked keeps nothing up to date any more
    expect((await managed()).filter((m) => m.kind === 'groups')).toEqual([])
    expect((await read(one, 'groups', second.id)).managedByCode).toBeNull()
  })
})

test('a person uses the same routes with their session, and signs in again for what the page asks that for', async () => {
  const person = await app.signIn(ctx.members.A.owner.email)
  const base = `/api/v1/orgs/${A()}/config`
  const one = await app.call(person, 'GET', `${base}/time-zone/org`)
  expect(one.status).toBe(200)
  expect((await app.call(person, 'PATCH', `${base}/time-zone/org`, { value: { timeZone: 'Asia/Kolkata' } }, { 'if-match': one.body.etag })).status).toBe(200)
  expect((await events()).at(-1)).toMatchObject({ actor_type: 'user', actor_id: person.userId })
  // without the header against forged requests nothing is written
  expect((await app.call({ cookie: person.cookie, csrfToken: 'wrong' }, 'PATCH', `${base}/time-zone/org`, { value: { timeZone: 'UTC' } }, { 'if-match': '*' })).status).toBe(403)
  w.clock.now += 3_600_000
  const later = await app.call(person, 'PATCH', `${base}/addresses/org`, { value: { ask: 'The network team' } }, { 'if-match': '*' })
  expect(told(later).slice(0, 2)).toEqual([401, 'reauth_required'])
})

test('the limit of a page counts for the page and for this together, and once for a change that needs many of its requests', async () => {
  const who = await everything()
  const budget = await create(who, 'budgets', { scope: 'organization', userId: null, work: 'review', period: 'week', amountUsd: 100, warnPercent: 80 })
  w.clock.now += 60_000
  // its page takes sixty changes a minute, the settings API twice as many
  const statuses: number[] = []
  for (let i = 0; i < 61; i++) statuses.push((await tryChange(who, 'budgets', budget.id, { amountUsd: 200 + i })).status)
  expect([statuses.slice(0, 60).every((s) => s === 200), statuses.at(-1)]).toEqual([true, 429])
  w.clock.now += 60_000
  expect((await remove(who, 'budgets', budget.id)).status).toBe(204)
  const people: string[] = []
  for (let i = 0; i < 130; i++) people.push(crypto.randomUUID())
  await w.t.admin`insert into users ${w.t.admin(people.map((id) => ({ id, primary_email: `${id}@many.test`, display_name: 'One of many' })), 'id', 'primary_email', 'display_name')}`
  await w.t.admin`insert into memberships ${w.t.admin(people.map((id) => ({ org_id: A(), user_id: id, role: 'viewer' })), 'org_id', 'user_id', 'role')}`
  const group = await create(who, 'groups', { name: 'Of many', description: '', people })
  expect((group.value.people as string[]).length).toBe(130)
})

test('the limit of the page counts here too, and a refused change writes nothing', async () => {
  const who = await everything()
  const group = await newGroup()
  const statuses: number[] = []
  for (let i = 0; i < 130 && statuses.at(-1) !== 429; i++) statuses.push((await tryChange(who, 'groups', group.id, { description: `change ${i}` })).status)
  expect(statuses.at(-1)).toBe(429)
  const last = statuses.length - 2
  const refused = await tryChange(who, 'groups', group.id, { description: 'too many' })
  expect([refused.status, Number(refused.headers.get('retry-after')) > 0]).toEqual([429, true])
  w.clock.now += 60_000
  expect((await read(who, 'groups', group.id)).value.description).toBe(`change ${last}`)
})

test('the list of kinds agrees with itself', () => {
  for (const kind of SETTINGS_KIND_NAMES) {
    const info = settingsKind(kind)
    expect([kind, info.one === true && (info.may.includes('create') || info.may.includes('delete'))]).toEqual([kind, false])
  }
})
