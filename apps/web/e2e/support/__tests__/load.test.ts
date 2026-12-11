/**
 * `gotoReady` (support/load.ts) with a stand-in page: a load whose requests Chromium cut short with
 * net::ERR_NETWORK_CHANGED loads again, at most twice; a page that does not show for another reason, or a request
 * failed with another error, fails at once; the listener is taken off whatever happens.
 */
import { describe, expect, it } from 'bun:test'
import { EventEmitter } from 'node:events'
import type { Page } from '@playwright/test'
import { gotoReady, NETWORK_CHANGED } from '../load.ts'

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
