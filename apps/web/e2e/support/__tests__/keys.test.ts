/** Presses until something has the focus (`keys.ts`), without a browser. */
import { describe, expect, it } from 'bun:test'
import type { Locator } from '@playwright/test'
import { pressUntilFocused } from '../keys.ts'

/** A menu that moves the focus only after it was looked for `late` times, as one that moves it in a task of its own. */
function menuOf(entries: number, target: number, late = 2) {
  let [at, wanted, looks, presses] = [0, 0, 0, 0]
  const look = () => {
    if (at !== wanted && ++looks > late) [at, looks] = [wanted, 0]
    return at
  }
  const page = {
    evaluateHandle: async () => ({ at: look(), dispose: async () => {} }),
    keyboard: { press: async () => void (presses++, (wanted = Math.min(wanted + 1, entries - 1))) },
    waitForFunction: async (_look: unknown, before: { at: number }) => {
      for (let i = 0; i < 10; i++) if (look() !== before.at) return
      throw new Error('Timeout')
    },
  }
  const locator = { page: () => page, evaluate: async () => look() === target } as unknown as Locator
  return { locator, now: () => ({ at, presses }) }
}

describe('pressUntilFocused', () => {
  it('stops at what it looks for, though the menu moves the focus late', async () => {
    const menu = menuOf(8, 2)
    await pressUntilFocused(menu.locator, 'ArrowDown', 40)
    expect(menu.now()).toEqual({ at: 2, presses: 2 })
  })

  it('presses nothing when that has the focus already', async () => {
    const menu = menuOf(8, 0)
    await pressUntilFocused(menu.locator, 'ArrowDown', 40)
    expect(menu.now()).toEqual({ at: 0, presses: 0 })
  })

  it('gives up at the end of the menu, and after so many presses', async () => {
    const without = menuOf(3, 9)
    await pressUntilFocused(without.locator, 'ArrowDown', 40)
    expect(without.now()).toEqual({ at: 2, presses: 3 })
    const far = menuOf(8, 7)
    await pressUntilFocused(far.locator, 'ArrowDown', 3)
    expect(far.now()).toEqual({ at: 3, presses: 3 })
  })
})
