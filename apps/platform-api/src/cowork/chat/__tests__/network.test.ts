/** DOR-5, DOR-6: what goes out to a chat program over the platform's own way is what its bot has said, as it would be with `fetch`. */
import { afterAll, describe, expect, test } from 'bun:test'
import { chatFetch } from '../network.ts'

interface Got {
  path: string
  method: string
  type: string | null
  text: string
}

const got: Got[] = []
const program = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  async fetch(request) {
    const { pathname } = new URL(request.url)
    got.push({ path: pathname, method: request.method, type: request.headers.get('content-type'), text: await request.text() })
    if (pathname === '/moved') return Response.redirect('https://elsewhere.test/file', 302)
    if (pathname === '/nothing') return new Response(null, { status: 204 })
    return Response.json({ ok: true })
  },
})
afterAll(() => program.stop(true))

/** The names are real ones to the platform, and their answers come from this machine. */
const out = chatFetch({
  resolve: async () => ['93.184.216.34'],
  fetch: (address, init) => fetch(`http://127.0.0.1:${program.port}${new URL(address).pathname}`, init),
})
const sent = async (init: RequestInit): Promise<Got> => {
  got.length = 0
  expect((await out('https://chats.test/take', { method: 'POST', redirect: 'error', ...init })).status).toBe(200)
  expect(got).toHaveLength(1)
  return got[0]!
}

describe('the way out to a chat program', () => {
  test('a form says that it is one: without that, Slack answers missing_post_type and Microsoft gives no token', async () => {
    const form = await sent({ body: new URLSearchParams({ channel: 'C1', text: 'a & b = ü' }) })
    expect(form.type).toStartWith('application/x-www-form-urlencoded')
    expect(Object.fromEntries(new URLSearchParams(form.text))).toEqual({ channel: 'C1', text: 'a & b = ü' })
  })

  test('a form with a file brings the line that parts it', async () => {
    const body = new FormData()
    body.set('file', new File(['the bytes'], 'notes.txt'))
    const form = await sent({ body })
    const line = /^multipart\/form-data; ?boundary="?([^"]+)"?$/.exec(form.type ?? '')?.[1]
    expect(line).toBeDefined()
    expect(form.text).toContain(`--${line}`)
    expect(form.text).toContain('the bytes')
  })

  test('the type that the bot names itself stays, also for a form', async () => {
    expect(await sent({ body: '{"a":1}', headers: { 'content-type': 'application/json; charset=utf-8' } })).toMatchObject({ type: 'application/json; charset=utf-8', text: '{"a":1}' })
    expect((await sent({ body: new URLSearchParams({ a: '1' }), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })).type).toBe('application/x-www-form-urlencoded')
    expect((await sent({ body: new Uint8Array([104, 105]), headers: { 'content-type': 'application/octet-stream' } }))).toMatchObject({ type: 'application/octet-stream', text: 'hi' })
  })

  test('a call without anything in it says nothing of a type', async () => {
    got.length = 0
    expect((await out('https://chats.test/take')).status).toBe(200)
    expect(got).toEqual([{ path: '/take', method: 'GET', type: null, text: '' }])
  })

  test('a bot that looks at each address of a file gets the address, and nobody goes there for it', async () => {
    got.length = 0
    const answer = await out('https://chats.test/moved', { redirect: 'manual' })
    expect([answer.status, answer.headers.get('location')]).toEqual([302, 'https://elsewhere.test/file'])
    expect(got.map(({ path }) => path)).toEqual(['/moved'])
  })

  test('a call that may not be led elsewhere is not: the key of the bot stays with its program', async () => {
    got.length = 0
    await expect(out('https://chats.test/moved', { redirect: 'error', headers: { authorization: 'Bearer made-up' } })).rejects.toThrow('redirect')
    expect(got.map(({ path }) => path)).toEqual(['/moved'])
  })

  test('an answer without anything in it is an answer', async () => {
    const answer = await out('https://chats.test/nothing', { method: 'PUT', body: 'x' })
    expect([answer.status, await answer.text()]).toEqual([204, ''])
  })
})
