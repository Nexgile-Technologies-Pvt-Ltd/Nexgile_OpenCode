import { afterAll, beforeAll, expect, test } from 'bun:test'
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import net, { type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { unzipSync } from 'fflate'
import { madeUpAndroid, MADE_UP_ANDROID } from '../../../apps/cloud-runner/src/phone/trial.ts'
import { ANDROID_TOOLS } from '../../../apps/cloud-runner/src/phone/version.ts'
import { LAYER_FILES, layerFiles, LAYERS_PATH } from '../layer-files.ts'

const folder = mkdtempSync(join(tmpdir(), 'fake-android-'))
let server: Server
let mirror = ''
const phones: ChildProcess[] = []

beforeAll(async () => {
  const give = layerFiles(folder, () => Promise.reject(new Error('a test asks no publisher')))
  server = createServer((req, res) => { void give(req.url!, res) })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  mirror = `http://127.0.0.1:${(server.address() as AddressInfo).port}${LAYERS_PATH}`
})
afterAll(() => {
  for (const one of phones) one.kill('SIGKILL')
  server.close()
  rmSync(folder, { recursive: true, force: true })
})

const freePort = (): Promise<number> => new Promise((resolve) => {
  const one = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = one.address() as AddressInfo
    one.close(() => resolve(port))
  })
})
const ask = (port: number, asked: object): Promise<{ out: string; code: number }> => new Promise((resolve, reject) => {
  let said = ''
  const socket = net.connect(port, '127.0.0.1', () => socket.write(`${JSON.stringify(asked)}\n`)).on('error', reject)
  socket.on('data', (chunk) => { said += chunk }).on('end', () => resolve(JSON.parse(said) as { out: string; code: number }))
})
const tryFor = async <T>(what: () => Promise<T>): Promise<T> => {
  for (const until = Date.now() + 15_000; ;) {
    try {
      return await what()
    } catch (error) {
      if (Date.now() > until) throw error
      await Bun.sleep(50)
    }
  }
}

test('the real tools are handed out by their names, and nothing else', () => {
  for (const layer of [ANDROID_TOOLS.emulator, ANDROID_TOOLS.platformTools, ...Object.values(ANDROID_TOOLS.systems)]) {
    const { url, bytes } = layer.archives.x64!
    expect(LAYER_FILES.get(url.slice(url.lastIndexOf('/') + 1))).toMatchObject({ url, bytes })
  }
})

test('the made-up ones are what the runner checks and unpacks, the same bytes each time', async () => {
  const tools = await madeUpAndroid(mirror)
  expect(await madeUpAndroid(mirror)).toEqual(tools)
  for (const layer of [tools.emulator, tools.platformTools, ...Object.values(tools.systems)]) {
    const archive = layer.archives.x64!
    const bytes = new Uint8Array(await (await fetch(`${mirror}${archive.url.slice(archive.url.lastIndexOf('/') + 1)}`)).arrayBuffer())
    expect([bytes.length, createHash('sha256').update(bytes).digest('hex')]).toEqual([archive.bytes, archive.sha256])
    expect(Object.keys(unzipSync(bytes)).every(name => name.startsWith(`${archive.top}/`))).toBe(true)
  }
  expect((await fetch(`${mirror}made-up-other.zip`)).status).toBe(404)
  expect((await fetch(`${mirror}${MADE_UP_ANDROID}`)).headers.get('content-type')).toBe('application/json')
})

// Phones of a workspace are for Linux, and the made-up emulator is a script that Linux starts by its first line
test.skipIf(process.platform === 'win32')('the made-up emulator starts as the real one does, and keeps what was installed', async () => {
  const tools = await madeUpAndroid(mirror)
  const { url, top } = tools.emulator.archives.x64!
  const held = unzipSync(new Uint8Array(await (await fetch(`${mirror}${url.slice(url.lastIndexOf('/') + 1)}`)).arrayBuffer()))
  for (const [name, bytes] of Object.entries(held)) {
    mkdirSync(dirname(join(folder, name)), { recursive: true })
    writeFileSync(join(folder, name), bytes)
  }
  chmodSync(join(folder, top, 'emulator'), 0o755)
  const phone = join(folder, 'phone-1.avd')
  mkdirSync(phone)
  writeFileSync(join(folder, 'phone-1.ini'), `path=${phone}\n`)
  writeFileSync(join(phone, 'config.ini'), 'image.sysdir.1 = system-images/android-11/\n')
  const start = async (): Promise<{ port: number; process: ChildProcess }> => {
    const [console, port, grpc] = [await freePort(), await freePort(), await freePort()]
    const one = spawn(join(folder, top, 'emulator'), ['-avd', 'phone-1', '-no-window', '-ports', `${console},${port}`, '-grpc', String(grpc)], { env: { ...process.env, ANDROID_AVD_HOME: folder, MADE_UP_BOOT_MS: '1' }, stdio: 'ignore' })
    phones.push(one)
    await tryFor(async () => { if ((await ask(port, { command: 'getprop sys.boot_completed' })).out !== '1\n') throw new Error('not yet') })
    return { port, process: one }
  }
  const first = await start()
  const app = Buffer.from(JSON.stringify({ package: 'com.example.notes', label: 'Notes', minSdk: 31 }))
  expect((await ask(first.port, { command: `cmd package install -r -t -S ${app.length}`, input: app.toString('base64') })).out).toContain('INSTALL_FAILED_OLDER_SDK')
  const older = Buffer.from(JSON.stringify({ package: 'com.example.notes', label: 'Notes' }))
  expect((await ask(first.port, { command: `cmd package install -r -t -S ${older.length}`, input: older.toString('base64') })).out).toBe('Success\n')
  const gone = new Promise(resolve => first.process.once('exit', resolve))
  first.process.kill('SIGTERM')
  await gone
  const second = await start()
  expect((await ask(second.port, { command: 'dumpsys package packages' })).out).toContain('Package [com.example.notes]')
  expect(await ask(second.port, { command: 'reboot now' })).toMatchObject({ code: 127 })
}, 40_000)
