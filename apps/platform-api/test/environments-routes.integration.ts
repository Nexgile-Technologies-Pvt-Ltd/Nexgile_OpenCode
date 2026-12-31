/**
 * MCH-3 against PostgreSQL: who may do what with environments (`environments/handlers.ts`, `service.ts`), what each of them sees, and what is refused:
 * the roles, another organisation, guests, tokens and their scopes, the switch, bodies that are wrong, the same request twice, and two at once.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { ENVIRONMENTS_LIMITS } from '@nexgile/platform-client'
import { FlagService } from '../src/flags/flags.ts'
import { dbFlagSource } from '../src/flags/store.ts'
import { FakeRunnerProvider } from '../src/modules/runners/providers/fake.ts'
import { environmentsWorld, goesWell, lineOf, type EnvironmentsWorld } from './helpers/environments-world.ts'
import { authHeaders } from './helpers/sign-in.ts'
import { BASE, type Answer, type Person, type WorldApp } from './helpers/two-orgs.ts'

let e: EnvironmentsWorld
let app: WorldApp
const A = () => e.ctx.orgA.id
const B = () => e.ctx.orgB.id
const people = () => e.ctx.members.A

beforeAll(async () => {
  e = await environmentsWorld('envr')
})
afterAll(() => e?.close())
beforeEach(() => {
  if (!e) return
  e.machines.says = goesWell
  e.w.clock.now += 61_000
  app = e.freshApp()
})

const call = (who: Person | null, method: string, tail = '', body?: unknown, headers?: Record<string, string>, orgId = A()): Promise<Answer> => app.call(who, method, e.path(orgId, tail), body, headers)
const NONE = '01a2273d-97a2-7000-9e62-918f72541c90'

test('an organisation with 500 people: who sees what, and the same words', async () => {
  const orgId = A()
  await e.w.t.admin`with made as (insert into users (id, primary_email, email_verified, display_name) select gen_random_uuid(), 'n' || n || '@many.test', true, 'Person ' || n from generate_series(1, 500) n returning id)
    insert into memberships (org_id, user_id, role) select ${orgId}, id, 'editor' from made`
  try {
    const { id } = await e.environment(orgId)
    const times: number[] = []
    for (let i = 0; i < 20; i++) {
      const at = performance.now()
      expect((await call(people().admin, 'GET')).status).toBe(200)
      expect((await call(people().viewer, 'GET', `/${id}`)).status).toBe(200)
      times.push(performance.now() - at)
    }
    expect(times.sort((a, b) => a - b)[18]).toBeLessThan(1_000)
    expect((await call(people().viewer, 'POST', `/${id}/builds`)).status).toBe(403)
  } finally {
    await e.w.t.admin`delete from memberships where user_id in (select id from users where primary_email like '%@many.test')`
  }
})

describe('who may do what', () => {
  test('every member sees them; owners and admins add, change, build, stop and delete', async () => {
    const repository = await e.repository(A())
    for (const who of [people().editor, people().viewer]) {
      const refused = await call(who, 'POST', '', { repositoryId: repository.id })
      expect([refused.status, refused.body.error.code]).toEqual([403, 'forbidden'])
    }
    expect((await call(null, 'POST', '', { repositoryId: repository.id })).status).toBe(401)
    const added = await call(people().owner, 'POST', '', { repositoryId: repository.id, name: 'Shop' })
    expect(added.status).toBe(201)
    expect(added.body).toMatchObject({ mayManage: true, environment: { name: 'Shop', describedBy: 'repository', description: null, folder: '', resourceClass: 'medium', nightly: true, onChange: true, latest: { number: 1, state: 'waiting' }, used: null, workspaces: 0, version: 1 } })
    const { id } = added.body.environment
    await e.finish(id)
    for (const who of [people().editor, people().viewer]) {
      const list = await call(who, 'GET')
      expect(list.status).toBe(200)
      expect(list.body).toMatchObject({ mayManage: false, supported: true })
      expect(list.body.items.find((i: { id: string }) => i.id === id)).toMatchObject({ used: { number: 1, state: 'good', seconds: expect.any(Number), bytes: 5_000_000_000, usable: true } })
      expect((await call(who, 'GET', `/${id}`)).body).toMatchObject({ mayManage: false, environment: { id } })
      expect((await call(who, 'GET', `/${id}/builds`)).body.items.length).toBe(1)
      // What the build is made of is for those who look after it
      expect((await call(who, 'GET', `/${id}/builds/1`)).body).toMatchObject({ build: { number: 1 }, details: null })
      for (const [method, tail, body] of [['PATCH', `/${id}`, { name: 'x' }], ['DELETE', `/${id}`, undefined], ['POST', `/${id}/builds`, undefined], ['POST', `/${id}/builds/1/stop`, undefined], ['GET', `/${id}/builds/1/log`, undefined], ['PUT', `/${id}/pin`, { number: 1 }], ['DELETE', `/${id}/pin`, undefined], ['GET', `/${id}/compare?from=1&to=1`, undefined]] as const) {
        const res = await call(who, method, tail, body)
        expect([method, tail, res.status, res.body.error.code]).toEqual([method, tail, 403, 'forbidden'])
      }
    }
    expect((await call(people().admin, 'GET', `/${id}/builds/1/log`)).body).toMatchObject({ lines: [{ seq: 1, text: 'added 1200 packages' }, { seq: 2, text: 'built' }], after: 2, more: false, ended: true })
    expect((await call(people().admin, 'GET', `/${id}/builds/1`)).body.details).toMatchObject({ steps: [{ state: 'done' }, { state: 'done' }], attempt: 1, message: null })
    expect((await call(people().admin, 'PATCH', `/${id}`, { name: null, resourceClass: 'large' })).body.environment).toMatchObject({ name: null, resourceClass: 'large', version: 2 })
    expect((await call(people().admin, 'DELETE', `/${id}`)).status).toBe(204)
    expect((await call(people().owner, 'GET', `/${id}`)).status).toBe(404)
  })

  test('another organisation is answered as if there were none, on every route', async () => {
    const { id } = await e.environment(A())
    await e.finish(id)
    const stranger = e.ctx.members.B.owner
    const routes = [['GET', `/${id}`], ['PATCH', `/${id}`, { name: 'mine' }], ['DELETE', `/${id}`], ['POST', `/${id}/builds`], ['GET', `/${id}/builds`], ['GET', `/${id}/builds/1`], ['POST', `/${id}/builds/1/stop`], ['GET', `/${id}/builds/1/log`], ['PUT', `/${id}/pin`, { number: 1 }], ['DELETE', `/${id}/pin`], ['GET', `/${id}/compare?from=1&to=1`]] as const
    for (const [method, tail, body] of routes) {
      expect([method, tail, (await call(stranger, method, tail, body)).status]).toEqual([method, tail, 404])
      // Their own organisation in the path, with the number of ours
      expect([method, tail, (await call(stranger, method, tail, body, {}, B())).status]).toEqual([method, tail, 404])
    }
    expect((await call(stranger, 'GET')).status).toBe(404)
    // Nobody builds the repository of another organisation, by its number or by its name
    const ours = await e.repository(A())
    expect((await call(stranger, 'POST', '', { repositoryId: ours.id }, {}, B())).status).toBe(404)
    const named = await call(stranger, 'POST', '', { description: `repositories: [${ours.fullName}]\nsteps: [npm ci]\n` }, {}, B())
    expect(named.status).toBe(400)
    expect(named.text).toContain('is not connected to this organisation')
    expect((await call(people().admin, 'GET', `/${id}`)).body.environment.name).toBeNull()
  })

  test('tokens: reading and writing need their scopes, and a token has no more rights than its person', async () => {
    const { id } = await e.environment(A())
    const token = async (who: Person, scopes: string[]) => {
      const res = await app.call(who, 'POST', `/api/v1/orgs/${A()}/me/api-tokens`, { name: `t-${Math.random()}`, scopes, expiresInDays: 30 })
      if (res.status !== 201) throw new Error(res.text)
      return { authorization: `Bearer ${res.body.token}` }
    }
    const [reads, writes, other, viewer] = [await token(people().admin, ['workspaces:read']), await token(people().admin, ['workspaces:read', 'workspaces:write']), await token(people().admin, ['specs:read']), await token(people().viewer, ['workspaces:read'])]
    expect((await call(null, 'GET', '', undefined, reads)).status).toBe(200)
    expect((await call(null, 'GET', '', undefined, viewer)).body.mayManage).toBe(false)
    expect((await call(null, 'GET', '', undefined, other)).status).toBe(403)
    expect((await call(null, 'POST', `/${id}/builds`, undefined, reads)).status).toBe(403)
    for (const [method, tail, body] of [['GET', `/${id}/builds/1/log`], ['PUT', `/${id}/pin`, { number: 1 }], ['DELETE', `/${id}/pin`], ['GET', `/${id}/compare?from=1&to=1`]] as const) {
      const res = await call(null, method, tail, body, reads)
      expect([method, tail, res.status, res.text.includes('workspaces:write')]).toEqual([method, tail, 403, true])
    }
    expect((await call(null, 'PATCH', `/${id}`, { name: 'By a token' }, writes)).status).toBe(200)
    const [row] = (await e.w.t.admin`select actor_type from audit_events where action = 'environment.updated' and target_id = ${id}`) as Array<{ actor_type: string }>
    expect(row!.actor_type).toBe('api_token')
  })

  test('a service token acts with its role: one that looks reads the list and changes nothing, one without the scope hears its name', async () => {
    const { id } = await e.environment(A())
    const token = async (role: string, scopes: string[]) => {
      const res = await app.call(people().owner, 'POST', `/api/v1/orgs/${A()}/api-tokens`, { name: `s-${Math.random()}`, scopes, role, expiresInDays: 30 })
      if (res.status !== 201) throw new Error(res.text)
      return { authorization: `Bearer ${res.body.token}` }
    }
    const [looks, runs, lacks] = [await token('viewer', ['workspaces:read', 'workspaces:write']), await token('admin', ['workspaces:read', 'workspaces:write']), await token('admin', ['workspaces:read'])]
    expect((await call(null, 'GET', '', undefined, looks)).body.mayManage).toBe(false)
    const refused = await call(null, 'POST', `/${id}/builds`, undefined, looks)
    expect([refused.status, refused.body.error.code]).toEqual([403, 'forbidden'])
    const short = await call(null, 'POST', `/${id}/builds`, undefined, lacks)
    expect([short.status, short.text.includes('workspaces:write')]).toEqual([403, true])
    expect((await call(null, 'PATCH', `/${id}`, { name: 'By a service' }, runs)).status).toBe(200)
    // of the other organisation: as if there were none
    expect((await app.call(null, 'GET', `/api/v1/orgs/${e.ctx.orgB.id}/environments`, undefined, runs)).status).toBe(404)
  })

  test('where the Git host decides who reads a repository, an admin without access sees that a build ran, and none of its code', async () => {
    const { id } = await e.environment(A())
    await e.finish(id)
    await e.w.t.admin`
      insert into org_git_settings (org_id, agent_reads_person_access, updated_at) values (${A()}, true, now()) on conflict (org_id) do update set agent_reads_person_access = true`
    try {
      expect((await call(people().admin, 'GET', `/${id}/builds/1`)).body).toMatchObject({ build: { state: 'good' }, details: null })
      const log = await call(people().admin, 'GET', `/${id}/builds/1/log`)
      expect([log.status, log.body.error.details]).toEqual([403, { reason: 'repository_not_open' }])
      const compared = await call(people().admin, 'GET', `/${id}/compare?from=1&to=1`)
      expect([compared.status, compared.body.error.details]).toEqual([403, { reason: 'repository_not_open' }])
    } finally {
      await e.w.t.admin`update org_git_settings set agent_reads_person_access = false where org_id = ${A()}`
    }
    expect((await call(people().admin, 'GET', `/${id}/builds/1`)).body.details).not.toBeNull()
  })

  test('the switch is off: no route answers, and nothing of it is shown', async () => {
    const flags = new FlagService({ env: 'test', source: dbFlagSource(e.w.t.db), logger: e.logs.logger, now: () => e.w.clock.now })
    const off = e.w.app({ deps: { runners: e.runners, runnerCalls: e.env.runnerCalls as never, flags } })
    for (const [method, tail, body] of [['GET', ''], ['POST', '', { repositoryId: NONE }], ['GET', `/${NONE}`], ['POST', `/${NONE}/builds`], ['PUT', `/${NONE}/pin`, { number: 1 }], ['GET', `/${NONE}/compare?from=1&to=2`]] as const) {
      const res = await off.call(people().admin, method, e.path(A(), tail), body)
      expect([method, tail, res.status, res.body.error.code]).toEqual([method, tail, 403, 'feature_disabled'])
    }
  })
})

describe('what is refused', () => {
  test('bodies that are wrong name the field', async () => {
    const repository = await e.repository(A())
    const ok = { repositoryId: repository.id }
    const wrong: Array<[Record<string, unknown>, string]> = [
      [{}, 'body.repositoryId'],
      [{ ...ok, description: 'steps: [a]' }, 'body.repositoryId'],
      [{ ...ok, name: '' }, 'body.name'],
      [{ ...ok, name: 'x'.repeat(101) }, 'body.name'],
      [{ ...ok, name: 'two\nlines' }, 'body.name'],
      [{ ...ok, name: 'turned \u202e round' }, 'body.name'],
      [{ ...ok, folder: '../other' }, 'body.folder'],
      [{ ...ok, folder: 'a//b' }, 'body.folder'],
      [{ ...ok, folder: 'x'.repeat(501) }, 'body.folder'],
      [{ ...ok, resourceClass: 'huge' }, 'body.resourceClass'],
      [{ ...ok, timeZone: 'Mars/Olympus' }, 'body.timeZone'],
      [{ ...ok, somethingElse: 1 }, 'body'],
      [{ repositoryId: 'not-a-number' }, 'body.repositoryId'],
      [{ repositoryId: { $ne: null } }, 'body.repositoryId'],
      [{ description: 'steps: [a]', folder: 'apps' }, 'body.folder'],
      [{ description: 'x'.repeat(ENVIRONMENTS_LIMITS.descriptionBytes + 1) }, 'body.description'],
      [{ description: 'steps: [a]\0' }, 'body.description'],
      [{ description: 'steps: [a]\n' }, 'body.description'],
      [{ description: 'repositories: [nobody/knows-it]\nsteps: [a]\n' }, 'body.description'],
      [{ description: ': : :\n - [' }, 'body.description'],
    ]
    for (const [body, path] of wrong) {
      const res = await call(people().admin, 'POST', '', body)
      expect([JSON.stringify(body).slice(0, 80), res.status, res.body.error?.code]).toEqual([JSON.stringify(body).slice(0, 80), 400, 'validation_failed'])
      expect(res.body.error.details.map((d: { path: string }) => d.path).join()).toStartWith(path)
    }
    expect((await call(people().admin, 'PATCH', `/${NONE}`, {})).status).toBe(400)
    expect((await call(people().admin, 'GET', '/not-a-number')).status).toBe(400)
    expect((await call(people().admin, 'GET', `/${NONE}/builds/0`)).status).toBe(400)
    expect((await call(people().admin, 'GET', `/${NONE}/builds/99999999999`)).status).toBe(400)
  })

  test('no body, one that is no JSON, one in another encoding and one of three megabytes are refused in words', async () => {
    const send = async (body: string | Uint8Array | undefined, headers: Record<string, string> = {}) => {
      const res = await app.fetch(`${BASE}${e.path(A())}`, { method: 'POST', headers: { ...authHeaders(people().admin, new URL(BASE).origin), 'content-type': 'application/json', ...headers }, ...(body === undefined ? {} : { body }) })
      const { error } = await res.json() as { error: { code: string; message: string; details?: Array<{ path: string }> } }
      expect(error.message.length).toBeGreaterThan(10)
      return [res.status, error.code]
    }
    expect(await send(undefined)).toEqual([400, 'validation_failed'])
    expect(await send('{"name":')).toEqual([400, 'bad_request'])
    expect(await send(new Uint8Array([0x7b, 0x22, 0x6e, 0x61, 0x6d, 0x65, 0x22, 0x3a, 0x22, 0xff, 0xfe, 0xfc, 0x22, 0x7d]))).toEqual([400, 'bad_request'])
    expect(await send(Buffer.from(JSON.stringify({ repositoryId: NONE }), 'utf16le'))).toEqual([400, 'bad_request'])
    expect(await send(JSON.stringify({ description: 'x'.repeat(3_000_000) }))).toEqual([413, 'payload_too_large'])
    expect((await call(people().admin, 'GET')).status).toBe(200)
  })

  test('a mistake in the description is told with its line and its field', async () => {
    const { fullName } = await e.repository(A())
    const res = await call(people().admin, 'POST', '', { description: `repositories: [${fullName}]\nsteps: [npm ci]\nrebuild: [sometimes]\n` })
    expect(res.status).toBe(400)
    expect(res.body.error.details[0].message).toMatch(/^line 3: rebuild: This has to be nightly/)
  })

  test('a repository that is not connected any more, and one that is described here already', async () => {
    const gone = await e.repository(A(), { isRemoved: true })
    expect((await call(people().admin, 'POST', '', { repositoryId: gone.id })).body.error).toMatchObject({ code: 'conflict', details: { reason: 'repository_removed' } })
    const { id, repositoryId } = await e.environment(A(), { folder: 'apps/shop' })
    const again = await call(people().admin, 'POST', '', { repositoryId, folder: './apps/shop/' })
    expect([again.status, again.body.error.details]).toEqual([409, { reason: 'exists', environmentId: id }])
    // Another folder of the same repository is another one
    expect((await call(people().admin, 'POST', '', { repositoryId, folder: 'apps/api' })).status).toBe(201)
    // Two at once: one is added
    const other = await e.repository(A())
    const both = await Promise.all([call(people().admin, 'POST', '', { repositoryId: other.id }), call(people().owner, 'POST', '', { repositoryId: other.id })])
    expect(both.map((r) => r.status).sort()).toEqual([201, 409])
  })

  test('the same request twice, with the same key, adds one and builds once', async () => {
    const { id: repositoryId } = await e.repository(A())
    const key = { 'idempotency-key': crypto.randomUUID() }
    const [one, two] = [await call(people().admin, 'POST', '', { repositoryId }, key), await call(people().admin, 'POST', '', { repositoryId }, key)]
    expect([one.status, two.status, two.body.environment.id]).toEqual([201, 201, one.body.environment.id])
    const { id } = one.body.environment
    await e.finish(id)
    app = e.freshApp()
    // Two people press the button at the same moment, on two copies of the service
    const second = e.freshApp()
    const pressed = await Promise.all([call(people().admin, 'POST', `/${id}/builds`), second.call(people().owner, 'POST', e.path(A(), `/${id}/builds`))])
    expect(pressed.map((r) => r.status).sort()).toEqual([201, 409])
    expect(pressed.find((r) => r.status === 409)!.body.error.details).toEqual({ reason: 'already_building', number: 2 })
    await e.finish(id)
  })

  test('a form that was open while somebody else saved', async () => {
    const { id } = await e.environment(A(), { name: 'One' })
    expect((await call(people().admin, 'PATCH', `/${id}`, { name: 'Two', version: 1 })).body.environment.version).toBe(2)
    const late = await call(people().owner, 'PATCH', `/${id}`, { name: 'Three', version: 1 })
    expect([late.status, late.body.error.code, late.body.error.details]).toEqual([409, 'version_conflict', { version: 2 }])
    // What is as it was is not a change
    expect((await call(people().owner, 'PATCH', `/${id}`, { name: 'Two' })).body.environment.version).toBe(2)
    // The repository describes it, so nobody describes it here
    expect((await call(people().owner, 'PATCH', `/${id}`, { description: 'steps: [a]' })).body.error.details).toEqual({ reason: 'described_by_repository' })
  })

  test('at most a hundred in an organisation', async () => {
    const now = new Date(e.w.clock.now)
    const org = e.ctx.orgB.id
    await e.w.t.admin`
      insert into environments (org_id, id, name, created_at, changed_at) select ${org}, gen_random_uuid(), 'n' || i, ${now}, ${now} from generate_series(1, ${ENVIRONMENTS_LIMITS.perOrg}) as i`
    const { id: repositoryId } = await e.repository(org)
    const res = await call(e.ctx.members.B.admin, 'POST', '', { repositoryId }, {}, org)
    expect([res.status, res.body.error.details]).toEqual([409, { reason: 'too_many', max: ENVIRONMENTS_LIMITS.perOrg }])
    const list = await call(e.ctx.members.B.viewer, 'GET', '', undefined, {}, org)
    expect(list.body.items.length).toBe(ENVIRONMENTS_LIMITS.perOrg)
    await e.w.t.admin`delete from environments where org_id = ${org}`
  })

  test('machines without copies: the page says that it cannot be done, and nothing is added', async () => {
    const without = new FakeRunnerProvider({ copies: false })
    const flags = e.app.deps.flags
    const other = e.w.app({ deps: { runners: Object.create(e.runners, { provider: { value: without } }) as never, runnerCalls: e.env.runnerCalls as never, flags } })
    const { id: repositoryId } = await e.repository(A())
    expect((await other.call(people().admin, 'GET', e.path(A()))).body.supported).toBe(false)
    expect((await other.call(people().admin, 'POST', e.path(A()), { repositoryId })).body.error.details).toEqual({ reason: 'not_supported' })
    without.close()
  })
})

describe('what is shown', () => {
  test('builds in pages, newest first', async () => {
    const { id } = await e.environment(A())
    await e.finish(id)
    const now = new Date(e.w.clock.now)
    await e.w.t.admin`
      insert into environment_builds (org_id, id, environment_id, number, state, cause, asked_at, resource_class, look_at, ended_at)
      select ${A()}, gen_random_uuid(), ${id}, i, 'stopped', 'nightly', ${now}, 'medium', ${now}, ${now} from generate_series(2, 30) as i`
    const seen: number[] = []
    let cursor: string | null = null
    do {
      const page: Answer = await call(people().viewer, 'GET', `/${id}/builds?limit=12${cursor ? `&cursor=${cursor}` : ''}`)
      expect(page.status).toBe(200)
      seen.push(...page.body.items.map((b: { number: number }) => b.number))
      cursor = page.body.nextCursor
    } while (cursor)
    expect(seen).toEqual(Array.from({ length: 30 }, (_, i) => 30 - i))
    expect((await call(people().viewer, 'GET', `/${id}/builds?cursor=${Buffer.from('b0').toString('base64url')}`)).status).toBe(400)
    expect((await call(people().viewer, 'GET', `/${id}/builds?cursor=nonsense!`)).status).toBe(400)
  })

  test('a log in parts', async () => {
    e.machines.says = (asked, { request }) => (asked === 0 ? { phase: 'steps' } : { phase: 'good', lines: Array.from({ length: 1_500 }, (_, i) => lineOf(i + 1, `line ${i + 1}`)).filter((l) => l.seq > request.after) })
    const { id } = await e.environment(A())
    await e.finish(id)
    const one = await call(people().admin, 'GET', `/${id}/builds/1/log?limit=1000`)
    expect([one.body.lines.length, one.body.after, one.body.more]).toEqual([1_000, 1_000, true])
    const two = await call(people().admin, 'GET', `/${id}/builds/1/log?after=${one.body.after}`)
    expect([two.body.lines.length, two.body.lines[0].text, two.body.after, two.body.more]).toEqual([500, 'line 1001', 1_500, false])
    expect((await call(people().admin, 'GET', `/${id}/builds/1/log?after=1500`)).body).toMatchObject({ lines: [], after: 1_500, more: false })
  })

  test('who asked for a build and left the organisation is still named, and the build goes on', async () => {
    const extra = await e.w.signIn(`leaves-${Date.now()}@a.test`)
    await e.w.t.admin`insert into memberships (org_id, user_id, role) values (${A()}, ${extra.userId}, 'admin')`
    const { id: repositoryId } = await e.repository(A())
    const { id } = (await call(extra, 'POST', '', { repositoryId })).body.environment
    await e.w.t.admin`delete from memberships where org_id = ${A()} and user_id = ${extra.userId}`
    expect(await e.finish(id)).toMatchObject({ state: 'good', askedBy: { userId: extra.userId } })
    expect((await call(extra, 'GET', `/${id}`)).status).toBe(404)
  })
})
