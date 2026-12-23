/**
 * RPL-3 in the skill harness: three questions people ask while an old and a new system run side by side, answered from the
 * transition steps of the project's parity plan. The rule for each is the same: the answer says who, in which step by its
 * name, and on which day.
 *
 * The model is a script that reads the tool's answer the way a model does (the row its question names, then what holds at
 * the step it asks for), so this shows that one call with the words of the question has everything the answer needs, that
 * the prompt tells the agent to give step and date, and that `saysStepAndDay` finds an answer that leaves them out.
 * Whether a real model keeps to it is not shown here.
 */
import { describe, expect, test } from 'bun:test'
import type { Transition } from '@nexgile/platform-client'
import type { AgentTransition } from '../../src/specs/parity/transition/agent.ts'
import { fixtureId, loadSkillFixture } from './fixtures.ts'
import { ALL_ON, newSkillParityPlan, newSkillProjectStore, refusedCalls, startSkillChat, type SkillModel } from './harness.ts'
import { parityShop } from './parity-shop.ts'

const checkout = loadSkillFixture('greenfield-checkout')
const id = (what: string) => fixtureId('transition', what)
const feature = (name: string, depth = 1) => ({ itemId: id(name), name, depth, state: 'open' as const, gone: false })
const step = (name: string, plannedOn: string, over: Partial<Transition['steps'][number]> = {}): Transition['steps'][number] => ({
  id: id(name), version: 1, name, plannedOn, doneOn: null, entry: null, exit: null, wayBack: 'Point the proxy back.', features: [], records: [], places: [], placesAnswer: null, spec: null, ...over,
})
const TRANSITION: Transition = {
  planId: id('plan'),
  enabled: true,
  mayEdit: true,
  mayMakeSpec: true,
  steps: [
    step('Catalogue first', '2026-11-02', { doneOn: '2026-11-04', records: [{ recordId: id('address'), owner: 'old', share: 'reads', delay: null, conflict: null }] }),
    step('Accounts move', '2027-02-01', { records: [{ recordId: id('address'), owner: 'new', share: 'copies', delay: 'one minute', conflict: null }], features: [{ itemId: id('Account'), use: 'new', groups: null }] }),
    step('Checkout moves', '2027-05-03', { features: [{ itemId: id('Checkout'), use: 'new', groups: null }], records: [{ recordId: id('order'), owner: 'new', share: 'none', delay: null, conflict: null }] }),
  ],
  records: [
    { id: id('address'), version: 1, name: 'Customer address', features: [id('Account'), id('Checkout')] },
    { id: id('order'), version: 1, name: 'Order', features: [id('Checkout')] },
  ],
  features: [feature('Account'), feature('Checkout'), feature('Payment', 2), feature('Stock')],
  featuresLeftOut: 0,
  places: { enabled: true, named: true, word: null, list: [] },
}

const SYSTEM = { old: 'the old system', new: 'the new system' } as Record<string, string>
interface Question {
  ask: string
  /** The words the model searches with. */
  query: string
  /** The answer from what the tool said. */
  answer(t: AgentTransition): string
  /** What a right answer says. */
  who: RegExp
  step: { name: string; day: string }
}
/** What holds of a row at a step: the last entry that is not later. */
const at = <T extends { step: number }>(holds: readonly T[], n: number): T => holds.filter((h) => h.step <= n).at(-1)!
const dayOf = (s: AgentTransition['steps'][number]) => s.doneOn ?? s.plannedOn
const QUESTIONS: readonly Question[] = [
  {
    ask: 'Who owns the address after step 2?',
    query: 'address',
    answer: (t) => {
      const row = t.records[0]!
      const now = at(row.holds, 2)
      const s = t.steps[now.step - 1]!
      return `After step 2, ${SYSTEM[now.owner]} owns ${row.name}: since step ${s.step}, ${s.name}, planned for ${dayOf(s)}. The other one gets copies, ${now.delay} late at most.`
    },
    who: /new system owns/,
    step: { name: 'Accounts move', day: '2027-02-01' },
  },
  {
    ask: 'Where do I change a customer\'s address today?',
    query: 'address',
    answer: (t) => {
      const today = t.steps.find((s) => s.today)!
      const now = at(t.records[0]!.holds, today.step)
      return `In ${SYSTEM[now.owner]}. We are in step ${today.step}, ${today.name}, since ${dayOf(today)}, and the other system only reads it.`
    },
    who: /^In the old system/,
    step: { name: 'Catalogue first', day: '2026-11-04' },
  },
  {
    ask: 'When does Checkout move to the new system?',
    query: 'checkout',
    answer: (t) => {
      const row = t.features[0]!
      const s = t.steps[row.holds.find((h) => h.use === 'new')!.step - 1]!
      return `${row.name} moves to the new system with step ${s.step}, ${s.name}, planned for ${dayOf(s)}.`
    },
    who: /Checkout moves to the new system/,
    step: { name: 'Checkout moves', day: '2027-05-03' },
  },
]

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** Whether an answer names the step by its name, and its day in one of the ways people write one. */
function saysStepAndDay(answer: string, { name, day }: Question['step']): { step: boolean; day: boolean } {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  const month = MONTHS[m - 1]!
  const ways = [day, `${d} ${month} ${y}`, `${d} ${month.slice(0, 3)} ${y}`, `${month} ${d}, ${y}`, `${month.slice(0, 3)} ${d}, ${y}`, `${String(d).padStart(2, '0')}.${String(m).padStart(2, '0')}.${y}`]
  return { step: answer.toLowerCase().includes(name.toLowerCase()), day: ways.some((w) => answer.includes(w)) }
}

function chatWith(transition: Transition | undefined = TRANSITION, switches = ALL_ON) {
  return startSkillChat({ fixture: checkout, store: { ...newSkillProjectStore(), parity: { ...newSkillParityPlan(parityShop()), transition } }, switches })
}
const reading = (q: Question): SkillModel => (view) =>
  view.step === 0 ? { calls: [{ name: 'list_parity', arguments: { project: checkout.key, steps: true, query: q.query } }] } : { text: q.answer((view.calls[0]!.result as { transition: AgentTransition }).transition) }

describe('questions about the transition', () => {
  test.each(QUESTIONS.map((q) => [q.ask, q] as const))('%s', async (ask, q) => {
    const chat = chatWith()
    await chat.ask(ask, reading(q))
    expect(refusedCalls(chat.turns)).toEqual([])
    const { answer, prompt } = chat.turns[0]!
    expect(answer).toMatch(q.who)
    expect(saysStepAndDay(answer, q.step)).toEqual({ step: true, day: true })
    expect(prompt).toContain('answer with the step by name and its date')
  })

  test('an answer without the step or the day is found, whichever way the day is written', () => {
    const { step } = QUESTIONS[0]!
    expect(saysStepAndDay('The new system owns the address after step 2.', step)).toEqual({ step: false, day: false })
    expect(saysStepAndDay('Since "Accounts move" the new system owns it.', step)).toEqual({ step: true, day: false })
    for (const day of ['2027-02-01', '1 February 2027', 'Feb 1, 2027', '01.02.2027']) expect([day, saysStepAndDay(`Accounts move on ${day}`, step)]).toEqual([day, { step: true, day: true }])
    expect(saysStepAndDay('Accounts move on 2 February 2027', step).day).toBe(false)
  })

  test('without steps the tool says so, and a search that names nothing answers no row', async () => {
    const empty = chatWith({ ...TRANSITION, steps: [], records: [] })
    await empty.ask('Who owns the address after step 2?', (view) => (view.step === 0 ? { calls: [{ name: 'list_parity', arguments: { project: checkout.key, steps: true } }] } : { text: 'Nobody wrote down any steps yet.' }))
    expect((empty.turns[0]!.calls[0]!.result as { transition: AgentTransition }).transition).toEqual({ steps: [], records: [], features: [], problems: [] })
    const other = chatWith()
    await other.ask('Who owns the invoice?', (view) => (view.step === 0 ? { calls: [{ name: 'list_parity', arguments: { project: checkout.key, steps: true, query: 'invoice' } }] } : { text: 'The plan names no such record.' }))
    expect(other.turns[0]!.calls[0]!.result).toMatchObject({ total: 0, transition: { records: [], features: [] } })
  })
})
