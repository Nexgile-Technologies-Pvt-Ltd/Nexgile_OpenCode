/**
 * JSY-2.1 (#1090) against PostgreSQL and the made-up Jiras: Jira tells that a ticket changed.
 *
 * - Messages: signed with the webhook's secret or refused; the ticket is read from Jira, whatever the message says of it;
 *   applied once, whether a change came by message, by question or by both; lost, doubled and in any order.
 * - The webhook: made by hand or by Nexgile, taken away, looked after every day, and what is said when that fails.
 * - Many messages at once, a Jira that wants us to wait, and a job that is gone.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { TRACKER_SYNC_LIMITS, TrackerWebhookMade } from '@nexgile/platform-client'
import { createHmac } from 'node:crypto'
import type { JiraMessage } from '../../../../test/fakes/fake-jira.ts'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import { A, add, app, call, capture, clear, closeWorld, cloud, connect, connections, drain, items, openWorld, own, P, project, reader, server, tokens, w, type Job } from '../../__tests__/trackers-world.ts'
import { lookAfterWebhooks, type LookResult } from '../hooks.ts'
import { TRACKER_HEAR_JOB } from '../queue.ts'
import { bring, checks, clearItems, history, hookByHand, item, minute, read, runSyncJob, set, settings, settleAll, syncing, syncPath, untilRead } from './sync-world.ts'

setDefaultTimeout(60_000)
beforeAll(() => openWorld('khooks'), 120_000)
afterAll(closeWorld)
beforeEach(async () => {
  await clear()
  await clearItems()
})

const at = (key: string) => `https://fabrikam.atlassian.net/browse/${key}`
const signed = (secret: string, body: string) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`

/** A project that is kept in step, with a webhook made by hand, and a work item for each ticket. */
async function told(tickets = 3) {
  const p = cloud.project('SHOP', 'Web shop')
  const keys = Array.from({ length: tickets }, (_, i) => p.addTicket({ title: `Ticket ${i + 1}` }))
  const { id } = await add(await connect(), p.id)
  await drain(id)
  const mine: string[] = []
  for (const key of keys) mine.push(await item({}, at(key)))
  await set(id, { on: true })
  await drain(id)
  await settleAll()
  const hook = await hookByHand(id)
  cloud.webhook({ ...hook, project: 'SHOP' })
  return { id, p, keys, mine, hook }
}
const hearJobs = async () => (await w.t.admin`select id, org_id, kind, payload, run_at, attempts from jobs where kind = ${TRACKER_HEAR_JOB} and status = 'queued' order by created_at`) as Job[]
const audits = async (action: string) => (await w.t.admin`select details from audit_events where org_id = ${A} and action = ${`specs.tracker.${action}`} order by occurred_at, id`) as Array<{ details: Record<string, unknown> }>

describe('messages', () => {
  test('a change is here as soon as Jira tells it; also a new and a deleted ticket', async () => {
    const { id, p, keys, mine } = await told()
    cloud.change(keys[0]!, { title: 'Told', status: 'In Progress' })
    const [message] = cloud.messages()
    const heardAt = new Date(w.clock.now).toISOString()
    const answer = await bring(message!)
    expect([answer.status, await answer.json()]).toEqual([202, {}])
    server.forget()
    await settleAll()
    expect(await read(mine[0]!)).toMatchObject({ title: 'Told', status: 'in_progress' })
    // who the account is, and one search for the ticket
    expect(server.seen.map((r) => r.path.replace(/^\/ex\/jira\/[^/]+/, ''))).toEqual(['/rest/api/3/search/jql'])
    expect(await settings(id)).toMatchObject({ webhook: { madeBy: 'person', heardAt, problem: null }, changedAt: new Date(w.clock.now).toISOString() })

    const work = await item({}, at('SHOP-4'))
    p.addTicket({ title: 'New there' })
    cloud.remove(keys[1]!)
    for (const m of cloud.messages()) expect((await bring(m)).status).toBe(202)
    await settleAll()
    expect((await read(work)).title).toBe('New there')
    expect((await read(mine[1]!)).ticket).toMatchObject({ there: false, sets: [] })
  })

  test('JSY-3: a comment is here as soon as Jira tells it, a changed one too, and a deleted one is gone, also where the ticket does not count as changed', async () => {
    const { id, keys } = await told()
    const said = async () => (await w.t.admin<Array<{ body: string }>>`select body from tracker_comments where tracker_id = ${id} order by number`).map((c) => c.body)
    const hear = async () => {
      const messages = cloud.messages()
      expect(messages.length).toBeGreaterThan(0)
      for (const m of messages) expect((await bring(m)).status).toBe(202)
      // however many messages a comment makes, one job reads the ticket
      expect(await hearJobs()).toHaveLength(1)
      await settleAll()
      return said()
    }
    const comment = cloud.comment(keys[0]!, { text: 'Refunds need an approval.' })
    expect(await hear()).toEqual(['Refunds need an approval.'])
    cloud.changeComment(keys[0]!, comment, 'Refunds over €500 need an approval.')
    expect(await hear()).toEqual(['Refunds over €500 need an approval.'])
    cloud.removeComment(keys[0]!, comment)
    expect(await hear()).toEqual([])
  })

  test('a wrong secret, a wrong or missing signature, another body, another webhook: 401, nothing is read, and the page says so', async () => {
    const { id, keys, mine, hook } = await told()
    const other = await add(await connect(), cloud.project('ELSE', 'Else').id)
    const hookOfOther = await hookByHand(other.id)
    cloud.change(keys[0]!, { title: 'Told' })
    const [message] = cloud.messages() as [JiraMessage]
    const wrong: Array<[string, Parameters<typeof bring>[1], string?]> = [
      ['invalid', { signature: signed('another secret', message.body) }],
      ['missing', { signature: null }],
      ['malformed', { signature: signed(hook.secret, message.body).replace('sha256=', 'sha1=') }],
      ['missing', { signature: '' }],
      ['invalid', { body: message.body.replace('Told', 'Sold') }],
      ['invalid', {}, hookOfOther.url],
      ['unknown', {}, hook.url.replace(/[^/]+$/, crypto.randomUUID())],
    ]
    const before = (await audits('webhook_refused')).length
    for (const [reason, change, url] of wrong) {
      w.clock.now += 61_000
      const answer = await bring({ ...message, url: url ?? message.url }, change)
      expect([answer.status, ((await answer.json()) as { error: { code: string } }).error.code]).toEqual([401, 'unauthenticated'])
      expect(app.logs().findLast((l) => l.event === 'trackers.webhook')).toMatchObject({ result: 'refused', reason })
    }
    expect((await bring({ ...message, url: hook.url.replace(/[^/]+$/, 'not-an-id') })).status).toBe(400)
    // one entry a minute for a webhook; none for an address that is none
    for (let i = 0; i < 5; i++) await bring(message, { signature: null })
    expect((await audits('webhook_refused')).slice(before).map((a) => a.details.reason)).toEqual(['invalid', 'missing', 'malformed', 'missing', 'invalid', 'invalid', 'missing'])
    expect(await hearJobs()).toEqual([])
    expect((await settings(id)).webhook?.problem).toBe('signature_wrong')
    // the next good one mends it
    await bring(message)
    await settleAll()
    expect((await settings(id)).webhook?.problem).toBeNull()
    expect((await read(mine[0]!)).title).toBe('Told')
  })

  test('what a message says is not used, only which ticket it is about', async () => {
    const { mine, keys, hook } = await told()
    cloud.change(keys[0]!, { title: 'The real title' })
    const [message] = cloud.messages() as [JiraMessage]
    const body = JSON.stringify({ ...JSON.parse(message.body), issue: { ...JSON.parse(message.body).issue, key: 'SHOP-2', fields: { summary: 'A lie', status: { name: 'Done' } } } })
    expect((await bring(message, { body, signature: signed(hook.secret, body) })).status).toBe(202)
    await settleAll()
    expect([(await read(mine[0]!)).title, (await read(mine[1]!)).title]).toEqual(['The real title', 'Ticket 2'])
  })

  test('messages that are about no ticket, of another project, or no JSON', async () => {
    const { hook, keys } = await told(1)
    const send = async (body: string) => (await bring({ url: hook.url, headers: { 'content-type': 'application/json' }, body }, { signature: signed(hook.secret, body) })).status
    for (const body of ['{"webhookEvent":"comment_created","comment":{"id":"1"}}', '{"webhookEvent":"jira:issue_updated"}', '{"webhookEvent":"jira:issue_updated","issue":{"id":"1 OR 1=1"}}', '{"webhookEvent":3,"issue":{"id":"10001"}}', '[]', 'null']) expect(await send(body)).toBe(202)
    expect(await hearJobs()).toEqual([])
    expect(await send('{')).toBe(400)
    expect(await send('')).toBe(400)
    // a ticket that Jira does not show in this project, as when the webhook has no filter
    const elsewhere = cloud.project('ELSE', 'Else').addTicket({ title: 'Not ours' })
    cloud.webhook({ ...hook })
    cloud.change(elsewhere, { title: 'Still not ours' })
    for (const m of cloud.messages()) await bring(m)
    await settleAll()
    expect((await w.t.admin`select count(*)::int as n from tracker_items where title like '%not ours'`)[0].n).toBe(0)
    expect(keys).toHaveLength(1)
  })

  test('a message that is too long is refused before it is read', async () => {
    const { hook } = await told(1)
    const body = JSON.stringify({ webhookEvent: 'jira:issue_updated', issue: { id: '10001', text: 'x'.repeat(TRACKER_SYNC_LIMITS.webhookBytes) } })
    expect((await bring({ url: hook.url, headers: { 'content-type': 'application/json' }, body }, { signature: signed(hook.secret, body) })).status).toBe(413)
  })

  test('the same change by message, twice, and by question: applied once', async () => {
    const { id, keys, mine } = await told()
    const before = await history(mine[0]!, 'tracker')
    cloud.change(keys[0]!, { title: 'Told' })
    const [message] = cloud.messages() as [JiraMessage]
    await bring(message)
    await bring(message)
    await settleAll()
    await bring(message)
    await settleAll()
    await untilRead(id)
    await bring(message)
    await untilRead(id)
    expect((await history(mine[0]!, 'tracker')).slice(before.length)).toEqual([`title: "Ticket 1" > "Told" (${keys[0]})`])
  })

  test('made-up days: messages lost, doubled, late and in any order, questions in between; each item ends like its ticket, each value once', async () => {
    let s = 1090
    const next = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x80000000)
    const pick = <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)]!
    const { id, keys, mine } = await told(6)
    let late: JiraMessage[] = []
    for (let step = 0; step < 120; step++) {
      w.clock.now += 20_000
      const n = Math.floor(next() * keys.length)
      cloud.change(keys[n]!, pick([{ title: `Title ${step}` }, { status: pick(['To Do', 'In Progress', 'Done']) }, { priority: pick(['Low', 'High']) }, { due: pick([null, '2027-01-31', '2027-02-28']) }]))
      for (const message of cloud.messages()) {
        const luck = next()
        if (luck < 0.25) continue
        late.push(message)
        if (luck > 0.75) late.push(message)
      }
      late.sort(() => next() - 0.5)
      for (const message of late.splice(0, Math.floor(next() * 4))) await bring(message)
      if (next() < 0.5) await settleAll()
      if (next() < 0.3) await minute(id)
    }
    for (const message of late) await bring(message)
    late = []
    await settleAll()
    await untilRead(id)
    const tickets = (await w.t.admin`select key, title, facts->>'priority' as priority, due_on::text as due, category from tracker_items where tracker_id = ${id} order by external_id`) as Array<Record<string, string>>
    for (const [i, key] of mine.entries()) {
      const now = await read(key)
      const t = tickets[i]!
      expect(now).toMatchObject({ title: t.title, priority: t.priority!.toLowerCase(), dueDate: t.due, status: { todo: 'backlog', doing: 'in_progress', done: 'done' }[t.category!] })
      // each entry goes on from the value of the one before: nothing was applied twice, and nothing went back to an old state
      const last = new Map<string, string>()
      for (const line of await history(key, 'tracker')) {
        const [, field, from, to] = /^(\w+): (.*) > (.*) \(SHOP-\d+\)$/.exec(line)!
        if (last.has(field!)) expect(from).toBe(last.get(field!)!)
        expect(to).not.toBe(from)
        last.set(field!, to!)
      }
      const titles = (await history(key, 'tracker')).filter((l) => l.startsWith('title')).map((l) => Number(/> "Title (\d+)"/.exec(l)?.[1] ?? -1))
      expect(titles).toEqual([...titles].sort((a, b) => a - b))
    }
  }, 120_000)

  test('300 changes at once: 50 tickets in a request, and more messages than the limit are dropped and found by the next question', async () => {
    const { id, keys, mine } = await told(5)
    const p = cloud.project('SHOP', 'Web shop')
    const more = p.fill({ tickets: 295 })
    cloud.messages()
    await untilRead(id)
    for (const key of [...keys, ...more]) cloud.change(key, { title: `${key} is new` })
    const messages = cloud.messages()
    expect(messages).toHaveLength(300)
    const statuses = await Promise.all(messages.map(async (m) => (await bring(m)).status))
    expect(new Set(statuses)).toEqual(new Set([202]))
    expect(await hearJobs()).toHaveLength(1)
    server.forget()
    await settleAll()
    const heard = (await w.t.admin`select count(*)::int as n from tracker_items where tracker_id = ${id} and title like '% is new'`)[0].n as number
    expect(heard).toBeGreaterThanOrEqual(TRACKER_SYNC_LIMITS.webhooksPerSecond)
    expect(heard).toBeLessThan(300)
    expect(server.seen.length).toBeLessThanOrEqual(Math.ceil(heard / 50) + 1)
    await untilRead(id)
    expect((await w.t.admin`select count(*)::int as n from tracker_items where tracker_id = ${id} and title like '% is new'`)[0].n).toBe(300)
    expect((await read(mine[4]!)).title).toBe('SHOP-5 is new')
  })

  test('while it is off, paused or switched off a message changes nothing, and the next question finds the change', async () => {
    const { id, keys, mine } = await told()
    const tell = async (title: string) => {
      cloud.change(keys[0]!, { title })
      for (const m of cloud.messages()) expect((await bring(m)).status).toBe(202)
      const jobs = (await hearJobs()).length
      await settleAll()
      return [jobs, (await read(mine[0]!)).title]
    }
    await set(id, { on: false })
    expect(await tell('Off')).toEqual([0, 'Ticket 1'])
    await set(id, { on: true })
    await drain(id)
    await settleAll()
    expect((await read(mine[0]!)).title).toBe('Off')
    expect((await call(P.owner, 'PATCH', syncPath(id).replace('/sync', ''), { paused: true })).status).toBe(200)
    expect(await tell('Paused')).toEqual([0, 'Off'])
    await call(P.owner, 'PATCH', syncPath(id).replace('/sync', ''), { paused: false })
    await drain(id)
    await settleAll()
    expect((await read(mine[0]!)).title).toBe('Paused')
    // the job is queued already when the switch goes off
    cloud.change(keys[0]!, { title: 'Switched' })
    for (const m of cloud.messages()) await bring(m)
    syncing.on = false
    expect(await settleAll()).toEqual(['stopped'])
    syncing.on = true
    await untilRead(id)
    expect((await read(mine[0]!)).title).toBe('Switched')
  })

  test('RPL-9: nor while the system of its project is switched off, and a job that waits already reads nothing', async () => {
    const { id, keys, mine } = await told()
    cloud.change(keys[0]!, { title: 'Just before' })
    for (const m of cloud.messages()) await bring(m)
    const turnOn = await switchOff(w.t.admin, A, project)
    try {
      server.forget()
      expect(await settleAll()).toEqual(['stopped'])
      cloud.change(keys[0]!, { title: 'After' })
      for (const m of cloud.messages()) expect((await bring(m)).status).toBe(202)
      expect(await hearJobs()).toEqual([])
      expect([server.requests, (await read(mine[0]!)).title]).toEqual([0, 'Ticket 1'])
    } finally {
      await turnOn()
    }
    await untilRead(id)
    expect((await read(mine[0]!)).title).toBe('After')
    // while Jira is being asked: what it answers does not come in
    cloud.change(keys[0]!, { title: 'On its way' })
    for (const m of cloud.messages()) await bring(m)
    const before = await items(id)
    server.fail({ path: '/search/jql' }, { kind: 'slow', ms: 300 })
    const asked = settleAll()
    await Bun.sleep(150)
    const again = await switchOff(w.t.admin, A, project)
    try {
      expect(await asked).toEqual(['stopped'])
      expect(await items(id)).toEqual(before)
    } finally {
      await again()
    }
  })

  test('a Jira that wants us to wait gets no request before its time; one that stays away is left to the questions', async () => {
    const { id, keys, mine } = await told()
    cloud.change(keys[0]!, { title: 'Told' })
    server.fail({ path: '/search/jql' }, { kind: 'status', status: 429, retryAfter: 40 })
    for (const m of cloud.messages()) await bring(m)
    const [job] = await hearJobs()
    const began = w.clock.now
    expect(await runSyncJob(job!)).toBe('waiting')
    // a message meanwhile starts no other job
    cloud.change(keys[1]!, { title: 'Told too' })
    for (const m of cloud.messages()) await bring(m)
    const waiting = await hearJobs()
    expect(waiting).toHaveLength(1)
    expect(waiting[0]!.run_at.getTime()).toBe(began + 40_000)
    await settleAll()
    expect([(await read(mine[0]!)).title, (await read(mine[1]!)).title]).toEqual(['Told', 'Told too'])

    server.fail({ times: Number.POSITIVE_INFINITY }, { kind: 'status', status: 503, retryAfter: 1 })
    cloud.change(keys[2]!, { title: 'After the storm' })
    for (const m of cloud.messages()) await bring(m)
    const out = await settleAll()
    expect(out).toEqual([...Array.from({ length: 7 }, () => 'waiting' as const), 'stopped'])
    server.clearFaults()
    await untilRead(id)
    expect((await read(mine[2]!)).title).toBe('After the storm')
  })

  test('a job that is gone does not stop the next message, and a refused token is said on the connection', async () => {
    const { id, keys, mine } = await told()
    const tell = async (title: string) => {
      cloud.change(keys[0]!, { title })
      for (const m of cloud.messages()) await bring(m)
    }
    await tell('Lost')
    await w.t.admin`delete from jobs where kind = ${TRACKER_HEAR_JOB}`
    await tell('Lost too')
    expect(await hearJobs()).toHaveLength(0)
    w.clock.now += 11 * 60_000
    await tell('Heard')
    await settleAll()
    expect((await read(mine[0]!)).title).toBe('Heard')
    cloud.revoke(tokens.cloud)
    await tell('Refused')
    expect(await settleAll()).toEqual(['stopped'])
    expect((await w.t.admin`select state, last_error_code from knowledge_connections where id = (select connection_id from tracker_projects where id = ${id})`)[0]).toMatchObject({ state: 'failing', last_error_code: 'credential_refused' })
  })

  test('a project that the account does not see any more marks no ticket as gone', async () => {
    const { id, keys, mine } = await told()
    cloud.change(keys[0]!, { title: 'Told' })
    const messages = cloud.messages()
    cloud.projectReaders('SHOP', [])
    for (const m of messages) await bring(m)
    expect(await settleAll()).toEqual(['stopped'])
    expect((await settings(id)).pairs.gone).toBe(0)
    expect((await read(mine[0]!)).ticket?.there).toBe(true)
  })
})

describe('the webhook', () => {
  /** A connection whose account administers Jira. */
  async function administered(admin = true) {
    if (admin) reader.cloud.admin = true
    cloud.token(tokens.cloud, { account: reader.cloud, scopes: ['read:jira-work', 'read:jira-user', ...(admin ? ['manage:jira-configuration'] : [])] })
    const p = cloud.project('SHOP', 'Web shop')
    const ticket = p.addTicket({ title: 'Ticket 1' })
    const { id } = await add(await connect(), p.id)
    await drain(id)
    const mine = await item({}, at(ticket))
    await set(id, { on: true })
    await drain(id)
    await settleAll()
    return { id, ticket, mine }
  }
  const make = (id: string, by: 'person' | 'nexgile') => app.call(P.owner, 'POST', `${syncPath(id)}/webhook`, { by })
  const lookAfter = (enabled = true) => lookAfterWebhooks({ db: w.t.db, auditSink: w.deps.auditSink, connections, publicUrl: w.deps.config.publicUrl, now: () => w.clock.now, enabled: () => enabled, checks }, { db: w.t.db, log: capture.logger, now: () => new Date(w.clock.now), signal: new AbortController().signal })
  const results = (some: Partial<Record<LookResult, number>>) => ({ there: 0, made_again: 0, turned_off: 0, not_allowed: 0, failed: 0, ...some })

  test('by hand: the address and the secret, told once; a new one replaces it; taken away it is refused', async () => {
    const { id, keys } = await told()
    const answer = await make(id, 'person')
    const { sync, secret } = TrackerWebhookMade.parse(answer.body)
    expect(secret).toMatch(/^[\w-]{43}$/)
    const url = sync.webhook!.url!
    expect(url).toMatch(/\/api\/v1\/webhooks\/jira\/[0-9a-f-]{36}$/)
    expect(sync.webhook).toMatchObject({ madeBy: 'person', heardAt: null, problem: null })
    expect(JSON.stringify(await settings(id))).not.toContain(secret!)
    expect((await settings(id, P.viewer)).webhook).toMatchObject({ url: null, madeBy: 'person' })
    const [row] = await w.t.admin`select hook_secret from tracker_sync where tracker_id = ${id}`
    expect(Buffer.from(row.hook_secret).includes(Buffer.from(secret!))).toBe(false)
    // the one before is no longer good
    cloud.change(keys[0]!, { title: 'Told' })
    expect((await bring(cloud.messages()[0]!)).status).toBe(401)
    cloud.webhook({ url, secret: secret!, project: 'SHOP' })
    cloud.change(keys[0]!, { title: 'Told again' })
    const fresh = cloud.messages().find((m) => m.url === url)!
    expect((await bring(fresh)).status).toBe(202)
    expect((await app.call(P.owner, 'DELETE', `${syncPath(id)}/webhook`)).status).toBe(200)
    expect((await settings(id)).webhook).toBeNull()
    expect((await bring(fresh)).status).toBe(401)
    // a second press changes nothing
    expect((await app.call(P.owner, 'DELETE', `${syncPath(id)}/webhook`)).status).toBe(200)
    expect((await audits('webhook_removed')).length).toBe(1)
    expect((await audits('webhook_made')).at(-1)!.details).toMatchObject({ by: 'person', again: true })
    // a refused request does not replay the secret
    expect((await app.call(P.editor, 'POST', `${syncPath(id)}/webhook`, { by: 'person' })).status).toBe(403)
  })

  test('by Nexgile in Jira Cloud: for the tickets of the project, signed; a change is told; removing takes it out of Jira', async () => {
    const { id, ticket, mine } = await administered()
    const made = TrackerWebhookMade.parse((await make(id, 'nexgile')).body)
    expect(made.secret).toBeNull()
    expect(cloud.webhooks).toEqual([{ id: expect.any(String), name: 'Nexgile', url: made.sync.webhook!.url!, events: ['jira:issue_created', 'jira:issue_updated', 'jira:issue_deleted', 'comment_created', 'comment_updated', 'comment_deleted'], project: cloud.project('SHOP', '').id, secret: expect.stringMatching(/^[\w-]{43}$/), enabled: true }])
    cloud.change(ticket, { title: 'Told' })
    for (const m of cloud.messages()) expect((await bring(m)).status).toBe(202)
    await settleAll()
    expect((await read(mine)).title).toBe('Told')
    // again: the one before goes
    await make(id, 'nexgile')
    expect(cloud.webhooks).toHaveLength(1)
    expect(cloud.webhooks[0]!.url).not.toBe(made.sync.webhook!.url!)
    expect((await app.call(P.owner, 'DELETE', `${syncPath(id)}/webhook`)).status).toBe(200)
    expect(cloud.webhooks).toEqual([])
  })

  test('one whose answer got lost is the one that is used, by a person and by the daily look', async () => {
    const { id, ticket, mine } = await administered()
    const lose = () => server.fail({ method: 'POST', path: '/webhooks/1.0' }, { kind: 'cut', afterBytes: 0 })
    lose()
    const made = TrackerWebhookMade.parse((await make(id, 'nexgile')).body)
    expect(cloud.webhooks.map((h) => h.url)).toEqual([made.sync.webhook!.url!])
    cloud.webhooks.splice(0)
    w.clock.now += 24 * 3_600_000
    lose()
    expect(await lookAfter()).toEqual(results({ made_again: 1 }))
    expect(cloud.webhooks).toHaveLength(1)
    cloud.change(ticket, { title: 'Told all the same' })
    for (const m of cloud.messages()) expect((await bring(m)).status).toBe(202)
    await settleAll()
    expect((await read(mine)).title).toBe('Told all the same')
    expect((await app.call(P.owner, 'DELETE', `${syncPath(id)}/webhook`)).status).toBe(200)
    expect(cloud.webhooks).toEqual([])
  })

  test('an account that does not administer Jira, a token without the scope, a Data Center: the reason, and nothing is stored', async () => {
    const { id } = await administered(false)
    const refused = async (tracker: string) => {
      const a = await make(tracker, 'nexgile')
      return [a.status, a.body.error.details.reason]
    }
    expect(await refused(id)).toEqual([409, 'not_allowed'])
    cloud.token(tokens.cloud, { account: reader.cloud, scopes: ['read:jira-work', 'read:jira-user', 'manage:jira-configuration'] })
    expect(await refused(id)).toEqual([409, 'not_allowed'])
    server.fail({ path: '/webhooks/1.0' }, { kind: 'status', status: 503 })
    expect(await refused(id)).toEqual([409, 'unreachable'])
    expect((await settings(id)).webhook).toBeNull()
    const { id: ours } = await add(await connect('own'), own.project('OWN', 'Own').id)
    expect(await refused(ours)).toEqual([409, 'by_hand_only'])
    expect((await settings(ours)).canMakeWebhook).toBe(false)
    const by = await hookByHand(ours)
    expect(by.secret).toBeTruthy()
  })

  test('looked after once a day: there, gone and made again, turned off by a person, refused, and Jira away', async () => {
    const { id, ticket, mine } = await administered()
    await make(id, 'nexgile')
    const DAY = 24 * 3_600_000
    expect(await lookAfter()).toEqual(results({}))
    w.clock.now += DAY
    expect(await lookAfter()).toEqual(results({ there: 1 }))
    expect(await lookAfter()).toEqual(results({}))

    // deleted in Jira: made again with another address and secret, which works
    const [first] = cloud.webhooks.splice(0)
    w.clock.now += DAY
    expect(await lookAfter()).toEqual(results({ made_again: 1 }))
    expect(cloud.webhooks).toHaveLength(1)
    expect(cloud.webhooks[0]!.secret).not.toBe(first!.secret)
    cloud.change(ticket, { title: 'Told again' })
    for (const m of cloud.messages()) expect((await bring(m)).status).toBe(202)
    await settleAll()
    expect((await read(mine)).title).toBe('Told again')

    // turned off in Jira: it stays off, and the page says so
    cloud.webhooks[0]!.enabled = false
    w.clock.now += DAY
    expect(await lookAfter()).toEqual(results({ turned_off: 1 }))
    expect((await settings(id)).webhook?.problem).toBe('turned_off')
    expect(cloud.webhooks).toHaveLength(1)
    cloud.webhooks[0]!.enabled = true
    w.clock.now += DAY
    await lookAfter()
    expect((await settings(id)).webhook?.problem).toBeNull()

    // it cannot be made again: said, counted, logged for the alert, and tried again every hour
    cloud.webhooks.splice(0)
    server.fail({ path: '/webhooks/1.0', times: Number.POSITIVE_INFINITY }, { kind: 'status', status: 503 })
    w.clock.now += DAY
    expect(await lookAfter()).toEqual(results({ failed: 1 }))
    expect((await settings(id)).webhook?.problem).toBe('not_renewed')
    expect(checks.get({ result: 'failed' })).toBeGreaterThan(0)
    expect(capture.entries().findLast((l) => l.event === 'trackers.webhook_looked_at')).toMatchObject({ level: 'warn', result: 'failed', code: 'unreachable' })
    expect(await lookAfter()).toEqual(results({}))
    w.clock.now += 3_600_000
    expect(await lookAfter()).toEqual(results({ failed: 1 }))
    server.clearFaults()
    // the right was taken away meanwhile
    reader.cloud.admin = false
    w.clock.now += 3_600_000
    expect(await lookAfter()).toEqual(results({ not_allowed: 1 }))
    expect((await settings(id)).webhook?.problem).toBe('not_allowed')
    reader.cloud.admin = true
    w.clock.now += DAY
    expect(await lookAfter(false)).toEqual(results({}))
    expect(await lookAfter()).toEqual(results({ made_again: 1 }))
    expect((await settings(id)).webhook?.problem).toBeNull()
  })
})

test('no secret is in a log line, an audit row or a job, and no word of a message', async () => {
  const { keys, hook } = await told()
  cloud.change(keys[0]!, { title: 'A very secret title' })
  for (const m of cloud.messages()) await bring(m)
  await settleAll()
  const rows = JSON.stringify([await w.t.admin`select action, details from audit_events where action like 'specs.%'`, await w.t.admin`select kind, payload, last_error from jobs`, await w.t.admin`select * from tracker_hints`])
  for (const text of [rows, `${capture.lines.join('\n')}${JSON.stringify(app.logs())}`]) for (const word of [hook.secret, 'very secret title']) expect(text).not.toContain(word)
})
