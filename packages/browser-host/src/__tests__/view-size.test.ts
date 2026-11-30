/**
 * RUN-14 step 3 (E4): `browser-pane:set-view-size`. A size is kept within 320-1920 x 240-1200 (C13),
 * anything that is not two numbers is refused, and a browser showing a phone or tablet keeps its
 * device's screen. None of these refusals opens a page or changes the browser's size. The new size on
 * a real page, its next frame and the agent's note are in live-view.integration.test.ts (A3f, C14).
 */

import { describe, expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser } from 'playwright-core'
import { BROWSER_LIVE_VIEW_LIMITS, BROWSER_LIVE_VIEW_MESSAGES, clampViewSize } from '@nexgile/shared/protocol'
import { HeadlessBrowserPaneManager } from '../manager'
import { loopbackOnlyNetwork } from '../network'
import { NO_SITE_RULES } from '../site-policy'

describe('clampViewSize (C13)', () => {
  test('a size inside the limits is kept, the limits themselves included', () => {
    expect(clampViewSize({ width: 390, height: 844 })).toEqual({ width: 390, height: 844 })
    expect(clampViewSize({ width: 320, height: 240 })).toEqual({ width: 320, height: 240 })
    expect(clampViewSize({ width: 1920, height: 1200 })).toEqual({ width: 1920, height: 1200 })
  })

  test('below the least it is raised, above the most lowered, each side apart', () => {
    expect(clampViewSize({ width: 100, height: 100 })).toEqual({ width: 320, height: 240 })
    expect(clampViewSize({ width: 5000, height: 5000 })).toEqual({ width: 1920, height: 1200 })
    expect(clampViewSize({ width: 100, height: 5000 })).toEqual({ width: 320, height: 1200 })
    expect(clampViewSize({ width: -1, height: 0 })).toEqual({ width: 320, height: 240 })
  })

  test('a size in fractions of a pixel is rounded', () => {
    expect(clampViewSize({ width: 390.4, height: 843.6 })).toEqual({ width: 390, height: 844 })
  })

  test('anything that is not two finite numbers is null', () => {
    for (const size of [
      null,
      undefined,
      'large',
      390,
      [],
      {},
      { width: 390 },
      { height: 844 },
      { width: '390', height: 844 },
      { width: 390, height: null },
      { width: Number.NaN, height: 844 },
      { width: Number.POSITIVE_INFINITY, height: 844 },
    ]) {
      expect(clampViewSize(size)).toBeNull()
    }
  })

  test('the default size is 1280 x 800, inside the limits', () => {
    const view = BROWSER_LIVE_VIEW_LIMITS.view
    expect([view.width, view.height]).toEqual([1280, 800])
    expect(clampViewSize({ width: view.width, height: view.height })).toEqual({ width: 1280, height: 800 })
  })
})

describe('the manager refuses without opening the page', () => {
  function manager() {
    return new HeadlessBrowserPaneManager({
      configDir: mkdtempSync(join(tmpdir(), 'browser-host-view-size-')),
      network: loopbackOnlyNetwork(),
      sitePolicy: NO_SITE_RULES,
      sweep: false,
      launch: async (): Promise<Browser> => { throw new Error('Chromium was started') },
    })
  }
  const caller = { clientId: 'c1', sub: 'member-a', name: 'Member A', role: 'editor' as const }

  test('a size that is not two numbers: refused in words, the browser\'s size unchanged', async () => {
    const m = manager()
    const id = m.createForSession('chat-1')
    const before = { ...m.inspect(id)!.viewport }
    for (const size of [null, { width: '390', height: 844 }, { width: 390 }, { width: Number.NaN, height: 1 }]) {
      await expect(m.setViewSize(id, size, caller)).rejects.toThrow('A view size is a width and a height, in pixels.')
    }
    expect(m.inspect(id)!.viewport).toEqual(before)
    expect(m.isChromiumRunning()).toBe(false)
  })

  test('a browser showing a phone or tablet keeps its device\'s screen', async () => {
    const m = manager()
    for (const device of ['phone', 'tablet'] as const) {
      const id = m.createForSession(`chat-${device}`)
      const instance = m.inspect(id)!
      instance.device = device
      const before = { ...instance.viewport }
      await expect(m.setViewSize(id, { width: 390, height: 844 }, caller)).rejects.toThrow(BROWSER_LIVE_VIEW_MESSAGES.deviceScreen)
      expect(instance.viewport).toEqual(before)
    }
    expect(m.isChromiumRunning()).toBe(false)
  })
})
