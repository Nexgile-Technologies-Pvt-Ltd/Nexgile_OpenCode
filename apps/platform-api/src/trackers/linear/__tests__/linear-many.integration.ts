/**
 * DOR-8 (#2313): much of it. 1,000 made-up changes on both sides, with messages that are lost, doubled and late, and with other owners of
 * the fields every now and then: afterwards no field of any issue differs from its work item. And 20,000 issues of one team, read
 * completely by jobs, with a worker that is stopped in the middle and an answer that asks for time on the way.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { TrackerOwners, WorkItemStatus } from '@nexgile/platform-client'
import type { LinearMessage } from '../../../../test/fakes/fake-linear.ts'
import { add, app, capture, clear, closeWorld, connect, drain, get, linear, nextJob, openWorld, P, readDeps, runJob, server, w } from '../../__tests__/trackers-world.ts'
import { productOf } from '../../products.ts'
import { startDueReads } from '../../read.ts'
import { NOBODY, minute, minutes, sending, settle, started, told } from '../../send/__tests__/send-world.ts'
import { sameText } from '../../send/rules.ts'
import { clearItems, item, patch, read, set, syncPath } from '../../sync/__tests__/sync-world.ts'

setDefaultTimeout(240_000)
beforeAll(() => openWorld('klinearmany'), 120_000)
afterAll(closeWorld)
beforeEach(async () => {
  await clear()
  await clearItems()
  sending.on = true
})

const at = (key: string) => `https://linear.app/acme/issue/${key}`
const MEANS: Record<string, WorkItemStatus> = { Backlog: 'backlog', Todo: 'backlog', 'In Progress': 'in_progress', 'In Review': 'in_review', Done: 'done', Canceled: 'canceled', Duplicate: 'canceled' }
const PRIORITIES = ['none', 'urgent', 'high', 'medium', 'low'] as const
const TEXTS = ['', 'One line.', '- one\n- two\n\nAnd more.', '1. first\n2. second', 'With `code`:\n\n```ts\nconst a = 1\n- no list\n```', 'Über **alles** <b>here</b> & there', 'x'.repeat(3_000)]
const FIELDS = ['status', 'assignee', 'title', 'purpose', 'priority', 'dueDate', 'labels'] as const

test('1,000 made-up changes on both sides: no field differs afterwards', async () => {
  let seed = 2313
  const next = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x80000000)
  const pick = <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)]!
  const team = await linear.team('SHOP', 'Web shop')
  const keys = Array.from({ length: 25 }, (_, i) => linear.add('SHOP', { title: `Issue ${i + 1}`, assignee: i === 0 ? 'mia' : i === 1 ? 'adam' : null }))
  const { id } = await add(await connect('linear'), team)
  await drain(id)
  const mine: string[] = []
  for (const [i, key] of keys.entries()) mine.push(await item({ title: `Issue ${i + 1}` }, at(key)))
  const accounts = (await w.t.admin`select key, facts->>'assigneeId' as id from tracker_items where tracker_id = ${id} and key in ('SHOP-1', 'SHOP-2') order by key`) as Array<{ id: string }>
  const people = { mia: P.editor.userId, adam: P.owner.userId } as const
  const ownersNow = (): TrackerOwners => ({ ...NOBODY, ...Object.fromEntries(FIELDS.map((f) => [f, pick(['jira', 'nexgile'] as const)])) })
  let owners: TrackerOwners = { ...NOBODY, ...Object.fromEntries(FIELDS.map((f) => [f, 'jira'])) }
  await set(id, { on: true, owners, people: [{ accountId: accounts[0]!.id, userId: people.mia }, { accountId: accounts[1]!.id, userId: people.adam }] })
  await started(id, { credential: { clientId: linear.app.clientId, secret: linear.app.clientSecret } })
  await drain(id)
  await settle()
  const path = `${syncPath(id)}/webhook`
  const { url } = (await app.call(P.owner, 'POST', path, { by: 'person' })).body.sync.webhook as { url: string }
  expect((await app.call(P.owner, 'POST', path, { by: 'person', secret: await linear.hook('SHOP', url) })).status).toBe(200)
  linear.messages()

  const differences = async () => {
    const out: string[] = []
    const { forms } = productOf('linear')
    for (const [i, key] of keys.entries()) {
      const [there, here] = [linear.view(key), await read(mine[i]!)]
      const say = (field: string, is: boolean, a: unknown, b: unknown) => void (is || out.push(`${key} ${field} (${owners[field as keyof TrackerOwners]}): ${JSON.stringify(a)?.slice(0, 80)} there, ${JSON.stringify(b)?.slice(0, 80)} here`))
      say('title', there.title === here.title, there.title, here.title)
      say('status', MEANS[there.state] === here.status || (here.status === 'ready' && MEANS[there.state] === 'backlog'), there.state, here.status)
      say('priority', PRIORITIES[there.priority] === here.priority, there.priority, here.priority)
      say('dueDate', there.due === here.dueDate, there.due, here.dueDate)
      say('assignee', (there.assignee === null ? null : people[there.assignee as keyof typeof people]) === here.assigneeId, there.assignee, here.assigneeId)
      const [a, b] = [there.labels.map((l) => l.toLowerCase()).toSorted(), here.labels.map((l) => l.name.toLowerCase()).toSorted()]
      say('labels', JSON.stringify(a) === JSON.stringify(b), a, b)
      say('purpose', sameText(there.text ?? '', here.description?.purpose ?? '', forms) || sameText(here.description?.purpose ?? '', there.text ?? '', forms), there.text, here.description?.purpose)
      if (here.ticket!.problems.length > 0) out.push(`${key}: ${JSON.stringify(here.ticket!.problems)}`)
    }
    return out
  }
  const there = (field: (typeof FIELDS)[number], key: string) =>
    linear.change(key, {
      status: () => ({ state: pick(['Backlog', 'Todo', 'In Progress', 'In Review', 'Done', 'Canceled']) }), assignee: () => ({ assignee: pick([null, 'mia', 'adam']) }), title: () => ({ title: `Title ${Math.floor(next() * 1e6)}` }), purpose: () => ({ text: pick(TEXTS) }),
      priority: () => ({ priority: pick([0, 1, 2, 3, 4]) }), dueDate: () => ({ due: pick([null, '2027-01-31', '2027-02-28']) }), labels: () => ({ labels: pick([[], ['Bug'], ['Feature', 'Checkout'], ['On call']]) }),
    }[field]())
  const here = async (field: (typeof FIELDS)[number], key: string) => {
    const a = await patch(key, {
      status: () => ({ status: pick(['backlog', 'ready', 'in_progress', 'in_review', 'done']) }), assignee: () => ({ assigneeId: pick([null, people.mia, people.adam]) }), title: () => ({ title: `Mine ${Math.floor(next() * 1e6)}` }), purpose: () => ({ description: { purpose: pick(TEXTS) } }),
      priority: () => ({ priority: pick(PRIORITIES) }), dueDate: () => ({ dueDate: pick([null, '2027-03-01', '2027-04-01']) }), labels: () => ({ labels: pick([[], ['bug'], ['needs care', 'Invoices'], ['new one']]) }),
    }[field]())
    // what Linear sets is not changed here
    if (a.status !== 200) expect([owners[field], a.status, a.body.error.code, a.body.error.details.tracker, a.body.error.message.startsWith('Linear sets this field.')]).toEqual(['jira', 409, 'set_in_tracker', 'linear', true])
  }

  let late: LinearMessage[] = []
  const bring = async (m: LinearMessage) => void expect([200, 401]).toContain((await app.fetch(m.url, { method: 'POST', headers: m.headers, body: m.body })).status)
  const counted = { there: 0, here: 0, wrong: 0, lost: 0, old: 0 }
  for (let step = 1; step <= 1_000; step++) {
    w.clock.now += 3_000 + Math.floor(next() * 20_000)
    const n = Math.floor(next() * keys.length)
    const field = pick(FIELDS)
    // now and then somebody changes what the other side sets
    const wrong = next() < 0.08
    if ((owners[field] === 'jira') !== wrong) {
      there(field, keys[n]!)
      counted.there++
    } else {
      await here(field, mine[n]!)
      counted.here++
    }
    if (wrong) counted.wrong++
    for (const m of linear.messages()) {
      const luck = next()
      if (luck < 0.25) {
        counted.lost++
        continue
      }
      late.push(m)
      if (luck > 0.8) late.push(m)
    }
    late.sort(() => next() - 0.5)
    for (const m of late.splice(0, Math.floor(next() * 4))) await bring(m)
    if (next() < 0.3) await settle({ later: false })
    if (next() < 0.1) await minute(id)
    if (step % 200 === 0) {
      for (const m of late) await bring(m)
      late = []
      await settle()
      await minutes(id, 7)
      await settle()
      expect([step, await differences()]).toEqual([step, []])
      expect(await told(id)).toEqual([])
      owners = ownersNow()
      await set(id, { owners })
      await settle()
    }
  }
  expect(counted.there).toBeGreaterThan(200)
  expect(counted.here).toBeGreaterThan(200)
  expect(counted.wrong).toBeGreaterThan(40)
  console.log(`[linear] 1,000 changes, ${counted.there} there and ${counted.here} here, ${counted.wrong} of them on the other side, ${counted.lost} messages lost: 0 differences`)
})

test('20,000 issues: complete, with a stop and a wait on the way, and no doubles', async () => {
  const ISSUES = 20_000
  const team = await linear.team('MANY', 'Many years')
  linear.fill('MANY', ISSUES)
  w.clock.now += 86_400_000
  const tracker = await add(await connect('linear'), team)
  const job = (await nextJob(tracker.id))!
  const stop = new AbortController()
  const began = performance.now()
  setTimeout(() => stop.abort(), 2_000)
  expect(await runJob(job, { signal: stop.signal })).toBe('lost')
  const { read: before } = (await get(tracker.id)).run!
  expect(before).toBeGreaterThan(0)
  expect(before).toBeLessThan(ISSUES)
  server.fail({ path: '/graphql', skip: 100 }, { kind: 'status', status: 429, retryAfter: 60 })
  const outcomes = [await runJob(job, { attempt: 2 }), ...(await drain(tracker.id))]
  const seconds = (performance.now() - began) / 1000
  expect(outcomes.filter((o) => o === 'waiting')).toHaveLength(1)
  expect(await get(tracker.id)).toMatchObject({ kind: 'linear', key: 'MANY', tickets: ISSUES, gone: 0, run: { state: 'done', expected: ISSUES, read: ISSUES, added: ISSUES, gone: 0 } })
  const [counted] = (await w.t.admin`select count(*)::int as n, count(distinct external_id)::int as ids, count(distinct key)::int as keys, max(external_id::int) as last from tracker_items`) as Array<Record<string, number>>
  expect(counted).toEqual({ n: ISSUES, ids: ISSUES, keys: ISSUES, last: ISSUES })
  console.log(`[trackers] 20,000 issues of Linear: read in ${seconds.toFixed(1)} s with ${server.requests} requests`)

  // a day later the look for what is gone goes through all of them too, and only what changed is read
  linear.remove('MANY-7')
  linear.change('MANY-19000', { title: 'Changed' })
  w.clock.now += 86_400_000
  server.forget()
  await startDueReads(readDeps(), { db: w.t.db, log: capture.logger, now: () => new Date(w.clock.now) })
  await drain(tracker.id)
  expect(await get(tracker.id)).toMatchObject({ tickets: ISSUES - 1, gone: 1, run: { state: 'done', changed: 1, gone: 1 } })
  expect(server.requests).toBeLessThan(120)
})
