/**
 * The tokens that a workspace's runner gets for its threads, against PostgreSQL and the made-up clouds (MCH-13): who gets one, what it says, that nobody gets
 * one for another workspace, repository or audience, that no cloud takes a wrong one, and that a change of the keys breaks none.
 */
import { describe, expect, test } from 'bun:test'
import { createLocalJWKSet, decodeJwt, decodeProtectedHeader, exportJWK, generateKeyPair, jwtVerify, SignJWT } from 'jose'
import { IdentityClaims } from '@nexgile/platform-client'
import { IDENTITY_REFUSALS } from '@nexgile/platform-client/internal'
import type { CloudCall } from '../../../../../../infra/dev/fake-clouds/core.ts'
import { A, app, ctx, give, group, make, path, repository, task, turn, w } from '../../rule-sets/__tests__/rules-world.ts'
import { tokensForRunner } from '../tokens.ts'
import { forgetUses, listSignIns } from '../store.ts'
import { AWS, changeIn, CLIENT, clouds, eventsOf, ISSUER, listIns, machine, makeIn, ON, openCloudWorld, PROVIDER, signIns, TENANT, trust, turnIdentity, VAULT } from './cloud-world.ts'

openCloudWorld()

const nameOf = (name: string) => `127.0.0.1%3A4110/${name}`
const claimsOf = (token: string) => IdentityClaims.parse(decodeJwt(token))
const editor = () => `person:${ctx.members.A.editor.userId}`

describe('what a thread gets', () => {
  test('a token for each sign-in of its repository, which says whose work it is and nothing else', async () => {
    const [shop, desk] = [await repository(), await repository()]
    const its = await machine([shop.id])
    await makeIn({ name: 'aws', repositoryIds: [shop.id] })
    await makeIn({ name: 'vault', settings: { cloud: 'vault', address: VAULT, role: 'nexgile' }, minutes: 60, repositoryIds: [shop.id, desk.id] })
    await makeIn({ name: 'elsewhere', repositoryIds: [desk.id] })
    const { items, refusal } = await its.tokens({ thread: 'th_7', repository: { id: shop.id, branch: 'release/1' } })
    expect([refusal, items.map(({ name, audience, seconds }) => [name, audience, seconds])]).toEqual([undefined, [['aws', 'sts.amazonaws.com', 900], ['vault', VAULT, 3420]]])
    const [aws, vault] = items.map(({ token }) => claimsOf(token))
    const now = Math.floor(w.clock.now / 1000)
    expect(aws).toEqual({
      iss: ISSUER, sub: `org:${ctx.orgA.slug}:repo:${nameOf(shop.name)}:branch:release/1`, aud: 'sts.amazonaws.com', iat: now - 180, nbf: now - 180, exp: now + 900, jti: expect.any(String),
      organization: ctx.orgA.slug, organization_id: A(), workspace_id: its.id, thread_id: 'th_7', repository: `127.0.0.1:4110/${shop.name}`, repository_id: shop.id, branch: 'release/1',
      started_by: 'person', people: [ctx.members.A.editor.userId],
    })
    // never more than an hour between its two times, and never twice the same number
    expect(vault!.exp - vault!.iat).toBe(3600)
    expect(vault!.jti).not.toBe(aws!.jti)
    expect(decodeProtectedHeader(items[0]!.token)).toEqual({ alg: 'RS256', typ: 'JWT', kid: expect.any(String) })
    await jwtVerify(items[0]!.token, createLocalJWKSet(await w.deps.keys.identity.jwks()), { issuer: ISSUER, audience: 'sts.amazonaws.com', currentDate: new Date(w.clock.now) })
  })

  test('says who or what started it, and one from outside begins with another word', async () => {
    const shop = await repository()
    const its = await machine([shop.id])
    const one = await makeIn({ repositoryIds: [shop.id] })
    const automation = Bun.randomUUIDv7()
    const said = async (from: string[]) => {
      const { items, refusal } = await its.tokens({ from })
      return items[0] ? (({ started_by, sub, task_id, automation_id, door, people }) => ({ started_by, outside: sub.startsWith('outside:org:'), task_id, automation_id, door, people }))(claimsOf(items[0].token)) : refusal!.code
    }
    const none = { task_id: undefined, automation_id: undefined, door: undefined, people: undefined }
    expect(await said([editor()])).toEqual({ ...none, started_by: 'person', outside: false, people: [ctx.members.A.editor.userId] })
    expect(await said(['task:nightly'])).toEqual({ ...none, started_by: 'schedule', outside: false, task_id: 'nightly' })
    expect(await said([`automation:${automation}`])).toEqual({ ...none, started_by: 'automation', outside: false, automation_id: automation })
    // from outside, from nobody known, and from something that this version does not know
    const outside = [[editor(), 'door:slack'], ['door:api', 'task:nightly'], [], ['person:nobody'], [editor(), 'moon:1']]
    for (const from of outside) expect(await said(from)).toBe('outside')
    await changeIn(one, { outside: true })
    for (const from of outside) expect(await said(from)).toMatchObject({ started_by: 'outside', outside: true })
    expect(await said([editor(), 'door:slack'])).toMatchObject({ door: 'slack', people: [ctx.members.A.editor.userId] })
    expect(await said([editor()])).toMatchObject({ started_by: 'person', outside: false })
  })

  test('a thread that the platform started from outside counts as one, whatever the runner says', async () => {
    const shop = await repository()
    const its = await machine([shop.id])
    await makeIn({ repositoryIds: [shop.id] })
    await w.t.admin`insert into cowork_threads (id, org_id, workspace_id, repository_id, door, door_key, title, workspace_choice, budget_usd, state, runner_thread_id)
      values (${Bun.randomUUIDv7()}, ${A()}, ${its.id}, ${shop.id}, 'ticket', ${Bun.randomUUIDv7()}, 'T', 'named', 5, 'working', 'th_out')`
    expect((await its.tokens({ thread: 'th_out' })).refusal).toMatchObject({ code: 'outside', message: expect.stringContaining('Settings, Cloud sign-in') })
    expect((await its.tokens({ thread: 'th_other' })).items).toHaveLength(1)
  })

  test('a set of rules that a sign-in is for is given only by somebody who may manage secrets', async () => {
    await turn(true, 'cloud.own_roles')
    const [pays, plain] = [await make('Payments', {}), await make('Plain', {})]
    await makeIn({ name: 'pays', audience: 'nexgile-pays', ruleSetIds: [pays.id] })
    const { owner, editor } = ctx.members.A
    const role = (await app.call(owner, 'POST', `/api/v1/orgs/${A()}/roles`, { name: 'Rules', rights: ['rules.manage'] })).body.id as string
    const holders = await app.call(owner, 'POST', `/api/v1/orgs/${A()}/roles/${role}/holders`, { to: [{ kind: 'person', id: editor.userId }] })
    expect(holders.status).toBeLessThan(300)
    try {
      for (const ref of [{ kind: 'group', id: await group('payers', [editor]) }, { kind: 'repository', id: (await repository()).id }, { kind: 'door', id: 'address' }] as const) {
        const refused = await give(pays, [ref], editor)
        expect([ref.kind, refused.status, refused.body.error?.details]).toEqual([ref.kind, 403, { reason: 'right_missing', rights: ['secrets.manage'] }])
        expect([ref.kind, (await give(plain, [ref], editor)).status, (await give(pays, [ref])).status]).toEqual([ref.kind, 200, 200])
      }
      // taking it away opens nothing
      const { items } = (await app.call(editor, 'GET', path(`/${pays.id}/places`))).body as { items: { placeId: string }[] }
      expect((await app.call(editor, 'DELETE', path(`/${pays.id}/places/${items[0]!.placeId}`))).status).toBe(204)
    } finally {
      await app.call(owner, 'DELETE', `/api/v1/orgs/${A()}/roles/${role}?expectedVersion=1&evenInUse=true`)
      await turn(false, 'cloud.own_roles')
    }
  })

  test('a sign-in for a set of rules counts where the set holds: for a person of a group, a task and a door', async () => {
    await turn(true)
    const shop = await repository()
    const its = await machine([shop.id])
    const [payments, nightly] = [await make('Payments', {}), await make('Nightly', {})]
    await give(payments, [{ kind: 'group', id: await group('payers', [ctx.members.A.editor]) }])
    await give(nightly, [{ kind: 'task', id: await task(its.id, 'Nightly'), workspaceId: its.id }] as never)
    const taskId = (await w.t.admin<{ id: string }[]>`select task as id from org_rule_set_places where task is not null and set_id = ${nightly.id}`)[0]!.id
    await makeIn({ name: 'pays', audience: 'nexgile-pays', ruleSetIds: [payments.id] })
    await makeIn({ name: 'sleeps', audience: 'nexgile-sleeps', ruleSetIds: [nightly.id] })
    const got = async (from: string[]) => (await its.tokens({ from, repository: null })).items.map(({ name, token }) => [name, claimsOf(token).rule_sets, claimsOf(token).sub])
    const sub = `org:${ctx.orgA.slug}:workspace:${its.id}`
    expect(await got([editor()])).toEqual([['pays', ['Payments'], sub]])
    expect(await got([`task:${taskId}`])).toEqual([['sleeps', ['Nightly'], sub]])
    expect(await got([`person:${ctx.members.A.owner.userId}`])).toEqual([])
    // the sets of rules are switched off, so none holds
    await turn(false)
    expect(await got([editor()])).toEqual([])
    await turn(true)
  })
})

describe('who gets none', () => {
  test('nobody for another repository, workspace or audience', async () => {
    const [shop, desk] = [await repository(), await repository()]
    const [here, there] = [await machine([shop.id]), await machine([desk.id])]
    await makeIn({ repositoryIds: [shop.id] })
    expect((await here.tokens({ audience: 'sts.amazonaws.com' })).items).toHaveLength(1)
    for (const { items, refusal } of [
      await here.tokens({ audience: 'https://evil.test' }),
      await here.tokens({ repository: { id: desk.id, branch: 'main' } }),
      await here.tokens({ repository: null }),
      await there.tokens({ repository: { id: shop.id, branch: 'main' } }),
      await there.tokens({}),
    ]) expect([items, refusal?.code]).toEqual([[], 'not_allowed'])
    expect((await here.tokens({ audience: 'https://evil.test' })).refusal!.message).toBe(`There is no sign-in to "https://evil.test" for work in 127.0.0.1:4110/${shop.name}. An administrator allows it under Settings, Cloud sign-in.`)
    expect(IDENTITY_REFUSALS).toContain('not_allowed')
  })

  test('nobody who left, lost the workspace or only looks there, and no work of theirs with somebody else', async () => {
    const shop = await repository()
    const its = await machine([shop.id])
    await makeIn({ repositoryIds: [shop.id] })
    const member = ctx.members.A.viewer
    const asks = async (...people: string[]) => (await its.tokens({ from: people.map((id) => `person:${id}`) })).refusal?.code
    const { userId } = ctx.members.A.editor
    expect(await asks(userId)).toBeUndefined()
    expect([await asks(member.userId), await asks(userId, member.userId), await asks(ctx.members.B.editor.userId), await asks(Bun.randomUUIDv7())]).toEqual(Array(4).fill('person_gone'))
    await w.t.admin`insert into workspace_access (org_id, workspace_id, user_id, role, added_by) values (${A()}, ${its.id}, ${member.userId}, 'viewer', ${userId})`
    expect(await asks(member.userId)).toBe('person_gone')
  })

  test('no workspace in which the agents of the platform read by themselves', async () => {
    const shop = await repository()
    const its = await machine([shop.id])
    await makeIn({ repositoryIds: [shop.id] })
    expect((await its.tokens({})).items).toHaveLength(1)
    for (const kind of ['studio_agent', 'review_agent']) {
      await w.t.admin`update workspaces set kind = ${kind} where id = ${its.id}`
      const answer = await its.tokens({})
      expect([kind, answer.items, answer.refusal?.code]).toEqual([kind, [], 'not_allowed'])
    }
  })

  test('no workspace that is deleted', async () => {
    const shop = await repository()
    const its = await machine([shop.id])
    await makeIn({ repositoryIds: [shop.id] })
    expect((await its.tokens({})).items).toHaveLength(1)
    await w.t.admin`update workspaces set state = 'deleted', deleted_at = now() where id = ${its.id}`
    await expect(its.tokens({})).rejects.toThrow(/answered 40[134]/)
  })

  test('nobody while the switch is off: the heartbeat does not name a version, and the route is not there', async () => {
    const shop = await repository()
    const its = await machine([shop.id])
    const beats = async () => (await its.beat()).cloudSignInsVersion
    expect([its.registered.cloudSignInsVersion, await beats()]).toEqual(['none', 'none'])
    const one = await makeIn({ repositoryIds: [shop.id] })
    const first = await beats()
    expect(first).toMatch(/^[\w-]{32}$/)
    expect(await beats()).toBe(first)
    await makeIn({ name: 'elsewhere', repositoryIds: [(await repository()).id] })
    expect(await beats()).toBe(first)
    await changeIn(one, { minutes: 30 })
    expect(await beats()).not.toBe(first)
    await turnIdentity({ enabled: false })
    expect('cloudSignInsVersion' in (await its.beat())).toBe(false)
    expect((await its.ask('POST', 'identity-tokens', { thread: null, from: [editor()], repository: null })).status).toBe(404)
    await turnIdentity(ON)
    expect((await app.call(ctx.members.A.admin, 'DELETE', signIns(`/${one.id}?expectedVersion=2`))).status).toBe(204)
    expect(await beats()).toBe('none')
  })

  test('a body that is wrong is refused, and a person or a token of the API cannot ask at all', async () => {
    const its = await machine([(await repository()).id])
    for (const body of [{}, { thread: 'x', from: 'person:x', repository: null }, { thread: 'x', from: [], repository: { id: 'x', branch: null } }, { thread: null, from: [], repository: null, minutes: 600 }, { thread: 'x'.repeat(201), from: [], repository: null }])
      expect([body, (await its.ask('POST', 'identity-tokens', body)).status]).toEqual([body, 400])
    expect((await app.request('/internal/v1/runner/identity-tokens', { method: 'POST', listener: 'internal', body: '{}', headers: { 'content-type': 'application/json' } })).status).toBe(401)
    expect((await app.call(ctx.members.A.owner, 'POST', '/internal/v1/runner/identity-tokens', { thread: null, from: [], repository: null })).status).toBe(404)
  })
})

test('the audit log and the page say which thread got one, once, and again only when the token says something else', async () => {
  const shop = await repository()
  const its = await machine([shop.id])
  const one = await makeIn({ repositoryIds: [shop.id] })
  await Promise.all([1, 2, 3].map(() => its.tokens({ thread: 'th_1' })))
  await its.tokens({ thread: 'th_1' })
  await its.tokens({ thread: 'th_2' })
  await its.tokens({ thread: null })
  await its.tokens({ thread: 'th_1', repository: { id: shop.id, branch: 'next' } })
  const used = (await eventsOf()).filter(({ action }) => action === 'cloud_sign_in.used')
  expect(used.map(({ details }) => [details.thread, details.subject.split(':branch:')[1]])).toEqual([['th_1', 'main'], ['th_2', 'main'], [undefined, 'main'], ['th_1', 'next']])
  expect(used[0]).toMatchObject({ actor_type: 'runner', target_id: one.id, details: { sign_in: 'aws', cloud: 'aws', workspace_id: its.id, audience: 'sts.amazonaws.com', started_by: 'person', people: [ctx.members.A.editor.userId], minutes: 15 } })
  expect((await listIns()).items[0]).toMatchObject({ threads: 2, lastUsedAt: new Date(w.clock.now).toISOString() })
  // no token stands in the database or in what was logged
  const { token } = (await its.tokens({ thread: 'th_1' })).items[0]!
  const [found] = await w.t.admin<{ n: number }[]>`select (select count(*) from audit_events where details::text like '%eyJ%')::int + (select count(*) from cloud_sign_in_uses where thread || subject like '%eyJ%')::int as n`
  expect(found!.n).toBe(0)
  expect(app.logs().some((line) => JSON.stringify(line).includes(token.slice(0, 40)))).toBe(false)
  // after 30 days nobody asks any more
  expect((await w.t.db.withOrg(A(), (tx) => listSignIns(tx, w.clock.now + 31 * 86_400_000)))[0]).toMatchObject({ threads: 0, lastUsedAt: null })
  expect(await w.t.db.system('retention.sweep', (tx) => forgetUses(tx, w.clock.now + 29 * 86_400_000, 100))).toBe(0)
  expect(await w.t.db.system('retention.sweep', (tx) => forgetUses(tx, w.clock.now + 31 * 86_400_000, 100))).toBe(3)
})

describe('at the clouds', () => {
  const call = (host: string, path: string, body: string | object, headers: Record<string, string> = {}): CloudCall => ({
    method: 'POST', host, path, signedPath: path, query: new URLSearchParams(), headers: { 'content-type': typeof body === 'string' ? 'application/x-www-form-urlencoded' : 'application/json', ...headers },
    body: new TextEncoder().encode(typeof body === 'string' ? body : JSON.stringify(body)), now: w.clock.now,
  })
  /** What each of the four says to a token. */
  const asks: Record<string, (token: string) => Promise<number>> = {
    aws: async (token) => (await clouds.clouds.aws!.handle(call('sts.amazonaws.com', '/', new URLSearchParams({ Action: 'AssumeRoleWithWebIdentity', Version: '2011-06-15', RoleArn: AWS.role, RoleSessionName: 'test', WebIdentityToken: token }).toString()))).status,
    // the exchange gives a token that may do nothing yet; what counts is whether it gets the one of the account
    google: async (token) => {
      const { status, body } = await clouds.clouds.google!.handle(call('sts.googleapis.com', '/v1/token', { audience: `//iam.googleapis.com/${PROVIDER}`, grantType: 'urn:ietf:params:oauth:grant-type:token-exchange', requestedTokenType: 'urn:ietf:params:oauth:token-type:access_token', subjectTokenType: 'urn:ietf:params:oauth:token-type:jwt', subjectToken: token }))
      if (status !== 200) return status
      const authorization = `Bearer ${(body as { access_token: string }).access_token}`
      return (await clouds.clouds.google!.handle(call('iamcredentials.googleapis.com', '/v1/projects/-/serviceAccounts/reader@shop-demo.iam.gserviceaccount.com:generateAccessToken', { scope: ['https://www.googleapis.com/auth/cloud-platform'] }, { authorization }))).status
    },
    azure: async (token) =>
      (await clouds.clouds.azure!.handle(call('login.microsoftonline.com', `/${TENANT}/oauth2/v2.0/token`, new URLSearchParams({ client_id: CLIENT, client_assertion: token, client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', grant_type: 'client_credentials', scope: 'https://management.azure.com/.default' }).toString()))).status,
    vault: async (token) => (await clouds.clouds.vault!.handle(call('vault.acme.test:8200', '/v1/auth/jwt/login', { role: 'nexgile', jwt: token }))).status,
  }
  const SETTINGS = { aws: AWS, google: { cloud: 'google', provider: PROVIDER }, azure: { cloud: 'azure', tenant: TENANT, client: CLIENT }, vault: { cloud: 'vault', address: VAULT, role: 'nexgile' } }

  test('the right token is taken by each of the four, and none of 200 wrong ones by any', async () => {
    const [shop, desk] = [await repository(), await repository()]
    const [its, other] = [await machine([shop.id]), await machine([desk.id])]
    for (const [name, settings] of Object.entries(SETTINGS)) await makeIn({ name, settings, repositoryIds: [shop.id, desk.id], outside: true })
    trust(`org:${ctx.orgA.slug}:repo:${nameOf(shop.name)}:branch:main`, A())
    clouds.issuers.forget()
    const own = Object.fromEntries((await its.tokens({})).items.map(({ name, token }) => [name, token])) as Record<string, string>
    for (const [name, ask] of Object.entries(asks)) expect([name, await ask(own[name]!)]).toEqual([name, 200])
    // a clock that is wrong by two minutes, on either side
    for (const wrong of [-120_000, 120_000]) {
      w.clock.now += wrong
      const { items } = await its.tokens({})
      w.clock.now -= wrong
      for (const { name, token } of items) expect([wrong, name, await asks[name]!(token)]).toEqual([wrong, name, 200])
    }

    const strange = await generateKeyPair('RS256')
    const { kid } = decodeProtectedHeader(own.aws!)
    const forged = (claims: object, header: object = {}, key: Parameters<SignJWT['sign']>[0] = strange.privateKey) => new SignJWT({ ...claims }).setProtectedHeader({ alg: 'RS256', typ: 'JWT', kid: kid!, ...header }).sign(key)
    const publicKey = new TextEncoder().encode(JSON.stringify((await w.deps.keys.identity.jwks()).keys[0]))
    const wrong: Array<[string, string, string]> = []
    const add = (cloud: string, why: string, token: string) => wrong.push([cloud, why, token])
    const elsewhere = [
      ['another branch', await its.tokens({ repository: { id: shop.id, branch: 'next' } })], ['a branch that looks like it', await its.tokens({ repository: { id: shop.id, branch: 'main:x' } })],
      ['another repository', await other.tokens({})], ['from outside', await its.tokens({ from: [editor(), 'door:slack'] })], ['from nobody known', await its.tokens({ from: [] })],
    ] as const
    for (const [why, { items }] of elsewhere) for (const { name, token } of items) add(name, why, token)
    for (const cloud of Object.keys(asks)) {
      const good = own[cloud]!
      const claims = decodeJwt(good)
      const [header, body, signature] = good.split('.') as [string, string, string]
      for (const from of Object.keys(asks)) if (from !== cloud) add(cloud, `the audience of ${from}`, own[from]!)
      add(cloud, 'our own runner key', await w.deps.keys.signing.sign(claims, { typ: 'jwt', maxLifetimeSeconds: 7200 }))
      add(cloud, 'a key of somebody else under our number', await forged(claims))
      add(cloud, 'a key of somebody else', await forged(claims, { kid: 'somebody-elses-key-1' }))
      add(cloud, 'a key that comes with the token', await forged(claims, { jwk: await exportJWK(strange.publicKey) }))
      add(cloud, 'the public key as a secret', await forged(claims, { alg: 'HS256' }, publicKey))
      add(cloud, 'no signature', `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${body}.`)
      add(cloud, 'the signature left out', `${header}.${body}.`)
      add(cloud, 'another signature', `${header}.${body}.${own[cloud === 'aws' ? 'google' : 'aws']!.split('.')[2]}`)
      for (const [name, value] of Object.entries({ sub: `org:${ctx.orgA.slug}:repo:${nameOf(desk.name)}:branch:main`, exp: claims.exp! + 86_400, organization_id: Bun.randomUUIDv7(), aud: 'other', iss: `${ISSUER}/`, iat: 0 }))
        add(cloud, `${name} was changed`, `${header}.${Buffer.from(JSON.stringify({ ...claims, [name]: value })).toString('base64url')}.${signature}`)
      for (let at = 0; at < 26; at++) {
        const place = Math.floor((good.length / 26) * at) + 1
        const sign = good[place] === 'A' ? 'B' : 'A'
        if (good[place] !== '.') add(cloud, `one sign is another one, at ${place}`, `${good.slice(0, place)}${sign}${good.slice(place + 1)}`)
      }
      add(cloud, 'nothing', '')
      add(cloud, 'words', 'let me in')
    }
    expect(wrong.length).toBeGreaterThanOrEqual(200)
    const taken: string[] = []
    for (const [cloud, why, token] of wrong) if ((await asks[cloud]!(token)) < 400) taken.push(`${cloud}: ${why}`)
    expect(taken).toEqual([])
    // and each of the good ones once it has ended, before it began, and at our own doors
    w.clock.now += 16 * 60_000 + 300_000
    for (const [cloud, ask] of Object.entries(asks)) expect([cloud, (await ask(own[cloud]!)) >= 400]).toEqual([cloud, true])
    w.clock.now -= 16 * 60_000 + 300_000
    for (const path of ['/api/v1/orgs', '/internal/v1/runner/heartbeat', '/mcp'] as const) {
      const answer = await app.request(path, { method: path === '/api/v1/orgs' ? 'GET' : 'POST', ...(path.startsWith('/internal') && { listener: 'internal' as const }), headers: { authorization: `Bearer ${own.aws}`, 'content-type': 'application/json' }, ...(path !== '/api/v1/orgs' && { body: '{}' }) })
      expect([path, answer.status]).toEqual([path, 401])
    }
    // the token of a runner is no token for a cloud
    const runnerToken = await w.deps.keys.signRunnerToken({ userId: ctx.members.A.editor.userId, orgId: A(), workspaceId: its.id, role: 'owner' } as never).catch(() => null)
    if (runnerToken) for (const ask of Object.values(asks)) expect(await ask(runnerToken as string)).toBeGreaterThanOrEqual(400)
  }, 60_000)

  test('a change of the keys breaks no token that is still good, and a cloud that keeps its list for an hour takes the first one of the new key', async () => {
    const shop = await repository()
    const its = await machine([shop.id])
    await makeIn({ minutes: 60, repositoryIds: [shop.id] })
    trust(`org:${ctx.orgA.slug}:repo:${nameOf(shop.name)}:branch:main`, A())
    clouds.issuers.forget()
    // the days of this test are longer than the session of a runner
    const who = { orgId: A(), homeWorkspaceId: its.id, runnerInstanceId: Bun.randomUUIDv7() }
    const token = async () => (await tokensForRunner(app.deps, who, { thread: 'th_1', from: [editor()], repository: { id: shop.id, branch: null } }, Bun.randomUUIDv7())).items[0]!.token
    expect(await asks.aws!(await token())).toBe(200)
    const { activeFrom, kid } = await app.deps.keys.identity.rotate({ type: 'operator', id: 'test' })
    // three days pass; the cloud reads the list now and then
    for (let day = 0; day < 3; day++) {
      expect(await asks.aws!(await token())).toBe(200)
      w.clock.now += day === 2 ? activeFrom.getTime() - w.clock.now - 30_000 : 86_400_000
    }
    const last = await token()
    expect(decodeProtectedHeader(last).kid).not.toBe(kid)
    expect(await asks.aws!(last)).toBe(200)
    w.clock.now = activeFrom.getTime() + 70_000
    const first = await token()
    expect(decodeProtectedHeader(first).kid).toBe(kid)
    expect(await asks.aws!(first)).toBe(200)
    w.clock.now += 50 * 60_000
    clouds.issuers.forget()
    expect([await asks.aws!(last), await asks.aws!(first)]).toEqual([200, 200])
  })
})
