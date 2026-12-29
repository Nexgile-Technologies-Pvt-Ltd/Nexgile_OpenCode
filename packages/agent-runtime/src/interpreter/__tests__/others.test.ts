/** The small parts of a call of another package (FLW-5): when a budget is asked again, and what is said when an answer is not what was expected. */
import { describe, expect, test } from 'bun:test'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { askAgainAt, broughtByOther } from '../others.ts'
import type { Work } from '../work.ts'
import type { WorkflowRun } from '../workflow-run.ts'

describe('when a budget of the other package is asked again', () => {
  const NOW = new Date('2027-01-04T09:00:00Z')
  const seconds = (round: number, isHeld: boolean, until = '2027-01-05T00:00:00Z') => (askAgainAt(NOW, round, { until, isHeld }).getTime() - NOW.getTime()) / 1000

  test('one that others hold: soon, and then less and less often, because it can be free at any moment', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 29].map((round) => seconds(round, true))).toEqual([5, 10, 20, 40, 80, 160, 300, 300, 300])
    // after hours nobody has given anything back
    expect(seconds(30, true)).toBe(900)
  })

  test('one that is used up: when its next day begins, and before that every quarter of an hour, because somebody may give it more', () => {
    expect(seconds(0, false)).toBe(900)
    expect(seconds(0, false, '2027-01-04T09:10:00Z')).toBe(600)
    // the clocks of two machines differ: the next day has begun there, and the budget is asked again all the same
    expect(seconds(0, false, '2027-01-04T09:00:00Z')).toBe(900)
    expect(seconds(0, false, '2027-01-04T08:59:00Z')).toBe(900)
    expect(seconds(30, true, '2027-01-04T09:01:00Z')).toBe(60)
  })
})

describe('what comes back', () => {
  const EXPECTED = { type: 'object', properties: { name: { type: 'string', maxLength: 5 }, amounts: { type: 'array', items: { type: 'object', properties: { of: { type: 'integer' } }, required: ['of'] } } }, required: ['name'] } as unknown as ObjectData
  const looked: unknown[] = []
  const run = { looked: async (_work: Work, place: string, value: unknown) => (looked.push([place, value]), value) } as unknown as WorkflowRun
  const brought = (output: unknown, expected: ObjectData | undefined = EXPECTED) => broughtByOther(run, {} as Work, expected, output as never, '"credit-check/check"', new AbortController().signal)

  test('is only what is expected, and is looked at like everything from outside', async () => {
    looked.length = 0
    expect(await brought({ name: 'Ada', amounts: [{ of: 3, secret: 'x' }], secret: 'x' })).toEqual({ name: 'Ada', amounts: [{ of: 3 }] })
    expect(looked).toEqual([['from_outside', { name: 'Ada', amounts: [{ of: 3 }] }]])
  })

  test('that is not what is expected: the step fails, and says where, and nothing of what the other package wrote', async () => {
    looked.length = 0
    for (const [output, at] of [[{}, 'name'], [{ name: 'Lovelace' }, 'name'], [{ name: 'Ada', amounts: [{ of: 1 }, { of: 'Lovelace' }] }, 'amounts.1.of']] as const) {
      const failed = await brought(output).then(() => null, (error: unknown) => error as { code: string; says: string })
      expect(failed).toMatchObject({ code: 'other_differs', says: `What "credit-check/check" gave back is not what this package expects, at "${at}".` })
    }
    expect(await brought(null).then(() => null, (error: unknown) => error)).toMatchObject({ code: 'other_differs', says: 'What "credit-check/check" gave back is not what this package expects.' })
    expect(looked).toEqual([])
  })
})
