/**
 * Approvals answered in Slack and in Teams (CHN-5, #1993) with the real program, as processes of their own that are killed again and again while refunds
 * are asked for and people press the buttons. Each refund is booked once, or not at all after a no, and no card keeps its buttons. Nobody has two cards about
 * one, but for Teams: it cannot say whether it has a message, so one that was on its way when its program was killed is sent again (docs/agents/channels.md).
 * `KILLS=50` kills them more often than every run of the tests does.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import type { Chat, Shown } from './cards-there.ts'
import { CardsWorld } from './cards-world.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(900_000)

const KILLS = Number(process.env.KILLS ?? 5)
const [YES, NO] = ['Yes, once, with these values', 'No']
const PEOPLE: ReadonlyArray<[key: string, chat: Chat]> = [['olivia', 'slack'], ['victor', 'slack'], ['eddie', 'teams'], ['adam', 'teams']]
const w = new CardsWorld()
const running = new Set<{ url: string }>()
let door: ReturnType<typeof Bun.serve>

beforeAll(async () => {
  await w.open()
  const program = await w.startProgram()
  // the chat programs know one address, behind which any program answers
  door = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(request) {
      const body = await request.arrayBuffer()
      for (const last = Date.now() + 2_800; Date.now() < last; await Bun.sleep(30)) {
        const one = [...running][Math.floor(Math.random() * running.size)]
        const answer = one && (await fetch(one.url + new URL(request.url).pathname, { method: 'POST', headers: request.headers, body }).catch(() => null))
        if (answer && answer.status < 500) return new Response(await answer.arrayBuffer(), { status: answer.status, headers: answer.headers })
      }
      return new Response(null, { status: 503 })
    },
  })
  running.add(program)
  await w.sendTo(`http://127.0.0.1:${door.port}`)
  await w.begin(program)
  for (const [key, chat] of PEOPLE) await w.linked(program, key, chat, 'finance-lead')
  await program.stop()
  running.delete(program)
}, 90_000)
afterAll(async () => {
  killAll()
  await door?.stop(true)
  await w.close()
})

test('programs are killed at random places while finance answers in two chat programs: nothing is booked twice, and nothing is lost', async () => {
  let falls = 0
  const loops = Array.from({ length: 2 }, async (_, n): Promise<OwnProcess> => {
    await Bun.sleep(n * 400)
    for (;;) {
      const program = await startProcess(w.t, w.settings)
      running.add(program)
      await Bun.sleep(300 + Math.random() * 6_000)
      if (falls >= KILLS) return program
      falls += 1
      running.delete(program)
      await killProcess(program)
    }
  })

  const about = (number: string) => ({ words }: Shown) => words.includes(`${number}\n`)
  const newest = ([key, chat]: (typeof PEOPLE)[number], number: string): Shown | undefined => w.shown(chat, key).findLast((one) => about(number)(one) && one.words.includes('Book a refund'))
  /** Somebody else was faster than the card of this person. */
  const isOver = async (number: string): Promise<boolean> => ((await w.t.owner`select 1 from approvals a join runs r on r.id = a.run_id join cases c on c.id = r.case_id where c.key = ${number} and a.state <> 'open'`) as unknown[]).length > 0
  const refunds: Array<{ number: string; invoice: string; answer: string }> = []
  /** One after the other, each with somebody who presses, and in half of them with a second person who does it in the same moment. */
  const line = async (name: string): Promise<void> => {
    for (let n = 0; falls < KILLS || n < 3; n++) {
      const [number, invoice, answer] = [`letter-${name}-${n}`, await w.newInvoice(), Math.random() < 0.8 ? YES : NO]
      refunds.push({ number, invoice, answer })
      // the same number is the same case, so whoever has heard nothing asks again
      await until(`${number} is taken`, async () => {
        const one = [...running][0]
        return one !== undefined && (await w.start(one as Program, number, invoice, '600.00').then(() => true, () => false))
      }, 60_000)
      const who = PEOPLE.toSorted(() => Math.random() - 0.5).slice(0, Math.random() < 0.5 ? 1 : 2)
      await Promise.all(who.map(async (person) => {
        await until(`${person[0]} has the card about ${number}`, async () => newest(person, number) !== undefined || (await isOver(number)), 120_000)
        await until(`the answer about ${number} is taken`, async () => {
          const now = newest(person, number)
          if (now === undefined) return true
          if (!now.buttons.includes(answer)) return now.buttons.length === 0
          await w.press(person[1], person[0], now, answer, { 'field:why': 'As the rule says.' }).catch(() => null)
          await Bun.sleep(1_500)
          return false
        }, 180_000)
      }))
    }
  }
  await Promise.all(['a', 'b', 'c'].map(line)).catch(async (error) => {
    console.log(JSON.stringify(await w.t.owner`select r.id, r.state, c.key, r.created_at, (select count(*)::int from approvals a where a.run_id = r.id) as approvals, (select json_agg(json_build_object('s', s.step, 'st', s.state, 'u', s.until)) from run_steps s where s.run_id = r.id) as steps from runs r join cases c on c.id = r.case_id order by r.created_at desc limit 4`.catch(String), null, 1))
    console.log(falls, JSON.stringify(await w.t.owner`select c.id, c.kind, c.channel_person_id, c.state, c.result, c.round, c.wanted, c.version, c.look_at, c.tries, c.takes, c.asked_at, c.sent_at, m.state as mstate, m.outside_id, m.next_at, m.tries as mtries, m.result as mresult, now() from channel_cards c left join channel_messages m on m.key = 'card:' || c.id || ':' || c.round order by c.asked_at desc limit 8`, null, 1).slice(0, 6000))
    console.log(JSON.stringify(await w.t.owner`select id, kind, state, tries, next_at, received_at, result from channel_events order by received_at desc limit 6`.catch(String)))
    console.log(JSON.stringify(PEOPLE.map(([key, chat]) => [key, w.shown(chat, key).slice(-2)])).slice(0, 5000))
    throw error
  })
  const last = await Promise.all(loops)

  await until('every refund that got a yes is booked', async () => refunds.every(({ invoice, answer }) => answer === NO || w.bookedFor(invoice).length > 0), 120_000)
  // a killed program held what it had begun for a minute at most
  await until('nothing waits to be said', async () => ((await w.t.owner`select 1 from channel_messages where state in ('waits', 'sending') union all select 1 from channel_cards where about = 'approval' and state = 'open' limit 1`) as unknown[]).length === 0, 150_000)
  // somebody has answered before this person had a card, or they had twenty in ten minutes: then no message says anything of it
  const never = (await w.t.owner`select c.result, p.outside_id as who, c.id from channel_cards c join channel_people p on p.area_id = c.area_id and p.id = c.channel_person_id where c.round = 0`) as Array<{ result: string; who: string }>
  let [twice, none] = [0, 0]
  for (const { number, invoice, answer } of refunds) {
    expect([number, w.bookedFor(invoice).length]).toEqual([number, answer === YES ? 1 : 0])
    for (const person of PEOPLE) {
      const cards = w.shown(person[1], person[0]).filter((one) => about(number)(one) && one.words.includes('Book a refund'))
      // the last one is the one that the Runtime knows
      expect([number, person[0], cards.at(-1)?.buttons ?? []]).toEqual([number, person[0], []])
      if (person[1] === 'slack') expect([number, person[0], cards.length <= 1]).toEqual([number, person[0], true])
      if (cards.length === 0) none += 1
      else twice += cards.length - 1
    }
  }
  expect([none, never.map(({ result }) => result).filter((result) => result !== 'over' && result !== 'too_many')]).toEqual([never.length, []])
  const [{ n }] = (await w.t.owner`select count(*)::int as n from decisions`) as [{ n: number }]
  expect(n).toBe(refunds.length)
  console.log(`${falls} programs killed, ${refunds.length} refunds, ${refunds.filter(({ answer }) => answer === YES).length} booked once each, ${twice} cards that Teams has twice, ${none} that nobody needed any more`)
  for (const program of last) await killProcess(program)
})
