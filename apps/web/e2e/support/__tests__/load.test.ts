/**
 * `gotoReady` (support/load.ts) with a stand-in page: a load whose requests Chromium cut short with
 * net::ERR_NETWORK_CHANGED loads again, at most twice; a page that does not show for another reason, or a request
 * failed with another error, fails at once; the listener is taken off whatever happens. Then `loadUntilShown`.
 */
import { describe, expect, it } from 'bun:test'
import { EventEmitter } from 'node:events'
import type { Page } from '@playwright/test'
import { CUT_IMPORT, gotoReady, loadUntilShown, NETWORK_CHANGED } from '../load.ts'

const failed = (url: string, errorText: string) => ({ url: () => url, failure: () => ({ errorText }) })

/** A page whose n-th load (from 0) runs `loads[n]`, which may emit failed requests or throw. */
function standIn(loads: Array<(page: EventEmitter) => void>) {
  const emitter = new EventEmitter()
  const visited: string[] = []
  const page = Object.assign(emitter, {
    async goto(url: string) {
      const load = loads[visited.length] ?? (() => {})
      visited.push(url)
      load(emitter)
      return null
    },
  })
  return { page: page as unknown as Page, emitter, visited }
}

const lines: string[] = []
const log = (line: string) => { lines.push(line) }

describe('gotoReady', () => {
  it('shows at the first load: one goto, nothing logged, and the listener is gone', async () => {
    const { page, emitter, visited } = standIn([])
    lines.length = 0
    await gotoReady(page, '/o/acme/settings/activity', async () => {}, { log })
    expect(visited).toEqual(['/o/acme/settings/activity'])
    expect(lines).toEqual([])
    expect(emitter.listenerCount('requestfailed')).toBe(0)
  })

  it('loads again after a load whose modules were cut short, and logs the first address', async () => {
    let shown = false
    const { page, emitter, visited } = standIn([
      p => {
        p.emit('requestfailed', failed('http://localhost:5180/src/main.tsx', NETWORK_CHANGED))
        p.emit('requestfailed', failed('http://localhost:5180/src/app.tsx', NETWORK_CHANGED))
      },
      () => { shown = true },
    ])
    lines.length = 0
    await gotoReady(page, '/inbox', async () => { if (!shown) throw new Error('the heading did not show') }, { log })
    expect(visited).toEqual(['/inbox', '/inbox'])
    expect(lines).toEqual([`[web-e2e] /inbox: 2 request(s) failed with ${NETWORK_CHANGED} (http://localhost:5180/src/main.tsx), so it loads again`])
    expect(emitter.listenerCount('requestfailed')).toBe(0)
  })

  it('loads again when the page itself was cut short', async () => {
    let first = true
    const { page, visited } = standIn([])
    const original = page.goto.bind(page)
    page.goto = (async (url: string) => {
      await original(url)
      if (first) {
        first = false
        throw new Error(`page.goto: ${NETWORK_CHANGED} at http://localhost:5180/inbox`)
      }
      return null
    }) as Page['goto']
    lines.length = 0
    await gotoReady(page, '/inbox', async () => {}, { log })
    expect(visited).toEqual(['/inbox', '/inbox'])
    expect(lines).toEqual([`[web-e2e] /inbox: the page failed with ${NETWORK_CHANGED} (/inbox), so it loads again`])
  })

  it("loads again when Chromium's error page for the load cut short interrupts the next load", async () => {
    let n = 0
    const { page, visited } = standIn([])
    const original = page.goto.bind(page)
    page.goto = (async (url: string) => {
      await original(url)
      n++
      if (n === 1) throw new Error(`page.goto: ${NETWORK_CHANGED} at http://localhost:5180/o/acme/specs`)
      if (n === 2) throw new Error('page.goto: Navigation to "http://localhost:5180/o/acme/specs" is interrupted by another navigation to "chrome-error://chromewebdata/"')
      return null
    }) as Page['goto']
    lines.length = 0
    await gotoReady(page, '/o/acme/specs', async () => {}, { log })
    expect(visited).toEqual(['/o/acme/specs', '/o/acme/specs', '/o/acme/specs'])
    expect(lines).toHaveLength(2)
  })

  it('an interruption by another page of the app is not a cut: it fails at once', async () => {
    const { page, visited } = standIn([])
    page.goto = (async (url: string) => {
      visited.push(url)
      throw new Error('page.goto: Navigation to "http://localhost:5180/inbox" is interrupted by another navigation to "http://localhost:5180/sign-in"')
    }) as Page['goto']
    const error = await gotoReady(page, '/inbox', async () => {}, { log }).catch((e: Error) => e)
    expect((error as Error).message).toContain('/sign-in')
    expect(visited).toEqual(['/inbox'])
  })

  it('gives up after two more loads, with the last error', async () => {
    const cut = (p: EventEmitter) => { p.emit('requestfailed', failed('http://localhost:5180/src/main.tsx', NETWORK_CHANGED)) }
    const { page, emitter, visited } = standIn([cut, cut, cut, cut])
    let n = 0
    const error = await gotoReady(page, '/inbox', async () => { throw new Error(`not shown ${++n}`) }, { log }).catch((e: Error) => e)
    expect((error as Error).message).toBe('not shown 3')
    expect(visited).toHaveLength(3)
    expect(emitter.listenerCount('requestfailed')).toBe(0)
  })

  it('counts only the cuts of the load that did not show', async () => {
    // The first load is cut and loads again; the second has no cut, so its failure is the test's own
    const { page, visited } = standIn([p => { p.emit('requestfailed', failed('http://localhost:5180/a.ts', NETWORK_CHANGED)) }])
    const error = await gotoReady(page, '/x', async () => { throw new Error('not shown') }, { log }).catch((e: Error) => e)
    expect((error as Error).message).toBe('not shown')
    expect(visited).toEqual(['/x', '/x'])
  })

  it('fails at once when nothing was cut short, or a request failed with another error', async () => {
    for (const load of [() => {}, (p: EventEmitter) => { p.emit('requestfailed', failed('http://localhost:5180/api/v1/me', 'net::ERR_CONNECTION_REFUSED')) }]) {
      const { page, visited } = standIn([load])
      const error = await gotoReady(page, '/x', async () => { throw new Error('a real failure') }, { log }).catch((e: Error) => e)
      expect((error as Error).message).toBe('a real failure')
      expect(visited).toEqual(['/x'])
    }
  })

  it('takes reloads: 0 as a single load', async () => {
    const { page, visited } = standIn([p => { p.emit('requestfailed', failed('http://localhost:5180/a.ts', NETWORK_CHANGED)) }])
    await expect(gotoReady(page, '/x', async () => { throw new Error('cut') }, { log, reloads: 0 })).rejects.toThrow('cut')
    expect(visited).toEqual(['/x'])
  })
})

/**
 * `loadUntilShown` with a stand-in page whose `load` and reloads may emit cut requests; `ready` is shown once the
 * test says so. Short times: a module cut loads again after `settleMs`, anything else after `timeout`.
 */
describe('loadUntilShown', () => {
  const cutModule = (url: string) => ({ ...failed(url, NETWORK_CHANGED), resourceType: () => 'script' })
  const cutFetch = (url: string) => ({ ...failed(url, NETWORK_CHANGED), resourceType: () => 'fetch' })
  const fast = { settleMs: 20, timeout: 200, pollMs: 5, log }

  /** A page at `/w` whose n-th reload (from 1) runs `reloads[n - 1]`; `ready.isVisible()` reads `state.shown`. */
  function page(reloads: Array<(p: EventEmitter, state: { shown: boolean }) => void> = []) {
    const emitter = new EventEmitter()
    const state = { shown: false, reloads: 0 }
    const p = Object.assign(emitter, {
      url: () => 'http://localhost:5180/w',
      async reload() {
        reloads[state.reloads++]?.(emitter, state)
        return null
      },
    })
    const ready = { isVisible: async () => state.shown, toString: () => "locator('[data-ready]')" }
    return { page: p as unknown as Page, emitter, state, ready }
  }
  const guard = () => {
    const allowed: RegExp[] = []
    return { allowed, allow: (pattern: RegExp) => { allowed.push(pattern) } }
  }

  it('shows after the load: no reload, nothing allowed, and the listener is gone', async () => {
    const { page: p, emitter, state, ready } = page()
    const g = guard()
    lines.length = 0
    await loadUntilShown(p, async () => { state.shown = true }, ready, { ...fast, guard: g })
    expect(state.reloads).toBe(0)
    expect(g.allowed).toEqual([])
    expect(lines).toEqual([])
    expect(emitter.listenerCount('requestfailed')).toBe(0)
  })

  it('reloads soon after a module was cut, allows the cut-short import, and logs the first address', async () => {
    const { page: p, emitter, state, ready } = page([(_, s) => { s.shown = true }])
    const g = guard()
    lines.length = 0
    const started = Date.now()
    await loadUntilShown(p, async () => {
      emitter.emit('requestfailed', cutModule('http://localhost:5180/cloud/agents/WorkspacePage.tsx'))
      emitter.emit('requestfailed', cutFetch('http://localhost:5180/api/v1/me'))
    }, ready, { ...fast, timeout: 10_000, guard: g })
    expect(Date.now() - started).toBeLessThan(5_000)
    expect(state.reloads).toBe(1)
    expect(g.allowed).toEqual([CUT_IMPORT])
    expect(lines).toEqual([`[web-e2e] http://localhost:5180/w: 2 request(s) failed with ${NETWORK_CHANGED} (http://localhost:5180/cloud/agents/WorkspacePage.tsx), so it loads again`])
  })

  it('waits the whole timeout when only another request was cut, then reloads', async () => {
    const { page: p, emitter, state, ready } = page([(_, s) => { s.shown = true }])
    await loadUntilShown(p, async () => { emitter.emit('requestfailed', cutFetch('http://localhost:5180/api/v1/me')) }, ready, fast)
    expect(state.reloads).toBe(1)
  })

  it('takes a load that failed with the network change as a cut one', async () => {
    const { page: p, state, ready } = page([(_, s) => { s.shown = true }])
    await loadUntilShown(p, async () => { throw new Error(`page.goto: ${NETWORK_CHANGED} at http://localhost:5180/w`) }, ready, fast)
    expect(state.reloads).toBe(1)
  })

  it('gives up after four reloads, naming the page, the check and the last cut', async () => {
    const again = (p: EventEmitter) => { p.emit('requestfailed', cutModule('http://localhost:5180/src/main.tsx')) }
    const { page: p, emitter, state, ready } = page([again, again, again, again, again])
    const error = await loadUntilShown(p, async () => again(emitter), ready, fast).catch((e: Error) => e)
    expect(state.reloads).toBe(4)
    expect((error as Error).message).toBe(`http://localhost:5180/w: locator('[data-ready]') did not show after 5 loads, the last with 1 request(s) failed with ${NETWORK_CHANGED} (http://localhost:5180/src/main.tsx)`)
    expect(emitter.listenerCount('requestfailed')).toBe(0)
  })

  it('fails at its timeout without a cut, or after another error, and never reloads then', async () => {
    for (const load of [async () => {}, async (p: EventEmitter) => { p.emit('requestfailed', { ...failed('http://localhost:5180/a.ts', 'net::ERR_CONNECTION_REFUSED'), resourceType: () => 'script' }) }]) {
      const { page: p, emitter, state, ready } = page()
      const g = guard()
      const error = await loadUntilShown(p, () => load(emitter), ready, { ...fast, guard: g }).catch((e: Error) => e)
      expect((error as Error).message).toBe(`http://localhost:5180/w: locator('[data-ready]') did not show within 200 ms`)
      expect(state.reloads).toBe(0)
      expect(g.allowed).toEqual([])
    }
  })

  it('passes on an error of the load that is not the network change', async () => {
    const { page: p, ready } = page()
    await expect(loadUntilShown(p, async () => { throw new Error('the button is disabled') }, ready, fast)).rejects.toThrow('the button is disabled')
  })
})
