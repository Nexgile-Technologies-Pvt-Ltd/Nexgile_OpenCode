/** TIM-4: when the pages ask how the line stands: often while something of the person waits, seldom otherwise, never while nobody looks. */
import { describe, expect, test } from 'bun:test'
import type { WorkspaceLine } from '@nexgile/platform-client'
import { createLineStore, LINE_FAILED_MAX_MS, LINE_NOW_MS, LINE_SELDOM_MS, lineStoreFor } from '../line-store'
import { lineClient, lineOf, ORG, PROJECT, refusal, waiting } from './fixtures'

const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

function setup(answers: Array<WorkspaceLine | Error | (() => unknown)>, projectId: string | null = null) {
  const route = projectId === null ? 'workspaces.line' : 'specs.projects.workspaceLine'
  const { client, calls } = lineClient({ [route]: answers })
  const timers = new Map<number, { fn: () => void; ms: number }>()
  let n = 0
  let isVisible = true
  let onVisible: (() => void) | null = null
  const store = createLineStore({
    client, orgId: ORG, projectId,
    setTimer: (fn, ms) => {
      timers.set(++n, { fn, ms })
      return n
    },
    clearTimer: (h) => void timers.delete(h as number),
    visible: () => isVisible,
    onVisible: (listener) => {
      onVisible = listener
      return () => {
        onVisible = null
      }
    },
  })
  return {
    store, calls,
    planned: () => [...timers.values()].map((t) => t.ms),
    async fire() {
      const [[id, timer]] = [...timers.entries()] as unknown as [[number, { fn: () => void }]]
      timers.delete(id)
      timer.fn()
      await settle()
    },
    async show(now: boolean) {
      isVisible = now
      onVisible?.()
      await settle()
    },
    isListening: () => onVisible !== null,
  }
}

describe('how often the line is read', () => {
  test('every five seconds while something of the person waits or a dialog is open, every half a minute otherwise', async () => {
    const { store, calls, planned, fire } = setup([lineOf(), lineOf({ mine: [waiting()] }), lineOf()])
    const seldom = store.watch('seldom')
    await settle()
    expect([calls.length, planned()]).toEqual([1, [LINE_SELDOM_MS]])
    await fire()
    expect(planned()).toEqual([LINE_NOW_MS])
    await fire()
    expect(planned()).toEqual([LINE_SELDOM_MS])
    // a dialog opens: it reads at once, and goes on often
    const now = store.watch('now')
    await settle()
    expect([calls.length, planned()]).toEqual([4, [LINE_NOW_MS]])
    now()
    await fire()
    expect(planned()).toEqual([LINE_SELDOM_MS])
    seldom()
    expect(planned()).toEqual([])
  })

  test('nothing while the page is out of sight, and at once when it is back; nobody is listened to after the last one went', async () => {
    const { store, calls, planned, show, isListening } = setup([lineOf()])
    const end = store.watch('now')
    await settle()
    await show(false)
    expect([calls.length, planned()]).toEqual([1, []])
    await show(true)
    expect([calls.length, planned()]).toEqual([2, [LINE_NOW_MS]])
    end()
    expect([planned(), isListening()]).toEqual([[], false])
  })

  test('failures make it wait longer each time, up to a minute, and what was known stays with why', async () => {
    const known = lineOf({ mine: [waiting()] })
    const { store, planned, fire } = setup([known, refusal(500, 'internal'), refusal(500, 'internal'), refusal(500, 'internal'), refusal(500, 'internal'), refusal(500, 'internal'), known])
    store.watch('now')
    await settle()
    const waits: number[] = []
    for (let i = 0; i < 5; i++) {
      await fire()
      waits.push(planned()[0]!)
      expect(store.snapshot().line).toEqual(known)
      expect(store.snapshot().problem).not.toBeNull()
    }
    expect(waits).toEqual([10_000, 20_000, 40_000, LINE_FAILED_MAX_MS, LINE_FAILED_MAX_MS])
    await fire()
    expect([planned(), store.snapshot().problem]).toEqual([[LINE_NOW_MS], null])
  })

  test('with the switch off, or for somebody who may not read it, there is nothing to show', async () => {
    for (const refused of [refusal(403, 'feature_disabled'), refusal(403, 'forbidden'), refusal(404, 'not_found')]) {
      const { store, planned } = setup([refused])
      store.watch('now')
      await settle()
      expect([store.snapshot().isOff, store.snapshot().line, planned()]).toEqual([true, null, [LINE_FAILED_MAX_MS]])
    }
  })

  test('a read that is asked for during another one comes after it, once, so that its answer is newer', async () => {
    const first = Promise.withResolvers<WorkspaceLine>()
    const { store, calls } = setup([() => first.promise, lineOf({ waiting: 9 })])
    const reading = store.load()
    const again = [store.load(), store.load(), store.load()]
    await settle()
    expect(calls.length).toBe(1)
    first.resolve(lineOf({ waiting: 1 }))
    await reading
    await Promise.all(again)
    expect([calls.length, store.snapshot().line?.waiting]).toEqual([2, 9])
  })

  test('a page of a project asks for that project, and each place has one store', async () => {
    const { store, calls } = setup([lineOf()], PROJECT)
    await store.load()
    expect(calls).toEqual([{ route: 'specs.projects.workspaceLine', input: { params: { orgId: ORG, projectId: PROJECT } } }])
    const { client } = lineClient({})
    expect(lineStoreFor(client, ORG, null)).toBe(lineStoreFor(client, ORG, null))
    expect(lineStoreFor(client, ORG, null)).not.toBe(lineStoreFor(client, ORG, PROJECT))
    expect(lineStoreFor(client, ORG, null)).not.toBe(lineStoreFor(lineClient({}).client, ORG, null))
  })
})
