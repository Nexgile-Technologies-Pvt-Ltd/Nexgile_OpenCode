/** The size of the window in WebKit (`window-size.ts`), without a browser; the harness's own tests look at the page (`harness.e2e.ts`). */
import { describe, expect, it } from 'bun:test'
import { EventEmitter } from 'node:events'
import type { Browser } from '@playwright/test'
import { withSizeShown } from '../window-size.ts'

/** A browser with one page, which `draw` draws. `did` is what happened, in order. */
function browserOf(name: string, draw: () => Promise<void> = async () => {}) {
  const did: string[] = []
  const page = {
    setViewportSize: async (size: { width: number; height: number }) => void did.push(`${size.width} x ${size.height}`),
    evaluate: async () => {
      did.push('asked')
      await draw()
      did.push('drawn')
    },
  }
  const newContext = async (options?: unknown) => {
    did.push(JSON.stringify(options))
    const context = Object.assign(new EventEmitter(), { newPage: async () => (context.emit('page', page), page) })
    return context
  }
  return { browser: { browserType: () => ({ name: () => name }), newContext } as unknown as Browser, did }
}
const resize = async (browser: Browser, timeout?: number) =>
  (await (await withSizeShown(browser, timeout).newContext({ locale: 'de' })).newPage()).setViewportSize({ width: 320, height: 800 })

describe('withSizeShown', () => {
  it('leaves the other browsers as they are', async () => {
    for (const name of ['chromium', 'firefox']) {
      const { browser, did } = browserOf(name)
      await resize(browser)
      expect([name, did]).toEqual([name, ['{"locale":"de"}', '320 x 800']])
    }
  })

  it('in WebKit the call comes back when the page is drawn at the new size', async () => {
    const { browser, did } = browserOf('webkit', () => new Promise(resolve => setTimeout(resolve, 20)))
    await resize(browser)
    expect(did).toEqual(['{"locale":"de"}', '320 x 800', 'asked', 'drawn'])
  })

  it('waits no longer than it may for a page that draws nothing, and not for one that is being left', async () => {
    const still = browserOf('webkit', () => new Promise(() => {}))
    await resize(still.browser, 20)
    expect(still.did).toEqual(['{"locale":"de"}', '320 x 800', 'asked'])
    const left = browserOf('webkit', async () => {
      throw new Error('Execution context was destroyed')
    })
    await resize(left.browser, 60_000)
    expect(left.did).toEqual(['{"locale":"de"}', '320 x 800', 'asked'])
  })
})
