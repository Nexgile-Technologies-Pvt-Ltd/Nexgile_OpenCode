/**
 * DOR-7 (#2312): the routes by which people say which tickets give an agent work: who may, what is refused and why, twice at the same time,
 * another organisation, wrong bodies, and what the audit log keeps. Against PostgreSQL and the made-up Jiras.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { TicketStartsDetails, TicketStartsList } from '@nexgile/platform-client'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import type { Answer } from '../../../../test/helpers/two-orgs.ts'
import { add, choicesOf, closed, connect, drain, server } from '../../../trackers/__tests__/trackers-world.ts'
import { set } from '../../../trackers/sync/__tests__/sync-world.ts'
import { A, app, c, capture, change, close, cloud, flag, fresh, open, P, project, settingsPath, shop, T, w } from './world.ts'

setDefaultTimeout(60_000)
beforeAll(() => open('agentset'), 120_000)
afterAll(close)
beforeEach(async () => {
  server.clearFaults()
  await fresh()
})

const LIST = () => `/api/v1/orgs/${A}/ticket-starts`
const list = async (who = P.owner, query = '') => {
  const a = await app.call(who, 'GET', `${LIST()}${query}`)
  expect(a.status).toBe(200)
  return TicketStartsList.parse(a.body)
}
const read = async (id: string) => TicketStartsDetails.parse((await app.call(P.owner, 'GET', settingsPath(id))).body)
const wrong = (a: Answer) => [a.status, a.body.error?.code, a.body.error?.details?.reason ?? a.body.error?.details?.[0]?.path ?? null]
const audits = async () => [...(await w.t.admin`select action, actor_id as by, details from audit_events where org_id = ${A} and action in ('specs.tracker.agent_starts_changed', 'automations.ticket_writing_changed') order by occurred_at, id`)] as Array<{ action: string; by: string; details: Record<string, unknown> }>

describe('switching on', () => {
  test('what is missing is named, one after the other, and nothing is changed; with everything there it is asked whose account it is', async () => {
    const jira = cloud.project('SHOP', 'Web shop')
    const { id } = await add(await connect('cloud'), jira.id)
    await drain(id)
    expect((await read(id)).item).toMatchObject({ kind: 'jira_cloud', key: 'SHOP', name: 'Web shop', project: { id: project, key: 'SHO', name: 'Shop' }, assigned: false, mentioned: false, startedBy: { roles: ['owner', 'admin', 'editor'], people: [] }, repository: null, account: null, missing: 'sync_off', problem: null, version: 0, label: { name: 'build it', on: false, startedBy: null } })
    expect(wrong(await change(id, { assigned: true }))).toEqual([409, 'conflict', 'sync_off'])
    await set(id, { on: true })
    expect(wrong(await change(id, { mentioned: true }))).toEqual([409, 'conflict', 'no_webhook'])
    expect((await list()).items.map((i) => i.missing)).toEqual(['no_webhook'])
    // who may, and the repository, can be chosen before
    expect((await change(id, { startedBy: { roles: ['admin'], people: [P.editor.userId] } })).status).toBe(200)
    expect((await read(id)).item).toMatchObject({ assigned: false, startedBy: { roles: ['admin'], people: [{ userId: P.editor.userId }] }, version: 1 })
  })

  test('it knows its account; off and on again; each change is in the audit log with who did it', async () => {
    const before = (await audits()).length
    const s = await shop({ on: { assigned: true, mentioned: false } })
    expect((await read(s.trackerId)).item).toMatchObject({ assigned: true, mentioned: false, account: 'Nexgile Writer', missing: null, version: 1 })
    expect((await change(s.trackerId, { assigned: false, mentioned: true, repositoryId: T.repos.app.id }, P.admin)).status).toBe(200)
    expect((await read(s.trackerId)).item).toMatchObject({ assigned: false, mentioned: true, repository: { id: T.repos.app.id, fullName: T.repos.app.name }, version: 2 })
    expect((await audits()).slice(before)).toEqual([
      { action: 'specs.tracker.agent_starts_changed', by: P.owner.userId, details: { project_id: project, assigned: true, mentioned: false, roles: ['owner', 'admin', 'editor'], people: 0, repository_id: null } },
      { action: 'specs.tracker.agent_starts_changed', by: P.admin.userId, details: { project_id: project, assigned: false, mentioned: true, roles: ['owner', 'admin', 'editor'], people: 0, repository_id: T.repos.app.id } },
    ])
  })

  test('Jira refuses to say whose account it is, or does not answer: nothing is changed, and it is said', async () => {
    const s = await shop({ on: { assigned: false, mentioned: false } })
    server.fail({ path: '/myself' }, { kind: 'status', status: 403 })
    expect(wrong(await change(s.trackerId, { assigned: true }))).toEqual([409, 'conflict', 'tracker_refused'])
    server.fail({ path: '/myself', times: 100 }, { kind: 'status', status: 503 })
    expect(wrong(await change(s.trackerId, { assigned: true }))).toEqual([409, 'conflict', 'tracker_refused'])
    expect((await read(s.trackerId)).item).toMatchObject({ assigned: false, version: 1 })
    // switching off, and who may, need no answer of Jira
    expect((await change(s.trackerId, { startedBy: { roles: ['owner'], people: [] } })).status).toBe(200)
  })

  test('a tracker whose tickets start with their label only says so', async () => {
    const connection = await connect('gitlab')
    const choices = await app.call(P.owner, 'GET', choicesOf(connection))
    const { id } = await add(connection, choices.body.projects[0].externalId)
    await drain(id)
    expect((await read(id)).item.missing).toBe('not_supported')
    expect(wrong(await change(id, { assigned: true }))).toEqual([409, 'conflict', 'not_supported'])
  })
})

describe('who and what is refused', () => {
  test('every route by role, by a stranger, for another organisation, and without a sign-in', async () => {
    const s = await shop()
    const one = settingsPath(s.trackerId)
    const update = { assigned: false, version: 1 }
    const all = [['GET', LIST(), undefined], ['PATCH', LIST(), { report: false, version: 0 }], ['GET', one, undefined], ['PATCH', one, update]] as const
    const statuses = async (who: typeof P.owner | null) => {
      const out: number[] = []
      for (const [method, path, body] of all) out.push((await app.call(who as never, method, path, body as never)).status)
      return out
    }
    for (const who of [P.editor, P.viewer]) expect(await statuses(who)).toEqual([200, 403, 403, 403])
    expect((await statuses(P.outsider)).every((n) => n === 404 || n === 403)).toBe(true)
    expect((await statuses(null)).every((n) => n === 401)).toBe(true)
    expect((await read(s.trackerId)).item).toMatchObject({ assigned: true, version: 1 })
    // the project of this organisation under the name of another one
    const mixed = `/api/v1/orgs/${c.orgB.id}/ticket-starts/${s.trackerId}`
    expect((await app.call(P.outsider, 'GET', mixed)).status).toBe(404)
    expect((await app.call(P.outsider, 'PATCH', mixed, update)).status).toBe(404)
    expect((await app.call(P.outsider, 'GET', `/api/v1/orgs/${c.orgB.id}/ticket-starts`)).body).toMatchObject({ items: [], total: 0 })
  })

  test('members see the lines of the projects that they see, and may not change them', async () => {
    await shop()
    const twin = await add(await connect('cloud'), cloud.project('HELLO', '').id, closed)
    await drain(twin.id)
    expect((await list()).items.map((i) => i.name)).toEqual(['Hello', 'Web shop'])
    const seen = await list(P.editor)
    expect(seen).toMatchObject({ total: 1, mayChange: false })
    expect(seen.items.map((i) => i.name)).toEqual(['Web shop'])
  })

  test('RPL-9: a project whose system was switched off has no line and is not changed; opened again it is as it was', async () => {
    const s = await shop({ on: { assigned: true, mentioned: false } })
    const before = (await read(s.trackerId)).item
    const turnOn = await switchOff(w.t.admin, A, project)
    try {
      expect(await list()).toMatchObject({ total: 0, items: [] })
      expect((await app.call(P.owner, 'GET', settingsPath(s.trackerId))).status).toBe(404)
      for (const body of [{ mentioned: true }, { assigned: false }]) expect((await app.call(P.owner, 'PATCH', settingsPath(s.trackerId), { ...body, version: before.version })).status).toBe(404)
    } finally {
      await turnOn()
    }
    expect((await read(s.trackerId)).item).toEqual(before)
  })

  test('wrong bodies change nothing', async () => {
    const s = await shop()
    const send = (body: unknown) => app.call(P.owner, 'PATCH', settingsPath(s.trackerId), body as never)
    for (const body of [{}, { version: 1 }, { assigned: 'yes', version: 1 }, { assigned: true }, { assigned: true, version: -1 }, { assigned: true, version: 1, more: 1 }, { startedBy: { roles: ['king'] }, version: 1 }, { startedBy: { roles: [], people: [] }, version: 1 }, { startedBy: { roles: ['viewer'] }, version: 1 }, { repositoryId: 'x', version: 1 }]) {
      expect((await send(body)).status).toBe(400)
    }
    expect(wrong(await send({ repositoryId: T.repos.api.id, version: 1 }))).toEqual([400, 'validation_failed', 'body.repositoryId'])
    expect(wrong(await send({ startedBy: { roles: [], people: [P.outsider.userId] }, version: 1 }))).toEqual([400, 'validation_failed', 'body.startedBy.people.0'])
    expect((await app.call(P.owner, 'PATCH', settingsPath(Bun.randomUUIDv7()), { assigned: true, version: 0 })).status).toBe(404)
    expect((await read(s.trackerId)).item.version).toBe(1)
  })

  test('two at the same time: one is told that somebody else changed it, also for the first time', async () => {
    const s = await shop()
    const both = await Promise.all([1, 2, 3, 4].map(() => app.call(P.owner, 'PATCH', settingsPath(s.trackerId), { mentioned: false, version: 1 })))
    expect(both.map((a) => a.status).sort()).toEqual([200, 409, 409, 409])
    expect(wrong(both.find((a) => a.status === 409)!).slice(0, 2)).toEqual([409, 'version_conflict'])
    const first = await Promise.all([1, 2, 3].map(() => app.call(P.owner, 'PATCH', LIST(), { report: false, version: 0 })))
    expect(first.map((a) => a.status).sort()).toEqual([200, 409, 409])
    expect((await list()).writes).toEqual({ status: true, questions: true, report: false, version: 1 })
    expect((await audits()).at(-1)).toEqual({ action: 'automations.ticket_writing_changed', by: P.owner.userId, details: { status: true, questions: true, report: false } })
  })

  test('with the switch off the four routes are closed', async () => {
    const s = await shop()
    await flag('cloud.ticket_agents', false)
    try {
      for (const [method, path, body] of [['GET', LIST(), undefined], ['PATCH', LIST(), { report: false, version: 0 }], ['GET', settingsPath(s.trackerId), undefined], ['PATCH', settingsPath(s.trackerId), { assigned: false, version: 1 }]] as const) {
        expect(wrong(await app.call(P.owner, method, path, body as never)).slice(0, 2)).toEqual([403, 'feature_disabled'])
      }
    } finally {
      await flag('cloud.ticket_agents', true)
    }
  })
})

describe('the list', () => {
  test('in pages, by name, and found by project, key and Specs project; the label says what its automation says', async () => {
    const jira = [...'CBADE'].map((x) => cloud.project(`KEY${x}`, `Project ${x}`))
    const connection = await connect('cloud')
    for (const [i, p] of jira.entries()) await add(connection, p.id, i === 4 ? closed : project)
    const first = await list(P.owner, '?limit=2')
    expect(first).toMatchObject({ total: 5, mayChange: true })
    const names = [...first.items]
    let cursor = first.nextCursor
    while (cursor) {
      const next = await list(P.owner, `?limit=2&cursor=${encodeURIComponent(cursor)}`)
      names.push(...next.items)
      cursor = next.nextCursor
    }
    expect(names.map((i) => i.name)).toEqual(['Project A', 'Project B', 'Project C', 'Project D', 'Project E'])
    expect((await list(P.owner, '?q=keyb')).items.map((i) => i.name)).toEqual(['Project B'])
    expect((await list(P.owner, '?q=clos')).items.map((i) => i.name)).toEqual(['Project E'])
    expect(await list(P.owner, '?q=%25')).toMatchObject({ items: [], total: 0 })
    expect((await app.call(P.owner, 'GET', `${LIST()}?cursor=nonsense`)).status).toBe(400)

    // the project on which the next page rests is gone when it is asked for
    const [one, two] = first.items
    const old = Buffer.from(one!.trackerId).toString('base64url')
    const after = async (cursor: string) => (await list(P.owner, `?limit=2&cursor=${encodeURIComponent(cursor)}`)).items.map((i) => i.name)
    expect(await after(old)).toEqual(['Project B', 'Project C'])
    await w.t.admin`delete from tracker_projects where id = ${two!.trackerId}`
    expect(await after(first.nextCursor!)).toEqual(['Project C', 'Project D'])
    expect(await after(old)).toEqual(['Project C', 'Project D'])
    expect((await app.call(P.owner, 'GET', `${LIST()}?cursor=${Buffer.from(`${two!.trackerId}`).toString('base64url')}`)).status).toBe(400)
    await add(connection, jira[1]!.id)

    const made = await app.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${project}/automations`, {
      name: 'Build it', trigger: { type: 'work_item_labeled', labels: ['ship it'], startedBy: { roles: ['admin'], people: [P.editor.userId] } }, action: { type: 'cloud_task', prompt: 'Build the item', useTriggerWorkItem: true }, restrictions: { cloudTaskPermissionMode: 'allow-all', mayOpenPullRequests: true },
    })
    expect(made.status).toBe(201)
    const label = (await list(P.owner, '?q=keya')).items[0]!.label
    expect([label.on, label.startedBy?.roles, label.startedBy?.people.map((p) => p.userId)]).toEqual([true, ['admin'], [P.editor.userId]])
    expect(label.name).toBe('ship it')
    expect((await list(P.owner, '?q=clos')).items[0]!.label).toMatchObject({ on: false, startedBy: null })
  })
  test('no answer and no line of the log holds a token', async () => {
    const s = await shop()
    const texts = [(await app.call(P.owner, 'GET', LIST())).text, (await app.call(P.owner, 'GET', settingsPath(s.trackerId))).text, ...capture.lines]
    const { writerTokens } = await import('../../../trackers/send/__tests__/send-world.ts')
    expect(texts.join('\n')).not.toContain(writerTokens.cloud)
  })
})
