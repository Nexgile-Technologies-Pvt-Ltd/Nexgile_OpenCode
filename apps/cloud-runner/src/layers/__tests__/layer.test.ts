import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LayerError, Layers, type LayerDescription, type LayerProgress } from '../layer.ts'

const dir = mkdtempSync(join(tmpdir(), 'nexgile-layers-'))
let asked = 0
let server: ReturnType<typeof Bun.serve>
let archive: Buffer
let layer: LayerDescription
/** How the publisher behaves in this test. */
let publisher: (path: string) => Response | Promise<Response>

let round = 0
const layers = (more: Partial<ConstructorParameters<typeof Layers>[0]> = {}) => {
  asked = 0
  publisher = () => new Response(new Uint8Array(archive))
  const folder = join(dir, `volume-${++round}`)
  return { folder, layers: new Layers({ folder, arch: 'x64', ...more }) }
}
const problemOf = (promise: Promise<unknown>) => promise.then(() => null, (error: unknown) => (error instanceof LayerError ? error.problem : error))

// What comes in layers is for Linux: the editor in the browser, Docker and the phone. A computer with Windows has none of them (docs/cloud/own-machines-windows-macos.md)
describe.skipIf(process.platform === 'win32')('a layer', () => {
  beforeAll(() => {
    const source = join(dir, 'source', 'tool-1.0.0-linux')
    mkdirSync(join(source, 'bin'), { recursive: true })
    mkdirSync(join(source, 'extras', 'agent'), { recursive: true })
    writeFileSync(join(source, 'bin', 'tool'), '#!/bin/sh\necho tool\n', { mode: 0o755 })
    writeFileSync(join(source, 'extras', 'agent', 'program'), 'not open')
    writeFileSync(join(source, 'extras', 'kept'), 'kept')
    execFileSync('tar', ['-czf', join(dir, 'tool.tar.gz'), '-C', join(dir, 'source'), 'tool-1.0.0-linux'])
    archive = readFileSync(join(dir, 'tool.tar.gz'))
    server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => {
      asked++
      return publisher(new URL(request.url).pathname)
    } })
    layer = {
      name: 'tool', version: '1.0.0', unpackedBytes: 1_000, leaves: ['extras/agent'],
      archives: { x64: { url: `http://127.0.0.1:${server.port}/releases/tool.tar.gz`, sha256: createHash('sha256').update(archive).digest('hex'), bytes: archive.length, top: 'tool-1.0.0-linux' } },
    }
  })
  afterAll(() => {
    void server.stop(true)
    rmSync(dir, { recursive: true, force: true })
  })

  test('is fetched once, for everybody who asks, without the parts that are left out', async () => {
    const { folder, layers: all } = layers()
    expect(all.placeOf(layer)).toBeNull()
    const [first, second]: LayerProgress[][] = [[], []]
    const [a, b] = await Promise.all([all.get(layer, now => first!.push(now)), all.get(layer, now => second!.push(now))])
    expect(a).toBe(join(folder, 'tool-1.0.0'))
    expect(b).toBe(a)
    expect(asked).toBe(1)
    expect(execFileSync(join(a, 'bin', 'tool')).toString()).toBe('tool\n')
    expect(existsSync(join(a, 'extras', 'agent'))).toBe(false)
    expect(readFileSync(join(a, 'extras', 'kept'), 'utf8')).toBe('kept')
    expect(readdirSync(folder)).toEqual(['tool-1.0.0'])
    for (const told of [first!, second!]) expect(told).toContainEqual({ step: 'fetching', percent: 100 })
    expect(await all.get(layer)).toBe(a)
    expect(asked).toBe(1)
  })

  test('comes from a .zip as well, and what of a large picture is empty takes no room', async () => {
    const source = join(dir, 'zip', 'x86_64')
    mkdirSync(join(source, 'lib64', 'qt', 'deep'), { recursive: true })
    writeFileSync(join(source, 'emulator'), '#!/bin/sh\necho phone\n', { mode: 0o755 })
    writeFileSync(join(source, 'lib64', 'qt', 'deep', 'window.so'), 'window')
    writeFileSync(join(source, 'lib64', 'qemu-arm-a'), 'other')
    writeFileSync(join(source, 'lib64', 'kept.so'), 'kept')
    writeFileSync(join(source, 'system.img'), Buffer.concat([Buffer.from('start'), Buffer.alloc(4 << 20), Buffer.from('end')]))
    execFileSync('zip', ['-qr', join(dir, 'phone.zip'), 'x86_64'], { cwd: join(dir, 'zip') })
    const zip = readFileSync(join(dir, 'phone.zip'))
    const { layers: all } = layers()
    publisher = () => new Response(new Uint8Array(zip))
    const place = await all.get({
      name: 'phone', version: '1', unpackedBytes: 5 << 20, leaves: ['lib64/qt', 'lib64/qemu-arm*'],
      archives: { x64: { url: `http://127.0.0.1:${server.port}/phone.zip`, sha256: createHash('sha256').update(zip).digest('hex'), bytes: zip.length, top: 'x86_64' } },
    })
    expect(execFileSync(join(place, 'emulator')).toString()).toBe('phone\n')
    expect(readdirSync(join(place, 'lib64'))).toEqual(['kept.so'])
    expect(readFileSync(join(place, 'system.img')).subarray(-3).toString()).toBe('end')
    // The pictures are those of phones, which run in workspaces on Linux alone; other disks give the empty part its room
    if (process.platform === 'linux') expect(statSync(join(place, 'system.img')).blocks * 512).toBeLessThan(1 << 20)
  })

  test('is not there when one byte of it is another one, and nothing of it stays', async () => {
    const { folder, layers: all } = layers()
    const other = Buffer.from(archive)
    other[other.length - 3]! ^= 1
    publisher = () => new Response(new Uint8Array(other))
    expect(await problemOf(all.get(layer))).toBe('wrong_sum')
    expect(readdirSync(folder)).toEqual([])
    publisher = () => new Response(new Uint8Array(Buffer.concat([archive, archive])))
    expect(await problemOf(all.get(layer))).toBe('wrong_sum')
    publisher = () => new Response(new Uint8Array(archive))
    expect(await problemOf(all.get(layer))).toBeNull()
  })

  test('says why the publisher gave none', async () => {
    const { layers: all } = layers({ silenceMs: 150 })
    publisher = () => new Response('no', { status: 403 })
    expect(await problemOf(all.get(layer))).toBe('not_reached')
    publisher = () => new Response(new ReadableStream({ start: control => control.enqueue(new Uint8Array(archive.subarray(0, 10))) }))
    expect(await problemOf(all.get(layer))).toBe('not_reached')
    expect(await problemOf(new Layers({ folder: join(dir, 'none'), arch: 'riscv64' }).get(layer))).toBe('processor')
  })

  test('ends the runner neither when the publisher refuses at once nor when its own file fails while the next bytes are awaited', async () => {
    // An error of the file that nobody hears is one of the whole program: this test would fail with it
    for (let i = 0; i < 40; i++) {
      const { folder, layers: all } = layers({ fetch: (() => Promise.reject(new Error('refused'))) as unknown as typeof fetch })
      expect(await problemOf(all.get(layer))).toBe('not_reached')
      expect(readdirSync(folder)).toEqual([])
    }
    for (const gone of [true, false]) {
      const { folder, layers: all } = layers({
        // The folder goes before the file is open, and the publisher takes its time
        fetch: (async () => {
          if (gone) rmSync(join(folder, '.half-tool-1.0.0'), { recursive: true })
          await Bun.sleep(30)
          return new Response(new Uint8Array(archive))
        }) as unknown as typeof fetch,
      })
      expect(await problemOf(all.get(layer))).toBe(gone ? 'not_unpacked' : null)
      expect(readdirSync(folder)).toEqual(gone ? [] : ['tool-1.0.0'])
    }
  })

  test('is not begun without room for it', async () => {
    const { layers: all } = layers({ freeBytes: () => 200 << 20 })
    expect(await problemOf(all.get(layer))).toBe('disk_full')
    expect(asked).toBe(0)
  })

  test('starts again after a runner that was ended in the middle', async () => {
    const { folder, layers: all } = layers()
    mkdirSync(join(folder, '.half-tool-1.0.0', 'layer', 'bin'), { recursive: true })
    writeFileSync(join(folder, '.half-tool-1.0.0', 'archive'), 'half')
    // A folder of its name that never became whole
    mkdirSync(join(folder, 'tool-1.0.0'), { recursive: true })
    expect(all.placeOf(layer)).toBeNull()
    await all.get(layer)
    expect(readdirSync(folder)).toEqual(['tool-1.0.0'])
    expect(existsSync(join(folder, 'tool-1.0.0', 'bin', 'tool'))).toBe(true)
  })

  test('comes from another place where an installation has one', async () => {
    const paths: string[] = []
    const { layers: all } = layers({ mirror: `http://127.0.0.1:${server.port}/mirror/` })
    publisher = (path) => {
      paths.push(path)
      return new Response(new Uint8Array(archive))
    }
    await all.get({ ...layer, archives: { x64: { ...layer.archives.x64!, url: 'https://publisher.test/v1/tool.tar.gz' } } })
    expect(paths).toEqual(['/mirror/tool.tar.gz'])
  })

  test('of another version goes once the new one is there', async () => {
    const { folder, layers: all } = layers()
    mkdirSync(join(folder, 'tool-0.9.0'), { recursive: true })
    mkdirSync(join(folder, 'other-2.0.0'), { recursive: true })
    all.tidy(layer)
    expect(readdirSync(folder).sort()).toEqual(['other-2.0.0', 'tool-0.9.0'])
    await all.get(layer)
    all.tidy(layer)
    expect(readdirSync(folder).sort()).toEqual(['other-2.0.0', 'tool-1.0.0'])
  })
})
