import { connect as connectTls } from 'node:tls'
import { Duplex } from 'node:stream'
import { describe, expect, test } from 'bun:test'
import { helloOf } from '../hello.ts'

/** The first words of a real client of TLS, as they go over the line. */
async function helloFor(servername: string | undefined): Promise<Buffer> {
  const { promise, resolve } = Promise.withResolvers<Buffer>()
  const line = new Duplex({ read() {}, write(piece: Buffer, _encoding, done) { resolve(piece); done() } })
  const socket = connectTls({ socket: line, ...(servername !== undefined && { servername }) } as never)
  socket.on('error', () => {})
  const hello = await promise
  socket.destroy()
  return hello
}

const two = (value: number) => Buffer.from([value >> 8, value & 255])
const withSize = (bytes: Buffer) => Buffer.concat([two(bytes.length), bytes])
/** One that is put together by hand, with these extensions. */
function made(extensions: Array<[number, Buffer]>, { records = 1, tail = Buffer.alloc(0) } = {}): Buffer {
  const all = Buffer.concat(extensions.map(([kind, body]) => Buffer.concat([two(kind), withSize(body)])))
  const body = Buffer.concat([two(0x0303), Buffer.alloc(32, 7), Buffer.from([0]), withSize(two(0x1301)), Buffer.from([1, 0]), withSize(all)])
  const shake = Buffer.concat([Buffer.from([1, 0]), two(body.length), body])
  const size = Math.ceil(shake.length / records)
  return Buffer.concat([...Array.from({ length: records }, (_, at) => Buffer.concat([Buffer.from([22, 3, 1]), withSize(shake.subarray(at * size, (at + 1) * size))])), tail])
}
const named = (host: string, kind = 0): [number, Buffer] => [0, withSize(Buffer.concat([Buffer.from([kind]), withSize(Buffer.from(host))]))]

describe('the first words of an encrypted line', () => {
  test('name the host, in as many pieces as they come', async () => {
    const hello = await helloFor('registry.example.com')
    expect(helloOf(hello)).toEqual({ is: 'named', host: 'registry.example.com' })
    for (const at of [0, 1, 4, 5, 6, 40, 100, hello.length - 1]) expect([at, helloOf(hello.subarray(0, at)).is]).toEqual([at, 'more'])
    expect(helloOf(made([named('A.Example.COM')]))).toEqual({ is: 'named', host: 'a.example.com' })
    expect(helloOf(made([named('a.example.com')], { records: 4 }))).toEqual({ is: 'named', host: 'a.example.com' })
    expect(helloOf(made([named('a.example.com')], { tail: Buffer.from('more') }))).toEqual({ is: 'named', host: 'a.example.com' })
  })

  test('a line that says no name, hides it, or is no such line', async () => {
    expect(helloOf(made([]))).toEqual({ is: 'none' })
    expect(helloOf(made([[43, Buffer.from([2, 3, 4])]]))).toEqual({ is: 'none' })
    expect(helloOf(made([named('a.example.com'), [0xfe0d, Buffer.from([0, 1, 2])]]))).toEqual({ is: 'hidden' })
    for (const text of ['GET / HTTP/1.1\r\nHost: a.example.com\r\n\r\n', 'SSH-2.0-OpenSSH_9.6\r\n', '\x16\x05\x01\x00\x05hello', '\0\0\0\0\0\0']) expect([text, helloOf(Buffer.from(text, 'latin1')).is]).toEqual([text, 'other'])
  })

  test('nothing that lies about its lengths is a name', () => {
    const sound = made([named('a.example.com')])
    for (let at = 5; at < sound.length; at++) {
      for (const value of [0, 1, 127, 255]) {
        const broken = Buffer.from(sound)
        broken[at] = value
        const found = helloOf(broken)
        // a letter of the name may be another one, and then it is another name. Nothing here throws
        if (found.is === 'named') expect(found.host.length).toBeGreaterThan(0)
      }
    }
    expect(helloOf(made([[0, Buffer.from([0, 200, 0, 0, 3, 97])]])).is).toBe('other')
    expect(helloOf(made([named('a.example.com'), named('b.example.com')])).is).toBe('other')
    expect(helloOf(made([named('a.example.com', 9)])).is).toBe('other')
    // one that never ends is not waited for
    expect(helloOf(Buffer.concat(Array.from({ length: 9 }, () => Buffer.concat([Buffer.from([22, 3, 1, 0x10, 0]), Buffer.alloc(4096, 1)])))).is).toBe('other')
  })
})
