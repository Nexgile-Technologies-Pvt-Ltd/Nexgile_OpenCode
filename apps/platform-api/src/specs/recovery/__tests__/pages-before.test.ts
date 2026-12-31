/** WLK-3: which pages of the design a second run leaves as they are. What it reads of the runs before is tested in pages.integration.ts. */
import { expect, test } from 'bun:test'
import { isAsBefore, type CodeSince } from '../pages-before.ts'

const since = (...other: string[]): CodeSince => ({ compared: new Set(['shop', 'desk']), other, repositories: new Map([['summit/shop', 'shop'], ['summit/desk', 'desk']]) })
const page = (paths: string[], over: Partial<Parameters<typeof isAsBefore>[0]> = {}) => ({ kind: 'part' as const, repository: 'Summit/Shop', paths: paths.map((path) => ({ path, files: 0 })), ...over })
const overview = page(['/'], { kind: 'overview' })

test('a part is as before while no file below its places is another one', () => {
  const orders = page(['services/orders/', 'jobs/nightly.sql'])
  expect(isAsBefore(orders, since())).toBe(true)
  for (const other of ['shop:services/orders/src/place.ts', 'shop:jobs/nightly.sql']) expect([other, isAsBefore(orders, since(other))]).toEqual([other, false])
  // beside it, with the same beginning, in the other repository, or with a colon and slashes in its name
  for (const other of ['shop:services/orders-old/place.ts', 'shop:jobs/nightly.sql.bak', 'desk:services/orders/src/place.ts', 'shop:a:services/orders/x.ts']) expect([other, isAsBefore(orders, since(other))]).toEqual([other, true])
  expect(isAsBefore(page(['/']), since('shop:index.ts'))).toBe(false)
})

test('a part in two repositories needs both, and one that nobody compared or that is gone is written', () => {
  const mail = page(['services/mail/', 'summit/desk//mail/'])
  expect(isAsBefore(mail, since())).toBe(true)
  expect(isAsBefore(mail, since('desk:mail/send.ts'))).toBe(false)
  expect(isAsBefore(mail, since('shop:mail/send.ts'))).toBe(true)
  expect(isAsBefore(page(['summit/desk//']), since('desk:index.ts'))).toBe(false)
  expect(isAsBefore(mail, { ...since(), compared: new Set(['shop']) })).toBe(false)
  expect(isAsBefore(page(['services/mail/', 'summit/gone//mail/']), since())).toBe(false)
})

test('the overview is as before when nothing at all is another one, in every repository', () => {
  expect(isAsBefore(overview, since())).toBe(true)
  expect(isAsBefore(overview, since('desk:mail/send.ts'))).toBe(false)
  expect(isAsBefore(overview, { ...since(), compared: new Set(['shop']) })).toBe(false)
})
