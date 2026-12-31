import { afterAll, expect, test } from 'bun:test'
import { passOn } from '../made-up-names.ts'

const seen: Array<{ path: string; host: string | null; sent: string }> = []
const host = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  async fetch(req) {
    const { pathname, search } = new URL(req.url)
    seen.push({ path: `${req.method} ${pathname}${search}`, host: req.headers.get('x-fake-host'), sent: await req.text() })
    return pathname === '/moved' ? new Response(null, { status: 302, headers: { location: 'https://dev.azure.com/there' } }) : new Response('made up', { status: 201, headers: { 'x-said': 'yes' } })
  },
})
afterAll(() => host.stop(true))
const names = { 'dev.azure.com': host.port! }
const ask = (url: string, init: RequestInit = {}) => passOn(new Request(url, { ...init, headers: { host: new URL(url).host, ...(init.headers as object) } }), names)

test('a request goes to the made-up host with the name that was asked, and its answer comes back as it is', async () => {
  const answer = await ask('https://dev.azure.com/fabrikam/_apis/git?a=1', { method: 'POST', body: 'a body', headers: { 'x-fake-host': 'another.example' } })
  expect([answer.status, answer.headers.get('x-said'), await answer.text()]).toEqual([201, 'yes', 'made up'])
  expect(seen).toEqual([{ path: 'POST /fabrikam/_apis/git?a=1', host: 'dev.azure.com', sent: 'a body' }])
  const moved = await ask('https://dev.azure.com/moved')
  expect([moved.status, moved.headers.get('location')]).toEqual([302, 'https://dev.azure.com/there'])
})

test('another name is refused and goes nowhere', async () => {
  seen.length = 0
  for (const url of ['https://example.com/', 'https://constructor/', 'https://dev.azure.com:8443/']) expect((await ask(url)).status).toBe(502)
  expect(seen).toEqual([])
})
