/**
 * Stands in for `nexgile-engine machine` in the tests: it takes the settings, says that it is ready, and does on its API's
 * socket what a request asks for: `/ports/8080,5432`, `/usage/<containers>`, `/die/<reason>`, `/killed`, `/hold`; anything else is
 * answered with the settings. What `behave` in the disk's folder says happens at its start: `fail <reason>` or `slow`.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'

const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]()
const settings = JSON.parse((await lines.next()).value as string) as { disk: string; sockets: string; ports: string }
const say = (told: object) => { process.stdout.write(`${JSON.stringify(told)}\n`) }
const folder = dirname(settings.disk)
const behave = existsSync(join(folder, 'behave')) ? readFileSync(join(folder, 'behave'), 'utf8') : ''
writeFileSync(join(folder, 'starts'), `${readFileSync(join(folder, 'starts'), { encoding: 'utf8', flag: 'a+' })}x`)
if (behave.startsWith('fail ')) {
  say({ event: 'failed', failed: behave.slice(5) })
  process.exit(1)
}
if (!existsSync(settings.disk)) writeFileSync(settings.disk, 'x'.repeat(8192))
if (behave === 'slow') await Bun.sleep(500)
writeFileSync(join(settings.ports, 'ports.sock'), '')
rmSync(join(settings.sockets, 'api.sock'), { force: true })

createServer({ allowHalfOpen: true }, (socket) => {
  socket.on('error', () => undefined)
  socket.on('end', () => socket.end())
  socket.once('data', (chunk) => {
    const path = decodeURIComponent(chunk.toString().split(' ')[1] ?? '')
    const [, what, given = ''] = /^\/(\w+)\/?([^]*)$/.exec(path) ?? []
    if (what === 'hold') return
    if (what === 'ports') {
      const ports = given.split(',').filter(Boolean).map(Number)
      for (const port of ports) writeFileSync(join(settings.ports, String(port)), '')
      say({ event: 'ports', ports })
    }
    if (what === 'usage') say({ event: 'usage', usage: { containers: Number(given), diskUsed: 1, diskTotal: 2, memoryUsed: 300, memoryTotal: 400 } })
    if (what === 'killed') process.kill(process.pid, 'SIGKILL')
    if (what === 'die') {
      say({ event: 'failed', failed: given })
      process.exit(3)
    }
    const body = JSON.stringify({ settings, args: process.argv.slice(2) })
    socket.end(`HTTP/1.1 200 OK\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`)
  })
}).listen(join(settings.sockets, 'api.sock'), () => say({ event: 'ready', ms: 12 }))

for await (const line of lines) {
  if ((JSON.parse(line) as { stop?: number }).stop !== undefined) {
    writeFileSync(join(folder, 'stopped'), 'as asked')
    process.exit(0)
  }
}
