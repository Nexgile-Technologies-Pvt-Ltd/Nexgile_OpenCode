/**
 * New workspaces that begin with the disk of a build (MCH-3), against PostgreSQL, the API and the fake provider: which build is taken, that nobody gets
 * the code of a repository that the workspace was not made for, what the runner is told, and that a workspace starts also when the copy is gone or the
 * host makes no volume of it. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, expect, describe, test } from 'bun:test'
import { chooseBuild, diskChooser } from '../src/environments/choose.ts'
import { cleanEnvironments } from '../src/environments/clean.ts'
import type { FakeRunner } from '../src/modules/runners/providers/fake.ts'
import { keepFolders, repositoryFolder } from '../src/modules/runners/repository-folders.ts'
import { getWorkspace } from '../src/modules/runners/store.ts'
import { environmentsWorld, goesWell, type EnvironmentsWorld } from './helpers/environments-world.ts'
import type { Person } from './helpers/two-orgs.ts'

let e: EnvironmentsWorld
const A = () => e.ctx.orgA.id
const B = () => e.ctx.orgB.id
const eddie = () => e.ctx.members.A.editor
let n = 0

beforeAll(async () => { e = await environmentsWorld('envstart') })
afterAll(async () => { await e?.close() })
beforeEach(() => {
  e.w.clock.now += 3_600_000
  // What a build leaves on its disk, by the machine that built it
  e.machines.says = (asked, call) => {
    e.fake.writeFile(call.workspaceId, 'built-by', call.workspaceId)
    return goesWell(asked, call)
  }
})

interface Build { id: string; number: number; copy_ref: string; copy_state: string; disk_of: string }
const newestBuild = async (environmentId: string) => ((await e.w.t.admin`select id, number, copy_ref, copy_state, disk_of from environment_builds where environment_id = ${environmentId} order by number desc limit 1`) as Build[])[0]!
const row = async (id: string) => ((await e.w.t.admin`select state, desired_state, environment_build_id, volume_ref, provider_errors from workspaces where id = ${id}`) as Array<{ state: string; desired_state: string; environment_build_id: string | null; volume_ref: string | null; provider_errors: number }>)[0]!

/** Built, and its copy kept. */
async function built(body: Record<string, unknown> = {}): Promise<{ id: string; repositoryId: string; build: Build }> {
  const environment = await e.environment(A(), body)
  expect((await e.finish(environment.id)).state).toBe('good')
  return { ...environment, build: await newestBuild(environment.id) }
}

async function workspace(repositoryIds: string[], more: Record<string, unknown> = {}, who: Person = eddie(), orgId = A()): Promise<string> {
  const res = await e.freshApp().call(who, 'POST', `/api/v1/orgs/${orgId}/workspaces`, { name: `started ${++n}`, repositoryIds, ...more })
  if (res.status !== 201) throw new Error(`creating a workspace answered ${res.status} ${res.text}`)
  return res.body.workspace.id
}

/** Reconciled until it runs. */
async function runs(id: string, orgId = A(), max = 12): Promise<FakeRunner> {
  for (let i = 0; i < max; i++) {
    if ((await row(id)).state === 'running') return e.fake.activeRunnerOf(id)!
    e.w.clock.now += 1_000
    await e.runners.reconciler!.reconcileOne(orgId, id)
  }
  throw new Error(`the workspace did not run: ${JSON.stringify(await row(id))}`)
}

/** What the workspace found on its disk, and what its runner was told about it. */
const beginsWith = async (id: string): Promise<{ disk: string | null; told: string | null; build: string | null }> => {
  const runner = await runs(id)
  return { disk: e.fake.readFile(id, 'built-by') ?? null, told: runner.spec.env.NEXGILE_RUNNER_VOLUME_FROM ?? null, build: (await row(id)).environment_build_id }
}
const EMPTY = { disk: null, told: null, build: null }
const isOf = (b: Build) => ({ disk: b.disk_of, told: `${b.id}/${b.disk_of}`, build: b.id })

describe('a new workspace', () => {
  test('begins with the newest good build of its repository; one of another repository begins empty', async () => {
    const env = await built()
    const [first, other] = [await workspace([env.repositoryId]), await workspace([(await e.repository(A())).id])]
    expect(await beginsWith(first)).toEqual(isOf(env.build))
    expect(await beginsWith(other)).toEqual(EMPTY)

    // The next build: whoever comes after it begins with it, and who is there already keeps their disk
    expect((await e.freshApp().call(e.who(A()), 'POST', e.path(A(), `/${env.id}/builds`))).status).toBe(201)
    const between = await workspace([env.repositoryId])
    expect((await beginsWith(between)).build).toBe(env.build.id)
    expect((await e.finish(env.id)).state).toBe('good')
    const second = await newestBuild(env.id)
    expect(second.number).toBe(2)
    expect(await beginsWith(await workspace([env.repositoryId]))).toEqual(isOf(second))
    expect((await row(first)).environment_build_id).toBe(env.build.id)
  })

  test('of a repository that has another name since the build: it is where the build had it, and where its name says on an empty disk', async () => {
    const env = await built()
    const [was] = (await e.w.t.admin`select full_name from repositories where id = ${env.repositoryId}`) as Array<{ full_name: string }>
    const now = `${was!.full_name}-renamed`
    await e.w.t.db.withOrg(A(), async (tx) => {
      await keepFolders(tx, [{ id: env.repositoryId, fullName: was!.full_name, htmlUrl: '' }])
      await tx.named('test.rename')`update repositories set full_name = ${now} where id = ${env.repositoryId}`
      await keepFolders(tx, [{ id: env.repositoryId, fullName: was!.full_name, htmlUrl: '' }])
    })
    const folder = async (id: string) => e.w.t.db.withOrg(A(), (tx) => repositoryFolder(tx, id, { id: env.repositoryId, fullName: now }))
    const first = await workspace([env.repositoryId])
    expect((await beginsWith(first)).build).toBe(env.build.id)
    expect(await folder(first)).toBe(`/data/workspace/${was!.full_name}`)
    e.fake.copied.delete(env.build.copy_ref)
    const empty = await workspace([env.repositoryId])
    expect(await beginsWith(empty)).toEqual(EMPTY)
    expect(await folder(empty)).toBe(`/data/workspace/${now}`)
  })

  test('a build that failed, one that runs and one that was stopped change nothing: the last good one is taken', async () => {
    const env = await built()
    e.machines.says = (asked) => (asked === 0 ? { phase: 'cloning' } : { phase: 'failed', error: { code: 'step_failed', message: 'exit 1', step: 0 }, bytes: null })
    await e.freshApp().call(e.who(A()), 'POST', e.path(A(), `/${env.id}/builds`))
    expect((await e.finish(env.id)).state).toBe('failed')
    expect((await beginsWith(await workspace([env.repositoryId]))).build).toBe(env.build.id)
    e.machines.says = () => ({ phase: 'steps' })
    await e.freshApp().call(e.who(A()), 'POST', e.path(A(), `/${env.id}/builds`))
    for (let i = 0; i < 4; i++) await e.pass()
    expect((await beginsWith(await workspace([env.repositoryId]))).build).toBe(env.build.id)
    await e.freshApp().call(e.who(A()), 'POST', e.path(A(), `/${env.id}/builds/3/stop`))
    expect((await e.finish(env.id)).state).toBe('stopped')
    expect((await beginsWith(await workspace([env.repositoryId]))).build).toBe(env.build.id)
  })

  test('sleeps, crashes and wakes with the disk that it has, and the copy is used once', async () => {
    const env = await built()
    const id = await workspace([env.repositoryId])
    await runs(id)
    e.fake.writeFile(id, 'my-work', 'half done')
    e.fake.kill(e.fake.activeRunnerOf(id)!.providerRef)
    await e.runners.reconciler!.reconcileOne(A(), id)
    const again = await runs(id)
    // The volume is there: nothing is made of the copy again. The runner is still told, for the case that it did not get to take the disk over.
    expect(again.spec.volume.from).toBeUndefined()
    expect(again.spec.env.NEXGILE_RUNNER_VOLUME_FROM).toBe(`${env.build.id}/${env.build.disk_of}`)
    expect(e.fake.readFile(id, 'my-work')).toBe('half done')
  })

  test('several repositories: what covers the most is taken, and what it has not is cloned', async () => {
    const [shop, mail, docs] = [await e.repository(A()), await e.repository(A()), await e.repository(A())]
    const alone = await built({ repositoryId: shop.id })
    const both = await built({ description: `repositories:\n  - ${shop.fullName}\n  - ${mail.fullName}\nsteps:\n  - run: make\n` })
    expect((await beginsWith(await workspace([shop.id, mail.id, docs.id]))).build).toBe(both.build.id)
    expect((await beginsWith(await workspace([shop.id, docs.id]))).build).toBe(alone.build.id)
    // Mail has no build of its own: the one of both has code that this workspace was not made for
    expect(await beginsWith(await workspace([mail.id]))).toEqual(EMPTY)
  })

  test('a repository that was taken out of an environment: its code stays with those who have it, also in a build from before', async () => {
    const [shop, secret] = [await e.repository(A()), await e.repository(A())]
    const text = (...names: string[]) => `repositories:\n${names.map((name) => `  - ${name}\n`).join('')}steps:\n  - run: make\n`
    const env = await built({ description: text(shop.fullName, secret.fullName) })
    const changed = await e.freshApp().call(e.who(A()), 'PATCH', e.path(A(), `/${env.id}`), { description: text(shop.fullName) })
    expect(changed.status).toBe(200)
    // The build of the new description has not run yet: the one that is there has the code of both
    expect(await beginsWith(await workspace([shop.id]))).toEqual(EMPTY)
    expect((await beginsWith(await workspace([shop.id, secret.id]))).build).toBe(env.build.id)
    await e.pass()
    expect(await e.finish(env.id)).toMatchObject({ number: 2, state: 'good' })
    expect((await beginsWith(await workspace([shop.id]))).build).toBe((await newestBuild(env.id)).id)
  })

  test('two environments of one repository: the one of its root, whichever was built last', async () => {
    const repo = await e.repository(A())
    const inFolder = await built({ repositoryId: repo.id, folder: 'services/mail' })
    expect((await beginsWith(await workspace([repo.id]))).build).toBe(inFolder.build.id)
    const root = await built({ repositoryId: repo.id })
    await e.freshApp().call(e.who(A()), 'POST', e.path(A(), `/${inFolder.id}/builds`))
    expect((await e.finish(inFolder.id)).number).toBe(2)
    expect((await beginsWith(await workspace([repo.id]))).build).toBe(root.build.id)
  })

  test('a smaller workspace gets a disk that is at least as large as the one that was copied', async () => {
    const env = await built({ resourceClass: 'large' })
    const sizes = async (more: Record<string, unknown>) => (await runs(await workspace([env.repositoryId], more))).spec.volume.sizeGiB
    const plain = async (resourceClass: string) => (await runs(await workspace([(await e.repository(A())).id], { resourceClass }))).spec.volume.sizeGiB
    expect(await sizes({ resourceClass: 'small' })).toBe(await plain('large'))
    expect(await plain('small')).toBeLessThan(await plain('large'))
  })
})

describe('none is taken', () => {
  test('while the switch is off, and for an agent, a machine of the customer, or another organisation', async () => {
    const env = await built()
    const id = await workspace([env.repositoryId])
    const choice = (change: 'kind' | 'machine' | 'none') =>
      e.w.t.db.withOrg(A(), async (tx) => chooseBuild(tx, { id, kind: change === 'kind' ? 'specs_agent' : 'interactive', ownMachineId: change === 'machine' ? id : null }))
    expect(await choice('none')).toBe(env.build.id)
    const asked = (isOn: boolean) => e.w.t.db.withOrg(A(), async (tx) => diskChooser(() => isOn)(tx, (await getWorkspace(tx, id))!))
    expect([await asked(true), await asked(false)]).toEqual([env.build.id, null])
    expect(await choice('kind')).toBeNull()
    expect(await choice('machine')).toBeNull()
    expect(await e.w.t.db.withOrg(B(), (tx) => chooseBuild(tx, { id, kind: 'interactive', ownMachineId: null }))).toBeNull()
  })

  test('after its environment was deleted, or the repository of the workspace is another one', async () => {
    const env = await built()
    expect((await e.freshApp().call(e.who(A()), 'DELETE', e.path(A(), `/${env.id}`))).status).toBe(204)
    expect(await beginsWith(await workspace([env.repositoryId]))).toEqual(EMPTY)
  })
})

describe('a workspace always starts', () => {
  test('the copy is gone from the host: it begins empty, at once', async () => {
    const env = await built()
    e.fake.copied.delete(env.build.copy_ref)
    const id = await workspace([env.repositoryId])
    expect(await beginsWith(id)).toEqual(EMPTY)
    expect((await row(id)).provider_errors).toBe(0)
  })

  test('the host makes no volume of it: tried three times, then it begins empty', async () => {
    const env = await built()
    const id = await workspace([env.repositoryId])
    e.fake.failNext('ensureVolume', 3)
    const before = e.fake.calls.ensureVolume
    for (let i = 0; i < 40 && (await row(id)).state !== 'running'; i++) {
      e.w.clock.now += 5_000
      await e.runners.reconciler!.reconcileOne(A(), id)
    }
    expect(await beginsWith(id)).toEqual(EMPTY)
    expect(e.fake.calls.ensureVolume - before).toBeGreaterThanOrEqual(4)
    // Once is a hiccup: the copy is used
    const next = await workspace([env.repositoryId])
    e.fake.failNext('ensureVolume', 1)
    for (let i = 0; i < 20 && (await row(next)).state !== 'running'; i++) {
      e.w.clock.now += 5_000
      await e.runners.reconciler!.reconcileOne(A(), next)
    }
    expect(await beginsWith(next)).toEqual(isOf(env.build))
  })

  test('the clean-up at the same moment: the copy waits for the first start of whoever chose it', async () => {
    const env = await built()
    const id = await workspace([env.repositoryId])
    e.w.clock.now += 1_000
    // Chosen, and not made yet
    e.fake.failNext('ensureVolume', 1)
    await e.runners.reconciler!.reconcileOne(A(), id)
    expect((await row(id)).environment_build_id).toBe(env.build.id)
    expect((await e.freshApp().call(e.who(A()), 'DELETE', e.path(A(), `/${env.id}`))).status).toBe(204)
    await cleanEnvironments(e.env)
    expect(e.fake.copied.has(env.build.copy_ref)).toBe(true)
    e.w.clock.now += 10_000
    expect(await beginsWith(id)).toEqual(isOf(env.build))
    await cleanEnvironments(e.env)
    expect(e.fake.copied.has(env.build.copy_ref)).toBe(false)
  })

  test('twenty at once begin with one build, each with a disk of its own', async () => {
    const env = await built()
    const ids: string[] = []
    for (let i = 0; i < 20; i++) ids.push(await workspace([env.repositoryId], {}, [eddie(), e.ctx.members.A.admin, e.ctx.members.A.owner][i % 3]!))
    for (let i = 0; i < 12; i++) {
      e.w.clock.now += 1_000
      await e.runners.reconciler!.pass()
    }
    for (const id of ids) expect((await beginsWith(id)).build).toBe(env.build.id)
    expect(new Set(ids.map((id) => e.fake.activeRunnerOf(id)!.spec.workspaceId)).size).toBe(20)
    e.fake.writeFile(ids[0]!, 'built-by', 'changed')
    expect(e.fake.readFile(ids[1]!, 'built-by')).toBe(env.build.disk_of)
  })
})
