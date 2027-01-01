import { expect, test } from 'bun:test'
import { createServer, type AddressInfo } from 'node:net'
import { whyAway } from '../database-away.ts'

test('why a database does not answer: its name, its port, or something else that is there', async () => {
  const other = createServer((socket) => socket.end('hello'))
  await new Promise<void>((done) => other.listen(0, '127.0.0.1', done))
  const { port } = other.address() as AddressInfo
  const url = `postgres://agents:hidden-word@127.0.0.1:${port}/agents`
  expect(await whyAway(url)).toEqual({ host: '127.0.0.1', port, says: 'Something answers there, and no database lets this program in: it is no PostgreSQL, or it is still starting.' })
  await new Promise((done) => other.close(done))
  expect(await whyAway(url)).toEqual({ host: '127.0.0.1', port, says: 'The machine is there, and nothing listens at this port.' })
  expect(await whyAway('postgres://agents:hidden-word@db.agents.invalid/agents')).toEqual({ host: 'db.agents.invalid', port: 5432, says: 'No machine has this name in the network of this program.' })
})

test('an address of another form, as one with two machines in it, has no answer', async () => {
  expect(await whyAway('postgres://agents:hidden-word@one:5432,two:5432/agents')).toBeNull()
  expect(await whyAway('no address')).toBeNull()
})
