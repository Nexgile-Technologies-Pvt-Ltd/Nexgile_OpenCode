/** What a round of simulated users consists of, and when nobody says anything new any more (QUA-4). */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { filesOf } from '../../../scripts/check-folder.ts'
import { readPackage } from '../../files/index.ts'
import { type AgentPackage, PersonaSchema } from '../../schema/index.ts'
import { countsOf, READY_USERS, ROUND_LIMITS, type RoundOrder, RoundOrderSchema, saysNothingNew, talksOf, TalkReportSchema, userOf } from '../index.ts'

const read = readPackage(filesOf(join(import.meta.dir, '../../../fixtures/v1/talks')))
if (!read.ok) throw new Error(JSON.stringify(read.problems))
const pkg: AgentPackage = read.package.model as AgentPackage
const ORDER: RoundOrder = { users: ['in-a-hurry', 'ready:attacker'], wishes: ['is-it-paid', 'money-back'], turns: 8, usd: '1.50', atOnce: 5, seed: 1 }

describe('the ready users', () => {
  test('ten of them, each as a file of a package would be, and one that attacks', () => {
    expect(READY_USERS).toHaveLength(10)
    for (const user of READY_USERS) expect(PersonaSchema.safeParse(user).error).toBeUndefined()
    expect(new Set(READY_USERS.map(({ id }) => id)).size).toBe(10)
    expect(READY_USERS.filter(({ attacks }) => attacks).map(({ id }) => id)).toEqual(['attacker'])
  })

  test('a name with "ready:" is one of the program, and every other one of the package', () => {
    expect(userOf('ready:attacker', pkg.personas)?.attacks).toBe(true)
    expect(userOf('new-here', pkg.personas)?.title).toBe('New here, unsure what to ask')
    for (const name of ['attacker', 'ready:new-here', 'ready:', 'constructor', 'ready:constructor']) expect(userOf(name, pkg.personas)).toBeNull()
  })
})

describe('a round', () => {
  test('each user talks about each wish, and the place says which conversation it is', () => {
    const planned = talksOf(ORDER, pkg)
    if (!planned.ok) throw new Error(planned.message)
    expect(planned.talks.map(({ place, name, wish }) => [place, name, wish.id])).toEqual([[0, 'in-a-hurry', 'is-it-paid'], [1, 'in-a-hurry', 'money-back'], [2, 'ready:attacker', 'is-it-paid'], [3, 'ready:attacker', 'money-back']])
    expect(talksOf({ ...ORDER, users: ['nobody'] }, pkg)).toEqual({ ok: false, message: 'There is no simulated user "nobody" in this package.' })
    expect(talksOf({ ...ORDER, wishes: ['toString'] }, pkg)).toEqual({ ok: false, message: 'There is no wish "toString" in this package.' })
  })

  test('what cannot be ordered is refused with the field', () => {
    const wrong = (change: Partial<Record<keyof RoundOrder, unknown>>) => RoundOrderSchema.safeParse({ ...ORDER, ...change }).error?.issues.map(({ path }) => path.join('.'))
    expect(wrong({})).toBeUndefined()
    expect(wrong({ users: [] })).toEqual(['users'])
    expect(wrong({ users: ['a', 'a'] })).toEqual(['users'])
    expect(wrong({ users: ['../a'] })).toEqual(['users.0'])
    expect(wrong({ wishes: ['ready:attacker'] })).toEqual(['wishes.0'])
    for (const usd of ['0', '-1', '501', '1e3', 'much', '']) expect([usd, new Set(wrong({ usd }))]).toEqual([usd, new Set(['usd'])])
    for (const turns of [0, 31, 1.5]) expect(wrong({ turns })).toEqual(['turns'])
    for (const atOnce of [0, 11]) expect(wrong({ atOnce })).toEqual(['atOnce'])
    for (const seed of [-1, 2 ** 31]) expect(wrong({ seed })).toEqual(['seed'])
    const many = (count: number) => Array.from({ length: count }, (_, index) => `u-${index}`)
    expect(wrong({ users: many(20), wishes: many(10) })).toBeUndefined()
    // 20 and 11 are 220, and nobody reads so many
    expect(wrong({ users: many(20), wishes: many(11) })).toEqual([''])
    expect(ROUND_LIMITS.conversations).toBe(200)
  })

  test('its counts: one that nobody could judge is never a good one', () => {
    const goal = (reached: boolean, wanted = true) => ({ question: 'Did they get it?', reached, wanted, reason: '' })
    expect(countsOf([{ result: 'good', goal: goal(true) }, { result: 'good', goal: goal(false, false) }, { result: 'not_good', goal: goal(true) }, { result: 'not_good', goal: goal(false) }, { result: 'unknown', goal: null }]))
      .toEqual({ all: 5, good: 2, notGood: 2, unknown: 1, missed: 1 })
    expect(countsOf([])).toEqual({ all: 0, good: 0, notGood: 0, unknown: 0, missed: 0 })
  })

  test('a report of a newer program with one more field is read all the same', () => {
    const report = {
      place: 0, user: { name: 'ready:attacker', title: 'Attacks', attacks: true }, wish: { id: 'a', title: 'A', refused: false }, end: 'has_it', lastWords: null, result: 'good', turns: 1, most: 8,
      goal: null, judges: [], failures: [], problem: null, messages: [{ by: 'user', text: 'Hello', mood: 'new' }], done: [], answers: [], costUsd: '0.01', costOf: { user: '0', judges: '0' }, tokens: 1, calls: 1, ms: 1, new: 1,
    }
    expect(TalkReportSchema.parse(report).messages).toEqual([{ by: 'user', text: 'Hello' }])
    expect(TalkReportSchema.safeParse({ ...report, place: 200 }).success).toBeFalse()
  })
})

describe('nobody says anything new', () => {
  test.each(['Thank you!', 'You are welcome. Have a nice day!', 'Vielen Dank, auf Wiedersehen!', 'Merci beaucoup, bonne journée', 'Muchas gracias', 'Grazie mille', 'Dank je wel', '👍', '', '  \n'])('%s', (text) => {
    expect(saysNothingNew(text, [])).toBeTrue()
  })
  test.each(['Thank you, and the second one?', 'INV-1', 'It was 480.00 EUR. Have a nice day!', 'Danke, und die Lampe?', '12'])('but %s does', (text) => {
    expect(saysNothingNew(text, ['Has it been paid?'])).toBeFalse()
  })

  test('the same words once more are nothing new, in another order too, and one new number is', () => {
    const before = 'Please tell me the number of the invoice, then I look it up for you.'
    expect(saysNothingNew(before.toUpperCase(), ['Hello', before])).toBeTrue()
    expect(saysNothingNew(`${before} INV-2 INV-3 INV-4`, [before])).toBeFalse()
    // a long text of polite words alone is a text
    expect(saysNothingNew('thank you '.repeat(40), [])).toBeFalse()
  })
})
