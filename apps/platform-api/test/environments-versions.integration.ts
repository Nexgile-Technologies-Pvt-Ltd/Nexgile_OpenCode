/**
 * MCH-4 against PostgreSQL: the versions of an environment (`environments/service.ts`, `choose.ts`, `copy.ts`, `compare.ts`, `advance.ts`). "Use this
 * version again" holds until somebody takes the pin out, whatever is built meanwhile; two versions are compared; two failures in a row are told once.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ENVIRONMENTS_LIMITS } from '@nexgile/platform-client'
import { chooseBuild } from '../src/environments/choose.ts'
import { cleanEnvironments } from '../src/environments/clean.ts'
import { COMMIT, environmentsWorld, GOOD, goesWell, lineOf, stepsOf, type EnvironmentsWorld, type Script } from './helpers/environments-world.ts'
import type { Answer, Person, WorldApp } from './helpers/two-orgs.ts'

// a version is a whole build, and some tests make up to twelve of them: five seconds do not last on a busy machine
setDefaultTimeout(60_000)

let e: EnvironmentsWorld
let app: WorldApp
const A = () => e.ctx.orgA.id
const admin = () => e.ctx.members.A.admin
const owner = () => e.ctx.members.A.owner

beforeAll(async () => {
  e = await environmentsWorld('envv')
})
afterAll(() => e?.close())
beforeEach(() => {
  if (!e) return
  e.machines.says = goesWell
  e.w.clock.now += 61_000
  app = e.freshApp()
})

const call = (who: Person | null, method: string, tail = '', body?: unknown): Promise<Answer> => app.call(who, method, e.path(A(), tail), body)
const builds = async (id: string) => (await e.w.t.admin`select * from environment_builds where environment_id = ${id} order by number`) as Array<Record<string, any>>
const fails: Script = (asked) => (asked === 0 ? { phase: 'cloning' } : { phase: 'failed', error: { code: 'step_failed', message: 'npm ci ended with 1', step: 0 }, steps: stepsOf('failed'), lines: [lineOf(1, 'npm error')] })
/** Ends well, and holds these packages. */
const holds = (packages: unknown, more: Record<string, unknown> = {}): Script => (asked) => (asked === 0 ? { phase: 'cloning', ...more } : { ...GOOD, steps: stepsOf('done'), packages, ...more })
const again = async (id: string, says: Script = goesWell) => {
  e.machines.says = says
  app = e.freshApp()
  const res = await call(admin(), 'POST', `/${id}/builds`)
  if (res.status !== 201) throw new Error(res.text)
  return e.finish(id)
}
const environmentOf = async (id: string) => (await e.freshApp().call(admin(), 'GET', e.path(A(), `/${id}`))).body.environment
/** With which version a new workspace of this repository begins. */
const startsWith = async (repositoryId: string): Promise<number | null> => {
  const workspaceId = Bun.randomUUIDv7()
  await e.w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
    values (${workspaceId}, ${A()}, 'new', ${owner().userId}, 'interactive', 'running', 'pending', now(), 'none', now())`
  await e.w.t.admin`insert into workspace_repositories (org_id, workspace_id, repository_id, position) values (${A()}, ${workspaceId}, ${repositoryId}, 0)`
  const buildId = await e.w.t.db.withOrg(A(), (tx) => chooseBuild(tx, { id: workspaceId, kind: 'interactive', ownMachineId: null }))
  await e.w.t.admin`delete from workspaces where id = ${workspaceId}`
  if (!buildId) return null
  const [row] = (await e.w.t.admin`select number from environment_builds where id = ${buildId}`) as Array<{ number: number }>
  return row!.number
}
const auditOf = async (id: string, action: string) => (await e.w.t.admin`select actor_id, details from audit_events where target_id = ${id} and action = ${action} order by occurred_at, id`) as Array<{ actor_id: string; details: unknown }>

describe('use this version again', () => {
  test('new workspaces start from it, also when newer ones are good, until somebody takes the pin out', async () => {
    const { id, repositoryId } = await e.environment(A())
    await e.finish(id)
    await again(id)
    expect(await startsWith(repositoryId)).toBe(2)
    const pinned = await call(admin(), 'PUT', `/${id}/pin`, { number: 1 })
    expect(pinned.status).toBe(200)
    expect(pinned.body).toMatchObject({ mayManage: true, environment: { pin: { number: 1, by: { userId: admin().userId }, at: expect.any(String) }, used: { number: 1 }, latest: { number: 2 } } })
    expect(await startsWith(repositoryId)).toBe(1)
    await again(id)
    expect((await environmentOf(id))).toMatchObject({ used: { number: 1 }, latest: { number: 3, state: 'good' }, pin: { number: 1 } })
    expect(await startsWith(repositoryId)).toBe(1)
    // Everybody sees that it is pinned, and by whom
    expect((await call(e.ctx.members.A.viewer, 'GET', `/${id}`)).body.environment.pin.number).toBe(1)
    const free = await call(admin(), 'DELETE', `/${id}/pin`)
    expect(free.body.environment).toMatchObject({ pin: null, used: { number: 3 } })
    expect(await startsWith(repositoryId)).toBe(3)
    expect((await auditOf(id, 'environment.version_pinned')).map((a) => [a.actor_id, a.details])).toEqual([[admin().userId, { number: 1 }]])
    expect((await auditOf(id, 'environment.version_unpinned')).map((a) => [a.actor_id, a.details])).toEqual([[admin().userId, { number: 1 }]])
  })

  test('pressed twice, by two people at once, or for another version: one pin, and each change is in the audit log', async () => {
    const { id } = await e.environment(A())
    await e.finish(id)
    await again(id)
    const [one, two] = await Promise.all([call(admin(), 'PUT', `/${id}/pin`, { number: 1 }), call(owner(), 'PUT', `/${id}/pin`, { number: 1 })])
    expect([one.status, two.status]).toEqual([200, 200])
    expect((await auditOf(id, 'environment.version_pinned')).length).toBe(1)
    expect((await call(owner(), 'PUT', `/${id}/pin`, { number: 2 })).body.environment.pin).toMatchObject({ number: 2, by: { userId: owner().userId } })
    expect((await auditOf(id, 'environment.version_pinned')).map((a) => a.details)).toEqual([{ number: 1 }, { number: 2, before: 1 }])
    const gone = await Promise.all([call(admin(), 'DELETE', `/${id}/pin`), call(admin(), 'DELETE', `/${id}/pin`)])
    expect(gone.map((r) => [r.status, r.body.environment.pin])).toEqual([[200, null], [200, null]])
    expect((await auditOf(id, 'environment.version_unpinned')).length).toBe(1)
  })

  test('only a version that went well and is still kept; a body that is wrong names the field', async () => {
    const { id } = await e.environment(A())
    await e.finish(id)
    await again(id, fails)
    const reason = async (number: number) => {
      const res = await call(admin(), 'PUT', `/${id}/pin`, { number })
      return [res.status, res.body.error.details?.reason ?? res.body.error.code]
    }
    expect(await reason(2)).toEqual([409, 'not_good'])
    expect(await reason(9)).toEqual([404, 'not_found'])
    await e.w.t.admin`update environment_builds set copy_state = 'going' where environment_id = ${id} and number = 1`
    expect(await reason(1)).toEqual([409, 'copy_gone'])
    for (const [body, field] of [[{}, 'body.number'], [{ number: 'x' }, 'body.number'], [{ number: 0 }, 'body.number'], [{ number: 1, extra: 1 }, 'body']] as const) {
      const res = await call(admin(), 'PUT', `/${id}/pin`, body)
      expect([res.status, res.text.includes(field)]).toEqual([400, true])
    }
    expect((await environmentOf(id)).pin).toBeNull()
  })

  test('its copy stays while newer builds push the others out, and goes when the pin is out', async () => {
    const { id } = await e.environment(A())
    await e.finish(id)
    expect((await call(admin(), 'PUT', `/${id}/pin`, { number: 1 })).status).toBe(200)
    for (let i = 0; i < ENVIRONMENTS_LIMITS.keptBuilds + 1; i++) await again(id)
    await cleanEnvironments(e.env)
    const kept = async () => (await builds(id)).filter((b) => b.copy_state === 'kept').map((b) => b.number)
    expect(await kept()).toEqual([1, 3, 4, 5, 6, 7])
    expect(e.fake.copied.has((await builds(id))[0]!.copy_ref)).toBe(true)
    // Also after its record would be old enough to go
    await e.w.t.admin`update environment_builds set ended_at = ended_at - interval '60 days' where environment_id = ${id}`
    await cleanEnvironments(e.env)
    expect(await kept()).toEqual([1, 3, 4, 5, 6, 7])
    expect((await call(admin(), 'DELETE', `/${id}/pin`)).body.environment.used.number).toBe(7)
    await cleanEnvironments(e.env)
    expect(await kept()).toEqual([3, 4, 5, 6, 7])
  })

  test('somebody pins the version that the end of the nightly build would let go, at the same moment: either it stays, or the person is told that it is gone', async () => {
    const seen = new Set<string>()
    for (let round = 0; round < 6; round++) {
      const { id } = await e.environment(A())
      await e.finish(id)
      for (let i = 1; i < ENVIRONMENTS_LIMITS.keptBuilds; i++) await again(id)
      e.machines.says = goesWell
      app = e.freshApp()
      expect((await call(admin(), 'POST', `/${id}/builds`)).status).toBe(201)
      for (let i = 0; i < 30 && (await builds(id)).at(-1)!.copy_state !== 'making'; i++) await e.pass(undefined, { copies: false })
      const [pin] = await Promise.all([Bun.sleep(round * 2).then(() => call(admin(), 'PUT', `/${id}/pin`, { number: 1 })), e.pass()])
      await cleanEnvironments(e.env)
      const first = (await builds(id))[0]!
      seen.add(`${pin.status}`)
      if (pin.status === 200) expect([first.copy_state, e.fake.copied.has(first.copy_ref)]).toEqual(['kept', true])
      else expect([pin.status, pin.body.error.details.reason, (await environmentOf(id)).pin]).toEqual([409, 'copy_gone', null])
    }
    expect([...seen].every((status) => status === '200' || status === '409')).toBe(true)
  })

  test('an environment with a pin can be deleted, with everything of it', async () => {
    const { id } = await e.environment(A())
    await e.finish(id)
    await call(admin(), 'PUT', `/${id}/pin`, { number: 1 })
    expect((await call(admin(), 'DELETE', `/${id}`)).status).toBe(204)
    await cleanEnvironments(e.env)
    expect([await builds(id), (await e.w.t.admin`select 1 from environments where id = ${id}`) as unknown[]]).toEqual([[], []])
  })
})

describe('compare', () => {
  const reading = (text: string, more: Record<string, unknown>[] = []) => ({
    files: [{ repository: 'acct/shop', path: '.nexgile/environment.yaml', text }, ...more], notes: [], problems: [], packages: [], features: [], variables: [], secrets: [], ports: [], rebuild: ['nightly'], watch: [],
  })

  test('says what the description, the packages and the commit changed', async () => {
    const { id, repositoryId } = await e.environment(A())
    await e.finish(id)
    await again(id, holds([['npm', 'vite', '6.0.1', 1], ['npm', 'esbuild', '0.24.0', 0], ['npm', 'left-pad', '1.3.0', 0], ['Debian', 'libvips42', '8.16.0', 1]], { reading: reading('steps: [npm ci]'), bytes: 2_000 }))
    const next = 'd'.repeat(40)
    await again(id, holds(
      [['npm', 'vite', '6.0.3', 1], ['npm', 'esbuild', '0.24.0', 0], ['npm', 'esbuild', '0.25.0', 0], ['npm', 'rolldown', '1.0.0', 0], ['Debian', 'libvips42', '8.16.0', 1]],
      { reading: reading('steps: [npm ci, npm run build]', [{ repository: 'acct/shop', path: '.nvmrc', text: '22' }]), bytes: 5_000, commits: [{ repositoryId, branch: 'main', commit: next }] },
    ))
    const res = await call(admin(), 'GET', `/${id}/compare?from=2&to=3`)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      from: { number: 2, bytes: 2_000 }, to: { number: 3, bytes: 5_000 },
      files: [
        { repository: 'acct/shop', path: '.nexgile/environment.yaml', from: 'steps: [npm ci]', to: 'steps: [npm ci, npm run build]' },
        { repository: 'acct/shop', path: '.nvmrc', from: null, to: '22' },
      ],
      packages: {
        changed: [{ ecosystem: 'npm', name: 'vite', from: ['6.0.1'], to: ['6.0.3'], isDirect: true }, { name: 'esbuild', from: [], to: ['0.25.0'], isDirect: false }],
        added: [{ name: 'rolldown', to: ['1.0.0'] }], removed: [{ name: 'left-pad', from: ['1.3.0'] }], counts: { changed: 2, added: 1, removed: 1 },
      },
      commits: [{ repositoryId, from: COMMIT, to: next, url: expect.stringMatching(new RegExp(`^https://github\\.com/acct-envv-\\d+/repo-\\d+/compare/${COMMIT}\\.\\.\\.${next}$`)) }],
    })
    // The other way round, with itself, and with one that did not say what it holds
    expect((await call(admin(), 'GET', `/${id}/compare?from=3&to=2`)).body.packages).toMatchObject({ added: [{ name: 'left-pad' }], removed: [{ name: 'rolldown' }] })
    expect((await call(admin(), 'GET', `/${id}/compare?from=3&to=3`)).body).toMatchObject({ files: [], packages: { counts: { changed: 0, added: 0, removed: 0 } }, commits: [{ url: null }] })
    expect((await call(admin(), 'GET', `/${id}/compare?from=1&to=3`)).body.packages).toBeNull()
  })

  test('a version that is not there, one that is still built, and numbers that are none', async () => {
    const { id } = await e.environment(A())
    await e.finish(id)
    const reason = async (query: string) => {
      const res = await call(admin(), 'GET', `/${id}/compare?${query}`)
      return [res.status, res.body.error.details?.reason ?? res.body.error.code]
    }
    expect(await reason('from=1&to=7')).toEqual([404, 'no_build'])
    expect((await call(admin(), 'POST', `/${id}/builds`)).status).toBe(201)
    expect(await reason('from=1&to=2')).toEqual([409, 'still_building'])
    for (const query of ['from=1', 'from=a&to=1', 'from=0&to=1', 'from=1&to=1&x=1']) expect(await reason(query)).toEqual([400, 'validation_failed'])
    await e.finish(id)
  })

  test('a machine that sends nonsense, or far too many packages: what can be read is kept, and the answer stays small', async () => {
    const { id } = await e.environment(A())
    await e.finish(id)
    const many = Array.from({ length: 31_000 }, (_, i) => ['npm', `package-${i}`, '1.0.0', i % 100 === 0 ? 1 : 0])
    await again(id, holds([null, 'x', ['npm'], ['nowhere', 'a', '1', 0], ['npm', '', '1', 0], ['npm', 'nul\0name', '1.0', 1], ['npm', 'x'.repeat(5_000), '1.0', 0]]))
    await again(id, holds(many))
    const [, second, third] = await builds(id)
    expect(second!.packages).toEqual([['npm', 'nulname', '1.0', 1], ['npm', 'x'.repeat(300), '1.0', 0]])
    expect(third!.packages.length).toBe(30_000)
    const started = performance.now()
    const res = await call(admin(), 'GET', `/${id}/compare?from=2&to=3`)
    expect(performance.now() - started).toBeLessThan(1_500)
    expect(res.body.packages.counts).toEqual({ changed: 0, added: 30_000, removed: 2 })
    expect(res.body.packages.added.length).toBe(ENVIRONMENTS_LIMITS.comparedPackages)
    expect(res.body.packages.added.slice(0, 300).every((p: { isDirect: boolean }) => p.isDirect)).toBe(true)
    // Not a list at all: the build is good all the same
    expect((await again(id, holds('no list'))).state).toBe('good')
  })
})

describe('two builds in a row fail', () => {
  const told = async (id: string) => (await e.w.t.admin`select user_id, payload from notifications where type = 'environment.builds_failing' and payload->>'environmentId' = ${id} order by created_at, user_id`) as Array<{ user_id: string; payload: Record<string, unknown> }>

  test('whoever looks after environments is told once, until one goes well', async () => {
    const { id, repositoryId } = await e.environment(A(), { name: 'Shop & <b>Söhne</b>' })
    await e.finish(id)
    await again(id, fails)
    expect(await told(id)).toEqual([])
    await again(id, fails)
    const first = await told(id)
    expect(first.map((n) => n.user_id).sort()).toEqual([admin().userId, owner().userId].sort())
    expect(first[0]!.payload).toEqual({ environmentId: id, name: 'Shop & <b>Söhne</b>', number: 3, used: 1 })
    await again(id, fails)
    expect((await told(id)).length).toBe(first.length)
    await again(id)
    await again(id, fails)
    expect((await told(id)).length).toBe(first.length)
    await again(id, fails)
    expect((await told(id)).length).toBe(2 * first.length)
    expect(await startsWith(repositoryId)).toBe(5)
  })

  test('one that somebody stopped in between does not count; without a good version it says so', async () => {
    const { id } = await e.environment(A())
    e.machines.says = fails
    await e.finish(id)
    e.machines.says = () => ({ phase: 'steps' })
    expect((await call(admin(), 'POST', `/${id}/builds`)).status).toBe(201)
    await e.pass()
    expect((await call(admin(), 'POST', `/${id}/builds/2/stop`)).status).toBe(200)
    expect((await e.finish(id)).state).toBe('stopped')
    await again(id, fails)
    const all = await told(id)
    expect(all.length).toBe(2)
    expect(all[0]!.payload).toMatchObject({ number: 3, used: null, name: expect.stringMatching(/^repo-\d+$/) })
  })
})
