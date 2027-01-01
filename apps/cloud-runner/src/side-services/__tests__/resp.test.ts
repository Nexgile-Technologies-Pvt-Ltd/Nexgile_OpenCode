/** The runner's own words with Redis (MCH-6): answers in any pieces, and the lines of a file as `redis-cli` reads them. */
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parsed, RespClient, RespError, wordsOf, written } from '../resp.ts'

const words = (line: string) => wordsOf(line)?.map(one => one.toString('latin1')) ?? null

describe('wordsOf', () => {
  test('as redis-cli reads a line', () => {
    expect(words('SET key value')).toEqual(['SET', 'key', 'value'])
    expect(words('  SET\t"a key"  \'its value\' ')).toEqual(['SET', 'a key', 'its value'])
    expect(words(String.raw`SET k "\x00\xff\n\t\"\\q"`)).toEqual(['SET', 'k', '\x00\xff\n\t"\\q'])
    expect(words(String.raw`SET k 'it\'s \n'`)).toEqual(['SET', 'k', String.raw`it's \n`])
    expect(words('SET k ""')).toEqual(['SET', 'k', ''])
    expect(wordsOf('SET k "Ü 日本"')!.at(-1)!.toString('utf8')).toBe('Ü 日本')
    expect(words('SET a"b c')).toEqual(['SET', 'a"b', 'c'])
    expect(words('')).toEqual([])
  })
  test('a quotation that does not end, or that something follows, is none', () => {
    for (const line of ['SET k "x', 'SET k \'x', 'SET k "x"y', '"\\', 'SET k \'x\\\'']) expect([line, words(line)]).toEqual([line, null])
  })
})

describe('parsed', () => {
  test('every kind of answer, whole or not at all', () => {
    const all = Buffer.from('+OK\r\n-ERR no\r\n:7\r\n$3\r\nabc\r\n$-1\r\n*2\r\n$2\r\nÜ\r\n*1\r\n:1\r\n*0\r\n')
    const replies = []
    for (let at = 0; at < all.length;) {
      const one = parsed(all, at)!
      replies.push(one.reply)
      at = one.next
    }
    expect(replies).toEqual(['OK', new RespError('ERR no'), 7, 'abc', null, ['Ü', [1]], []])
    const list = Buffer.from('*2\r\n$2\r\nab\r\n:1\r\n')
    for (let end = 0; end < list.length; end++) expect(parsed(list.subarray(0, end), 0)).toBeNull()
    expect(parsed(list, 0)).toEqual({ reply: ['ab', 1], next: list.length })
  })
  test('another protocol is no answer', () => {
    for (const text of ['HTTP/1.1 200 OK\r\n', '$x\r\n', '!\r\n']) expect(() => parsed(Buffer.from(text), 0)).toThrow('This is no answer of a Redis server.')
  })
  test('what is sent holds every byte', () => {
    expect(written(['SET', Buffer.from([0, 13, 10]), 'Ü']).equals(Buffer.concat([Buffer.from('*3\r\n$3\r\nSET\r\n$3\r\n'), Buffer.from([0, 13, 10]), Buffer.from('\r\n$2\r\nÜ\r\n')]))).toBe(true)
  })
})

describe('RespClient', () => {
  const root = mkdtempSync(join(tmpdir(), 'resp-'))
  let server: Server | null = null
  afterEach(async () => { await new Promise(resolve => (server ? server.close(resolve) : resolve(null))); server = null })
  process.on('exit', () => rmSync(root, { recursive: true, force: true }))
  const serve = (talk: (socket: Socket) => void) => new Promise<string>((resolve) => {
    const path = join(root, `${Math.random()}.sock`)
    server = createServer((socket) => { socket.on('error', () => undefined).resume(); talk(socket) }).listen(path, () => resolve(path))
  })

  test('answers come in the order of the questions, in whatever pieces', async () => {
    const client = await RespClient.connect(await serve((socket) => {
      void (async () => {
        await Bun.sleep(20)
        for (const part of ['+O', 'K\r\n-ER', 'R no\r\n$2', '\r\nab\r', '\n']) { socket.write(part); await Bun.sleep(2) }
      })()
    }))
    const [a, b, c] = [client.ask('A'), client.ask('B'), client.ask('C')]
    expect(await a).toBe('OK')
    await expect(b).rejects.toThrow('ERR no')
    expect(await c).toBe('ab')
    client.close()
    await expect(client.ask('D')).rejects.toThrow('The connection was closed.')
  })
  test('nobody waits for ever when the server goes, or says something else', async () => {
    const gone = await RespClient.connect(await serve(socket => setTimeout(() => socket.destroy(), 10)))
    await expect(gone.ask('A')).rejects.toThrow()
    await new Promise(resolve => server!.close(resolve))
    const other = await RespClient.connect(await serve(socket => socket.write('SSH-2.0\r\n')))
    await expect(other.ask('A')).rejects.toThrow('This is no answer of a Redis server.')
    await expect(RespClient.connect(join(root, 'none.sock'))).rejects.toThrow()
  })
})
