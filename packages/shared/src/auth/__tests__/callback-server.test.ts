import { describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { Agent, request } from 'node:http'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createCallbackServer } from '../callback-server.ts'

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
await get(first.url + '/callback?code=one')
const one = await within(first.promise)
const second = await createCallbackServer({ port, callbackPaths: ['/callback'] })
await get(second.url + '/callback?code=two')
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
      const firstAnswer = await get(agent, `${first.url}/callback?code=one&state=a`)
      expect(firstAnswer.status).toBe(200)
      expect(firstAnswer.connection).toBe('close')
      expect((await within(first.promise, 1_000, 'first callback')).query.code).toBe('one')

      const second = await createCallbackServer({ port, callbackPaths: ['/callback'] })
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
      expect((await get(agent, `${server.url}/favicon.ico`)).status).toBe(404)
      expect((await get(agent, `${server.url}/callback?code=three`)).status).toBe(200)
      expect((await within(server.promise, 1_000, 'callback')).query.code).toBe('three')
    } finally {
      agent.destroy()
    }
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
