/**
 * The sign-ins themselves and the public documents, against PostgreSQL (MCH-13): who may make and change one, two at the same moment, the name of the
 * organisation in tokens, **Check** against the made-up clouds, the switch and the keys. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { describe, expect, test } from 'bun:test'
import { decodeJwt } from 'jose'
import { CLOUD_SIGN_IN_LIMITS as L, CloudSignIn, CloudSignInCheck, IdentityConfiguration, IdentityKeys } from '@nexgile/platform-client'
import { callWith, mintToken } from '../../../../test/helpers/api-tokens.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { A, app, B, ctx, make, repository, turn, w } from '../../rule-sets/__tests__/rules-world.ts'
import { isPublicIssuer } from '../check.ts'
import { fixIdentityName } from '../names.ts'
import { AWS, bodyOf, changeIn, checkIn, CLIENT, clouds, eventsOf, ISSUER, listIns, makeIn, ON, openCloudWorld, PROVIDER, signIns, TENANT, trust, turnIdentity, VAULT } from './cloud-world.ts'

openCloudWorld()

describe('the sign-ins', () => {
  test('one is made, changed and removed, and each step stands in the audit log', async () => {
    const [shop, desk] = [await repository(), await repository()]
    const one = await makeIn({ name: 'aws-readonly', repositoryIds: [shop.id, shop.id] })
    expect(one).toMatchObject({ name: 'aws-readonly', settings: AWS, audience: '', minutes: 15, outside: false, version: 1, ruleSets: [], lastUsedAt: null, threads: 0, updatedBy: { id: ctx.members.A.admin.userId } })
    // the host stands in front of every repository that is not at github.com
    expect(one.repositories).toEqual([{ id: shop.id, name: `127.0.0.1:4110/${shop.name}`, branch: 'main' }])
    const second = CloudSignIn.parse((await changeIn(one, { minutes: 60, repositoryIds: [desk.id], name: 'aws-write' }, ctx.members.A.owner)).body)
    expect(second).toMatchObject({ name: 'aws-write', minutes: 60, version: 2, updatedBy: { id: ctx.members.A.owner.userId } })
    // the same again is no change
    expect(CloudSignIn.parse((await changeIn(second, {})).body).version).toBe(2)
    expect((await app.call(ctx.members.A.admin, 'DELETE', signIns(`/${one.id}?expectedVersion=2`))).status).toBe(204)
    expect((await listIns()).items).toEqual([])
    const common = { cloud: 'aws', outside: false, repositories: 1, rule_sets: 0 }
    expect((await eventsOf()).map(({ action, target_id, details }) => ({ action, target_id, details }))).toEqual([
      { action: 'cloud_sign_in.created', target_id: one.id, details: { ...common, sign_in: 'aws-readonly', minutes: 15 } },
      { action: 'cloud_sign_in.changed', target_id: one.id, details: { ...common, sign_in: 'aws-write', sign_in_before: 'aws-readonly', minutes: 60, changed: ['name', 'minutes', 'places'] } },
      { action: 'cloud_sign_in.deleted', target_id: one.id, details: { sign_in: 'aws-write', cloud: 'aws' } },
    ])
  })

  test('two people who change the same one: the second one hears it, and nothing of the first is lost', async () => {
    const one = await makeIn({ repositoryIds: [(await repository()).id] })
    const both = await Promise.all([changeIn(one, { minutes: 30 }), changeIn(one, { minutes: 45 }, ctx.members.A.owner)])
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
    expect(both.find(({ status }) => status === 409)!.body.error).toMatchObject({ code: 'conflict', details: { reason: 'version_conflict', currentVersion: 2 } })
    expect((await listIns()).items[0]!.minutes).toBe((both.find(({ status }) => status === 200)!.body as unknown as CloudSignIn).minutes)
  })

  test('a name is there once, also when two take it at the same moment', async () => {
    const { id } = await repository()
    const answers = await Promise.all([1, 2, 3].map(() => app.call(ctx.members.A.admin, 'POST', signIns(), { name: 'aws', settings: AWS, repositoryIds: [id] })))
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 409, 409])
    expect(answers.find(({ status }) => status === 409)!.body.error.details).toEqual({ reason: 'name_taken' })
    expect((await changeIn(await makeIn({ name: 'other', repositoryIds: [id] }), { name: 'aws' })).body.error.details).toEqual({ reason: 'name_taken' })
  })

  test('the same request sent twice with one key makes one', async () => {
    const body = { name: 'once', settings: AWS, repositoryIds: [(await repository()).id] }
    const headers = { 'idempotency-key': Bun.randomUUIDv7() }
    const [first, second] = [await app.call(ctx.members.A.admin, 'POST', signIns(), body, headers), await app.call(ctx.members.A.admin, 'POST', signIns(), body, headers)]
    expect([first.status, second.status, second.body.id]).toEqual([201, 201, first.body.id])
    expect((await listIns()).items).toHaveLength(1)
  })

  test('a body that is wrong is refused with the name of the field, and nothing is stored', async () => {
    const { id } = await repository()
    const good = { name: 'aws', settings: AWS, repositoryIds: [id] }
    for (const [bad, field] of [
      [{ ...good, name: 'Nicht gut' }, 'name'], [{ ...good, name: undefined }, 'name'], [{ ...good, settings: { cloud: 'aws', role: 'x' } }, 'settings.role'], [{ ...good, repositoryIds: [] }, 'repositoryIds'],
      [{ ...good, minutes: 61 }, 'minutes'], [{ ...good, minutes: '15' }, 'minutes'], [{ ...good, outside: 'yes' }, 'outside'], [{ ...good, repositoryIds: ['x'] }, 'repositoryIds'], [{ ...good, secret: 'x' }, 'secret'],
    ] as const) {
      const { status, text } = await app.call(ctx.members.A.admin, 'POST', signIns(), bad)
      expect([bad, status, text.includes(field)]).toEqual([bad, 400, true])
    }
    expect((await app.call(ctx.members.A.admin, 'POST', signIns(), undefined)).status).toBe(400)
    expect((await app.call(ctx.members.A.admin, 'POST', signIns(), { ...good, audience: 'x'.repeat(3_000_000) })).status).toBe(413)
    expect((await listIns()).items).toEqual([])
  })

  test('it is for repositories and sets of rules of the organisation, and what is deleted goes from it', async () => {
    const [mine, theirs] = [await repository(), await repository(B())]
    for (const places of [{ repositoryIds: [theirs.id] }, { audience: 'nexgile-own', repositoryIds: [mine.id], ruleSetIds: [Bun.randomUUIDv7()] }]) {
      const { status, body } = await app.call(ctx.members.A.admin, 'POST', signIns(), { name: 'aws', settings: AWS, ...places })
      expect([status, body.error.details.reason]).toEqual([404, 'place_not_found'])
    }
    expect((await listIns()).items).toEqual([])
    const set = await make('Größe 🦊 <b>مرحبا</b>', {})
    const one = await makeIn({ audience: 'nexgile-payments', repositoryIds: [mine.id], ruleSetIds: [set.id] })
    expect(one.ruleSets).toEqual([{ id: set.id, name: 'Größe 🦊 <b>مرحبا</b>' }])
    await w.t.admin`delete from org_rule_sets where id = ${set.id}`
    await w.t.admin`delete from repositories where id = ${mine.id}`
    expect((await listIns()).items[0]).toMatchObject({ repositories: [], ruleSets: [], version: 1 })
  })

  test('one for sets of rules at Amazon has an audience that no other has, and Azure takes none', async () => {
    const [{ id }, set] = [await repository(), await make('Payments', {})]
    const answer = async (body: object) => {
      const { status, body: said } = await app.call(ctx.members.A.admin, 'POST', signIns(), { settings: AWS, ...body })
      return status === 201 ? 201 : [status, said.error.details.reason ?? said.error.details.map((one: { path: string }) => one.path.replace('body.', ''))]
    }
    expect(await answer({ name: 'a', ruleSetIds: [set.id] })).toEqual([400, ['audience']])
    expect(await answer({ name: 'a', audience: 'sts.amazonaws.com', ruleSetIds: [set.id] })).toEqual([400, ['audience']])
    expect(await answer({ name: 'a', settings: { cloud: 'azure' }, ruleSetIds: [set.id] })).toEqual([400, ['ruleSetIds']])
    expect(await answer({ name: 'rules', audience: 'nexgile-payments', ruleSetIds: [set.id] })).toBe(201)
    // a token of another one for the same audience would open its role
    expect(await answer({ name: 'b', audience: 'nexgile-payments', repositoryIds: [id] })).toEqual([409, 'audience_taken'])
    expect(await answer({ name: 'b', settings: { cloud: 'other' }, audience: 'nexgile-payments', repositoryIds: [id] })).toEqual([409, 'audience_taken'])
    const other = await makeIn({ name: 'other', audience: 'nexgile-other', repositoryIds: [id] })
    expect(await answer({ name: 'c', audience: 'nexgile-other', ruleSetIds: [set.id] })).toEqual([409, 'audience_taken'])
    expect((await changeIn(other, { audience: 'nexgile-payments' })).body.error.details).toEqual({ reason: 'audience_taken', name: 'rules' })
    // two for repositories may have the same one: the subject tells them apart
    expect(await answer({ name: 'd', audience: 'nexgile-other', repositoryIds: [id] })).toBe(201)
  })

  test('an organisation has at most 1,000, and the list of all of them is one quick answer', async () => {
    const { id } = await repository()
    await w.t.admin`insert into cloud_sign_ins (org_id, id, name, settings, audience) select ${A()}, gen_random_uuid(), 'many-' || n, ${AWS}::jsonb, '' from generate_series(1, ${L.signIns}) n`
    await w.t.admin`insert into cloud_sign_in_places (org_id, sign_in_id, repository_id) select org_id, id, ${id} from cloud_sign_ins where org_id = ${A()}`
    const at = performance.now()
    const { items, limit } = await listIns()
    expect([items.length, limit, performance.now() - at < 1_000]).toEqual([L.signIns, L.signIns, true])
    const { status, body } = await app.call(ctx.members.A.admin, 'POST', signIns(), { name: 'one-more', settings: AWS, repositoryIds: [id] })
    expect([status, body.error]).toMatchObject([422, { code: 'limit_reached', details: { limit: 'cloud_sign_ins', max: L.signIns } }])
  })

  test('only who manages the secrets sees and changes them; another organisation finds nothing; without the switch nobody does', async () => {
    const one = await makeIn({ repositoryIds: [(await repository()).id] })
    const asked = async (who: Person, orgId = A()) =>
      (
        await Promise.all([
          app.call(who, 'GET', signIns('', orgId)), app.call(who, 'POST', signIns('', orgId), { name: 'x', settings: AWS, repositoryIds: [one.repositories[0]!.id] }), app.call(who, 'PUT', signIns(`/${one.id}`, orgId), bodyOf(one, { minutes: 60 })),
          app.call(who, 'POST', signIns(`/${one.id}/check`, orgId), {}), app.call(who, 'DELETE', signIns(`/${one.id}?expectedVersion=1`, orgId)),
        ])
      ).map(({ status }) => status)
    for (const who of [ctx.members.A.editor, ctx.members.A.viewer]) expect(await asked(who)).toEqual([403, 403, 403, 403, 403])
    expect(await asked(ctx.members.B.owner)).toEqual([404, 404, 404, 404, 404])
    // its own organisation, and the number of somebody else's sign-in
    expect((await asked(ctx.members.B.owner, B())).slice(2)).toEqual([404, 404, 404])
    expect((await listIns()).items).toEqual([one])
    await turnIdentity({ enabled: false })
    for (const status of await asked(ctx.members.A.admin)) expect(status).toBe(403)
    expect((await app.call(ctx.members.A.admin, 'GET', signIns())).body.error).toMatchObject({ code: 'feature_disabled', details: { flag: 'cloud.identity_tokens' } })
    await turnIdentity(ON)
    expect((await listIns()).items).toEqual([one])
  })

  test('a token of the API needs the scope, and the refusal names it', async () => {
    const { id } = await repository()
    const [reads, writes, other] = await Promise.all([['settings_secrets:read'], ['settings_secrets:read', 'settings_secrets:write'], ['specs:read']].map((scopes) => mintToken(w, A(), ctx.members.A.admin, scopes)))
    const body = { name: 'by-token', settings: AWS, repositoryIds: [id] }
    const as = async (token: Awaited<ReturnType<typeof mintToken>>, method: string, rest = '', sent?: unknown) => callWith(app, token, method, signIns(rest), sent)
    expect((await as(reads!, 'GET')).status).toBe(200)
    expect((await as(writes!, 'POST', '', body)).status).toBe(201)
    // a token of a service, which belongs to no person: with the role it does the same, and one that only reads changes nothing
    const [service, looks] = await Promise.all([mintToken(w, A(), ctx.members.A.owner, ['settings_secrets:read', 'settings_secrets:write'], { service: 'admin' }), mintToken(w, A(), ctx.members.A.owner, ['settings_secrets:read', 'settings_secrets:write'], { service: 'viewer' })])
    expect((await as(service, 'POST', '', { ...body, name: 'by-service' })).status).toBe(201)
    expect((await as(looks, 'POST', '', { ...body, name: 'by-viewer' })).status).toBe(403)
    for (const [token, method, sent, scope] of [[reads, 'POST', body, 'settings_secrets:write'], [other, 'GET', undefined, 'settings_secrets:read']] as const) {
      const { status, text } = await as(token!, method, '', sent)
      expect([status, text.includes(scope)]).toEqual([403, true])
    }
  })
})

describe('the name of the organisation in tokens', () => {
  test('is fixed by the first sign-in, stays when the organisation is called something else, and nobody gets it again', async () => {
    const fresh = await w.t.admin<{ id: string; slug: string }[]>`insert into organizations (id, slug, name) values (${Bun.randomUUIDv7()}, ${`first-${Bun.randomUUIDv7().slice(-10)}`}, 'First') returning id::text as id, slug`
    const { id, slug } = fresh[0]!
    const names = await Promise.all([1, 2, 3, 4].map(() => fixIdentityName(w.t.db, id)))
    expect(new Set(names)).toEqual(new Set([slug]))
    // it moves away, and another organisation takes the old address
    await w.t.admin`update organizations set slug = ${`${slug}-new`} where id = ${id}`
    const [other] = await w.t.admin<{ id: string }[]>`insert into organizations (id, slug, name) values (${Bun.randomUUIDv7()}, ${slug}, 'Second') returning id::text as id`
    expect(await fixIdentityName(w.t.db, id)).toBe(slug)
    const theirs = await fixIdentityName(w.t.db, other!.id)
    expect(theirs).toBe(`${slug}-2`)
    // also when the first one is deleted
    await w.t.admin`delete from organizations where id = ${id}`
    const [third] = await w.t.admin<{ id: string }[]>`update organizations set slug = ${`${slug}-x`} where id = ${other!.id} returning id::text as id`
    expect(third).toBeDefined()
    const [last] = await w.t.admin<{ id: string }[]>`insert into organizations (id, slug, name) values (${Bun.randomUUIDv7()}, ${slug}, 'Third') returning id::text as id`
    expect(await fixIdentityName(w.t.db, last!.id)).toBe(`${slug}-3`)
  })
  test('the page says it before the first sign-in too, and that it is not fixed yet', async () => {
    const before = await listIns()
    expect(before).toMatchObject({ issuer: ISSUER, isPublic: false, organization: { name: ctx.orgA.slug } })
    await makeIn({ repositoryIds: [(await repository()).id] })
    expect((await listIns()).organization).toEqual({ name: ctx.orgA.slug, isFixed: true })
  })
})

describe('the two public documents', () => {
  const read = async (path: string) => {
    const answer = await app.request(path)
    return { status: answer.status, headers: answer.headers, body: (await answer.json()) as any }
  }
  test('say what a cloud has to know, for everybody, and nothing private', async () => {
    const about = await read('/.well-known/openid-configuration')
    expect(IdentityConfiguration.parse(about.body)).toMatchObject({ issuer: ISSUER, jwks_uri: `${ISSUER}/.well-known/jwks.json`, id_token_signing_alg_values_supported: ['RS256'], subject_types_supported: ['public'], response_types_supported: ['id_token'] })
    expect(about.headers.get('cache-control')).toBe('public, max-age=3600')
    expect(about.headers.get('access-control-allow-origin')).toBe('*')
    const keys = await read('/.well-known/jwks.json')
    const list = IdentityKeys.parse(keys.body).keys
    expect(list.length).toBeGreaterThan(0)
    expect(Buffer.from(list[0]!.n, 'base64url')).toHaveLength(256)
    // not one of the keys that runners trust
    const own = (await w.deps.keys.signing.jwks()).keys.map(({ kid }) => kid)
    expect(list.some(({ kid }) => own.includes(kid))).toBe(false)
  })
  test('are not there while nobody here uses it, and there while one organisation does', async () => {
    await turnIdentity({ enabled: false })
    expect([(await read('/.well-known/openid-configuration')).status, (await read('/.well-known/jwks.json')).status]).toEqual([404, 404])
    await turnIdentity({ enabled: true, percent: 0, allowOrgs: [B()] })
    expect([(await read('/.well-known/openid-configuration')).status, (await read('/.well-known/jwks.json')).status]).toEqual([200, 200])
  })
  test('an address counts as public only when a cloud can read it', () => {
    expect(['https://app.nexgile.com', 'https://id.acme.com/nexgile'].map(isPublicIssuer)).toEqual([true, true])
    expect(['http://app.nexgile.com', 'https://localhost', 'http://localhost:5180', 'https://app.nexgile.com:8443', 'https://10.0.0.1', 'https://[::1]', 'https://nexgile.internal', 'https://nexgile'].map(isPublicIssuer)).toEqual(Array(8).fill(false))
  })
})

describe('Check', () => {
  test('asks each cloud with a token of its own, and shows what is in it, never the token', async () => {
    const shop = await repository()
    const subject = `org:${ctx.orgA.slug}:repo:127.0.0.1%3A4110/${shop.name}:branch:main`
    trust(subject, A())
    const clouds4 = {
      aws: [AWS, 'arn:aws:sts::123456789012:assumed-role/nexgile-readonly/nexgile-check'],
      google: [{ cloud: 'google', provider: PROVIDER, account: 'reader@shop-demo.iam.gserviceaccount.com' }, 'reader@shop-demo.iam.gserviceaccount.com'],
      direct: [{ cloud: 'google', provider: PROVIDER }, null],
      azure: [{ cloud: 'azure', tenant: TENANT, client: CLIENT }, null],
      vault: [{ cloud: 'vault', address: VAULT, role: 'nexgile' }, 'default, shop-demo'],
    } as const
    for (const [name, [settings, said]] of Object.entries(clouds4)) {
      const one = await makeIn({ name, settings, repositoryIds: [shop.id] })
      const answer = await app.call(ctx.members.A.admin, 'POST', signIns(`/${one.id}/check`), {})
      const checked = CloudSignInCheck.parse(answer.body)
      expect([name, checked.result, checked.why, checked.said]).toEqual([name, 'works', null, said])
      expect(checked.claims).toMatchObject({ iss: ISSUER, sub: subject, organization: ctx.orgA.slug, organization_id: A(), repository: `127.0.0.1:4110/${shop.name}`, repository_id: shop.id, branch: 'main', started_by: 'person', people: [ctx.members.A.admin.userId], check: true })
      expect(answer.text).not.toMatch(/eyJ|ya29|ASIA|hvs\./)
    }
    // the token of Vault was given back
    expect(clouds.calls.filter(({ path }) => path === '/v1/auth/token/revoke-self').map(({ status }) => status)).toEqual([204])
    const rows = (await eventsOf()).filter(({ action }) => action === 'cloud_sign_in.checked')
    expect(rows.map(({ details }) => details)).toEqual([...Object.entries(clouds4)].map(([name, [{ cloud }]]) => ({ sign_in: name, cloud, result: 'works', subject, audience: expect.any(String) })))
    expect(JSON.stringify(rows)).not.toContain('eyJ')
  })

  test('says in the words of the cloud why it does not take it', async () => {
    const shop = await repository()
    trust('org:somebody-else:repo:x/y:branch:main', A())
    const said: Record<string, string> = {}
    for (const [name, settings] of Object.entries({ aws: AWS, google: { cloud: 'google', provider: PROVIDER, account: 'reader@shop-demo.iam.gserviceaccount.com' }, azure: { cloud: 'azure', tenant: TENANT, client: CLIENT }, vault: { cloud: 'vault', address: VAULT, role: 'nexgile' }, away: { cloud: 'azure', tenant: 'other.example', client: CLIENT } })) {
      const checked = await checkIn(await makeIn({ name, settings, repositoryIds: [shop.id] }))
      expect([name, checked.result]).toEqual([name, 'refused'])
      said[name] = checked.said!
    }
    expect(said.aws).toBe('AccessDenied: Not authorized to perform sts:AssumeRoleWithWebIdentity')
    expect(said.google).toStartWith("Permission 'iam.serviceAccounts.getAccessToken' denied")
    expect(said.azure).toStartWith('AADSTS700213: No matching federated identity record found for presented assertion subject')
    expect(said.vault).toBe('error validating token: invalid subject (sub) claim')
    expect(said.away).toStartWith('AADSTS90002')
  })

  test('without the names of the cloud there is a token, and nobody is asked; without an audience there is none', async () => {
    const shop = await repository()
    const calls = clouds.calls.length
    expect(await checkIn(await makeIn({ settings: { cloud: 'aws' }, repositoryIds: [shop.id] }))).toMatchObject({ result: 'made', why: 'not_filled_in', claims: { aud: 'sts.amazonaws.com' } })
    expect(await checkIn(await makeIn({ name: 'own', settings: { cloud: 'other' }, audience: 'https://build.acme.test', repositoryIds: [shop.id] }))).toMatchObject({ result: 'made', why: 'other_cloud', claims: { aud: 'https://build.acme.test' } })
    const none = await makeIn({ name: 'none', settings: { cloud: 'google' }, repositoryIds: [shop.id] })
    const { status, body } = await app.call(ctx.members.A.admin, 'POST', signIns(`/${none.id}/check`), {})
    expect([status, body.error.details.reason]).toEqual([400, 'no_audience'])
    expect(clouds.calls).toHaveLength(calls)
  })

  test('is for one of its repositories, or for work under its sets of rules', async () => {
    await turn(true)
    const [shop, desk, not] = [await repository(), await repository(), await repository()]
    const both = await makeIn({ settings: { cloud: 'aws' }, repositoryIds: [shop.id, desk.id] })
    expect((await checkIn(both, { repositoryId: desk.id })).claims.repository_id).toBe(desk.id)
    expect((await app.call(ctx.members.A.admin, 'POST', signIns(`/${both.id}/check`), { repositoryId: not.id })).status).toBe(404)
    const set = await make('Payments', {})
    const { claims } = await checkIn(await makeIn({ name: 'by-rules', settings: { cloud: 'aws' }, audience: 'nexgile-by-rules', ruleSetIds: [set.id] }))
    expect([claims.sub, claims.rule_sets]).toEqual([`org:${ctx.orgA.slug}:workspace:none`, ['Payments']])
  })
})

describe('the keys', () => {
  test('a new key is in the list three days before it signs, and one that stopped stays until every token of it has ended', async () => {
    const { identity } = w.deps.keys
    await identity.ready()
    const first = decodeJwt(await identity.sign({ sub: 'x' }, { typ: 'JWT', maxLifetimeSeconds: 60 })).sub
    expect(first).toBe('x')
    const kidOf = async () => JSON.parse(Buffer.from((await identity.sign({}, { typ: 'JWT', maxLifetimeSeconds: 60 })).split('.')[0]!, 'base64url').toString()).kid as string
    const old = await kidOf()
    const began = w.clock.now
    const { kid: next, activeFrom } = await identity.rotate({ type: 'operator', id: 'test' })
    expect(activeFrom.getTime() - began).toBe(72 * 3_600_000)
    const published = async () => (await identity.jwks()).keys.map(({ kid }) => kid)
    expect([await kidOf(), (await published()).sort()]).toEqual([old, [old, next].sort()])
    w.clock.now = activeFrom.getTime() + 120_000
    expect(await kidOf()).toBe(next)
    // an hour is the longest that a token of the old key is good
    w.clock.now = activeFrom.getTime() + 25 * 3_600_000
    expect((await published()).sort()).toEqual([old, next].sort())
    w.clock.now = activeFrom.getTime() + 27 * 3_600_000
    expect(await published()).toEqual([next])
    // after a leak the old one is gone at once
    const { kid: third } = await identity.rotate({ type: 'operator', id: 'test' }, { immediate: true })
    expect([await published(), await kidOf()]).toEqual([[third], third])
  })
  test('the keys of runners do not sign for a cloud, and these not for a runner', async () => {
    await expect(w.deps.keys.identity.sign({}, { typ: 'nexgile-rules+jwt', maxLifetimeSeconds: 60 })).rejects.toThrow('typ')
    await expect(w.deps.keys.signing.sign({}, { typ: 'JWT', maxLifetimeSeconds: 60 })).rejects.toThrow('typ')
  })
})
