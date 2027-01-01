/**
 * What a person reads who opens an address below the Runtime in a browser when it does not work: never the JSON that programs get. A browser
 * says that it opens a page (`accept: text/html`). Every route that a browser can open by its address is asked, so a new one is in here with
 * its first day.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { errorPage } from '../http/error-page.ts'
import { HttpError } from '../http/errors.ts'
import type { Program } from '../program.ts'
import { ROUTES } from '../routes/index.ts'
import { addKey, addPerson, call, NOBODY, type TestCaller } from './callers.ts'
import { ROUTE_FIXTURES, withPeopleInMemory } from './route-fixtures.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

setDefaultTimeout(60_000)

const BROWSER = { accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8' }
/** A page of the Runtime: what stands in it, and where its links lead. */
const read = (html: string) => ({
  language: /<html lang="(..)">/.exec(html)?.[1],
  title: /<h1>(.*?)<\/h1>/.exec(html)?.[1],
  links: [...html.matchAll(/<a href="([^"]*)">(.*?)<\/a>/g)].map(([, to, name]) => [name, to!.replaceAll('&#38;', '&')]),
  text: html.replace(/<style>.*?<\/style>/s, '').replace(/<[^>]+>/g, ' ').replace(/&#(\d+);/g, (_, sign) => String.fromCharCode(Number(sign))),
})

let t: TestInstallation
let program: Program
let people: Record<'nobody' | 'a session that is over' | 'without a role' | 'builder' | 'approver' | 'key that never was' | 'worker', TestCaller>
beforeAll(async () => {
  // what the requests of these routes need before they can be asked
  // the page of a connection needs one to a machine of this network
  t = await createInstallation((text) => withPeopleInMemory(withFeatures('memory', 'flows')(text)).replace(/^( {2}finance:\n)/m, '$1    connectionHosts: [127.0.0.1]\n'))
  program = await t.start({ connectionsIn: 'database' })
  people = {
    nobody: NOBODY,
    'a session that is over': await addPerson(program, 'late', { finance: ['operator'] }, { endsAt: new Date(Date.now() - 1000) }),
    'without a role': await addPerson(program, 'new'),
    builder: await addPerson(program, 'ben', { finance: ['builder'] }),
    approver: await addPerson(program, 'ada', { finance: ['approver'] }),
    'key that never was': { id: '', headers: { authorization: `Bearer nxr_${'A'.repeat(43)}` } },
    worker: await addKey(program, 'finance', 'operator'),
  }
})
afterAll(() => t?.drop())

describe('every address that a browser can open', () => {
  test.each(ROUTES.filter(({ method }) => method === 'GET').map((route) => [route.id] as const))('%s', async (id) => {
    let refused = 0
    for (const [name, caller] of Object.entries(people)) {
      const { path, headers } = await ROUTE_FIXTURES[id]!.request(program, [], caller)
      for (const to of [path, `${path}${path.includes('?') ? '&' : '?'}${'x'.repeat(10)}=1`]) {
        const asProgram = await call(program, caller, 'GET', to, undefined, headers)
        const opened = await call(program, caller, 'GET', to, undefined, { ...headers, ...BROWSER })
        expect([name, to, opened.status]).toEqual([name, to, asProgram.status])
        if (opened.status < 400) continue
        // what is not well is said in JSON to whoever watches it
        if (id === 'health.ready') continue
        refused++
        expect([name, to, opened.headers.get('content-type')]).toEqual([name, to, 'text/html; charset=utf-8'])
        expect(opened.headers.get('content-security-policy')).toStartWith("default-src 'none'")
        expect(opened.headers.get('cache-control')).toBe('no-store')
        const page = read(opened.body)
        expect(page.title).toBeString()
        expect(page.text).toContain(opened.headers.get('x-request-id')!)
        // a page of the sign-in says it itself, for a program too
        if (asProgram.headers.get('content-type')?.startsWith('text/html')) continue
        // the protocol for agents of other platforms has numbers for its errors
        expect(asProgram.body).toMatchObject({ error: { code: /^a2a(?:_visitors)?\./.test(id) && id !== 'a2a.keys' ? expect.any(Number) : expect.any(String), message: expect.any(String) } })
        const isSignIn = opened.status === 401
        expect(page.links).toEqual([isSignIn ? ['Sign in', `/agents/sign-in?to=${encodeURIComponent(to)}`] : ['Go to the first page', '/agents/']])
        expect([to, page.text.includes(asProgram.body.error.message)]).toEqual([to, !isSignIn && asProgram.body.error.message.length <= 500])
      }
    }
    const { who } = ROUTES.find((route) => route.id === id)!
    if (who.kind !== 'anyone') expect(refused).toBeGreaterThan(0)
  })
})

describe('what stands there', () => {
  const open = async (caller: TestCaller, path: string, headers: Record<string, string> = {}, method = 'GET') => {
    const { status, body } = await call(program, caller, method, path, undefined, { ...BROWSER, ...headers })
    return { status, ...read(body) }
  }

  test('each kind of error in words of its own, in English and in German', async () => {
    for (const [caller, path, status, title, german] of [
      ['nobody', '/api/v1/areas/finance/runs', 401, 'Sign in to see this page', 'Melden Sie sich an, um diese Seite zu sehen'],
      ['approver', '/api/v1/areas/finance/people', 403, 'Your role does not allow this', 'Ihre Rolle erlaubt das nicht'],
      ['approver', '/api/v1/areas/sales/runs', 404, 'There is no such page', 'Diese Seite gibt es nicht'],
      ['nobody', '/api/v1/nothing', 404, 'There is no such page', 'Diese Seite gibt es nicht'],
      ['nobody', '/sign-out', 405, 'There is no such page', 'Diese Seite gibt es nicht'],
      ['nobody', '/api/v1/door/mcp', 405, 'There is no such page', 'Diese Seite gibt es nicht'],
      ['builder', '/api/v1/areas/finance/runs?limit=many', 400, 'This address is not complete', 'Diese Adresse ist nicht vollständig'],
      ['nobody', '/connect', 400, 'This address is not complete', 'Diese Adresse ist nicht vollständig'],
      ['nobody', '/connect?area=finance&connection=x%00', 400, 'This address is not complete', 'Diese Adresse ist nicht vollständig'],
      ['nobody', '/sign-in/callback?state=' + 'x'.repeat(300), 400, 'This address is not complete', 'Diese Adresse ist nicht vollständig'],
    ] as const) {
      expect({ path, ...(await open(people[caller], path)) }).toMatchObject({ path, status, language: 'en', title })
      expect({ path, ...(await open(people[caller], path, { 'accept-language': 'de-AT,de;q=0.9,en;q=0.8' })) }).toMatchObject({ path, status, language: 'de', title: german })
    }
  })

  test('what somebody wrote into the address is text, also in the link', async () => {
    const page = await call(program, NOBODY, 'GET', '/api/v1/areas/finance/runs?x="><script>alert(1)</script>&y=\'', undefined, BROWSER)
    expect(page.body).not.toContain('<script>')
    expect(read(page.body).links).toHaveLength(1)
    // no message repeats it today. One that does is text too, and does not fill the page
    const message = `There is no <img src=x onerror=alert(1)> here. ${'x'.repeat(2000)}`
    const wrong = await errorPage(new HttpError('not_found', message), { request: new Request('https://tools.example.com/agents/x'), requestId: '1', base: '/agents', wanted: '/x' }).text()
    expect([wrong.includes('<img'), read(wrong).text.includes('no <img src=x onerror=alert(1)> here'), wrong.length < 2000]).toEqual([false, true, true])
  })

  test('the form of a page: whoever has to sign in begins at the first page, and one of another site is refused as that', async () => {
    const path = '/api/v1/areas/finance/my-connections/desk/connect'
    const nobody = await open(NOBODY, path, { origin: program.runtime.settings.address.origin }, 'POST')
    expect([nobody.status, nobody.title, nobody.links]).toEqual([401, 'Sign in to see this page', [['Sign in', '/agents/sign-in']]])
    const other = await open(people.approver, path, { origin: 'https://evil.example' }, 'POST')
    expect([other.status, other.title]).toEqual([403, 'This did not come from a page of this program'])
  })

  test('programs that take anything, the pages of the console and MCP clients get JSON as before', async () => {
    for (const accept of ['*/*', 'application/json', 'application/json, text/event-stream', 'text/plain', 'image/avif,image/webp,*/*;q=0.8', '']) {
      const { status, body } = await call(program, NOBODY, 'GET', '/api/v1/me', undefined, { accept })
      expect([accept, status, body.error?.code]).toEqual([accept, 401, 'not_signed_in'])
    }
    const door = await call(program, NOBODY, 'POST', '/api/v1/door/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, BROWSER)
    expect([door.status, door.body.jsonrpc]).toEqual([401, '2.0'])
  })
})
