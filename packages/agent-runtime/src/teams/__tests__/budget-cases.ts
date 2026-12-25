/** What a shared budget promises (TMS-1), in memory and in the database. */
import { describe, expect, test } from 'bun:test'
import type { Budgets, SharedBudget } from '../../agent-step/index.ts'

export interface BudgetRig {
  budgets: Budgets
  /** A run that can hold budgets. */
  newRun(): Promise<string>
  forward(ms: number): unknown
}

const DOLLAR = 1e9
const NOTHING = { cost: 0, tokens: 0 }

export function budgetCases(name: string, rig: () => BudgetRig): void {
  describe(`${name}: a shared budget`, () => {
    const areaId = 'finance'
    const purse = async (more: Partial<SharedBudget> = {}): Promise<SharedBudget> => ({ runId: await rig().newRun(), key: 'case@0', owner: 'The case', costUsd: '1.00', tokens: null, ...more })
    const take = (budgets: SharedBudget[], dollars: number, tokens = 0) => rig().budgets.take({ areaId, budgets, most: { cost: Math.round(dollars * DOLLAR), tokens }, lastsMs: 60_000 })
    const taken = async (budgets: SharedBudget[], dollars: number, tokens = 0): Promise<string> => {
      const answer = await take(budgets, dollars, tokens)
      if (answer.kind !== 'taken') throw new Error(`Not taken: ${JSON.stringify(answer)}`)
      return answer.id
    }
    const settle = (id: string, dollars: number, tokens = 0) => rig().budgets.settle(areaId, id, { cost: Math.round(dollars * DOLLAR), tokens })

    test('gives until it is used up, to the last billionth, and says what it is and what is missing', async () => {
      const one = await purse()
      for (const part of [0.4, 0.599999999]) await settle(await taken([one], part), part)
      const last = await taken([one], 0.000000001)
      await settle(last, 0.000000001)
      expect(await take([one], 0.000000001)).toEqual({
        kind: 'reached', hit: { code: 'budget_reached', message: 'The case may cost 1.00 US dollars. It has cost 1.00, and the next model call can cost up to 0.000000001.' },
      })
      // what costs nothing still fits
      expect((await take([one], 0)).kind).toBe('taken')
    })

    test('counts a call with the most that it can cost until it says what it did cost', async () => {
      const one = await purse()
      const first = await taken([one], 0.9)
      expect(await take([one], 0.2)).toEqual({ kind: 'wait' })
      await settle(first, 0.3)
      const second = await taken([one], 0.7)
      await settle(second, 0.7)
      expect((await take([one], 0.1)).kind).toBe('reached')
    })

    test('does not let a call wait that would not fit into it even alone', async () => {
      const one = await purse()
      await settle(await taken([one], 0.5), 0.5)
      await taken([one], 0.3)
      expect((await take([one], 0.6)).kind).toBe('reached')
      expect(await take([one], 0.5)).toEqual({ kind: 'wait' })
    })

    test('takes a call as settled once, whatever is said later, also when it did cost more than it could', async () => {
      const one = await purse()
      const id = await taken([one], 0.5)
      await settle(id, 0.6)
      await settle(id, 0)
      expect((await take([one], 0.41)).kind).toBe('reached')
      expect((await take([one], 0.4)).kind).toBe('taken')
    })

    test('expects nothing back from a call that never ended, once its time is over', async () => {
      const one = await purse()
      await taken([one], 0.9)
      expect(await take([one], 0.2)).toEqual({ kind: 'wait' })
      await rig().forward(60_001)
      expect((await take([one], 0.2)).kind).toBe('reached')
    })

    test('counts tokens in the same way', async () => {
      const one = await purse({ costUsd: null, tokens: 1000 })
      const id = await taken([one], 5, 800)
      expect(await take([one], 5, 300)).toEqual({ kind: 'wait' })
      await settle(id, 5, 750)
      expect(await take([one], 5, 251)).toEqual({ kind: 'reached', hit: { code: 'too_many_tokens', message: 'The case may use 1000 tokens. It has used 750, and the next model call can use up to 251.' } })
      expect((await take([one], 5, 250)).kind).toBe('taken')
    })

    test('two of them give together or not at all, and one that is used up counts more than one that may have room later', async () => {
      const [wide, narrow] = [await purse({ costUsd: '10.00' }), await purse({ key: 'assess', owner: 'The agent "lead" with its helpers', costUsd: '0.50' })]
      const id = await taken([wide, narrow], 0.5)
      expect(await take([narrow, wide], 0.1)).toEqual({ kind: 'wait' })
      await settle(id, 0.5)
      expect(await take([wide, narrow], 0.1)).toMatchObject({ kind: 'reached', hit: { message: expect.stringContaining('The agent "lead" with its helpers may cost 0.50') } })
      // the wide one has not paid for the calls that did not happen
      expect((await take([wide], 9.5)).kind).toBe('taken')
      expect(await take([wide, narrow], 0.1)).toMatchObject({ kind: 'reached' })
    })

    test('does not know the other budgets of its run, and not those of another run with the same name', async () => {
      const one = await purse()
      await settle(await taken([one], 1), 1)
      expect((await take([{ ...one, key: 'case@1' }], 1)).kind).toBe('taken')
      expect((await take([await purse()], 1)).kind).toBe('taken')
    })

    test('is never passed by calls that come at the same moment', async () => {
      const [one, other] = [await purse(), await purse({ costUsd: '0.60' })]
      const answers = await Promise.all(Array.from({ length: 30 }, (_, at) => take(at % 2 === 0 ? [one, other] : [other, one], 0.1)))
      expect(answers.filter(({ kind }) => kind === 'taken')).toHaveLength(6)
      expect(answers.filter(({ kind }) => kind === 'wait')).toHaveLength(24)
      const ids = answers.flatMap((answer) => (answer.kind === 'taken' ? [answer.id] : []))
      expect(new Set(ids).size).toBe(6)
      await Promise.all(ids.map((id) => rig().budgets.settle(areaId, id, NOTHING)))
      expect((await take([one, other], 0.6)).kind).toBe('taken')
    })
  })
}
