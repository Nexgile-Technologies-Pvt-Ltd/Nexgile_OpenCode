/**
 * People's own secrets themselves, against PostgreSQL (CTL-8): who may keep one and what for, that nobody reads a value again, what the organisation allows,
 * and what the administrators see. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { describe, expect, test } from 'bun:test'
import { type PersonalSecret, PERSONAL_SECRET_LIMITS as L } from '@nexgile/platform-client'
import { callWith, mintToken } from '../../../../test/helpers/api-tokens.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { A, app, B, ctx, repository, w, workspace } from '../../rule-sets/__tests__/rules-world.ts'
import { all, choose, connect, events, listed, mine, ofOrganization, openOwnWorld, own, people, put, rules, save, shared, turnOwn } from './own-world.ts'

openOwnWorld()

const VALUE = 'a-secret-value-of-eddie-4711'
const day = (n: number) => new Date(w.clock.now + n * 86_400_000).toISOString()

describe('a person', () => {
  test('makes, changes and deletes one; no answer and no row of the record has the value', async () => {
    const { editor, admin } = people()
    const empty = await own(editor)
    expect(empty).toEqual({ items: [], rules: { allowed: true, names: [], wins: 'person' }, mayAdd: true, limit: L.perPerson })
    const answers: string[] = []
    const first = await put(editor, 'STAGING_API_TOKEN', { value: VALUE, endsAt: day(30) })
    answers.push(first.text)
    const made = first.body.secret as PersonalSecret
    expect(made).toMatchObject({ name: 'STAGING_API_TOKEN', everywhere: true, workspaces: [], repositories: [], endsAt: day(30), state: 'counts', alsoOfOrganization: false, version: 1, lastUsedAt: null })
    // another place and no end, and the value stays; then another value
    const ws = await workspace(editor)
    const second = await put(editor, 'STAGING_API_TOKEN', { everywhere: false, workspaceIds: [ws, ws], expectedVersion: 1 })
    const third = await put(editor, 'STAGING_API_TOKEN', { value: `${VALUE}-new`, everywhere: false, workspaceIds: [ws], expectedVersion: 2 })
    answers.push(second.text, third.text)
    expect(third.body.secret).toMatchObject({ id: made.id, everywhere: false, workspaces: [{ id: ws }], endsAt: null, version: 3, state: 'counts' })
    for (const path of [mine(), all(), all('?q=staging')]) answers.push((await app.call(path === mine() ? editor : admin, 'GET', path)).text)
    expect((await app.call(editor, 'DELETE', mine('/STAGING_API_TOKEN'))).status).toBe(204)
    expect((await own(editor)).items).toEqual([])
    expect((await app.call(editor, 'DELETE', mine('/STAGING_API_TOKEN'))).status).toBe(404)

    const said = await events()
    expect(said.map(({ action, actor, target, details }) => [action, actor, target, details])).toEqual([
      ['personal_secret.created', editor.userId, made.id, { label: 'STAGING_API_TOKEN', everywhere: true, workspaces: 0, repositories: 0, ends: true, new_value: true }],
      ['personal_secret.changed', editor.userId, made.id, { label: 'STAGING_API_TOKEN', everywhere: false, workspaces: 1, repositories: 0, ends: false, new_value: false }],
      ['personal_secret.changed', editor.userId, made.id, { label: 'STAGING_API_TOKEN', everywhere: false, workspaces: 1, repositories: 0, ends: false, new_value: true }],
      ['personal_secret.deleted', editor.userId, editor.userId, { label: 'STAGING_API_TOKEN', reason: 'person', count: 1 }],
    ])
    for (const part of [VALUE, VALUE.slice(-8), VALUE.slice(0, 12)]) expect([part, [...answers, JSON.stringify(said)].filter((text) => text.includes(part))]).toEqual([part, []])
  })

  test('the value stands encrypted in the database, and nothing else has it', async () => {
    await save(people().editor, 'MY_KEY', VALUE)
    const [row] = await w.t.admin<{ sealed: Buffer; bytes: number; text: string }[]>`select value_encrypted as sealed, value_bytes as bytes, to_jsonb(s)::text as text from personal_secrets s where org_id = ${A()}`
    expect(row!.bytes).toBe(VALUE.length)
    expect(Buffer.from(row!.sealed).toString('latin1')).not.toContain(VALUE.slice(0, 10))
    expect(row!.text).not.toContain(VALUE.slice(0, 10))
  })

  test('sees their own alone: two people keep the same name, and nobody finds one of the other', async () => {
    const { owner, admin, editor } = people()
    await save(editor, 'MY_KEY', 'of-eddie-0000000000')
    await save(admin, 'MY_KEY', 'of-adam-00000000000')
    expect((await own(owner)).items).toEqual([])
    const [eddies, adams] = [(await own(editor)).items[0]!, (await own(admin)).items[0]!]
    expect(eddies.id).not.toBe(adams.id)
    expect((await app.call(owner, 'DELETE', mine('/MY_KEY'))).status).toBe(404)
    expect((await app.call(editor, 'DELETE', mine('/MY_KEY'))).status).toBe(204)
    expect((await own(admin)).items).toHaveLength(1)
  })

  test('the same one saved twice at the same moment, or in two tabs, is there once, and the second hears it', async () => {
    const { editor } = people()
    const both = await Promise.all([1, 2, 3].map((n) => put(editor, 'MY_KEY', { value: `value-number-${n}` })))
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409, 409])
    expect(both.find(({ status }) => status === 409)!.body.error).toMatchObject({ code: 'conflict', details: { reason: 'changed_meanwhile' } })
    const change = await Promise.all([put(editor, 'MY_KEY', { endsAt: day(1), expectedVersion: 1 }), put(editor, 'MY_KEY', { endsAt: day(2), expectedVersion: 1 })])
    expect(change.map(({ status }) => status).sort()).toEqual([200, 409])
    expect((await own(editor)).items.map(({ version }) => version)).toEqual([2])
    // one that was deleted in the other tab is not made again in silence
    await app.call(editor, 'DELETE', mine('/MY_KEY'))
    expect((await put(editor, 'MY_KEY', { value: 'x'.repeat(20), expectedVersion: 2 })).status).toBe(409)
  })

  test('a wrong name or body is refused with the name of the field, and nothing is stored', async () => {
    const { editor } = people()
    const asked = async (name: string, body: Record<string, unknown>) => {
      const { status, text } = await app.call(editor, 'PUT', mine(`/${name}`), { value: 'x', everywhere: true, endsAt: null, expectedVersion: null, ...body })
      return { status, text }
    }
    for (const [name, body, field] of [
      ['lower_case', {}, 'name'], ['1ST', {}, 'name'], ['PATH', {}, 'reserved'], ['NEXGILE_X', {}, 'reserved'], ['GIT_TOKEN', {}, 'reserved'], ['BASH_ENV', {}, 'reserved'], ['PROMPT_COMMAND', {}, 'reserved'], ['A'.repeat(129), {}, 'name'],
      ['OK', { value: '' }, 'value'], ['OK', { value: undefined }, 'value'], ['OK', { value: 'a\0b' }, 'NUL'], ['OK', { value: 'x'.repeat(65_537) }, 'value'], ['OK', { value: 1 }, 'value'], ['OK', { everywhere: 'yes' }, 'everywhere'], ['OK', { everywhere: undefined }, 'everywhere'],
      ['OK', { everywhere: false }, 'workspaceIds'], ['OK', { workspaceIds: [crypto.randomUUID()] }, 'everywhere'], ['OK', { everywhere: false, workspaceIds: ['x'] }, 'workspaceIds'], ['OK', { endsAt: 'tomorrow' }, 'endsAt'], ['OK', { endsAt: undefined }, 'endsAt'],
      ['OK', { endsAt: day(-1) }, 'endsAt'], ['OK', { hint: 'x' }, 'hint'], ['OK', { expectedVersion: 0 }, 'expectedVersion'],
    ] as const) {
      const { status, text } = await asked(name, body)
      expect([name, body, status, text.includes(field)]).toEqual([name, body, 400, true])
      w.clock.now += 2_000
    }
    expect((await app.call(editor, 'PUT', mine('/OK'), undefined)).status).toBe(400)
    expect((await asked('OK', { value: 'x'.repeat(600_000) })).status).toBe(413)
    expect((await own(editor)).items).toEqual([])
    // and these are good: a line break, 64 KiB, the value that the organisation has too
    await ofOrganization('SHARED', 'the-same-value-0000')
    for (const [name, value] of [['TWO_LINES', 'first\nsecond\n'], ['LARGE', 'ß'.repeat(32_768)], ['SHARED', 'the-same-value-0000'], ['QUOTES', `'"$(id)\`\\`]] as const) await save(editor, name, value)
    expect((await own(editor)).items.map(({ name, alsoOfOrganization, state }) => [name, alsoOfOrganization, state])).toEqual([['LARGE', false, 'counts'], ['QUOTES', false, 'counts'], ['SHARED', true, 'counts'], ['TWO_LINES', false, 'counts']])
  })

  test('is for workspaces they work in and repositories of the organisation; anything else is not there', async () => {
    const { editor, admin, viewer } = people()
    const [mineWs, adams, repo, theirs] = [await workspace(editor), await workspace(admin), await repository(), await repository(B())]
    const looksOnly = await workspace(admin)
    await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${looksOnly}, ${A()}, ${editor.userId}, 'viewer', ${admin.userId}, now())`
    for (const [places, kind] of [[{ workspaceIds: [adams] }, 'workspace'], [{ workspaceIds: [mineWs, looksOnly] }, 'workspace'], [{ workspaceIds: [crypto.randomUUID()] }, 'workspace'], [{ repositoryIds: [theirs.id] }, 'repository']] as const) {
      const { status, body, text } = await put(editor, 'MY_KEY', { value: VALUE, everywhere: false, ...places })
      expect([status, body.error.details]).toEqual([404, { reason: 'place_not_found', kind }])
      expect(text).not.toContain(adams)
      expect(text).not.toContain(theirs.id)
    }
    expect((await own(editor)).items).toEqual([])
    const one = await save(editor, 'MY_KEY', VALUE, { everywhere: false, workspaceIds: [mineWs], repositoryIds: [repo.id] })
    expect([one.workspaces.map(({ id }) => id), one.repositories]).toEqual([[mineWs], [{ id: repo.id, name: `127.0.0.1:4110/${repo.name}` }]])
    // what it was for goes, and it is for nothing: never for everything
    await w.t.admin`delete from repositories where id = ${repo.id}`
    await w.t.admin`update workspaces set desired_state = 'deleted', state = 'deleted' where id = ${mineWs}`
    expect((await own(editor)).items[0]).toMatchObject({ everywhere: false, workspaces: [], repositories: [], state: 'nowhere' })
    // somebody who only looks on in the organisation has no use for one
    const refused = await put(viewer, 'MY_KEY', { value: VALUE })
    expect([refused.status, refused.body.error.details.reason, (await own(viewer)).mayAdd]).toEqual([403, 'works_nowhere', false])
  })

  test('at most 100, and 512 KiB together', async () => {
    const { editor } = people()
    const big = 'x'.repeat(65_536)
    for (let n = 0; n < 8; n++) await save(editor, `BIG_${n}`, big)
    const more = await put(editor, 'ONE_MORE', { value: 'x' })
    expect([more.status, more.body.error]).toMatchObject([422, { code: 'limit_reached', details: { limit: 'personal_secrets_bytes', max: L.bytesPerPerson } }])
    // a smaller one in the place of one that is there makes room
    expect((await put(editor, 'BIG_0', { value: 'x', expectedVersion: 1 })).status).toBe(200)
    await save(editor, 'ONE_MORE', 'x')
    await w.t.admin`delete from personal_secrets where org_id = ${A()}`
    await w.t.admin`insert into personal_secrets (org_id, id, user_id, name, value_encrypted, value_bytes, everywhere, created_at, updated_at)
      select ${A()}, gen_random_uuid(), ${editor.userId}, 'MANY_' || n, '\\x01'::bytea, 1, true, now(), now() from generate_series(1, ${L.perPerson}) n`
    const over = await put(editor, 'ONE_MORE', { value: 'x' })
    expect([over.status, over.body.error]).toMatchObject([422, { code: 'limit_reached', details: { limit: 'personal_secrets', max: L.perPerson } }])
    expect((await put(editor, 'MANY_1', { endsAt: day(1), expectedVersion: 1 })).status).toBe(200)
  })
})

describe('the organisation', () => {
  test('says whether there are any, for which names, and whose value counts, and each secret says what holds for it', async () => {
    const { editor } = people()
    await ofOrganization('SHARED', 'of-the-organisation')
    await ofOrganization('HIDDEN', 'not-for-workspaces', { shareWithWorkspaces: false })
    for (const name of ['SHARED', 'HIDDEN', 'MY_KEY', 'OLD']) await save(editor, name, `value-of-${name}`, name === 'OLD' ? { endsAt: day(1) } : {})
    const states = async () => Object.fromEntries((await own(editor)).items.map(({ name, state }) => [name, state]))
    expect(await states()).toEqual({ HIDDEN: 'counts', MY_KEY: 'counts', OLD: 'counts', SHARED: 'counts' })
    // a secret that the organisation does not give to workspaces is not told to anybody
    expect((await own(editor)).items.filter(({ alsoOfOrganization }) => alsoOfOrganization).map(({ name }) => name)).toEqual(['SHARED'])
    expect(await choose({ wins: 'organization' })).toMatchObject({ version: 1, wins: 'organization', updatedBy: { id: people().admin.userId } })
    expect(await states()).toMatchObject({ HIDDEN: 'counts', SHARED: 'organization_wins' })
    await choose({ names: ['MY_*', 'OL?', 'MY_*'] })
    expect((await own(editor)).rules).toEqual({ allowed: true, names: ['MY_*', 'OL?'], wins: 'organization' })
    expect(await states()).toEqual({ HIDDEN: 'name_not_allowed', MY_KEY: 'counts', OLD: 'counts', SHARED: 'name_not_allowed' })
    const other = await put(editor, 'OTHER', { value: 'x' })
    expect([other.status, other.body.error.details]).toEqual([403, { reason: 'name_not_allowed', names: ['MY_*', 'OL?'] }])
    w.clock.now += 2 * 86_400_000
    expect(await states()).toMatchObject({ OLD: 'ended' })
    await choose({ allowed: false })
    expect((await put(editor, 'MY_OTHER', { value: 'x' })).body.error.details.reason).toBe('not_allowed')
    // they stay, and their people can delete them
    expect((await own(editor)).items).toHaveLength(4)
    expect((await app.call(editor, 'DELETE', mine('/MY_KEY'))).status).toBe(204)
    expect((await events()).filter(({ action }) => action === 'personal_secret.rules_changed').map(({ details }) => details)).toEqual([
      { allowed: true, patterns: [], wins: 'organization', allowed_was: true, patterns_were: [], wins_was: 'person' },
      { allowed: true, patterns: ['MY_*', 'OL?'], wins: 'organization', allowed_was: true, patterns_were: [], wins_was: 'organization' },
      { allowed: false, patterns: ['MY_*', 'OL?'], wins: 'organization', allowed_was: true, patterns_were: ['MY_*', 'OL?'], wins_was: 'organization' },
    ])
  })

  test('two administrators who change the rules at the same moment: the second one is told', async () => {
    const { owner, admin } = people()
    const body = { allowed: true, names: [], wins: 'person', expectedVersion: 0 }
    const both = await Promise.all([app.call(owner, 'PUT', rules(), { ...body, allowed: false }), app.call(admin, 'PUT', rules(), { ...body, wins: 'organization' })])
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
    expect((await app.call(owner, 'PUT', rules(), { ...body, allowed: false, expectedVersion: 7 })).body.error).toMatchObject({ code: 'conflict' })
    for (const [bad, field] of [[{ names: ['my_*'] }, 'names'], [{ names: [''] }, 'names'], [{ names: Array.from({ length: 51 }, (_, n) => `N${n}`) }, 'names'], [{ wins: 'nobody' }, 'wins'], [{ allowed: undefined }, 'allowed'], [{ more: 1 }, 'more'], [{ expectedVersion: '1' }, 'expectedVersion']] as const) {
      const { status, text } = await app.call(admin, 'PUT', rules(), { ...body, ...bad })
      expect([bad, status, text.includes(field)]).toEqual([bad, 400, true])
    }
  })

  test('administrators see names, people and age, find them, and can end one; they read none', async () => {
    const { owner, admin, editor } = people()
    const ws = await workspace(editor)
    await save(editor, 'EDDIES_KEY', VALUE, { everywhere: false, workspaceIds: [ws] })
    await save(admin, 'ADAMS_KEY', VALUE)
    const { items, total, nextCursor } = await listed()
    expect([total, nextCursor, items.map(({ name, person, everywhere, workspaces, repositories, state }) => [name, person.id, everywhere, workspaces, repositories, state])]).toEqual([
      2, null, [['ADAMS_KEY', admin.userId, true, 0, 0, 'counts'], ['EDDIES_KEY', editor.userId, false, 1, 0, 'counts']],
    ])
    expect(items[1]!.person.email).toBe(editor.email)
    expect((await listed(`?q=${encodeURIComponent(editor.email)}`)).items.map(({ name }) => name)).toEqual(['EDDIES_KEY'])
    expect((await listed('?q=adams_')).total).toBe(1)
    expect((await listed('?q=%25')).total).toBe(0)
    const first = await listed('?limit=1')
    expect((await listed(`?limit=1&cursor=${first.nextCursor}`)).items.map(({ name }) => name)).toEqual(['EDDIES_KEY'])
    expect((await app.call(admin, 'GET', all('?cursor=bm8'))).status).toBe(400)
    const id = items[1]!.id
    expect((await app.call(owner, 'DELETE', all(`/${id}`))).status).toBe(204)
    expect((await app.call(owner, 'DELETE', all(`/${id}`))).status).toBe(404)
    expect((await own(editor)).items).toEqual([])
    expect((await events()).at(-1)).toMatchObject({ action: 'personal_secret.deleted', actor: owner.userId, target: editor.userId, details: { label: 'EDDIES_KEY', reason: 'administrator', count: 1 } })
  })

  test('1,000 of them: a page of the list is one quick answer', async () => {
    const { editor } = people()
    await w.t.admin`with someone as (insert into users (id, primary_email, display_name) select gen_random_uuid(), 'many-' || n || '-' || ${ctx.orgA.slug}::text || '@a.test', 'Many ' || n from generate_series(1, 10) n returning id),
      member as (insert into memberships (org_id, user_id, role) select ${A()}, id, 'editor' from someone returning user_id)
      select count(*) from member`
    await w.t.admin`insert into personal_secrets (org_id, id, user_id, name, value_encrypted, value_bytes, everywhere, created_at, updated_at)
      select ${A()}, gen_random_uuid(), m.user_id, 'KEY_' || n, '\\x01'::bytea, 1, true, now(), now() from memberships m join users u on u.id = m.user_id and u.primary_email::text like 'many-%' cross join generate_series(1, 100) n where m.org_id = ${A()}`
    const at = performance.now()
    const { items, total } = await listed('?limit=100')
    expect([items.length, total, performance.now() - at < 1_000]).toEqual([100, 1_000, true])
    expect((await listed('?q=KEY_100')).total).toBe(10)
    await w.t.admin`delete from memberships m using users u where u.id = m.user_id and m.org_id = ${A()} and u.primary_email::text like 'many-%'`
    expect((await listed()).total).toBe(0)
    expect(editor.userId).toBeTruthy()
  })
})

describe('who may', () => {
  const calls = (orgId: string, id: string): Array<[string, string, Record<string, unknown> | undefined]> => [
    ['GET', mine('', orgId), undefined],
    ['PUT', mine('/NEW_ONE', orgId), { value: 'x', everywhere: true, endsAt: null, expectedVersion: null }],
    ['DELETE', mine('/MY_KEY', orgId), undefined],
    ['GET', all('', orgId), undefined],
    ['GET', rules(orgId), undefined],
    ['PUT', rules(orgId), { allowed: false, names: [], wins: 'person', expectedVersion: 0 }],
    ['DELETE', all(`/${id}`, orgId), undefined],
  ]
  const answers = async (who: Person | null, orgId: string, id: string) => {
    const out: number[] = []
    for (const [method, path, body] of calls(orgId, id)) out.push((await app.call(who, method, path, body)).status)
    return out
  }

  test('each role what it is for, another organisation nothing at all, and nobody anything while the switch is off', async () => {
    const { owner, editor, viewer } = people()
    const { id } = await save(editor, 'MY_KEY', VALUE)
    expect(await answers(viewer, A(), id)).toEqual([200, 403, 404, 403, 403, 403, 403])
    expect(await answers(null, A(), id)).toEqual([401, 401, 401, 401, 401, 401, 401])
    // Grace: every address of the other organisation is not there, and hers knows nothing of its numbers
    expect(await answers(ctx.members.B.owner, A(), id)).toEqual([404, 404, 404, 404, 404, 404, 404])
    expect((await app.call(ctx.members.B.owner, 'DELETE', all(`/${id}`, B()))).status).toBe(404)
    await turnOwn(false)
    for (const who of [owner, editor]) {
      const [first] = [await app.call(who, 'GET', mine())]
      expect([first.status, first.body.error.code]).toEqual([403, 'feature_disabled'])
      expect(new Set(await answers(who, A(), id))).toEqual(new Set([403]))
    }
    await turnOwn(true)
    expect((await own(editor)).items.map(({ name }) => name)).toEqual(['MY_KEY'])
    expect(await answers(editor, A(), id)).toEqual([200, 200, 204, 403, 403, 403, 403])
    const other = await save(editor, 'OTHER', VALUE)
    expect(await answers(owner, A(), other.id)).toEqual([200, 200, 404, 200, 200, 200, 204])
  })

  test('no API token opens any of it, neither a personal one nor a service token', async () => {
    const { owner } = people()
    const { id } = await save(people().editor, 'MY_KEY', VALUE)
    for (const token of [await mintToken(w, A(), owner, ['org:read', 'settings_secrets:read', 'settings_secrets:write']), await mintToken(w, A(), owner, ['settings_secrets:write'], { service: 'admin' })]) {
      for (const [method, path, body] of calls(A(), id)) {
        const { status } = await callWith(app, token, method, path, body)
        expect([method, path, [401, 403].includes(status)]).toEqual([method, path, true])
      }
    }
    // the rules are in the settings that a program may change, with the scope of the page
    const reader = await mintToken(w, A(), owner, ['org:read'])
    const refused = await callWith(app, reader, 'GET', `/api/v1/orgs/${A()}/config/personal-secrets`)
    expect([refused.status, refused.text.includes('settings_secrets:read')]).toEqual([403, true])
  })

  test('somebody who leaves the organisation takes their own with them, and the record says so', async () => {
    const { owner, admin } = people()
    const id = crypto.randomUUID()
    const leaver = await w.signIn(`leaver-${id.slice(0, 8)}@a.test`)
    await w.t.admin`insert into memberships (org_id, user_id, role) values (${A()}, ${leaver.userId}, 'editor')`
    await save(leaver, 'MY_KEY', VALUE)
    await save(leaver, 'MY_OTHER', VALUE)
    await save(admin, 'MY_KEY', VALUE)
    expect((await app.call(owner, 'DELETE', `/api/v1/orgs/${A()}/members/${leaver.userId}`)).status).toBeLessThan(300)
    expect((await listed()).items.map(({ person }) => person.id)).toEqual([admin.userId])
    expect((await events()).at(-1)).toMatchObject({ action: 'personal_secret.deleted', actor: owner.userId, target: leaver.userId, details: { reason: 'left', count: 2 } })
  })

  test('somebody who loses their place in a workspace has nothing for it any more, also when they come back', async () => {
    const { owner, editor } = people()
    const its = await shared([[owner, 'editor']])
    await save(owner, 'MY_KEY', VALUE, { everywhere: false, workspaceIds: [its.id] })
    expect((await its.of(owner)).env).toEqual({ MY_KEY: VALUE })
    const path = `/api/v1/orgs/${A()}/workspaces/${its.id}/access/${owner.userId}`
    expect((await app.call(editor, 'DELETE', path)).status).toBeLessThan(300)
    expect((await own(owner)).items[0]).toMatchObject({ workspaces: [], state: 'nowhere' })
    expect((await app.call(editor, 'PUT', path, { role: 'editor' })).status).toBeLessThan(300)
    await connect(its.id, owner)
    expect((await its.of(owner)).env).toEqual({})
  })
})
