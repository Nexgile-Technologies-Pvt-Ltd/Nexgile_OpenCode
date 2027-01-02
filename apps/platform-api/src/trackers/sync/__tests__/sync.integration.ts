/**
 * JSY-2.1 (#1090) against PostgreSQL and the made-up Jiras (`test/fakes/fake-jira.ts`): changes of tickets come into work
 * items.
 *
 * - The pairs: which link makes one, when it ends, and what a ticket that is gone does.
 * - Each field with its owner, the history, and who may change what: the page, the API, MCP and the bulk change get the same
 *   sentence.
 * - Without a webhook a change is there after five minutes; after a week without Jira everything is the same again.
 * - The settings: who sees and changes them, what people and priorities mean, the kill switch, off and on again.
 * - Last: no name of Jira is in a log line or an audit row.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import { jiraText } from '../../../../test/fakes/fake-jira.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { A, add, app, apps, call, capture, clear, closed, closeWorld, cloud, connect, connections, drain, items, one, openWorld, own, P, project, rateLimitStore, server, w } from '../../__tests__/trackers-world.ts'
import { ALL, applyDeps, changes, clearItems, history, item, itemPath, link, minute, patch, read, set, settings, settleAll, syncing, syncPath, untilRead } from './sync-world.ts'
import { createApplyHandler } from '../apply.ts'

setDefaultTimeout(60_000)
beforeAll(() => openWorld('ksync'), 120_000)
afterAll(closeWorld)
beforeEach(async () => {
  await clear()
  await clearItems()
})

const SITE = 'https://fabrikam.atlassian.net'
const at = (key: string) => `${SITE}/browse/${key}`

/** A Jira project with tickets, copied and kept in step. */
async function shop(tickets = 3) {
  const p = cloud.project('SHOP', 'Web shop')
  const keys = Array.from({ length: tickets }, (_, i) => p.addTicket({ title: `Ticket ${i + 1}` }))
  const t = await add(await connect(), p.id)
  await drain(t.id)
  return { id: t.id, p, keys }
}
async function on(id: string, body: Parameters<typeof set>[1] = {}): Promise<void> {
  await set(id, { on: true, ...body })
  await drain(id)
  await settleAll()
}

describe('pairs', () => {
  test('a link by the address makes the pair, when the sync is on and later; the item gets what Jira sets', async () => {
    const { id, keys, p } = await shop()
    const first = await item({ title: 'Mine', priority: 'high', status: 'in_progress' }, at(keys[0]!))
    expect((await read(first)).ticket).toBeUndefined()
    await on(id)
    const now = await read(first)
    expect(now).toMatchObject({ title: 'Ticket 1', status: 'backlog', priority: 'medium', ticket: { kind: 'jira', key: keys[0], url: at(keys[0]!), there: true, sets: ['status', 'assignee', 'title', 'priority', 'dueDate'], problems: [] } })
    // what was here before is in the history
    expect(await history(first, 'tracker')).toEqual([`title: "Mine" > "Ticket 1" (${keys[0]})`, `status: "in_progress" > "backlog" (${keys[0]})`, `priority: "high" > "medium" (${keys[0]})`])

    const second = await item({}, `${at(keys[1]!.toLowerCase())}?focusedId=3#comments`)
    await settleAll()
    expect(await read(second)).toMatchObject({ title: 'Ticket 2', ticket: { key: keys[1] } })
    // a ticket that is not copied yet: with the next reading
    const third = await item({}, at('SHOP-4'))
    await settleAll()
    expect((await read(third)).ticket).toBeUndefined()
    p.addTicket({ title: 'New there' })
    await untilRead(id)
    expect(await read(third)).toMatchObject({ title: 'New there', ticket: { key: 'SHOP-4' } })
    expect((await settings(id)).pairs).toEqual({ all: 3, gone: 0, problems: 0 })
  })

  test('one ticket has one item, the first; one item has one ticket, its first link; other addresses make none', async () => {
    const { id, keys } = await shop()
    const [a, b] = [await item({}, at(keys[0]!)), await item({ title: 'Also mine' }, at(keys[0]!))]
    await link(a, at(keys[1]!))
    const other = await item({ title: 'Elsewhere' }, 'https://other.atlassian.net/browse/SHOP-3')
    const page = await item({ title: 'A list' }, `${SITE}/browse/`)
    await on(id)
    expect((await read(a)).ticket?.key).toBe(keys[0]!)
    for (const key of [b, other, page]) expect((await read(key)).ticket).toBeUndefined()
    // the ticket is free again when the first item lets it go, and that item takes its other link
    const gone = (await read(a)).links.find((l) => l.kind === 'external' && l.ref.url === at(keys[0]!))
    expect((await call(P.owner, 'DELETE', `${itemPath(a)}/links/${gone!.id}`)).status).toBeLessThan(300)
    expect((await read(a)).ticket).toBeUndefined()
    await settleAll()
    expect([(await read(a)).ticket?.key, (await read(b)).ticket?.key]).toEqual([keys[1], keys[0]])
    expect((await read(b)).title).toBe('Ticket 1')
  })

  test('PAS-2: work that was done before the project was planned here names its ticket and is kept in step with none, until somebody works on it again', async () => {
    const { id, keys, p } = await shop()
    const past = await item({ title: 'Done long ago', status: 'done' }, at(keys[0]!))
    await w.t.admin`update work_items set from_past = true where id = ${(await read(past)).id}`
    await on(id, { on: true })
    p.addTicket({ title: 'New there' })
    await untilRead(id)
    expect(await read(past)).toMatchObject({ title: 'Done long ago', status: 'done', fromPast: true })
    expect((await read(past)).ticket).toBeUndefined()
    expect((await settings(id)).pairs).toEqual({ all: 0, gone: 0, problems: 0 })
    // the ticket is free for an item of today
    const today = await item({ title: 'Today' }, at(keys[0]!))
    await settleAll()
    expect((await read(today)).ticket?.key).toBe(keys[0]!)
    // opened again it is work of today, and is kept in step as any other
    const again = await item({ title: 'Once more', status: 'done' }, at(keys[1]!))
    await w.t.admin`update work_items set from_past = true where id = ${(await read(again)).id}`
    expect((await patch(again, { status: 'in_progress' })).status).toBe(200)
    await untilRead(id)
    expect(await read(again)).toMatchObject({ title: 'Ticket 2', ticket: { key: keys[1] } })
  })

  test('from one Jira to another: once the ticket of the old one is unlinked, the item follows the new one, also when the old one is off or disconnected', async () => {
    const { id, keys } = await shop(2)
    const p = own.project('NEW', 'New shop')
    const now = [p.addTicket({ title: 'Now here 1' }), p.addTicket({ title: 'Now here 2' })]
    const next = await add(await connect('own'), p.id)
    await drain(next.id)
    const made = [await item({}, at(keys[0]!)), await item({}, at(keys[1]!))]
    await on(id)
    await on(next.id)
    for (const [i, key] of made.entries()) await link(key, `https://jira.fabrikam.test/tracker/browse/${now[i]}`)
    await settleAll()
    expect(await Promise.all(made.map(async (key) => (await read(key)).ticket?.key))).toEqual(keys)
    const unlink = async (key: string, url: string) => {
      const old = (await read(key)).links.find((l) => l.kind === 'external' && l.ref.url === url)
      expect((await call(P.owner, 'DELETE', `${itemPath(key)}/links/${old!.id}`)).status).toBeLessThan(300)
      await settleAll()
    }
    await set(id, { on: false })
    await unlink(made[0]!, at(keys[0]!))
    expect(await read(made[0]!)).toMatchObject({ title: 'Now here 1', ticket: { key: now[0], there: true } })
    expect((await call(P.owner, 'DELETE', `${one(id)}?copy=keep`)).status).toBeLessThan(300)
    await unlink(made[1]!, at(keys[1]!))
    expect(await read(made[1]!)).toMatchObject({ title: 'Now here 2', ticket: { key: now[1], there: true } })
  })

  test('a ticket that is deleted or moved: the pair says so, nothing changes by itself, the fields are free; it can come back', async () => {
    const { id, keys } = await shop()
    cloud.project('ELSE', 'Else')
    const [a, b] = [await item({}, at(keys[0]!)), await item({}, at(keys[1]!))]
    await on(id)
    const before = [await read(a), await read(b)]
    w.clock.now += 61 * 60_000
    cloud.remove(keys[0]!)
    cloud.move(keys[1]!, 'ELSE')
    await minute(id)
    for (const [i, key] of [a, b].entries()) {
      const now = await read(key)
      expect(now.ticket).toMatchObject({ there: false, sets: [], problems: [] })
      expect({ ...now, ticket: null, updatedAt: null }).toEqual({ ...before[i]!, ticket: null, updatedAt: null } as never)
      expect((await patch(key, { title: 'Mine again', status: 'done' })).status).toBe(200)
    }
    expect((await settings(id)).pairs).toEqual({ all: 2, gone: 2, problems: 0 })
    // back under a new number: the same ticket, and Jira's value counts again
    cloud.move('ELSE-1', 'SHOP')
    await untilRead(id)
    expect(await read(b)).toMatchObject({ title: 'Ticket 2', status: 'backlog', ticket: { key: 'SHOP-4', there: true } })
  })

  test('an item that is canceled, deleted or in an archived project', async () => {
    const { id, keys } = await shop()
    const canceled = await item({}, at(keys[0]!))
    expect((await call(P.owner, 'POST', `${itemPath(canceled)}/cancel`, {})).status).toBe(200)
    const kept = await item({}, at(keys[1]!))
    await on(id)
    expect((await read(canceled)).ticket).toBeUndefined()
    await w.t.admin`update spec_projects set archived_at = now() where id = ${project}`
    cloud.change(keys[1]!, { title: 'Changed meanwhile' })
    w.clock.now += 3_600_000
    await minute(id)
    await w.t.admin`update spec_projects set archived_at = null where id = ${project}`
    expect((await read(kept)).title).toBe('Ticket 2')
    // RPL-9: and nothing comes into a project whose system was switched off
    const turnOn = await switchOff(w.t.admin, A, project)
    w.clock.now += 3_600_000
    await minute(id)
    expect((await read(kept)).title).toBe('Ticket 2')
    await turnOn()
    await untilRead(id)
    expect((await read(kept)).title).toBe('Changed meanwhile')
    await w.t.admin`delete from work_items where id = ${(await read(kept)).id}`
    expect((await settings(id)).pairs.all).toBe(0)
  })
})

describe('fields', () => {
  test('every field that Jira sets, one change after the other, each once in the history', async () => {
    cloud.status('In Review', 'indeterminate')
    cloud.status('Blocked', 'indeterminate')
    const mia = cloud.person('Mia at Jira', 'mia@fabrikam.test')
    const { id, keys } = await shop(1)
    const [ticket] = keys as [string]
    const [phase] = (await w.t.admin`
      insert into spec_project_phases (id, org_id, project_id, name, position, created_at, updated_at) values (${Bun.randomUUIDv7()}, ${A}, ${project}, 'Sprint 7', 1, now(), now()) returning id`) as Array<{ id: string }>
    const key = await item({ title: 'Ticket 1', status: 'backlog', priority: 'medium' }, at(ticket))
    await on(id, { owners: ALL })
    expect(await history(key, 'tracker')).toEqual([])

    const steps: Array<[Parameters<typeof cloud.change>[1], Record<string, unknown>, string[]]> = [
      [{ status: 'In Review' }, { status: 'in_review' }, ['status: "backlog" > "in_review"']],
      [{ status: 'Blocked' }, { status: 'blocked', blockedReason: `Blocked in Jira (${ticket}).` }, ['status: "in_review" > "blocked"', `blockedReason: null > "Blocked in Jira (${ticket})."`]],
      [{ title: 'Pay later' }, { title: 'Pay later', status: 'blocked' }, ['title: "Ticket 1" > "Pay later"']],
      [{ status: 'Done' }, { status: 'done', blockedReason: null }, ['status: "blocked" > "done"', `blockedReason: "Blocked in Jira (${ticket})." > null`]],
      [{ status: 'Done', resolution: "Won't Do" }, { status: 'canceled' }, ['status: "done" > "canceled"']],
      [{ status: 'Done', resolution: 'Done' }, { status: 'done' }, ['status: "canceled" > "done"']],
      [{ priority: 'Highest' }, { priority: 'urgent' }, ['priority: "medium" > "urgent"']],
      [{ due: '2027-01-31' }, { dueDate: '2027-01-31' }, ['dueDate: null > "2027-01-31"']],
      [{ due: null }, { dueDate: null }, ['dueDate: "2027-01-31" > null']],
      [{ labels: ['Shop', 'law'] }, { labels: [expect.objectContaining({ name: 'law' }), expect.objectContaining({ name: 'Shop' })] }, ['labels: [] > ["Shop","law"]']],
      [{ sprints: [{ name: 'Sprint 7' }] }, { phaseId: phase!.id }, [`phase: null > {"id":"${phase!.id}","name":"Sprint 7"}`]],
      [{ text: jiraText('Pay in 30 days.') }, { description: expect.objectContaining({ purpose: 'Pay in 30 days.' }) }, ['purpose: null > null']],
      [{ assignee: mia }, { assigneeId: null, ticket: expect.objectContaining({ problems: [{ field: 'assignee', code: 'person_unknown', value: 'Mia at Jira' }] }) }, []],
    ]
    for (const [change, now, told] of steps) {
      const before = await history(key, 'tracker')
      w.clock.now += 1_000
      cloud.change(ticket, change)
      await untilRead(id)
      expect(await read(key)).toMatchObject(now)
      expect((await history(key, 'tracker')).slice(before.length)).toEqual(told.map((line) => `${line} (${ticket})`))
    }
    // the person is named: the item is theirs without a change in Jira
    await set(id, { people: [{ accountId: mia.accountId, userId: P.editor.userId }] })
    await settleAll()
    expect(await read(key)).toMatchObject({ assigneeId: P.editor.userId, ticket: { problems: [] } })
    expect((await settings(id)).people).toEqual([{ accountId: mia.accountId, name: 'Mia at Jira', tickets: 1, ticket: expect.any(String), user: { userId: P.editor.userId, displayName: expect.any(String) } }])
    // the account may not edit items any more
    await w.t.admin`update spec_project_members set role = 'viewer' where project_id = ${project} and user_id = ${P.editor.userId}`
    try {
      cloud.change(ticket, { title: 'Pay later again' })
      await untilRead(id)
      expect(await read(key)).toMatchObject({ title: 'Pay later again', assigneeId: null, ticket: { problems: [{ field: 'assignee', code: 'person_no_access' }] } })
      expect((await settings(id)).pairs.problems).toBe(1)
    } finally {
      await w.t.admin`update spec_project_members set role = 'editor' where project_id = ${project} and user_id = ${P.editor.userId}`
    }
    // tried again with each reading, though the ticket is the same
    await untilRead(id)
    expect((await read(key)).assigneeId).toBe(P.editor.userId)
  })

  test('a resolution that says it was dropped cancels the item, and one that is taken back restores it; the mapping decides', async () => {
    const { id, keys } = await shop(2)
    const [a, b] = [await item({ status: 'in_progress' }, at(keys[0]!)), await item({}, at(keys[1]!))]
    await on(id)
    cloud.change(keys[0]!, { status: 'Done', resolution: "Won't Do" })
    await untilRead(id)
    expect(await read(a)).toMatchObject({ status: 'canceled' })
    cloud.change(keys[0]!, { status: 'In Progress' })
    await untilRead(id)
    expect((await read(a)).status).toBe('in_progress')
    // "To Do" means Ready from now on
    const v = (await call(P.owner, 'GET', `${one(id)}/mapping`)).body.mapping
    const statuses = v.statuses.map((s: { id: string; name: string; to: string }) => ({ id: s.id, name: s.name, to: s.name === 'To Do' ? 'ready' : s.to }))
    const kept = await call(P.owner, 'PUT', `${one(id)}/mapping`, { mapping: { types: v.types.map(({ id, name, to }: Record<string, string>) => ({ id, name, to })), statuses, resolutions: [], fields: v.fields, notChangedSince: null, groupBy: v.groupBy } })
    expect(kept.status).toBe(200)
    await settleAll()
    expect((await read(b)).status).toBe('ready')
  })

  test('another meaning of a status, kept while the tickets are being applied, counts for every one of them, and for a new ticket (#2506)', async () => {
    const { id, p, keys } = await shop(3)
    const mine = await Promise.all(keys.map((k) => item({}, at(k))))
    await on(id, { newTickets: { on: true, types: [], labels: [] } })
    const v = (await call(P.owner, 'GET', `${one(id)}/mapping`)).body.mapping
    const keep = async (to: string) => {
      const statuses = v.statuses.map((s: { id: string; name: string; to: string }) => ({ id: s.id, name: s.name, to: s.name === 'To Do' ? to : s.to }))
      const kept = await call(P.owner, 'PUT', `${one(id)}/mapping`, { mapping: { types: v.types.map(({ id, name, to }: Record<string, string>) => ({ id, name, to })), statuses, resolutions: [], fields: v.fields, notChangedSince: null, groupBy: v.groupBy } })
      expect(kept.status).toBe(200)
    }
    /** One turn; the other meaning is kept just before its second transaction of this name. */
    const turn = async (name: string, to: string) => {
      let times = 0
      const db = Object.assign(Object.create(w.t.db) as typeof w.t.db, {
        async withOrg(...[orgId, work, options]: Parameters<typeof w.t.db.withOrg>) {
          if (options?.name === name && ++times === (name === 'trackers.apply' ? 2 : 1)) await keep(to)
          return w.t.db.withOrg(orgId, work, options)
        },
      })
      const ctx = { orgId: A, db, log: capture.logger, signal: new AbortController().signal, now: () => new Date(w.clock.now), attempt: 1, maxAttempts: 8 }
      const done = await createApplyHandler(applyDeps())({ trackerId: id }, ctx)
      expect(times).toBeGreaterThan(0)
      await settleAll()
      return done
    }
    await w.t.admin`update tracker_links set seen = null where tracker_id = ${id}`
    const { more } = await turn('trackers.apply', 'ready')
    expect(await Promise.all(mine.map(async (key) => (await read(key)).status))).toEqual(['ready', 'ready', 'ready'])
    expect(more).toBe(true)

    p.addTicket({ title: 'Brand new' })
    await w.t.admin`update jobs set status = 'done' where org_id = ${A} and status = 'queued'`
    syncing.on = false
    await untilRead(id)
    syncing.on = true
    await turn('trackers.make_item', 'blocked')
    const made = (await w.t.admin`select status from work_items where org_id = ${A} and title = 'Brand new'`) as Array<{ status: string }>
    expect(made).toEqual([{ status: 'blocked' }])
  })

  test('a priority with a name that says nothing: its problem, then what a person says of it', async () => {
    const { id, keys } = await shop(1)
    const key = await item({ priority: 'high' }, at(keys[0]!))
    cloud.change(keys[0]!, { priority: 'P2' })
    await on(id)
    expect(await read(key)).toMatchObject({ priority: 'high', ticket: { problems: [{ field: 'priority', code: 'priority_unknown', value: 'P2' }] } })
    expect((await settings(id)).priorities).toEqual([{ name: 'P2', tickets: 1, to: null, decided: false }])
    expect((await set(id, { priorities: [{ name: ' p2 ', to: 'low' }] })).priorities).toEqual([{ name: 'P2', tickets: 1, to: 'low', decided: true }])
    await settleAll()
    expect(await read(key)).toMatchObject({ priority: 'low', ticket: { problems: [] } })
  })

  test('a field that Jira sets is read-only with one sentence: for the page, for a bulk change and for a person who takes the item; every other field is free', async () => {
    const { id, keys } = await shop(1)
    const [ticket] = keys as [string]
    const key = await item({}, at(ticket))
    await on(id)
    const sentence = { code: 'set_in_tracker', message: `Jira sets this field. Change it in ${ticket}.` }
    for (const [body, fields] of [[{ status: 'done' }, ['status']], [{ title: 'Mine' }, ['title']], [{ priority: 'low', dueDate: '2027-01-01' }, ['priority', 'dueDate']], [{ assigneeId: P.admin.userId }, ['assignee']], [{ status: 'in_progress' }, ['status']]] as const) {
      const a = await patch(key, body)
      expect([a.status, a.body.error]).toEqual([409, { ...sentence, requestId: expect.any(String), details: { fields: [...fields], key: ticket, url: at(ticket), tracker: 'jira' } }] as never)
    }
    expect((await call(P.owner, 'POST', `${itemPath(key)}/cancel`, {})).body.error).toMatchObject(sentence)
    const bulk = await call(P.owner, 'PATCH', `/api/v1/orgs/${A}/spec-projects/${project}/work-items/bulk`, { items: [{ key, version: (await read(key)).version }], set: { priority: 'low' } })
    expect(JSON.stringify(bulk.body)).toContain(sentence.message)
    // the same value is no change, and the rest is the item's own
    expect((await patch(key, { status: 'backlog', labels: ['mine'], description: { purpose: 'Ours' }, startDate: '2026-12-01' })).status).toBe(200)
    expect(await read(key)).toMatchObject({ title: 'Ticket 1', labels: [{ name: 'mine' }], description: { purpose: 'Ours' }, startDate: '2026-12-01' })
    // Jira gives the field back
    await set(id, { owners: { priority: 'none' } })
    expect((await patch(key, { priority: 'low' })).status).toBe(200)
    await untilRead(id)
    expect((await read(key)).priority).toBe('low')
  })
})

describe('the news', () => {
  test('without a webhook a change is here within five minutes, and applied once however often it is read', async () => {
    const { id, keys } = await shop(2)
    const key = await item({}, at(keys[0]!))
    await on(id)
    await untilRead(id)
    for (let i = 0; i < 3; i++) {
      cloud.change(keys[0]!, { title: `Change ${i}` })
      expect(await untilRead(id)).toBeLessThanOrEqual(5)
      expect((await read(key)).title).toBe(`Change ${i}`)
    }
    const told = await history(key, 'tracker')
    const { version } = await read(key)
    for (let i = 0; i < 3; i++) await untilRead(id)
    expect(await history(key, 'tracker')).toEqual(told)
    expect((await read(key)).version).toBe(version)
  })

  test('a week without Jira: afterwards everything is the same again, nothing twice', async () => {
    const { id, p, keys } = await shop(20)
    const mine = await Promise.all(keys.map((k) => item({}, at(k))))
    await on(id)
    const before = changes.get({ result: 'changed' })
    server.fail({ times: Number.POSITIVE_INFINITY }, { kind: 'status', status: 503 })
    for (let day = 0; day < 7; day++) {
      w.clock.now += 86_400_000
      cloud.change(keys[day]!, { title: `Changed on day ${day}`, status: day % 2 ? 'Done' : 'In Progress' })
      cloud.change(keys[10]!, { title: `Often ${day}` })
      if (day === 3) cloud.remove(keys[11]!)
      if (day === 4) p.addTicket({ title: 'New' })
      await minute(id)
    }
    expect(changes.get({ result: 'changed' })).toBe(before)
    server.clearFaults()
    w.clock.now += 3_600_000
    // nobody's sign-in lasts that long
    for (const who of [P.owner, P.admin, P.editor, P.viewer, P.outsider]) Object.assign(who, await app.signIn(who.email))
    await minute(id)
    await untilRead(id)
    const copy = new Map((await items(id)).map((t) => [t.key, t]))
    for (const [i, key] of mine.entries()) {
      const now = await read(key)
      if (i === 11) expect(now.ticket?.there).toBe(false)
      else expect([now.title, now.ticket?.there]).toEqual([copy.get(keys[i]!)!.title, true])
    }
    expect((await read(mine[10]!)).title).toBe('Often 6')
    expect(await history(mine[10]!, 'tracker')).toEqual([`title: "Mine" > "Ticket 11" (SHOP-11)`, `priority: "none" > "medium" (SHOP-11)`, `title: "Ticket 11" > "Often 6" (SHOP-11)`])
    expect((await settings(id)).pairs).toEqual({ all: 20, gone: 1, problems: 0 })
  }, 120_000)
})

describe('the settings', () => {
  test('who sees the project sees them, Owners and Admins of the organisation change them, nobody else learns of them', async () => {
    const { id, keys } = await shop(1)
    await item({}, at(keys[0]!))
    await on(id)
    expect(await settings(id, P.viewer)).toMatchObject({ on: true, canManage: false, enabled: true, canMakeWebhook: true, webhook: null, tracker: { id, key: 'SHOP', state: 'active', kind: 'jira_cloud' } })
    for (const who of [P.editor, P.viewer]) expect((await call(who, 'PATCH', syncPath(id), { on: false })).status).toBe(403)
    expect((await call(P.admin, 'PATCH', syncPath(id), { on: false })).status).toBe(200)
    for (const [method, path, body] of [['GET', syncPath(id), undefined], ['PATCH', syncPath(id), { on: true }], ['POST', `${syncPath(id)}/webhook`, { by: 'person' }], ['DELETE', `${syncPath(id)}/webhook`, undefined]] as const) {
      expect((await call(P.outsider, method, path, body)).status).toBe(404)
      expect((await call(null, method, path, body)).status).toBe(401)
    }
    // a private project whose Admin of the organisation is not in it
    const hidden = await add(await connect(), cloud.project('HID', 'Hidden').id, closed)
    expect((await call(P.editor, 'GET', syncPath(hidden.id))).status).toBe(404)
    await w.t.admin`update spec_projects set archived_at = now() where id = ${closed}`
    expect((await call(P.owner, 'PATCH', syncPath(hidden.id), { on: true })).status).toBe(404)
    await w.t.admin`update spec_projects set archived_at = null where id = ${closed}`
  })

  test('what they refuse', async () => {
    const mia = cloud.person('Mia at Jira', 'mia@fabrikam.test')
    const { id, p } = await shop(1)
    p.addTicket({ title: 'Hers', assignee: mia })
    await on(id)
    await drain(id)
    const refused = async (body: unknown) => {
      const a = await call(P.owner, 'PATCH', syncPath(id), body)
      return [a.status, a.body.error.details?.[0]?.path ?? a.body.error.code]
    }
    expect(await refused({})).toEqual([400, expect.any(String)])
    // a sprint of Jira is never set from here (JSY-2.2 sends the others)
    expect(await refused({ owners: { phase: 'nexgile' } })).toEqual([400, 'body.owners.phase'])
    expect(await refused({ statuses: [{ from: 'done', to: '1' }] })).toEqual([400, 'statuses.0.to'])
    expect(await refused({ newTickets: { on: true, types: ['1'], labels: [] } })).toEqual([400, 'newTickets.types.0'])
    expect(await refused({ owners: { colour: 'jira' } })).toEqual([400, expect.any(String)])
    expect(await refused({ people: [{ accountId: 'nobody', userId: P.editor.userId }] })).toEqual([400, 'people.0.accountId'])
    expect(await refused({ people: [{ accountId: mia.accountId, userId: P.viewer.userId }] })).toEqual([400, 'people.0.userId'])
    expect(await refused({ people: [{ accountId: mia.accountId, userId: P.outsider.userId }] })).toEqual([400, 'people.0.userId'])
    expect(await refused({ people: [{ accountId: mia.accountId, userId: null }, { accountId: mia.accountId, userId: P.editor.userId }] })).toEqual([400, 'people.1.accountId'])
    // nobody was named
    expect((await settings(id)).people).toEqual([{ accountId: mia.accountId, name: 'Mia at Jira', tickets: 1, ticket: expect.any(String), user: null }])
    expect((await call(P.owner, 'DELETE', `${one(id)}?copy=keep`)).status).toBeLessThan(300)
    expect(await refused({ on: true })).toEqual([409, 'conflict'])
  })

  test('RPL-9: in a project whose system was switched off nobody changes them, not the Owner either; only off is taken', async () => {
    const { id } = await shop(1)
    await on(id)
    const turnOn = await switchOff(w.t.admin, A, project)
    try {
      expect((await settings(id)).canManage).toBe(false)
      const before = JSON.stringify(await settings(id))
      for (const [method, path, body] of [
        ['PATCH', syncPath(id), { owners: { title: 'none' } }],
        ['PATCH', syncPath(id), { on: true }],
        ['PATCH', syncPath(id), { on: false, owners: { title: 'none' } }],
        ['POST', `${syncPath(id)}/webhook`, { by: 'person' }],
      ] as const) {
        const refused = await app.call(P.owner, method, path, body)
        expect([path, refused.status, refused.body.error.code, refused.body.error.details]).toEqual([path, 403, 'forbidden', { reason: 'project_read_only' }])
      }
      expect(JSON.stringify(await settings(id))).toBe(before)
      // an Editor hears that it is not theirs, as in every project
      expect((await call(P.editor, 'PATCH', syncPath(id), { on: false })).status).toBe(403)
      expect((await settings(id)).on).toBe(true)
      expect((await call(P.owner, 'PATCH', syncPath(id), { on: false })).status).toBe(200)
      expect(await settings(id)).toMatchObject({ on: false, canManage: false })
    } finally {
      await turnOn()
    }
    expect((await settings(id)).canManage).toBe(true)
    await on(id)
    expect((await settings(id)).on).toBe(true)
  })

  test('a person counts for each project of the same Jira, and not for another Jira', async () => {
    const mia = { cloud: cloud.person('Mia at Jira', 'mia@fabrikam.test'), own: own.person('Mia at Jira', 'mia@fabrikam.test') }
    const connection = await connect()
    const made = []
    for (const [jira, key, through] of [[cloud, 'ONE', connection], [cloud, 'TWO', connection], [own, 'OWN', await connect('own')]] as const) {
      const p = jira.project(key, key)
      const ticket = p.addTicket({ title: key, assignee: jira === cloud ? mia.cloud : mia.own })
      const { id } = await add(through, p.id)
      await drain(id)
      const work = await item({}, `${jira === cloud ? SITE : 'https://jira.fabrikam.test/tracker'}/browse/${ticket}`)
      await on(id)
      made.push({ id, work })
    }
    expect((await read(made[2]!.work)).title).toBe('OWN')
    await set(made[0]!.id, { people: [{ accountId: mia.cloud.accountId, userId: P.editor.userId }] })
    await settleAll()
    expect(await Promise.all(made.map(async ({ work }) => (await read(work)).assigneeId))).toEqual([P.editor.userId, P.editor.userId, null])
    await set(made[2]!.id, { people: [{ accountId: mia.own.key, userId: P.admin.userId }] })
    await set(made[1]!.id, { people: [{ accountId: mia.cloud.accountId, userId: null }] })
    await settleAll()
    expect(await Promise.all(made.map(async ({ work }) => (await read(work)).assigneeId))).toEqual([null, null, P.admin.userId])
  })

  test('off: the fields are free at once and nothing comes in; on again: the value of Jira, and the other in the history', async () => {
    const { id, keys } = await shop(1)
    const key = await item({}, at(keys[0]!))
    await on(id)
    expect((await settings(id)).on).toBe(true)
    await set(id, { on: false })
    expect((await read(key)).ticket).toBeUndefined()
    expect((await patch(key, { title: 'My words' })).status).toBe(200)
    cloud.change(keys[0]!, { priority: 'High' })
    // read once an hour again, at a minute of its own
    await untilRead(id)
    expect(await untilRead(id)).toBeGreaterThan(50)
    expect(await read(key)).toMatchObject({ title: 'My words', priority: 'medium' })
    await on(id)
    expect(await read(key)).toMatchObject({ title: 'Ticket 1', priority: 'high' })
    expect((await history(key)).slice(-3)).toEqual([`title: "Ticket 1" > "My words" by person`, `title: "My words" > "Ticket 1" (${keys[0]})`, `priority: "medium" > "high" (${keys[0]})`])
  })

  test('the kill switch: nothing is applied and nothing set, the fields stay as they are; then everything that came', async () => {
    const { id, keys } = await shop(1)
    const key = await item({}, at(keys[0]!))
    await on(id)
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.tracker_sync', { enabled: false }]])), logger: capture.logger })
    await flags.start()
    const off = w.app({ deps: { knowledgeConnections: connections, rateLimitStore, flags } })
    apps.push(off)
    syncing.on = false
    cloud.change(keys[0]!, { title: 'While it was off' })
    await untilRead(id)
    expect((await read(key)).title).toBe('Ticket 1')
    expect((await patch(key, { title: 'Mine' })).body.error.code).toBe('set_in_tracker')
    expect((await call(P.owner, 'GET', syncPath(id), undefined, off)).body.sync).toMatchObject({ on: true, enabled: false, canManage: true })
    expect((await call(P.owner, 'PATCH', syncPath(id), { on: true }, off)).body.error).toMatchObject({ code: 'feature_disabled' })
    expect((await call(P.owner, 'POST', `${syncPath(id)}/webhook`, { by: 'person' }, off)).body.error).toMatchObject({ code: 'feature_disabled' })
    syncing.on = true
    await untilRead(id)
    expect((await read(key)).title).toBe('While it was off')
    expect((await call(P.owner, 'PATCH', syncPath(id), { on: false }, off)).status).toBe(200)
    expect((await patch(key, { title: 'Mine' })).status).toBe(200)
  })
})

test('two workers at once apply a change once; a person who changes the item meanwhile waits', async () => {
  const { id, keys } = await shop(10)
  const mine = await Promise.all(keys.map((k) => item({}, at(k))))
  await on(id)
  for (const k of keys) cloud.change(k, { title: `${k} is new` })
  w.clock.now += 5 * 60_000
  const [before, unchanged] = [changes.get({ result: 'changed' }), changes.get({ result: 'unchanged' })]
  await Promise.all([minute(id), ...mine.map((key) => patch(key, { startDate: '2026-12-01' })), minute(id)])
  await settleAll()
  for (const [i, key] of mine.entries()) {
    expect((await read(key)).title).toBe(`${keys[i]} is new`)
    expect((await history(key, 'tracker')).filter((line) => line.startsWith('title'))).toHaveLength(2)
  }
  expect(changes.get({ result: 'changed' }) - before).toBe(10)
  // the second worker leaves a pair alone that the first has settled
  expect(changes.get({ result: 'unchanged' })).toBe(unchanged)
})

test('no name, title or address of Jira is in a log line or an audit row', async () => {
  const mia = cloud.person('Mia at Jira', 'mia@fabrikam.test')
  const { id, p } = await shop(1)
  const ticket = p.addTicket({ title: 'A very secret title', assignee: mia, priority: 'Quite secret' })
  await item({}, at(ticket))
  await on(id, { priorities: [{ name: 'Quite secret', to: 'low' }] })
  await set(id, { people: [{ accountId: mia.accountId, userId: P.editor.userId }] })
  await settleAll()
  const audit = (await w.t.admin`select action, details from audit_events where action like 'specs.tracker.%' or action like 'specs.work_item.%' order by occurred_at, id`) as Array<{ action: string; details: unknown }>
  expect(audit.filter((a) => a.action === 'specs.tracker.sync_changed').at(-1)!.details).toMatchObject({ on: true, people: 1, priorities: 0, set_by_jira: ['status', 'assignee', 'title', 'priority', 'dueDate'] })
  for (const text of [JSON.stringify(audit), capture.lines.map((l) => JSON.stringify(l)).join('\n')]) for (const word of ['very secret', 'Quite secret', 'Mia at Jira', mia.accountId, 'fabrikam.atlassian']) expect(text).not.toContain(word)
  expect(app).toBeDefined()
})
