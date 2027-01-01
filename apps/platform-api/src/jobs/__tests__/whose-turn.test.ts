import { expect, test } from 'bun:test'
import { dueWhereOn } from '../whose-turn.ts'

/** What waits, the longest first, and every question that was asked about it. */
function line(...orgs: string[]) {
  const asked: number[] = []
  const waits = orgs.map((orgId, id) => ({ orgId, id }))
  const ask = (limit: number, enabled: (orgId: string) => boolean) => dueWhereOn(limit, enabled, async (without, most) => {
    asked.push(without.length)
    return waits.filter(({ orgId }) => !without.includes(orgId)).slice(0, most)
  })
  return { asked, ask }
}
const isOn = (orgId: string) => orgId.startsWith('on')

test('what waits in organisations that are off takes the place of nobody', async () => {
  const many = Array.from({ length: 30 }, (_, n) => `off-${n % 3}`)
  const { asked, ask } = line(...many, 'on-1', 'on-2', ...many, 'on-1')
  expect((await ask(5, isOn)).map(({ orgId }) => orgId)).toEqual(['on-1', 'on-2', 'on-1'])
  expect(asked).toEqual([0, 3])
})

test('one question is enough when all of them are on, and when fewer wait than there is room for', async () => {
  for (const [found, ...orgs] of [[2, 'on-1', 'on-2', 'on-1'], [1, 'off-1', 'on-1'], [0, 'off-1'], [0]] as Array<[number, ...string[]]>) {
    const { asked, ask } = line(...orgs)
    expect([(await ask(orgs.length === 3 ? 2 : 3, isOn)).length, asked.length]).toEqual([found, 1])
  }
})

test('when all are off it ends', async () => {
  const { asked, ask } = line('off-1', 'off-2', 'off-3', 'off-4')
  expect(await ask(1, isOn)).toEqual([])
  expect(asked).toEqual([0, 1, 2, 3, 4])
})
