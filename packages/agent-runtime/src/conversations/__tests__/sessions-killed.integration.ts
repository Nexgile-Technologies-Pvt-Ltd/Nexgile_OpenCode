/**
 * Conversations go to Vertex AI Sessions, go on, are deleted and come back while the programs that carry them are killed at a random moment (REM-1): each
 * message stands there once, what was deleted is gone, and nothing is lost here.
 */
import { expect, test } from 'bun:test'
import type { MessageTaken } from '../index.ts'
import { clockFrom, sessionsWorld } from './sessions-world.ts'
import { MIA, TalkWorld, textOf } from './world.ts'

const TALKS = 30
/** How often. The numbers of the plan are for 50 (`KILLS=50`). */
const KILLS = Number(process.env.KILLS ?? 12)
const THERE = Math.round(KILLS * 0.75)
const TIMES = 100

async function until(is: () => Promise<boolean>, within: number): Promise<boolean> {
  for (const last = performance.now() + within; performance.now() < last; await Bun.sleep(20)) if (await is()) return true
  return false
}

test(`${TALKS} conversations and ${KILLS} kills: no message is lost, and none stands there twice`, async () => {
  const t = await TalkWorld.open()
  await t.activate()
  t.says(['It is.'])
  const fast = { shows: t.w.clock.now().getTime(), at: Date.now(), times: TIMES }
  const s = await sessionsWorld(t, { clock: clockFrom(fast), isDirect: true })
  s.made.service.answersAfterMs = 4
  s.does.showsLateMs = 5_000
  s.does.pageSize = 7
  async function program() {
    const started = Bun.spawn([process.execPath, '--no-env-file', `${import.meta.dir}/sessions-program.ts`], { env: { ...process.env, CARRIER: JSON.stringify({ url: t.w.t.ownerUrl, folder: t.w.t.folder, clock: fast, env: s.made.env }) }, stdout: 'pipe', stderr: 'ignore' })
    await started.stdout.getReader().read()
    return started
  }
  let programs: Array<Awaited<ReturnType<typeof program>>> = []
  async function kill() {
    await Bun.sleep(Math.random() * 120)
    const killed = programs.shift()!
    killed.kill('SIGKILL')
    await killed.exited
    programs.push(await program())
  }
  const answered = async (one: MessageTaken): Promise<MessageTaken> => (await t.answer(one), one)
  const counts = async () => (await s.state())?.talks
  const isSettled = async () => {
    const now = await counts()
    return now?.waits === 0 && now.goes === 0
  }
  /** What stands here, as the service has to show it. */
  const here = async (): Promise<string[][]> => {
    const all = await t.talks.mine('finance', MIA.id, { limit: 100 })
    return (await Promise.all(all.map(async ({ id }) => (await t.talks.messages('finance', MIA.id, id, { after: 0 }))!.messages.map((one) => `${one.role === 'person' ? 'user' : 'refunds'}: ${textOf(one)}`)))).toSorted()
  }
  try {
    const all = await Promise.all(Array.from({ length: TALKS }, async (_, at) => answered(await t.begin(`Question ${at}.`))))
    await s.connect()
    programs = await Promise.all([program(), program()])
    let [kills, deleted] = [0, 0]
    for (; kills < THERE; kills++) {
      if (kills % 3 === 0) s.does.losesAnswers = 1
      // the first ones go on, and from the end one after the other is deleted
      await answered(await t.send(all[kills % 10]!.conversation, `And ${kills}?`))
      if (kills % 2 === 0 && kills / 2 < 15) {
        expect(await t.talks.remove('finance', MIA.id, all[TALKS - 1 - kills / 2]!.conversation)).toBe(true)
        deleted++
      }
      await kill()
    }
    s.does.losesAnswers = 0
    expect(await until(isSettled, 90_000)).toBe(true)
    const kept = await here()
    expect(kept).toHaveLength(TALKS - deleted)
    expect(s.there().toSorted()).toEqual(kept)
    expect((await counts())!.there).toBe(kept.length)

    // and everything goes there, while the last ones are still on their way
    for (; kills < KILLS; kills++) {
      await answered(await t.send(all[kills % 5]!.conversation, `Last ${kills}.`))
      if (kills === Math.floor((THERE + KILLS) / 2)) await s.leave()
      await kill()
    }
    expect(await until(async () => (await s.state()) === null, 60_000)).toBe(true)
    expect([s.there(), (await here()).length]).toEqual([[], kept.length])
    const [left] = (await t.w.sql`select count(*)::int as count from talks_outside`) as [{ count: number }]
    expect(left.count).toBe(0)
  } finally {
    for (const one of programs) one.kill('SIGKILL')
    await s.close()
    await t.drop()
  }
}, 200_000 + KILLS * 4_000)
