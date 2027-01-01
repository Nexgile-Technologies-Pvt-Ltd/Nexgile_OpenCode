/**
 * MCH-3 against PostgreSQL: what becomes of environments, their builds and the copies of disks at the end (`environments/clean.ts`, `privacy.ts`,
 * `modules/runners/copies-sweep.ts`), which place the machine of a build takes (`modules/runners/build-machine.ts`), and which secrets it gets.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { ENVIRONMENTS_LIMITS } from '@nexgile/platform-client'
import { cleanEnvironments, copiesOfBuilds, deleteCopiesOfOrg } from '../src/environments/clean.ts'
import { minePart, orgPart } from '../src/environments/privacy.ts'
import { COPY_MIN_AGE_MS, keepCopies, sweepCopies } from '../src/modules/runners/copies-sweep.ts'
import { insertWorkspace } from '../src/modules/runners/store.ts'
import { newCopyRef, VolumeCopyError } from '../src/modules/runners/volume-copies.ts'
import type { ExportPartContext } from '../src/privacy/index.ts'
import { environmentsWorld, goesWell, type EnvironmentsWorld } from './helpers/environments-world.ts'

const DAY_MS = 86_400_000
let e: EnvironmentsWorld
let small: EnvironmentsWorld
const A = () => e.ctx.orgA.id

beforeAll(async () => {
  ;[e, small] = await Promise.all([environmentsWorld('envc'), environmentsWorld('envs', { runners: { maxRunning: 2 } })])
})
afterAll(async () => {
  await e?.close()
  await small?.close()
})
beforeEach(() => {
  if (!e) return
  e.machines.says = goesWell
  e.w.clock.now += 61_000
})

const builds = async (id: string, of = e) => (await of.w.t.admin`select * from environment_builds where environment_id = ${id} order by number`) as Array<Record<string, any>>
const again = async (id: string) => {
  const res = await e.freshApp().call(e.who(A()), 'POST', e.path(A(), `/${id}/builds`))
  if (res.status !== 201) throw new Error(res.text)
  return e.finish(id)
}
/** A workspace that began with the build. */
async function beganWith(buildId: string, state: 'running' | 'pending' = 'running', of = e): Promise<string> {
  const id = Bun.randomUUIDv7()
  await of.w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at, environment_build_id)
    values (${id}, ${of.ctx.orgA.id}, 'began with it', ${of.ctx.members.A.owner.userId}, 'interactive', 'running', ${state}, now(), 'none', now(), ${buildId})`
  if (state === 'running') {
    await of.w.t.admin`
      insert into workspace_events (id, org_id, workspace_id, at, from_state, to_state, reason, actor_type, actor_id)
      values (${Bun.randomUUIDv7()}, ${of.ctx.orgA.id}, ${id}, now(), 'starting', 'running', 'started', 'system', 'test')`
  }
  return id
}

describe('what goes by itself', () => {
  test('the records and logs of builds after 30 days, but not the newest one, one with a copy, or one that a workspace began with', async () => {
    const { id } = await e.environment(A())
    await e.finish(id)
    for (let i = 0; i < 3; i++) {
      e.machines.says = (asked) => (asked === 0 ? { phase: 'cloning' } : { phase: 'failed', error: { code: 'step_failed', message: 'no' }, lines: [{ seq: 1, step: 0, at: '2026-12-31T01:00:00Z', text: 'npm error' }] })
      expect((await again(id)).state).toBe('failed')
    }
    const [, second] = await builds(id)
    const workspaceId = await beganWith(second!.id)
    const old = new Date(e.w.clock.now - (ENVIRONMENTS_LIMITS.recordDays + 1) * DAY_MS)
    await e.w.t.admin`update environment_builds set ended_at = ${old} where environment_id = ${id}`
    await cleanEnvironments(e.env)
    expect((await builds(id)).map((b) => [b.number, b.state])).toEqual([[1, 'good'], [2, 'failed'], [4, 'failed']])
    expect(((await e.w.t.admin`select count(distinct b.id)::int as n from environment_build_log l join environment_builds b on b.id = l.build_id where b.environment_id = ${id}`) as Array<{ n: number }>)[0]!.n).toBe(3)
    await e.w.t.admin`update workspaces set state = 'deleted', desired_state = 'deleted', deleted_at = now() where id = ${workspaceId}`
    await cleanEnvironments(e.env)
    expect((await builds(id)).map((b) => b.number)).toEqual([1, 4])
  })

  test('an environment that is deleted while it is built: its machine, its copies and its rows; a workspace that began with it goes on', async () => {
    const { id } = await e.environment(A())
    await e.finish(id)
    const [first] = await builds(id)
    const workspaceId = await beganWith(first!.id)
    e.machines.says = (asked) => (asked === 0 ? { phase: 'cloning' } : { phase: 'steps' })
    expect((await e.freshApp().call(e.who(A()), 'POST', e.path(A(), `/${id}/builds`))).status).toBe(201)
    for (let i = 0; i < 20 && (await builds(id)).at(-1)!.state !== 'building'; i++) await e.pass()
    expect((await e.freshApp().call(e.who(A()), 'DELETE', e.path(A(), `/${id}`))).status).toBe(204)
    expect((await e.freshApp().call(e.who(A()), 'GET', e.path(A(), `/${id}`))).status).toBe(404)
    // Nothing is taken away under the machine
    await cleanEnvironments(e.env)
    expect((await builds(id)).length).toBe(2)
    for (let i = 0; i < 6; i++) await e.pass()
    await cleanEnvironments(e.env)
    await cleanEnvironments(e.env)
    expect(await builds(id)).toEqual([])
    expect(((await e.w.t.admin`select 1 from environments where id = ${id}`) as unknown[]).length).toBe(0)
    expect(e.fake.copied.has(first!.copy_ref)).toBe(false)
    const [workspace] = (await e.w.t.admin`select state, environment_build_id from workspaces where id = ${workspaceId}`) as Array<Record<string, unknown>>
    expect(workspace).toEqual({ state: 'running', environment_build_id: null })
    expect(((await e.w.t.admin`select 1 from workspaces where org_id = ${A()} and kind = 'environment_build' and state <> 'deleted'`) as unknown[]).length).toBe(0)
  })

  test('a copy that the host still needs (a volume of Docker lies on it) stays, and is asked about again', async () => {
    const { id } = await e.environment(A())
    await e.finish(id)
    await e.w.t.admin`update environment_builds set copy_state = 'going' where environment_id = ${id}`
    const copies = e.env.machines!.copies
    const asked: string[] = []
    const used = e.worker({ machines: { ...e.env.machines!, copies: { ...copies, deleteCopy: async (ref) => { asked.push(ref); throw new VolumeCopyError('in_use', 'a volume lies on it') } } } })
    await cleanEnvironments(used)
    await cleanEnvironments(used)
    const [row] = await builds(id)
    expect(asked).toEqual([row!.copy_ref, row!.copy_ref])
    expect(row!.copy_state).toBe('going')
    // It is no failure, so it is not written down as one
    expect(e.logs.lines.filter((l) => l.includes('environment_copy_delete_failed') && l.includes(row!.id))).toEqual([])
    await cleanEnvironments(e.env)
    expect((await builds(id))[0]!.copy_state).toBe('gone')
  })

  test('the sweep deletes copies that nobody names, when they are an hour old, and none at all when somebody cannot answer', async () => {
    const { id } = await e.environment(A())
    await e.finish(id)
    const named = (await builds(id))[0]!.copy_ref as string
    const [lost, young] = [newCopyRef(), newCopyRef()]
    const old = new Date(e.w.clock.now - COPY_MIN_AGE_MS).toISOString()
    e.fake.copied.set(lost, { createdAt: old, files: null })
    e.fake.copied.set(young, { createdAt: new Date(e.w.clock.now - 60_000).toISOString(), files: null })
    e.fake.copied.set(named, { createdAt: old, files: null })
    const sweep = () => sweepCopies({ db: e.w.t.db, copies: e.env.machines!.copies, logger: e.logs.logger, now: () => e.w.clock.now })
    const undo = keepCopies('environments', copiesOfBuilds)
    const undoBroken = keepCopies('broken', async () => { throw new Error('the database is away') })
    await expect(sweep()).rejects.toThrow('the database is away')
    expect(e.fake.copied.has(lost)).toBe(true)
    undoBroken()
    const seen = await sweep()
    expect(seen.deleted).toBeGreaterThanOrEqual(1)
    expect([e.fake.copied.has(lost), e.fake.copied.has(young), e.fake.copied.has(named)]).toEqual([false, true, true])
    undo()
    e.fake.copied.delete(young)
  })
})

describe('the data of an organisation and of a person', () => {
  /** A proposal of "Write it for me" that is over, asked for by A's admin, with its hidden environment. */
  async function proposal(): Promise<{ id: string; trial: string }> {
    const { id: repositoryId } = await e.repository(A())
    const [id, trial, at] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Date(e.w.clock.now)]
    const admin = e.ctx.members.A.admin.userId
    await e.w.t.admin`insert into environments (org_id, id, created_by, created_at, changed_at, is_trial) values (${A()}, ${trial}, ${admin}, ${at}, ${at}, true)`
    await e.w.t.admin`insert into environment_repositories (org_id, environment_id, repository_id, position) values (${A()}, ${trial}, ${repositoryId}, 0)`
    await e.w.t.admin`
      insert into environment_proposals (org_id, id, repository_id, resource_class, time_zone, state, environment_id, text, usd, error_code, error_message, asked_by, asked_at, ended_at)
      values (${A()}, ${id}, ${repositoryId}, 'medium', 'UTC', 'failed', ${trial}, 'steps: [npm ci]', 0.0123, 'tries', 'It failed.', ${admin}, ${at}, ${at})`
    return { id, trial }
  }

  function collecting(orgId: string | null, userId: string): { ctx: ExportPartContext; files: Record<string, string>; notes: string[]; counts: Record<string, number> } {
    const files: Record<string, string> = {}
    const notes: string[] = []
    const counts: Record<string, number> = {}
    const ctx = {
      orgId, userId, db: e.w.t.db, now: new Date(e.w.clock.now), signal: new AbortController().signal,
      count: (name: string, n: number) => { counts[name] = n },
      note: (name: string, text: string) => { notes.push(`${name}: ${text}`) },
      archive: {
        addRedactedJson: (path: string, value: unknown) => { files[path] = JSON.stringify(value) },
        addStream: async (path: string, body: ReadableStream<Uint8Array>) => { files[path] = await new Response(body).text(); return files[path].length },
      },
    }
    return { ctx: ctx as unknown as ExportPartContext, files, notes, counts }
  }

  test('an export of the organisation has its environments with their builds, only of repositories that the person may open', async () => {
    const { id } = await e.environment(A(), { name: 'In the export' })
    await e.finish(id)
    const asked = await proposal()
    const all = collecting(A(), e.ctx.members.A.owner.userId)
    await orgPart(all.ctx, null)
    const file = (name: string) => Object.entries(all.files).find(([path]) => path.includes(name))![1].trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, any>)
    expect(file('environments.').some((row) => row.id === id && row.name === 'In the export')).toBe(true)
    expect(file('environment_builds').find((row) => row.environment_id === id)).toMatchObject({ number: 1, state: 'good', commits: [{ branch: 'main' }] })
    expect(file('environment_repositories').some((row) => row.environment_id === id)).toBe(true)
    expect(file('environment_proposals').find((row) => row.id === asked.id)).toMatchObject({ state: 'failed', text: 'steps: [npm ci]', usd: 0.0123, error_message: 'It failed.' })
    // the hidden environment of its tries is not one of the organisation's
    expect(JSON.stringify(all.files)).not.toContain(asked.trial)
    // Nothing that opens or names a machine
    expect(JSON.stringify(all.files)).not.toContain('nexgile-copy-')
    await e.w.t.admin`insert into org_git_settings (org_id, agent_reads_person_access, updated_at) values (${A()}, true, now()) on conflict (org_id) do update set agent_reads_person_access = true`
    try {
      const closed = collecting(A(), e.ctx.members.A.owner.userId)
      await orgPart(closed.ctx, null)
      expect(JSON.stringify(closed.files)).not.toContain(id)
      expect(JSON.stringify(closed.files)).not.toContain(asked.id)
      expect(closed.notes.length).toBe(1)
    } finally {
      await e.w.t.admin`update org_git_settings set agent_reads_person_access = false where org_id = ${A()}`
    }
  })

  test("a person's export has what they added and which builds they started, and nobody else's", async () => {
    const { id } = await e.environment(A(), { name: 'By the admin' })
    await e.finish(id)
    const asked = await proposal()
    const mine = collecting(null, e.ctx.members.A.admin.userId)
    await minePart(mine.ctx)
    const { added, builds: started, proposals } = JSON.parse(mine.files['environments.json']!) as { added: Array<{ id: string }>; builds: Array<{ environmentId: string }>; proposals: Array<{ id: string }> }
    expect(added.some((x) => x.id === id)).toBe(true)
    expect(started.some((x) => x.environmentId === id)).toBe(true)
    expect(proposals.some((x) => x.id === asked.id)).toBe(true)
    expect(added.some((x) => x.id === asked.trial)).toBe(false)
    const other = collecting(null, e.ctx.members.A.editor.userId)
    await minePart(other.ctx)
    expect(JSON.parse(other.files['environments.json']!)).toEqual({ added: [], builds: [], proposals: [] })
  })

  test('an organisation that goes takes its copies along, also when the first try fails in the middle', async () => {
    const org = e.ctx.orgB.id
    const ids = [(await e.environment(org)).id, (await e.environment(org)).id]
    for (const id of ids) await e.finish(id)
    const refs = (await Promise.all(ids.map((id) => builds(id)))).flat().map((b) => b.copy_ref as string)
    expect(refs.every((ref) => e.fake.copied.has(ref))).toBe(true)
    let n = 0
    const copies = e.env.machines!.copies
    const breaks = { db: e.w.t.db, machines: { ...e.env.machines!, copies: { ...copies, deleteCopy: async (ref: string) => { if (++n === 2) throw new Error('the host is away'); return copies.deleteCopy(ref) } } } }
    await expect(deleteCopiesOfOrg(breaks, org)).rejects.toThrow('the host is away')
    expect(await deleteCopiesOfOrg(e.env, org)).toBe(1)
    expect(refs.some((ref) => e.fake.copied.has(ref))).toBe(false)
    expect(await deleteCopiesOfOrg(e.env, org)).toBe(0)
  })
})

describe('the place and the secrets of a machine that builds', () => {
  const person = async (orgId: string) => {
    const id = Bun.randomUUIDv7()
    await small.w.t.db.withOrg(orgId, (tx) =>
      insertWorkspace(tx, {
        id, name: `person ${id.slice(-4)}`, ownerUserId: small.ctx.members.A.owner.userId, kind: 'interactive', specProjectId: null, resourceClass: 'small', idleStopMinutes: 30, timeZone: 'UTC', provider: 'fake', repositoryIds: [],
        ownerAccess: true, desiredReason: 'created', at: new Date(small.w.clock.now),
      }))
    return id
  }
  const state = async (id: string) => (await builds(id, small)).at(-1)!

  test('one build takes a free place, a second one leaves the last place to people, and none begins while every place is taken', async () => {
    const org = small.ctx.orgA.id
    small.machines.says = (asked) => (asked === 0 ? { phase: 'cloning' } : { phase: 'steps' })
    const one = await small.environment(org)
    for (let i = 0; i < 4; i++) await small.pass()
    expect((await state(one.id)).state).toBe('building')
    const two = await small.environment(org)
    for (let i = 0; i < 8; i++) await small.pass()
    expect(await state(two.id)).toMatchObject({ state: 'waiting', waits_for: 'place', attempt: 0 })
    const shown = (await small.freshApp().call(small.who(org), 'GET', small.path(org, `/${two.id}`))).body.environment.latest
    expect(shown).toMatchObject({ state: 'waiting', waitsFor: 'place', startedAt: null })
    // The first is over: the second takes its place
    small.machines.says = goesWell
    expect(await small.finish(one.id)).toMatchObject({ state: 'good' })
    expect(await small.finish(two.id)).toMatchObject({ state: 'good' })
    // People take both places
    const [first] = [await person(org), await person(org)]
    const three = await small.environment(org)
    for (let i = 0; i < 8; i++) await small.pass()
    expect(await state(three.id)).toMatchObject({ state: 'waiting', waits_for: 'place' })
    await small.w.t.admin`update workspaces set state = 'deleted', desired_state = 'deleted', deleted_at = now() where id = ${first!}`
    expect(await small.finish(three.id)).toMatchObject({ state: 'good' })
  })

  test('it gets the secrets that are marked for builds, and no others; a workspace gets those that are shared', async () => {
    const org = A()
    const { admin } = e.ctx.members.A
    const put = async (name: string, body: Record<string, unknown>) => {
      const res = await e.freshApp().call(admin, 'PUT', `/api/v1/orgs/${org}/secrets/${name}`, { value: `value-of-${name}-${crypto.randomUUID()}`, kind: 'env', ...body })
      if (res.status >= 300) throw new Error(res.text)
      return res.body.secret
    }
    expect(await put('NPM_TOKEN', { forBuilds: true })).toMatchObject({ forBuilds: true, shareWithWorkspaces: false })
    expect(await put('DEPLOY_KEY', { shareWithWorkspaces: true })).toMatchObject({ forBuilds: false })
    await put('NOBODY_GETS_IT', {})
    e.machines.says = (asked) => (asked === 0 ? { phase: 'cloning' } : { phase: 'steps' })
    const { id } = await e.environment(org)
    for (let i = 0; i < 20 && (await builds(id))[0]!.state !== 'building'; i++) await e.pass()
    const builder = (await builds(id))[0]!.workspace_id as string
    const workspaceId = await beganWith((await builds(id))[0]!.id)
    const given = (of: string) => e.w.t.db.withOrg(org, (tx) => e.w.deps.keys.secrets.resolveWithVersion(tx, of))
    const [forBuilder, forWorkspace] = [await given(builder), await given(workspaceId)]
    expect(Object.keys(forBuilder.env)).toEqual(['NPM_TOKEN'])
    expect(forBuilder.platformEnv).toEqual({})
    expect(Object.keys(forWorkspace.env)).toEqual(['DEPLOY_KEY'])
    // Taking the mark away takes the secret away, and a build that begins later does not have it
    await put('NPM_TOKEN', { forBuilds: false })
    const later = await given(builder)
    expect(later.env).toEqual({})
    expect(later.version).not.toBe(forBuilder.version)
    // Only an environment variable of the organisation can be marked
    const bad = await e.freshApp().call(admin, 'PUT', `/api/v1/orgs/${org}/secrets/CLOUD_FILE`, { value: 'x'.repeat(20), kind: 'other', forBuilds: true })
    expect(bad.status).toBe(400)
  })
})
