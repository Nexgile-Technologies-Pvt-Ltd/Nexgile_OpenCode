import { describe, expect, test } from 'bun:test'
import { createSettledSave } from '../settled-save'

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
