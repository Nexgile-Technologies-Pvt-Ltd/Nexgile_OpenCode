import { describe, expect, it } from 'bun:test'
import { createStepLimitGate } from './step-limit-gate.ts'

const elapsed = async (wait: () => Promise<void>) => { const start = performance.now(); await wait(); return performance.now() - start }

describe('the limit of steps', () => {
  it('holds the request after the last step until the stop is there, and sends it when none comes', async () => {
    const gate = createStepLimitGate(400)
    gate.begin(2)
    for (let step = 0; step < 2; step++) { gate.note(); expect(await elapsed(gate.wait)).toBeLessThan(200) }
    gate.note()
    setTimeout(gate.letGo, 20)
    expect(await elapsed(gate.wait)).toBeWithin(15, 300)
    gate.begin(0)
    gate.note()
    expect(await elapsed(gate.wait)).toBeGreaterThan(390)
    // The host let it go: the ones after it are not held either
    gate.note()
    expect(await elapsed(gate.wait)).toBeLessThan(200)
  })

  it('holds nothing without a limit, and nothing of the next prompt', async () => {
    const gate = createStepLimitGate(400)
    gate.begin(undefined)
    for (let step = 0; step < 50; step++) { gate.note(); await gate.wait() }
    gate.begin(1)
    gate.note()
    gate.note()
    const held = elapsed(gate.wait)
    gate.begin(3)
    expect(await held).toBeLessThan(200)
    gate.note()
    expect(await elapsed(gate.wait)).toBeLessThan(200)
  })
})
