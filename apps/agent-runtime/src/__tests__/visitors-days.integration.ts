/**
 * People without an account and time (#2177): a day has 23 or 25 hours when the clocks change, a talk goes after its days with everything of its
 * visitor, and after a backup was brought back whoever has talked before finds the talk.
 */
import { SQL } from 'bun'
import { spawnSync } from 'node:child_process'
import { afterEach, expect, setDefaultTimeout, test } from 'bun:test'
import type { PublicTerms } from '@nexgile/agent-runtime/public-agents'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { MovedClock } from './quality-world.ts'
import { serverOfPrograms } from './server-of-programs.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { codeTo, LampWorld, lampsIn, openLamps, soon, Visitor } from './visitors-world.ts'

setDefaultTimeout(90_000)
const HOUR = 3_600_000

const ends: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const end of ends.splice(0).reverse()) await end()
})

interface Shop { t: TestInstallation; world: LampWorld; clock: MovedClock; program: Program; start(): Promise<Program> }
/** The shop is in Berlin, and its agent is open since this moment. */
async function shopOpen(at: string, terms: Partial<PublicTerms>): Promise<Shop> {
  const world = new LampWorld()
  ends.push(() => world.stop())
  const t = await createInstallation(world.settings, undefined, { off: { sales: 'as-written' } })
  ends.push(() => t.drop())
  const clock = new MovedClock(new Date(at).getTime() - Date.now())
  const start = () => t.start({ fetch: world.fetch, clock, publicAgentsTimes: { lookEveryMs: 100, cleanEveryMs: 100 } })
  const program = await start()
  await lampsIn(program)
  await openLamps(program, await addPerson(program, 'Ada', { finance: ['administrator'] }), terms)
  world.model.script = () => 'Good morning.'
  return { t, world, clock, program, start }
}

test.each([
  ['23 hours', '2027-03-27T23:05:00Z', '2027-03-28T21:55:00Z', '2027-03-28T22:05:00Z'],
  ['25 hours', '2026-10-24T22:05:00Z', '2026-10-25T22:55:00Z', '2026-10-25T23:05:00Z'],
])('a day of %s is one day: what a visitor and all together may write is there again at midnight in Berlin, and not an hour before or after', async (_, morning, evening, next) => {
  const { t, clock, program } = await shopOpen(morning, { perVisitor: 2, forAll: 3 })
  const [nora, omar, lea] = [new Visitor(() => program), new Visitor(() => program), new Visitor(() => program)]
  const refused = { status: 429, body: { error: { reason: 'limit' } } }
  const { talk } = await nora.talk('One')
  await nora.talk('Two', talk)
  await omar.talk('Three')
  clock.goTo(new Date(evening))
  expect(await nora.send('Four', { talk })).toMatchObject(refused)
  expect(await lea.send('Four')).toMatchObject(refused)
  clock.goTo(new Date(next))
  expect((await nora.talk('Four', talk)).answer).toBe('Good morning.')
  await lea.talk('Five')
  const days = (await t.owner`select day::text as day, count::int as count from public_counts where what = 'messages' and who = '' order by day`) as Array<{ day: string; count: number }>
  expect(days).toEqual([{ day: evening.slice(0, 10), count: 3 }, { day: next.slice(0, 8) + String(Number(evening.slice(8, 10)) + 1).padStart(2, '0'), count: 2 }])
})

/** What is over is deleted once in an hour. A program that was at it when the clock was moved does it an hour later, so the time goes on here. */
async function hoursLater(what: string, clock: MovedClock, ask: () => Promise<boolean>): Promise<void> {
  let tries = 0
  await soon(what, async () => {
    if (await ask()) return true
    if (++tries % 100 === 0) clock.goTo(new Date(clock.now().getTime() + HOUR))
    return null
  })
}

test('a talk goes after the days that the administrator has said, and then nothing is left of its visitor', async () => {
  const { t, clock, program } = await shopOpen('2027-01-04T08:00:00Z', { keepDays: 2 })
  const [nora, omar] = [new Visitor(() => program), new Visitor(() => program)]
  const { talk } = await nora.talk('A long time ago')
  const early = (await omar.talk('Hello')).talk
  clock.goTo(new Date('2027-01-05T20:00:00Z'))
  // whoever writes again keeps it
  const late = (await omar.talk('Hello again', early)).talk
  expect(late).toBe(early)
  expect((await nora.ask('GET', `/talks/${talk}`)).status).toBe(200)
  clock.goTo(new Date('2027-01-06T09:30:00Z'))
  await hoursLater('the talk of Nora is gone', clock, async () => (await nora.ask('GET', `/talks/${talk}`)).status === 404)
  expect((await omar.ask('GET', `/talks/${early}`)).body.messages).toHaveLength(2)
  await hoursLater('Nora is gone', clock, async () => (await t.owner`select count(*)::int as n from public_visitors`)[0].n === 1)
  clock.goTo(new Date('2027-01-09T08:00:00Z'))
  const left = async () => (await t.owner`select (select count(*) from public_visitors)::int as visitors, (select count(*) from public_talks)::int as talks, (select count(*) from conversations)::int as conversations`)[0]
  await hoursLater('everything is gone', clock, async () => Object.values(await left()).every((n) => n === 0))
  // the same browser comes back as somebody new
  expect((await nora.talk('Here I am')).answer).toBe('Good morning.')
})

test('a backup is brought back into another database: whoever has talked finds the talk, what is proven is proven, and the agent is open', async () => {
  const { t, world, program, start } = await shopOpen('2027-01-04T08:00:00Z', { sites: ['https://shop.example'] })
  world.model.script = ({ answers }) => (answers.length > 0 ? `I got: ${answers.at(-1)}` : { tool: 'get-order', input: { orderId: 'L-1001' } })
  const nora = new Visitor(() => program)
  const { talk, proofs: [proof] } = await nora.talk('Where is L-1001?')
  expect((await nora.ask('POST', `/talks/${talk}/proofs/${proof!.id}`, { typed: await codeTo(t.folder, 'nora@visitor.test') })).body.result).toBe('proven')
  const before = await nora.talk('Once more', talk)
  expect(before.answer).toContain('2027-01-04')
  await program.stop()

  const copy = `nexgile_test_copy_${crypto.randomUUID().slice(0, 8)}`
  const server = await serverOfPrograms()
  ends.push(() => server.stop())
  const admin = new SQL(server.adminUrl, { max: 1 })
  const old = { ...t.env }
  // logins belong to a server, and are not in the copy of a database
  const { username, password } = new URL(old.DB_URL!)
  if (server.isOwn) await admin.unsafe(`create role nexgile_agents nologin; create role ${username} login password '${password}' in role nexgile_agents`)
  await admin.unsafe(`create database ${copy} template template0`)
  ends.push(async () => {
    await admin.unsafe(`drop database if exists ${copy} with (force)`)
    await admin.close()
  })
  const at = { pathname: `/${copy}`, host: new URL(server.adminUrl).host }
  const copied = { DB_URL: Object.assign(new URL(old.DB_URL!), at).href, DB_OWNER_URL: Object.assign(new URL(server.adminUrl), at).href }
  const made = spawnSync('sh', ['-c', 'pg_dump -Fc -d "$OLD" | pg_restore --exit-on-error -d "$NEW"'], { encoding: 'utf8', env: { PATH: server.PATH, OLD: old.DB_OWNER_URL!, NEW: copied.DB_OWNER_URL } })
  expect({ status: made.status, stderr: made.stderr }).toEqual({ status: 0, stderr: '' })
  Object.assign(t.env, copied)
  const second = await start()
  ends.push(() => second.stop())

  const back = new Visitor(() => second, { secret: nora.secret })
  expect((await back.ask('GET')).body.face.state).toBe('open')
  expect((await back.ask('GET', `/talks/${talk}`)).body.messages.map(({ said, answer }: { said: string; answer: string }) => [said, answer])).toEqual([['Where is L-1001?', expect.stringContaining('needs_proof')], ['Once more', before.answer]])
  const after = await back.talk('And now?', talk)
  expect(after).toMatchObject({ answer: expect.stringContaining('2027-01-04'), proofs: [] })
  expect((await new Visitor(() => second).ask('GET', `/talks/${talk}`)).status).toBe(404)
})
