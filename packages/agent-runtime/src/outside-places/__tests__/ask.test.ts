/** One request to a place outside: what comes back when nothing right does. */
import { afterEach, describe, expect, test } from 'bun:test'
import { askPlace, type PlaceProblem, placeProblemOf } from '../ask.ts'

let server: Bun.Server<undefined> | null = null
afterEach(async () => {
  await server?.stop(true)
  server = null
})
const at = (answer: (request: Request) => Response | Promise<Response>): string => {
  server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: answer })
  return `http://127.0.0.1:${server.port}/`
}
const ask = (url: string, more: object = {}, signal?: AbortSignal) =>
  askPlace(fetch, 'The place', { method: 'GET', url, headers: { 'x-key': 'secret-4711' }, ...more }, signal).catch((error: PlaceProblem) => ({ code: error.code, says: error.message }))

describe('a place outside that', () => {
  test('answers too late, too much, or with no JSON at all', async () => {
    expect(await ask(at(() => new Promise<Response>(() => {})), { waitMs: 100 })).toEqual({ code: 'away', says: 'The place did not answer in time.' })
    expect(await ask(at(() => new Response(new Uint8Array(2_000_001))))).toEqual({ code: 'away', says: 'The answer of The place is larger than 2 MB.' })
    expect(await ask(at(() => new Response('<html>A page of a proxy</html>')))).toMatchObject({ status: 200, json: null })
    expect(await ask('http://127.0.0.1:1/')).toEqual({ code: 'away', says: 'The place cannot be reached.' })
  })

  test('sends somewhere else gets no second request, so the key goes nowhere else', async () => {
    const asked: Array<string | null> = []
    const url = at((request) => {
      asked.push(new URL(request.url).pathname)
      return new URL(request.url).pathname === '/' ? Response.redirect('/elsewhere', 307) : Response.json({ key: request.headers.get('x-key') })
    })
    expect(await ask(url)).toEqual({ code: 'away', says: 'The place cannot be reached.' })
    expect(asked).toEqual(['/'])
  })

  test('is asked by somebody who goes away: their reason, and no word about the place', async () => {
    const stop = new AbortController()
    const asking = ask(at(() => new Promise<Response>(() => {})), {}, stop.signal)
    stop.abort(Object.assign(new Error('Stopped by a person.'), { code: 'stopped' }))
    expect(await asking).toEqual({ code: 'stopped', says: 'Stopped by a person.' } as never)
  })

  test('refuses says which trouble it is', () => {
    expect([400, 401, 402, 403, 404, 429, 500, 503].map((status) => [status, placeProblemOf('The place', status).code])).toEqual([[400, 'refused'], [401, 'key'], [402, 'no_money'], [403, 'key'], [404, 'refused'], [429, 'busy'], [500, 'away'], [503, 'away']])
  })
})
