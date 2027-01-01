/**
 * WIS-1 against PostgreSQL: how the platform gets the code index of a repository, keeps it sealed, and lets it go (`code-index/hosted`), when all is well and when a
 * machine, the storage, a worker or the switch goes away in the middle. The machines hold real files of made-up repositories (helpers/hosted-code-world.ts).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import { INDEX_FORMAT_VERSION } from '@nexgile/shared/codebase-index'
import { PortableIndex } from '@nexgile/shared/codebase-index/portable'
import { CLAIM_MS, IN_A_MACHINE, SILENT_MS } from '../src/code-index/hosted/build.ts'
import { openKey } from '../src/code-index/hosted/keys.ts'
import { hostedPush } from '../src/code-index/hosted/pushes.ts'
import { openSegment, segmentAt, segmentsOf } from '../src/code-index/hosted/seal.ts'
import { askNow, BETWEEN_BUILDS_MS, readFiles } from '../src/code-index/hosted/store.ts'
import { RunnerCallError } from '../src/modules/runners/call-runner.ts'
import { lockOrgLimits, lockWorkspace } from '../src/modules/runners/store.ts'
import { objectKey } from '../src/modules/storage/keys.ts'
import { away, hostedCodeWorld, type HostedCodeWorld } from './helpers/hosted-code-world.ts'

// node starts and builds an index in most of these tests: five seconds do not last on a busy machine
setDefaultTimeout(60_000)

let h: HostedCodeWorld
const A = () => h.ctx.orgA.id
const B = () => h.ctx.orgB.id
const FILES = { 'src/mail.ts': 'export function sendMail(to: string) { return to }\n', 'src/order.ts': "import { sendMail } from './mail'\nexport const confirmOrder = () => sendMail('a@b.test')\n" }

beforeAll(async () => {
  h = await hostedCodeWorld('hcb')
})
afterAll(() => h?.close())
beforeEach(async () => {
  if (!h) return
  // Repositories of other tests do not take part
  await h.w.t.admin`update repositories set removed_at = now() where removed_at is null`
  await h.w.t.admin`update org_git_settings set code_index_scope = 'all'`
  await h.w.t.admin`update org_plans set overrides = '{}'`
  h.isOn.orgs = null
  await h.sweep(true)
  await h.passes(3)
  h.code.asked.length = 0
  h.code.says = () => null
  h.code.known.clear()
})

/** A connected repository with an index of its first commit. */
async function indexed(files: Record<string, string> = FILES, orgId = A()) {
  const { id, fullName } = await h.repository(orgId)
  const commit = await h.code.push(id, files)
  await h.sweep()
  await h.settle()
  return { id, fullName, commit }
}
async function push(repositoryId: string, files: Record<string, string>, over: Record<string, unknown> = {}): Promise<{ commit: string; noted: boolean }> {
  const commit = await h.code.push(repositoryId, files)
  const orgId = ((await h.w.t.admin`select org_id from repositories where id = ${repositoryId}`) as Array<{ org_id: string }>)[0]!.org_id
  return { commit, noted: await hostedPush(h.env, eventOf(orgId, repositoryId, { after: commit, ...over })) }
}
const eventOf = (orgId: string, repositoryId: string, over: Record<string, unknown>) => ({
  provider: 'github' as const, orgId, repositoryId, event: 'push', action: null, deliveryId: `d-${Math.random()}`, payload: {},
  push: { branch: 'main', tag: null, change: 'updated' as const, forced: false, before: 'a'.repeat(40), after: null, files: [], complete: true, defaultBranch: 'main', ...over },
}) as never
const machines = async (orgId = A()) => [...((await h.w.t.admin`select id, name, desired_state, state, resource_class from workspaces where org_id = ${orgId} and kind = 'code_index' and desired_state <> 'deleted' order by created_at`) as Array<Record<string, any>>)]
const commits = async (id: string) => Object.fromEntries((await h.files(id)).map((f) => [f.kind, f.commit_sha]))

/** What the storage has of a file, as it lies there and opened. */
async function stored(orgId: string, repositoryId: string, kind: 'index' | 'graph') {
  return h.w.t.db.withOrg(orgId, async (tx) => {
    const [file] = await readFiles(tx, [repositoryId], kind)
    const sealed = Buffer.from(await new Response(await h.env.objects.read(orgId, file!.objectId)).arrayBuffer())
    const key = await openKey(h.env.keys, tx, file!)
    const plain = Buffer.concat(Array.from({ length: segmentsOf(file!.bytes) }, (_, i) => {
      const { from, length } = segmentAt(file!.bytes, i)
      return openSegment(key, file!.bytes, i, sealed.subarray(from, from + length))
    }))
    return { sealed, plain }
  })
}

describe('a repository that is connected', () => {
  test('gets an index and a graph, sealed with keys of their own; the machine is nobody\'s and is kept', async () => {
    const { id, commit } = await indexed()
    expect(await h.row(id)).toMatchObject({ state: 'ready', doing: null, step: null, error: null, graph_error: null, ask: null, due_at: null, claim: null, upload_id: null, tries: 0 })
    expect(await h.files(id)).toMatchObject([
      { kind: 'graph', commit_sha: commit, object_state: 'ready', files: 2 },
      { kind: 'index', commit_sha: commit, object_state: 'ready', files: 2, version: INDEX_FORMAT_VERSION },
    ])
    const index = await stored(A(), id, 'index')
    // What the storage holds says nothing of the code, and is the file that the machine made once it is opened
    for (const word of ['sendMail', 'src/mail.ts', 'order']) expect(index.sealed.includes(word)).toBe(false)
    const opened = await PortableIndex.open({ size: index.plain.length, read: async (from, length) => index.plain.subarray(from, from + length) })
    expect(opened.head.commit).toBe(commit)
    expect((await opened.search('send mail')).hits[0]).toMatchObject({ path: 'src/mail.ts' })
    expect((await stored(A(), id, 'graph')).plain.toString()).toBe(`graph of ${commit}`)
    const [first, second] = (await h.files(id)).map((f) => Buffer.from(f.key_encrypted).toString('hex'))
    expect(first).not.toBe(second)
    const [machine] = await machines()
    // Nothing is left to do, so it has given its place back
    expect(machine).toMatchObject({ resource_class: 'medium', desired_state: 'stopped' })
    // Nobody sees it among the workspaces, and nobody opens it
    const list = await h.w.app({ deps: h.deps as never }).call(h.ctx.members.A.owner, 'GET', `/api/v1/orgs/${A()}/workspaces`)
    expect(JSON.stringify(list.body)).not.toContain(machine!.id)
    const one = await h.w.app({ deps: h.deps as never }).call(h.ctx.members.A.owner, 'GET', `/api/v1/orgs/${A()}/workspaces/${machine!.id}`)
    expect(one.status).toBe(404)
  })

  test('another organisation has its own machine, rows and files', async () => {
    const [a, b] = [await indexed(), await indexed({ 'b.ts': 'export const ofGlobex = 1\n' }, B())]
    expect((await machines(A())).length).toBe(1)
    expect((await machines(B())).length).toBe(1)
    expect((await machines(A()))[0]!.id).not.toBe((await machines(B()))[0]!.id)
    await h.w.t.db.withOrg(B(), async (tx) => {
      expect((await readFiles(tx, null)).map((f) => f.repositoryId)).toEqual([b.id, b.id])
      expect(await readFiles(tx, [a.id])).toEqual([])
    })
  })

  test('nothing begins a second time by itself', async () => {
    const { id } = await indexed()
    const asked = h.code.asked.length
    await h.sweep(true)
    await h.passes(20)
    expect(h.code.asked.length).toBe(asked)
    expect((await h.row(id))!.state).toBe('ready')
  })

  test('a repository in which nothing was pushed says so, and its first push makes an index at once', async () => {
    const { id } = await h.repository(A())
    await h.sweep()
    await h.settle()
    expect(await h.row(id)).toMatchObject({ state: 'failed', error: 'empty', ask: null })
    expect(await h.files(id)).toEqual([])
    const { commit, noted } = await push(id, FILES, { change: 'created', before: null })
    expect(noted).toBe(true)
    await h.settle({ ms: 10_000 })
    expect(await h.row(id)).toMatchObject({ state: 'ready', error: null })
    expect(await commits(id)).toEqual({ index: commit, graph: commit })
  })
})

describe('a push', () => {
  test('to the default branch: a new index, and the one before stays until it is there', async () => {
    const { id, commit: before } = await indexed()
    const old = (await h.files(id)).map((f) => f.object_id as string)
    h.w.clock.now += BETWEEN_BUILDS_MS
    const { commit, noted } = await push(id, { ...FILES, 'src/invoice.ts': 'export function sendInvoice() {}\n' })
    expect(noted).toBe(true)
    // Five seconds for the next push, then it begins; the files of before are there all the time
    expect((await h.row(id))).toMatchObject({ state: 'ready', wanted_commit: commit })
    for (let i = 0; i < 40 && (await commits(id)).index === before; i++) {
      expect((await h.files(id)).map((f) => f.object_state)).toEqual(['ready', 'ready'])
      await h.pass()
    }
    await h.settle()
    expect(await commits(id)).toEqual({ index: commit, graph: commit })
    expect(await h.objects(A())).toBe(2)
    const gone = (await h.w.t.admin`select state from objects where id = any(${`{${old.join(',')}}`}::uuid[])`) as Array<{ state: string }>
    expect(gone.map((o) => o.state)).toEqual(['deleting', 'deleting'])
    const row = (await h.files(id)).find((f) => f.kind === 'index')!
    expect(row.pushed_at.getTime()).toBeLessThan(row.built_at.getTime())
  })

  test('to another branch, of a commit that is there, of a tag, or told twice: nothing, nothing, nothing, once', async () => {
    const { id, commit } = await indexed()
    h.w.clock.now += BETWEEN_BUILDS_MS
    const say = (over: Record<string, unknown>) => hostedPush(h.env, eventOf(A(), id, over))
    expect(await say({ branch: 'feature/x', after: 'e'.repeat(40) })).toBe(false)
    expect(await say({ after: commit })).toBe(false)
    expect(await say({ branch: null, tag: 'v1', after: 'e'.repeat(40) })).toBe(false)
    expect(await say({ change: 'deleted', after: null })).toBe(false)
    expect(await hostedPush({ ...h.env, flagOn: () => false }, eventOf(A(), id, { after: 'e'.repeat(40) }))).toBe(false)
    // Another organisation cannot say anything of it
    expect(await hostedPush(h.env, eventOf(B(), id, { after: 'e'.repeat(40) }))).toBe(false)
    const { commit: next } = await push(id, FILES)
    await say({ after: next })
    await h.settle({ ms: 10_000 })
    await h.passes(3)
    expect(new Set(h.code.of('pack').filter((a) => a.request.commit === next && a.request.kind === 'index').map((a) => a.request.ask)).size).toBe(1)
  })

  test('each minute for ten minutes: a build every two minutes at most, and the last push is in the last one', async () => {
    const { id } = await indexed()
    h.code.asked.length = 0
    let last = ''
    for (let minute = 0; minute < 10; minute++) {
      h.code.known.add(last)
      last = (await push(id, { ...FILES, 'src/minute.ts': `export const minute = ${minute}\n` })).commit
      await h.passes(30)
    }
    await h.settle({ ms: BETWEEN_BUILDS_MS + 10_000, max: 200 })
    const builds = new Set(h.code.of('pack').filter((a) => a.request.kind === 'index').map((a) => a.request.ask)).size
    expect(builds).toBeLessThanOrEqual(6)
    expect(builds).toBeGreaterThanOrEqual(3)
    expect(await commits(id)).toEqual({ index: last, graph: last })
  })

  test('while a build runs: that one ends, and another one begins for it', async () => {
    const { id } = await indexed()
    h.w.clock.now += BETWEEN_BUILDS_MS
    const first = await push(id, { ...FILES, 'a.ts': 'export const a = 1\n' })
    while ((await h.row(id))!.ask === null) await h.pass()
    expect((await h.row(id))).toMatchObject({ building_commit: first.commit, wanted_commit: null })
    h.code.known.add(first.commit)
    const second = await push(id, { ...FILES, 'a.ts': 'export const a = 2\n' })
    expect((await h.row(id))).toMatchObject({ building_commit: first.commit, wanted_commit: second.commit })
    await h.settle({ ms: BETWEEN_BUILDS_MS + 10_000, max: 200 })
    expect(await commits(id)).toEqual({ index: second.commit, graph: second.commit })
  })

  test('while a build runs that finds its commit already: it has been answered with it, and nothing is built twice', async () => {
    const { id } = await indexed()
    h.w.clock.now += BETWEEN_BUILDS_MS
    const first = await push(id, { ...FILES, 'a.ts': 'export const a = 1\n' })
    while ((await h.row(id))!.ask === null) await h.pass()
    h.code.known.add(first.commit)
    // The machine reads the newest commit there is when it is asked for an older one
    const second = await push(id, { ...FILES, 'a.ts': 'export const a = 2\n' })
    expect((await h.row(id))).toMatchObject({ building_commit: first.commit, wanted_commit: second.commit })
    await h.settle()
    expect(await commits(id)).toEqual({ index: second.commit, graph: second.commit })
    const asks = new Set(h.code.of('pack').map((a) => a.request.ask)).size
    expect(await h.row(id)).toMatchObject({ state: 'ready', wanted_commit: null, wanted_at: null, due_at: null })
    await h.settle({ ms: BETWEEN_BUILDS_MS + 10_000, max: 200 })
    expect(new Set(h.code.of('pack').map((a) => a.request.ask)).size).toBe(asks)
  })

  test('of a small repository: what the machine is asked is waited for, so that both files come in one look', async () => {
    const { id } = await indexed()
    h.w.clock.now += BETWEEN_BUILDS_MS
    const wake = async () => {
      await h.env.machines!.wake(A(), (await machines())[0]!.id)
      await h.passes(3)
    }
    await wake()
    const { commit } = await push(id, { ...FILES, 'a.ts': 'export const a = 1\n' })
    h.w.clock.now += 5_000
    const seen = new Set<string>()
    h.code.says = (call) => {
      if (call.kind !== 'pack' || seen.has(call.request.ask)) return null
      seen.add(call.request.ask)
      return { state: 'making', step: call.request.kind === 'index' ? 'indexing' : 'writing' }
    }
    await h.pass(h.worker({ momentMs: 1_500 }))
    expect(await commits(id)).toEqual({ index: commit, graph: commit })
    expect(await h.row(id)).toMatchObject({ state: 'ready' })
    // One that takes longer is left for the next look
    await wake()
    await h.w.t.db.withOrg(A(), (tx) => askNow(tx, id, new Date(h.w.clock.now)))
    h.code.says = (call) => (call.kind === 'pack' ? { state: 'making', step: 'indexing' } : null)
    const from = performance.now()
    await h.pass(h.worker({ momentMs: 600 }))
    expect(performance.now() - from).toBeLessThan(3_000)
    expect(await h.row(id)).toMatchObject({ state: 'working', step: 'indexing', claim: null })
    const asked = h.code.asked.length
    h.w.clock.now += 5_000
    await h.pass(h.worker({ momentMs: 600 }))
    expect(h.code.asked.length).toBe(asked + 1)
  })

  test('while the graph is made, and the machine makes it of the new commit already: the index follows, and the graph is not made twice', async () => {
    const { id } = await indexed()
    h.w.clock.now += BETWEEN_BUILDS_MS
    const first = await push(id, { ...FILES, 'a.ts': 'export const a = 1\n' })
    h.code.says = (call) => (call.kind === 'pack' && call.request.kind === 'graph' ? { state: 'making', step: 'writing' } : null)
    while ((await h.row(id))!.doing !== 'graph') await h.pass()
    h.code.says = () => null
    const second = await push(id, { ...FILES, 'a.ts': 'export const a = 2\n' })
    await h.settle()
    expect(await commits(id)).toEqual({ index: first.commit, graph: second.commit })
    expect(await h.row(id)).toMatchObject({ state: 'ready', wanted_commit: second.commit })
    h.code.asked.length = 0
    await h.settle({ ms: BETWEEN_BUILDS_MS + 10_000, max: 200 })
    expect(await commits(id)).toEqual({ index: second.commit, graph: second.commit })
    expect(h.code.of('pack').filter((a) => a.request.kind === 'graph')).toEqual([])
    expect(await h.row(id)).toMatchObject({ state: 'ready', step: null, doing: null, wanted_commit: null, due_at: null })
    // Asked for by a person, both are made anew
    await h.w.t.db.withOrg(A(), (tx) => askNow(tx, id, new Date(h.w.clock.now)))
    await h.settle()
    expect(h.code.of('pack').some((a) => a.request.kind === 'graph')).toBe(true)
  })

  test('that was taken back before it was built: the newest commit there is', async () => {
    const { id } = await indexed()
    h.w.clock.now += BETWEEN_BUILDS_MS
    const now = await h.code.push(id, { 'b.ts': 'export const b = 1\n' })
    expect(await hostedPush(h.env, eventOf(A(), id, { after: 'd'.repeat(40) }))).toBe(true)
    await h.settle({ ms: 10_000 })
    expect(await h.row(id)).toMatchObject({ state: 'ready', error: null })
    expect(await commits(id)).toEqual({ index: now, graph: now })
  })
})

describe('when something fails', () => {
  test('the Git host refuses: told as it is, tried once more after two minutes and not again and again, and a push begins at once', async () => {
    const { id, commit } = await indexed()
    h.w.clock.now += BETWEEN_BUILDS_MS
    h.code.says = (a) => (a.kind === 'pack' ? { state: 'failed', code: 'auth_failed' } : null)
    await push(id, FILES)
    await h.settle({ ms: 10_000 })
    expect(await h.row(id)).toMatchObject({ state: 'failed', error: 'auth_failed', tries: 1 })
    expect((await h.row(id))!.due_at.getTime() - h.w.clock.now).toBeLessThanOrEqual(2 * 60_000)
    h.w.clock.now += 2 * 60_000
    await h.settle({ ms: 10_000 })
    expect(await h.row(id)).toMatchObject({ state: 'failed', error: 'auth_failed', tries: 2 })
    // The index of before is still there, with its commit
    expect(await commits(id)).toEqual({ index: commit, graph: commit })
    const asked = h.code.of('pack').length
    h.w.clock.now += 6 * 3_600_000
    await h.passes(5)
    expect(h.code.of('pack').length).toBe(asked)
    h.code.says = () => null
    const { commit: next } = await push(id, { 'c.ts': 'export const c = 1\n' })
    await h.settle({ ms: 10_000 })
    expect(await commits(id)).toEqual({ index: next, graph: next })
  })

  test('something that may be over soon is tried again by itself, later each time', async () => {
    const { id } = await h.repository(A())
    const commit = await h.code.push(id, FILES)
    h.code.says = (a) => (a.kind === 'pack' ? { state: 'failed', code: 'fetch_failed' } : null)
    await h.sweep()
    await h.settle()
    const waits: number[] = []
    for (let i = 0; i < 4; i++) {
      const row = (await h.row(id))!
      expect(row).toMatchObject({ state: 'failed', error: 'fetch_failed', tries: i + 1 })
      waits.push(row.due_at.getTime() - h.w.clock.now)
      h.w.clock.now = row.due_at.getTime()
      await h.pass()
      await h.settle()
    }
    expect(waits.every((ms, i) => i === 0 || ms > waits[i - 1]!)).toBe(true)
    h.code.says = () => null
    h.w.clock.now = (await h.row(id))!.due_at.getTime()
    await h.pass()
    await h.settle()
    expect(await commits(id)).toEqual({ index: commit, graph: commit })
    expect(await h.row(id)).toMatchObject({ tries: 0, error: null })
  })

  test('no graph can be made: words are found all the same, and the page says it', async () => {
    const { id } = await h.repository(A())
    const commit = await h.code.push(id, FILES, undefined, null)
    await h.sweep()
    await h.settle()
    expect(await h.row(id)).toMatchObject({ state: 'ready', error: null, graph_error: 'not_available', due_at: null })
    expect(await commits(id)).toEqual({ index: commit })
  })

  describe('a file that does not fit into the memory of the machine', () => {
    const plan = (classes: string[]) => h.w.t.admin`
      insert into org_plans (org_id, plan_id, overrides, assigned_by) values (${A()}, 'default', ${JSON.stringify({ 'runner.resource_classes': classes })}::text::jsonb, 'test') on conflict (org_id) do update set overrides = excluded.overrides`
    /** The machines say so while they are smaller than `enough`; null: always. */
    const needs = (enough: string | null) => {
      h.code.says = (a) => (a.kind === 'pack' && a.request.kind === 'graph' && [...h.fake.runners.values()].some((r) => r.spec.workspaceId === a.workspaceId && r.phase === 'running' && r.spec.resourceClass !== enough) ? { state: 'failed', code: 'memory' } : null)
    }
    const larger = async () => (await h.w.t.admin`
      select e.details->>'was' as was, e.details->>'resource_class' as now from audit_events e where e.org_id = ${A()} and e.action = 'workspace.updated' and e.actor_id = 'code-index' and e.target_id = ${(await machines())[0]!.id}::text order by e.id`) as Array<{ was: string; now: string }>

    test('it becomes a larger one by itself, once for two repositories, and both have their graph', async () => {
      needs('large')
      const [one, two] = [await h.repository(A()), await h.repository(A())]
      const pushed = [await h.code.push(one.id, FILES), await h.code.push(two.id, { 'q.ts': 'export const q = 1\n' })]
      await h.sweep()
      await h.settle({ max: 120 })
      expect([await commits(one.id), await commits(two.id)]).toEqual(pushed.map((commit) => ({ index: commit, graph: commit })))
      expect((await h.row(one.id))!).toMatchObject({ state: 'ready', graph_error: null, tries: 0 })
      expect(await machines()).toMatchObject([{ resource_class: 'large' }])
      expect(await larger()).toEqual([{ was: 'medium', now: 'large' }])
      // It stays: the next push needs no second start
      const { commit } = await push(one.id, { ...FILES, 'src/new.ts': 'export const isNew = true\n' })
      await h.settle({ ms: BETWEEN_BUILDS_MS, max: 120 })
      expect(await commits(one.id)).toEqual({ index: commit, graph: commit })
      expect(await larger()).toHaveLength(1)
    })

    test('the largest is not enough: words are found all the same, the page says it, and nothing is tried again by itself', async () => {
      needs(null)
      const { id, commit } = await indexed()
      expect(await h.row(id)).toMatchObject({ state: 'ready', graph_error: 'memory', due_at: null })
      expect(await commits(id)).toEqual({ index: commit })
      expect(await larger()).toEqual([{ was: 'medium', now: 'large' }])
    })

    test('the plan has no larger one: it stays as it is; a plan with small ones only gets a small one', async () => {
      needs(null)
      await plan(['small', 'medium'])
      const one = await indexed()
      expect(await h.row(one.id)).toMatchObject({ state: 'ready', graph_error: 'memory' })
      expect(await machines()).toMatchObject([{ resource_class: 'medium' }])
      expect(await larger()).toEqual([])
      await h.removeRepository(one.id)
      await h.sweep()
      await plan(['small'])
      const two = await indexed()
      expect(await machines()).toMatchObject([{ resource_class: 'small' }])
      expect(await commits(two.id)).toEqual({ index: two.commit })
    })
  })

  test('an answer that no runner gives is an error of the index, and never stored', async () => {
    const { id } = await h.repository(A())
    await h.code.push(id, FILES)
    for (const strange of [{ state: 'ready', commit: 'main', bytes: 10, sha256: 'x', files: 1, filesTotal: 1, version: 1 }, { state: 'ready', commit: 'a'.repeat(40), bytes: -1, sha256: 'b'.repeat(64), files: 1, filesTotal: 1, version: 1 }, null, 'ready', { state: 'dancing' }]) {
      h.code.says = (a) => (a.kind === 'pack' ? ((strange ?? undefined) as never) ?? (new RunnerCallError('runner_error', 'x', 'x') as never) : null)
      await h.w.t.admin`update hosted_code_indexes set due_at = ${new Date(h.w.clock.now)}, ask = null, tries = 0 where repository_id = ${id}`
      await h.sweep()
      for (let i = 0; i < 8; i++) await h.pass()
      expect(await h.files(id)).toEqual([])
    }
  })

  test('a machine that ends in the middle is started again, and the work begins anew without anybody', async () => {
    const { id } = await h.repository(A())
    const commit = await h.code.push(id, FILES)
    await h.sweep()
    while (h.code.of('pack').length < 2) await h.pass()
    const [machine] = await machines()
    h.fake.kill(h.fake.activeRunnerOf(machine!.id)!.providerRef)
    h.code.restart()
    await h.settle({ max: 120 })
    expect(await commits(id)).toEqual({ index: commit, graph: commit })
    expect(await h.objects(A())).toBe(2)
  })

  test('a machine that is put to sleep in the middle wakes again', async () => {
    const { id } = await h.repository(A())
    const commit = await h.code.push(id, FILES)
    await h.sweep()
    while (h.code.of('pack').length < 2) await h.pass()
    const [machine] = await machines()
    await h.w.t.admin`update workspaces set desired_state = 'stopped' where id = ${machine!.id}`
    h.code.restart()
    await h.settle({ max: 160 })
    expect(await commits(id)).toEqual({ index: commit, graph: commit })
  })

  test('silent for a minute: it goes on where it was. Silent for longer: failed, and tried again', async () => {
    const { id } = await h.repository(A())
    const commit = await h.code.push(id, FILES)
    await h.sweep()
    while (h.code.of('pack').length < 2) await h.pass()
    const ask = (await h.row(id))!.ask
    h.code.says = away
    await h.passes(5)
    h.w.clock.now += 60_000
    await h.passes(2)
    expect(await h.row(id)).toMatchObject({ state: 'working', ask })
    h.code.says = () => null
    await h.pass()
    h.code.says = away
    h.w.clock.now += SILENT_MS + 10_000
    await h.passes(4)
    expect(await h.row(id)).toMatchObject({ state: 'failed', error: 'machine_lost' })
    h.code.says = () => null
    h.w.clock.now = (await h.row(id))!.due_at.getTime()
    await h.pass()
    await h.settle({ max: 120 })
    expect(await commits(id)).toEqual({ index: commit, graph: commit })
  })

  test('a machine that never comes up: failed after ten minutes, and tried again', async () => {
    const { id } = await h.repository(A())
    const commit = await h.code.push(id, FILES)
    h.code.says = () => new RunnerCallError('workspace_unavailable', 'The workspace is not running', 'not_running')
    await h.sweep()
    await h.passes(20)
    expect(await h.row(id)).toMatchObject({ state: 'working', step: 'starting' })
    h.w.clock.now += SILENT_MS
    await h.passes(5)
    expect(await h.row(id)).toMatchObject({ state: 'failed', error: 'machine_lost', tries: 1 })
    h.code.says = () => null
    h.w.clock.now = (await h.row(id))!.due_at.getTime()
    await h.settle({ max: 120 })
    expect(await commits(id)).toEqual({ index: commit, graph: commit })
  })

  test('a runner of an older image is told as what it is', async () => {
    const { id } = await h.repository(A())
    h.code.says = () => new RunnerCallError('refused', 'the runner refused', 'channel_not_allowed')
    await h.sweep()
    await h.settle()
    expect(await h.row(id)).toMatchObject({ state: 'failed', error: 'runner_too_old' })
  })

  test('the file is another one than the machine named, or is gone while it is taken: asked anew, and never stored', async () => {
    const { id } = await h.repository(A())
    const commit = await h.code.push(id, FILES)
    let spoilt = 2
    h.code.says = (a) => (a.kind === 'packRead' && spoilt-- > 0 ? { data: spoilt === 1 ? Buffer.alloc(a.request.length, 7).toString('base64') : null } : null)
    await h.sweep()
    await h.settle({ max: 100 })
    expect(spoilt).toBeLessThan(0)
    expect(await commits(id)).toEqual({ index: commit, graph: commit })
    // What another file had in the place of a piece did not get in
    const { plain } = await stored(A(), id, 'index')
    expect((await (await PortableIndex.open({ size: plain.length, read: async (from, length) => plain.subarray(from, from + length) })).names('sendMail')).map((n) => n.name)).toEqual(['sendMail'])
    expect(await h.objects(A())).toBe(2)
  })

  test('the storage is away: nothing is lost, and it is stored when it is back', async () => {
    const { id, commit: before } = await indexed()
    h.w.clock.now += BETWEEN_BUILDS_MS
    const { commit } = await push(id, { 'd.ts': 'export const d = 1\n' })
    const broken = { ...h.env.objects, beginServerUpload: h.env.objects.beginServerUpload, putServerPart: async () => { throw new Error('the storage does not answer') } } as never
    const env = h.worker({ objects: broken })
    for (let i = 0; i < 30; i++) await h.pass(env)
    expect(await h.row(id)).toMatchObject({ state: 'working', step: 'storing', doing: 'index', upload_id: null })
    expect(await commits(id)).toEqual({ index: before, graph: before })
    expect((await h.files(id)).map((f) => f.object_state)).toEqual(['ready', 'ready'])
    await h.settle({ ms: 20_000 })
    expect(await commits(id)).toEqual({ index: commit, graph: commit })
  })

  test('the storage is away while something of before lies in it: that is dropped when it is back', async () => {
    const { id, commit: before } = await indexed()
    h.w.clock.now += BETWEEN_BUILDS_MS
    const { commit } = await push(id, { 'e.ts': 'export const e = 1\n' })
    const no = async () => { throw new Error('the storage does not answer') }
    let isAway = false
    const flaky = {
      ...h.env.objects,
      finishServerUpload: () => { isAway = true; return no() },
      dropServerUpload: (ref: Parameters<typeof h.env.objects.dropServerUpload>[0]) => (isAway ? no() : h.env.objects.dropServerUpload(ref)),
      beginServerUpload: (input: Parameters<typeof h.env.objects.beginServerUpload>[0]) => (isAway ? no() : h.env.objects.beginServerUpload(input)),
    } as never
    const env = h.worker({ objects: flaky })
    for (let i = 0; i < 30; i++) await h.pass(env)
    const { upload_id: uploadId, upload_object_id: objectId } = (await h.row(id))!
    expect(await h.row(id)).toMatchObject({ step: 'storing', upload_id: expect.any(String) })
    expect(await commits(id)).toEqual({ index: before, graph: before })
    await h.settle({ ms: 20_000 })
    expect(await commits(id)).toEqual({ index: commit, graph: commit })
    expect(await h.row(id)).toMatchObject({ upload_id: null, upload_object_id: null })
    await expect(h.store.completeMultipart('objects', objectKey({ class: 'code_index', orgId: A(), id: objectId }), uploadId, 1)).rejects.toThrow()
  })

  test('a worker that is killed after it joined a file and before its row: the file goes, and is stored once more', async () => {
    const { id } = await h.repository(A())
    const commit = await h.code.push(id, FILES)
    await h.sweep()
    let joined = ''
    const killed = h.worker({
      objects: {
        ...h.env.objects,
        finishServerUpload: async ({ objectId, uploadId, partCount }: Parameters<typeof h.env.objects.finishServerUpload>[0]) => {
          joined = objectKey({ class: 'code_index', orgId: A(), id: objectId })
          await h.store.completeMultipart('objects', joined, uploadId, partCount)
          return new Promise<never>(() => {})
        },
      } as never,
    })
    for (let i = 0; i < 20 && !joined; i++) await Promise.race([h.pass(killed), Bun.sleep(400)])
    expect(await h.store.head('objects', joined)).not.toBeNull()
    h.w.clock.now += CLAIM_MS + 1_000
    await h.settle()
    expect(await commits(id)).toEqual({ index: commit, graph: commit })
    expect(await h.store.head('objects', joined)).toBeNull()
    expect(await h.objects(A())).toBe(2)
    // What has its row is no longer the upload's: told to drop it, the storage keeps it
    const [file] = await h.files(id)
    await h.env.objects.dropServerUpload({ orgId: A(), class: 'code_index', objectId: file!.object_id, uploadId: crypto.randomUUID() })
    expect(await h.store.head('objects', objectKey({ class: 'code_index', orgId: A(), id: file!.object_id }))).not.toBeNull()
  })

  test('a worker that ends while it has the row: another one goes on after a minute, and it stores nothing any more', async () => {
    const { id } = await h.repository(A())
    const commit = await h.code.push(id, FILES)
    await h.sweep()
    let release = () => {}
    const stuck = new Promise<void>((done) => { release = done })
    // The first worker stops at its first part, like a program that the kernel does not run
    const slow = h.worker({ objects: { ...h.env.objects, putServerPart: async (...args: Parameters<typeof h.env.objects.putServerPart>) => { await stuck; return h.env.objects.putServerPart(...args) } } as never })
    let ended: Promise<void> | null = null
    for (let i = 0; i < 20 && !ended; i++) {
      const pass = h.pass(slow)
      if (await Promise.race([pass.then(() => false), Bun.sleep(400).then(() => true)])) ended = pass
    }
    expect((await h.row(id))).toMatchObject({ claim: expect.any(String), upload_id: expect.any(String) })
    h.w.clock.now += CLAIM_MS + 1_000
    await h.settle()
    expect(await commits(id)).toEqual({ index: commit, graph: commit })
    const objects = (await h.files(id)).map((f) => f.object_id)
    release()
    await ended
    await h.passes(3)
    expect((await h.files(id)).map((f) => f.object_id)).toEqual(objects)
    expect(await h.objects(A())).toBe(2)
  })
})

describe('several at once', () => {
  test('two workers look at the same moment: each file is made and stored once', async () => {
    const ids: string[] = []
    for (let i = 0; i < 3; i++) {
      const { id } = await h.repository(A())
      await h.code.push(id, { 'x.ts': `export const x${i} = ${i}\n` })
      ids.push(id)
    }
    await Promise.all([h.sweep(), h.sweep(true)])
    const [one, two] = [h.worker(), h.worker()]
    for (let i = 0; i < 80; i++) await Promise.all([h.pass(one), h.pass(two)])
    for (const id of ids) {
      expect(await h.row(id)).toMatchObject({ state: 'ready' })
      expect(new Set(h.code.of('pack').filter((a) => a.request.repositoryId === id).map((a) => a.request.ask)).size).toBe(2)
    }
    expect(await h.objects(A())).toBe(6)
    expect((await machines()).length).toBe(1)
  }, 60_000)

  test(`a machine has ${IN_A_MACHINE} repositories at work, and the others come as soon as one is ready`, async () => {
    const ids: string[] = []
    for (let i = 0; i < 6; i++) {
      const { id } = await h.repository(A())
      await h.code.push(id, { 'y.ts': `export const y${i} = ${i}\n` })
      ids.push(id)
    }
    await h.sweep()
    let most = 0
    const from = h.w.clock.now
    for (let i = 0; i < 200 && (await h.w.t.admin`select 1 from hosted_code_indexes where org_id = ${A()} and state not in ('ready') and repository_id = any(${`{${ids.join(',')}}`}::uuid[])`).length > 0; i++) {
      await h.pass()
      const [row] = (await h.w.t.admin`select count(*)::int as n from hosted_code_indexes where ask is not null`) as Array<{ n: number }>
      most = Math.max(most, row!.n)
    }
    expect(most).toBe(IN_A_MACHINE)
    for (const id of ids) expect((await h.files(id)).length).toBe(2)
    // Nobody waits half a minute for a place that is free
    expect(h.w.clock.now - from).toBeLessThan(150_000)
  }, 60_000)

  test('the machine is started at the moment in which another repository comes to it, or leaves it: neither waits for the other for ever', async () => {
    const { id } = await indexed()
    const { id: other } = await h.repository(A())
    const machine = (await machines())[0]!.id
    for (const work of [
      (tx: OrgTx): Promise<unknown> => h.env.machines!.place(tx, other).then((place) => expect(place).toMatchObject({ workspaceId: machine })),
      (tx: OrgTx) => h.env.machines!.leave(tx, id),
    ]) {
      let isThere = () => {}
      const meets = new Promise<void>((resolve) => (isThere = resolve))
      // In the order of every start: the lock of the machine, then the one of the limits
      const starts = h.w.t.db.withOrg(A(), async (tx) => {
        await lockWorkspace(tx, machine)
        isThere()
        await Bun.sleep(300)
        await lockOrgLimits(tx)
      })
      await meets
      await Promise.all([starts, h.w.t.db.withOrg(A(), async (tx) => void (await work(tx)))])
    }
  })

  test('people come first: with no room for a machine the build waits, and says so', async () => {
    const { id } = await h.repository(A())
    const commit = await h.code.push(id, FILES)
    await h.w.t.admin`
      insert into org_plans (org_id, plan_id, overrides, assigned_by) values (${A()}, 'default', '{"runners.running.max": 0}', 'test') on conflict (org_id) do update set overrides = excluded.overrides`
    await h.w.t.admin`update workspaces set desired_state = 'deleted', state = 'deleted' where org_id = ${A()} and kind = 'code_index'`
    await h.sweep()
    await h.passes(5)
    expect(await h.row(id)).toMatchObject({ state: 'waiting', step: 'place', ask: null, error: null })
    expect(await machines()).toEqual([])
    // Two may run and one does: the last place is kept for people
    await h.w.t.admin`update org_plans set overrides = '{"runners.running.max": 2}' where org_id = ${A()}`
    const theirs = await h.runners.createStudioWorkspace(A())
    await h.passes(20)
    expect(await h.row(id)).toMatchObject({ state: 'waiting', step: 'place', ask: null, error: null })
    expect(await machines()).toEqual([])
    await h.w.t.admin`update workspaces set desired_state = 'deleted', state = 'deleted' where id = ${theirs.id}`
    await h.settle({ ms: 20_000 })
    expect(await commits(id)).toEqual({ index: commit, graph: commit })
  })
})

describe('more repositories than one machine takes', () => {
  test('201: the last one has a second machine, and each is asked where its clone is', async () => {
    // 200 in which nothing was pushed yet: they take their place in a machine as every other one
    const first = await indexed()
    await Promise.all(Array.from({ length: 199 }, () => h.repository(A())))
    await h.sweep()
    await h.settle({ max: 1_500 })
    const last = await indexed({ 'z.ts': 'export const z = 1\n' })
    const two = await machines()
    expect(two).toHaveLength(2)
    const held = (await h.w.t.admin`select workspace_id, count(*)::int as n from workspace_repositories where workspace_id = any(${`{${two.map((m) => m.id).join(',')}}`}::uuid[]) group by 1`) as Array<{ workspace_id: string; n: number }>
    expect(new Map(held.map((r) => [r.workspace_id, r.n]))).toEqual(new Map([[two[0]!.id, 200], [two[1]!.id, 1]]))
    const askedOf = (id: string) => [...new Set(h.code.asked.filter((a) => a.request.repositoryId === id).map((a) => a.workspaceId))]
    expect([askedOf(first.id), askedOf(last.id)]).toEqual([[two[0]!.id], [two[1]!.id]])
    expect([await commits(first.id), await commits(last.id)]).toEqual([{ index: first.commit, graph: first.commit }, { index: last.commit, graph: last.commit }])
    // The second one goes with its only repository, the first one stays
    await h.removeRepository(last.id)
    await h.sweep()
    expect((await machines()).map((m) => m.id)).toEqual([two[0]!.id])
  }, 60_000)
})

describe('what goes', () => {
  test('a repository that is not connected any more: its rows, its files and its clone, and with the last one the machine', async () => {
    const [one, two] = [await indexed(), await indexed({ 'z.ts': 'export const z = 1\n' })]
    const objects = (await h.files(one.id)).map((f) => f.object_id as string)
    await h.removeRepository(one.id)
    expect(await h.sweep()).toMatchObject({ ended: 1, failed: 0 })
    expect(await h.row(one.id)).toBeUndefined()
    expect(await h.files(one.id)).toEqual([])
    expect(((await h.w.t.admin`select state from objects where id = any(${`{${objects.join(',')}}`}::uuid[])`) as Array<{ state: string }>).map((o) => o.state)).toEqual(['deleting', 'deleting'])
    const [machine] = await machines()
    expect((await h.w.t.admin`select repository_id from workspace_repositories where workspace_id = ${machine!.id}`) as unknown[]).toEqual([{ repository_id: two.id }] as never)
    await h.removeRepository(two.id)
    await h.sweep()
    expect(await machines()).toEqual([])
    expect(await h.objects(A())).toBe(0)
  })

  test('a rule of the organisation keeps it out of our cloud: what there is of it goes within a minute, a push brings nothing, and without the rule it is made again', async () => {
    const [kept, other] = [await indexed(), await indexed({ 'z.ts': 'export const z = 1\n' })]
    const objects = (await h.files(kept.id)).map((f) => f.object_id as string)
    const pool = Bun.randomUUIDv7()
    const rule = async (onlyHere: boolean) => {
      const at = new Date(h.w.clock.now)
      await h.w.t.admin`
        insert into own_machine_pools (id, org_id, name, used_by, only_here, created_at, updated_at) values (${pool}, ${A()}, 'Data centre', 'listed', ${onlyHere}, ${at}, ${at})
        on conflict (org_id, id) do update set only_here = excluded.only_here, updated_at = excluded.updated_at`
      await h.w.t.admin`insert into own_machine_pool_repositories (org_id, pool_id, repository_id) values (${A()}, ${pool}, ${kept.id}) on conflict do nothing`
    }
    try {
      // A pool that is only offered changes nothing
      await rule(false)
      expect(await h.sweep()).toMatchObject({ begun: 0, ended: 0, failed: 0 })
      await rule(true)
      expect(await h.sweep()).toMatchObject({ begun: 0, ended: 1, failed: 0 })
      expect(await h.row(kept.id)).toMatchObject({ state: 'failed', error: 'kept_out', due_at: null })
      expect(await h.files(kept.id)).toEqual([])
      expect(((await h.w.t.admin`select state from objects where id = any(${`{${objects.join(',')}}`}::uuid[])`) as Array<{ state: string }>).map((o) => o.state)).toEqual(['deleting', 'deleting'])
      expect((await h.w.t.admin`select repository_id from workspace_repositories r join workspaces w on w.id = r.workspace_id where w.org_id = ${A()} and w.kind = 'code_index' and w.desired_state <> 'deleted'`) as unknown[]).toEqual([{ repository_id: other.id }] as never)
      // The rule holds: nothing more happens, also not by a push, a second look or an hour later
      const { commit } = await push(kept.id, { 'src/new.ts': 'export const isNew = true\n' })
      await h.settle({ ms: 10_000 })
      expect(await h.row(kept.id)).toMatchObject({ state: 'failed', error: 'kept_out', tries: 1 })
      expect(await h.files(kept.id)).toEqual([])
      expect(await h.sweep(true)).toMatchObject({ begun: 0, ended: 0 })
      expect(h.code.asked.some((a) => a.request.repositoryId === kept.id && (a.request as { commit?: string }).commit === commit)).toBe(false)
      expect(await commits(other.id)).toEqual({ index: other.commit, graph: other.commit })
      // A copy that somebody picked by name, and a plan with one place: the rule comes first and takes no place
      await h.w.t.admin`
        insert into org_plans (org_id, plan_id, overrides, assigned_by) values (${A()}, 'default', '{"code_index.repositories.max": 1}', 'test') on conflict (org_id) do update set overrides = excluded.overrides`
      expect(await h.sweep(true)).toMatchObject({ begun: 0, ended: 0 })
      expect((await h.row(other.id))!.state).toBe('ready')
      await h.w.t.admin`update org_plans set overrides = '{}' where org_id = ${A()}`

      await rule(false)
      expect(await h.sweep()).toMatchObject({ begun: 1, ended: 0 })
      await h.settle()
      expect(await commits(kept.id)).toEqual({ index: commit, graph: commit })
    } finally {
      await h.w.t.admin`delete from own_machine_pools where id = ${pool}`
    }
  })

  test('removed while it is built: the build ends, and nothing of it is stored', async () => {
    const { id } = await h.repository(A())
    await h.code.push(id, FILES)
    await h.sweep()
    while (h.code.of('pack').length < 2) await h.pass()
    await h.removeRepository(id)
    await h.sweep()
    await h.passes(5)
    expect(await h.row(id)).toBeUndefined()
    expect(await h.objects(A())).toBe(0)
  })

  test('the plan has room for fewer: the ones that were connected last go, and come back when it has room again', async () => {
    const ids = [await indexed(), await indexed({ 'q.ts': 'export const q = 1\n' }), await indexed({ 'r.ts': 'export const r = 1\n' })].map((r) => r.id)
    await h.w.t.admin`
      insert into org_plans (org_id, plan_id, overrides, assigned_by) values (${A()}, 'default', '{"code_index.repositories.max": 2}', 'test') on conflict (org_id) do update set overrides = excluded.overrides`
    await h.sweep(true)
    expect((await Promise.all(ids.map(h.row))).map((r) => r!.state)).toEqual(['ready', 'ready', 'over_limit'])
    expect(await h.files(ids[2]!)).toEqual([])
    // Every hour it is looked at again, and nothing more happens to it
    expect(await h.sweep(true)).toMatchObject({ begun: 0, ended: 0 })
    await h.w.t.admin`update org_plans set overrides = '{}' where org_id = ${A()}`
    expect(await h.sweep(true)).toMatchObject({ begun: 1 })
    await h.settle()
    expect((await h.files(ids[2]!)).length).toBe(2)
  })

  test('the switch: off, nothing is built and the machines go; the files stay, and a removed repository still takes its own along', async () => {
    const [one, two] = [await indexed(), await indexed({ 's.ts': 'export const s = 1\n' })]
    const { id: waits } = await h.repository(A())
    await h.sweep()
    h.isOn.orgs = new Set([B()])
    expect(await h.sweep()).toMatchObject({ machines: 1 })
    expect(await machines()).toEqual([])
    // One that was to be made at this moment is not begun
    await h.passes(5)
    expect(await h.row(waits)).toMatchObject({ state: 'waiting', ask: null })
    expect(await machines()).toEqual([])
    expect((await push(one.id, { 't.ts': 'export const t = 1\n' })).noted).toBe(false)
    const { id: later } = await h.repository(A())
    await h.sweep(true)
    expect(await h.row(later)).toBeUndefined()
    const asked = h.code.asked.length
    await h.passes(5)
    expect(h.code.asked.length).toBe(asked)
    expect((await h.files(one.id)).map((f) => f.object_state)).toEqual(['ready', 'ready'])
    await h.removeRepository(two.id)
    await h.sweep()
    expect(await h.files(two.id)).toEqual([])
    h.isOn.orgs = null
    const { commit } = await push(one.id, { 't.ts': 'export const t = 2\n' })
    await h.sweep()
    await h.settle({ ms: BETWEEN_BUILDS_MS, max: 150 })
    expect(await commits(one.id)).toEqual({ index: commit, graph: commit })
    expect((await h.row(later))!.state).toBe('failed')
  })

  test('bytes that no row names go after an hour; an index whose bytes are gone is made again', async () => {
    const { id, commit } = await indexed()
    const objects = (await h.files(id)).map((f) => f.object_id as string)
    // As after a restore of an older database
    await h.w.t.admin`delete from hosted_code_files where repository_id = ${id}`
    expect((await h.sweep()).files).toBe(0)
    h.w.clock.now += 3_700_000
    expect(await h.sweep(true)).toMatchObject({ files: 2, lost: 1 })
    expect(((await h.w.t.admin`select state from objects where id = any(${`{${objects.join(',')}}`}::uuid[])`) as Array<{ state: string }>).map((o) => o.state)).toEqual(['deleting', 'deleting'])
    await h.settle({ max: 120 })
    expect(await commits(id)).toEqual({ index: commit, graph: commit })
  })

  test('a release that reads code in another way makes each index again, once a day at most while its machine is still of the release before', async () => {
    const { id, commit } = await indexed()
    const old = () => h.w.t.admin`update hosted_code_files set version = ${INDEX_FORMAT_VERSION - 1} where repository_id = ${id} and kind = 'index'`
    await old()
    expect((await h.sweep(true)).older).toBe(0)
    h.w.clock.now += 25 * 3_600_000
    expect((await h.sweep()).older).toBe(0)
    expect((await h.sweep(true)).older).toBe(1)
    // The one of before answers until then
    expect((await h.files(id)).map((f) => f.object_state)).toEqual(['ready', 'ready'])
    await h.settle({ max: 120 })
    expect((await h.files(id)).find((f) => f.kind === 'index')).toMatchObject({ version: INDEX_FORMAT_VERSION, commit_sha: commit })
    await old()
    expect((await h.sweep(true)).older).toBe(0)
  })
})
