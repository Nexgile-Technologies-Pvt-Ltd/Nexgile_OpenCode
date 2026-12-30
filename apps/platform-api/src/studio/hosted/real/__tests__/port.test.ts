/** The port that stays open while the listener behind it changes, and what it hears about a person before their first byte (RDY-6). */
import { afterEach, describe, expect, test } from 'bun:test'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { readProxyLine, StayingPort } from '../port.ts'

const open: Array<() => unknown> = []
afterEach(async () => {
  for (const close of open.splice(0).reverse()) await close()
})

const V2 = '0d0a0d0a000d0a515549540a'
const v2 = (command: string, family: string, addresses: string) => Buffer.from(`${V2}${command}${family}${(addresses.length / 2).toString(16).padStart(4, '0')}${addresses}`, 'hex')
const FOUR = v2('21', '11', 'cb007107' + 'c0000201' + 'd431' + '01bb')

describe('what stands before the first byte', () => {
  test('is read in both versions, for both kinds of address', () => {
    const v1 = 'PROXY TCP4 203.0.113.7 192.0.2.1 54321 443\r\n'
    expect(readProxyLine(Buffer.from(`${v1}hello`))).toEqual({ length: v1.length, ip: '203.0.113.7' })
    const six = 'PROXY TCP6 2001:db8::7 2001:db8::1 54321 443\r\n'
    expect(readProxyLine(Buffer.from(six))).toEqual({ length: six.length, ip: '2001:db8::7' })
    expect(readProxyLine(Buffer.concat([FOUR, Buffer.from('hello')]))).toEqual({ length: 28, ip: '203.0.113.7' })
    expect(readProxyLine(v2('21', '21', '20010db8000000000000000000000007' + '20010db8000000000000000000000001' + 'd431' + '01bb'))).toEqual({ length: 52, ip: '2001:db8:0:0:0:0:0:7' })
    // more than the address stands in it: what follows starts behind that
    expect(readProxyLine(v2('21', '11', 'cb007107' + 'c0000201' + 'd431' + '01bb' + '0300040a0b0c0d'))).toEqual({ length: 35, ip: '203.0.113.7' })
  })

  test('without an address when there is none: a look whether we are there, and a way that has none', () => {
    expect(readProxyLine(v2('20', '00', ''))).toEqual({ length: 16, ip: null })
    expect(readProxyLine(v2('21', '31', '00'.repeat(216)))).toEqual({ length: 232, ip: null })
    expect(readProxyLine(Buffer.from('PROXY UNKNOWN\r\n'))).toEqual({ length: 15, ip: null })
  })

  test('is waited for while it comes in pieces', () => {
    const v1 = Buffer.from('PROXY TCP4 203.0.113.7 192.0.2.1 54321 443\r\n')
    for (const all of [v1, FOUR]) for (let end = 0; end < all.length; end++) expect(readProxyLine(all.subarray(0, end))).toBeNull()
  })

  test('is wrong when it is anything else', () => {
    // the first bytes of TLS, a request, another version, another command, one that never ends, one that is too long
    for (const wrong of [Buffer.from('160301020001', 'hex'), Buffer.from('GET / HTTP/1.1\r\n'), v2('11', '11', '00'.repeat(12)), v2('22', '11', '00'.repeat(12)), Buffer.from(`PROXY TCP4 ${'1'.repeat(200)}`), Buffer.from(`${V2}2111ffff`, 'hex'), Buffer.from('PROXY TCP4 somebody 192.0.2.1 1 2\r\n')]) expect(readProxyLine(wrong)).toBe('wrong')
  })
})

/** A listener that answers the first bytes with its name and who asks, and gives back what it hears. */
async function listener(name: string, who: () => StayingPort): Promise<{ port: number; server: Server }> {
  const server = createServer((socket: Socket) => {
    socket.on('error', () => undefined)
    socket.once('data', () => socket.write(`${name} ${who().personAt(socket.remotePort!) ?? 'unknown'}\n`))
    socket.on('data', (part) => socket.write(part))
    socket.on('end', () => socket.end())
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  open.push(() => server.close())
  return { port: (server.address() as { port: number }).port, server }
}

/** What comes back until the other side ends, or until `length` bytes are there. */
const say = (port: number, parts: Array<string | Uint8Array>, isKept = false) =>
  new Promise<string>((resolve) => {
    let heard = ''
    const socket = connect({ port, host: '127.0.0.1' }, async () => {
      for (const part of parts) {
        socket.write(part)
        await Bun.sleep(5)
      }
      if (!isKept) socket.end()
    })
    socket.on('data', (part) => (heard += part.toString()))
    socket.on('error', () => undefined)
    socket.on('close', () => resolve(heard))
  })

describe('the port', () => {
  test('stays open while another listener takes over, and nobody is cut', async () => {
    const port = new StayingPort({ port: 0, host: '127.0.0.1', isTold: false })
    open.push(() => port.stop(true))
    let now = await listener('0', () => port)
    await port.lead(now.port)
    const at = port.port!
    const heard: string[] = []
    let isOver = false
    const busy = Array.from({ length: 16 }, async () => {
      while (!isOver) heard.push(await say(at, ['hello']))
    })
    for (let round = 1; round <= 20; round++) {
      const next = await listener(String(round), () => port)
      await port.lead(next.port)
      const last = now
      now = next
      await Bun.sleep(100)
      last.server.close()
    }
    isOver = true
    await Promise.all(busy)
    expect(port.port).toBe(at)
    expect(heard.length).toBeGreaterThan(500)
    expect(heard.filter((one) => !/^\d+ 127\.0\.0\.1\nhello$/.test(one))).toEqual([])
    expect(new Set(heard.map((one) => one.split(' ')[0])).size).toBeGreaterThan(15)
  }, 30_000)

  test('passes on much, and whole, to one who reads slowly', async () => {
    const port = new StayingPort({ port: 0, host: '127.0.0.1', isTold: false })
    open.push(() => port.stop(true))
    await port.lead((await listener('one', () => port)).port)
    const much = 'x'.repeat(8 * 1024 * 1024)
    const back = await say(port.port!, [much])
    expect(back.length).toBe(much.length + 'one 127.0.0.1\n'.length)
  }, 30_000)

  test('takes the address that it is told, and nobody who does not say one', async () => {
    const port = new StayingPort({ port: 0, host: '127.0.0.1', isTold: true })
    open.push(() => port.stop(true))
    await port.lead((await listener('one', () => port)).port)
    expect(await say(port.port!, [FOUR, 'hello'])).toBe('one 203.0.113.7\nhello')
    // in one piece, and in very small ones
    expect(await say(port.port!, [Buffer.concat([FOUR, Buffer.from('hello')])])).toBe('one 203.0.113.7\nhello')
    expect(await say(port.port!, [...FOUR].map((one) => Uint8Array.of(one)).concat(Buffer.from('hello')))).toBe('one 203.0.113.7\nhello')
    expect(await say(port.port!, ['GET / HTTP/1.1\r\n\r\n'], true)).toBe('')
  })

  test('ends for new people at once, and for all when it has to', async () => {
    const port = new StayingPort({ port: 0, host: '127.0.0.1', isTold: false })
    await port.lead((await listener('one', () => port)).port)
    const at = port.port!
    const stays = say(at, ['hello'], true)
    await Bun.sleep(100)
    await port.stop(false)
    expect([port.port, await say(at, ['hello'])]).toEqual([null, ''])
    // opened again at the same place, with the ones of before still there
    const again = new StayingPort({ port: at, host: '127.0.0.1', isTold: false })
    open.push(() => again.stop(true))
    await again.lead((await listener('two', () => again)).port)
    expect(await say(at, ['hello'])).toBe('two 127.0.0.1\nhello')
    await port.lead((await listener('three', () => port)).port).catch(() => undefined)
    await port.stop(true)
    expect(await Promise.race([stays, Bun.sleep(2_000).then(() => 'still there')])).toBe('one 127.0.0.1\nhello')
  })
})
