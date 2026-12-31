/** Approvals as cards, while the program that makes and changes them is killed again and again at a random moment: each card is there once, each answer counts once, and no button is left. */
import { expect, test } from 'bun:test'
import { peopleWorld, refundRequest } from '../../people/__tests__/world.ts'
import { setAskingChannels, setChannels } from '../../store/index.ts'
import type { Message } from '../../chat/index.ts'
import { ChannelDesk } from '../desk.ts'
import { MadeUpChannel, MadeUpTalks } from '../testing/index.ts'
import { KEYS, SECRET } from './world.ts'

const APPROVALS = 150
const KILLS = 50
const LEASE_MS = 1000

test(`${APPROVALS} approvals for two people each, and ${KILLS} kills: no card is lost or comes twice, and one answer holds`, async () => {
  const w = await peopleWorld({ connections: 10 })
  w.clock.now = () => new Date()
  w.clock.at = Date.now()
  const chat = new MadeUpChannel('chat', SECRET, () => new Date())
  // a kill can come before a call has done something, and after it
  const slowly = () => Bun.sleep(Math.random() * 10)
  const server = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(request) {
      const { place, id, key, message } = (await request.json()) as { place: string; id: string; key: string; message: Message }
      await slowly()
      const what = new URL(request.url).pathname.slice(1)
      if (what === 'change') await chat.change(place, id, message)
      const result = what === 'answer' ? { id: await chat.answer(place, message, key) } : what === 'find' ? { id: await chat.find(place, key) } : {}
      await slowly()
      return Response.json(result)
    },
  })
  const programs: Array<ReturnType<typeof Bun.spawn>> = []
  try {
    const at = new Date()
    await w.t.store.inArea('finance', async (tx) => {
      await setChannels(tx, ['chat'], at)
      await setAskingChannels(tx, ['chat'], at)
    })
    // more than twenty cards in ten minutes would be none, so many people have two each
    const people = Array.from({ length: APPROVALS / 5 }, (_, n) => `lead-${n}`)
    for (const [n, person] of people.entries()) {
      await w.sql`insert into people (id, issuer, subject, email, name, created_at, last_seen_at) values (${person}, 'https://id.example.com', ${person}, ${`${person}@acme.test`}, ${person}, now(), now())`
      await w.give(person, `leads-${Math.floor(n / 2)}`)
      await w.sql`insert into channel_people (area_id, id, kind, outside_id, name, private_place, person_id, linked_at, first_at, last_at) values ('finance', ${person}, 'chat', ${`T1/${person}`}, ${person}, ${`dm:T1/${person}`}, ${person}, now(), now(), now())`
    }
    const door = new ChannelDesk({ store: w.t.store, clock: { now: () => new Date(), waitUntil: () => Bun.sleep(5) }, keys: KEYS, talks: new MadeUpTalks(), address: 'https://agents.acme.test', channels: new Map([['finance', [{ channel: chat, agents: ['help.desk'] }]]]), log: { warn: () => {} } })
    const work = async () => {
      const program = Bun.spawn([process.execPath, '--no-env-file', `${import.meta.dir}/desk-program.ts`], { env: { ...process.env, DESK: JSON.stringify({ url: w.t.ownerUrl, folder: w.t.folder, server: server.url.origin, leaseMs: LEASE_MS }) }, stdout: 'pipe', stderr: 'inherit' })
      programs.push(program)
      await program.stdout.getReader().read()
      return program
    }
    const all: string[] = []
    let [isOver, presses] = [false, 0]
    const asking = (async () => {
      for (let n = 0; n < APPROVALS; n++) {
        const role = `role:leads-${n % (people.length / 2)}`
        const { approvalId } = await w.approvals.ask(refundRequest(w, await w.newRun(), { requestKey: `refund/${n}`, people: { role, standInRole: null, deadline: new Date(Date.now() + 3_600_000).toISOString(), end: new Date(Date.now() + 3_600_000).toISOString() } }))
        all.push(approvalId)
        await Bun.sleep(80)
      }
    })()
    // everybody presses what they have before them, both people of a role, sometimes twice, and some answer in the Console
    const pressed = new Set<string>()
    const pressing = (async () => {
      while (!isOver) {
        for (const one of chat.sent) {
          const yes = one.message.buttons?.find((button) => 'choice' in button)
          if (!yes || !('choice' in yes) || pressed.has(yes.choice) || Math.random() > 0.3) continue
          pressed.add(yes.choice)
          for (let n = 0; n < (Math.random() < 0.3 ? 2 : 1); n++) await door.take('finance', 'chat', chat.event({ key: `p${(presses += 1)}`, person: { id: one.place.slice(3), name: 'x' }, choice: yes.choice }))
        }
        if (all.length > 0 && Math.random() < 0.05) {
          const n = Math.floor(Math.random() * all.length)
          await w.approvals.decide({ areaId: 'finance', approvalId: all[n]!, person: `lead-${(n % (people.length / 2)) * 2}`, answer: 'yes', reason: null })
        }
        await Bun.sleep(20)
      }
    })()
    let running: Array<Awaited<ReturnType<typeof work>>> = await Promise.all([work(), work()])
    for (let kills = 0; kills < KILLS; kills++) {
      await Bun.sleep(100 + Math.random() * 150)
      const killed = running.shift()!
      killed.kill('SIGKILL')
      await killed.exited
      running = [...running, await work()]
    }
    await asking
    const end = performance.now() + 40_000
    const isLeft = async () => (await w.sql`select 1 from channel_events where state <> 'done' union all select 1 from channel_messages where state in ('waits', 'sending') union all select 1 from channel_cards where state = 'open' limit 1`).length > 0
    while (performance.now() < end && (await isLeft())) await Bun.sleep(100)
    isOver = true
    await pressing
    await Bun.sleep(LEASE_MS + 500)
    expect(await isLeft()).toBe(false)
    const cards = chat.sent.filter(({ message }) => message.card)
    // the ones that were decided in the Console before their card was sent need none
    const [{ all: wanted, early }] = await w.sql`select count(*)::int as all, count(*) filter (where c.round = 0 or m.result = 'never_was_there')::int as early from channel_cards c left join channel_messages m on m.key = 'card:' || c.id || ':1'`
    expect(wanted).toBe(APPROVALS * 2)
    expect(early).toBeLessThan(APPROVALS / 2)
    expect(cards).toHaveLength(APPROVALS * 2 - early)
    expect(new Set(cards.map(({ key }) => key)).size).toBe(cards.length)
    expect(cards.filter(({ message }) => message.buttons?.some((button) => 'choice' in button))).toEqual([])
    expect([...(await w.sql`select approval_id, count(*)::int as n from decisions group by approval_id having count(*) <> 1`)]).toEqual([])
    expect(await w.sql`select 1 from decisions`).toHaveLength(APPROVALS)
    expect((await w.sql`select 1 from approvals where state = 'given'`)).toHaveLength(APPROVALS)
    expect((await w.sql`select 1 from decisions where channel = 'chat'`).length).toBeGreaterThan(APPROVALS / 2)
    expect([...(await w.sql`select code from troubles where code like 'channel.%'`)]).toEqual([])
  } finally {
    for (const program of programs) program.kill('SIGKILL')
    await Promise.all(programs.map(({ exited }) => exited))
    await server.stop(true)
    await w.drop()
  }
}, 180_000)
