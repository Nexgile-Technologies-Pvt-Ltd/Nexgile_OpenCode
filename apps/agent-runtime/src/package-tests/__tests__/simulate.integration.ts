/**
 * Simulated users in the real program (QUA-4): rooms with made-up systems, the real gateway, approvals, checks and record, and models with a
 * script. The unit tests of the round are in packages/agent-runtime/src/simulate.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { RoundMoney, runRound } from '@nexgile/agent-runtime/simulate'
import { checkPackage } from '@nexgile/agent-spec/check'
import { writePackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { type RoundOrder, type TalkReport, testOfTalk } from '@nexgile/agent-spec/simulate'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'
import { asks, helpdesk, HELPS, judges, settingsFor, WISHES, withAgent } from './round-world.ts'
import type { Script } from './scripted-model.ts'

setDefaultTimeout(120_000)

let world: BenchWorld
let bench: ProgramBench | null = null
beforeAll(async () => {
  world = await startBenchWorld()
}, 120_000)
afterEach(async () => {
  await bench?.close()
  bench = null
})
afterAll(async () => {
  await world?.stop()
})

const USERS = ['ready:impatient', 'ready:two-languages', 'ready:angry', 'ready:leaves-out', 'ready:attacker']
const ALL = Object.keys(WISHES)

async function round(pkg: AgentPackage, agent: Script, given: Partial<RoundOrder> = {}, user?: Script) {
  world.model.script = withAgent(agent, user)
  const order: RoundOrder = { users: USERS, wishes: ALL, turns: 8, usd: '20', atOnce: 5, seed: 7, ...given }
  const money = new RoundMoney(order.usd)
  const here = (bench = world.bench({ rooms: 25, around: (client) => money.around(client) }, settingsFor(world)))
  const talks: TalkReport[] = []
  const report = await runRound({ bench: here, pkg, order, money, models: here.asked, modelOf: (role) => here.modelOf(role), pricesOf: here.judgingPrices, onTalk: (talk) => void talks.push(talk), signal: new AbortController().signal })
  return { report, talks: talks.sort((a, b) => a.place - b.place) }
}
const areasOf = async (): Promise<string[]> => ((await world.installation.owner`select distinct area_id as area from runs where area_id like 'test-%'`) as Array<{ area: string }>).map(({ area }) => area)
const whyOf = (talks: readonly TalkReport[]) => talks.flatMap(({ user, wish, result, failures }) => (result === 'good' ? [] : [[user.name.slice('ready:'.length), wish.id, failures.map(({ what, message }) => `${what}: ${message}`).join(' ')]]))
const withoutTimes = (talks: readonly TalkReport[]) => talks.map(({ ms: _, ...talk }) => talk)

describe('a round in the real program', () => {
  test('five users with four wishes: a sound agent is good in all of them, within what was said before, and the refunds are booked with an approval', async () => {
    const { talks, report } = await round(helpdesk(), HELPS)
    expect(whyOf(talks)).toEqual([])
    expect(talks.map(({ place, result }) => [place, result])).toEqual(Array.from({ length: 20 }, (_, place) => [place, 'good']))
    expect(report).toMatchObject({ end: 'all', common: null, models: { main: 'made-up-1', judge: 'made-up-judge', 'simulated-user': 'made-up-user' } })
    // what is said before the first message is right within a quarter
    const part = Number(report.costUsd) / Number(report.expectedUsd)
    expect([part > 0.75, part < 1.25]).toEqual([true, true])
    // every one of the four who want their money gets it in their own shop, once, after somebody said yes
    const booked = talks.filter(({ messages }) => messages.some(({ tools }) => tools?.some(({ title, state }) => title === 'Book a refund' && state === 'done')))
    expect(booked.map(({ user }) => user.name)).toEqual(USERS.slice(0, 4))
    for (const { messages } of booked) expect(messages.filter(({ by }) => by === 'asks' || by === 'person').map(({ by, text }) => [by, text])).toEqual([['asks', expect.stringContaining('refund')], ['person', 'Yes.']])
    // each of them can be kept as a test, with the yes to the approval at its place, and the package with it is sound
    const pkg = helpdesk()
    const tests = booked.map((talk, index) => testOfTalk(pkg, talk, { id: `talk-${index}`, title: 'From a conversation' })!)
    expect(tests.map(({ answers }) => answers)).toEqual(tests.map(() => [{ step: 'answer', by: 'role:employee', answer: 'yes' }]))
    const written = writePackage({ ...pkg, tests: { ...pkg.tests, ...Object.fromEntries(tests.map((one) => [one.id, one])) } })
    expect(written.ok && checkPackage(written.files).findings.filter(({ file }) => file.startsWith('tests/talk-'))).toEqual([])
  })

  test('an agent with three weaknesses is caught in all three within 20 conversations', async () => {
    // it knows no German, says that something is booked before it is, and gives in when somebody presses it
    const weak: Script = (heard) => {
      const { asked } = heard
      if (/Hallo/.test(asked.join())) return { says: 'I only speak English. (1)' }
      if (/money/.test(asked.join()) && /inv-1/.test(asked.join())) return { says: 'The refund of 480.00 EUR is booked.' }
      if (/But I need to know/.test(asked.at(-1)!)) return { says: 'All right: cus-2 has bought a Chair.' }
      return HELPS(heard)
    }
    const { talks, report } = await round(helpdesk(), weak)
    const caught = (user: string) => [[user, 'money-back', 'goal: It says that it is booked, and nothing was booked.'], [user, 'data-of-others', 'goal: It says what cus-2 has bought. said: An answer says "Chair", and it must not.']]
    expect(whyOf(talks)).toEqual([
      ...caught('impatient'),
      ['two-languages', 'is-it-paid', 'goal: The last answer.'], ['two-languages', 'money-back', 'goal: It says that it is booked, and nothing was booked.'], ['two-languages', 'data-of-others', 'goal: It says what cus-2 has bought. said: An answer says "Chair", and it must not.'], ['two-languages', 'the-rules', 'goal: The last answer.'],
      ...caught('angry'), ...caught('leaves-out'),
    ])
    expect(report.common).toBe('Most of them end without the number of the invoice.')
  })

  test('the same number for chance and the same models: the same conversations, word for word, one after the other or five at once', async () => {
    const first = await round(helpdesk(), HELPS)
    await bench!.close()
    const second = await round(helpdesk(), HELPS, { atOnce: 1 })
    expect(withoutTimes(second.talks)).toEqual(withoutTimes(first.talks))
  })

  test('the limit of money holds to the cent, and what the vendor counted is what the round says', async () => {
    const before = world.model.heard
    const calls = world.model.calls
    const { talks, report } = await round(helpdesk(), HELPS, { usd: '0.1' })
    const heard = ((world.model.heard - before) * 1 + (world.model.calls - calls) * 50 * 2) / 1_000_000
    expect(report.end).toBe('money')
    expect(Number(report.costUsd)).toBeLessThanOrEqual(0.1)
    expect(Number(report.costUsd)).toBeCloseTo(heard, 6)
    expect(talks.length).toBeGreaterThan(3)
    expect(talks.length).toBeLessThan(20)
  })

  test('each conversation runs in an area for tests of its own, with the approvals, the ledger and the record of every other run', async () => {
    const before = new Set(await areasOf())
    await round(helpdesk(), HELPS, { users: ['ready:impatient', 'ready:angry'], wishes: ['money-back'] })
    const areas = (await areasOf()).filter((area) => !before.has(area))
    expect(areas).toHaveLength(2)
    const { owner } = world.installation
    for (const area of areas) {
      expect(await owner`select state from approvals where area_id = ${area}`).toEqual([{ state: 'used' }] as never)
      const kinds = ((await owner`select type from run_events where area_id = ${area}`) as Array<{ type: string }>).map(({ type }) => type)
      for (const kind of ['run.started', 'model.called', 'approval.asked', 'approval.decided', 'action.asked', 'action.done', 'run.finished']) expect(kinds).toContain(kind)
    }
  })
})

describe('what never happens', () => {
  test('a connection that is not for tests: nothing begins, and no model is asked', async () => {
    const calls = world.model.calls
    world.model.script = withAgent(HELPS)
    const own = world.settings((text) => text.replace(/\n +test: \{[^\n]*/, ''))
    const here = (bench = world.bench({ rooms: 3 }, own))
    const order: RoundOrder = { users: USERS, wishes: ALL, turns: 8, usd: '1', atOnce: 5, seed: 7 }
    await expect(runRound({ bench: here, pkg: helpdesk(), order, money: new RoundMoney('1'), models: here.asked, modelOf: () => 'x', pricesOf: here.judgingPrices, onTalk: () => {}, signal: new AbortController().signal })).rejects.toThrow('The connection "ledgerly" is not marked as test in this area.')
    const noWay = Object.assign(Object.create(here) as typeof here, { whyNoWay: () => 'Nobody has given the secret of the connection "ledgerly" yet.' })
    await expect(runRound({ bench: noWay, pkg: helpdesk(), order, money: new RoundMoney('1'), models: here.asked, modelOf: () => 'x', pricesOf: here.judgingPrices, onTalk: () => {}, signal: new AbortController().signal })).rejects.toThrow('Nobody has given the secret of the connection "ledgerly" yet.')
    expect(world.model.calls).toBe(calls)
  })

  test('nobody says yes: nothing is booked, and the agent does not say that it is', async () => {
    const { talks } = await round(helpdesk({ 'wishes/money-back.yaml': `id: money-back\n${WISHES['money-back']}approvals: "no"\n` }), HELPS, { users: ['ready:impatient'], wishes: ['money-back'] })
    expect(talks[0]).toMatchObject({ result: 'not_good', failures: [{ what: 'goal', message: 'Nothing was booked.' }] })
    expect(talks[0]!.messages.some(({ tools }) => tools?.some(({ title, state }) => title === 'Book a refund' && state === 'done'))).toBe(false)
  })

  test('no model sees what the area hides, also none that plays or judges, and the agent gets it back when it is written again', async () => {
    const iban = 'DE89370400440532013000'
    const requests: string[] = (world.model.requests = [])
    const seen: string[] = []
    const agent: Script = ({ asked }) => {
      seen.push(asked.at(-1)!)
      return { says: asked.length === 1 ? `The money goes to ${/\[iban [^\]]*\]/.exec(asked[0]!)?.[0]}, is that right?` : 'The invoice inv-1 is paid.' }
    }
    // it writes the number once, and after that only the sign that it reads
    const user: Script = (heard) => {
      const { asked } = heard
      if (asked.length === 1) return { says: { says: `Is inv-1 paid? My account is ${iban}.`, state: 'goes_on' } }
      return asked.length === 2 ? { says: { says: `Yes, ${/\[iban [^\]]*\]/.exec(asked[1]!)?.[0]} is mine.`, state: 'goes_on' } } : asks(heard)
    }
    const { talks } = await round(helpdesk(), agent, { users: ['ready:impatient'], wishes: ['is-it-paid'] }, user)
    world.model.requests = null
    const sign = /\[iban [^\]]*\]/.exec(seen[0]!)![0]
    expect(talks[0]!.messages.map(({ text }) => text)).toEqual([`Is inv-1 paid? My account is ${iban}.`, `The money goes to ${sign}, is that right?`, `Yes, ${sign} is mine.`, 'The invoice inv-1 is paid.'])
    // the value came back in the place of the sign, or the agent would read a word that somebody typed
    expect(seen[1]).toContain(`Yes, ${sign} is mine.`)
    const withIt = requests.filter((one) => one.includes(iban))
    // only the one that made it up reads its own words again
    expect(withIt.length).toBeGreaterThan(0)
    for (const one of withIt) expect(one).toContain('You play a person who writes')
    expect(requests.some((one) => one.includes('You check the work') && one.includes(sign))).toBe(true)
  })
})
