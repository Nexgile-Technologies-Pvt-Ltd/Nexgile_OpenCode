/** Asking a program for viruses about a file: over the protocol of ClamAV, and over ICAP. Whatever it says, only a clear "clean" is one. */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TEST_VIRUS, type TestScanner, testClamd, testIcap } from '../../testing/index.ts'
import { Clamd, type Finding, Icap, scannerAddressProblem, scannerAt, ScannerAway } from '../index.ts'

const folder = mkdtempSync(join(tmpdir(), 'viruses-'))
const servers: Array<{ close(): unknown }> = []
afterAll(async () => {
  for (const server of servers) await server.close()
  rmSync(folder, { recursive: true })
})
const kept = async (scanner: Promise<TestScanner>) => {
  servers.push(await scanner)
  return scanner
}

const words = (text: string) => new TextEncoder().encode(text)
async function* inPieces(bytes: Uint8Array, size: number) {
  for (let at = 0; at < bytes.length; at += size) yield bytes.subarray(at, at + size)
}
const file = (bytes: Uint8Array, piece = 1_000_000) => ({ name: 'file-1', size: bytes.length, bytes: inPieces(bytes, piece) })
const noise = (size: number) => {
  const bytes = new Uint8Array(size)
  for (let at = 0, one = 7; at < size; at++) bytes[at] = one = (one * 73 + 41) % 251
  return bytes
}
const withVirusAt = (size: number, at: number) => {
  const bytes = noise(size)
  bytes.set(TEST_VIRUS, at)
  return bytes
}
const QUICK = { connectMs: 300, quietMs: 300 }

/** A server that does one thing with every connection, for what no honest program does. */
async function rough(does: (socket: Socket) => void): Promise<number> {
  const open = new Set<Socket>()
  const server: Server = createServer((socket) => {
    open.add(socket)
    socket.on('error', () => {})
    does(socket)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  servers.push({
    close: () => {
      for (const socket of open) socket.destroy()
      server.close()
    },
  })
  return (server.address() as { port: number }).port
}
/** Answers with these words after the first piece of the question, and reads on. */
const saying = (answer: string, end = true) => rough((socket) => {
  socket.once('data', () => {
    socket.write(answer, 'latin1')
    if (end) socket.end()
  })
  socket.resume()
})
const problem = (promise: Promise<unknown>) => promise.then(() => 'no problem', (error: Error) => `${error.name}: ${error.message}`)

for (const [what, start] of [['ClamAV over the network', () => testClamd()], ['ClamAV over a socket of this machine', () => testClamd(join(folder, `clamd-${servers.length}.sock`))], ['ICAP', testIcap]] as const) {
  // there is none on Windows: a program for viruses answers there over the network
  describe.skipIf(process.platform === 'win32' && what.includes('a socket'))(what, () => {
    const at = (address: string) => scannerAt(address.startsWith('icap') ? 'icap' : 'clamd', address)

    test('a clean file is clean, and arrives there as it is, whatever its size and its pieces', async () => {
      const scanner = await kept(start())
      const files = [noise(1), noise(4_095), noise(3_300_000)]
      expect(await Promise.all([at(scanner.address).look(file(files[0]!)), at(scanner.address).look(file(files[1]!, 1)), at(scanner.address).look(file(files[2]!, 999_999))])).toEqual([{ kind: 'clean' }, { kind: 'clean' }, { kind: 'clean' }])
      expect(scanner.wrong).toEqual([])
      const seen = scanner.seen.sort((one, other) => one.length - other.length)
      expect(seen.map((bytes, index) => Buffer.compare(bytes, files[index]!))).toEqual([0, 0, 0])
    })

    test('a virus is found with its name at the front, at the end, and across two pieces', async () => {
      const scanner = await kept(start())
      for (const bytes of [withVirusAt(1_000, 0), withVirusAt(2_500_000, 2_500_000 - TEST_VIRUS.length), withVirusAt(2_500_000, 999_970), TEST_VIRUS]) {
        expect(await at(scanner.address).look(file(bytes))).toEqual({ kind: 'found', virus: 'Eicar-Test-Signature' })
      }
    })

    test('an empty piece is no end of the file', async () => {
      const scanner = await kept(start())
      const bytes = withVirusAt(200, 100)
      async function* pieces() {
        yield bytes.subarray(0, 50)
        yield new Uint8Array(0)
        yield bytes.subarray(50)
      }
      expect(await at(scanner.address).look({ name: 'file-1', size: bytes.length, bytes: pieces() })).toEqual({ kind: 'found', virus: 'Eicar-Test-Signature' })
      expect(scanner.wrong).toEqual([])
    })

    test('a check says whether it answers', async () => {
      const scanner = await kept(start())
      await at(scanner.address).check()
      await scanner.close()
      expect(await problem(at(scanner.address).check())).toStartWith('ScannerAway: It cannot be reached (')
      expect(await problem(at(scanner.address).look(file(noise(10))))).toStartWith('ScannerAway: It cannot be reached (')
    })

    test('a problem with reading the file is not one of the program, and a cancel ends at once', async () => {
      const scanner = await kept(start())
      async function* broken() {
        yield noise(10)
        throw new Error('The object store is away.')
      }
      expect(await problem(at(scanner.address).look({ name: 'file-1', size: 20, bytes: broken() }))).toBe('Error: The object store is away.')
      scanner.says = 'silence'
      const stop = new AbortController()
      const look = problem(at(scanner.address).look(file(noise(10)), stop.signal))
      setTimeout(() => stop.abort(new Error('canceled')), 30)
      expect(await look).toBe('Error: canceled')
      expect(await problem(at(scanner.address).look(file(noise(10)), stop.signal))).toBe('Error: canceled')
    })
  })
}

describe('nobody takes silence or nonsense for "clean"', () => {
  test('it takes the connection and says nothing', async () => {
    const port = await rough((socket) => socket.resume())
    for (const scanner of [new Clamd({ host: '127.0.0.1', port }, QUICK), new Icap(`icap://127.0.0.1:${port}/avscan`, QUICK)]) {
      expect(await problem(scanner.look(file(noise(100))))).toBe('ScannerAway: It said nothing for 0 seconds.')
      expect(await problem(scanner.check())).toBe('ScannerAway: It said nothing for 0 seconds.')
    }
  })

  test('it closes the connection in the middle', async () => {
    const port = await rough((socket) => socket.once('data', () => socket.destroy()))
    for (const scanner of [new Clamd({ host: '127.0.0.1', port }, QUICK), new Icap(`icap://127.0.0.1:${port}/avscan`, QUICK)]) {
      expect(await problem(scanner.look(file(noise(5_000_000))))).toStartWith('ScannerAway: ')
    }
  })

  test.each([
    ['another word', 'stream: OKAY\0', 'It answered: stream: OKAY'],
    ['OK for something else', 'OK\0', 'It answered: OK'],
    ['an error of its own', 'stream: lstat() failed: No such file or directory. ERROR\0', 'It answered: stream: lstat() failed: No such file or directory. ERROR'],
    ['no end of the answer', 'stream: OK', 'It closed the connection without an answer.'],
    ['an answer without an end', 'x'.repeat(20_000), 'It says something that is no answer of ClamAV.'],
    ['signs that nobody sees', 'stre\nam\x07: OK\0', 'It answered: stre am : OK'],
  ])('ClamAV says %s', async (_what, answer, why) => {
    const port = await saying(answer)
    expect(await problem(new Clamd({ host: '127.0.0.1', port }, QUICK).look(file(noise(100))))).toBe(`ScannerAway: ${why}`)
  })

  test.each(['Heuristics.Limits.Exceeded.MaxFileSize', 'Heuristics.Limits.Exceeded.MaxScanSize', 'Heuristics.Limits.Exceeded.MaxScanTime', 'Heuristics.Limits.Exceeded'])('ClamAV has not looked at all of a file (%s): it is no virus, and not taken', async (said) => {
    const port = await saying(`stream: ${said} FOUND\0`)
    expect(await new Clamd({ host: '127.0.0.1', port }).look(file(noise(100)))).toEqual({ kind: 'refused', reason: expect.stringContaining('MaxFileSize') })
  })

  test('ClamAV closes a file that is larger than its settings allow, while it still arrives', async () => {
    const port = await saying('INSTREAM size limit exceeded. ERROR\0')
    expect(await new Clamd({ host: '127.0.0.1', port }).look(file(noise(8_000_000)))).toEqual({ kind: 'refused', reason: expect.stringContaining('StreamMaxLength') })
  })

  test.each([
    ['no answer of ICAP', 'HTTP/1.1 200 OK\r\n\r\n', 'It says something that is no answer of ICAP.'],
    ['a head without an end', 'ICAP/1.0 200 OK\r\n'.padEnd(80_000, 'x'), 'It says something that is no answer of ICAP.'],
    ['half a head', 'ICAP/1.0 204 No', 'It closed the connection without an answer.'],
    ['a chunk of no size', 'ICAP/1.0 200 OK\r\nEncapsulated: res-body=0\r\n\r\nzz\r\n', 'It says something that is no answer of ICAP.'],
    ['a chunk that is longer than it says', 'ICAP/1.0 200 OK\r\nEncapsulated: res-body=0\r\n\r\n2\r\nabcd\r\n0\r\n\r\n', 'It says something that is no answer of ICAP.'],
    ['404', 'ICAP/1.0 404 Not Found\r\n\r\n', 'It has no such service. Look at the last part of its address.'],
    ['500', 'ICAP/1.0 500 Server Error\r\n\r\n', 'It answered with the number 500.'],
    ['400 with a page', 'ICAP/1.0 400 Bad\r\nEncapsulated: null-body=0\r\n\r\n', 'It answered with the number 400.'],
  ])('ICAP says %s', async (_what, answer, why) => {
    const port = await saying(answer)
    expect(await problem(new Icap(`icap://127.0.0.1:${port}/avscan`, QUICK).look(file(noise(100))))).toBe(`ScannerAway: ${why}`)
  })

  test('ICAP says "no change" before it has the whole file: it did not look at it', async () => {
    const port = await rough((socket) => {
      socket.once('data', () => {
        socket.pause()
        socket.write('ICAP/1.0 204 No Content\r\n\r\n')
      })
    })
    expect(await new Icap(`icap://127.0.0.1:${port}/avscan`).look(file(noise(30_000_000)))).toEqual({ kind: 'refused', reason: expect.stringContaining('before it had read all of it') })
  })
})

describe('the ways in which programs say over ICAP that they found something', () => {
  const bytes = words('A letter.')
  const web = (status: string) => `HTTP/1.1 ${status}\r\nContent-Type: text/plain\r\n\r\n`
  const back = (headers: string, head: string, body: string) =>
    `ICAP/1.0 200 OK\r\n${headers}Encapsulated: res-hdr=0, res-body=${head.length}\r\n\r\n${head}${body.length.toString(16)}\r\n${body}\r\n0\r\n\r\n`
  const clean: Finding = { kind: 'clean' }
  const found = (virus: string): Finding => ({ kind: 'found', virus })

  test.each([
    ['the same file comes back', back('', web('200 OK'), 'A letter.'), clean],
    ['the same file comes back in two chunks with a note', `ICAP/1.0 200 OK\r\nEncapsulated: res-hdr=0, res-body=${web('200 OK').length}\r\n\r\n${web('200 OK')}4;note=1\r\nA le\r\n5\r\ntter.\r\n0\r\n\r\n`, clean],
    ['another file comes back', back('', web('200 OK'), 'A lettre.'), found('It gave back something else than the file.')],
    ['a page comes back', back('', web('403 Forbidden'), 'Blocked'), found('It gave back something else than the file.')],
    ['a page with the words of the file comes back', back('', web('403 Forbidden'), 'A letter.'), found('It gave back something else than the file.')],
    ['only a head comes back', `ICAP/1.0 200 OK\r\nEncapsulated: res-hdr=0, null-body=${web('403 Forbidden').length}\r\n\r\n${web('403 Forbidden')}`, found('It gave back something else than the file.')],
    ['X-Infection-Found', back('X-Infection-Found: Type=0; Resolution=2; Threat=W97M.Thing;\r\n', web('403 Forbidden'), 'Blocked'), found('W97M.Thing')],
    ['X-Infection-Found without a name', back('X-Infection-Found: yes\r\n', web('200 OK'), 'A letter.'), found('yes')],
    ['X-Virus-ID', back('x-virus-id: Trojan.Other\r\n', web('200 OK'), 'A letter.'), found('Trojan.Other')],
    ['X-Virus-ID that says there is none', back('X-Virus-ID: no threats\r\n', web('200 OK'), 'A letter.'), clean],
    ['a virus with "no change"', 'ICAP/1.0 204 No Content\r\nX-Virus-ID: Trojan.Other\r\n\r\n', found('Trojan.Other')],
    ['X-Violations-Found', back('X-Violations-Found: 1\r\n', web('200 OK'), 'A letter.'), found('1')],
    ['X-Violations-Found: 0', back('X-Violations-Found: 0\r\n', web('200 OK'), 'A letter.'), clean],
  ])('%s', async (_what, answer, finding) => {
    const scanner = await kept(testIcap())
    scanner.says = answer
    expect(await new Icap(scanner.address).look(file(bytes))).toEqual(finding)
    // and the same when every byte comes alone
    const port = await rough((socket) => {
      socket.resume()
      setTimeout(async () => {
        for (const sign of answer) {
          socket.write(sign, 'latin1')
          await new Promise((go) => setImmediate(go))
        }
      }, 20)
    })
    expect(await new Icap(`icap://127.0.0.1:${port}/avscan`).look(file(bytes))).toEqual(finding)
  })

  test('a service that takes no files says so at the check', async () => {
    const scanner = await kept(testIcap())
    scanner.says = 'ICAP/1.0 200 OK\r\nMethods: REQMOD\r\nEncapsulated: null-body=0\r\n\r\n'
    expect(await problem(new Icap(scanner.address).check())).toBe('ScannerAway: This service takes no RESPMOD, which the Runtime sends files with. Name another one.')
    expect(await problem(new Icap(scanner.address.replace('avscan', 'other')).check())).toBe('ScannerAway: It has no such service. Look at the last part of its address.')
  })
})

test('an address says what is wrong with it', () => {
  for (const address of ['tcp://clamav.example.com:3310', 'tcp://[::1]:3310', 'unix:///run/clamav/clamd.ctl']) expect(scannerAddressProblem('clamd', address)).toBeNull()
  for (const address of ['', 'clamav:3310', 'tcp://clamav.example.com', 'tcp://clamav.example.com:3310/scan', 'unix://', 'unix://host/run/clamd.ctl', 'http://clamav.example.com:3310']) expect(scannerAddressProblem('clamd', address)).toContain('tcp://')
  for (const address of ['icap://scan.example.com/avscan', 'icap://scan.example.com:1344/a/b?c=d', 'icaps://scan.example.com/avscan']) expect(scannerAddressProblem('icap', address)).toBeNull()
  for (const address of ['', 'scan.example.com', 'icap://scan.example.com', 'icap://scan.example.com/', 'icap://me:secret@scan.example.com/avscan', 'https://scan.example.com/avscan']) expect(scannerAddressProblem('icap', address)).toContain('icap://')
})
