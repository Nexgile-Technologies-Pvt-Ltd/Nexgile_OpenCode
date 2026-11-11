/**
 * The wait before the agent clicks at a point: the page's view must keep its size for a moment,
 * because Chromium drops input sent while the view is being resized (the Browser panel docking).
 */
import { describe, expect, it } from 'bun:test'

const { STEADY_PAGE_MAX_WAIT_MS, STEADY_PAGE_MS, waitForSteadyPage } = await import('../input')

const instance = (changedAt?: number) => ({ pageBoundsChangedAt: changedAt }) as any

describe('waitForSteadyPage', () => {
  it('does not wait for a page whose size never changed or settled long ago', async () => {
    const start = Date.now()
    await waitForSteadyPage(instance())
    await waitForSteadyPage(instance(start - 10_000))
    expect(Date.now() - start).toBeLessThan(50)
  })

  it('waits until the size has held for the steady time', async () => {
    const start = Date.now()
    await waitForSteadyPage(instance(start))
    const waited = Date.now() - start
    expect(waited).toBeGreaterThanOrEqual(STEADY_PAGE_MS - 5)
    expect(waited).toBeLessThan(STEADY_PAGE_MS + 200)
  })

  it('gives up after the longest wait when the page keeps resizing', async () => {
    const page = instance(Date.now())
    const timer = setInterval(() => { page.pageBoundsChangedAt = Date.now() }, 50)
    const start = Date.now()
    try {
      await waitForSteadyPage(page)
    } finally {
      clearInterval(timer)
    }
    const waited = Date.now() - start
    expect(waited).toBeGreaterThanOrEqual(STEADY_PAGE_MAX_WAIT_MS - 5)
    expect(waited).toBeLessThan(STEADY_PAGE_MAX_WAIT_MS + 300)
  })
})
