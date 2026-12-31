/** AUT-1: the two parts of a task's page ask the platform once for both, more often while something runs, and an older answer never undoes a change. */
import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test'
import type { TaskOverview } from '@nexgile/platform-client'
import { TaskPageStore, taskPageStore, forgetTaskPages, type TasksClient } from '../task-page'
import { address, AT, message, overview, shownTrigger, PLACE } from './fixtures'

class Client {
  asked = 0
  answers: Array<() => Promise<TaskOverview>> = []
  last: () => Promise<TaskOverview> = async () => overview()
  readonly call = (() => {
    this.asked += 1
    return (this.answers.shift() ?? this.last)()
  }) as unknown as TasksClient['call']
}
let shown: DocumentVisibilityState = 'visible'
const heard = new Set<() => void>()
const real = globalThis.document
beforeEach(() => {
  shown = 'visible'
  heard.clear()
  globalThis.document = {
    get visibilityState() {
      return shown
    },
    addEventListener: (_: string, listener: () => void) => heard.add(listener),
    removeEventListener: (_: string, listener: () => void) => heard.delete(listener),
  } as never
  jest.useFakeTimers({ now: Date.parse(AT) + 3_600_000 })
})
afterEach(() => {
  jest.useRealTimers()
  globalThis.document = real
  forgetTaskPages()
})
const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}
const wait = async (ms: number) => {
  jest.advanceTimersByTime(ms)
  await settle()
}
const gone = () => Object.assign(new Error('gone'), { status: 404, code: 'not_found' })

describe('a page of a task', () => {
  test('two parts, one question; none after both are closed', async () => {
    const client = new Client()
    const store = new TaskPageStore(client, PLACE)
    const [a, b] = [store.subscribe(() => {}), store.subscribe(() => {})]
    await settle()
    expect([client.asked, store.get().state]).toEqual([1, 'ready'])
    await wait(15_000)
    expect(client.asked).toBe(2)
    a()
    await wait(15_000)
    expect(client.asked).toBe(3)
    b()
    await wait(60_000)
    expect([client.asked, heard.size]).toEqual([3, 0])
  })
  test('every 4 seconds while a message waits or runs, every 15 when nothing does, never while nobody looks', async () => {
    const client = new Client()
    client.last = async () => overview({ messages: [message(1, { state: 'working' })] })
    const store = new TaskPageStore(client, PLACE)
    const close = store.subscribe(() => {})
    await settle()
    await wait(4_000)
    expect(client.asked).toBe(2)
    client.last = async () => overview({ messages: [message(1)] })
    await wait(4_000)
    await wait(4_000)
    expect(client.asked).toBe(3)
    shown = 'hidden'
    await wait(60_000)
    expect(client.asked).toBe(3)
    shown = 'visible'
    for (const listener of heard) listener()
    await settle()
    expect(client.asked).toBe(4)
    close()
  })
  test('every 4 seconds in the first minutes after the address was made or a message came: somebody tries it out', async () => {
    const at = (minutes: number) => new Date(Date.parse(AT) + 3_600_000 - minutes * 60_000).toISOString()
    for (const [made, came, asked] of [[1, null, 3], [30, null, 1], [30, 1, 3], [30, 20, 1]] as const) {
      const client = new Client()
      client.last = async () => overview({ address: address({ madeAt: at(made) }), messages: came === null ? [] : [message(1, { receivedAt: at(came) })] })
      const close = new TaskPageStore(client, PLACE).subscribe(() => {})
      await settle()
      await wait(4_000)
      await wait(4_000)
      expect([made, came, client.asked]).toEqual([made, came, asked])
      close()
    }
  })
  test('AUT-2: and in the first minutes after a trigger was added, however old the address is', async () => {
    const at = (minutes: number) => new Date(Date.parse(AT) + 3_600_000 - minutes * 60_000).toISOString()
    for (const [added, asked] of [[1, 3], [30, 1]] as const) {
      const client = new Client()
      client.last = async () => overview({ address: address({ madeAt: at(50) }), triggers: [shownTrigger({ madeAt: at(40) }), shownTrigger({ madeAt: at(added) })] })
      const close = new TaskPageStore(client, PLACE).subscribe(() => {})
      await settle()
      await wait(4_000)
      await wait(4_000)
      expect([added, client.asked]).toEqual([added, asked])
      close()
    }
  })
  test('a task that the platform does not know yet is asked for again soon', async () => {
    const client = new Client()
    client.answers = [async () => Promise.reject(gone())]
    const store = new TaskPageStore(client, PLACE)
    const close = store.subscribe(() => {})
    await settle()
    expect(store.get()).toMatchObject({ state: 'unknown', overview: null })
    await wait(3_000)
    expect(store.get().state).toBe('ready')
    close()
  })
  test('one that fails keeps what was there, and says so; the next answer takes it away', async () => {
    const client = new Client()
    const store = new TaskPageStore(client, PLACE)
    const close = store.subscribe(() => {})
    await settle()
    client.answers = [async () => Promise.reject(new Error('down'))]
    await wait(15_000)
    expect([store.get().state, store.get().overview?.address?.ends, (store.get().error as Error).message]).toEqual(['ready', '3f9c', 'down'])
    await wait(15_000)
    expect(store.get().error).toBeNull()
    const never = new TaskPageStore(Object.assign(new Client(), { last: async () => Promise.reject(new Error('down')) }), PLACE)
    await never.refresh()
    expect(never.get()).toMatchObject({ state: 'failed', overview: null })
    close()
  })
  test('an answer from before a change comes after it: the change stays', async () => {
    const client = new Client()
    const store = new TaskPageStore(client, PLACE)
    const close = store.subscribe(() => {})
    await settle()
    let answerLate!: (o: TaskOverview) => void
    client.answers = [() => new Promise((resolve) => (answerLate = resolve)), async () => overview({ address: address({ ends: 'new1' }) })]
    void store.refresh()
    store.setAddress(address({ ends: 'new1' }))
    expect(store.get().overview?.address?.ends).toBe('new1')
    await settle()
    answerLate(overview({ address: address({ ends: 'old1' }) }))
    await settle()
    expect(store.get().overview?.address?.ends).toBe('new1')
    store.setAddress(null)
    expect(store.get().overview).toMatchObject({ address: null, task: { hasAddress: false } })
    close()
  })
  test('one store for each task', () => {
    const client = new Client()
    expect(taskPageStore(client, PLACE)).toBe(taskPageStore(client, { ...PLACE }))
    expect(taskPageStore(client, { ...PLACE, taskId: 'task2' })).not.toBe(taskPageStore(client, PLACE))
  })
})
