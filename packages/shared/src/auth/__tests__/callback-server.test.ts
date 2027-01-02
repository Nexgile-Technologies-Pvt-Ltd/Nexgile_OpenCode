import { describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { Agent, request } from 'node:http'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createCallbackServer, generateCallbackPage } from '../callback-server.ts'

/**
 * Node, which runs this in the desktop app's main process, with its type
 * stripping. Bun's http server closes a connection when the server closes, so
 * the keep-alive bug below shows only in Node.
 */
const node = (() => {
  const found = spawnSync('node', ['--experimental-strip-types', '-e', ''], { encoding: 'utf8' })
  return found.status === 0 ? 'node' : null
})()

/** Two sign-ins in a row on one port, through one kept-alive connection; prints what each server received. */
const TWO_SIGN_INS = `
import { Agent, request } from 'node:http'
const { createCallbackServer } = await import(process.argv[1])
const port = Number(process.argv[2])
const agent = new Agent({ keepAlive: true, maxSockets: 1 })
const get = url => new Promise((resolve, reject) => {
  const req = request(url, { agent }, res => { res.resume(); res.on('end', resolve) })
  req.on('error', reject)
  req.end()
})
const within = promise => Promise.race([promise.then(p => p.query.code), new Promise(r => setTimeout(() => r('nothing'), 1500))])
const first = await createCallbackServer({ port, callbackPaths: ['/callback'] })
first.expectState('a')
await get(first.url + '/callback?code=one&state=a')
const one = await within(first.promise)
const second = await createCallbackServer({ port, callbackPaths: ['/callback'] })
second.expectState('b')
await get(second.url + '/callback?code=two&state=b')
console.log(JSON.stringify([one, await within(second.promise)]))
agent.destroy()
process.exit(0)
`

/** A port nothing listens on right now. */
async function freePort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>(resolve => probe.listen(0, 'localhost', resolve))
  const { port } = probe.address() as { port: number }
  await new Promise<void>(resolve => probe.close(() => resolve()))
  return port
}

/** GET through `agent`, as a browser does: one connection per host it keeps alive. */
function get(agent: Agent, url: string): Promise<{ status: number; connection: string | undefined }> {
  return new Promise((resolve, reject) => {
    const req = request(url, { agent }, res => {
      res.resume()
      res.on('end', () => resolve({ status: res.statusCode ?? 0, connection: res.headers.connection }))
    })
    req.setTimeout(2_000, () => req.destroy(new Error(`no answer from ${url}`)))
    req.on('error', reject)
    req.end()
  })
}

function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${what} did not arrive in ${ms} ms`)), ms)),
  ])
}

describe('createCallbackServer', () => {
  it('a second sign-in on the same port gets its callback through a kept-alive connection', async () => {
    // The desktop app signs in to its account, then at once to its workspace
    // source, both on localhost:6477/callback. The browser kept the first
    // connection open, so the second callback went to the first server.
    const port = await freePort()
    const agent = new Agent({ keepAlive: true, maxSockets: 1 })
    try {
      const first = await createCallbackServer({ port, callbackPaths: ['/callback'] })
      first.expectState('a')
      const firstAnswer = await get(agent, `${first.url}/callback?code=one&state=a`)
      expect(firstAnswer.status).toBe(200)
      expect(firstAnswer.connection).toBe('close')
      expect((await within(first.promise, 1_000, 'first callback')).query.code).toBe('one')

      const second = await createCallbackServer({ port, callbackPaths: ['/callback'] })
      second.expectState('b')
      expect((await get(agent, `${second.url}/callback?code=two&state=b`)).status).toBe(200)
      expect((await within(second.promise, 1_000, 'second callback')).query.code).toBe('two')
    } finally {
      agent.destroy()
    }
  })

  it.skipIf(!node)('the same in Node, where a kept-alive connection outlived the first server', async () => {
    const port = await freePort()
    const run = spawnSync(
      'node',
      ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', TWO_SIGN_INS, pathToFileURL(join(import.meta.dir, '..', 'callback-server.ts')).href, String(port)],
      { encoding: 'utf8', timeout: 15_000 },
    )
    expect(run.stderr).toBe('')
    expect(JSON.parse(run.stdout.trim())).toEqual(['one', 'two'])
  })

  it('keeps waiting after a request that is not the callback, such as the favicon', async () => {
    const port = await freePort()
    const agent = new Agent({ keepAlive: true, maxSockets: 1 })
    try {
      const server = await createCallbackServer({ port, callbackPaths: ['/callback'] })
      server.expectState('c')
      expect((await get(agent, `${server.url}/favicon.ico`)).status).toBe(404)
      expect((await get(agent, `${server.url}/callback?code=three&state=c`)).status).toBe(200)
      expect((await within(server.promise, 1_000, 'callback')).query.code).toBe('three')
    } finally {
      agent.destroy()
    }
  })

  /** What a page of a stranger, or another program, sends before the provider does. */
  it('takes nothing but the answer of the sign-in that waits', async () => {
    const server = await createCallbackServer({ port: await freePort(), callbackPaths: ['/callback'] })
    let isTaken = false
    void server.promise.then(() => { isTaken = true })
    const send = async (query: string) => { const answer = await fetch(`${server.url}/callback?${query}`); return { status: answer.status, text: await answer.text() } }
    expect((await send('code=early&state=mine')).status).toBe(400)
    server.expectState('mine')
    for (const query of ['code=theirs', 'code=theirs&state=other', 'code=theirs&state=', 'error=access_denied&state=other', 'error=<b>&error_description=x', 'code=theirs&error=access_denied', '']) {
      const { status, text } = await send(query)
      expect([query, status]).toEqual([query, 400])
      expect(text).toContain('does not belong to the sign-in that is waiting')
      expect(text).not.toContain('<b>')
    }
    expect(isTaken).toBe(false)
    expect((await send('code=own&state=mine')).status).toBe(200)
    expect((await within(server.promise, 1_000, 'callback')).query).toEqual({ code: 'own', state: 'mine' })
  })

  it('ends with a refusal that carries no state, without the words that came with it', async () => {
    const server = await createCallbackServer({ port: await freePort() })
    server.expectState('mine')
    const page = await (await fetch(`${server.url}/callback?error=access_denied&error_description=${encodeURIComponent('Call +1 555 0100')}`)).text()
    expect(page).toContain('Authorization failed: access_denied')
    expect(page).not.toContain('555')
    expect((await within(server.promise, 1_000, 'callback')).query).toEqual({ error: 'access_denied', state: 'mine' })
  })

  it('shows the reason of a failure as text', async () => {
    const server = await createCallbackServer({ port: await freePort() })
    server.expectState('mine')
    const reason = `<img src=x onerror="alert('1')">&amp;`
    const page = await (await fetch(`${server.url}/callback?error=server_error&state=mine&error_description=${encodeURIComponent(reason)}`)).text()
    expect(page).not.toContain('<img')
    expect(page).toContain('&#60;img src=x onerror=&#34;alert(&#39;1&#39;)&#34;&#62;&#38;amp;')
    expect((await within(server.promise, 1_000, 'callback')).query.error_description).toBe(reason)
  })

  it('a link back to the app cannot end the script or the link that it stands in', () => {
    const page = generateCallbackPage({ title: '</title><b>', isSuccess: true, deeplinkUrl: `nexgilecode://a'";</script><b>` })
    expect(page).not.toContain('<b>')
    expect(page.match(/<\/script>/g)).toHaveLength(1)
    expect(page).toContain(`window.location.href = "nexgilecode://a'\\";\\u003c/script>\\u003cb>";`)
  })

  it('close() frees the port for the next server', async () => {
    const port = await freePort()
    const first = await createCallbackServer({ port })
    await first.close()
    const second = await createCallbackServer({ port })
    expect(second.url).toBe(`http://localhost:${port}`)
    await second.close()
  })
})
