/**
 * Check 32 (RUN-09): opens `count` CONNECT tunnels through the gateway ($HTTPS_PROXY) to an allowed host, paced under
 * the gateway's 100 new connections a second so the cap that answers is the 256 open tunnels, holds every tunnel
 * open until all were tried, then prints `opened=<n> limit=<n> other=<n> first_limit=<i>` and closes them.
 *
 *   bun tunnels.ts <host:port> [count=300] [perSecond=60]
 * run.sh copies this file into the runner's volume; the agent runs it with the image's Bun.
 */
import net from 'node:net'

const [target = 'model:4120', countText = '300', rateText = '60'] = process.argv.slice(2)
const proxy = new URL(process.env.HTTPS_PROXY ?? process.env.HTTP_PROXY ?? 'http://gateway:3128')
const count = Number(countText)
const perSecond = Number(rateText)
const sockets: net.Socket[] = []
let opened = 0, limit = 0, other = 0, firstLimit = -1

function tunnel(i: number): Promise<void> {
  return new Promise(resolve => {
    const socket = net.connect(Number(proxy.port || 80), proxy.hostname)
    sockets.push(socket)
    let head = ''
    const done = (kind: 'opened' | 'limit' | 'other') => {
      if (kind === 'opened') opened++
      else if (kind === 'limit') { limit++; if (firstLimit < 0) firstLimit = i }
      else other++
      resolve()
    }
    socket.setTimeout(15_000, () => { done('other'); socket.destroy() })
    socket.on('error', () => done('other'))
    socket.once('connect', () => socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`))
    socket.on('data', chunk => {
      if (head.includes('\r\n')) return
      head += chunk.toString('latin1')
      if (!head.includes('\r\n')) return
      socket.setTimeout(0)
      const status = Number(head.split(' ')[1])
      done(status === 200 ? 'opened' : status === 503 ? 'limit' : 'other')
    })
  })
}

const pending: Promise<void>[] = []
for (let i = 0; i < count; i++) {
  pending.push(tunnel(i))
  await Bun.sleep(1000 / perSecond)
}
await Promise.all(pending)
console.log(`opened=${opened} limit=${limit} other=${other} first_limit=${firstLimit}`)
await Bun.sleep(2000)
for (const socket of sockets) socket.destroy()
console.log(`closed_at=${Date.now()}`)
