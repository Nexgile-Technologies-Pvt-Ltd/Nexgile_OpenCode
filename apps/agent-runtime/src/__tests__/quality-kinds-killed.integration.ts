/**
 * Whole conversations, single answers and single calls (EVA-3, #2188), judged by the real program as processes of their own that are killed at moments that nobody chose: each piece of work is judged
 * once and counts once, and all kinds together never cost more than the money of the day.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { addPerson } from './callers.ts'
import { HelpdeskWorld, helpdeskIn, Talker } from './helpdesk.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { MovedClock, QualityWorld } from './quality-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(200_000)

const TALKS = 14
/** Each conversation has two answers and one call of a tool. Of every other one the person has nothing at the end. */
const PIECES = { answer: TALKS * 2, talk: TALKS, call: TALKS }
const [PROGRAMS, KILLS, MONEY] = [3, 18, 1]
const judge = (ready: string) => ({ judges: [{ ready, version: 1 }], percent: 100, atMost: 200 })
const HELP = { package: 'helpdesk', agent: 'refunds', money: String(MONEY), answers: judge('answers-question'), talks: judge('reached-the-goal'), calls: judge('gave-the-right-values') }

const desk = new HelpdeskWorld()
const judges = new QualityWorld()
let settings = ''
let t: TestInstallation
const running = new Set<OwnProcess>()

beforeAll(async () => {
  t = await createInstallation((text) => (settings = desk.settingsOfProcess(text)
    .replace('features: [chat]', 'features: [chat, quality]')
    .replace('    connections:\n      ledgerly:', `    quality: { help: ${JSON.stringify(HELP)} }\n    connections:\n      ledgerly:`)
    .replace('  connections:\n    own:', `  connections:\n    judges: { kind: openai-compatible, address: "${judges.judge.url}", key: none }\n    own:`)
    .replace('    finance: { main:', '    finance: { judge: { connection: judges, model: made-up-judge, prices: { input: "1.00", output: "2.00" } }, main:')))
  desk.script = ({ asked, answers }) => (asked.length === 1 && answers.length === 0 ? { tool: 'get-invoice', input: { invoiceId: 'INV-1' } } : 'We look into it.')
  judges.says = (text) => ({ level: text.includes('At the end of the conversation') && text.includes('still no parcel') ? 1 : 5, reason: 'So it is' })
  // yesterday people have talked, and nobody has looked at it yet
  const program = await t.start({ clock: new MovedClock(-86_400_000), fetch: desk.fetch, qualityTimes: { everyMs: 86_400_000 } })
  const jonas = await addPerson(program, 'Jonas', { finance: ['employee'] })
  await helpdeskIn(program, { signedAt: new Date(Date.now() - 2 * 86_400_000) })
  await Promise.all(Array.from({ length: TALKS }, async (_, index) => {
    const talker = new Talker(() => program, jonas)
    const first = await talker.begin('Is INV-1 paid?')
    await talker.answer(first)
    await talker.answer(await talker.send(first, index % 2 === 0 ? 'There is still no parcel.' : 'Thank you.'))
  }))
  await until('all runs are over', async () => (await t.owner`select 1 from runs where ended_at is null`).length === 0)
  await program.stop()
}, 90_000)
afterAll(async () => {
  killAll()
  await t?.drop()
  await Promise.all([desk.stop(), judges.stop()])
})

const start = async (): Promise<void> => void running.add(await startProcess(t, settings))
const rows = async <T>(query: Promise<unknown>): Promise<T[]> => (await query) as T[]
const byKind = async (state: string): Promise<Record<string, number>> => Object.fromEntries((await rows<{ kind: string; n: number }>(t.owner`
  select kind, count(*)::int as n from (select kind, state from quality_pieces union all select kind, state from quality_runs) x where state = ${state} group by kind`)).map(({ kind, n }) => [kind, n]))
const all = Object.values(PIECES).reduce((sum, one) => sum + one, 0)
const judged = async (): Promise<number> => Object.values(await byKind('judged')).reduce((sum, one) => sum + one, 0)
const spent = async () => (await rows<{ usd: number; held: number }>(t.owner`select coalesce((select sum(usd) from quality_costs), 0)::float8 as usd, (coalesce((select sum(held_usd) from quality_runs), 0) + coalesce((select sum(held_usd) from quality_pieces), 0))::float8 as held`))[0]!

test(`${all} pieces of three kinds are judged once each, while ${PROGRAMS} programs are killed ${KILLS} times`, async () => {
  judges.before = () => Bun.sleep(150 + Math.random() * 450)
  let mostSpent = 0
  const look = async () => {
    const { usd, held } = await spent()
    mostSpent = Math.max(mostSpent, usd + held)
  }
  // the time for which a piece belongs to a program that is gone, without the wait for it. The others lose what they have too, and hear of it
  const aQuarterLater = () => Promise.all([
    t.owner`update quality_runs set taken_until = case when taken_until is not null then now() end, next_at = null where state = 'waits'`,
    t.owner`update quality_pieces set taken_until = case when taken_until is not null then now() end, next_at = null where state = 'waits'`,
  ])
  let kills = 0
  await Promise.all(Array.from({ length: PROGRAMS }, async () => {
    for (await start(); kills < KILLS; await start()) {
      await Bun.sleep(300 + Math.random() * 900)
      if (++kills > KILLS) return
      const [one] = running
      running.delete(one!)
      await killProcess(one!)
      await look()
      await aQuarterLater()
    }
  }))
  let began = Date.now()
  await until('all are judged', async () => {
    await look()
    if (Date.now() - began > 5_000) {
      began = Date.now()
      await aQuarterLater()
    }
    return (await judged()) === all
  }, 90_000).catch(async (error: Error) => {
    throw new Error(`${error.message}: ${JSON.stringify([await byKind('judged'), await byKind('waits'), await byKind('none'), await spent(), [...running].map(({ lines }) => lines.filter(({ level }) => level !== 'info').slice(-4))])}`)
  })
  console.log(`${all} pieces, ${kills} kills, ${judges.asked.length} questions to the judge, ${mostSpent.toFixed(4)} US dollars at most`)

  expect(await byKind('judged')).toEqual(PIECES)
  const days = await rows<Record<string, unknown>>(t.owner`select kind, sum(there)::int as there, sum(chosen)::int as chosen, sum(judged)::int as judged, sum(low)::int as low, sum(score_sum)::float8 as sum from quality_kind_days group by kind order by kind`)
  expect(days).toEqual([
    { kind: 'answer', there: TALKS * 2, chosen: TALKS * 2, judged: TALKS * 2, low: 0, sum: TALKS * 10 },
    { kind: 'call', there: TALKS, chosen: TALKS, judged: TALKS, low: 0, sum: TALKS * 5 },
    { kind: 'talk', there: TALKS, chosen: TALKS, judged: TALKS, low: TALKS / 2, sum: (TALKS / 2) * 6 },
  ])
  expect(await rows(t.owner`select kind, sum(judged)::int as judged from quality_kind_day_scores group by kind order by kind`)).toEqual(Object.entries(PIECES).map(([kind, judged]) => ({ kind, judged })).toSorted((a, b) => (a.kind < b.kind ? -1 : 1)))
  expect(await rows(t.owner`select (select count(*) from quality_piece_scores)::int as pieces, (select count(*) from quality_scores)::int as answers`)).toEqual([{ pieces: TALKS * 2, answers: TALKS * 2 }])
  // each lot was drawn once, whichever program was the first
  expect(await rows(t.owner`select details ->> 'kind' as kind, count(*)::int as n from area_events where type = 'quality.sampled' group by 1 order by 1`)).toEqual([{ kind: 'answer', n: 1 }, { kind: 'call', n: 1 }, { kind: 'talk', n: 1 }])
  // what a killed program had set aside counts as spent, because a model may have answered: the purse holds all the same, and each kind has its part of it
  expect((await spent()).held).toBe(0)
  expect(mostSpent).toBeLessThanOrEqual(MONEY + 1e-9)
  expect(await rows(t.owner`select (select sum(usd) from quality_costs) = (select sum(usd) from quality_kind_costs) as "isSame"`)).toEqual([{ isSame: true }])
})
