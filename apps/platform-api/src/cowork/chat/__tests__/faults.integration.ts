/**
 * DOR-4 (#2309): what happens when something is taken away in the middle: a process at each step, the database for half a minute, the chat program for an
 * hour, a job of the queue; and 500 messages that come twice, in any order and ten minutes late, with four processes at them. The result is always that
 * of a quiet day: one thread, each word once, each message once. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Db } from '@nexgile/db'
import { chatWorld, hours, madeUpChat, type ChatWorld, type Room, type Spot, type Written } from '../../../../test/helpers/chat-world.ts'
import { createOrg, uniqueEmail } from '../../../../test/helpers/two-orgs.ts'
import { sweepChats, tidyChats } from '../jobs.ts'

setDefaultTimeout(120_000)
let W: ChatWorld<ReturnType<typeof madeUpChat>>
let real: Db
let n = 0
beforeAll(async () => {
  W = await chatWorld('chatfault', madeUpChat)
  for (const name of ['dana', 'ravi'] as const) await W.link(W.who[name], W.T.P[name])
  real = W.env.db
}, 120_000)
afterAll(() => W?.close())
beforeEach(() => {
  W.env.db = real
  W.errors.length = 0
})

async function channelWithRepository(): Promise<Room> {
  const room = { id: `C-${++n}`, name: `shop-${n}` }
  await W.hear(W.fake.added(room))
  const { id, version } = await W.room(room)
  expect((await W.api(W.T.P.admin, 'PATCH', `/chat-rooms/${id}`, { repositoryId: W.T.repos.app.id, shows: { code: true }, version })).status).toBe(200)
  return room
}
const spot = async (): Promise<Spot> => W.fake.thread(await channelWithRepository(), 't')
const write = (at: Spot, text: string, more: Partial<Written> = {}) => W.fake.write({ by: W.who.dana, in: at, text, ...more })

/** The same database, with other transactions. */
const withOrgOf = (withOrg: Db['withOrg']): Db => Object.create(real, { withOrg: { value: withOrg } }) as Db

class Killed extends Error {
  override readonly name = 'Killed'
}
/** The process ends at the n-th transaction of a chat job, before it is written down or right after. */
function killAt(nth: number, when: 'before' | 'after'): { reached: () => boolean } {
  let count = 0
  let reached = false
  W.env.db = withOrgOf(async (orgId, work, o) => {
    const isIt = !reached && ++count === nth
    if (isIt) reached = true
    if (isIt && when === 'before') throw new Killed('the process was stopped')
    const result = await real.withOrg(orgId, work, o)
    if (isIt) throw new Killed('the process was stopped')
    return result
  })
  return { reached: () => reached }
}

describe('a process is stopped at every step', () => {
  /** A chat program sends an event again until it hears that it was taken. */
  const hear = async (raw: ReturnType<typeof write>): Promise<void> => {
    if ((await W.post(raw)).status !== 200) expect((await W.post(raw)).status).toBe(200)
    await W.settle()
  }
  const flow = async (at: Spot): Promise<void> => {
    await hear(write(at, 'Repair the total'))
    const thread = W.last()
    await hear(write(at, 'With a test', { aside: true }))
    await W.asksFor([{ id: `ask-${n}`, action: 'run', what: 'bun test' }], thread)
    const asked = W.fake.shown(at).at(-1)!
    await hear(W.fake.press(W.who.dana, at, asked, 'Approve once'))
    await W.says({ ...W.T.report('finished', 'Done.'), needsYou: false, asks: undefined }, thread)
    await W.later(30_000)
  }
  // the same way without a stop, to compare with
  const seen = (at: Spot, room: string) => W.fake.shown(at).map((m) => [m.text.replaceAll(room, '#').replace(/^.*(less than a minute|\d+ min).*$/gim, '…'), m.buttons.map((b) => b.label)])

  for (const when of ['before', 'after'] as const) {
    test(`${when} what it did is written down: the end is the same as on a quiet day`, async () => {
      const quiet = await spot()
      await flow(quiet)
      const wanted = seen(quiet, quiet.room!.name)
      expect(wanted).toHaveLength(3)
      expect(W.errors).toEqual([])
      let steps = 0
      for (let nth = 1; ; nth++) {
        const at = await spot()
        const threads = W.T.at.size
        const approved = W.approvals.length
        const kill = killAt(nth, when)
        await flow(at)
        W.env.db = real
        if (!kill.reached()) break
        steps++
        expect([nth, W.T.at.size - threads, W.last().told.length, W.approvals.length - approved]).toEqual([nth, 1, 2, 1])
        expect([nth, seen(at, at.room!.name)]).toEqual([nth, wanted])
      }
      expect(steps).toBeGreaterThan(20)
      expect(W.errors.filter((e) => !e.includes('the process was stopped'))).toEqual([])
    })
  }

  test('a job of the queue is lost: what it left behind goes on within two minutes, and only where the switch is on', async () => {
    const at = await spot()
    await W.post(write(at, 'Repair the total'))
    await W.T.w.t.admin`delete from jobs where kind like 'cowork_chat.%'`
    await W.settle()
    expect(W.fake.shown(at)).toEqual([])
    // the rows have the clock of the tests, and so has the look
    expect(await sweepChats(real, W.T.w.clock.now, () => true)).toBe(0)
    W.T.w.clock.now += 61_000
    expect(await sweepChats(real, W.T.w.clock.now, () => false)).toBe(0)
    expect(await sweepChats(real, W.T.w.clock.now, W.env.enabled)).toBe(1)
    await W.T.w.t.admin`update jobs set status = 'done' where kind = 'cowork_chat.send' and status = 'queued'`
    await W.settle()
    expect(W.last().told[0]).toContain('Repair the total')
    // the same for what it wants to say
    await W.T.w.t.admin`delete from jobs where kind = 'cowork_chat.send'`
    const said = W.fake.shown(at).length
    await W.says(W.T.report('finished', 'Done.'))
    await W.T.w.t.admin`delete from jobs where kind = 'cowork_chat.send'`
    W.T.w.clock.now += 61_000
    await sweepChats(real, W.T.w.clock.now, W.env.enabled)
    await W.settle()
    expect(W.fake.shown(at).length).toBeGreaterThanOrEqual(said)
    expect(W.fake.shown(at).at(-1)!.text).toContain('Finished')
  })

  test('what stays as it is, hundreds of times, takes nobody its turn: not that of a halted organisation, and not what ends with an error each time', async () => {
    const at = await spot()
    await W.post(write(at, 'Repair the total'))
    const admin = W.T.w.t.admin
    await admin`delete from jobs where kind like 'cowork_chat.%'`
    W.T.w.clock.now += 61_000
    const queued = async () => ((await admin`select distinct org_id as org, payload->>'place' as place from jobs where kind = 'cowork_chat.hear' and status = 'queued'`) as Array<{ org: string; place: string }>)
    const own = ((await admin`select distinct place from cowork_chat_events where done_at is null and org_id = ${W.T.A}`) as Array<{ place: string }>).map((row) => row.place)
    expect(own).toHaveLength(1)
    const elsewhere = await createOrg(W.T.w, await W.T.w.signIn(uniqueEmail('elsewhere')), 'Elsewhere', `elsewhere-${Date.now().toString(36)}`)
    const then = new Date(W.T.w.clock.now - 3_600_000)
    await admin`
      with program as (
        insert into cowork_chat_programs (id, org_id, kind, outside_id, name, created_at, updated_at) select gen_random_uuid(), ${elsewhere.id}, kind, outside_id, name, ${then}, ${then} from cowork_chat_programs where id = ${W.programId} returning id)
      insert into cowork_chat_events (id, org_id, program_id, key, place, kind, written_at, heard_at) select gen_random_uuid(), ${elsewhere.id}, program.id, 'k' || n, 'place ' || n, 'message', ${then}, ${then} from program, generate_series(1, 12) n`
    try {
      await admin`update organizations set key_locked_at = now() where id = ${elsewhere.id}`
      expect(await sweepChats(real, W.T.w.clock.now, () => true, 2)).toBe(1)
      expect(await queued()).toEqual([{ org: W.T.A, place: own[0]! }])
      // halted no more: these twelve never end, and the thirteenth has its turn all the same
      await admin`delete from jobs where kind like 'cowork_chat.%'`
      await admin`update organizations set key_locked_at = null where id = ${elsewhere.id}`
      let rounds = 0
      do expect(await sweepChats(real, W.T.w.clock.now, () => true, 2)).toBe(2)
      while (!(await queued()).some(({ org }) => org === W.T.A) && ++rounds < 200)
      expect(rounds).toBeLessThan(200)
    } finally {
      await admin`delete from cowork_chat_programs where org_id = ${elsewhere.id}`
      await admin`delete from jobs where org_id = ${elsewhere.id}`
    }
    await W.settle()
    expect(W.last().told[0]).toContain('Repair the total')
  })
})

test('the database is away for 30 seconds: nothing is lost, nothing is twice', async () => {
  const at = await spot()
  const before = W.T.at.size
  let isAway = true
  W.env.db = withOrgOf((orgId, work, o) => (isAway ? Promise.reject(new Error('the database is away')) : real.withOrg(orgId, work, o)))
  const raw = write(at, 'Repair the total')
  // the chat program hears an error, and sends the event again, as all of them do
  expect((await W.post(raw)).status).toBe(500)
  isAway = false
  await W.post(raw)
  isAway = true
  const began = W.T.w.clock.now
  while (W.T.w.clock.now < began + 30_000) await W.later(3_000)
  expect(W.T.at.size).toBe(before)
  isAway = false
  await W.later(5 * 60_000)
  expect(W.T.at.size).toBe(before + 1)
  expect(W.fake.shown(at)).toHaveLength(1)
  expect(W.fake.shown(at)[0]!.text).toContain('Working')
})

test('a press that never gets through is given up at last, and the buttons are there again', async () => {
  const at = await spot()
  await W.hear(write(at, 'Repair the total'))
  await W.asksFor([{ id: 'ask-lost', action: 'run', what: 'bun test' }])
  const approved = W.approvals.length
  W.env.db = withOrgOf((orgId, work, o) => (o?.name === 'cowork_chat.approved' ? Promise.reject(new Error('it is broken')) : real.withOrg(orgId, work, o)))
  await W.hear(W.fake.press(W.who.dana, at, W.fake.shown(at).at(-1)!, 'Approve once'))
  expect(W.fake.shown(at).at(-1)).toMatchObject({ text: expect.stringContaining('answers …'), buttons: [{ label: 'Open in Cowork' }] })
  await W.later(hours(2))
  W.env.db = real
  await W.later(60_000)
  const asked = W.fake.shown(at).find((m) => m.text.includes('did not hear this answer'))!
  expect(asked.buttons.map((b) => b.label)).toContain('Approve once')
  // the workspace had heard it the first time, and took it once
  expect(W.approvals.length - approved).toBe(1)
  W.errors.length = 0
})

test('the chat program is away for an hour: the thread works on, and then its messages are there, in their order, each once', async () => {
  const at = await spot()
  await W.hear(write(at, 'Repair the total'))
  const thread = W.last()
  W.fake.fail(...Array.from({ length: 60 }, () => 'away' as const))
  await W.asksFor([{ id: 'ask-away', action: 'run', what: 'bun test' }])
  await W.says({ running: true, needsYou: false, asks: undefined })
  await W.says(W.T.report('finished', 'Done.'), thread)
  await W.later(hours(1))
  expect((await W.api(W.T.P.admin, 'GET', '/chat-programs')).body.items[0]).toMatchObject({ state: 'away' })
  W.fake.channel.faults.length = 0
  await W.later(hours(1))
  const texts = W.fake.shown(at).map((m) => m.text)
  expect(texts).toHaveLength(3)
  expect(texts[1]).toContain('Answered in Cowork.')
  expect(texts[2]).toContain('Finished')
  expect((await W.api(W.T.P.admin, 'GET', '/chat-programs')).body.items[0]).toMatchObject({ state: 'works' })
})

test('500 messages of 20 conversations, each twice, in any order and up to ten minutes late, with four processes: no wrong and no doubled action', async () => {
  const room = await channelWithRepository()
  const before = W.T.at.size
  const sent = W.fake.count()
  const now = W.T.w.clock.now
  let seed = 7
  const random = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647
  const spots = Array.from({ length: 20 }, (_, i) => W.fake.thread(room, `many-${i}`))
  const all = spots.flatMap((at, i) =>
    Array.from({ length: 25 }, (_, k) => ({ i, k, raw: write(at, `Word ${k} of ${i}.`, { at: new Date(now - 9 * 60_000 + k * 20_000), ...(k > 0 && k % 3 === 0 ? { by: W.who.ravi } : {}) }) })),
  )
  expect(all).toHaveLength(500)
  const shuffled = [...all, ...all].map((one) => ({ one, at: random() })).sort((a, b) => a.at - b.at).map(({ one }) => one)
  // the first message of each is there before the work begins, as it is when all come late together; the others come while it is under way
  await Promise.all(all.filter((one) => one.k === 0).map(async (one) => expect((await W.post(one.raw)).status).toBe(200)))
  for (let i = 0; i < shuffled.length; i += 100) {
    // a program may send 1,200 events in a minute
    W.T.w.clock.now += 6_000
    await Promise.all(shuffled.slice(i, i + 100).map(async (one) => expect((await W.post(one.raw)).status).toBe(200)))
    await W.settle(1_000, { workers: 4 })
  }
  await W.settle(20_000, { workers: 4 })
  expect(W.errors).toEqual([])
  expect(W.T.at.size - before).toBe(20)
  const threads = [...W.T.at.values()].slice(before)
  for (const thread of threads) {
    const i = Number(/of (\d+)\./.exec(thread.told[0]!)![1])
    expect(thread.told[0]).toContain(`Word 0 of ${i}.`)
    const words = thread.told.map((text) => /Word (\d+) of (\d+)\./.exec(text)!).map((m) => [Number(m[1]), Number(m[2])] as const)
    // each word of Dana once, none of another conversation, and none of Ravi, who is not in Dana's workspace
    expect(words.map(([, of]) => of).every((of) => of === i)).toBe(true)
    expect(words.map(([k]) => k).sort((a, b) => a - b)).toEqual(Array.from({ length: 25 }, (_, k) => k).filter((k) => k === 0 || k % 3 !== 0))
  }
  // one message for each thread, and one word to Ravi in each conversation within the hour
  expect(W.fake.count() - sent).toBe(40)
})

test('from the message to the first sign it takes less than three seconds for 95 of 100, with everything of this process in it', async () => {
  const room = await channelWithRepository()
  const took: number[] = []
  for (let i = 0; i < 40; i++) {
    const at = W.fake.thread(room, `fast-${i}`)
    const raw = write(at, `Repair ${i}`)
    const began = performance.now()
    await W.hear(raw)
    expect(W.fake.shown(at)).toHaveLength(1)
    took.push(performance.now() - began)
  }
  took.sort((a, b) => a - b)
  const p95 = took[Math.floor(took.length * 0.95)]!
  console.log(`first sign, without the way to the chat program: p50 ${took[20]!.toFixed(0)} ms, p95 ${p95.toFixed(0)} ms`)
  expect(p95).toBeLessThan(1_000)
})

test('off: nothing is heard, said or shown, and what was there goes on when it is on again', async () => {
  const at = await spot()
  await W.hear(write(at, 'Repair the total'))
  const thread = W.last()
  const count = W.fake.count()
  await W.flag('cloud.chat_programs', false)
  try {
    expect((await W.post(write(at, 'More'))).status).toBe(404)
    for (const path of ['/chat-programs', '/chat-rooms', '/chat-people']) expect([path, (await W.api(W.T.P.admin, 'GET', path)).body.error?.code]).toEqual([path, 'feature_disabled'])
    await W.says(W.T.report('finished', 'Done.'), thread)
    await W.later(60_000)
    expect(W.fake.count()).toBe(count)
    expect((await W.T.row(thread.outside.id)).state).toBe('finished')
  } finally {
    await W.flag('cloud.chat_programs', true)
  }
  await W.hear(write(at, 'And a test'))
  expect(thread.told).toHaveLength(2)
  // the switch of everything from outside carries it too, and is named
  await W.flag('cloud.start_outside', false)
  try {
    expect((await W.api(W.T.P.admin, 'GET', '/chat-programs')).body.error).toMatchObject({ code: 'feature_disabled', details: { flag: 'cloud.start_outside' } })
  } finally {
    await W.flag('cloud.start_outside', true)
  }
})

test('what people wrote goes two days after it was read, and a month later there is no row; nothing of it is in a log or in the audit log', async () => {
  const at = await spot()
  const secret = 'the-words-of-this-test'
  const lines: string[] = []
  const { info, warn } = W.env.logger
  Object.assign(W.env.logger, { info: (...a: unknown[]) => (lines.push(JSON.stringify(a)), info.apply(W.env.logger, a as never)), warn: (...a: unknown[]) => (lines.push(JSON.stringify(a)), warn.apply(W.env.logger, a as never)) })
  W.fake.fail('refused')
  await W.hear(write(at, `Repair ${secret}`))
  await W.says(W.T.report('finished', `Done with ${secret}.`))
  Object.assign(W.env.logger, { info, warn })
  expect(lines.length).toBeGreaterThan(0)
  expect(lines.join('\n')).not.toMatch(/the-words|Dana D/)
  const audits = JSON.stringify([...(await W.T.w.t.admin`select details from audit_events where org_id = ${W.T.A}`)])
  expect(audits).not.toContain(secret)
  const { admin } = W.T.w.t
  const left = async () => ((await admin`select (select count(*)::int from cowork_chat_events where content is not null and done_at is not null) as words, (select count(*)::int from cowork_chat_events) as events, (select count(*)::int from cowork_chat_messages where due_at is null) as messages`) as Array<{ words: number; events: number; messages: number }>)[0]!
  await tidyChats(real, W.T.w.clock.now + hours(47))
  expect((await left()).events).toBeGreaterThan(0)
  await tidyChats(real, W.T.w.clock.now + hours(49))
  expect((await left()).words).toBe(0)
  // the message of a thread that still works stays
  await tidyChats(real, W.T.w.clock.now + 31 * hours(24))
  expect(await left()).toEqual({ words: 0, events: 0, messages: 0 })
})
