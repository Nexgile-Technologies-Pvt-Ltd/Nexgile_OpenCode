/** How often the business system is asked what is different now. That it is asked at all, and by whom: `src/__tests__/overlaps.integration.ts`. */
import { expect, test } from 'bun:test'
import type { LookedAgain } from '@nexgile/agent-runtime/gateway'
import type { PersonInArea } from '@nexgile/agent-runtime/store'
import type { Runtime } from '../../runtime.ts'
import { Now, whatIsNow } from '../look-again.ts'

const olga: PersonInArea = { id: 'olga', name: 'Olga', email: null, active: true, roles: ['auditor'] }

/** `asked`: the approvals whose systems were asked. An auditor sees everything, so nothing else of the Runtime is used. */
function runtimeWith(answer: () => Promise<LookedAgain | null>) {
  const [asked, clock]: [string[], { at: number }] = [[], { at: Date.parse('2027-01-04T08:00:00Z') }]
  const runtime = { clock: { now: () => new Date(clock.at) }, gateway: { lookAgain: ({ approvalId }: { approvalId: string }) => (asked.push(approvalId), answer()) } } as unknown as Runtime
  return { asked, clock, look: (id = 'one', area = 'finance') => whatIsNow(runtime, area, { id, runId: 'run' }, olga) }
}

test('for ten seconds everybody gets the same answer, with the time of the question; then the system is asked again', async () => {
  const { asked, clock, look } = runtimeWith(async () => ({ kind: 'same' }))
  const first = await look()
  clock.at += 9_999
  expect(await look()).toEqual(first!)
  expect(asked).toHaveLength(1)
  clock.at += 1
  expect((await look())!.at).toEqual(new Date(clock.at))
  expect(asked).toHaveLength(2)
})

test('another approval, or the same number in another area, is a question of its own', async () => {
  const { asked, look } = runtimeWith(async () => ({ kind: 'same' }))
  await Promise.all([look('one'), look('two'), look('one', 'sales'), look('one')])
  expect(asked).toEqual(['one', 'two', 'one'])
})

test('a question that broke is not kept', async () => {
  let isBroken = true
  const { asked, look } = runtimeWith(async () => {
    if (isBroken) throw new Error('closed')
    return { kind: 'same' }
  })
  await expect(look()).rejects.toThrow('closed')
  await Bun.sleep(0)
  isBroken = false
  expect(await look()).toMatchObject({ kind: 'same' })
  expect(asked).toHaveLength(2)
})

test('no more than 1,000 answers are kept', async () => {
  const { asked, look } = runtimeWith(async () => ({ kind: 'same' }))
  for (let n = 0; n <= 1000; n++) await look(`${n}`)
  await look('1000')
  expect(asked).toHaveLength(1001)
  await look('0')
  expect(asked).toHaveLength(1002)
})

test('why nobody could look, in the words of the page', async () => {
  for (const [code, why] of [['stopped', 'stopped'], ['no_access', 'no_access'], ['unavailable', 'unavailable'], ['not_valid', 'unavailable']] as const) {
    expect(await runtimeWith(async () => ({ kind: 'refused', code, message: 'x' })).look()).toMatchObject({ kind: 'cannot_tell', why, changes: [] })
  }
  expect(await runtimeWith(async () => null).look()).toBeNull()
})

test('a list of changes ends after 200, and values after 2 MB, and both say so', async () => {
  const change = (n: number, now: string) => ({ observationId: 'r', record: `${n}`, field: 'a', isGone: false, before: 'x', now })
  const many = (await runtimeWith(async () => ({ kind: 'changed', changes: Array.from({ length: 201 }, (_, n) => change(n, 'y')) })).look())!
  expect([many.changes.length, many.isCut, Now.safeParse(many).success]).toEqual([200, true, true])
  const large = (await runtimeWith(async () => ({ kind: 'changed', changes: [change(1, 'y'), change(2, 'z'.repeat(2 * 1024 * 1024)), change(3, 'y')] })).look())!
  expect(large.changes.map(({ values, now }) => [values, typeof now])).toEqual([['shown', 'string'], ['too_large', 'undefined'], ['too_large', 'undefined']])
})
