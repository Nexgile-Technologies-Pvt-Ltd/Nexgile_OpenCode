/** TIM-4: the workspaces of people (Cowork) that find all busy, by the routes. Run by `bun run test:platform line/__tests__/cowork`. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { addMember, type Person, type WorldApp } from '../../../../../test/helpers/two-orgs.ts'
import type { RunnerServices } from '../../index.ts'
import { lineWorld, type LineWorld, type Server } from './line-world.ts'

setDefaultTimeout(40_000)

let l: LineWorld
let runners: RunnerServices
let server: Server
let app: WorldApp
let acme: { orgId: string; owner: Person }
let dana: Person
const repo = Bun.randomUUIDv7()

const url = (rest = '') => `/api/v1/orgs/${acme.orgId}/workspaces${rest}`
const until = (ok: () => Promise<boolean> | boolean) => server.run(ok, 15_000)
const read = async (id: string, who = acme.owner) => (await app.call(who, 'GET', url(`/${id}`))).body.workspace
const runs = (id: string) => async () => ((await l.w.t.admin`select state from workspaces where id = ${id}`)[0] as { state: string }).state === 'running'
const line = async () => ((await l.w.t.admin`select kind, rank, state, end_reason as why from workspace_line order by asked_at, id`) as Array<{ kind: string; rank: number; state: string; why: string | null }>).map((r) => `${r.kind} ${r.rank} ${r.why ?? r.state}`)
const started = async (id: string) =>
  (await l.w.t.admin`select actor_type as "by", actor_id as id, request_id is not null as "fromHere" from audit_events where action = 'workspace.started' and target_id = ${id} order by occurred_at`) as Array<{ by: string; id: string; fromHere: boolean }>
let n = 0
const make = (who = acme.owner) => app.call(who, 'POST', url(), { name: `Box ${++n}`, repositoryIds: [repo] })
async function made(who = acme.owner): Promise<string> {
  const answer = await make(who)
  if (answer.status !== 201) throw new Error(`answered ${answer.status} ${answer.text}`)
  return answer.body.workspace.id
}
async function post(id: string, what: 'start' | 'stop', who = acme.owner) {
  // two looks of the reconciler at one workspace in a tenth of a second are one, and here nobody looks every few seconds
  await Bun.sleep(110)
  l.w.clock.now += 1_000
  return app.call(who, 'POST', url(`/${id}/${what}`), {})
}

beforeAll(async () => {
  l = await lineWorld()
  acme = await l.org('Boxes')
  dana = await l.w.signIn('dana-boxes@acme.test')
  await addMember(l.w, acme.orgId, dana, 'editor')
  const at = new Date(l.w.clock.now)
  const installation = Bun.randomUUIDv7()
  await l.w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${acme.orgId}, 'github', 'line-boxes', 'line-boxes', 'organization', 'selected', ${{ metadata: 'read' }}::jsonb, ${acme.owner.userId}, ${at}, ${at})`
  await l.w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
    values (${repo}, ${acme.orgId}, ${installation}, 'github', 'line-boxes-app', 'line-boxes/app', 'main', true, 'https://github.com/line-boxes/app', 'https://github.com/line-boxes/app.git', ${at}, ${at})`
  runners = l.services()
  server = l.server({ runners, passMs: 200 })
}, 60_000)
afterAll(async () => {
  await l?.close()
})
beforeEach(async () => {
  await l.w.t.admin`delete from workspace_line`
  await l.w.t.admin`delete from jobs`
  await l.w.t.admin`update runner_instances set stopped_at = now(), stop_reason = 'test' where stopped_at is null`
  await l.w.t.admin`update workspaces set desired_state = 'deleted', state = 'deleted', deleted_at = now(), provider_ref = null, volume_ref = null where state <> 'deleted'`
  l.provider.runners.clear()
  l.flag.on = true
  l.limits.maxRunning = 1
  // the hour's limits of one person and of one workspace are not what is tested here
  app = l.w.app({ deps: { runners } })
})

describe("a person's workspace while all are busy", () => {
  test('a new one waits, says its place, and starts by itself', async () => {
    const first = await made()
    await until(runs(first))
    l.w.clock.now += 1_000
    const answer = await make()
    expect(answer.body.workspace).toMatchObject({ state: 'stopped', desiredState: 'stopped', line: { place: 1, waiting: 1 } })
    const second = answer.body.workspace.id as string
    const third = await made(dana)
    expect([(await read(second)).line, (await read(third, dana)).line]).toMatchObject([{ place: 1, waiting: 2 }, { place: 2, waiting: 2 }])
    expect((await read(second)).line.aboutSeconds).toBeGreaterThan(20 * 60)
    expect((await read(third, dana)).line.aboutSeconds).toBeGreaterThan((await read(second)).line.aboutSeconds)
    const listed = (await app.call(acme.owner, 'GET', url())).body.items as Array<{ id: string; line?: { place: number } }>
    expect(listed.filter((w) => w.id === first || w.id === second).map((w) => w.line?.place ?? null).sort()).toEqual([1, null])
    expect((await read(first)).line).toBeUndefined()

    await post(first, 'stop')
    await until(runs(second))
    expect((await read(second)).line).toBeUndefined()
    await post(second, 'stop')
    await until(runs(third))
    expect(l.provider.most).toBe(1)
    expect(await started(second)).toEqual([{ by: 'user', id: acme.owner.userId, fromHere: false }])
  })

  test('Start puts it in line once, however often it is pressed; one that starts at once has its audit row with the request', async () => {
    const first = await made()
    const second = await made()
    await until(runs(first))
    await post(first, 'stop')
    await until(runs(second))
    const answers = await Promise.all([post(first, 'start'), post(first, 'start'), post(first, 'start')])
    expect(answers.map((a) => [a.status, a.body.workspace?.line?.place])).toEqual([[200, 1], [200, 1], [200, 1]])
    expect(await line()).toEqual(['cowork 1 stopped', 'cowork 1 started', 'cowork 1 waiting'])
    await post(second, 'stop')
    await until(runs(first))
    await post(first, 'stop')
    await until(async () => !(await runs(first)()))
    const again = await post(second, 'start')
    expect([again.body.workspace.desiredState, again.body.workspace.line]).toEqual(['running', undefined])
    expect((await started(second)).at(-1)).toEqual({ by: 'user', id: acme.owner.userId, fromHere: true })
  })

  test('Stop and Delete take it out of the line', async () => {
    const first = await made()
    await until(runs(first))
    const [second, third] = [await made(), await made()]
    expect((await post(second, 'stop')).body.workspace).toMatchObject({ state: 'stopped' })
    expect((await read(second)).line).toBeUndefined()
    const name = (await read(third)).name
    expect((await app.call(acme.owner, 'DELETE', url(`/${third}`), { confirmName: name })).status).toBeLessThan(300)
    expect(await line()).toEqual(['cowork 1 started', 'cowork 1 taken_out', 'cowork 1 gone'])
    await post(first, 'stop')
    await until(async () => !(await runs(first)()))
    await runners.line.pass()
    expect(await runs(second)()).toBe(false)
  })

  test('a connection of its page waits too, and the full environment is answered in the same way', async () => {
    const first = await made()
    const second = await made()
    await until(runs(first))
    await post(second, 'stop')
    l.limits.maxRunning = 5
    l.limits.maxRunners = 1
    const full = l.services()
    l.limits.maxRunners = 1_000
    const by = { actor: { type: 'user' as const, id: acme.owner.userId } }
    expect(await full.wake(acme.orgId, second, 'connect', by)).toBe('waiting')
    expect(await full.wake(acme.orgId, second, 'connect', by)).toBe('waiting')
    expect(((await l.w.t.admin`select blocked_by from workspace_line where state = 'waiting'`) as Array<{ blocked_by: string }>).map((r) => r.blocked_by)).toEqual(['capacity'])
    expect(await full.wake(acme.orgId, first, 'connect', by)).toBe('already')
  })

  test('with the switch off it is refused, as before', async () => {
    l.flag.on = false
    const first = await made()
    await until(runs(first))
    expect([(await make()).status, (await make()).body.error.code]).toEqual([402, 'quota_exceeded'])
    l.limits.maxRunning = 2
    const second = await made()
    await until(runs(second))
    await post(second, 'stop')
    await until(async () => !(await runs(second)()))
    l.limits.maxRunning = 1
    const refused = await post(second, 'start')
    expect([refused.status, refused.body.error.code]).toEqual([402, 'quota_exceeded'])
    expect(await line()).toEqual([])
  })
})
