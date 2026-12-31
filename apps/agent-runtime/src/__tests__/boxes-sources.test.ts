/** Where the service of the boxes may fetch something for a workbench: outside, and inside the network of the company only what an operator has named (TOL-5). */
import { afterAll, expect, test } from 'bun:test'
import { NotGiven } from '@nexgile/agent-runtime/box'
import { sourcesOver } from '../boxes-command.ts'

const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => new Response(`here is ${new URL(request.url).pathname}`) })
afterAll(() => server.stop(true))
const address = `http://127.0.0.1:${server.port}/acme/shop.git/info/refs`
const ASKS = { headers: {}, signal: AbortSignal.timeout(20_000) }
const said = (asked: Promise<Response>): Promise<unknown> => asked.then((answer) => answer.text(), (error) => (error instanceof NotGiven ? [error.status, error.message] : error))

test('a server inside the network is called only when the settings of the service name it, and the words say which setting that is', async () => {
  expect(await said(sourcesOver({}, [])(address, ASKS))).toEqual([502, 'The service of the boxes may not call "127.0.0.1", because it is inside the network of the company. An operator writes it into "sitesInside" of the settings of that service.'])
  expect(await said(sourcesOver({}, ['git.example.test'])(address, ASKS))).toEqual([502, expect.stringContaining('"sitesInside"')])
  expect(await said(sourcesOver({}, ['127.0.0.1'])(address, ASKS))).toBe('here is /acme/shop.git/info/refs')
})

test('nobody reaches the address at which a cloud gives its keys, also when a setting names it, and a name without an address is said', async () => {
  expect(await said(sourcesOver({}, ['169.254.169.254'])('http://169.254.169.254/latest/meta-data', ASKS))).toEqual([502, 'Nobody may call "169.254.169.254" from here.'])
  expect(await said(sourcesOver({ isOverProxy: () => false }, [])('https://nothing-is-here.invalid/x', ASKS))).toEqual([502, 'The service of the boxes finds no address for "nothing-is-here.invalid".'])
})
