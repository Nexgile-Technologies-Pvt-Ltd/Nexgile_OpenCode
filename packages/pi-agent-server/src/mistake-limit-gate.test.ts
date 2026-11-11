import { describe, expect, it } from 'bun:test'
import { createMistakeLimitGate } from './mistake-limit-gate.ts'

const elapsed = async (wait: () => Promise<void>) => { const start = Date.now(); await wait(); return Date.now() - start }

describe('error limit gate (PRV-04)', () => {
  it('holds the next request once the limit of failed calls in a row is reached, then lets requests go', async () => {
    const gate = createMistakeLimitGate(() => 3, 50)
    gate.note(true); gate.note(true)
    expect(await elapsed(() => gate.wait())).toBeLessThan(20)
    gate.note(true)
    expect(await elapsed(() => gate.wait())).toBeGreaterThanOrEqual(45)
    // Counting starts again: a request the host let go is not held again
    expect(await elapsed(() => gate.wait())).toBeLessThan(20)
  })

  it('counts failures in a row only, per prompt, and does nothing without a limit', async () => {
    const gate = createMistakeLimitGate(() => 2, 50)
    gate.note(true); gate.note(false); gate.note(true)
    expect(await elapsed(() => gate.wait())).toBeLessThan(20)
    gate.reset(); gate.note(true)
    expect(await elapsed(() => gate.wait())).toBeLessThan(20)
    const off = createMistakeLimitGate(() => 0, 50)
    off.note(true); off.note(true); off.note(true)
    expect(await elapsed(() => off.wait())).toBeLessThan(20)
  })
})
