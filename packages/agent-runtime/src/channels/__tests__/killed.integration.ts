/** 500 questions, while the program that answers them is killed again and again at a random moment: each is asked once, and answered once, in its order. */
import { SQL } from 'bun'
import { expect, test } from 'bun:test'
import { systemClock } from '../../clock/index.ts'
import { createTestStore } from '../../store/testing/index.ts'
import { linkChannelPerson, putPerson, seeChannelPerson, setChannels } from '../../store/index.ts'
import { ChannelDesk } from '../desk.ts'
import { MadeUpChannel, MadeUpTalks, saying } from '../testing/index.ts'
import type { Turn } from '../talks.ts'
import { KEYS, SECRET } from './world.ts'

const PLACES = 25
const EACH = 20
const KILLS = 50
const LEASE_MS = 1000

test('500 answers and 50 kills: none is lost, none comes twice', async () => {
  const t = await createTestStore({ connections: 10 })
  const sql = new SQL(t.ownerUrl, { max: 1 })
  const chat = new MadeUpChannel('chat', SECRET, () => new Date())
  const talks = new MadeUpTalks()
  // a kill can come before a call has done something, and after it
  const slowly = () => Bun.sleep(Math.random() * 12)
  // every fifth answer grows first
  const looks = new Map<string, number>()
  const turnOf = async (at: { conversation: string; turn: string }): Promise<Turn> => {
    const look = (looks.get(at.turn) ?? 0) + 1
    looks.set(at.turn, look)
    const { said, turn } = talks.turns.get(at.turn)!
    return Number(said.text) % 5 === 0 && look === 1 ? { kind: 'works', answer: saying(`About "${said.text}", as far as it is written`, { seenBy: said.seenBy }) } : turn
  }
  const server = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(request) {
      const body = (await request.json()) as never
      await slowly()
      const what = new URL(request.url).pathname.slice(1) as 'answer' | 'change' | 'find' | 'say' | 'turn'
      const { place, id, key, message } = body as { place: string; id: string; key: string; message: { text: string } }
      if (what === 'change') await chat.change(place, id, message)
      const result = what === 'change' ? {} : what === 'answer' ? { id: await chat.answer(place, message, key) } : what === 'find' ? { id: await chat.find(place, key) } : what === 'say' ? await talks.say({ ...(body as object), files: [], person: { id: 'ada', roles: [] } } as never) : await turnOf(body)
      await slowly()
      return Response.json(result)
    },
  })
  let kills = 0
  try {
    const at = new Date()
    await t.store.asAdministrator((tx) => putPerson(tx, { id: 'ada', issuer: 'https://id.example.com', subject: 'ada', email: 'ada@acme.test', name: 'Ada', at }))
    await sql`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values ('finance', 'ada', 'operator', 'hand', 'test', now())`
    await t.store.inArea('finance', async (tx) => {
      await setChannels(tx, ['chat'], at)
      const { id } = await seeChannelPerson(tx, { id: 'link', kind: 'chat', outsideId: 'T1/mia', name: 'Mia', privatePlace: null, at })
      await linkChannelPerson(tx, id, 'ada', at)
    })
    const door = new ChannelDesk({ store: t.store, clock: systemClock, keys: KEYS, talks, address: 'https://agents.acme.test', channels: new Map([['finance', [{ channel: chat, agents: ['help.desk'] }]]]), log: { warn: () => {} } })
    for (let n = 0; n < EACH; n++) {
      await Promise.all(Array.from({ length: PLACES }, (_, p) => door.take('finance', 'chat', chat.event({ key: `${p}-${n}`, text: `${n}`, place: { id: `group:${p}`, isPrivate: false } }))))
    }
    const work = async () => {
      const program = Bun.spawn([process.execPath, '--no-env-file', `${import.meta.dir}/desk-program.ts`], { env: { ...process.env, DESK: JSON.stringify({ url: t.ownerUrl, folder: t.folder, server: server.url.origin, leaseMs: LEASE_MS }) }, stdout: 'pipe', stderr: 'inherit' })
      const reader = program.stdout.getReader()
      await reader.read()
      return program
    }
    // so that something is left for each kill
    const share = (PLACES * EACH) / KILLS
    // two at the same time, as an installation has them
    const [stays, ...first] = await Promise.all([work(), work()])
    let programs = [stays!, ...first]
    while (kills < KILLS) {
      const until = performance.now() + 10_000
      while (chat.sent.length < Math.min(kills * share, PLACES * EACH - 1) && performance.now() < until) await Bun.sleep(2)
      await Bun.sleep(Math.random() * 40)
      const killed = programs.shift()!
      killed.kill('SIGKILL')
      await killed.exited
      kills += 1
      programs = [...programs, await work()]
    }
    const end = performance.now() + 30_000
    while (performance.now() < end && (await sql`select 1 from channel_events where state <> 'done' union all select 1 from channel_messages where state in ('waits', 'sending') limit 1`).length > 0) await Bun.sleep(50)
    await Bun.sleep(LEASE_MS + 500)
    for (const program of programs) program.kill('SIGKILL')
    await Promise.all(programs.map(({ exited }) => exited))
    expect(talks.said).toHaveLength(PLACES * EACH)
    for (let p = 0; p < PLACES; p++) expect(chat.in(`group:${p}`)).toEqual(Array.from({ length: EACH }, (_, n) => `About "${n}"`))
    expect(await sql`select 1 from channel_events where state <> 'done'`).toHaveLength(0)
    expect(chat.sent.filter(({ changed }) => changed > 0).length).toBeGreaterThan(PLACES)
  } finally {
    await server.stop(true)
    await sql.close()
    await t.drop()
  }
}, 180_000)
