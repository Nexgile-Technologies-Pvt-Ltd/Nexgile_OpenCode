/** Docker in the workspaces of an organisation (MCH-5) against PostgreSQL: who sets it, what the runners tell, and what the usage page gets. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { CONTAINERS_FLAG, ORG_CONTAINERS_LIMITS, OrgContainers, UsageContainers } from '@nexgile/platform-client'
import { CONTAINERS_LIMITS } from '@nexgile/shared/protocol'
import { auditRows } from '../../../test/helpers/audit-rows.ts'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { HOUR, MINUTE, startsWorld, type StartsWorld } from '../../cowork/task-starts/__tests__/world.ts'
import { registerContainersSink } from '../index.ts'

let s: StartsWorld
let removeSink: () => void
beforeAll(async () => {
  s = await startsWorld('mch5')
  removeSink = registerContainersSink(s.app.deps)
  await s.flag(true, CONTAINERS_FLAG)
})
afterAll(async () => {
  removeSink?.()
  await s?.close()
})
beforeEach(async () => {
  for (const table of ['org_containers', 'workspace_containers', 'workspace_container_days']) await s.w.t.admin.unsafe(`delete from ${table}`)
  s.w.clock.now += MINUTE
})

const settings = (orgId = s.A) => `/api/v1/orgs/${orgId}/settings/containers`
const usage = (query = '', orgId = s.A) => `/api/v1/orgs/${orgId}/usage/containers${query}`
const read = async (who: Person | null, path: string) => {
  const answer = await s.call(who, 'GET', path)
  if (answer.status === 200) (path.includes('/usage/') ? UsageContainers : OrgContainers).parse(answer.body)
  return answer
}
const body = (more: Record<string, unknown> = {}) => ({ isOn: true, memoryMb: 4096, diskGb: 20, version: 0, ...more })
const used = (ws: string, more: Record<string, unknown> = {}, envelope: Record<string, unknown> = {}, orgId = s.A) =>
  s.tellEvent(ws, 'containers.used', { can: true, seconds: 600, memoryBytes: 700, diskBytes: 5000, packages: 2, packagesBytes: 90, ...more }, envelope, orgId)

describe('what an organisation sets', () => {
  test('the usual holds until somebody changes it: on, and what a runner may give at most is what this may set at most', async () => {
    const { memoryMb, diskGb } = CONTAINERS_LIMITS
    expect(ORG_CONTAINERS_LIMITS).toEqual({ memoryMb, diskGb })
    expect((await read(s.P.viewer, settings())).body).toEqual({ isOn: true, memoryMb: memoryMb.usual, diskGb: diskGb.usual, version: 0, places: { works: 0, cannot: 0, reason: null } })
  })

  test('its owners and admins set it, its members read it, and nobody else does either', async () => {
    for (const who of [s.P.editor, s.P.viewer]) expect((await s.call(who, 'PUT', settings(), body())).status).toBe(403)
    for (const [method, sent] of [['GET', undefined], ['PUT', body()]] as const) {
      expect((await s.call(s.P.outsider, method, settings(), sent)).status).toBe(404)
      expect((await s.call(null, method, settings(), sent)).status).toBe(401)
    }
    expect((await s.call(s.P.admin, 'PUT', settings(), body())).body).toMatchObject({ isOn: true, memoryMb: 4096, diskGb: 20, version: 1 })
    expect((await s.call(s.P.owner, 'PUT', settings(), body({ isOn: false, version: 1 }))).body).toMatchObject({ isOn: false, version: 2 })
    expect((await read(s.P.viewer, settings())).body).toMatchObject({ isOn: false, memoryMb: 4096, diskGb: 20, version: 2 })
    const rows = (await s.w.t.admin`select actor_id, details from audit_events where org_id = ${s.A} and action = 'org.containers_changed' order by occurred_at, id`) as Array<{ actor_id: string; details: unknown }>
    expect(rows.map((r) => [r.actor_id, r.details])).toEqual([
      [s.P.admin.userId, { is_on: true, memory_mb: 4096, disk_gb: 20, was_on: true, was_memory_mb: 2048, was_disk_gb: 8 }],
      [s.P.owner.userId, { is_on: false, memory_mb: 4096, disk_gb: 20, was_on: true, was_memory_mb: 4096, was_disk_gb: 20 }],
    ])
  })

  test('nothing that is no setting, nothing over somebody else, and no row for what stays as it is', async () => {
    const { memoryMb, diskGb } = ORG_CONTAINERS_LIMITS
    const wrong = [{}, body({ isOn: 'yes' }), body({ memoryMb: memoryMb.least - 1 }), body({ memoryMb: memoryMb.most + 1 }), body({ memoryMb: 600.5 }), body({ diskGb: diskGb.least - 1 }), body({ diskGb: diskGb.most + 1 }), body({ version: -1 }), body({ more: 1 })]
    for (const sent of wrong) expect((await s.call(s.P.owner, 'PUT', settings(), sent)).status).toBe(400)
    expect((await s.call(s.P.owner, 'PUT', settings(), body({ memoryMb: memoryMb.usual, diskGb: diskGb.usual }))).body.version).toBe(0)
    const answers = await Promise.all([1, 2, 3, 4].map((n) => s.call(n % 2 ? s.P.owner : s.P.admin, 'PUT', settings(), body({ diskGb: 20 + n }))))
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409, 409, 409])
    const refused = answers.find((a) => a.status === 409)!
    expect(refused.body.error.details).toEqual({ reason: 'version_conflict', currentVersion: 1 })
    expect((await s.w.t.admin`select count(*)::int as n from org_containers`)[0].n).toBe(1)
  })

  test('is not there without the switch', async () => {
    await s.flag(false, CONTAINERS_FLAG)
    try {
      for (const [method, path, sent] of [['GET', settings()], ['PUT', settings(), body()], ['GET', usage()]] as const) {
        const { status, body: refused } = await s.call(s.P.owner, method, path, sent)
        expect([status, refused.error.code]).toEqual([403, 'feature_disabled'])
      }
    } finally {
      await s.flag(true, CONTAINERS_FLAG)
    }
  })
})

describe('where a machine cannot have it', () => {
  const why = 'The image of this workspace has no Docker.'

  test('the page says how many and why, and it cannot be turned on while no workspace can have it', async () => {
    const [one, two] = [await s.workspace(), await s.workspace()]
    await used(one, { can: false, reason: 'An older reason.', seconds: 0 })
    s.w.clock.now += MINUTE
    await used(two, { can: false, reason: why, seconds: 0 })
    expect((await read(s.P.viewer, settings())).body.places).toEqual({ works: 0, cannot: 2, reason: why })
    expect((await s.call(s.P.owner, 'PUT', settings(), body({ isOn: false }))).status).toBe(200)
    const refused = await s.call(s.P.owner, 'PUT', settings(), body({ version: 1 }))
    expect([refused.status, refused.body.error.details, refused.body.error.message]).toEqual([409, { reason: 'containers_not_possible', why }, `Docker cannot be turned on: ${why}`])
    // One machine that can is enough: the others say themselves why they have none
    await used(one)
    expect((await read(s.P.viewer, settings())).body.places).toEqual({ works: 1, cannot: 1, reason: why })
    expect((await s.call(s.P.owner, 'PUT', settings(), body({ version: 1 }))).status).toBe(200)
  })

  test('what a machine said is forgotten after a month and with its workspace, and an old word does not stand over a newer one', async () => {
    const ws = await s.workspace()
    await used(ws)
    await used(ws, { can: false, reason: why }, { at: new Date(s.w.clock.now - HOUR).toISOString() })
    expect((await read(s.P.owner, settings())).body.places).toEqual({ works: 1, cannot: 0, reason: null })
    await s.w.t.admin`update workspaces set state = 'deleted' where id = ${ws}`
    expect((await read(s.P.owner, settings())).body.places.works).toBe(0)
    await s.w.t.admin`update workspaces set state = 'stopped' where id = ${ws}`
    await s.w.t.admin`update workspace_containers set told_at = ${new Date(s.w.clock.now - 31 * 24 * HOUR)} where workspace_id = ${ws}`
    expect((await read(s.P.owner, settings())).body.places.works).toBe(0)
  })
})

describe('what the workspaces used', () => {
  test('time adds up, memory and disk are the most of the period, and an event that comes twice counts once', async () => {
    const [one, two] = [await s.workspace(), await s.workspace()]
    const id = Bun.randomUUIDv7()
    for (let i = 0; i < 3; i++) expect((await used(one, {}, { id })).body).toEqual({ accepted: 1, rejected: [] })
    await used(one, { seconds: 30, memoryBytes: 900, diskBytes: 4000, packages: 0, packagesBytes: 0 })
    await used(two, { seconds: 9000 })
    const { status, body: answer } = await read(s.P.owner, usage())
    expect(status).toBe(200)
    expect(answer.items).toEqual([
      { workspaceId: two, workspaceName: 'Cowork', isGone: false, seconds: 9000, memoryBytes: 700, diskBytes: 5000, packages: 2, packagesBytes: 90 },
      { workspaceId: one, workspaceName: 'Cowork', isGone: false, seconds: 630, memoryBytes: 900, diskBytes: 5000, packages: 2, packagesBytes: 90 },
    ])
    expect(answer).toMatchObject({ more: 0, total: { workspaces: 2, seconds: 9630 } })
    expect((await read(s.P.owner, usage('?period=previous'))).body.items).toEqual([])
    expect((await read(s.P.owner, usage('?period=ever'))).status).toBe(400)
  })

  test('only owners and admins read it, of their own organisation', async () => {
    const [ours, theirs] = [await s.workspace(), await s.workspace({ orgId: s.B, owner: s.P.outsider })]
    await used(ours)
    await used(theirs, {}, {}, s.B)
    for (const who of [s.P.editor, s.P.viewer]) expect((await read(who, usage())).status).toBe(403)
    expect((await read(s.P.outsider, usage())).status).toBe(404)
    expect((await read(null, usage())).status).toBe(401)
    expect((await read(s.P.admin, usage())).body.items.map((i: { workspaceId: string }) => i.workspaceId)).toEqual([ours])
    // A runner speaks for its own workspace alone, whatever it writes: the name of another one is left out, and the use is its own
    expect((await used(ours, { workspaceId: theirs })).body).toEqual({ accepted: 1, rejected: [] })
    const secondsOf = async (ws: string) => (await s.w.t.admin`select sum(seconds)::int as seconds from workspace_container_days where workspace_id = ${ws}`)[0]!.seconds
    expect([await secondsOf(ours), await secondsOf(theirs)]).toEqual([1200, 600])
  })

  test('a workspace that said nothing of use has no line, and one that was deleted keeps its own', async () => {
    const [quiet, gone] = [await s.workspace(), await s.workspace()]
    await used(quiet, { seconds: 0, memoryBytes: 0, diskBytes: 0, packages: 0, packagesBytes: 0 })
    await used(gone)
    await s.w.t.admin`update workspaces set state = 'deleted' where id = ${gone}`
    expect((await read(s.P.owner, usage())).body.items).toMatchObject([{ workspaceId: gone, isGone: true }])
  })

  test('what waited in a workspace counts to its day, and a clock that is wrong to the day it came', async () => {
    const ws = await s.workspace()
    const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)
    const { now } = s.w.clock
    for (const at of [now - 3 * 24 * HOUR, now - 40 * 24 * HOUR, now + 400 * 24 * HOUR]) await used(ws, { seconds: 60 }, { at: new Date(at).toISOString() })
    const rows = (await s.w.t.admin`select day::text as day, seconds::int as seconds from workspace_container_days where workspace_id = ${ws} order by day`) as Array<{ day: string; seconds: number }>
    expect(rows).toEqual([{ day: day(now - 3 * 24 * HOUR), seconds: 60 }, { day: day(now), seconds: 120 }])
  })
})

test('what a person changed in a workspace is in the audit log, with their name when they may open it', async () => {
  const ws = await s.workspace()
  const tell = (data: object, userId?: string) => s.tellEvent(ws, 'containers.changed', data as Record<string, unknown>, userId ? { userId } : {})
  await tell({ change: 'docker_off' }, s.P.editor.userId)
  await tell({ change: 'packages_added', packages: ['jq', 'libvips42'], count: 40 }, s.P.outsider.userId)
  await tell({ change: 'packages_removed', packages: ['jq'] })
  expect((await tell({ change: 'everything' })).body.rejected).toHaveLength(1)
  const rows = (await auditRows(s.w.t.admin, s.A, 'workspace.containers_changed')).filter((r) => r.target_id === ws)
  expect(rows.map((r) => [r.actor_id, r.details])).toMatchObject([
    [s.P.editor.userId, { change: 'docker_off' }],
    [null, { change: 'packages_added', packages: ['jq', 'libvips42'], count: 40 }],
    [null, { change: 'packages_removed', packages: ['jq'], count: 1 }],
  ])
})

test('who turned a database beside a workspace on, changed or emptied it is in the audit log, and nothing that is in it', async () => {
  const ws = await s.workspace()
  const tell = (data: object, userId?: string) => s.tellEvent(ws, 'side_service.changed', data as Record<string, unknown>, userId ? { userId } : {})
  await tell({ service: 'postgres', change: 'on', version: '16' }, s.P.editor.userId)
  await tell({ service: 'postgres', change: 'emptied', version: '16' }, s.P.outsider.userId)
  await tell({ service: 'redis', change: 'off', version: '7' })
  expect((await tell({ service: 'oracle', change: 'on', version: '23' })).body.rejected).toHaveLength(1)
  // a field that this release does not know is left out, and the act stands there without it
  expect((await tell({ service: 'mysql', change: 'on', version: '8.4', password: 'made-up' })).body).toEqual({ accepted: 1, rejected: [] })
  const rows = (await auditRows(s.w.t.admin, s.A, 'workspace.side_service_changed')).filter((r) => r.target_id === ws)
  const from = { runner_event_id: expect.any(String), runner_instance_id: expect.any(String) }
  expect(rows.map((r) => [r.actor_id, r.details])).toEqual([
    [s.P.editor.userId, { ...from, service: 'postgres', change: 'on', version: '16' }],
    [null, { ...from, service: 'postgres', change: 'emptied', version: '16' }],
    [null, { ...from, service: 'redis', change: 'off', version: '7' }],
    [null, { ...from, service: 'mysql', change: 'on', version: '8.4' }],
  ])
})
