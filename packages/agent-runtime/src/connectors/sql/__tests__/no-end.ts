/**
 * `bun no-end.ts <system> <byte>`: tries a connection to a "database" that sends this byte again and again, and says what became of it. A program of its own,
 * because what goes wrong here stands still for good or takes all the memory.
 */
import { createServer } from 'node:net'
import { SYSTEMS } from '../systems.ts'
import { testWith } from '../test-with.ts'

const [, , system, byte] = process.argv as [string, string, keyof typeof SYSTEMS, string]
const MB = 1024 * 1024
/** Enough for the memory of this program to show it, and not enough to hurt the machine. */
const MOST_MB = 400
const chunk = Buffer.alloc(MB, Number(byte))
const server = createServer((line) => {
  let sent = 0
  let isBegun = false
  const go = (): void => {
    while (line.writable && sent < MOST_MB) {
      sent++
      if (!line.write(chunk)) return void line.once('drain', go)
    }
  }
  const begin = (): void => {
    if (!isBegun) go()
    isBegun = true
  }
  line.on('error', () => {})
  line.on('data', begin)
  // here the server speaks first
  if (system === 'mysql') begin()
})
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
const before = process.memoryUsage.rss()
let most = before
setInterval(() => (most = Math.max(most, process.memoryUsage.rss())), 20)
const began = performance.now()
const around = { fetch: globalThis.fetch, now: () => new Date(), kept: new Map(), area: 'sales' }
const settings = { system, host: '127.0.0.1', port: (server.address() as { port: number }).port, database: 'orders', user: 'reads', tls: 'off' }
const { steps } = await testWith(SYSTEMS[system] as never, settings as never, { password: 'made-up' } as never, around as never)
const no = steps.find(({ state }) => state === 'no')
console.log(JSON.stringify({ code: no?.code ?? null, message: no?.message ?? null, ms: Math.round(performance.now() - began), grewMb: Math.round((most - before) / MB) }))
process.exit(0)
