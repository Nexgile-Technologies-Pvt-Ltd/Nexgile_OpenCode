/** What the connector says when Microsoft does not answer as it should (KDL-2): too many calls, a sign-in that ended, one file that fails. */
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { ToolOutcome } from '../../../contracts/index.ts'
import { CallFailure, NO_PERSON_ACCESS } from '../../failure.ts'
import type { SharePointConnectorOptions } from '../connector.ts'
import { callOf, closeDocuments, GRAPH, partsOf, settingsFor, titlesOf, World } from './world.ts'

let w: World
beforeEach(async () => {
  w = await World.open()
  w.library.addFile('Lamps.txt', 'The lantern is green.')
})
afterEach(() => w.docs.server.clearFaults())
afterAll(closeDocuments)

const searches = (asked: readonly string[]) => asked.filter((line) => line.endsWith('/search/query')).length

/** Of two documents the first is read to its end. Then Microsoft gives this answer for the text of the second. */
async function afterOneDocument(answer: () => Promise<Response>, options: Partial<SharePointConnectorOptions> = {}): Promise<ToolOutcome> {
  const second = w.library.addFile('More lamps.txt', 'The lantern is red.')
  const isRead = Promise.withResolvers<void>()
  let looks = 0
  const outcome = await w.connector({
    ...options,
    fetch: async (address, init) => {
      const url = String(address)
      if (url.includes(`/items/${second}/content`)) return isRead.promise.then(answer)
      const response = await w.fetch(address, init)
      // the last look at the first one: a moment later nothing of it is on the way any more
      if (/\/items\/[^/]+\?/.test(url) && !url.includes(second) && ++looks === 2) setTimeout(isRead.resolve, 20)
      return response
    },
  }).read(callOf('lantern'))
  expect(looks).toBe(2)
  return outcome
}

describe('too many calls (429)', () => {
  test('with a short "Retry-After" the connector waits that long and gets its answer', async () => {
    w.docs.server.fail({ path: '/search/query' }, { kind: 'status', status: 429, retryAfter: 1 })
    const begin = performance.now()
    const asked = await w.asked(async () => expect(titlesOf(await w.ask('lantern'))).toEqual(['Lamps.txt']))
    expect(performance.now() - begin).toBeGreaterThanOrEqual(990)
    expect(searches(asked)).toBe(2)
  })

  test('in the middle of the reading, for the file only: it is read after the pause', async () => {
    w.docs.server.fail({ path: '/content' }, { kind: 'status', status: 429, retryAfter: 1 })
    expect(titlesOf(await w.ask('lantern'))).toEqual(['Lamps.txt'])
  })

  test('with a long one the call says so at once, and nobody else is sent there until it is over', async () => {
    w.docs.server.fail({ path: '/search/query' }, { kind: 'status', status: 429, retryAfter: 120 })
    const connector = w.connector()
    const asked = await w.asked(async () => {
      expect(await connector.read(callOf('lantern'))).toMatchObject({ kind: 'refused', code: 'too_many_calls' })
      const second = await connector.read(callOf('lantern', { forPerson: 'victor' }))
      expect(second).toMatchObject({ kind: 'not_sent', code: 'too_many_calls' })
      expect((second as { message: string }).message).toMatch(/asked for a pause that lasts 1[12]\d more seconds/)
    })
    expect(asked).toHaveLength(1)
  })

  test('with a long one in the middle of the reading ends the call, too: half an answer would look like a whole one', async () => {
    expect(await afterOneDocument(() => Promise.resolve(new Response('{}', { status: 429, headers: { 'retry-after': '120' } })))).toMatchObject({ code: 'too_many_calls' })
  })

  test('and the connector names itself, as Microsoft asks of a program', async () => {
    const { seen } = w.docs.server
    const from = seen.length
    await w.ask('lantern')
    expect(new Set(seen.slice(from).map(({ userAgent }) => userAgent))).toEqual(new Set(['ISV|Nexgile|Nexgile-Agents/1.0']))
  })
})

describe('the sign-in of the person', () => {
  const connectorOf = (renew: () => Promise<string>, secret = 'made-up-token-that-has-ended') => w.connector({ connectionOf: async () => ({ settings: w.settings, secret, renew }) })

  test('that has ended is renewed once for the whole call, also in the middle of the reading', async () => {
    for (let i = 0; i < 5; i++) w.library.addFile(`Lamp ${i}.txt`, `The lantern has number ${i}.`)
    let renewed = 0
    const connector = connectorOf(async () => (renewed++, w.tokens.get('mia')!))
    expect(titlesOf(await connector.read(callOf('lantern')))).toHaveLength(6)
    expect(renewed).toBe(1)
    let calls = 0
    const later = w.connector({
      connectionOf: async () => ({ settings: w.settings, secret: 'made-up-first-token', renew: async () => (renewed++, w.tokens.get('mia')!) }),
      // the first token holds for the search, and for nothing after it
      fetch: (address, init) => w.fetch(address, ++calls === 1 ? { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), authorization: `Bearer ${w.tokens.get('mia')!}` } } : init),
    })
    expect(titlesOf(await later.read(callOf('lantern')))).toHaveLength(6)
    expect(renewed).toBe(2)
  })

  test('that Microsoft does not renew, because the person took back what they agreed to, asks this person to connect again', async () => {
    const connector = connectorOf(() => Promise.reject(new CallFailure('not_sent', NO_PERSON_ACCESS, 'Mia has to connect their account again: http://127.0.0.1:4150/connect')))
    expect(await connector.read(callOf('lantern'))).toEqual({ kind: 'not_sent', code: NO_PERSON_ACCESS, message: 'Mia has to connect their account again: http://127.0.0.1:4150/connect' })
  })

  test('that ends in the middle of the reading ends the call in the same way', async () => {
    const again = { connectionOf: async () => ({ settings: w.settings, secret: w.tokens.get('mia')!, renew: () => Promise.reject(new CallFailure('not_sent', NO_PERSON_ACCESS, 'Connect again.')) }) }
    expect(await afterOneDocument(() => Promise.resolve(new Response('{}', { status: 401 })), again)).toMatchObject({ code: NO_PERSON_ACCESS })
  })

  test('is told to Microsoft Graph and to nobody else, and stands in no answer', async () => {
    const { seen } = w.docs.server
    const from = seen.length
    const token = w.tokens.get('mia')!
    w.library.change('Lamps.txt', `The lantern says ${token}.`)
    const outcome = await w.ask('lantern')
    const calls = seen.slice(from).map(({ host, signIn }) => [host, signIn])
    expect(calls).toContainEqual(['fabrikam.sharepoint.com', 'none'])
    for (const [host, signIn] of calls) expect(signIn).toBe(host === 'graph.microsoft.com' ? 'bearer' : 'none')
    expect(partsOf(outcome)[0]!.text).toStartWith('The lantern says')
    expect(JSON.stringify(outcome)).not.toContain(token)
  })
})

describe('one document that fails', () => {
  test('is told in the notes, and the others are read', async () => {
    const id = w.library.addFile('Broken.txt', 'The lantern is broken.')
    w.docs.server.fail({ path: `/items/${id}/content`, times: Infinity }, { kind: 'status', status: 500 })
    const outcome = await w.ask('lantern')
    expect(titlesOf(outcome)).toEqual(['Lamps.txt'])
    expect(outcome).toMatchObject({ notes: ['One more document was found, and it was not given out (server_error). Another try may bring it.'] })
  })

  test('when all of them fail, the call fails: no answer looks like "there is nothing"', async () => {
    w.docs.server.fail({ path: '/content', times: Infinity }, { kind: 'status', status: 500 })
    expect(await w.ask('lantern')).toMatchObject({ kind: 'not_known', code: 'server_error' })
  })

  test('and passes when it is done again: the network breaks once', async () => {
    w.docs.server.fail({ path: '/content' }, { kind: 'cut' })
    w.docs.server.fail({ path: '/_layouts/' }, { kind: 'cut', afterBytes: 3 })
    expect(titlesOf(await w.ask('lantern'))).toEqual(['Lamps.txt'])
  })

  test('that is too slow does not take the others with it', async () => {
    const id = w.library.addFile('Slow.txt', 'The lantern is slow.')
    w.docs.server.fail({ path: `/items/${id}/content`, times: Infinity }, { kind: 'slow', ms: 60_000 })
    const outcome = await w.ask('lantern', 'mia', { timeoutMs: 2_500 })
    expect(titlesOf(outcome)).toEqual(['Lamps.txt'])
    expect(outcome).toMatchObject({ notes: ['One more document was found, and the time did not suffice to read it.'] })
    w.library.remove('Lamps.txt')
    expect(await w.ask('lantern', 'mia', { timeoutMs: 1_000 })).toMatchObject({ kind: 'not_known', code: 'timeout' })
  })

  test('nothing is loaded from a host that is not the one of the site', async () => {
    const asked: string[] = []
    for (const place of ['https://elsewhere.example.test/file', 'https://evil.test/fabrikam.sharepoint.com/x', 'http://fabrikam.sharepoint.com/x', 'http://127.0.0.1:1/x', '/relative', '']) {
      const connector = w.connector({
        fetch: async (address, init) => {
          asked.push(new URL(String(address)).host)
          return String(address).endsWith('/content') ? new Response(null, { status: 302, headers: place === '' ? {} : { location: place } }) : w.fetch(address, init)
        },
      })
      expect(await connector.read(callOf('lantern'))).toMatchObject({ kind: 'refused', code: 'redirected' })
    }
    expect(new Set(asked)).toEqual(new Set(['graph.microsoft.com']))
  })

  test('an answer of another form is no empty result', async () => {
    for (const body of ['{"value":"nothing"}', '<html>Sign in</html>', '[]', '']) {
      const connector = w.connector({ fetch: async () => new Response(body, { headers: { 'content-type': 'application/json' } }) })
      expect(await connector.read(callOf('lantern'))).toMatchObject({ kind: 'refused', code: 'bad_answer' })
    }
  })
})

describe('a call that cannot be made', () => {
  test('without a word, with a value that is missing, or with settings that are wrong, asks nobody', async () => {
    const asked = await w.asked(async () => {
      for (const question of ['', '  ', '?!', '***', '"" ()']) expect(await w.ask(question)).toMatchObject({ kind: 'refused', code: 'bad_input' })
      expect(await w.connector().read(callOf('x', { input: {} }))).toMatchObject({ kind: 'refused', code: 'bad_input' })
      expect(await w.connector().read(callOf('x', { connection: 'other' }))).toMatchObject({ kind: 'not_sent', code: 'no_connection' })
      w.settings = settingsFor([])
      expect(await w.ask('lantern')).toMatchObject({ kind: 'not_sent', code: 'bad_connection' })
    })
    expect(asked).toEqual([])
  })

  test('a write is refused, and nothing leaves', async () => {
    const asked = await w.asked(async () => expect(await w.connector().write(callOf('lantern', { attemptId: 'a-1' }))).toMatchObject({ kind: 'refused', code: 'read_only' }))
    expect(asked).toEqual([])
  })

  test('another address of Microsoft Graph is taken from the settings', async () => {
    const other = 'https://graph.example.test/v1.0'
    w.settings = settingsFor([w.site.address], { url: `${other}/` })
    const asked: string[] = []
    const connector = w.connector({ fetch: (address, init) => (asked.push(String(address)), w.fetch(String(address).replace(other, GRAPH), init)) })
    expect(titlesOf(await connector.read(callOf('lantern')))).toEqual(['Lamps.txt'])
    expect(asked.filter((address) => !address.startsWith(`${other}/`)).map((address) => new URL(address).host)).toEqual(['fabrikam.sharepoint.com'])
  })
})

test('no more is asked at the same time than the settings allow', async () => {
  for (let i = 0; i < 9; i++) w.library.addFile(`Lamp ${i}.txt`, `The lantern has number ${i}.`)
  w.settings = settingsFor([w.site.address], { at_once: 2 })
  w.docs.server.forget()
  expect(titlesOf(await w.ask('lantern'))).toHaveLength(10)
  expect(w.docs.server.mostAtOnce).toBeLessThanOrEqual(2)
})
