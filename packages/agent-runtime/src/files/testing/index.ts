/**
 * Programs for viruses that tests start: one that speaks as ClamAV does, and one that speaks ICAP. Both read what they get as strictly as the
 * protocols say it, and find the harmless test file that all such programs know (https://www.eicar.org/download-anti-malware-testfile/).
 */
import { createServer, type Socket } from 'node:net'

/** In parts: with the whole of it in here, a program for viruses would take this file away from whoever has the repository. */
export const TEST_VIRUS = Buffer.from(['X5O!P%@AP[4\\PZX54(P^)7CC)7}$', 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE', '!$H+H*'].join(''))
const hasVirus = (bytes: Buffer): boolean => bytes.includes(TEST_VIRUS)

export interface TestScanner {
  /** Such as `tcp://127.0.0.1:39127`, as the settings of an area name it. */
  address: string
  /** Every file it was asked about, as it arrived. */
  seen: Buffer[]
  /** What it did not understand. A test looks that this stays empty. */
  wrong: string[]
  /** Its answer from now on, whatever comes. `silence`: none at all. Null: what it finds. */
  says: string | null
  close(): Promise<void>
}

interface Incoming {
  take(count: number): Promise<Buffer>
  /** Without the end. */
  until(end: string): Promise<string>
}

function incoming(socket: Socket): Incoming {
  const pieces = socket[Symbol.asyncIterator]() as AsyncIterator<Buffer>
  let rest: Buffer = Buffer.alloc(0)
  const more = async () => {
    const next = await pieces.next()
    if (next.done) throw new Error('The connection was over in the middle of a question.')
    rest = Buffer.concat([rest, next.value])
  }
  const take = async (count: number) => {
    while (rest.length < count) await more()
    const taken = rest.subarray(0, count)
    rest = rest.subarray(count)
    return taken
  }
  return {
    take,
    async until(end) {
      while (!rest.includes(end)) await more()
      const text = await take(rest.indexOf(end))
      await take(end.length)
      return text.toString('latin1')
    },
  }
}

/** `answer` reads one question and says what to answer. */
async function serve(answer: (from: Incoming, scanner: TestScanner) => Promise<string>, nameOf: (port: number) => string, path?: string): Promise<TestScanner> {
  const open = new Set<Socket>()
  const server = createServer((socket) => {
    open.add(socket)
    socket.on('error', () => {})
    socket.on('close', () => open.delete(socket))
    void (async () => {
      try {
        const words = await answer(incoming(socket), scanner)
        if (scanner.says !== 'silence') socket.end(words, 'latin1')
      } catch (error) {
        if (!socket.destroyed) scanner.wrong.push(String(error))
        socket.destroy()
      }
    })()
  })
  const scanner: TestScanner = {
    address: '',
    seen: [],
    wrong: [],
    says: null,
    close: () => new Promise((resolve) => {
      server.close(() => resolve())
      for (const socket of open) socket.destroy()
    }),
  }
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    if (path === undefined) server.listen(0, '127.0.0.1', resolve)
    else server.listen(path, resolve)
  })
  const at = server.address()
  scanner.address = nameOf(typeof at === 'object' && at ? at.port : 0)
  return scanner
}

/** Speaks as ClamAV does. With `path`, over a socket of this machine. */
export const testClamd = (path?: string): Promise<TestScanner> =>
  serve(async (from, scanner) => {
    const command = await from.until('\0')
    if (command === 'zPING') return scanner.says ?? 'PONG\0'
    if (command !== 'zINSTREAM') throw new Error(`Another command: ${command}`)
    const chunks: Buffer[] = []
    for (;;) {
      const size = (await from.take(4)).readUInt32BE()
      if (size === 0) break
      chunks.push(await from.take(size))
    }
    const file = Buffer.concat(chunks)
    scanner.seen.push(file)
    return scanner.says ?? (hasVirus(file) ? 'stream: Eicar-Test-Signature FOUND\0' : 'stream: OK\0')
  }, (port) => (path === undefined ? `tcp://127.0.0.1:${port}` : `unix://${path}`), path)

/** Speaks ICAP (RFC 3507) and has one service, `/avscan`. */
export const testIcap = (): Promise<TestScanner> =>
  serve(async (from, scanner) => {
    const [first, ...lines] = (await from.until('\r\n\r\n')).split('\r\n')
    const headers = new Map(lines.map((line) => [line.slice(0, line.indexOf(':')).toLowerCase(), line.slice(line.indexOf(':') + 1).trim()]))
    const [, method, service] = /^(\w+) icap:\/\/127\.0\.0\.1:\d+(\/\S*) ICAP\/1\.0$/.exec(first!) ?? []
    if (!method || !headers.get('host')) throw new Error(`Not a question of ICAP: ${first}`)
    if (service !== '/avscan') return 'ICAP/1.0 404 ICAP Service not found\r\n\r\n'
    if (method === 'OPTIONS') {
      if (headers.get('encapsulated') !== 'null-body=0') throw new Error('An OPTIONS that does not say that it has no body.')
      return scanner.says ?? 'ICAP/1.0 200 OK\r\nMethods: RESPMOD, REQMOD\r\nISTag: "test"\r\nAllow: 204\r\nEncapsulated: null-body=0\r\n\r\n'
    }
    if (method !== 'RESPMOD') throw new Error(`Another method: ${method}`)
    const [, web, body] = /^req-hdr=0, res-hdr=(\d+), res-body=(\d+)$/.exec(headers.get('encapsulated') ?? '') ?? []
    if (body === undefined) throw new Error(`Parts that do not fit: ${headers.get('encapsulated')}`)
    const asked = (await from.take(Number(web))).toString('latin1')
    const given = (await from.take(Number(body) - Number(web))).toString('latin1')
    if (!/^GET \S+ HTTP\/1\.1\r\n(?:.+\r\n)*\r\n$/.test(asked) || !/^HTTP\/1\.1 200 OK\r\n(?:.+\r\n)*\r\n$/.test(given)) throw new Error('A web question or answer inside that is none.')
    const chunks: Buffer[] = []
    for (;;) {
      const size = Number.parseInt(await from.until('\r\n'), 16)
      if (size === 0) break
      chunks.push(await from.take(size))
      if ((await from.take(2)).toString('latin1') !== '\r\n') throw new Error('A chunk that does not end where it says.')
    }
    await from.take(2)
    const file = Buffer.concat(chunks)
    if (Number(/^Content-Length: (\d+)$/im.exec(given)?.[1]) !== file.length) throw new Error('Another size than the one that it said.')
    scanner.seen.push(file)
    if (scanner.says !== null) return scanner.says
    if (!hasVirus(file)) return 'ICAP/1.0 204 No modifications needed\r\nISTag: "test"\r\nEncapsulated: null-body=0\r\n\r\n'
    const [head, page] = ['HTTP/1.1 403 Forbidden\r\nContent-Type: text/html\r\n\r\n', '<h1>Blocked</h1>']
    return `ICAP/1.0 200 OK\r\nISTag: "test"\r\nX-Infection-Found: Type=0; Resolution=2; Threat=Eicar-Test-Signature;\r\nEncapsulated: res-hdr=0, res-body=${head.length}\r\n\r\n${head}${page.length.toString(16)}\r\n${page}\r\n0\r\n\r\n`
  }, (port) => `icap://127.0.0.1:${port}/avscan`)

export { largeArchive, largeCsv, largeDocument, largeEmail, largePdf, largeSlides, largeWorkbook, MB, noise, writeLarge } from './large-files.ts'
