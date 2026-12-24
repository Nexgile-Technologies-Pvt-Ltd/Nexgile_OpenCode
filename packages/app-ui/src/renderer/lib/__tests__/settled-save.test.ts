import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createSettledSave, onPageLeaving } from '../settled-save'

const STEP = 20

/** Types a letter every 20 ms for `keys` keys and returns what was saved while typing. */
async function type(save: ReturnType<typeof createSettledSave>, keys: number): Promise<string[]> {
  const saved: string[] = []
  let text = ''
  for (let key = 0; key < keys; key++) {
    text += 'x'
    const now = text
    save.touch(() => { saved.push(now) })
    await Bun.sleep(STEP)
  }
  return saved
}

describe('saving what somebody types', () => {
  test('waits for a pause, then saves once, the last words', async () => {
    const save = createSettledSave(60)
    const saved = await type(save, 5)
    expect(saved).toEqual([])
    await Bun.sleep(120)
    expect(saved).toEqual(['xxxxx'])
  })

  test('with a longest wait, also saves in the middle of a message written in one go', async () => {
    const save = createSettledSave(200, 100)
    const saved = await type(save, 30)
    expect(saved.length).toBeGreaterThanOrEqual(2)
    expect(saved.length).toBeLessThan(10)
    save.cancel()
  })

  test('a page that goes away saves what waits, at once and once', async () => {
    const save = createSettledSave(60)
    const saved = await type(save, 1)
    save.flush()
    expect(saved).toEqual(['x'])
    save.flush()
    await Bun.sleep(100)
    expect(saved).toEqual(['x'])
  })

  test('what was sent or cleared is not saved any more', async () => {
    const save = createSettledSave(40)
    const saved = await type(save, 1)
    save.cancel()
    save.flush()
    await Bun.sleep(80)
    expect(saved).toEqual([])
  })

  test('one change can wait longer than the others', async () => {
    const save = createSettledSave(20)
    const saved: string[] = []
    save.touch(() => { saved.push('large') }, 200)
    await Bun.sleep(80)
    expect(saved).toEqual([])
    save.flush()
    expect(saved).toEqual(['large'])
  })
})

describe('onPageLeaving', () => {
  /** A window as Chromium's: its own listeners run in the order they were added, whatever their options say. */
  function eventsInOrder() {
    const listeners = new Map<string, Set<() => void>>()
    return {
      addEventListener: (type: string, listener: () => void) => { listeners.set(type, (listeners.get(type) ?? new Set()).add(listener)) },
      removeEventListener: (type: string, listener: () => void) => { listeners.get(type)?.delete(listener) },
      fire: (type: string) => { for (const listener of [...(listeners.get(type) ?? [])]) listener() },
      count: () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0),
    }
  }

  const before = { window: globalThis.window, document: globalThis.document }
  const page = { window: eventsInOrder(), document: { ...eventsInOrder(), visibilityState: 'visible' } }
  beforeEach(() => { Object.assign(globalThis, page) })
  afterEach(() => { Object.assign(globalThis, before) })

  test('the field hands its text on before the app saves it, though the app listened first', () => {
    const saved: string[] = []
    const appSave = createSettledSave(500)
    const fieldSync = createSettledSave(300)
    const stopApp = onPageLeaving(() => appSave.flush())
    const stopField = onPageLeaving(() => fieldSync.flush(), { first: true })
    fieldSync.touch(() => appSave.touch(() => saved.push('Which trains')))

    page.window.fire('beforeunload')
    expect(saved).toEqual(['Which trains'])
    page.window.fire('pagehide')
    expect(saved).toEqual(['Which trains'])
    stopApp()
    stopField()
  })

  test('a hidden page saves, one that is shown again does not, and nothing is left behind', () => {
    let calls = 0
    const save = () => { calls++ }
    const stops = [onPageLeaving(save), onPageLeaving(save)]
    page.document.visibilityState = 'hidden'
    page.document.fire('visibilitychange')
    expect(calls).toBe(2)
    page.document.visibilityState = 'visible'
    page.document.fire('visibilitychange')
    expect(calls).toBe(2)

    stops[0]!()
    stops[0]!()
    page.window.fire('pagehide')
    expect(calls).toBe(3)
    stops[1]!()
    expect(page.window.count() + page.document.count()).toBe(0)
  })
})
