/**
 * `gotoReady` (support/load.ts) with a stand-in page: a load whose requests Chromium cut short with
 * net::ERR_NETWORK_CHANGED loads again, at most twice; a page that does not show for another reason, or a request
 * failed with another error, fails at once; the listener is taken off whatever happens. Then `loadUntilShown`.
 */
import { describe, expect, it } from 'bun:test'
import { EventEmitter } from 'node:events'
import type { Page } from '@playwright/test'
import { againWhenRescued, CUT_IMPORT, gotoReady, holdRescue, loadUntilShown, NETWORK_CHANGED, NOT_STARTED, rescueCutLoads, rescueOwnWindow, SAYS_OFFLINE } from '../load.ts'

const failed = (url: string, errorText: string, type = 'script') => ({ url: () => url, failure: () => ({ errorText }), resourceType: () => type })

describe('CUT_IMPORT', () => {
  it('is a module or a style sheet of the app that was cut short, and nothing else', () => {
    expect('TypeError: Failed to fetch dynamically imported module: http://localhost:5180/assets/SkillsPage-a.js').toMatch(CUT_IMPORT)
    expect('Error: Unable to preload CSS for http://localhost:5180/assets/ReadOnlyLinks-a.css\n    at HTMLLinkElement.i (http://localhost:5180/assets/x.js:1:1)').toMatch(CUT_IMPORT)
    expect('Error: Unable to preload CSS for https://example.test/a.css').not.toMatch(CUT_IMPORT)
    expect('Error: The page is broken, Unable to preload CSS for http://localhost:5180/a.css').not.toMatch(CUT_IMPORT)
  })
})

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

  it('does first what has to come before another load, and nothing of it before the first one', async () => {
    const order: string[] = []
    const { page, visited } = standIn([
      p => { order.push('first'); p.emit('requestfailed', failed('http://localhost:5180/src/main.tsx', NETWORK_CHANGED)) },
      () => { order.push('second') },
    ])
    await gotoReady(page, '/api/v1/auth/sign-in', async () => {}, { log, beforeAgain: async () => { order.push('leaves') } })
    expect(order).toEqual(['first', 'leaves', 'second'])
    expect(visited).toHaveLength(2)
  })

  it("loads again when Safari's engine has no answer for the page; one that was answered may take longer, and another browser waits", async () => {
    const never = () => new Promise<null>(() => {})
    const answer = { request: () => ({ isNavigationRequest: () => true }), frame: () => 'main' }
    for (const [name, first, visits] of [
      ['webkit', () => never(), 2],
      ['webkit', (p: EventEmitter) => { p.emit('response', answer); return Bun.sleep(60).then(() => null) }, 1],
      ['firefox', () => Bun.sleep(60).then(() => null), 1],
    ] as const) {
      const { page, emitter, visited } = standIn([])
      const original = page.goto.bind(page)
      Object.assign(page, {
        context: () => ({ browser: () => ({ browserType: () => ({ name: () => name }) }) }),
        mainFrame: () => 'main',
        goto: async (url: string) => {
          await original(url)
          return visited.length === 1 ? first(emitter) : null
        },
      })
      lines.length = 0
      await gotoReady(page, '/account', async () => {}, { log, unansweredMs: 20 })
      expect(visited).toHaveLength(visits)
      expect(lines).toEqual(visits === 1 ? [] : ['[web-e2e] /account had no answer after 0.02 s, so it loads again'])
      expect(emitter.listenerCount('response')).toBe(0)
    }
  })

  it('a page that never has an answer fails after the last load', async () => {
    const { page, visited } = standIn([])
    Object.assign(page, {
      context: () => ({ browser: () => ({ browserType: () => ({ name: () => 'webkit' }) }) }),
      goto: (url: string) => {
        visited.push(url)
        return new Promise(() => {})
      },
    })
    await expect(gotoReady(page, '/account', async () => {}, { log, unansweredMs: 5 })).rejects.toThrow('had no answer')
    expect(visited).toHaveLength(3)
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

  it('a load that Chromium itself begins again at the same address does not count, after a cut; without one it fails at once, and it is waited for twice at most', async () => {
    const cutLoad = `page.goto: ${NETWORK_CHANGED} at http://localhost:5180/account`
    const bySame = 'page.goto: Navigation to "http://localhost:5180/account" is interrupted by another navigation to "http://localhost:5180/account"'
    for (const [errors, visits, fails] of [
      [[cutLoad, cutLoad, bySame], 4, false],
      [[cutLoad, bySame, bySame], 4, false],
      [[cutLoad, bySame, bySame, bySame, bySame], 4, true],
      [[bySame], 1, true],
    ] as const) {
      const { page, visited } = standIn(errors.map((text) => () => { throw new Error(text) }))
      const went = await gotoReady(page, '/account', async () => {}, { log }).then(() => null, (error: Error) => error.message)
      expect(visited).toHaveLength(visits)
      expect(went).toBe(fails ? bySame : null)
    }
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

  it('loads again a page that shows although one of its modules was cut, twice at most; a cut answer of the API alone is no reason', async () => {
    const cutModule = (p: EventEmitter) => { p.emit('requestfailed', failed('http://localhost:5180/assets/AccountLayout-BDlM2LzR.js', NETWORK_CHANGED)) }
    const goneModule = (p: EventEmitter) => { p.emit('requestfailed', failed('http://localhost:5180/assets/ProfileTab-B-NALWWW.js', 'net::ERR_SOCKET_NOT_CONNECTED')) }
    const cutAnswer = (p: EventEmitter) => { p.emit('requestfailed', failed('http://localhost:5180/api/v1/me', NETWORK_CHANGED, 'fetch')) }
    const cutStyles = (p: EventEmitter) => { p.emit('requestfailed', failed('http://localhost:5180/assets/ProfileTab-B-NALWWW.css', NETWORK_CHANGED, 'stylesheet')) }
    for (const [loads, visits] of [[[cutModule], 2], [[cutModule, cutModule, cutModule, cutModule], 3], [[cutAnswer], 1], [[goneModule], 2], [[cutStyles], 2]] as const) {
      const { page, emitter, visited } = standIn([...loads])
      const allowed: RegExp[] = []
      const stop = rescueCutLoads(page, { guard: { allow: (pattern: RegExp) => { allowed.push(pattern) } }, log })
      await gotoReady(page, '/account', async () => {}, { log })
      expect(visited).toHaveLength(visits)
      // the import that threw meanwhile is the network's, not the app's
      expect(allowed).toHaveLength(visits - 1)
      expect(allowed.every((one) => one === CUT_IMPORT)).toBe(true)
      stop()
      expect(emitter.listenerCount('requestfailed')).toBe(0)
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

  it('tells the guard of the page that `rescueCutLoads` watches when it was given none, and only that of this page', async () => {
    const { page: p, emitter, state, ready } = page([(_, s) => { s.shown = true }])
    const [own, other] = [guard(), guard()]
    const stops = [rescueCutLoads(p, { ...fast, guard: own }), rescueCutLoads(page().page, { ...fast, guard: other })]
    await loadUntilShown(p, async () => { emitter.emit('requestfailed', cutModule('http://localhost:5180/AppRoot.tsx')) }, ready, fast)
    for (const stop of stops) stop()
    expect(state.reloads).toBe(1)
    expect([own.allowed, other.allowed]).toEqual([[CUT_IMPORT], []])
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

  it.each([
    'page.reload: net::ERR_ABORTED; maybe frame was detached?',
    // the page of the browser's own load took the place of the one that should load again
    'page.reload: Protocol error (Page.reload): Not attached to an active page',
  ])('after a cut load, a reload that the browser\'s own load ends is not the end: the page shows, or loads once more (%s)', async (message) => {
    const ended = () => { throw new Error(message) }
    const cut = async () => { throw new Error(`page.goto: ${NETWORK_CHANGED} at http://localhost:5180/w`) }
    const shown = page([(_, s) => { s.shown = true; ended() }])
    await loadUntilShown(shown.page, cut, shown.ready, fast)
    expect(shown.state.reloads).toBe(1)
    const blank = page([ended, (_, s) => { s.shown = true }])
    await loadUntilShown(blank.page, cut, blank.ready, fast)
    expect(blank.state.reloads).toBe(2)
    // the first load has no such excuse
    await expect(loadUntilShown(page().page, async () => ended(), page().ready, fast)).rejects.toThrow(message)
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

/**
 * `rescueCutLoads` with a stand-in page at `/o/acme/specs`: its app started or not (`NOT_STARTED`), its main frame and
 * an iframe, and the reloads it was asked for.
 */
describe('rescueCutLoads', () => {
  const MAIN = { name: 'main' }
  const IFRAME = { name: 'preview' }
  const request = (url: string, options: { errorText?: string; type?: string; frame?: object | 'none'; method?: string } = {}) => ({
    url: () => url,
    method: () => options.method ?? 'GET',
    isNavigationRequest: () => options.type === 'document',
    failure: () => ({ errorText: options.errorText ?? NETWORK_CHANGED }),
    resourceType: () => options.type ?? 'script',
    frame: () => {
      if (options.frame === 'none') throw new Error('Service Worker requests do not have an associated frame.')
      return options.frame ?? MAIN
    },
  })
  const settle = () => new Promise(resolve => setTimeout(resolve, 80))
  const fast = { settleMs: 20, log }

  function page(state: { started: boolean; offline?: boolean } = { started: false }) {
    const emitter = new EventEmitter()
    const seen = { reloads: 0, looks: 0, url: 'http://localhost:5180/o/acme/specs' }
    const p = Object.assign(emitter, {
      url: () => seen.url,
      mainFrame: () => MAIN,
      async evaluate(script: string) {
        if (script === SAYS_OFFLINE) return state.offline === true
        expect(script).toBe(NOT_STARTED)
        seen.looks++
        return !state.started
      },
      async reload() {
        seen.reloads++
        return null
      },
    })
    return { page: p as unknown as Page, emitter, seen, state }
  }
  const guard = () => {
    const allowed: RegExp[] = []
    return { allowed, allow: (pattern: RegExp) => { allowed.push(pattern) } }
  }

  it('watches each page once: a window of the test is left to whoever watches it already, and the last one with a guard counts', async () => {
    const { page: p, emitter, seen } = page()
    const cut = async () => {
      emitter.emit('requestfailed', request('http://localhost:5180/shell/org-switch.ts'))
      await settle()
    }
    rescueOwnWindow(p, fast)
    await cut()
    expect(seen.reloads).toBe(1)
    const own = guard()
    const stop = rescueCutLoads(p, { ...fast, guard: own })
    rescueOwnWindow(p, fast)
    await cut()
    expect(seen.reloads).toBe(2)
    expect(own.allowed).toEqual([CUT_IMPORT])
    expect(emitter.listenerCount('requestfailed')).toBe(1)
    stop()
    await cut()
    expect(seen.reloads).toBe(2)
    rescueOwnWindow(p, fast)
    await cut()
    expect(seen.reloads).toBe(3)
  })

  it('a page that got no answer is known by its words: those of a list, and those of Retry in place of the whole page', () => {
    const says = (innerText: string): boolean => new Function('document', `return ${SAYS_OFFLINE}`)({ body: { innerText } }) as boolean
    expect(says("Chats\nCan't reach the server. Check your connection and try again.")).toBe(true)
    expect(says('Could not connect\nThe cloud service did not answer. Check your connection and try again.\nRetry')).toBe(true)
    expect(says('Could not connect\nThe cloud service did not answer. Check your connection and try again. Reference: 01a2')).toBe(true)
    expect(says('Chats\nNo chats yet')).toBe(false)
  })

  it('loads a page again that says it cannot reach the server, when a read that nothing answered yet was cut each of the three times', async () => {
    const { page: p, emitter, seen, state } = page({ started: true, offline: true })
    const stop = rescueCutLoads(p, fast)
    const api = 'http://localhost:5180/api/v1/orgs/acme/wikis?limit=50'
    const cut = async (times: number, options: Parameters<typeof request>[1] = {}, url = api) => {
      for (let n = 0; n < times; n++) emitter.emit('requestfailed', request(url, { type: 'fetch', ...options }))
      await settle()
    }
    lines.length = 0
    await cut(2)
    expect(seen.reloads).toBe(0)
    await cut(1)
    expect(seen.reloads).toBe(1)
    expect(lines).toEqual([`[web-e2e] ${seen.url}: the app got no answer, ${api} failed 3 times with ${NETWORK_CHANGED}, so it loads again`])
    emitter.emit('request', request(seen.url, { type: 'document' }))
    emitter.emit('framenavigated', MAIN)
    // a new document counts from the start; what the page does not say, what changes something, another address and another failure are not for this
    state.offline = false
    await cut(3)
    state.offline = true
    await cut(3, { method: 'POST' }, `${api}&post`)
    await cut(3, {}, 'http://localhost:5180/assets/words.json')
    await cut(3, { errorText: 'net::ERR_FAILED' }, `${api}&failed`)
    expect(seen.reloads).toBe(1)
    // answered once, also before the page went to another address of its own: somebody may be writing in it
    emitter.emit('request', request(seen.url, { type: 'document' }))
    emitter.emit('response', { url: () => api, request: () => request(api, { type: 'fetch' }) })
    emitter.emit('framenavigated', MAIN)
    await cut(3)
    expect(seen.reloads).toBe(1)
    emitter.emit('request', request(seen.url, { type: 'document' }))
    await cut(3)
    expect(seen.reloads).toBe(2)
    // a file of the app without which it cannot even ask: as often, and only while the page says so
    const part = 'http://localhost:5180/assets/all-routes-a.js'
    emitter.emit('request', request(seen.url, { type: 'document' }))
    await cut(2, { type: 'script' }, part)
    expect(seen.reloads).toBe(2)
    await cut(3, { type: 'script' }, part)
    expect(seen.reloads).toBe(3)
    expect(lines.at(-1)).toBe(`[web-e2e] ${seen.url}: the app got no answer, ${part} failed 3 times with ${NETWORK_CHANGED}, so it loads again`)
    state.offline = false
    await cut(3, { type: 'script' }, part)
    expect(seen.reloads).toBe(3)
    stop()
    expect(['request', 'response', 'requestfailed'].map((name) => emitter.listenerCount(name))).toEqual([0, 0, 0])
  })

  it('does a press and its check again when the page was loaded anew meanwhile, and only then', async () => {
    const { page: p, emitter } = page()
    const stop = rescueCutLoads(p, fast)
    let presses = 0
    const press = async () => { presses++ }
    // the first press is lost with the page that a cut load replaced
    await againWhenRescued(p, press, async () => {
      if (presses > 1) return
      emitter.emit('requestfailed', request('http://localhost:5180/knowledge.js'))
      await settle()
      throw new Error('not focused')
    })
    expect(presses).toBe(2)
    // nothing was loaded again since: what is wrong stays wrong, at once
    presses = 0
    await expect(againWhenRescued(p, press, async () => { throw new Error('the wrong control') })).rejects.toThrow('the wrong control')
    expect(presses).toBe(1)
    // loaded again each time: it gives up
    presses = 0
    await expect(againWhenRescued(p, press, async () => {
      emitter.emit('requestfailed', request('http://localhost:5180/knowledge.js'))
      await settle()
      throw new Error('never there')
    })).rejects.toThrow('never there')
    expect(presses).toBe(4)
    stop()
  })

  it('loads a page whose app did not start again once its modules were cut, allows the cut import, and logs the first', async () => {
    const { page: p, emitter, seen } = page()
    const g = guard()
    lines.length = 0
    const stop = rescueCutLoads(p, { ...fast, guard: g })
    emitter.emit('requestfailed', request('http://localhost:5180/main.tsx'))
    emitter.emit('requestfailed', request('http://localhost:5180/shell/ShellApp.tsx'))
    expect(seen.reloads).toBe(0)
    await settle()
    expect(seen.reloads).toBe(1)
    expect(g.allowed).toEqual([CUT_IMPORT])
    expect(lines).toEqual([`[web-e2e] http://localhost:5180/o/acme/specs: the app did not start after 2 module request(s) failed with ${NETWORK_CHANGED} (http://localhost:5180/main.tsx), so it loads again`])
    stop()
  })

  it('loads a started page again when a cut import threw into it (the shell\'s error boundary), before or after the cut', async () => {
    for (const errorFirst of [false, true]) {
      const { page: p, emitter, seen } = page({ started: true })
      lines.length = 0
      const stop = rescueCutLoads(p, fast)
      const error = new TypeError('Failed to fetch dynamically imported module: http://localhost:5180/specs/routes.tsx')
      if (errorFirst) emitter.emit('pageerror', error)
      emitter.emit('requestfailed', request('http://localhost:5180/specs/routes.tsx'))
      if (!errorFirst) emitter.emit('pageerror', error)
      await settle()
      expect(seen.reloads).toBe(1)
      expect(lines).toEqual([`[web-e2e] http://localhost:5180/o/acme/specs: the app did not load a page after 1 module request(s) failed with ${NETWORK_CHANGED} (http://localhost:5180/specs/routes.tsx), so it loads again`])
      stop()
    }
  })

  it('loads a started page of a built app again: there the error boundary tells the console only', async () => {
    const consoleSays = (type: string, text: string) => ({ type: () => type, text: () => text })
    const cut = 'TypeError: Failed to fetch dynamically imported module: http://localhost:5180/assets/AppRoot-CAHSpaED.js'
    for (const [message, reloads] of [[consoleSays('error', cut), 1], [consoleSays('warning', cut), 0], [consoleSays('error', 'TypeError: x is undefined'), 0]] as const) {
      const { page: p, emitter, seen } = page({ started: true })
      const stop = rescueCutLoads(p, fast)
      emitter.emit('requestfailed', request('http://localhost:5180/assets/AppRoot-CAHSpaED.js'))
      emitter.emit('console', message)
      await settle()
      expect(seen.reloads).toBe(reloads)
      stop()
    }
  })

  it('the same when it was the style sheet of a part that was cut: a built app asks for it before the module, and the part does not open', async () => {
    const sheet = 'http://localhost:5180/assets/renderer-DHLWiugA.css'
    const threw = { type: () => 'error', text: () => `Error: Unable to preload CSS for ${sheet}\n    at HTMLLinkElement.r (http://localhost:5180/assets/preload-helper-CcJL2XWe.js:1:1290)` }
    for (const leaves of [false, true]) {
      const { page: p, emitter, seen } = page({ started: true })
      const g = guard()
      const stop = rescueCutLoads(p, { ...fast, guard: g })
      emitter.emit('requestfailed', request(sheet, { type: 'stylesheet' }))
      emitter.emit('console', threw)
      // the test opens the next page before this one is loaded again: its error is still in the console
      if (leaves) emitter.emit('framenavigated', MAIN)
      await settle()
      expect(seen.reloads).toBe(leaves ? 0 : 1)
      expect(g.allowed).toEqual([CUT_IMPORT])
      stop()
    }
  })

  it('leaves a page whose app started, and every other failure: an API call, another error, an iframe, a worker', async () => {
    const started = page({ started: true })
    const stopStarted = rescueCutLoads(started.page, fast)
    started.emitter.emit('requestfailed', request('http://localhost:5180/specs/routes.tsx'))
    await settle()
    expect(started.seen).toMatchObject({ looks: 1, reloads: 0 })
    stopStarted()

    const { page: p, emitter, seen } = page()
    const g = guard()
    const stop = rescueCutLoads(p, { ...fast, guard: g })
    emitter.emit('requestfailed', request('http://localhost:5180/api/v1/me', { type: 'fetch' }))
    emitter.emit('requestfailed', request('http://localhost:5180/main.tsx', { errorText: 'net::ERR_CONNECTION_REFUSED' }))
    emitter.emit('requestfailed', request('http://localhost:5181/frame.js', { frame: IFRAME }))
    emitter.emit('requestfailed', request('http://localhost:5180/sw.js', { frame: 'none' }))
    await settle()
    expect(seen).toMatchObject({ looks: 0, reloads: 0 })
    expect(g.allowed).toEqual([])
    stop()
  })

  it('leaves the page to gotoReady and loadUntilShown while they load it, and forgets cuts of a document the page left', async () => {
    const { page: p, emitter, seen } = page()
    const g = guard()
    const stop = rescueCutLoads(p, { ...fast, guard: g })
    const release = holdRescue(p)
    emitter.emit('requestfailed', request('http://localhost:5180/main.tsx'))
    await settle()
    release()
    release() // a second call changes nothing
    expect(seen).toMatchObject({ looks: 0, reloads: 0 })

    // cut, then the test opened another page before the rescue looked
    emitter.emit('requestfailed', request('http://localhost:5180/main.tsx'))
    emitter.emit('framenavigated', IFRAME) // an iframe's navigation keeps them
    emitter.emit('framenavigated', MAIN)
    await settle()
    expect(seen).toMatchObject({ looks: 0, reloads: 0 })
    expect(g.allowed).toEqual([])
    // the same, and the import had thrown: that error is still in the console, and is the network's
    emitter.emit('requestfailed', request('http://localhost:5180/assets/AccountLayout-BDlM2LzR.js'))
    emitter.emit('pageerror', new TypeError('Failed to fetch dynamically imported module: http://localhost:5180/assets/AccountLayout-BDlM2LzR.js'))
    emitter.emit('framenavigated', MAIN)
    await settle()
    expect(seen).toMatchObject({ looks: 0, reloads: 0 })
    expect(g.allowed).toEqual([CUT_IMPORT])

    // held while the rescue looks: it does not reload
    emitter.emit('requestfailed', request('http://localhost:5180/main.tsx'))
    await new Promise(resolve => setTimeout(resolve, 10))
    const hold = holdRescue(p)
    await settle()
    hold()
    expect(seen.reloads).toBe(0)
    stop()
  })

  it('does not reload a page that went elsewhere while it looked', async () => {
    const { page: p, emitter, seen } = page()
    const original = p.evaluate.bind(p)
    ;(p as unknown as { evaluate: (s: string) => Promise<boolean> }).evaluate = async (script: string) => {
      seen.url = 'http://localhost:5180/o/acme/agents'
      return original(script) as Promise<boolean>
    }
    const stop = rescueCutLoads(p, fast)
    emitter.emit('requestfailed', request('http://localhost:5180/main.tsx'))
    await settle()
    expect(seen).toMatchObject({ looks: 1, reloads: 0 })
    stop()
  })

  it('reloads at most `reloads` times in a row, until the test loads a page itself; stop takes its listeners off and drops a pending look', async () => {
    const { page: p, emitter, seen } = page()
    // as Chromium does: the rescue's own reload navigates the main frame
    const reload = p.reload.bind(p)
    ;(p as unknown as { reload: () => Promise<unknown> }).reload = async () => {
      emitter.emit('framenavigated', MAIN)
      return reload()
    }
    lines.length = 0
    const stop = rescueCutLoads(p, { ...fast, reloads: 2 })
    for (let i = 0; i < 3; i++) {
      emitter.emit('requestfailed', request('http://localhost:5180/main.tsx'))
      await settle()
    }
    expect(seen.reloads).toBe(2)
    expect(lines).toHaveLength(2)
    emitter.emit('framenavigated', MAIN) // the test's own goto
    emitter.emit('requestfailed', request('http://localhost:5180/main.tsx'))
    await settle()
    expect(seen.reloads).toBe(3)

    const other = page()
    const stopOther = rescueCutLoads(other.page, fast)
    other.emitter.emit('requestfailed', request('http://localhost:5180/main.tsx'))
    stopOther()
    await settle()
    expect(other.seen).toMatchObject({ looks: 0, reloads: 0 })
    for (const event of ['requestfailed', 'pageerror', 'console', 'framenavigated']) expect(other.emitter.listenerCount(event)).toBe(0)
    stop()
  })

  it('a reload that fails (the page closed) is no error of the test', async () => {
    const { page: p, emitter } = page()
    ;(p as unknown as { reload: () => Promise<null> }).reload = async () => { throw new Error('Target page, context or browser has been closed') }
    const stop = rescueCutLoads(p, fast)
    emitter.emit('requestfailed', request('http://localhost:5180/main.tsx'))
    await settle()
    stop()
  })
})
