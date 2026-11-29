/**
 * host-parts.test.ts runs this as its own `bun` process (`bun test` collects garbage on its own schedule,
 * which can close the numbers early and hide the bug): children started with two extra pipes, as Playwright
 * starts Chromium, end (and one without them); listeners then take the lowest free numbers, which are the children's; one full
 * garbage collection; then each listener is asked for an answer. With `keep` first it calls
 * keepBunChildPipes, as ChromiumHost does. Prints one line of JSON: { kept, listeners, closed }.
 *
 *   bun child-pipes.ts keep|bare
 */
import { createRequire } from 'node:module'
import net from 'node:net'
import { keepBunChildPipes, keptChildHandleCount } from '../../chromium'

if (process.argv[2] === 'keep') keepBunChildPipes()
// Read at call time, as Playwright's bundle reads it
const childProcess = createRequire(import.meta.url)('node:child_process') as typeof import('node:child_process')

// Four with extra pipes, then one with stdin, stdout and stderr only (not kept)
for (const stdio of [5, 5, 5, 5, 3]) {
  await new Promise<void>(resolve => {
    const child = childProcess.spawn('sh', ['-c', 'exit 0'], { stdio: ['ignore', 'pipe', 'pipe', 'pipe', 'pipe'].slice(0, stdio) as Array<'ignore' | 'pipe'> })
    for (const stream of child.stdio) if (stream) { stream.on('error', () => {}); (stream as NodeJS.ReadableStream).resume?.() }
    child.once('exit', () => { for (const stream of child.stdio.slice(3)) (stream as net.Socket | null)?.destroy(); setTimeout(resolve, 20) })
  })
}

const servers: Array<{ server: net.Server; port: number }> = []
for (let i = 0; i < 16; i++) {
  const server = net.createServer(socket => socket.end('hi'))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  servers.push({ server, port: (server.address() as net.AddressInfo).port })
}
Bun.gc(true)
await new Promise(resolve => setTimeout(resolve, 100))
const answers = await Promise.all(servers.map(({ port }) => new Promise<boolean>(resolve => {
  const socket = net.connect(port, '127.0.0.1')
  socket.once('data', () => { resolve(true); socket.destroy() })
  socket.once('error', () => resolve(false))
})))
for (const { server } of servers) server.close()
console.log(JSON.stringify({ kept: keptChildHandleCount(), listeners: servers.length, closed: answers.filter(ok => !ok).length }))
