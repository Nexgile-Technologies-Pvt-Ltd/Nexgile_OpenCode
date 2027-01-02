/** The address of the database leads to a pooler: the service ends at its start and says so, and not that it reaches nobody. */
import { afterAll, expect, test } from 'bun:test'
import { createServer, type Socket } from 'node:net'
import type { AddressInfo } from 'node:net'
import { baseEnv, spawnPlatform } from './helpers/process.ts'

/** What PgBouncer 1.22 answers to a setting that it does not know, before it has asked for a password. */
const refusal = (): Buffer => {
  const words = Buffer.from('SFATAL\0C08P01\0Munsupported startup parameter: bytea_output\0\0')
  const head = Buffer.alloc(5)
  head.write('E')
  head.writeInt32BE(words.length + 4, 1)
  return Buffer.concat([head, words])
}
const open = new Set<Socket>()
const pooler = createServer((socket) => {
  open.add(socket)
  socket.on('error', () => {}).once('data', () => socket.end(refusal()))
})
await new Promise<void>((done) => pooler.listen(0, '127.0.0.1', done))
afterAll(() => {
  for (const socket of open) socket.destroy()
  pooler.close()
})

test('the service names the pooler, and no part of the address', async () => {
  const url = `postgres://studio:made-up-word@127.0.0.1:${(pooler.address() as AddressInfo).port}/studio`
  const p = spawnPlatform(['bun', 'run', 'start'], { env: { ...baseEnv(), DATABASE_URL: url } })
  const timer = setTimeout(() => p.kill('SIGKILL'), 80_000)
  expect(await p.exited).toBe(1)
  clearTimeout(timer)
  const fatal = p.entries().find((entry) => entry.level === 'fatal')
  expect(fatal).toMatchObject({ event: 'database_behind_pooler', msg: expect.stringContaining('Give the address of the PostgreSQL server itself') })
  expect(p.lines.join('\n')).not.toMatch(/made-up-word|studio@|127\.0\.0\.1:\d+\/studio/)
}, 90_000)
