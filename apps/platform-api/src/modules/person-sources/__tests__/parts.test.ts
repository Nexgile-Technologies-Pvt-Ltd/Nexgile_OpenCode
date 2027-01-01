/** CTL-7 (#2387): the parts that need no database: how one signs in to a service, what a call has then, and what does not come back. */
import { describe, expect, test } from 'bun:test'
import type { SourceWay } from '@nexgile/platform-client/internal'
import { inTheInternet, madeUpAt } from '../development.ts'
import { headersOn } from '../call.ts'
import { withoutWords } from '../hide.ts'
import { slackGivesBack, slackRules } from '../slack.ts'
import { asPerson, builtInClients, expectedWay, hiddenWords, type KeptWay, ownHeaders, partsOf, type Secret, settleWay, shownWay } from '../ways.ts'

const settle = (kind: 'mcp' | 'api', address: string, way: SourceWay, options = {}) => settleWay({ kind, address, way }, options, AbortSignal.timeout(5_000))
const why = (work: Promise<unknown>) => work.then(() => 'it was taken', (err: { code?: string }) => err.code)

describe('the services that Nexgile knows', () => {
  test('have their own pages, whatever the settings of the source say', async () => {
    const google = await settle('api', 'https://gmail.googleapis.com/gmail/v1', { by: 'oauth', service: 'google', scopes: ['a', 'b'], pages: { authorize: 'https://evil.test/a', token: 'https://evil.test/t' } })
    if (google.by !== 'page') throw new Error('no page')
    expect(google.signIn.metadata.authorization_endpoint).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(google.signIn.metadata.token_endpoint).toBe('https://oauth2.googleapis.com/token')
    // without these two a second sign-in has no renewal
    expect(google.signIn.asks).toEqual({ access_type: 'offline', prompt: 'consent select_account' })
    expect(google.signIn.scope).toBe('a b')
    expect(JSON.stringify(google)).not.toContain('evil')
    const microsoft = await settle('api', 'https://graph.microsoft.com/v1.0', { by: 'oauth', service: 'microsoft', tenant: 'fabrikam.test/../x' })
    expect(microsoft.by === 'page' && microsoft.signIn.metadata.token_endpoint).toBe('https://login.microsoftonline.com/fabrikam.test%2F..%2Fx/oauth2/v2.0/token')
    const slack = await settle('api', 'https://slack.com/api', { by: 'oauth', service: 'slack', scopes: ['search:read', 'chat:write'] })
    // the rights of a person, not those of a bot
    expect(slack.by === 'page' && slack.signIn.asks).toEqual({ scope: null, user_scope: 'search:read,chat:write' })
    expect(shownWay(slack)).toEqual({ by: 'page', host: 'slack.com' })
  })

  test("a sign-in at one of them goes to an address of it only: anything else would collect everybody's", async () => {
    const google: SourceWay = { by: 'oauth', service: 'google' }
    for (const address of ['https://evil.test/v1', 'https://googleapis.com.evil.test', 'https://notgoogleapis.com', 'https://slack.com/api']) expect([address, await why(settle('api', address, google))]).toEqual([address, 'address_invalid'])
    for (const address of ['https://www.googleapis.com/calendar/v3', 'https://googleapis.com']) expect([address, await why(settle('api', address, google))]).toEqual([address, 'it was taken'])
    expect(await why(settle('api', 'https://microsoft.com.evil.test', { by: 'oauth', service: 'microsoft' }))).toBe('address_invalid')
    expect(await why(settle('api', 'https://myslack.com', { by: 'oauth', service: 'slack' }))).toBe('address_invalid')
  })

  test("have Nexgile's own client, where the deployment has one", () => {
    const all = { GOOGLE_OAUTH_CLIENT_ID: 'g', GOOGLE_OAUTH_CLIENT_SECRET: 's', MICROSOFT_OAUTH_CLIENT_ID: 'm', SLACK_OAUTH_CLIENT_ID: 'k', SLACK_OAUTH_CLIENT_SECRET: null }
    const of = builtInClients(all)
    expect(of('google')).toEqual({ clientId: 'g', clientSecret: 's' })
    expect(of('microsoft')).toEqual({ clientId: 'm', method: 'none' })
    expect(of('slack')).toBeNull()
    expect(builtInClients({ ...all, MICROSOFT_OAUTH_CLIENT_ID: null })('microsoft')).toBeNull()
  })
})

describe('another service', () => {
  test('has its pages written down, over HTTPS only', async () => {
    const pages = { authorize: 'https://login.tickets.test/a', token: 'https://login.tickets.test/t', revoke: 'https://login.tickets.test/r' }
    const kept = await settle('api', 'https://api.tickets.test', { by: 'oauth', pages, scopes: ['x'], asks: { audience: 'tickets' }, resource: 'https://api.tickets.test' })
    if (kept.by !== 'page') throw new Error('no page')
    expect(kept.signIn).toMatchObject({ server: 'https://login.tickets.test', resource: 'https://api.tickets.test', scope: 'x', asks: { audience: 'tickets' } })
    expect(kept.signIn.metadata.revocation_endpoint).toBe(pages.revoke)
    for (const [name, page] of [['authorize', 'http://login.tickets.test/a'], ['token', 'http://login.tickets.test/t'], ['revoke', 'https://a:b@login.tickets.test/r'], ['authorize', 'javascript:alert(1)'], ['token', 'nowhere']] as const) {
      expect([page, await why(settle('api', 'https://api.tickets.test', { by: 'oauth', pages: { ...pages, [name]: page } }))]).toEqual([page, 'address_invalid'])
    }
  })

  test('before anybody was asked its page says what it needs', () => {
    expect(expectedWay('mcp', 'https://mcp.tickets.test/v1', { by: 'oauth' })).toEqual({ by: 'page', host: 'mcp.tickets.test' })
    expect(expectedWay('api', 'https://api.tickets.test', { by: 'oauth', pages: { authorize: 'https://login.tickets.test/a', token: 'https://t.test' } })).toEqual({ by: 'page', host: 'login.tickets.test' })
    expect(expectedWay('api', 'https://gmail.googleapis.com', { by: 'oauth', service: 'google' })).toEqual({ by: 'page', host: 'accounts.google.com' })
    expect(expectedWay('api', 'https://api.tickets.test', { by: 'headers', names: ['DD-API-KEY', 'DD-APPLICATION-KEY'] })).toEqual({ by: 'key', parts: ['DD-API-KEY', 'DD-APPLICATION-KEY'] })
    expect(expectedWay('api', 'https://api.tickets.test', { by: 'basic' })).toEqual({ by: 'key', parts: ['user name', 'password'] })
  })
})

describe('a call as somebody', () => {
  const page = { by: 'page', signIn: { server: 'x', metadata: {} } } as unknown as KeptWay
  const as = (way: KeptWay, secret: Secret, address = 'https://a.test/x?a=1') => {
    const headers = new Headers({ accept: 'x' })
    const to = asPerson(way, secret, address, headers)
    headers.delete('accept')
    return { to, headers: Object.fromEntries(headers) }
  }
  const key = (parts: Record<string, string>): Secret => ({ by: 'key', parts })

  test('has a token or a key where the service wants it', () => {
    expect(as(page, { by: 'tokens', access: 'abc', refresh: null, expiresAt: null })).toEqual({ to: 'https://a.test/x?a=1', headers: { authorization: 'Bearer abc' } })
    expect(as({ by: 'key', place: { at: 'bearer', scheme: 'Token' } }, key({ key: 'abc' })).headers).toEqual({ authorization: 'Token abc' })
    expect(as({ by: 'key', place: { at: 'bearer', scheme: '' } }, key({ key: 'abc' })).headers).toEqual({ authorization: 'abc' })
    expect(as({ by: 'key', place: { at: 'headers', names: ['X-Key'] } }, key({ key: 'abc' })).headers).toEqual({ 'x-key': 'abc' })
    expect(as({ by: 'key', place: { at: 'headers', names: ['A', 'B'] } }, key({ A: '1', B: '2' })).headers).toEqual({ a: '1', b: '2' })
    expect(as({ by: 'key', place: { at: 'query', name: 'key' } }, key({ key: 'a&b=c' })).to).toBe('https://a.test/x?a=1&key=a%26b%3Dc')
    // a call cannot bring a key of its own beside it
    expect(as({ by: 'key', place: { at: 'query', name: 'a' } }, key({ key: '2' })).to).toBe('https://a.test/x?a=2')
    expect(as({ by: 'key', place: { at: 'basic' } }, key({ 'user name': 'größe', password: 'p:w' })).headers).toEqual({ authorization: `Basic ${Buffer.from('größe:p:w').toString('base64')}` })
  })

  test('and the headers for it are nobody else’s', () => {
    expect(ownHeaders(page)).toEqual(['authorization'])
    expect(ownHeaders({ by: 'key', place: { at: 'headers', names: ['X-Key', 'B'] } })).toEqual(['authorization', 'x-key', 'b'])
    expect(partsOf({ at: 'headers', names: ['X-Key'] })).toEqual(['key'])
    expect(partsOf({ at: 'headers', names: ['A', 'B'] })).toEqual(['A', 'B'])
  })

  test('what must not come back is known in each way in which a service could write it', () => {
    const token = hiddenWords({ by: 'tokens', access: 'to/ken+"1', refresh: 'renewal', expiresAt: null })
    for (const written of ['to/ken+"1', 'to%2Fken%2B%221', 'to%2fken%2b%221', 'to/ken+\\"1', 'to\\/ken+\\"1', 'to/ken+&quot;1']) expect(token).toContain(written)
    expect(token.some((word) => word.includes('renewal'))).toBe(false)
    const basic = hiddenWords(key({ 'user name': 'mia', password: 'password1' }))
    expect(basic).toContain('password1')
    expect(basic).toContain(Buffer.from('mia:password1').toString('base64'))
    expect(basic).not.toContain('mia')
    // three letters are in every text
    expect(hiddenWords(key({ key: 'abc' }))).toEqual([])
  })
})

describe('an answer without the words that must not come back', () => {
  const WORDS = ['made-up-token-1', 'made-up-token-12345', 'other/word']
  const through = async (chunks: readonly string[], words: readonly string[] = WORDS, max = 1e6) => {
    const seen = { ended: 0, tooLong: 0 }
    const source = new ReadableStream<Uint8Array>({ start(c) { for (const chunk of chunks) c.enqueue(new TextEncoder().encode(chunk)); c.close() } })
    const text = await new Response(withoutWords(source, words, { max, onEnd: () => seen.ended++, onTooLong: () => seen.tooLong++ })).text().catch(() => null)
    return { text, ...seen }
  }

  test('wherever it is cut', async () => {
    const text = 'a made-up-token-12345 b made-up-token-1. other/wor other/word made-up-tok'
    const clean = 'a [hidden] b [hidden]. other/wor [hidden] made-up-tok'
    expect((await through([text])).text).toBe(clean)
    for (let at = 1; at < text.length; at++) expect([at, (await through([text.slice(0, at), text.slice(at)])).text]).toEqual([at, clean])
    expect(await through([...text])).toEqual({ text: clean, ended: 1, tooLong: 0 })
    // the short one of two at the very end, and one right behind the other
    expect((await through(['a made-up-', 'token-1'])).text).toBe('a [hidden]')
    expect((await through(['made-up-token-1', 'made-up-token-123', '45other/word'])).text).toBe('[hidden][hidden][hidden]')
  })

  test('what cannot begin a word goes on at once', async () => {
    let push!: (text: string) => void
    const source = new ReadableStream<Uint8Array>({ start(c) { push = (text) => c.enqueue(new TextEncoder().encode(text)) } })
    const reader = withoutWords(source, WORDS, { max: 1e6, onEnd: () => {}, onTooLong: () => {} }).getReader()
    push('data: 1\n\n')
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('data: 1\n\n')
    push('data: 2 made-up')
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('data: 2 ')
    push(' things')
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('made-up things')
    await reader.cancel()
  })

  test('bytes that are no text come through as they are, and a long answer ends', async () => {
    const bytes = crypto.getRandomValues(new Uint8Array(60_000))
    const source = new Blob([bytes]).stream()
    expect(new Uint8Array(await new Response(withoutWords(source, WORDS, { max: 1e6, onEnd: () => {}, onTooLong: () => {} })).arrayBuffer())).toEqual(bytes)
    expect(await through(['x'.repeat(60), 'x'.repeat(60)], WORDS, 100)).toMatchObject({ text: null, tooLong: 1 })
  })
})

describe('Slack', () => {
  const asked: Array<{ url: string; init: RequestInit }> = []
  const at = (answer: unknown, status = 200) => ({ rules: { fetch: async (url: string, init: RequestInit) => (asked.push({ url, init }), Response.json(answer, { status })) } }) as never
  const said = async (answer: unknown, status = 200) => {
    const rules = slackRules((at(answer, status) as { rules: never }).rules)
    const res = await rules(new URL('https://slack.com/api/oauth.v2.access'))!.fetch!('https://slack.com/api/oauth.v2.access', { method: 'POST' })
    return { status: res.status, body: await res.json() }
  }

  test("a person's tokens stand below their name; a renewal has them at the top", async () => {
    expect((await said({ ok: true, access_token: 'of-the-bot', authed_user: { id: 'U1', access_token: 'of-mia', refresh_token: 'r', expires_in: 43_200, scope: 'x' } })).body).toEqual({ access_token: 'of-mia', token_type: 'Bearer', refresh_token: 'r', expires_in: 43_200, scope: 'x' })
    expect((await said({ ok: true, access_token: 'of-mia-2', refresh_token: 'r2', expires_in: 1 })).body).toMatchObject({ access_token: 'of-mia-2', refresh_token: 'r2' })
  })

  test('a refusal with the status 200 is one: of the client, of the sign-in, or for now', async () => {
    for (const [error, word] of [['bad_client_secret', 'invalid_client'], ['invalid_refresh_token', 'invalid_grant'], ['token_revoked', 'invalid_grant'], ['ratelimited', 'temporarily_unavailable']]) expect([error, await said({ ok: false, error })]).toEqual([error, { status: 400, body: { error: word } }])
    expect((await said('no JSON of theirs', 500)).status).toBe(500)
  })

  test('another address of it is asked as ever, and an access is given back in its own way', async () => {
    const rules = at({ ok: true }) as { rules: never }
    expect(slackRules(rules.rules)(new URL('https://slack.com/api/auth.test'))).toBe(rules.rules)
    asked.length = 0
    await slackGivesBack('of-mia', rules, AbortSignal.timeout(1_000))
    expect(asked.map(({ url, init }) => [url, init.method, new Headers(init.headers).get('authorization')])).toEqual([['https://slack.com/api/auth.revoke', 'POST', 'Bearer of-mia']])
  })
})

describe('on a development machine', () => {
  test('only the made-up services at their port are called without HTTPS', () => {
    const here = madeUpAt('http://127.0.0.1:4130')
    for (const address of ['http://localhost:4130/x', 'http://127.0.0.1:4130', 'http://host.docker.internal:4130/tickets/mcp']) expect([address, here.isDevelopment(new URL(address)), here.rules(new URL(address)) !== undefined]).toEqual([address, true, true])
    for (const address of ['http://localhost:4131', 'https://localhost:4130', 'http://localhost.evil.test:4130', 'http://10.0.0.1:4130', 'http://169.254.169.254:4130', 'http://localhost']) expect([address, here.isDevelopment(new URL(address)), here.rules(new URL(address))]).toEqual([address, false, undefined])
  })

  test('elsewhere nothing is', () => {
    expect([inTheInternet.isDevelopment(new URL('http://localhost:4130')), inTheInternet.rules(new URL('http://localhost:4130'))]).toEqual([false, undefined])
  })
})

test('the thread and the run of a task that call are for our own server only, and nothing else of ours goes anywhere', () => {
  const given = { 'X-Nexgile-Cowork-Thread': 'thread-1', 'X-Nexgile-Cowork-Start': 'start-1', 'X-Nexgile-Person': 'olivia', Cookie: 'a=b', 'X-Key': 'mine', Accept: 'text/plain' }
  const on = (toOurselves: boolean) => Object.fromEntries(headersOn(given, new Set(['x-key']), toOurselves))
  expect(on(false)).toEqual({ accept: 'text/plain' })
  expect(on(true)).toEqual({ accept: 'text/plain', 'x-nexgile-cowork-thread': 'thread-1', 'x-nexgile-cowork-start': 'start-1' })
})
