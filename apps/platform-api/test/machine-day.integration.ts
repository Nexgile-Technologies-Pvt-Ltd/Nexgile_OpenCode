/**
 * A day with the machines (LST-2, docs/cloud/walks.md) on the services that rent machines to us: the platform with PostgreSQL and its own adapter for
 * hosted machines, against the doubles of Fly.io's Machines API and of a Kubernetes cluster. An environment is built, a workspace starts from it, five threads
 * work on machines of their own, the workspace sleeps and is woken, and everything is thrown away: then the service has nothing of ours any more, and
 * no row stands for anything. What runs in the machines is a stand-in; with real containers it is `apps/web/e2e/walks/machine-day.nightly.e2e.ts`.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createJobQueue } from '@nexgile/db'
import { advanceBuilds, COPY_JOB } from '../src/environments/advance.ts'
import { diskChooser } from '../src/environments/choose.ts'
import { cleanEnvironments } from '../src/environments/clean.ts'
import { copyDisk } from '../src/environments/copy.ts'
import { beginDueBuilds } from '../src/environments/due.ts'
import { environmentsEnvOf } from '../src/environments/env.ts'
import { HOUR, threadsWorld, type ThreadsWorld } from '../src/modules/runners/threads/__tests__/threads-world.ts'
import { FakeBuilders } from './helpers/environments-world.ts'
import { flyDouble, kubernetesDouble, type HostedDouble } from './helpers/hosted-doubles.ts'

const THREADS = ['prices', 'orders', 'mail', 'till', 'cart']
const NOTHING = { machines: [], volumes: [], snapshots: [], other: [] }

describe.skipIf(process.platform !== 'linux').each([['Fly.io', flyDouble], ['Kubernetes', kubernetesDouble]] as Array<[string, () => HostedDouble]>)('a day with the machines on the double of %s', (_name, makeDouble) => {
  let double: HostedDouble
  let t: ThreadsWorld
  let repositoryId: string
  const machines = new FakeBuilders()
  const owner = () => t.ctx.members.A.owner
  const org = () => t.ctx.orgA.id

  beforeAll(async () => {
    double = makeDouble()
    t = await threadsWorld({ on: double.provider, chooseDisk: diskChooser(() => true), switchesOn: ['cloud.environments'], config: { image: double.image, startTimeoutSeconds: 600 } })
    t.runner.onBuild = machines.callRunner
    repositoryId = Bun.randomUUIDv7()
    const [installation, now] = [Bun.randomUUIDv7(), new Date(t.w.clock.now)]
    await t.w.t.admin`
      insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
      values (${installation}, ${org()}, 'github', ${installation}, 'acct-day', 'organization', 'selected', ${now}, ${now})`
    await t.w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${repositoryId}, ${org()}, ${installation}, 'github', ${repositoryId}, 'acct-day/shop', 'main', true, 'https://github.com/acct-day/shop', 'https://github.com/acct-day/shop.git', ${now})`
  })
  afterAll(async () => {
    await t?.close()
    double?.close()
  })

  const call = async (method: string, path: string, body?: unknown) => {
    const answer = await t.main.app.call(owner(), method, `/api/v1/orgs/${org()}${path}`, body)
    if (answer.status >= 300) throw new Error(`${method} ${path} answered ${answer.status} ${answer.text}`)
    return answer.body
  }
  const env = () => environmentsEnvOf(t.main.app.deps)
  /** One look of the worker at the environments, and the copies that it asked for. */
  const look = async () => {
    await beginDueBuilds(env())
    await advanceBuilds(env(), createJobQueue(t.w.t.db))
    for (const job of (await t.w.t.admin`delete from jobs where kind = ${COPY_JOB} returning org_id, payload`) as Array<{ org_id: string; payload: { build_id: string } }>) await copyDisk(env(), job.org_id, job.payload.build_id)
    await cleanEnvironments(env())
  }
  const builder = () => machines.asked.at(-1)?.workspaceId
  const stateOf = async (id: string): Promise<string> => ((await t.w.t.admin`select state from workspaces where id = ${id}`) as Array<{ state: string }>)[0]!.state
  const rows = async (): Promise<string[]> =>
    ((await t.w.t.admin`
      select 'workspace' as what from workspaces where org_id = ${org()} and (state <> 'deleted' or volume_ref is not null)
      union all select 'runner' from runner_instances where org_id = ${org()} and stopped_at is null
      union all select 'copy' from workspace_copies where org_id = ${org()} and state not in ('gone', 'failed')
      union all select 'machine of a thread' from thread_machines where org_id = ${org()} and gone_at is null
      union all select 'environment' from environments where org_id = ${org()}
      union all select 'build' from environment_builds where org_id = ${org()}
      union all select kind from jobs where org_id = ${org()} and status in ('queued', 'running', 'failed') and kind like 'runner%'`) as Array<{ what: string }>).map(({ what }) => what)

  test('built, started from, five threads, a machine that is killed, asleep and woken, and thrown away: nothing is left', async () => {
    expect(double.exists()).toEqual(NOTHING)

    // An environment is described and built. What its machine wrote is in the copy of its disk
    const environmentId = (await call('POST', '/environments', { repositoryId, timeZone: 'Etc/UTC' })).environment.id as string
    let isWritten = false
    await t.until(async () => {
      await look()
      const id = builder()
      if (id && !isWritten && (await stateOf(id)) === 'running') {
        double.write(id, 'node_modules/ready', 'installed ahead')
        isWritten = true
      }
      return (await call('GET', `/environments/${environmentId}`)).environment.used !== null
    })
    expect(isWritten).toBe(true)
    await t.until(async () => double.exists().machines.length === 0)

    // A workspace starts from it, with everything that is in it
    const workspaceId = (await call('POST', '/workspaces', { name: 'A day', repositoryIds: [repositoryId], resourceClass: 'medium' })).workspace.id as string
    await t.until(async () => (await stateOf(workspaceId)) === 'running')
    expect(double.read(workspaceId, 'node_modules/ready')).toBe('installed ahead')
    const ofOne = double.working()

    // Five threads, each on a machine of its own with a disk of its own
    double.write(workspaceId, 'notes.txt', 'of the workspace')
    const threads = await Promise.all(THREADS.map(name => t.start(workspaceId, name)))
    await t.until(async () => (await Promise.all(threads.map(({ id }) => t.machine(workspaceId, id)))).every(one => one?.state === 'running'))
    expect(double.working()).toBe(ofOne * (THREADS.length + 1))
    for (const { id, threadId } of threads) {
      expect([double.read(id, 'notes.txt'), double.read(id, 'node_modules/ready')]).toEqual(['of the workspace', 'installed ahead'])
      double.write(id, 'notes.txt', `of ${threadId}`)
    }
    expect(double.read(workspaceId, 'notes.txt')).toBe('of the workspace')
    expect(threads.map(({ id }) => double.read(id, 'notes.txt'))).toEqual(THREADS.map(name => `of ${name}`))

    // One of them runs out of memory: it starts again on its own disk, and the others notice nothing
    const ranBefore = (await t.w.t.admin`select id from runner_instances where workspace_id = any(${`{${threads.map(({ id }) => id).join(',')}}`}::uuid[])`).length
    double.kill(threads[0]!.id)
    await t.until(async () => (await t.w.t.admin`select id from runner_instances where workspace_id = any(${`{${threads.map(({ id }) => id).join(',')}}`}::uuid[])`).length > ranBefore && (await t.machine(workspaceId, threads[0]!.id))?.state === 'running')
    expect(threads.map(({ id }) => double.read(id, 'notes.txt'))).toEqual(THREADS.map(name => `of ${name}`))

    // The workspace sleeps, and the threads go on; an hour later it is woken with what was on its disk
    await call('POST', `/workspaces/${workspaceId}/stop`, {})
    await t.until(async () => (await stateOf(workspaceId)) === 'stopped')
    await t.until(() => double.working() === ofOne * THREADS.length)
    await t.later(HOUR)
    await call('POST', `/workspaces/${workspaceId}/start`, {})
    await t.until(async () => (await stateOf(workspaceId)) === 'running')
    expect([double.read(workspaceId, 'notes.txt'), double.read(workspaceId, 'node_modules/ready')]).toEqual(['of the workspace', 'installed ahead'])

    // Everything is thrown away. The disk of the workspace stays for the days in which somebody may want it back
    await call('DELETE', `/workspaces/${workspaceId}`, { confirmName: 'A day' })
    await call('DELETE', `/environments/${environmentId}`)
    await t.until(async () => (await stateOf(workspaceId)) === 'deleted')
    await t.until(async () => double.exists().machines.length === 0)
    await t.later(8 * 24 * HOUR)
    await t.until(async () => {
      await look()
      return (await rows()).length === 0
    }).catch(() => undefined)
    expect({ ...double.exists(), rows: await rows() }).toEqual({ ...NOTHING, rows: [] })
  }, 120_000)
})
