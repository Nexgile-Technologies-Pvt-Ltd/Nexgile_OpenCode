import { describe, expect, test } from 'bun:test'
import { type CostsToExpect, expectedOf, type JudgeOfWork } from '../round-judges.ts'

const noModel = { known: [], samples: [], pricesOf: async () => null, modelOf: () => null, load: async () => null } as unknown as CostsToExpect
const judge = (own: Partial<JudgeOfWork>): JudgeOfWork => ({
  key: 'judge:bills/sums', judge: { package: 'bills', judge: 'sums' }, role: null, program: null, looksAt: [{ package: 'bills', agent: 'reader', kinds: ['run'], works: 200 }], ...own,
} as unknown as JudgeOfWork)
const program = { language: 'python' } as unknown as JudgeOfWork['program']
const ask = (one: JudgeOfWork, known: CostsToExpect['known'] = []) => expectedOf(one, { ...noModel, known }, new AbortController().signal)

describe('what a judge without a model is expected to take', () => {
  test('a check takes no time that anybody notices, and a program begins a box each time', async () => {
    expect(await ask(judge({}))).toEqual({ usd: 0, hasPrice: true, ms: 0, works: 200 })
    expect(await ask(judge({ program }))).toEqual({ usd: 0, hasPrice: true, ms: 200 * 500, works: 200 })
  })
  test('what the last times took says it better than a guess, for each agent by itself', async () => {
    const known = [{ package: 'bills', agent: 'reader', judge: 'judge:bills/sums', model: null, times: 40, eachUsd: 0, eachMs: 330 }]
    expect((await ask(judge({ program }), known)).ms).toBe(200 * 330)
    const two = [{ package: 'bills', agent: 'reader', kinds: ['run'], works: 100 }, { package: 'bills', agent: 'writer', kinds: ['run'], works: 10 }] as JudgeOfWork['looksAt']
    expect((await ask(judge({ program, looksAt: two }), known)).ms).toBe(100 * 330 + 10 * 500)
    // the daily sample does not note the time
    expect((await ask(judge({ program }), [{ ...known[0]!, eachMs: null }])).ms).toBe(200 * 500)
  })
})
