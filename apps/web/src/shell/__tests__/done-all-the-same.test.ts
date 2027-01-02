/** Somebody hands their organisation over, or deletes it, and the answer gets lost: whether it was done is read off their own session. */
import { expect, test } from 'bun:test'
import { PlatformApiError } from '@nexgile/platform-client'
import { orDoneAllTheSame } from '../done-all-the-same'
import type { Membership } from '../session'

const lost = new PlatformApiError({ status: 0, code: 'network', message: 'lost' })
const mine = (role: string) => [{ orgId: 'a', role }] as unknown as Membership[]
const isHandedOver = (all: readonly Membership[]) => all.some(({ orgId, role }) => orgId === 'a' && role !== 'owner')
/** A session that reads `after` when it is asked again; `after` null: the line is still down. */
function session(after: Membership[] | null) {
  let now = mine('owner')
  let reads = 0
  return {
    refresh: async () => { reads += 1; if (!after) throw new Error('offline'); now = after },
    snapshot: () => ({ state: 'signed-in', session: { memberships: now } }) as never,
    reads: () => reads,
  }
}

test('an answer that came is handed on, and nothing is read', async () => {
  const s = session(mine('admin'))
  expect(await orDoneAllTheSame(Promise.resolve('ok'), isHandedOver, s)).toBe('ok')
  expect(s.reads()).toBe(0)
})

test('without an answer the session says that it was done', async () => {
  expect(await orDoneAllTheSame(Promise.reject(lost), isHandedOver, session(mine('admin')))).toBeNull()
})

test('the second press may hear that it is not allowed any more: that is the same', async () => {
  const refused = new PlatformApiError({ status: 403, code: 'forbidden', message: 'no' })
  refused.isMaybeOwn = true
  expect(await orDoneAllTheSame(Promise.reject(refused), isHandedOver, session(mine('admin')))).toBeNull()
})

test('it was not done, or nobody can tell: the person hears what was wrong', async () => {
  for (const after of [mine('owner'), null]) await expect(orDoneAllTheSame(Promise.reject(lost), isHandedOver, session(after))).rejects.toBe(lost)
})

test('a refusal of its own stays one, also when somebody else took the right away', async () => {
  const s = session(mine('admin'))
  const refused = new PlatformApiError({ status: 403, code: 'forbidden', message: 'no' })
  await expect(orDoneAllTheSame(Promise.reject(refused), isHandedOver, s)).rejects.toBe(refused)
  expect(s.reads()).toBe(0)
})
