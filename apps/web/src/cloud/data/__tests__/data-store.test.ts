/** WIS-4: what a workspace knows of the databases that its chats can ask. The panel itself is walked in apps/web/e2e/cowork-databases-chat.e2e.ts. */
import { expect, test } from 'bun:test'
import type { PlatformClient } from '@nexgile/platform-client'
import { createDatabaseStore } from '../data-store'

const world = (answers: Array<unknown>) => {
  let asked = 0
  const call = (async () => {
    asked++
    const answer = answers.shift()
    await Bun.sleep(1)
    if (answer instanceof Error || (answer as { status?: number }).status) throw answer
    return { items: answer }
  }) as unknown as PlatformClient['call']
  const store = createDatabaseStore({ client: { call }, orgId: 'org' })
  let told = 0
  store.subscribe(() => { told++ })
  return { store, asked: () => asked, told: () => told }
}
const sales = [{ id: 'sales' }]

test('two that look at the same moment share one answer, and everybody hears of it', async () => {
  const { store, asked, told } = world([sales, []])
  expect(store.snapshot()).toBeNull()
  expect(await Promise.all([store.load(), store.load()])).toEqual([sales, sales] as never)
  expect([asked(), told()]).toEqual([1, 1])
  await store.load()
  expect([asked(), store.snapshot()]).toEqual([2, []])
})

test('what is known stays when nobody answers, and goes when it is not theirs any more', async () => {
  const { store } = world([new Error('away'), sales, { status: 503 }, { status: 403 }])
  expect(await store.load()).toBeNull()
  await store.load()
  expect(await store.load()).toEqual(sales as never)
  expect(await store.load()).toEqual([])
})
