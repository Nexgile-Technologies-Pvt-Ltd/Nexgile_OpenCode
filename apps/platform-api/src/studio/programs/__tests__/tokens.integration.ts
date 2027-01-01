/**
 * OPN-1 on PostgreSQL through platform-api: a token for Studio from its making to its end, the switch `studio.gaps.opn`, and what the
 * record holds of it. Run by `bun run test:platform studio/programs` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { STUDIO_SCOPES, StudioProject, StudioProjectList, StudioSittingList, StudioVersionList, type AuditEventSummary } from '@nexgile/platform-client'
import { callWith, mintToken, type MintedToken } from '../../../../test/helpers/api-tokens.ts'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../../audit/sink.ts'
import { registerApiTokenHooks } from '../../../modules/api-tokens/hooks.ts'
import { runTokenCleanup } from '../../../modules/api-tokens/jobs.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { accessWorld, FILE, type AccessWorld } from '../../access/__tests__/access-world.ts'

setDefaultTimeout(120_000)

let s: AccessWorld
let [olivia, eddie, victor] = [] as Person[]
let removeHooks = () => {}
beforeAll(async () => {
  s = await accessWorld('programs-tokens')
  ;({ owner: olivia, editor: eddie, viewer: victor } = s.c.members.A)
  // as main.ts registers them: a member who is removed, a person who is disabled
  removeHooks = registerApiTokenHooks({ auditSink: createAuditSink({ db: s.w.t.db, env: 'test' }), logger: createCapturingLogger({ level: 'warn' }).logger })
})
afterAll(async () => {
  removeHooks()
  await s?.close()
})
beforeEach(() => {
  s.w.clock.now += 61_000
})

const studio = (token: Pick<MintedToken, 'headers'>, method: string, rest: string, body?: unknown, headers?: Record<string, string>) => callWith(s.w, token, method, `/api/v1/orgs/${s.A}/studio${rest}`, body, headers)
const errorOf = ({ status, body }: Answer) => [status, body?.error?.code, body?.error?.details]
const making = (who: Person, body: Record<string, unknown>) => s.w.call(who, 'POST', `/api/v1/orgs/${s.A}/me/api-tokens`, body)
const bearer = (token: string): Pick<MintedToken, 'headers'> => ({ headers: { authorization: `Bearer ${token}` } })
const INVALID = [401, 'unauthenticated', undefined]
let n = 0
const someone = (role: 'editor' | 'viewer' = 'editor') => s.member(`someone-${++n}`, role)

describe('the making of a token', () => {
  test('a person makes one with the rights of Studio, and it makes a project, saves a version and reads both', async () => {
    const who = await someone()
    const made = await making(who, { name: 'build-server', scopes: [...STUDIO_SCOPES] })
    expect([made.status, made.body.apiToken?.name, made.body.apiToken?.scopes, made.headers.get('cache-control')]).toEqual([201, 'build-server', [...STUDIO_SCOPES], 'no-store'])
    const token = bearer(made.body.token)
    const project = StudioProject.parse((await studio(token, 'POST', '/projects', { title: 'Made by a program', files: [FILE] })).body)
    expect([project.may, project.createdBy?.id]).toEqual(['manage', who.userId])
    const saved = await studio(token, 'POST', `/projects/${project.id}/versions`, { base: 1, files: [{ path: 'agents/a.yaml', content: 'id: a\n' }], message: 'From the build server' })
    expect([saved.status, saved.body.version?.version ?? saved.body.version]).toEqual([200, 2])
    expect(StudioProjectList.parse((await studio(token, 'GET', '/projects')).body).projects.map(({ id }) => id)).toContain(project.id)
    // the record names the token, not a browser of the person
    const rows = await s.w.t.admin`select action, actor_type, actor_id from audit_events where org_id = ${s.A} and target_id = ${project.id} order by occurred_at, id`
    expect(rows.length).toBeGreaterThanOrEqual(2)
    expect(rows.filter((row: { actor_type: string; actor_id: string }) => row.actor_type !== 'api_token' || row.actor_id !== made.body.apiToken.id)).toEqual([])
  })

  test('a service token cannot have a right for Studio: it would belong to nobody', async () => {
    for (const scope of STUDIO_SCOPES) {
      const refused = await s.w.call(olivia, 'POST', `/api/v1/orgs/${s.A}/api-tokens`, { name: `nobody ${scope}`, scopes: ['org:read', scope], role: 'editor' })
      expect([scope, refused.status, refused.body.error?.code]).toEqual([scope, 400, 'validation_failed'])
      expect(refused.text).toContain('only for the token of a person')
    }
    expect((await s.w.call(olivia, 'POST', `/api/v1/orgs/${s.A}/api-tokens`, { name: 'somebody else', scopes: ['org:read'], role: 'editor' })).status).toBe(201)
  })
})

describe('the end of a token', () => {
  const works = async (token: MintedToken) => (await studio(token, 'GET', '/projects')).status

  test('revoked, by its person or by an Owner: it does nothing from the next request on', async () => {
    const who = await someone()
    for (const [by, path] of [[who, 'me/api-tokens'], [olivia, 'api-tokens']] as const) {
      const token = await mintToken(s.w, s.A, who, STUDIO_SCOPES)
      expect(await works(token)).toBe(200)
      const revoked = await s.w.call(by, 'DELETE', `/api/v1/orgs/${s.A}/${path}/${token.id}`)
      expect([path, revoked.status]).toEqual([path, 204])
      expect(errorOf(await studio(token, 'GET', '/projects'))).toEqual(INVALID)
      expect(errorOf(await studio(token, 'POST', '/projects', { title: 'After the end' }))).toEqual(INVALID)
    }
  })

  test('its time is over: refused in the same words as one that never was', async () => {
    const token = await mintToken(s.w, s.A, await someone(), STUDIO_SCOPES, { expiresInMs: 60_000 })
    expect(await works(token)).toBe(200)
    s.w.clock.now += 60_000
    const over = await studio(token, 'GET', '/projects')
    const never = await studio(bearer(`${token.token.slice(0, -6)}aaaaaa`), 'GET', '/projects')
    expect([errorOf(over), over.body.error.message]).toEqual([INVALID, never.body.error.message])
  })

  test('its person left the organisation, or is a Viewer now', async () => {
    const [left, lowered] = [await someone(), await someone()]
    const [ofLeft, ofLowered] = [await mintToken(s.w, s.A, left, STUDIO_SCOPES), await mintToken(s.w, s.A, lowered, STUDIO_SCOPES)]
    expect([await works(ofLeft), (await studio(ofLowered, 'POST', '/projects', { title: 'While an Editor' })).status]).toEqual([200, 201])
    expect((await s.w.call(olivia, 'DELETE', `/api/v1/orgs/${s.A}/members/${left.userId}`)).status).toBe(204)
    expect((await s.w.call(olivia, 'PATCH', `/api/v1/orgs/${s.A}/members/${lowered.userId}`, { role: 'viewer' })).status).toBe(200)
    expect(errorOf(await studio(ofLeft, 'GET', '/projects'))).toEqual(INVALID)
    const refused = await studio(ofLowered, 'POST', '/projects', { title: 'As a Viewer' })
    expect([refused.status, refused.body.error.code, await works(ofLowered)]).toEqual([403, 'forbidden', 200])
    expect(await s.w.t.admin`select 1 from studio_projects where org_id = ${s.A} and title in ('After the end', 'As a Viewer')`).toHaveLength(0)
  })
})

describe('how a token is sent', () => {
  test('in the address it opens nothing, whatever the parameter is called, and with a session beside it, it is refused', async () => {
    const token = await mintToken(s.w, s.A, eddie, STUDIO_SCOPES)
    for (const name of ['token', 'access_token', 'authorization', 'api_key']) {
      const answer = await s.w.call(null, 'GET', `/api/v1/orgs/${s.A}/studio/projects?${name}=${token.token}`)
      expect([name, ...errorOf(answer)]).toEqual([name, ...INVALID])
      expect(answer.text).not.toContain(token.token)
    }
    const both = await s.w.call(eddie, 'GET', `/api/v1/orgs/${s.A}/studio/projects`, undefined, token.headers)
    expect(errorOf(both)).toEqual([400, 'bad_request', { reason: 'ambiguous_credentials' }])
  })

  // the limits of each token and of the organisation's tokens together are in test/api-tokens.integration.ts, for every route
  test('the limit of a route counts for the person: two tokens are not twice as much, and nobody else waits', async () => {
    const [who, another] = [await someone(), await someone()]
    const [first, second] = [await mintToken(s.w, s.A, who, STUDIO_SCOPES), await mintToken(s.w, s.A, who, STUDIO_SCOPES)]
    const send = (token: MintedToken) => studio(token, 'GET', '/projects')
    let answer = await send(first)
    for (let i = 0; i < 600 && answer.status === 200; i++) answer = await send(first)
    expect([answer.status, answer.body.error?.code, Number(answer.headers.get('retry-after')) > 0]).toEqual([429, 'rate_limited', true])
    expect((await send(second)).status).toBe(429)
    expect((await send(await mintToken(s.w, s.A, another, STUDIO_SCOPES))).status).toBe(200)
    s.w.clock.now += 61_000
    expect((await send(first)).status).toBe(200)
  })
})

describe('the switch studio.gaps.opn', () => {
  async function without<T>(key: string, work: () => Promise<T>): Promise<T> {
    await s.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${key}, ${{ enabled: false }}::jsonb, now(), 'test')`
    await s.w.deps.flags.refresh()
    try {
      return await work()
    } finally {
      await s.w.t.admin`delete from feature_flags where key = ${key}`
      await s.w.deps.flags.refresh()
    }
  }

  test('off: no token reaches Studio and none is made for it, people go on as before, and outsiders learn nothing', async () => {
    const id = await s.project('While it is off')
    const token = await mintToken(s.w, s.A, eddie, STUDIO_SCOPES)
    const ofB = await mintToken(s.w, s.B, s.c.members.B.owner, STUDIO_SCOPES)
    const OFF = [403, 'feature_disabled', { flag: 'studio.gaps.opn' }]
    await without('studio.gaps.opn', async () => {
      for (const [method, rest, body] of [['GET', ''], ['GET', '/projects'], ['GET', `/projects/${id}`], ['POST', '/projects', { title: 'By a program' }], ['POST', `/projects/${id}/versions`, { base: 1, files: [FILE] }]] as const) {
        expect([rest, ...errorOf(await studio(token, method, rest, body))]).toEqual([rest, ...OFF])
        expect(errorOf(await studio(ofB, method, rest, body))).toEqual([404, 'not_found', undefined])
      }
      expect((await s.call(eddie, 'GET', `/projects/${id}`)).status).toBe(200)
      expect((await s.call(eddie, 'POST', `/projects/${id}/versions`, { base: 1, files: [{ path: 'agents/b.yaml', content: 'id: b\n' }] })).status).toBe(200)
      const who = await someone()
      for (const scope of STUDIO_SCOPES) expect([scope, ...errorOf(await making(who, { name: scope, scopes: ['org:read', scope] }))]).toEqual([scope, ...OFF])
      expect((await making(who, { name: 'without Studio', scopes: ['org:read', 'specs:read'] })).status).toBe(201)
      // one that was made before can still be seen and ended
      expect((await s.w.call(eddie, 'DELETE', `/api/v1/orgs/${s.A}/me/api-tokens/${token.id}`)).status).toBe(204)
    })
    const again = await mintToken(s.w, s.A, eddie, STUDIO_SCOPES)
    expect((await studio(again, 'GET', `/projects/${id}`)).status).toBe(200)
  })

  test('Studio itself is off: a token is refused as a person is, and none is made for it', async () => {
    const token = await mintToken(s.w, s.A, eddie, STUDIO_SCOPES)
    await without('studio.enabled', async () => {
      expect(errorOf(await studio(token, 'GET', '/projects'))).toEqual(errorOf(await s.call(eddie, 'GET', '/projects')))
      expect(errorOf(await making(await someone(), { name: 'Studio is off', scopes: ['studio:read'] }))).toEqual([403, 'feature_disabled', { flag: 'studio.enabled' }])
    })
  })
})

test('what a token saves is the work of its person, whom the second person of a release must not be', async () => {
  const token = await mintToken(s.w, s.A, olivia, STUDIO_SCOPES)
  const project = StudioProject.parse((await studio(token, 'POST', '/projects', { title: 'Four eyes', files: [FILE] })).body)
  const [{ editors }] = (await s.w.t.admin`select array_agg(distinct created_by::text) as editors from studio_versions where project_id = ${project.id}`) as [{ editors: string[] }]
  expect(editors).toEqual([olivia.userId])
  expect((await studio(await mintToken(s.w, s.A, victor, STUDIO_SCOPES), 'POST', `/projects/${project.id}/versions`, { base: 1, files: [FILE] })).status).toBe(403)
})

describe('the record names the token and its person', () => {
  const audit = async (query: string) => (await s.w.call(olivia, 'GET', `/api/v1/orgs/${s.A}/audit-events?${query}`)).body.items as AuditEventSummary[]
  const DAY = 86_400_000

  test('in the list of versions: what a token saved is a line of its own, beside what the same person did by hand', async () => {
    const who = await someone()
    const token = await mintToken(s.w, s.A, who, STUDIO_SCOPES, { name: 'build-server' })
    const id = await s.project('By hand and by a token', who)
    const save = (base: number) => ({ base, files: [{ path: 'agents/a.yaml', content: `id: a\n# ${base}\n` }] })
    expect((await s.call(who, 'POST', `/projects/${id}/versions`, save(1))).status).toBe(200)
    for (const base of [2, 3]) expect((await studio(token, 'POST', `/projects/${id}/versions`, save(base))).status).toBe(200)
    expect((await s.call(who, 'POST', `/projects/${id}/versions`, save(4))).status).toBe(200)
    const { versions } = StudioVersionList.parse(await s.ok(who, 'GET', `/projects/${id}/versions`))
    const me = { id: who.userId, name: expect.any(String) }
    expect(versions.map(({ version, author }) => [version, author])).toEqual([[5, me], [4, { ...me, token: 'build-server' }], [3, { ...me, token: 'build-server' }], [2, me], [1, me]])
    // four versions within a minute, and three sittings: nobody reads the work of a program as the work of a hand
    const { sittings } = StudioSittingList.parse(await s.ok(who, 'GET', `/projects/${id}/sittings`))
    expect(sittings.map(({ first, last }) => [first, last.version])).toEqual([[5, 5], [3, 4], [1, 2]])
  })

  test('in the audit log and its export, also a month after the token ended', async () => {
    const who = await someone()
    const [mine, service] = [await mintToken(s.w, s.A, who, STUDIO_SCOPES, { name: 'nightly "build"' }), await mintToken(s.w, s.A, olivia, ['members:write'], { name: 'invites', service: 'admin' })]
    const project = StudioProject.parse((await studio(mine, 'POST', '/projects', { title: 'For the record' })).body)
    expect((await callWith(s.w, service, 'POST', `/api/v1/orgs/${s.A}/invitations`, { email: `x-${Date.now()}@a.test`, role: 'viewer' })).status).toBe(201)
    const owner = { id: who.userId, displayName: expect.any(String) }
    const looked = async () => {
      const [made] = await audit(`action=studio.project.created&targetId=${project.id}`)
      const [invited] = await audit(`action=invitation.created&actorId=${service.id}`)
      return [made!.actor, invited!.actor]
    }
    const expected = [
      { type: 'api_token', id: mine.id, displayName: null, isMember: false, token: { name: 'nightly "build"', owner } },
      { type: 'api_token', id: service.id, displayName: null, isMember: false, token: { name: 'invites', owner: null } },
    ]
    expect(await looked()).toEqual(expected as never)
    // a person has none
    const byHand = await s.project('By hand', who)
    expect((await audit(`targetId=${byHand}`)).map(({ actor }) => 'token' in actor)).toEqual([false])

    for (const { id } of [mine, service]) expect((await s.w.call(olivia, 'DELETE', `/api/v1/orgs/${s.A}/api-tokens/${id}`)).status).toBe(204)
    await runTokenCleanup(s.w.t.db, new Date(s.w.clock.now + 31 * DAY))
    expect(await s.w.t.admin`select 1 from api_tokens where id = any(${`{${mine.id},${service.id}}`}::uuid[])`).toHaveLength(0)
    expect(await looked()).toEqual(expected as never)
    const [version] = StudioVersionList.parse(await s.ok(who, 'GET', `/projects/${project.id}/versions`)).versions
    expect(version!.author).toMatchObject({ id: who.userId, token: 'nightly "build"' })
    // of the token itself only its name is left, and when it was used again after a rest of months (SEE-6): never, here
    const [left] = await s.w.t.admin`select * from ended_api_tokens where id = ${mine.id}`
    expect(Object.keys(left).sort()).toEqual(['ended_at', 'id', 'name', 'org_id', 'rested_from', 'rested_until', 'user_id'])
    expect(left).toMatchObject({ rested_from: null, rested_until: null })
    // organisation B sees nothing of it
    expect(await s.w.t.db.withOrg(s.B, (tx) => tx.named('test.other')`select api_token_name(${s.A}, ${mine.id}) as name`)).toEqual([{ name: null }] as never)
  })
})
