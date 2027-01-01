/** Both ends of a connection between a person's computer and a workspace (CLI-4), with real sockets at the outside and the line between them in memory. */
import { afterEach, describe, expect, it } from 'bun:test'
import { createHash, randomBytes } from 'node:crypto'
import net from 'node:net'
import { Duplex } from 'node:stream'
import { TunnelPipe, type PipeEnd, type TunnelPipeOptions } from '../pipe.ts'

const servers: net.Server[] = []
afterEach(() => { for (const server of servers.splice(0)) server.close() })

/** Two sockets that are connected to each other. */
async function pair(): Promise<[net.Socket, net.Socket]> {
  const server = net.createServer({ allowHalfOpen: true })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const other = new Promise<net.Socket>((resolve) => server.once('connection', resolve))
  const mine = net.connect({ port: (server.address() as net.AddressInfo).port, host: '127.0.0.1', allowHalfOpen: true })
  await new Promise<void>((resolve) => mine.once('connect', () => resolve()))
  return [mine, await other]
}

interface World { person: net.Socket; program: net.Socket; ends: { near?: PipeEnd; far?: PipeEnd }; said: Array<string | number>; most: () => number; near: TunnelPipe; far: TunnelPipe }

/** person ⇄ near end ⇄ (the line) ⇄ far end ⇄ program. The line takes `lagMs` for each message, and keeps their order. */
async function world({ lagMs = 0, windowBytes }: { lagMs?: number; windowBytes?: number } = {}): Promise<World> {
  const [person, nearStream] = await pair()
  const [farStream, program] = await pair()
  const said: Array<string | number> = []
  const ends: World['ends'] = {}
  let underWay = 0
  let most = 0
  const to = (other: () => TunnelPipe): TunnelPipeOptions['send'] => (message) => {
    said.push(typeof message === 'string' ? message : message.length)
    if (typeof message !== 'string') most = Math.max(most, underWay += message.length)
    setTimeout(() => {
      if (typeof message !== 'string') underWay -= message.length
      other().hear(message)
    }, lagMs)
  }
  const near: TunnelPipe = new TunnelPipe({ stream: nearStream, send: to(() => far), onEnd: (why) => { ends.near = why }, ...(windowBytes && { windowBytes }) })
  const far: TunnelPipe = new TunnelPipe({ stream: farStream, send: to(() => near), onEnd: (why) => { ends.far = why }, ...(windowBytes && { windowBytes }) })
  return { person, program, ends, said, most: () => most, near, far }
}

const all = (socket: net.Socket): Promise<Buffer> => new Promise((resolve, reject) => {
  const parts: Buffer[] = []
  socket.on('data', (part: Buffer) => parts.push(part))
  socket.once('end', () => resolve(Buffer.concat(parts)))
  socket.once('error', reject)
})
const until = async (check: () => boolean, ms = 3_000): Promise<void> => {
  for (const end = Date.now() + ms; !check();) {
    if (Date.now() > end) throw new Error('It did not come to that in time')
    await Bun.sleep(5)
  }
}
const sum = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

describe('a connection over a line', () => {
  it('brings what each side says to the other one at once, a single key too', async () => {
    const { person, program, said } = await world()
    person.setNoDelay(true)
    const heard = new Promise<string>((resolve) => program.once('data', (data) => resolve(String(data))))
    person.write('a')
    expect(await heard).toBe('a')
    const answer = new Promise<string>((resolve) => person.once('data', (data) => resolve(String(data))))
    program.write('b')
    expect(await answer).toBe('b')
    // and says nothing more for it: what was taken is told by the eighth of a window
    expect(said).toEqual([1, 1])
    person.destroy()
  })

  it('brings 20 MB in both directions at once, whole, with no more than a window under way in each', async () => {
    const windowBytes = 256 * 1024
    const w = await world({ lagMs: 1, windowBytes })
    const [up, down] = [randomBytes(20 << 20), randomBytes(20 << 20)]
    const got = Promise.all([all(w.program), all(w.person)])
    w.person.end(up)
    w.program.end(down)
    const [atProgram, atPerson] = await got
    expect([sum(atProgram), sum(atPerson)]).toEqual([sum(up), sum(down)])
    expect(w.most()).toBeLessThanOrEqual(2 * windowBytes)
    await until(() => w.ends.near === 'done' && w.ends.far === 'done')
  }, 60_000)

  it('stops reading when the other side does not read, and goes on when it does', async () => {
    const windowBytes = 128 * 1024
    const w = await world({ windowBytes })
    w.program.pause()
    const bytes = randomBytes(40 << 20)
    w.person.end(bytes)
    let before = -1
    // until nothing more is sent: the window and what the two systems keep for a socket are full
    await until(() => {
      const now = w.said.length
      const isStill = now === before
      before = now
      return isStill && now > 0
    }, 10_000).catch(() => {})
    await Bun.sleep(200)
    const sent = w.said.filter((one) => typeof one === 'number').reduce((a, b) => a + b, 0)
    expect(sent).toBeLessThan(bytes.length)
    const got = all(w.program)
    w.program.resume()
    expect(sum(await got)).toBe(sum(bytes))
  }, 60_000)

  it('lets one side end and still hear the answer', async () => {
    const w = await world()
    w.program.once('end', () => w.program.end('the answer'))
    w.program.resume()
    const answer = all(w.person)
    w.person.end('the question')
    expect(String(await answer)).toBe('the answer')
    await until(() => w.ends.near === 'done' && w.ends.far === 'done')
  })

  it('still writes what came when the line closes after the last word, however slowly it is read', async () => {
    const written: Buffer[] = []
    const slow = () => new Duplex({
      read() {}, highWaterMark: 1, write(chunk: Buffer, _encoding, done) { setTimeout(() => { written.push(chunk); done() }, 20) },
    })
    const ends: string[] = []
    const last = new TunnelPipe({ stream: slow(), send: () => {}, onEnd: (why) => ends.push(why) })
    for (const word of ['one ', 'two ', 'three']) last.hear(Buffer.from(word))
    last.hear('{"t":"end"}')
    last.lineClosed()
    await until(() => ends.length > 0)
    expect([ends, String(Buffer.concat(written))]).toEqual([['done'], 'one two three'])
    // without an end it broke off
    const cut = new TunnelPipe({ stream: slow(), send: () => {}, onEnd: (why) => ends.push(why) })
    cut.hear(Buffer.from('one '))
    cut.lineClosed()
    expect(ends).toEqual(['done', 'broken'])
  })

  it('says that it is broken when a side is gone before both have ended, and the other stream closes with the line', async () => {
    const w = await world()
    w.program.on('error', () => {})
    w.person.write('half')
    await until(() => w.said.length > 0)
    w.program.resetAndDestroy()
    await until(() => w.ends.far !== undefined)
    expect(w.ends.far).toBe('broken')
    const closed = new Promise<void>((resolve) => w.person.once('close', () => resolve()))
    w.person.on('error', () => {})
    w.person.resume()
    w.near.close()
    w.person.end()
    await closed
    expect(w.ends.near).toBeUndefined()
  })

  it('ends when the other end says what it may not: more than a window, bytes after its end, more taken than was sent, or no words of ours', async () => {
    const tries: Array<(pipe: TunnelPipe) => void> = [
      (pipe) => { for (let i = 0; i < 3; i++) pipe.hear(Buffer.alloc(100 * 1024)) },
      (pipe) => { pipe.hear('{"t":"end"}'); pipe.hear(Buffer.from('more')) },
      (pipe) => { pipe.hear('{"t":"end"}'); pipe.hear('{"t":"end"}') },
      (pipe) => pipe.hear('{"t":"took","bytes":1}'),
      (pipe) => pipe.hear('{"t":"took","bytes":-1}'),
      (pipe) => pipe.hear('{"t":"open"}'),
      (pipe) => pipe.hear('nothing of ours'),
    ]
    for (const [i, attempt] of tries.entries()) {
      const [mine, other] = await pair()
      other.on('error', () => {})
      const ends: PipeEnd[] = []
      attempt(new TunnelPipe({ stream: mine, send: () => {}, onEnd: (why) => ends.push(why), windowBytes: 256 * 1024 }))
      expect([i, ends]).toEqual([i, ['protocol']])
      expect(mine.destroyed).toBe(true)
    }
  })
})
