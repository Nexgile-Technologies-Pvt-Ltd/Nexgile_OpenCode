/**
 * The program `adb` of the made-up Android tools (MCH-8): the server (`adb.ts`), and the commands that builds and tests ask for: `devices`, `shell`, `install`,
 * `forward`, `reverse`.
 */
import { readFileSync } from 'node:fs'
import net from 'node:net'
import { hex, Read, serveAdb } from './adb.ts'

const PORT = 5037
const PHONES = new Map([[5554, 5555], [5556, 5557]])

async function ask(services: string[], input?: Buffer): Promise<Read> {
  const socket = net.connect(PORT, '127.0.0.1')
  const read = new Read(socket)
  for (const service of services) {
    socket.write(`${hex(Buffer.byteLength(service))}${service}`)
    const status = (await read.exactly(4)).toString('latin1')
    if (status !== 'OKAY') throw new Error((await read.rest()).toString('utf8').slice(4))
  }
  if (input) socket.write(input)
  return read
}

async function shell(serial: string, command: string): Promise<number> {
  const read = await ask([`host:transport:${serial}`, `shell,v2,raw:${command}`])
  for (;;) {
    const head = await read.exactly(5)
    const body = await read.exactly(head.readUInt32LE(1))
    if (head[0] === 3) return body[0] ?? 0
    ;(head[0] === 2 ? process.stderr : process.stdout).write(body)
  }
}

async function command(words: string[]): Promise<number> {
  let serial = process.env.ANDROID_SERIAL ?? 'emulator-5554'
  if (words[0] === '-s') [, serial = serial, ...words] = words
  const [verb, ...rest] = words
  switch (verb) {
    case 'devices': process.stdout.write(`List of devices attached\n${(await (await ask(['host:devices'])).rest()).toString('utf8').slice(4)}\n`); return 0
    case 'shell': return shell(serial, rest.join(' '))
    case 'install': {
      const file = readFileSync(rest.at(-1)!)
      const said = (await (await ask([`host:transport:${serial}`, `exec:cmd package install -r -t -S ${file.length}`], file)).rest()).toString('utf8')
      process.stdout.write(`Performing Streamed Install\n${said}`)
      return said.startsWith('Success') ? 0 : 1
    }
    case 'forward': await ask([`host-serial:${serial}:forward:${rest[0]};${rest[1]}`]); return 0
    case 'reverse': await ask([`host:transport:${serial}`, `reverse:forward:${rest[0]};${rest[1]}`]); return 0
    case 'kill-server': await ask(['host:kill']).catch(() => undefined); return 0
    default: process.stderr.write(`adb: unknown command ${verb}\n`); return 1
  }
}

const given = process.argv.slice(2)
// The real one listens on `localhost` or on every address, and on no other name or number of the machine (`socket_spec_listen` and `tcp_host_is_local`):
// https://android.googlesource.com/platform/packages/modules/adb/+/refs/heads/main/socket_spec.cpp
const [, listen] = given[0] === '-L' ? given : []
if (listen !== undefined && !/^tcp:(localhost:)?\d+$/.test(listen)) {
  process.stderr.write('adb F main.cpp:172 could not install *smartsocket* listener: listening on specified hostname currently unsupported\n')
  process.kill(process.pid, 'SIGABRT')
}
if (given.includes('server') && given.includes('nodaemon')) await serveAdb(PORT, PHONES, () => process.exit(0))
else {
  command(given).then(code => process.exit(code), (error: Error) => {
    process.stderr.write(`adb: ${error.message || 'no server'}\n`)
    process.exit(1)
  })
}
