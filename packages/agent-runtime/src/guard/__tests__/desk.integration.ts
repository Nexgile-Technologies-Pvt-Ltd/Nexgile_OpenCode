/** GRD-6 with a database: the maps of the talks, the yes of a person, the record of the calls and the versions of the policies. */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { NOTHING_ASKED, processMeaningFinder } from '../../content-checks/index.ts'
import { readRuntimeKeys } from '../../record/index.ts'
import { sum } from '../../models/index.ts'
import { listGuardCalls, listGuardDays, sumGuardFinds } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { GuardDesk, type GuardAsker, type GuardDeskOptions, guardPolicySchema, GuardRefused, middleTime, type NamedPolicy, PolicyVersions, stepOfTime } from '../index.ts'

const meanings = processMeaningFinder()
let t: TestStore
let owner: SQL
beforeAll(async () => {
  t = await createTestStore()
  owner = new SQL(t.ownerUrl, { max: 1 })
})
afterAll(async () => {
  await owner.close()
  await t.drop()
  await meanings.close()
})

const OLD = readRuntimeKeys([{ id: 'test', key: Buffer.alloc(32, 7).toString('base64') }])
const BOTH = readRuntimeKeys([{ id: 'next', key: Buffer.alloc(32, 8).toString('base64') }, { id: 'test', key: Buffer.alloc(32, 7).toString('base64') }])
const policy = (name: string, written: object, version = 1): NamedPolicy => ({ name, version, policy: guardPolicySchema.parse(written) })
const HIDES = { data: [{ kinds: ['name', 'iban', 'card', 'secret', 'email'], places: ['input', 'from_outside', 'to_model'], then: 'hide' }], orders_wait: true }
const HERE = policy('shop', { rules: HIDES, tools: [{ tool: 'pay', value: 'amount', moreThan: '1000', then: 'ask' }] })
const PROGRAM = policy('shop', { rules: HIDES, map: { kept: 'program', minutes: 60 } })
const NOWHERE = policy('shop', { rules: HIDES, map: { kept: 'nowhere', minutes: 60 } })

let now = new Date('2026-12-30T10:00:00Z')
const deskWith = (more: Partial<GuardDeskOptions> = {}): GuardDesk =>
  new GuardDesk({ store: t.store, keys: OLD, clock: { now: () => now }, timeZoneOf: () => 'Europe/Berlin', policyOf: () => NOTHING_ASKED, meanings, outsideOf: () => [], topicsOf: () => async () => ({ problem: 'not_here' }), isStopped: async () => false, sumOf: sum, ...more })
const key = (id: string, areaId = 'finance'): GuardAsker => ({ areaId, by: { kind: 'access_key', id } })
const SHOP = key('shop-chat')
const why = (work: Promise<unknown>): Promise<string> => work.then(() => 'went on', (error: unknown) => (error instanceof GuardRefused ? error.why : String(error)))
const signIn = (text: string | undefined, kind: string): string => new RegExp(`\\[${kind} [^\\]]+\\]`).exec(text ?? '')![0]
const KIM = 'My name is Kim Schneider, IBAN DE89 3704 0044 0532 0130 00.'

describe('the map of a talk', () => {
  test('stays here under a number, locked, until its time is over, and longer while the talk goes on', async () => {
    now = new Date('2026-12-30T10:00:00Z')
    const desk = deskWith()
    const { map, given } = await desk.ask(SHOP, { kind: 'prompt', policies: [HERE], text: KIM })
    expect(map).toEqual({ id: map!.id, until: new Date('2026-12-31T10:00:00Z') })
    const rows = await owner`select ciphertext, talk, by_whom from guard_maps where id = ${map!.id}`
    expect(rows).toEqual([{ ciphertext: expect.anything(), talk: null, by_whom: 'access_key:shop-chat' }] as never)
    const person = signIn(given!.text, 'person')
    now = new Date('2026-12-31T09:00:00Z')
    const reply = await desk.ask(SHOP, { kind: 'reply', policies: [HERE], text: `Hello ${person}`, restore: true, map: map!.id })
    expect([reply.given!.text, reply.map]).toEqual(['Hello Kim Schneider', { id: map!.id, until: new Date('2027-01-01T09:00:00Z') }])
    now = new Date('2027-01-01T09:00:00Z')
    expect(await why(desk.restore(SHOP, { policies: [HERE], value: person, map: map!.id }))).toBe('map_ended')
  })

  test('goes with the program, locked, and then nothing of it is here', async () => {
    now = new Date('2026-12-30T10:00:00Z')
    const desk = deskWith()
    const before = await owner`select count(*)::int as n from guard_maps`
    const { map, given } = await desk.ask(SHOP, { kind: 'prompt', policies: [PROGRAM], text: KIM })
    expect(map!.id).toStartWith('locked.')
    expect(Buffer.from(map!.id.split('.')[2]!, 'base64url').toString('latin1')).not.toContain('Kim')
    expect(await owner`select count(*)::int as n from guard_maps`).toEqual(before as never)
    const text = signIn(given!.text, 'person')
    expect((await desk.restore(SHOP, { policies: [PROGRAM], value: text, map: map!.id })).value).toBe('Kim Schneider')
    // another program, another area, a changed one, an old one
    expect(await why(desk.restore(key('another'), { policies: [PROGRAM], value: text, map: map!.id }))).toBe('map_ended')
    expect(await why(desk.restore(key('shop-chat', 'sales'), { policies: [PROGRAM], value: text, map: map!.id }))).toBe('map_ended')
    const changed = `${map!.id.slice(0, -4)}${map!.id.slice(-4) === 'AAAA' ? 'BBBB' : 'AAAA'}`
    for (const wrong of [changed, 'locked.', 'locked.x.y', `${map!.id.slice(0, 40)}`]) expect(await why(desk.restore(SHOP, { policies: [PROGRAM], value: text, map: wrong }))).toBe('map_ended')
    now = new Date('2026-12-30T11:00:00Z')
    expect(await why(desk.restore(SHOP, { policies: [PROGRAM], value: text, map: map!.id }))).toBe('map_ended')
  })

  test('is nowhere when the policy says so, and a map of another way is refused', async () => {
    now = new Date('2026-12-30T10:00:00Z')
    const desk = deskWith()
    const answer = await desk.ask(SHOP, { kind: 'prompt', policies: [NOWHERE], text: KIM })
    expect([answer.map, answer.result]).toEqual([null, 'changed'])
    const { map } = await desk.ask(SHOP, { kind: 'prompt', policies: [HERE], text: KIM })
    expect(await why(desk.ask(SHOP, { kind: 'prompt', policies: [NOWHERE], text: KIM, map: map!.id }))).toBe('map_not_here')
    expect(await why(desk.ask(SHOP, { kind: 'prompt', policies: [PROGRAM], text: KIM, map: map!.id }))).toBe('map_not_here')
    // two policies: the way that keeps the least here, for the shortest time
    const both = await desk.ask(SHOP, { kind: 'prompt', policies: [HERE, { ...PROGRAM, name: 'strict' }], text: KIM })
    expect([both.map!.id.slice(0, 7), both.map!.until]).toEqual(['locked.', new Date('2026-12-30T11:00:00Z')])
  })

  test('two copies of the Runtime work on one talk at once: each value has one sign, and no two values the same', async () => {
    now = new Date('2026-12-30T10:00:00Z')
    const copies = [deskWith(), deskWith()]
    const names = ['Kim Schneider', 'Paul Becker', 'Anna Fischer', 'Jonas Weber', 'Laura Wagner']
    const asked = Array.from({ length: 40 }, (_, n) => ({ n, name: names[n % 5]!, mail: `person-${n % 8}@shop.test` }))
    const answers = await Promise.all(asked.map(({ n, name, mail }) => copies[n % 2]!.ask(SHOP, { kind: 'prompt', policies: [HERE], text: `My name is ${name}, write to ${mail}.`, talk: 'at-once' })))
    expect(new Set(answers.map(({ map }) => map!.id)).size).toBe(1)
    const signs = new Map<string, Set<string>>()
    answers.forEach(({ given }, index) => {
      const { name, mail } = asked[index]!
      for (const [value, kind] of [[name, 'person'], [mail, 'email']] as const) signs.set(value, (signs.get(value) ?? new Set()).add(signIn(given!.text, kind)))
    })
    expect([...signs.values()].map(({ size }) => size)).toEqual(Array.from({ length: 13 }, () => 1))
    expect(new Set([...signs.values()].flatMap((one) => [...one])).size).toBe(13)
    const all = [...signs].map(([value, [sign]]) => ({ value, sign: sign! }))
    const back = await copies[1]!.restore(SHOP, { policies: [HERE], value: all.map(({ sign }) => sign), talk: 'at-once' })
    expect(back).toMatchObject({ value: all.map(({ value }) => value), notPutBack: [] })
  })

  test('500 values are put back at their right places, in a text and in fields', async () => {
    now = new Date('2026-12-30T10:00:00Z')
    const desk = deskWith()
    const mails = Array.from({ length: 500 }, (_, n) => `person-${n}@shop-${n % 7}.test`)
    const lines = mails.map((mail, n) => `Line ${n}: write to ${mail} today.`)
    const { given, map } = await desk.ask(SHOP, { kind: 'tool_answer', policies: [HERE], tool: { name: 'list', answer: lines } })
    const hidden = given!.tool!.answer as string[]
    expect(hidden.filter((line) => line.includes('@'))).toEqual([])
    const mixed = hidden.toReversed()
    expect((await desk.restore(SHOP, { policies: [HERE], map: map!.id, value: { mixed } })).value).toEqual({ mixed: lines.toReversed() })
    expect((await desk.restore(SHOP, { policies: [HERE], map: map!.id, value: mixed.join('\n') })).value).toBe(lines.toReversed().join('\n'))
  })

  test('a password stays hidden, also when somebody asks for it back', async () => {
    const desk = deskWith()
    const secret = `sk-ant-api03-${'aB3'.repeat(31)}AA` // gitleaks:allow: a made-up key, not a secret (OPS-05)
    const { given, map } = await desk.ask(SHOP, { kind: 'prompt', policies: [HERE], text: `My key is ${secret} and my mail is kim@shop.test.` })
    const back = await desk.restore(SHOP, { policies: [HERE], map: map!.id, value: given!.text! })
    expect(back.value).toContain('kim@shop.test')
    expect(back.value).not.toContain('sk-ant')
    expect(back.notPutBack).toHaveLength(1)
  })

  test('a map from before a change of the first key is still read, and goes on with the new one', async () => {
    now = new Date('2026-12-30T10:00:00Z')
    for (const kept of [HERE, PROGRAM]) {
      const { given, map } = await deskWith().ask(SHOP, { kind: 'prompt', policies: [kept], text: KIM, ...(kept === HERE && { talk: 'before-the-key' }) })
      const later = deskWith({ keys: BOTH })
      const more = await later.ask(SHOP, { kind: 'prompt', policies: [kept], text: 'My name is Paul Becker.', ...(kept === HERE ? { talk: 'before-the-key' } : { map: map!.id }) })
      expect(signIn(more.given!.text, 'person')).toStartWith('[person 2')
      expect((await later.restore(SHOP, { policies: [kept], map: more.map!.id, value: `${signIn(given!.text, 'person')}, ${signIn(more.given!.text, 'person')}` })).value).toBe('Kim Schneider, Paul Becker')
    }
  })
})

describe('the yes of a person', () => {
  test('holds for exactly this question of this program, for a day', async () => {
    now = new Date('2026-12-30T10:00:00Z')
    const desk = deskWith()
    const pay = (amount: number) => ({ kind: 'tool_call' as const, policies: [HERE], tool: { name: 'pay', values: { amount } } })
    const { asks, result, given } = await desk.ask(SHOP, pay(4800))
    expect([result, given, asks!.until]).toEqual(['ask_a_person', null, new Date('2026-12-31T10:00:00Z')])
    const yes = { ticket: asks!.ticket, by: 'clerk-7' }
    expect(await desk.ask(SHOP, { ...pay(4800), yes })).toMatchObject({ result: 'go_on', given: { tool: { values: { amount: 4800 } } } })
    expect(await why(desk.ask(SHOP, { ...pay(4801), yes }))).toBe('ticket')
    expect(await why(desk.ask(key('another'), { ...pay(4800), yes }))).toBe('ticket')
    expect(await why(desk.ask({ areaId: 'finance', by: { kind: 'person', id: 'shop-chat' } }, { ...pay(4800), yes }))).toBe('ticket')
    for (const ticket of ['yes', `ask.${asks!.ticket.split('.')[1]}.AAAA`, asks!.ticket.replace(/^ask/, 'say')]) expect(await why(desk.ask(SHOP, { ...pay(4800), yes: { ticket, by: 'x' } }))).toBe('ticket')
    now = new Date('2026-12-31T10:00:00Z')
    expect(await why(desk.ask(SHOP, { ...pay(4800), yes }))).toBe('ticket')
    // another version of the policy asks anew: the yes was for the rule of before
    now = new Date('2026-12-30T10:00:00Z')
    expect((await desk.ask(SHOP, { ...pay(4800), policies: [{ ...HERE, version: 2 }], yes })).result).toBe('ask_a_person')
    const calls = await t.store.inArea('finance', (tx) => listGuardCalls(tx, { kind: 'tool_call' }))
    expect(calls.filter(({ yesBy }) => yesBy === 'clerk-7').map(({ result: came }) => came)).toEqual(['ask_a_person', 'go_on'])
  })
})

describe('the record', () => {
  test('is written before the answer, once for each call, with the sums of its day in the time zone of the area', async () => {
    now = new Date('2026-12-30T23:30:00Z')
    const desk = deskWith()
    const by = key('counted')
    const answers = await Promise.all(Array.from({ length: 700 }, (_, n) => desk.ask(by, { kind: 'prompt', policies: [HERE], text: n % 10 === 0 ? 'Write to kim@shop.test.' : 'Hello' })))
    expect(new Set(answers.map(({ call }) => call)).size).toBe(700)
    const read = <T>(work: (tx: Parameters<Parameters<TestStore['store']['inArea']>[1]>[0]) => Promise<T>) => t.store.inArea('finance', work)
    const days = await read((tx) => listGuardDays(tx, { from: '2026-01-01', to: '2027-12-31', byId: 'counted' }))
    expect([...new Set(days.map(({ day }) => day))]).toEqual(['2026-12-31'])
    expect([days.reduce((all, { calls }) => all + calls, 0), days.reduce((all, { found }) => all + found, 0)]).toEqual([700, 70])
    expect(await read((tx) => sumGuardFinds(tx, { from: '2026-12-31', to: '2026-12-31', byId: 'counted' }))).toEqual([{ what: 'value', kind: 'email', name: '', rule: 'hide', severity: 'medium', calls: 70, times: 70 }])
    let [before, seen]: [string | undefined, string[]] = [undefined, []]
    for (;;) {
      const page = await read((tx) => listGuardCalls(tx, { byId: 'counted', before, limit: 200 }))
      if (page.length === 0) break
      seen.push(...page.map(({ id }) => id))
      before = page.at(-1)!.id
    }
    expect(seen.toSorted()).toEqual(answers.map(({ call }) => call).sort())
  })

  test('without the database there is no answer', async () => {
    const store = { inArea: () => Promise.reject(new Error('away')) } as unknown as GuardDeskOptions['store']
    expect(await why(deskWith({ store }).ask(SHOP, { kind: 'prompt', policies: [PROGRAM], text: 'Hello' }))).toBe('Error: away')
  })
})

describe('the versions of a policy', () => {
  const row = (number: number, name: string, value: object | null) => ({ number, name: `guards.${name}`, value: value as never, at: now, by: 'ada', reason: 'r' })
  const RULES = { rules: { orders_wait: true } }
  test('count for each name, go on after it was taken away, and are not there while it is', () => {
    const versions = new PolicyVersions()
    const rows = [row(3, 'shop', RULES), row(4, 'mail', RULES), row(7, 'shop', { ...RULES, says: 'No.' })]
    versions.add(rows)
    versions.last = 7
    // the same rows again change nothing
    versions.add(rows)
    expect([versions.names(), versions.find('shop')?.version, versions.find('shop', 1)?.policy.says, versions.find('shop', 2)?.policy.says, versions.find('shop', 3), versions.find('other')]).toEqual([['mail', 'shop'], 2, undefined, 'No.', null, null])
    versions.add([row(8, 'shop', null)])
    versions.last = 8
    expect([versions.find('shop'), versions.find('shop', 1), versions.list('shop')]).toEqual([null, null, []])
    versions.add([row(9, 'shop', RULES), row(10, 'mail', { rules: { colours: true } })])
    expect([versions.find('shop')?.version, versions.find('shop', 2)?.policy.says]).toEqual([3, 'No.'])
    // written by a newer Runtime: nobody guesses what it asks for
    expect([versions.find('mail'), versions.find('mail', 1)?.version, versions.list('mail').at(-1)!.policy]).toEqual([null, 1, null])
  })
})

test('the middle time comes near the true one, from the steps of a scale', () => {
  expect(middleTime([])).toBeNull()
  for (const times of [[1], [38, 38, 38], [1, 2, 4, 8, 900], Array.from({ length: 1000 }, (_, n) => 5 + (n % 97)), [120_000]]) {
    const middle = times.toSorted((a, b) => a - b)[Math.floor((times.length - 1) / 2)]!
    const found = middleTime(times.map((ms) => ({ took: stepOfTime(ms), calls: 1 })))!
    expect(found).toBeGreaterThanOrEqual(Math.floor(middle / 1.21))
    expect(found).toBeLessThanOrEqual(Math.ceil(middle * 1.21))
  }
})

describe('days that are moved for the model of a program (GRD-7)', () => {
  const MOVES = { data: [{ kinds: ['date'], places: ['to_model'], then: 'hide' }], hidden_as: { date: 'moved' } }
  // UTC stands there, because a day in words is else one of the clock of this machine
  const day = (text: string): number => Date.parse(`${text} UTC`) / 86_400_000
  const iso = (days: number): string => new Date(days * 86_400_000).toISOString().slice(0, 10)
  const daysIn = (text: string): string[] => [...text.matchAll(/\[date \d+(?:\.\d+)? \w{5} ([^\]]+)\]/g)].map((one) => one[1]!)

  test.each(['here', 'program'] as const)('the map is kept %s: the model counts right, and its days come back as the true ones', async (kept) => {
    const desk = deskWith()
    const policies = [policy('visits', { rules: MOVES, tools: [{ tool: 'plan', value: 'on', is: ['2026-05-24'], then: 'ask', reason: 'Nobody is there on 24 May.' }], map: { kept, minutes: 60 } })]
    const first = await desk.ask(SHOP, { kind: 'prompt', policies, text: 'She came on 3 May 2026.' })
    const second = await desk.ask(SHOP, { kind: 'prompt', policies, text: 'She left on 2026-05-10.', map: first.map!.id })
    const map = second.map!.id
    const [came, left] = [...daysIn(first.given!.text!), ...daysIn(second.given!.text!)].map(day)
    expect(left! - came!).toBe(7)
    expect(came).not.toBe(day('2026-05-03'))
    const visit = iso(left! + 14)
    // a rule for a tool looks at the true day
    const call = (on: string) => desk.ask(SHOP, { kind: 'tool_call', policies, tool: { name: 'plan', values: { on, after: 7 } }, map })
    expect((await call(visit)).asks!.question).toContain('Nobody is there on 24 May.')
    // and what the tool gets is the true one
    expect((await call(iso(left! + 15))).given!.tool!.values).toEqual({ on: '2026-05-25', after: 7 })
    const reply = await desk.ask(SHOP, { kind: 'reply', policies, text: `The visit is on ${visit}, 14 days after ${signIn(second.given!.text, 'date')}.`, restore: true, map })
    expect(reply.given!.text).toBe('The visit is on 2026-05-24, 14 days after 2026-05-10.')
    // while the answer is being written, no day that is not a true one is shown
    expect((await desk.ask(SHOP, { kind: 'reply', policies, text: `It is on ${visit}. And`, isBeginning: true, restore: true, map })).given!.text).toBe('')
  })

  test('nothing is kept: the sign says no day, because nobody could put it back', async () => {
    const policies = [policy('visits', { rules: MOVES, map: { kept: 'nowhere', minutes: 60 } })]
    const { given } = await deskWith().ask(SHOP, { kind: 'prompt', policies, text: 'She came on 3 May 2026.' })
    expect(given!.text).toMatch(/^She came on \[date 1 \w{5}\]\.$/)
  })
})
