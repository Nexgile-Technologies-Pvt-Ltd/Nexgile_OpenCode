import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import net from 'node:net'
import { Duplex, PassThrough } from 'node:stream'
import { serveAdb } from '../../../../../infra/dev/fake-android/adb.ts'
import { serveEmulator } from '../../../../../infra/dev/fake-android/emulator.ts'
import { MadeUpPhone } from '../../../../../infra/dev/fake-android/phone.ts'
import { Adb, ADB_PORT } from '../adb.ts'
import { phoneFiles, preparePhoneFolder, type PhoneFiles } from '../folder.ts'
import { forwardedPorts, PhonePorts } from '../ports.ts'
import { until } from './support.ts'

let folder: string
let files: PhoneFiles
let ports: PhonePorts
let close: (() => void)[]
const connect = (port: number): Promise<net.Socket> => new Promise((resolve, reject) => { const socket = net.connect(port, '127.0.0.1', () => resolve(socket)).on('error', reject) })
/** As the bridge in a command's sandbox does it. */
const through = (socket: string, port: number): Promise<net.Socket> => new Promise((resolve, reject) => {
  const client = net.connect(socket, () => client.write(`PORT ${port}\n`))
  client.once('data', (said: Buffer) => {
    if (!String(said).startsWith('OK\n')) return reject(new Error(String(said).trim()))
    client.pause()
    if (said.length > 3) client.unshift(said.subarray(3))
    resolve(client)
    // Who asked listens by then
    setImmediate(() => client.resume())
  }).on('error', reject)
})
const openIn = (place: string) => readdirSync(place).filter(name => /^\d+$/.test(name)).map(Number).sort((a, b) => a - b)

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'phone-ports-'))
  files = phoneFiles(join(folder, 'files'))
  preparePhoneFolder(files)
  const phone = await serveEmulator(new MadeUpPhone(), { service: 0, bridge: 0 })
  const adb = await serveAdb(0, new Map([[5554, phone.bridge]]))
  const own = net.createServer(socket => socket.end('from the workspace'))
  await new Promise<void>(resolve => own.listen(0, '127.0.0.1', resolve))
  const ownPort = (own.address() as net.AddressInfo).port
  ports = new PhonePorts({
    files,
    toPhones: port => connect(port === ADB_PORT ? adb.port : port === 5555 ? phone.bridge : port),
    toWorkspace: port => (port === 3000 ? connect(ownPort) : Promise.resolve(null)),
    forwarded: async () => forwardedPorts(await new Adb(() => connect(adb.port), 'emulator-5554').forwards()),
  })
  ports.open()
  ports.keep([ADB_PORT, 5554, 5555])
  close = [() => phone.close(), adb.close, () => own.close()]
})
afterEach(() => {
  ports.close()
  for (const one of close) one()
  rmSync(folder, { recursive: true, force: true })
})

test('a command speaks with the phone through the bridge, and reaches no port that is not named', async () => {
  const adb = new Adb(() => through(files.portsSocket, ADB_PORT), 'emulator-5554')
  expect((await adb.shell('echo here')).out).toBe('here\n')
  expect(await adb.state()).toBe('device')
  // The emulator's own service
  await expect(through(files.portsSocket, 8554)).rejects.toThrow('ERR')
  await expect(through(files.portsSocket, 22)).rejects.toThrow('ERR')
  expect(openIn(files.ports)).toEqual([5037, 5554, 5555])
})

test('a phone reaches what the workspace listens on, and none of the ports that the commands have of the phones takes the place of the phones themselves', async () => {
  ports.setOwn([3000, ADB_PORT, 5554, 5555, 5556, 5557, 8554, 8555, 8000])
  expect(openIn(files.ownPorts)).toEqual([3000, 8000])
  await expect(through(files.ownPortsSocket, 5555)).rejects.toThrow('ERR')
})

test('a port that a test forwards is open before the command that asked for it goes on', async () => {
  const free = net.createServer()
  await new Promise<void>(resolve => free.listen(0, '127.0.0.1', resolve))
  const port = (free.address() as net.AddressInfo).port
  await new Promise(resolve => free.close(resolve))
  const asked = `host-serial:emulator-5554:forward:tcp:${port};tcp:6790`
  const client = await through(files.portsSocket, ADB_PORT)
  let said = ''
  client.on('data', (chunk) => { said += chunk })
  client.write(`${asked.length.toString(16).padStart(4, '0')}${asked}`)
  await until(() => said.includes('OKAY'))
  expect(openIn(files.ports)).toContain(port)
  const forwarded = await through(files.portsSocket, port)
  const heard = await new Promise<string>(resolve => forwarded.once('data', chunk => resolve(String(chunk))))
  expect(heard).toBe('port 6790 of the made-up phone\n')
})

test('what comes while a port opens waits at the phone: a command that only says the words does not fill the runner\'s memory', async () => {
  const phone = new PassThrough({ highWaterMark: 1_024 })
  const slow = phoneFiles(join(folder, 'slow'))
  preparePhoneFolder(slow)
  const other = new PhonePorts({ files: slow, toPhones: async () => phone, toWorkspace: async () => null, forwarded: async () => [] })
  other.open()
  other.keep([ADB_PORT])
  const client = await through(slow.portsSocket, ADB_PORT)
  let said = ''
  client.on('data', (chunk) => { said += chunk })
  client.write('host:forward:')
  await until(() => phone.readableLength > 0 || said.length > 0)
  let taken = 0
  // What a phone says without an end: it goes on as soon as somebody takes it
  for (let i = 0; i < 200; i++) {
    if (!phone.write(Buffer.alloc(1_024, 65 + (i % 26)))) await Promise.race([new Promise(resolve => phone.once('drain', resolve)), Bun.sleep(15)])
    if (!phone.writableNeedDrain) taken++
    else break
  }
  expect(taken).toBeLessThan(10)
  const sent = taken + 1
  phone.end()
  await until(() => said.length >= sent * 1_024)
  expect(said.replace('host:forward:', '')).toBe(Array.from({ length: sent }, (_, i) => String.fromCharCode(65 + i).repeat(1_024)).join(''))
  client.destroy()
  other.close()
})

test('the phones reach the ports of the workspace that are open, and with `adb reverse` the one that was asked for', async () => {
  await expect(through(files.ownPortsSocket, 3000)).rejects.toThrow('ERR')
  ports.setOwn([3000])
  const socket = await through(files.ownPortsSocket, 3000)
  expect(await new Promise<string>(resolve => socket.once('data', chunk => resolve(String(chunk))))).toBe('from the workspace')
  const adb = await through(files.portsSocket, ADB_PORT)
  let said = ''
  adb.on('data', (chunk) => { said += chunk })
  const send = (service: string) => adb.write(`${service.length.toString(16).padStart(4, '0')}${service}`)
  send('host:transport:emulator-5554')
  await until(() => said === 'OKAY')
  send('reverse:forward:tcp:8081;tcp:8081')
  await until(() => said.length > 4)
  expect(openIn(files.ownPorts)).toEqual([3000, 8081])
})

test('without a phone nothing is open', async () => {
  ports.close()
  expect(openIn(files.ports)).toEqual([])
  await expect(through(files.portsSocket, ADB_PORT)).rejects.toThrow()
})

test('what the server says of forwarded ports', () => {
  expect(forwardedPorts('emulator-5554 tcp:7001 tcp:7001\nemulator-5556 tcp:9222 localabstract:chrome_devtools_remote\n\n')).toEqual([7001, 9222])
  expect(forwardedPorts('')).toEqual([])
})

test('a phone without the help of the processor may take longer for an answer: every limit is longer by the same', async () => {
  const silent = () => new Duplex({ read() {}, write: (_chunk, _encoding, done) => done() })
  const took = async (patience?: number) => {
    const from = performance.now()
    await expect(new Adb(async () => silent(), 'emulator-5554', patience).shell('echo here', { limitMs: 40 })).rejects.toThrow('did not answer in time')
    return performance.now() - from
  }
  expect(await took()).toBeLessThan(200)
  expect(await took(10)).toBeGreaterThanOrEqual(395)
})
