/** 5,000 open approvals for one person (GTW-4), beside 50,000 closed ones: the list, the number, the emails and the clockwork. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { countInbox, listInbox, type InboxEntry } from '../../store/index.ts'
import { InboxClockwork, namesOf, type Mail } from '../index.ts'
import { digestOfText, HOUR, MINUTE, peopleWorld, refundRequest, type PeopleWorld } from './world.ts'

const OPEN = 5_000
const ada = { personId: 'ada', who: namesOf({ id: 'ada', email: 'ada@acme.test', active: true, roles: ['finance-lead'] }) }

let w: PeopleWorld
beforeAll(async () => {
  w = await peopleWorld()
})
afterAll(() => w?.drop())

/** The middle one of ten. */
async function middleMs(work: () => Promise<unknown>): Promise<number> {
  const times: number[] = []
  for (let i = 0; i < 10; i++) {
    const started = performance.now()
    await work()
    times.push(performance.now() - started)
  }
  return times.sort((a, b) => a - b)[5]!
}

test('5,000 are asked for, with deadlines of their own', async () => {
  const runs = await Promise.all(Array.from({ length: 100 }, () => w.newRun()))
  const people = refundRequest(w, 'x').people
  const started = performance.now()
  await Promise.all(runs.map(async (runId, r) => {
    for (let i = 0; i < OPEN / runs.length; i++) {
      const deadline = w.clock.at + 48 * HOUR + ((r * 7919 + i * 104_729) % 3_000) * 1_000
      await w.approvals.ask(refundRequest(w, runId, { requestKey: `refund/${i}`, digest: digestOfText(`${runId} ${i}`), people: { ...people, deadline: new Date(deadline).toISOString(), end: new Date(deadline + 48 * HOUR).toISOString() } }))
    }
  }))
  console.log(`[many] ${OPEN} approvals asked for: ${((performance.now() - started) / 1000).toFixed(1)} s`)
  // and ten times as many that are closed, in runs of the last year
  await w.sql`insert into approvals (area_id, id, run_id, request_key, digest, request, role, state, created_at, remind_at, due_at, ends_at, ended_at, title)
    select area_id, 'old-' || i || '-' || right(id, 12), run_id, 'old-' || i || request_key, digest, request, role, 'refused', created_at, remind_at, due_at, ends_at, created_at, title from approvals, generate_series(1, 10) i where state = 'open'`
  await w.sql`analyze approvals`
}, 60_000)

test('the first page and the number are there at once', async () => {
  const page = await middleMs(() => w.t.store.inArea('finance', tx => listInbox(tx, ada)))
  const number = await middleMs(() => w.t.store.inArea('finance', tx => countInbox(tx, ada, 10_000)))
  console.log(`[many] first page of 50: ${page.toFixed(1)} ms, the number: ${number.toFixed(1)} ms`)
  expect(await w.t.store.inArea('finance', tx => countInbox(tx, ada, 10_000))).toBe(OPEN)
  expect(await w.t.store.inArea('finance', tx => countInbox(tx, ada))).toBe(1_000)
  expect(page).toBeLessThan(100)
  expect(number).toBeLessThan(100)
})

test('page after page shows each one once, the next deadline first', async () => {
  const all: InboxEntry[] = []
  for (;;) {
    const last = all.at(-1)
    const page = await w.t.store.inArea('finance', tx => listInbox(tx, { ...ada, limit: 200, ...(last ? { after: { until: last.until, id: last.id } } : {}) }))
    if (page.length === 0) break
    all.push(...page)
  }
  expect(all).toHaveLength(OPEN)
  expect(new Set(all.map(e => e.id)).size).toBe(OPEN)
  for (let i = 1; i < all.length; i++) expect(all[i]!.until.getTime()).toBeGreaterThanOrEqual(all[i - 1]!.until.getTime())
}, 30_000)

test('they are two emails for two people, and a reminder is one more for each', async () => {
  const mails: Mail[] = []
  const clockwork = new InboxClockwork(
    { ...w.deps, clock: { now: w.clock.now, waitUntil: async () => {} } },
    { mail: { mailer: { send: async mail => void mails.push(mail), check: async () => {}, close: async () => {} }, address: 'https://agents.example.com' } },
  )
  await clockwork.round()
  expect(mails.map(m => [m.to, m.subject]).sort()).toEqual([['ada@acme.test', 'Finance: more than 20 things wait'], ['ben@acme.test', 'Finance: more than 20 things wait']])
  w.clock.forward(25 * HOUR)
  const started = performance.now()
  const round = await clockwork.round()
  console.log(`[many] a round with ${OPEN} reminders: ${((performance.now() - started) / 1000).toFixed(1)} s`)
  expect(round).toEqual({ steps: OPEN, signals: 0, mails: 2 })
  w.clock.forward(20 * MINUTE)
  expect(await clockwork.round()).toEqual({ steps: 0, signals: 0, mails: 0 })
}, 120_000)

test('a decision among them takes no longer', async () => {
  const [first] = await w.t.store.inArea('finance', tx => listInbox(tx, { ...ada, limit: 1 }))
  const started = performance.now()
  expect((await w.approvals.decide({ areaId: 'finance', approvalId: first!.id, person: 'ada', answer: 'yes', reason: null })).kind).toBe('taken')
  const ms = performance.now() - started
  console.log(`[many] a decision: ${ms.toFixed(0)} ms`)
  expect(ms).toBeLessThan(500)
})

test('somebody who gets the role hears of all of them in one email, and the round with it is short', async () => {
  const mails: Mail[] = []
  const clockwork = new InboxClockwork(
    { ...w.deps, clock: { now: w.clock.now, waitUntil: async () => {} } },
    { mail: { mailer: { send: async mail => void mails.push(mail), check: async () => {}, close: async () => {} }, address: 'https://agents.example.com' } },
  )
  for (let i = 0; i < 2; i++) await clockwork.round()
  await w.give('nils', 'finance-lead')
  mails.length = 0
  const times: number[] = []
  for (let i = 0; i < 3; i++) {
    const started = performance.now()
    await clockwork.round()
    times.push(performance.now() - started)
  }
  console.log(`[many] the rounds after somebody new: ${times.map(ms => ms.toFixed(0)).join(', ')} ms`)
  expect(mails.map(m => [m.to, m.subject])).toEqual([['nils@acme.test', 'Finance: more than 20 things wait']])
  expect(times[0]).toBeLessThan(5_000)
}, 60_000)
