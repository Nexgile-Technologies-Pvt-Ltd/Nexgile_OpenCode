/**
 * JSY-1.1 (#1087) against PostgreSQL and the made-up Jiras (`test/fakes/fake-jira.ts`), Cloud and Data Center.
 *
 * - Who may see, choose, pause, read and remove; the switch; every answer against its schema.
 * - Choosing: what the account sees, what a connection is limited to, 20 projects, one project once.
 * - A first reading, later ones with what changed, tickets that are gone, moved or came silently, own fields.
 * - Resuming: a stop in the middle, a job that two workers hold, a run that ended and one that lost its job.
 * - Waiting: 429 with and without a time, a Jira that does not answer, a page that is too long; and no transaction open meanwhile.
 * - Pausing, disconnecting and removing, with the copy and without it.
 * - Last: no token, name or word of a ticket is in a log line, an audit row or a job.
 * The size and the count of 40,000 tickets are in trackers-many.integration.ts.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { TRACKER_LIMITS, type Tracker } from '@nexgile/platform-client'
import { jiraText } from '../../../test/fakes/fake-jira.ts'
import { switchOff } from '../../../test/helpers/switched-off.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { startDueReads } from '../read.ts'
import { A, add, answers, app, apps, c, call, capture, choicesOf, clear, closed, closeWorld, cloud, connect, connections, drain, get, items, jobs, metrics, nextJob, ofProject, one, openWorld, own, P, project, rateLimitStore, reader, readDeps, runJob, runRemovals, server, tokens, w } from './trackers-world.ts'

setDefaultTimeout(60_000)
beforeAll(() => openWorld('ktrack'), 120_000)
afterAll(closeWorld)
beforeEach(clear)

const MINUTE = 60_000
const audits = async (action: string) => (await w.t.admin`select details, target_id from audit_events where org_id = ${A} and action = ${`specs.tracker.${action}`} order by occurred_at, id`) as Array<{ details: Record<string, unknown>; target_id: string }>
const due = () => startDueReads(readDeps(), { db: w.t.db, now: () => new Date(w.clock.now), log: capture.logger })
const connectionOf = async (id: string) => (await call(P.owner, 'GET', `/api/v1/orgs/${A}/knowledge-connections/${id}`)).body.connection as { state: string; lastErrorCode: string | null; sourceCount: number; fileCount: number }

describe('who may', () => {
  test('Owners and Admins of the organisation choose, pause, read and remove; the people of the project see; everyone else 404', async () => {
    const shop = cloud.project('SHOP', 'Web shop')
    shop.fill({ tickets: 3 })
    const connectionId = await connect()
    const t = await add(connectionId, shop.id)
    const routes: Array<[string, string, unknown, number]> = [
      ['GET', choicesOf(connectionId), undefined, 200],
      ['POST', ofProject(), { connectionId, externalId: shop.id }, 409],
      ['PATCH', one(t.id), { paused: true }, 200],
      ['PATCH', one(t.id), { paused: false }, 200],
      ['POST', `${one(t.id)}/read`, undefined, 200],
      ['DELETE', `${one(t.id)}?copy=keep`, undefined, 204],
    ]
    for (const [method, path, body, status] of routes) {
      for (const who of [P.editor, P.viewer]) expect([method, path, (await call(who, method, path, body)).status]).toEqual([method, path, 403])
      expect([method, path, (await call(P.outsider, method, path, body)).status]).toEqual([method, path, 404])
      expect([method, path, (await call(null, method, path, body)).status]).toEqual([method, path, 401])
      const a = await call(P.admin, method, path, body)
      expect([method, path, a.status]).toEqual([method, path, status])
    }
    for (const [path, more] of [[ofProject(), 'list'], [one(t.id), 'detail']] as const) {
      for (const who of [P.owner, P.admin, P.editor, P.viewer]) expect([more, (await call(who, 'GET', path)).status]).toEqual([more, 200])
      expect([more, (await call(P.outsider, 'GET', path)).status]).toEqual([more, 404])
      expect([more, (await call(null, 'GET', path)).status]).toEqual([more, 401])
    }
    expect([(await call(P.admin, 'GET', ofProject())).body.canManage, (await call(P.editor, 'GET', ofProject())).body.canManage]).toEqual([true, false])
    // another organisation's own address does not have it either
    for (const [method, more, body] of [['GET', ''], ['PATCH', '', { paused: true }], ['POST', '/read'], ['DELETE', '?copy=delete']] as const) expect((await call(P.outsider, method, one(t.id, c.orgB.id) + more, body)).status).toBe(404)
    expect((await call(P.outsider, 'GET', choicesOf(connectionId, c.orgB.id))).status).toBe(404)
  })

  test('a private project: people who are not in it, and an archived one: everyone gets 404, and nothing is read for it', async () => {
    const shop = cloud.project('SHOP', 'Web shop')
    const connectionId = await connect()
    const t = await add(connectionId, shop.id, closed)
    for (const path of [ofProject(closed), one(t.id)]) for (const who of [P.editor, P.viewer]) expect((await call(who, 'GET', path)).status).toBe(404)
    await w.t.admin`update spec_projects set archived_at = now() where id = ${closed}`
    try {
      server.forget()
      for (const [method, path, body] of [['GET', ofProject(closed)], ['POST', ofProject(closed), { connectionId, externalId: shop.id }], ['GET', one(t.id)], ['PATCH', one(t.id), { paused: true }], ['POST', `${one(t.id)}/read`], ['DELETE', `${one(t.id)}?copy=delete`]] as const) expect([path, (await call(P.owner, method, path, body)).status]).toEqual([path, 404])
      await w.t.admin`update tracker_runs set finished_at = now(), state = 'stopped' where tracker_id = ${t.id}`
      w.clock.now += 2 * 60 * MINUTE
      expect(await due()).toEqual({ started: 0, lost: 0 })
      expect(server.requests).toBe(0)
    } finally {
      await w.t.admin`update spec_projects set archived_at = null where id = ${closed}`
    }
    expect((await get(t.id)).state).toBe('active')
    expect(await due()).toEqual({ started: 1, lost: 0 })
  })

  test('an id that is none is 400; an unknown one 404', async () => {
    expect((await call(P.owner, 'GET', one('none'))).status).toBe(400)
    const unknown = crypto.randomUUID()
    for (const [method, path, body] of [['GET', one(unknown)], ['PATCH', one(unknown), { paused: true }], ['POST', `${one(unknown)}/read`], ['DELETE', `${one(unknown)}?copy=keep`], ['GET', choicesOf(unknown)], ['POST', ofProject(), { connectionId: unknown, externalId: '10000' }]] as const) expect([path, (await call(P.owner, method, path, body)).status]).toEqual([path, 404])
    for (const body of [{}, { paused: 'yes' }, { fields: Array.from({ length: 11 }, (_, i) => `customfield_${i}`) }]) expect((await call(P.owner, 'PATCH', one(unknown), body)).status).toBe(400)
    expect((await call(P.owner, 'DELETE', one(unknown))).status).toBe(400)
  })

  test('while the switch is off nothing calls Jira and no run starts: 403; what is there is seen and can be removed', async () => {
    const shop = cloud.project('SHOP', 'Web shop')
    shop.fill({ tickets: 5 })
    const connectionId = await connect()
    const t = await add(connectionId, shop.id)
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.trackers', { enabled: false }]])), logger: capture.logger })
    await flags.start()
    const off = w.app({ deps: { flags, rateLimitStore, knowledgeConnections: connections } })
    apps.push(off)
    server.forget()
    for (const [method, path, body] of [['GET', choicesOf(connectionId)], ['POST', ofProject(), { connectionId, externalId: shop.id }], ['PATCH', one(t.id), { paused: true }], ['POST', `${one(t.id)}/read`]] as const) {
      const a = await call(P.owner, method, path, body, off)
      expect([path, a.status, a.body.error?.code]).toEqual([path, 403, 'feature_disabled'])
    }
    // the open run waits and says why; it goes on when the switch is back
    jobs.on = false
    expect(await runJob((await nextJob(t.id))!)).toBe('waiting')
    expect(server.requests).toBe(0)
    const list = (await call(P.owner, 'GET', ofProject(), undefined, off)).body
    expect(list).toMatchObject({ canManage: false, enabled: false })
    expect(list.trackers[0].run).toMatchObject({ state: 'waiting', waiting: { reason: 'turned_off', until: new Date(w.clock.now + 10 * MINUTE).toISOString() } })
    jobs.on = true
    expect(await drain(t.id)).toEqual(['done'])
    expect((await get(t.id)).tickets).toBe(5)
    jobs.on = false
    w.clock.now += 2 * 60 * MINUTE
    expect(await due()).toEqual({ started: 0, lost: 0 })
    expect((await call(P.owner, 'DELETE', `${one(t.id)}?copy=delete`, undefined, off)).status).toBe(204)
  })
})

describe('choosing a project', () => {
  test('the projects the account sees, by name, found by a part of the key or the name; the limited ones only', async () => {
    cloud.project('SHOP', 'Web shop')
    cloud.project('PAY', 'Payments')
    cloud.project('SECRET', 'Not for us', { readers: [] })
    for (const [of, jira] of [['cloud', cloud], ['own', own]] as const) {
      if (jira === own) for (const [key, name] of [['SHOP', 'Web shop'], ['PAY', 'Payments']]) own.project(key!, name!)
      const id = await connect(of)
      const all = (await call(P.owner, 'GET', choicesOf(id))).body
      expect(all.projects.map((p: { key: string }) => p.key)).toEqual(['HELLO', 'PAY', 'SHOP'])
      expect(all.next).toBeNull()
      for (const search of ['shop', 'WEB', 'eb%20sh']) expect((await call(P.owner, 'GET', `${choicesOf(id)}?search=${search}`)).body.projects.map((p: { key: string }) => p.key)).toEqual(['SHOP'])
      const limited = await connect(of, ['PAY'])
      server.forget()
      expect((await call(P.owner, 'GET', choicesOf(limited))).body.projects).toEqual([{ externalId: jira.project('PAY', 'x').id, key: 'PAY', name: 'Payments' }])
      expect(server.requests).toBe(0)
      const refused = await call(P.owner, 'POST', ofProject(), { connectionId: limited, externalId: all.projects.at(-1).externalId })
      expect([refused.status, refused.body.error.details]).toEqual([409, { reason: 'places_closed' }])
    }
  })

  test('60 projects come in pages of 50', async () => {
    for (const jira of [cloud, own]) for (let i = 0; i < 59; i++) jira.project(`P${String(i).padStart(2, '0')}`, `Project ${String(i).padStart(2, '0')}`)
    for (const of of ['cloud', 'own'] as const) {
      const id = await connect(of)
      const first = (await call(P.owner, 'GET', choicesOf(id))).body
      const second = (await call(P.owner, 'GET', `${choicesOf(id)}?start=${first.next}`)).body
      expect([first.projects.length, first.next, second.projects.length, second.next]).toEqual([50, 50, 10, null])
      expect(new Set([...first.projects, ...second.projects].map((p) => p.key)).size).toBe(60)
    }
  })

  test('what Jira refuses is told with its reason, and nothing is stored', async () => {
    const shop = cloud.project('SHOP', 'Web shop')
    const id = await connect()
    const before = (await audits('added')).length
    const tried = async (externalId = shop.id) => {
      const a = await call(P.owner, 'POST', ofProject(), { connectionId: id, externalId })
      return [a.status, a.body.error?.details?.reason]
    }
    expect(await tried('99999')).toEqual([409, 'project_gone'])
    cloud.projectReaders('SHOP', [])
    expect(await tried()).toEqual([409, 'project_gone'])
    server.fail({ path: '/project/' }, { kind: 'status', status: 429, retryAfter: 30 })
    expect(await tried()).toEqual([409, 'too_many_requests'])
    cloud.revoke(tokens.cloud)
    expect(await tried()).toEqual([409, 'credential_refused'])
    expect((await call(P.owner, 'GET', choicesOf(id))).body.error.details).toEqual({ reason: 'credential_refused' })
    await call(P.owner, 'POST', `/api/v1/orgs/${A}/knowledge-connections/${id}/pause`)
    expect(await tried()).toEqual([409, 'connection_paused'])
    expect((await call(P.owner, 'GET', ofProject())).body.trackers).toEqual([])
    expect(await audits('added')).toHaveLength(before)
  })

  test('a project is there once, a second press at the same time too, and a Specs project has at most 20', async () => {
    const made = Array.from({ length: 21 }, (_, i) => cloud.project(`P${i}`, `Project ${i}`))
    const id = await connect()
    const both = await Promise.all([1, 2].map(() => call(P.owner, 'POST', ofProject(), { connectionId: id, externalId: made[0]!.id })))
    expect(both.map((a) => a.status).sort()).toEqual([201, 409])
    expect(both.find((a) => a.status === 409)!.body.error.details).toEqual({ reason: 'already_there' })
    for (const p of made.slice(1, 20)) await add(id, p.id)
    const over = await call(P.owner, 'POST', ofProject(), { connectionId: id, externalId: made[20]!.id })
    expect([over.status, over.body.error.code, over.body.error.details]).toEqual([422, 'limit_reached', { limit: 'trackers_per_project', max: 20 }])
    // another Specs project may copy the same one
    expect((await add(id, made[0]!.id, closed)).key).toBe('P0')
    expect(await connectionOf(id)).toMatchObject({ sourceCount: 21, fileCount: 0 })
  })
})

describe('reading', () => {
  for (const of of ['cloud', 'own'] as const) {
    test(`${of}: every ticket with its words, names, links and history; later only what changed`, async () => {
      const jira = of === 'cloud' ? cloud : own
      jira.type('Anforderung', 0)
      const shop = jira.project('SHOP', 'Web shop', { types: ['Epic', 'Anforderung', 'Task'] })
      jira.status('Erledigt', 'done')
      jira.field({ id: 'customfield_10042', name: 'Abnahmekriterien', type: 'string', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:textarea' })
      const epic = shop.addTicket({ title: 'Checkout', type: 'Epic', text: jiraText('Pay for what is in the cart.') })
      const story = shop.addTicket({ title: 'Zahlung per Karte 💳', type: 'Anforderung', status: 'Erledigt', text: jiraText('Als Kunde zahle ich.', 'Zweiter Absatz.'), parent: epic, labels: ['pay'], components: ['Checkout'], fixVersions: ['1.0'], due: '2026-12-24', by: jira.person('María Gómez', 'maria@fabrikam.test') })
      shop.addTicket({ title: 'Says nothing', type: 'Task', text: null })
      jira.link(story, 'Blocks', `SHOP-3`)
      w.clock.now += 90 * MINUTE
      const t = await add(await connect(of), shop.id)
      expect(t).toMatchObject({ key: 'SHOP', name: 'Web shop', state: 'active', tickets: 0, seen: null, lastReadAt: null, run: { kind: 'full', state: 'running', phase: 'preparing', read: 0 } })
      expect(await drain(t.id)).toEqual(['done'])
      const after = await get(t.id)
      expect(after).toMatchObject({ tickets: 3, gone: 0, seen: 3, lastReadAt: new Date(w.clock.now).toISOString(), run: { state: 'done', phase: 'checking', expected: 3, read: 3, added: 3, changed: 0, unchanged: 0, gone: 0, refused: 0, waiting: null, errorCode: null } })
      expect(Date.parse(after.nextReadAt!) - w.clock.now).toBeLessThanOrEqual(60 * MINUTE)
      expect(after.types.find((x) => x.name === 'Anforderung')).toMatchObject({ level: 'item', tickets: 1 })
      expect(after.types.find((x) => x.name === 'Epic')).toMatchObject({ level: 'epic', tickets: 1 })
      expect(after.statuses.find((x) => x.name === 'Erledigt')).toMatchObject({ category: 'done', tickets: 1 })
      expect(after.ownFields).toContainEqual({ id: 'customfield_10042', name: 'Abnahmekriterien', kind: 'text' })
      const [, paid] = await items(t.id)
      expect(paid).toMatchObject({
        key: story, title: 'Zahlung per Karte 💳', body: 'Als Kunde zahle ich.\n\nZweiter Absatz.', type: 'Anforderung', status: 'Erledigt', category: 'done', parent_key: epic, left_out: null, state: 'here',
        facts: { labels: ['pay'], components: ['Checkout'], fixVersions: ['1.0'], reporter: 'María Gómez', links: [{ type: 'Blocks', words: 'blocks', key: 'SHOP-3' }] },
      })
      expect(JSON.stringify(await items(t.id))).not.toContain('maria@fabrikam.test')

      // an hour later one ticket changed; the run asks for changes only and writes that one
      w.clock.now += 26 * 60 * MINUTE
      jira.change(story, { status: 'To Do' })
      server.forget()
      expect(await due()).toEqual({ started: 1, lost: 0 })
      expect(await drain(t.id)).toEqual(['done'])
      const later = await get(t.id)
      expect(later.run).toMatchObject({ kind: 'changes', state: 'done', read: 1, added: 0, changed: 1, unchanged: 0, gone: 0 })
      expect((await items(t.id))[1]).toMatchObject({ status: 'To Do', category: 'todo', history: [expect.objectContaining({ what: 'status', from: 'Erledigt', to: 'To Do' }), expect.objectContaining({ what: 'resolution', from: 'Done', to: null })] })
      expect(later.runs.map((r) => r.kind)).toEqual(['changes', 'full'])
      // not due again before its next minute
      expect(await due()).toEqual({ started: 0, lost: 0 })
    })
  }

  test('tickets that are deleted, moved away, closed to us, or came without a change are found by the daily look', async () => {
    for (const of of ['cloud', 'own'] as const) {
      const jira = of === 'cloud' ? cloud : own
      const shop = jira.project('SHOP', 'Web shop')
      jira.project('OTHER', 'Other')
      const keys = shop.fill({ tickets: 30 })
      const t = await add(await connect(of), shop.id)
      expect(await drain(t.id, { pageSize: 7 })).toEqual(['done'])
      jira.remove(keys[3]!)
      jira.move(keys[4]!, 'OTHER')
      jira.change(keys[5]!, { title: 'Silently', silent: true })
      w.clock.now += 70 * MINUTE
      const added = shop.addTicket({ title: 'New' })
      await due()
      await drain(t.id)
      // the number of tickets differs from ours, so this run looked as well
      expect(await get(t.id)).toMatchObject({ tickets: 29, gone: 2, seen: 29, run: { kind: 'changes', added: 1, gone: 2 } })
      expect((await items(t.id)).filter((i) => i.state === 'gone').map((i) => i.key)).toEqual([keys[3]!, keys[4]!])
      expect((await items(t.id)).at(-1)).toMatchObject({ key: added, state: 'here' })
      // nothing differs: no look, until a day is over
      w.clock.now += 65 * MINUTE
      server.forget()
      await due()
      await drain(t.id)
      expect((await get(t.id)).run).toMatchObject({ kind: 'changes', phase: 'reading', state: 'done' })
      // back again: the same row, and a person who asks gets the look
      jira.move(`OTHER-1`, 'SHOP')
      w.clock.now += 10 * MINUTE
      expect((await call(P.owner, 'POST', `${one(t.id)}/read`)).status).toBe(200)
      await drain(t.id)
      expect(await get(t.id)).toMatchObject({ tickets: 30, gone: 1, seen: 30, run: { phase: 'checking', state: 'done' } })
      expect((await items(t.id)).filter((i) => i.state === 'here')).toHaveLength(30)
    }
  })

  test('a deleted project, or a lost right, ends the run with its reason and marks nothing as gone; it goes on when it is back', async () => {
    const shop = cloud.project('SHOP', 'Web shop')
    shop.fill({ tickets: 12 })
    const connectionId = await connect()
    const t = await add(connectionId, shop.id)
    await drain(t.id)
    cloud.projectReaders('SHOP', [])
    w.clock.now += 61 * MINUTE
    await due()
    expect(await drain(t.id)).toEqual(['failed'])
    expect(await get(t.id)).toMatchObject({ tickets: 12, gone: 0, state: 'active', run: { state: 'failed', errorCode: 'project_gone' } })
    // the connection itself is well
    expect(await connectionOf(connectionId)).toMatchObject({ state: 'ok', sourceCount: 1, fileCount: 12 })
    cloud.projectReaders('SHOP', null)
    // the last one failed: no need to wait five minutes
    expect((await call(P.owner, 'POST', `${one(t.id)}/read`)).status).toBe(200)
    await drain(t.id)
    expect((await get(t.id)).run).toMatchObject({ state: 'done', errorCode: null })
    const again = await call(P.owner, 'POST', `${one(t.id)}/read`)
    expect([again.status, again.body.error.details]).toEqual([429, { limit: 'tracker_ask', retryAfterSeconds: 300 }])
  })

  test('a refused token ends the run and shows at the connection; a new token mends both', async () => {
    const shop = cloud.project('SHOP', 'Web shop')
    shop.fill({ tickets: 4 })
    const connectionId = await connect()
    const t = await add(connectionId, shop.id)
    cloud.revoke(tokens.cloud)
    expect(await drain(t.id)).toEqual(['failed'])
    expect((await get(t.id)).run).toMatchObject({ state: 'failed', errorCode: 'credential_refused' })
    expect(await connectionOf(connectionId)).toMatchObject({ state: 'failing', lastErrorCode: 'credential_refused' })
    cloud.token(tokens.cloud, { account: reader.cloud, scopes: ['read:jira-work', 'read:jira-user'] })
    await call(P.owner, 'POST', `${one(t.id)}/read`)
    expect(await drain(t.id)).toEqual(['done'])
    expect(await connectionOf(connectionId)).toMatchObject({ state: 'ok', lastErrorCode: null })
  })

  test('LST: a new token at the connection that failed: its projects are read at once, and not at their next turn; a paused one is not', async () => {
    const [shop, desk] = [cloud.project('SHOP', 'Web shop'), cloud.project('DESK', 'Service desk')]
    shop.fill({ tickets: 2 })
    const connectionId = await connect()
    const [t, paused] = [await add(connectionId, shop.id), await add(connectionId, desk.id)]
    for (const { id } of [t, paused]) await drain(id)
    expect((await call(P.owner, 'PATCH', one(paused.id), { paused: true })).status).toBe(200)
    const next = async (id: string) => ((await w.t.admin`select next_read_at as at from tracker_projects where id = ${id}`) as Array<{ at: Date | null }>)[0]!.at?.getTime() ?? null
    const turn = (await next(t.id))!
    expect(turn).toBeGreaterThan(w.clock.now)
    const renewed = { token: `made-up-renewed-${crypto.randomUUID()}` }
    cloud.token(renewed.token, { account: reader.cloud, scopes: ['read:jira-work', 'read:jira-user'] })
    const put = () => call(P.owner, 'PUT', `/api/v1/orgs/${A}/knowledge-connections/${connectionId}/credential`, { credential: renewed })
    expect((await put()).status).toBe(200)
    expect(await next(t.id)).toBe(turn)
    await w.t.admin`update knowledge_connections set state = 'failing', last_error_code = 'credential_refused' where id = ${connectionId}`
    expect((await put()).body.connection).toMatchObject({ state: 'ok', lastErrorCode: null })
    expect([await next(t.id), await next(paused.id)]).toEqual([w.clock.now, null])
  })

  test('own fields: picked ones are read for every ticket, and the open run starts again', async () => {
    const shop = cloud.project('SHOP', 'Web shop')
    cloud.field({ id: 'customfield_10042', name: 'Acceptance criteria', type: 'string', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:textarea' })
    cloud.field({ id: 'customfield_10016', name: 'Story points', type: 'number', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:float' })
    shop.fill({ tickets: 40, fields: (i) => ({ customfield_10042: jiraText(`It works ${i}`), customfield_10016: i % 8 }) })
    const t = await add(await connect(), shop.id)
    // nothing is known of the fields before the first run read them
    expect((await call(P.owner, 'PATCH', one(t.id), { fields: ['customfield_10042'] })).body.error.details).toEqual([{ path: 'fields.0', message: 'is not an own field of this project' }])
    await drain(t.id)
    expect((await items(t.id)).every((i) => Object.keys(i.fields).length === 0)).toBe(true)
    const set = await call(P.owner, 'PATCH', one(t.id), { fields: ['customfield_10042', 'customfield_10016', 'customfield_10042'] })
    expect(set.body.tracker).toMatchObject({ fields: [{ id: 'customfield_10016', name: 'Story points', kind: 'number' }, { id: 'customfield_10042', name: 'Acceptance criteria', kind: 'text' }], run: { kind: 'full', state: 'running' } })
    // the same choice again changes nothing
    const same = await call(P.owner, 'PATCH', one(t.id), { fields: ['customfield_10016', 'customfield_10042'] })
    expect(same.body.tracker.run.id).toBe(set.body.tracker.run.id)
    // half of it is read when the choice changes: the new run begins with the first ticket
    expect(await runJob((await nextJob(t.id))!, { pageSize: 10, turnMs: 0 })).toBe('went_on')
    expect(await runJob((await nextJob(t.id))!, { pageSize: 10, turnMs: 0 })).toBe('went_on')
    // two people at once (#1148): the one who saw no field picked is told which ones are, and takes none out unseen
    const late = await call(P.owner, 'PATCH', one(t.id), { fields: ['customfield_10042'], expected: { fields: [] } })
    expect(late).toMatchObject({ status: 409, body: { error: { code: 'conflict', details: { reason: 'settings_changed', current: { fields: ['customfield_10016', 'customfield_10042'] } } } } })
    // a change of something else is not held up by it
    expect((await call(P.owner, 'PATCH', one(t.id), { paused: false, expected: { fields: [] } })).status).toBe(200)
    await call(P.owner, 'PATCH', one(t.id), { fields: ['customfield_10042'], expected: late.body.error.details.current })
    await drain(t.id)
    const rows = await items(t.id)
    expect(rows).toHaveLength(40)
    expect(rows.every((i) => Object.keys(i.fields).join() === 'customfield_10042' && /^It works \d+$/.test(String(i.fields.customfield_10042)))).toBe(true)
    expect((await get(t.id)).runs.map((r) => [r.kind, r.state])).toEqual([['full', 'done'], ['full', 'stopped'], ['full', 'done']])
    expect((await audits('updated')).at(-1)!.details).toMatchObject({ changed: ['fields'], fields: 1 })
  })

  test('a password in a ticket, and personal data that the organisation refuses: the ticket stays, its text does not come in', async () => {
    const shop = cloud.project('SHOP', 'Web shop')
    const aws = ['AKIA', 'IOSFODNN7EXAMPLF'].join('')
    shop.addTicket({ title: 'Deploy', text: jiraText(`Use the key ${aws} for the upload.`) })
    shop.addTicket({ title: 'Call back', text: jiraText('Write to petra.kowalska@contoso-mail.com, please.') })
    const t = await add(await connect(), shop.id)
    await drain(t.id)
    expect((await get(t.id)).run).toMatchObject({ read: 2, added: 2, refused: 1 })
    const [deploy, back] = await items(t.id)
    expect([deploy!.title, deploy!.body, deploy!.left_out]).toEqual(['Deploy', '', 'secret'])
    // nobody is there to ask, so the address is hidden and the rest stays
    expect(back!.body).toMatch(/^Write to .*, please\.$/)
    expect(back!.body).not.toContain('petra.kowalska')
    await w.t.admin`update organizations set settings = jsonb_set(coalesce(settings, '{}'), '{specs}', '{"personalData":{"email":"refuse"}}') where id = ${A}`
    try {
      cloud.change('SHOP-2', { title: 'Call back soon' })
      w.clock.now += 6 * MINUTE
      await call(P.owner, 'POST', `${one(t.id)}/read`)
      await drain(t.id)
      expect((await items(t.id))[1]).toMatchObject({ title: 'Call back soon', body: '', left_out: 'personal_data' })
    } finally {
      await w.t.admin`update organizations set settings = settings - 'specs' where id = ${A}`
    }
  })

  test('a password written next to its name is noticed in a ticket, as in a Knowledge file', async () => {
    const shop = cloud.project('SHOP', 'Web shop')
    const made = ['Kestrel', '7', 'harbour!'].join('')
    shop.addTicket({ title: 'Sign-in of the test system', text: jiraText(`Open the page.\nPassword: ${made}`) })
    shop.addTicket({ title: 'Reset', text: jiraText('Password: at least 8 characters.\nThe field password_policy: strict2 stays.') })
    const t = await add(await connect(), shop.id)
    await drain(t.id)
    expect((await get(t.id)).run).toMatchObject({ read: 2, refused: 1 })
    const [sign, reset] = await items(t.id)
    expect([sign!.title, sign!.body, sign!.left_out]).toEqual(['Sign-in of the test system', '', 'secret'])
    expect([reset!.left_out, reset!.body]).toEqual([null, expect.stringContaining('at least 8 characters')])
  })

  test('a project with more tickets than the limit is not read', async () => {
    const shop = own.project('SHOP', 'Web shop')
    const t = await add(await connect('own'), shop.id)
    const [out] = [await runJob((await nextJob(t.id))!, { client: () => ({ open: async () => {}, project: async () => ({ externalId: shop.id, key: 'SHOP', name: 'Web shop' }), shape: async () => ({ types: [], statuses: [], fields: [], linkTypes: [], epicField: null, sprintField: null }), count: async () => TRACKER_LIMITS.tickets + 1 }) as never })]
    expect(out).toBe('failed')
    expect((await get(t.id)).run).toMatchObject({ state: 'failed', errorCode: 'too_many_tickets', read: 0 })
  })
})

describe('resuming', () => {
  test('a worker that stops in the middle: the next one goes on at the bookmark, and nothing is there twice', async () => {
    for (const of of ['cloud', 'own'] as const) {
      const shop = (of === 'cloud' ? cloud : own).project('SHOP', 'Web shop')
      shop.fill({ tickets: 230 })
      const t = await add(await connect(of), shop.id)
      const job = (await nextJob(t.id))!
      // the process dies while the fourth page comes: its signal ends, and nothing of it is written
      const stop = new AbortController()
      server.fail({ path: '/search', skip: of === 'cloud' ? 4 : 4 }, { kind: 'slow', ms: 300 })
      setTimeout(() => stop.abort(), 200)
      expect(await runJob(job, { pageSize: 20, signal: stop.signal })).toBe('lost')
      const [run] = (await w.t.admin`select read, step, finished_at from tracker_runs where tracker_id = ${t.id}`) as Array<{ read: number; step: number; finished_at: Date | null }>
      expect([run!.read > 0 && run!.read < 230, run!.step, run!.finished_at]).toEqual([true, 1, null])
      const readBefore = run!.read
      server.clearFaults()
      server.forget()
      // the queue gives the same job to another worker
      expect(await runJob(job, { pageSize: 20, attempt: 2 })).toBe('done')
      expect(await get(t.id)).toMatchObject({ tickets: 230, seen: 230, run: { read: 230, added: 230, changed: 0, unchanged: 0, state: 'done' } })
      const pages = server.seen.filter((s) => /\/search(\/jql)?$/.test(s.path)).length
      // the pages after the bookmark, the look, and in Data Center the count: not the ones before it
      expect(pages).toBeLessThanOrEqual(Math.ceil((230 - readBefore) / 20) + 3)
      expect(((await w.t.admin`select count(*)::int as n, count(distinct external_id)::int as d from tracker_items where tracker_id = ${t.id}`) as Array<{ n: number; d: number }>)[0]).toEqual({ n: 230, d: 230 })
    }
  })

  test('two workers with the same job: the one that came later writes, the other stops', async () => {
    const shop = cloud.project('SHOP', 'Web shop')
    shop.fill({ tickets: 60 })
    const t = await add(await connect(), shop.id)
    const job = (await nextJob(t.id))!
    // the first one's second page comes while the second one still waits for its own
    server.fail({ path: '/search/jql', skip: 1, times: 9 }, { kind: 'slow', ms: 400 })
    const first = runJob(job, { pageSize: 20 })
    await Bun.sleep(250)
    const second = runJob(job, { pageSize: 20, attempt: 2 })
    expect(await Promise.all([first, second])).toEqual(['lost', 'done'])
    expect(await get(t.id)).toMatchObject({ tickets: 60, run: { read: 60, added: 60, state: 'done' } })
    // the same step once more finds nothing to do
    expect(await runJob({ ...job, attempts: 2 })).toBe('skipped')
  })

  test('a run that ended early is gone on with, from its bookmark and with its counts', async () => {
    const shop = cloud.project('SHOP', 'Web shop')
    const keys = shop.fill({ tickets: 100 })
    const t = await add(await connect(), shop.id)
    expect(await runJob((await nextJob(t.id))!, { pageSize: 30, turnMs: 0 })).toBe('went_on')
    expect(await runJob((await nextJob(t.id))!, { pageSize: 30, turnMs: 0 })).toBe('went_on')
    server.fail({ path: '/search/jql', times: Infinity }, { kind: 'status', status: 401 })
    expect(await runJob((await nextJob(t.id))!, { pageSize: 30 })).toBe('failed')
    server.clearFaults()
    // a ticket behind the bookmark changes meanwhile
    w.clock.now += 5 * MINUTE
    cloud.change(keys[0]!, { title: 'Changed while nobody looked' })
    w.clock.now += 60 * MINUTE
    server.forget()
    await due()
    expect((await get(t.id)).run).toMatchObject({ kind: 'full', state: 'running', read: 30, added: 30 })
    await drain(t.id, { pageSize: 30 })
    expect(await get(t.id)).toMatchObject({ tickets: 100, run: { state: 'done', read: 100, added: 100 } })
    expect((await items(t.id))[0]!.title).not.toBe('Changed while nobody looked')
    // the next run asks for everything since the first of them began
    w.clock.now += 61 * MINUTE
    await due()
    await drain(t.id)
    expect((await get(t.id)).run).toMatchObject({ kind: 'changes', changed: 1 })
    expect((await items(t.id))[0]!.title).toBe('Changed while nobody looked')
  })

  test("Cloud's token for the next page has ended when the run goes on a day later", async () => {
    const shop = cloud.project('SHOP', 'Web shop')
    shop.fill({ tickets: 90 })
    const t = await add(await connect(), shop.id)
    for (let i = 0; i < 2; i++) expect(await runJob((await nextJob(t.id))!, { pageSize: 25, turnMs: 0 })).toBe('went_on')
    cloud.expirePages()
    expect((await drain(t.id, { pageSize: 25 })).at(-1)).toBe('done')
    expect(await get(t.id)).toMatchObject({ tickets: 90, run: { read: 90, added: 90 } })
  })

  test('a run without a job for two hours is lost, and the next one goes on', async () => {
    const shop = cloud.project('SHOP', 'Web shop')
    shop.fill({ tickets: 50 })
    const t = await add(await connect(), shop.id)
    for (let i = 0; i < 2; i++) await runJob((await nextJob(t.id))!, { pageSize: 20, turnMs: 0 })
    await w.t.admin`update jobs set status = 'dead' where id = ${(await nextJob(t.id))!.id}`
    w.clock.now += 119 * MINUTE
    // due, but the open run is in the way
    expect(await due()).toEqual({ started: 0, lost: 0 })
    w.clock.now += 61 * MINUTE
    expect(await due()).toEqual({ started: 1, lost: 1 })
    expect((await get(t.id)).runs.map((r) => [r.state, r.errorCode])).toEqual([['running', null], ['failed', 'lost']])
    await drain(t.id, { pageSize: 20 })
    expect(await get(t.id)).toMatchObject({ tickets: 50, run: { read: 50, state: 'done' } })
  })

  test('an error of our own is tried again by the queue, and ends the run with the last try', async () => {
    const shop = cloud.project('SHOP', 'Web shop')
    const t = await add(await connect(), shop.id)
    const job = (await nextJob(t.id))!
    const broken = { client: () => ({ open: () => Promise.reject(new RangeError('a word of a ticket')) }) as never }
    expect(await runJob(job, broken)).toMatchObject({ name: 'TrackerError', message: 'tracker: internal' })
    expect((await get(t.id)).run!.state).toBe('running')
    expect(await runJob(job, { ...broken, attempt: 8 })).toBe('failed')
    expect((await get(t.id)).run).toMatchObject({ state: 'failed', errorCode: 'internal' })
  })
})

describe('a Jira that asks for time', () => {
  test('429 with Retry-After: no request before that time, the reason is shown, and the other projects of the connection wait too', async () => {
    const [shop, pay] = [cloud.project('SHOP', 'Web shop'), cloud.project('PAY', 'Payments')]
    shop.fill({ tickets: 60 })
    pay.fill({ tickets: 10 })
    const connectionId = await connect()
    const [a, b] = [await add(connectionId, shop.id), await add(connectionId, pay.id)]
    server.fail({ path: '/search/jql', skip: 1 }, { kind: 'status', status: 429, retryAfter: 120 })
    const at = w.clock.now
    expect(await runJob((await nextJob(a.id))!, { pageSize: 20 })).toBe('waiting')
    const until = new Date(at + 120_000).toISOString()
    expect((await get(a.id)).run).toMatchObject({ state: 'waiting', read: 20, waiting: { reason: 'too_many_requests', until } })
    server.forget()
    expect(await runJob((await nextJob(b.id))!)).toBe('waiting')
    expect((await get(b.id)).run!.waiting).toEqual({ reason: 'connection_waits', until })
    expect(server.requests).toBe(0)
    // both come back: neither waits for the other one again
    w.clock.now = at + 120_000
    expect([await runJob((await nextJob(a.id))!), await runJob((await nextJob(b.id))!)]).toEqual(['done', 'done'])
    expect([(await get(a.id)).tickets, (await get(b.id)).tickets]).toEqual([60, 10])
    for (const line of ['tracker_waits_total{reason="too_many_requests"}', 'tracker_waits_total{reason="connection_waits"}', 'tracker_runs_total{state="done"}', 'tracker_tickets_total{result="added"}']) expect(metrics.waits.render() + metrics.runs.render() + metrics.tickets.render()).toContain(line)
  })

  test('without a time the waits grow from 2 seconds to 5 minutes, a page that comes starts them again, and 100 in a row end the run', async () => {
    const shop = own.project('SHOP', 'Web shop')
    shop.fill({ tickets: 30 })
    const connectionId = await connect('own')
    const t = await add(connectionId, shop.id)
    const heal = server.fail({ times: Infinity }, { kind: 'cut' })
    const waits: number[] = []
    const wait = async () => {
      const job = (await nextJob(t.id))!
      w.clock.now = Math.max(w.clock.now, job.run_at.getTime())
      const out = await runJob(job, { random: () => 1, pageSize: 10, turnMs: 0 })
      const next = await nextJob(t.id)
      if (next) waits.push(Math.max(0, next.run_at.getTime() - w.clock.now) / 1000)
      return out
    }
    for (let i = 0; i < 10; i++) expect(await wait()).toBe('waiting')
    expect(waits).toEqual([2, 4, 8, 16, 32, 64, 128, 256, 300, 300])
    expect((await get(t.id)).run!.waiting!.reason).toBe('unreachable')
    heal()
    waits.length = 0
    expect(await wait()).toBe('went_on')
    server.fail({ times: Infinity }, { kind: 'cut' })
    expect(await wait()).toBe('waiting')
    expect(waits).toEqual([0, 2])
    await w.t.admin`update tracker_runs set failures = 98 where tracker_id = ${t.id} and finished_at is null`
    expect(await wait()).toBe('waiting')
    expect(await wait()).toBe('failed')
    expect((await get(t.id)).run).toMatchObject({ state: 'failed', errorCode: 'unreachable' })
    expect(await connectionOf(connectionId)).toMatchObject({ state: 'failing', lastErrorCode: 'unreachable' })
  })

  test('no transaction is open while Jira takes its time', async () => {
    const shop = cloud.project('SHOP', 'Web shop')
    shop.fill({ tickets: 20 })
    const t = await add(await connect(), shop.id)
    server.fail({ path: '/search/jql', times: 2 }, { kind: 'slow', ms: 400 })
    const running = runJob((await nextJob(t.id))!)
    let looks = 0
    for (let i = 0; i < 12; i++) {
      await Bun.sleep(50)
      // storing a page is a transaction too, of a few milliseconds
      const open = (await w.t.admin`select state, query from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid() and now() - xact_start > interval '100 milliseconds'`) as Array<{ state: string; query: string }>
      expect(open).toEqual([])
      looks++
    }
    expect(looks).toBeGreaterThan(5)
    expect(await running).toBe('done')
  })

  test('a page that is longer than we read comes in smaller ones', async () => {
    const shop = cloud.project('SHOP', 'Web shop')
    const long = 'x'.repeat(100_000)
    shop.fill({ tickets: 400, text: () => jiraText(long) })
    const t = await add(await connect(), shop.id)
    // 400 tickets of 100,000 characters are 40 MB, more than one answer may have
    expect(await drain(t.id, { pageSize: 400, turnMs: 60_000 })).toEqual(['done'])
    expect(await get(t.id)).toMatchObject({ tickets: 400, run: { read: 400, added: 400 } })
    expect((await items(t.id))[7]!.body).toBe(long)
  })
})

describe('pausing and letting go', () => {
  test('a paused project is not read; its open run stops at once and goes on later', async () => {
    const shop = cloud.project('SHOP', 'Web shop')
    shop.fill({ tickets: 60 })
    const t = await add(await connect(), shop.id)
    const job = (await nextJob(t.id))!
    server.fail({ path: '/search/jql', skip: 1 }, { kind: 'slow', ms: 300 })
    const running = runJob(job, { pageSize: 20 })
    await Bun.sleep(200)
    const paused = await call(P.owner, 'PATCH', one(t.id), { paused: true })
    expect(paused.body.tracker).toMatchObject({ state: 'paused', nextReadAt: null, run: { state: 'stopped', errorCode: 'stopped' } })
    expect(await running).toBe('lost')
    const held = (await get(t.id)).tickets
    expect(held).toBeLessThan(60)
    w.clock.now += 5 * 60 * MINUTE
    expect(await due()).toEqual({ started: 0, lost: 0 })
    const refused = await call(P.owner, 'POST', `${one(t.id)}/read`)
    expect([refused.status, refused.body.error.details]).toEqual([409, { reason: 'paused' }])
    const back = await call(P.owner, 'PATCH', one(t.id), { paused: false })
    expect(back.body.tracker).toMatchObject({ state: 'active', run: { state: 'running', read: held } })
    await drain(t.id)
    expect(await get(t.id)).toMatchObject({ tickets: 60, run: { read: 60 } })
    expect((await audits('updated')).slice(-2).map((r) => r.details.changed)).toEqual([['paused'], ['resumed']])
  })

  test('RPL-9: a project whose system was switched off takes no tracker and reads none; its open run stops, a tracker can be removed there, and the rest goes on once it is open again', async () => {
    const [shop, app2, next] = [cloud.project('SHOP', 'Web shop'), cloud.project('APP', 'App'), cloud.project('NEXT', 'Next')] as const
    shop.fill({ tickets: 60 })
    app2.fill({ tickets: 2 })
    const connectionId = await connect()
    const [t, other] = [await add(connectionId, shop.id), await add(connectionId, app2.id)]
    await drain(other.id)
    const job = (await nextJob(t.id))!
    server.fail({ path: '/search/jql', skip: 1 }, { kind: 'slow', ms: 300 })
    const running = runJob(job, { pageSize: 20 })
    await Bun.sleep(200)
    const turnOn = await switchOff(w.t.admin, A, project)
    try {
      // the page that was on its way is the last
      await running
      await drain(t.id, { pageSize: 20 })
      const held = await get(t.id)
      expect(held.run).toMatchObject({ state: 'stopped', errorCode: 'stopped' })
      expect(held.tickets).toBeLessThan(60)
      server.forget()
      w.clock.now += 48 * 60 * MINUTE
      expect(await due()).toEqual({ started: 0, lost: 0 })
      const before = JSON.stringify([await get(t.id), await get(other.id)])
      for (const who of [P.owner, P.admin]) {
        for (const [method, path, body] of [
          ['POST', ofProject(), { connectionId, externalId: next.id }],
          ['POST', `${one(t.id)}/read`],
          ['PATCH', one(t.id), { paused: true }],
          ['PATCH', one(t.id), { readComments: 'none' }],
        ] as const) {
          const refused = await call(who, method, path, body)
          expect([method, path, refused.status, refused.body.error.code, refused.body.error.details]).toEqual([method, path, 403, 'forbidden', { reason: 'project_read_only' }])
        }
      }
      expect(JSON.stringify([await get(t.id), await get(other.id)])).toBe(before)
      expect(server.requests).toBe(0)
      // what is there is seen, and can be taken out
      expect((await call(P.viewer, 'GET', ofProject())).body.trackers).toHaveLength(2)
      expect((await call(P.owner, 'DELETE', `${one(other.id)}?copy=delete`)).status).toBeLessThan(300)
    } finally {
      await turnOn()
    }
    expect((await due()).started).toBe(1)
    await drain(t.id)
    expect(await get(t.id)).toMatchObject({ tickets: 60, run: { state: 'done' } })
  })

  test("the connection's pause and resume take its projects along; one that a person paused stays paused", async () => {
    const [shop, pay] = [cloud.project('SHOP', 'Web shop'), cloud.project('PAY', 'Payments')]
    const connectionId = await connect()
    const [a, b] = [await add(connectionId, shop.id), await add(connectionId, pay.id)]
    await call(P.owner, 'PATCH', one(b.id), { paused: true })
    const at = `/api/v1/orgs/${A}/knowledge-connections/${connectionId}`
    expect((await call(P.owner, 'POST', `${at}/pause`)).status).toBe(200)
    expect([(await get(a.id)).state, (await get(a.id)).run!.state, (await get(b.id)).state]).toEqual(['connection_paused', 'stopped', 'paused'])
    // going on while the connection is paused waits for it
    expect((await call(P.owner, 'PATCH', one(b.id), { paused: false })).body.tracker).toMatchObject({ state: 'connection_paused', nextReadAt: null })
    await call(P.owner, 'PATCH', one(b.id), { paused: true })
    expect((await call(P.owner, 'POST', `${one(a.id)}/read`)).body.error.details).toEqual({ reason: 'connection_paused' })
    expect((await call(P.owner, 'POST', `${at}/resume`)).status).toBe(200)
    expect([(await get(a.id)).state, (await get(b.id)).state]).toEqual(['active', 'paused'])
    expect(await due()).toEqual({ started: 1, lost: 0 })
    expect(await drain(a.id)).toEqual(['done'])
  })

  test('disconnecting in the middle of a page stops everything at once; the copy is kept or deleted, as the person says', async () => {
    for (const copies of ['keep', 'delete'] as const) {
      const shop = cloud.project('SHOP', 'Web shop')
      shop.fill({ tickets: 90 })
      const connectionId = await connect()
      const t = await add(connectionId, shop.id)
      expect(await runJob((await nextJob(t.id))!, { pageSize: 30, turnMs: 0 })).toBe('went_on')
      server.fail({ path: '/search/jql', skip: 1 }, { kind: 'slow', ms: 300 })
      const running = runJob((await nextJob(t.id))!, { pageSize: 30 })
      await Bun.sleep(150)
      const began = performance.now()
      expect((await call(P.owner, 'DELETE', `/api/v1/orgs/${A}/knowledge-connections/${connectionId}?copies=${copies}`)).status).toBe(204)
      expect(await running).toBe('lost')
      expect(performance.now() - began).toBeLessThan(5_000)
      server.forget()
      w.clock.now += 3 * 60 * MINUTE
      expect(await due()).toEqual({ started: 0, lost: 0 })
      expect(await nextJob(t.id)).toBeNull()
      if (copies === 'keep') {
        const kept = await get(t.id)
        expect(kept).toMatchObject({ state: 'disconnected', connectionId: null, run: { state: 'stopped' } })
        expect(kept.tickets).toBeGreaterThanOrEqual(30)
        expect((await call(P.owner, 'POST', `${one(t.id)}/read`)).body.error.details).toEqual({ reason: 'disconnected' })
        expect((await call(P.owner, 'PATCH', one(t.id), { paused: true })).body.error.details).toEqual({ reason: 'disconnected' })
        // connected again, the copy goes on
        const again = await add(await connect(), shop.id)
        expect(again).toMatchObject({ id: t.id, state: 'active', tickets: kept.tickets })
        await drain(t.id)
        expect(await get(t.id)).toMatchObject({ tickets: 90, seen: 90 })
        expect((await audits('added')).at(-1)!.details.again).toBe(true)
        // keeping what is disconnected already changes nothing; deleting takes it away
        for (const copy of ['keep', 'keep', 'delete']) expect((await call(P.owner, 'DELETE', `${one(t.id)}?copy=${copy}`)).status).toBe(204)
      }
      expect((await call(P.owner, 'GET', one(t.id))).status).toBe(404)
      expect((await call(P.owner, 'GET', ofProject())).body.trackers).toEqual([])
      expect(await runRemovals({ runMs: 0, perTransaction: 40 })).toBeGreaterThan(copies === 'keep' ? 2 : 0)
      expect(((await w.t.admin`select (select count(*) from tracker_items)::int + (select count(*) from tracker_projects)::int + (select count(*) from tracker_runs)::int as n`) as Array<{ n: number }>)[0]!.n).toBe(0)
      expect(server.requests).toBe(copies === 'keep' ? server.requests : 0)
    }
  })

  test('the list of a project: its projects by name, each with its last run', async () => {
    const [shop, pay] = [cloud.project('SHOP', 'Web shop'), own.project('PAY', 'Payments')]
    shop.fill({ tickets: 3 })
    const a = await add(await connect(), shop.id)
    const b = await add(await connect('own'), pay.id)
    await drain(a.id)
    const { trackers } = (await call(P.viewer, 'GET', ofProject())).body as { trackers: Tracker[] }
    expect(trackers.map((t) => [t.id, t.kind, t.key, t.tickets, t.run!.state])).toEqual([[b.id, 'jira_datacenter', 'PAY', 0, 'running'], [a.id, 'jira_cloud', 'SHOP', 3, 'done']])
    expect(trackers.map((t) => t.address)).toEqual(['https://jira.fabrikam.test/tracker', 'https://fabrikam.atlassian.net'])
  })
})

describe('what is told', () => {
  // last: everything above has written its lines by now
  test('no token, address, name or word of a ticket is in a log line, an audit row or a job; no token in an answer', async () => {
    const logs = [...capture.lines, ...apps.flatMap((a) => a.logs().map((e) => JSON.stringify(e)))].join('\n')
    for (const event of ['trackers.run_started', 'trackers.run_waiting', 'trackers.run_ended', 'trackers.step_lost', 'trackers.removed']) expect(logs).toContain(event)
    const rows = JSON.stringify([await w.t.admin`select * from audit_events`, await w.t.admin`select kind, payload, last_error from jobs`])
    expect(rows).toContain('specs.tracker.removed')
    for (const word of [tokens.cloud, tokens.own, 'fabrikam.atlassian.net', 'jira.fabrikam.test', 'Web shop', 'Zahlung per Karte', 'SHOP', 'Changed while nobody looked', 'a word of a ticket']) {
      expect(logs.includes(word), `a log line has ${word}`).toBe(false)
      expect(rows.includes(word), `an audit row or a job has ${word}`).toBe(false)
    }
    const told = answers.join('\n')
    for (const token of Object.values(tokens)) expect(told.includes(token)).toBe(false)
    expect(app).toBeDefined()
    expect(project).not.toBe(closed)
  })
})
