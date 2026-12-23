/** SCP-10: the variants of a project, read once for the page, again after a change, and never a reason to fail. */
import { afterEach, describe, expect, test } from 'bun:test'
import { ORG_ID, PROJECT_ID } from '../../__tests__/fixtures'
import { createProjectVariants, followProjectVariants, resetProjectVariants } from '../project-variants'
import { COUNTRIES, EDITIONS } from './fixtures'

const settled = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms))
type Answer = { enabled: boolean; dimensions: typeof COUNTRIES; version: number }

function setUp(first: Answer | Error) {
  const answers: { next: Answer | Error; calls: number } = { next: first, calls: 0 }
  const client = {
    call: async (id: string) => {
      expect(id).toBe('specs.variants.get')
      answers.calls++
      if (answers.next instanceof Error) throw answers.next
      return answers.next
    },
  } as never
  let send: ((event: { type?: string }) => void) | null = null
  const win = new EventTarget()
  const store = createProjectVariants({
    client,
    orgId: ORG_ID,
    projectId: PROJECT_ID,
    win: win as never,
    settleMs: 0,
    onEvent: ((_o: string, _p: string, listener: typeof send) => ((send = listener), () => (send = null))) as never,
  })
  return { answers, store, win, client, event: (type: string) => send?.({ type }), isWatched: () => send !== null }
}

describe('the variants of the page’s project', () => {
  afterEach(resetProjectVariants)

  test('are read once for everybody who asks, and again after a change of the list and a return to the window', async () => {
    const { answers, store, win, event, isWatched } = setUp({ enabled: true, dimensions: COUNTRIES, version: 1 })
    let told = 0
    store.subscribe(() => told++)
    const stops = [store.follow(), store.follow()]
    await settled()
    expect([answers.calls, told, store.variants()]).toEqual([1, 1, COUNTRIES])
    const same = store.variants()

    event('document.changed')
    await settled()
    expect(answers.calls).toBe(1)
    // the same list again tells nobody
    win.dispatchEvent(new Event('focus'))
    await settled()
    expect([answers.calls, told, store.variants() === same]).toEqual([2, 1, true])

    answers.next = { enabled: true, dimensions: EDITIONS, version: 2 }
    event('variants.changed')
    event('variants.changed')
    await settled()
    expect([answers.calls, told, store.variants()]).toEqual([3, 2, EDITIONS])

    stops[0]!()
    stops[0]!()
    expect(isWatched()).toBe(true)
    stops[1]!()
    expect(isWatched()).toBe(false)
  })
  test('a read that fails keeps what is known; the switch off is none', async () => {
    const { answers, store } = setUp(new Error('offline'))
    store.follow()
    await settled()
    expect(store.variants()).toEqual([])
    answers.next = { enabled: true, dimensions: COUNTRIES, version: 4 }
    await store.refresh()
    answers.next = Object.assign(new Error('x'), { status: 503 })
    await store.refresh()
    expect(store.variants()).toEqual(COUNTRIES)
    answers.next = { enabled: false, dimensions: COUNTRIES, version: 4 }
    await store.refresh()
    expect(store.variants()).toEqual([])
  })
  test('what a save answered stands, also when an older read comes in after it', async () => {
    const { store } = setUp({ enabled: true, dimensions: COUNTRIES, version: 1 })
    const reading = store.refresh()
    store.saved({ enabled: true, dimensions: EDITIONS as never, version: 2 })
    await reading
    expect(store.variants()).toEqual(EDITIONS)
  })
  test('the checks do not ask for somebody who has a part of the project only, nor without a project', () => {
    const { client, answers } = setUp({ enabled: true, dimensions: COUNTRIES, version: 1 })
    expect(followProjectVariants(client, { orgId: ORG_ID, projectId: PROJECT_ID, part: true }, () => {})).toBeNull()
    expect(followProjectVariants(client, { orgId: ORG_ID }, () => {})).toBeNull()
    expect(answers.calls).toBe(0)
  })
})
