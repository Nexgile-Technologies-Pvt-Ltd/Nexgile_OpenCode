import { describe, expect, test } from 'bun:test'
import { waitForWholeStack, type StatusRun } from '../whole-stack.ts'

const healthy: StatusRun = { status: 0, stdout: 'web healthy\n', stderr: '' }
const busy: StatusRun = { status: 1, stdout: 'web unhealthy\n', stderr: '' }

/** Answers each run in turn, then the last one for ever; counts the looks. */
function looks(...runs: StatusRun[]) {
  const seen = { count: 0 }
  return { seen, look: () => runs[Math.min(seen.count++, runs.length - 1)]! }
}

describe('waitForWholeStack', () => {
  test('a healthy stack is looked at once', async () => {
    const { seen, look } = looks(healthy)
    await waitForWholeStack(look, 1_000, 1)
    expect(seen.count).toBe(1)
  })

  test('a web server that is busy after its start is asked again until it answers', async () => {
    const { seen, look } = looks(busy, busy, healthy)
    await waitForWholeStack(look, 1_000, 1)
    expect(seen.count).toBe(3)
  })

  test('a service that stays down fails with the table of the last look', async () => {
    const { seen, look } = looks(busy)
    await expect(waitForWholeStack(look, 20, 5)).rejects.toThrow('web unhealthy')
    expect(seen.count).toBeGreaterThan(1)
  })
})
