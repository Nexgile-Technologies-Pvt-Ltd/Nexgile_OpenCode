import { expect, test } from 'bun:test'
import { watchUse } from '../last-use.ts'

test('how long nobody has done anything: from the moment the page was opened, and again from each sign of somebody', () => {
  let now = 1_000_000
  const heard = new Map<string, () => void>()
  const idle = watchUse({ addEventListener: (sign: string, listener: () => void) => void heard.set(sign, listener) } as never, () => now)
  expect(idle()).toBe(0)
  now += 61_999
  expect(idle()).toBe(61)
  for (const sign of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) {
    now += 90_000
    expect(idle()).toBeGreaterThanOrEqual(90)
    heard.get(sign)!()
    expect([sign, idle()]).toEqual([sign, 0])
  }
  // somebody sets the clock of the machine back
  now -= 3_600_000
  expect(idle()).toBe(0)
})
