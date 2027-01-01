/** MCH-10 (#2335): the runner links what the machine mounted of a card's driver, by the names under which programs ask for it. */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readlinkSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { mountedFiles, prepareCard, sonameOf } from '../graphics.ts'

const root = mkdtempSync(join(tmpdir(), 'runner-card-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

/** A shared library with a name inside, and nothing else. Its text lies at another address than in the file, as in real ones. */
function library(soname: string | null, { bits = 2 } = {}): Buffer {
  const [strings, dynamic, shift] = [0x100, 0x200, 0x4000]
  const b = Buffer.alloc(0x300)
  b.writeUInt32BE(0x7f454c46, 0)
  b.set([bits, 1, 1], 4)
  b.writeUInt16LE(3, 16)
  b.writeBigUInt64LE(64n, 32)
  b.writeUInt16LE(56, 54)
  b.writeUInt16LE(2, 56)
  const segment = (at: number, type: number, offset: number, address: number, bytes: number) => {
    b.writeUInt32LE(type, at)
    b.writeBigUInt64LE(BigInt(offset), at + 8)
    b.writeBigUInt64LE(BigInt(address), at + 16)
    b.writeBigUInt64LE(BigInt(bytes), at + 32)
  }
  segment(64, 1, 0, shift, 0x300)
  segment(120, 2, dynamic, shift + dynamic, 48)
  b.write(`\0${soname ?? ''}\0`, strings, 'latin1')
  const entries: Array<[number, number]> = [...(soname ? [[14, 1] as [number, number]] : []), [5, shift + strings], [0, 0]]
  entries.forEach(([tag, value], i) => {
    b.writeBigInt64LE(BigInt(tag), dynamic + i * 16)
    b.writeBigUInt64LE(BigInt(value), dynamic + i * 16 + 8)
  })
  return b
}

const usr = join(root, 'usr/')
const folder = join(root, 'card')
const put = (path: string, content: string | Buffer, mode = 0o644) => {
  const file = join(usr, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
  chmodSync(file, mode)
  return file
}
const mounts = (...paths: string[]) => paths.map((path, i) => `${i + 30} 20 8:1 / ${path.replaceAll(' ', '\\040')} ro,nosuid - ext4 /dev/sda1 rw`).join('\n')

describe('the name in a library', () => {
  test('is read where there is one', () => {
    expect(sonameOf(put('a/libcuda.so.580.65', library('libcuda.so.1')))).toBe('libcuda.so.1')
    expect(sonameOf(put('a/libplain.so', library(null)))).toBe('libplain.so')
    // never a path that leads elsewhere
    expect(sonameOf(put('a/libodd.so.1', library('../../etc/x')))).toBe('libodd.so.1')
  })
  test('is none for what this computer cannot load', () => {
    for (const [name, content] of [['lib32.so', library('x.so', { bits: 1 })], ['text.so', 'INPUT(libc.so.6)'], ['empty.so', ''], ['cut.so', library('x.so').subarray(0, 80)]] as const) expect([name, sonameOf(put(`a/${name}`, content))]).toEqual([name, null])
    expect(sonameOf(join(usr, 'a/none.so'))).toBeNull()
  })
  test.skipIf(process.platform !== 'linux')("agrees with this computer's own libraries", () => {
    const place = ['/usr/lib/x86_64-linux-gnu', '/usr/lib/aarch64-linux-gnu', '/usr/lib64'].find((path) => existsSync(join(path, 'libstdc++.so.6')))
    if (place) expect(sonameOf(join(place, 'libstdc++.so.6'))).toBe('libstdc++.so.6')
  })
})

describe('what is mounted below /usr', () => {
  test('files, and those of a folder; nothing of elsewhere', () => {
    const one = put('lib/x/libcuda.so.580.65', library('libcuda.so.1'))
    const odd = put('share/a b.txt', '')
    put('local/nvidia/lib64/libnvidia-ml.so.1', library('libnvidia-ml.so.1'))
    put('local/nvidia/bin/nvidia-smi', '', 0o755)
    put('local/nvidia/share/deep/x', '')
    expect(mountedFiles(mounts(one, odd, join(usr, 'local/nvidia'), '/etc/hosts', '/data', join(usr, 'is-gone')), usr)).toEqual([one, join(usr, 'local/nvidia/bin/nvidia-smi'), join(usr, 'local/nvidia/lib64/libnvidia-ml.so.1'), odd].sort())
  })
})

describe('a workspace with a card', () => {
  const env: NodeJS.ProcessEnv = {}
  beforeEach(() => {
    for (const name of Object.keys(env)) delete env[name]
    rmSync(usr, { recursive: true, force: true })
  })
  const links = (kind: string) => Object.fromEntries(readdirSync(join(folder, kind)).sort().map((name) => [name, readlinkSync(join(folder, kind, name))]))

  // A program is told by its mode, which files on Windows do not have; cards are in containers alone
  test.skipIf(process.platform === 'win32')('has the libraries by each name, for both kinds of /usr', () => {
    const cuda = put('lib/x/libcuda.so.580.65', library('libcuda.so.1'))
    const gl = put('lib/x/libGLX_nvidia.so.580.65', library('libGLX_nvidia.so.0'))
    const smi = put('bin/nvidia-smi', '', 0o755)
    const others = [put('lib/firmware/gsp.bin', 'x'), put('share/icd.json', '{}'), put('lib/x/old.so.1', library('old.so.1', { bits: 1 })), put('bin/readme', 'x')]
    env.NEXGILE_GRAPHICS_CARD = '1'
    // left over from a runner before
    mkdirSync(join(folder, 'image', 'lib'), { recursive: true })
    writeFileSync(join(folder, 'image', 'lib', 'libold.so'), '')
    expect(prepareCard(env, { dev: join(root, 'dev'), mountinfo: mounts(cuda, gl, smi, ...others), below: usr, folder })).toEqual({ devices: [], files: 3 })
    expect(links('image/lib')).toEqual({ 'libcuda.so': cuda, 'libcuda.so.1': cuda, 'libcuda.so.580.65': cuda, 'libGLX_nvidia.so': gl, 'libGLX_nvidia.so.0': gl, 'libGLX_nvidia.so.580.65': gl })
    expect(links('image/bin')).toEqual({ 'nvidia-smi': smi })
    expect(links('workspace/lib')['libcuda.so.1']).toBe(`/opt/nexgile/image${cuda}`)
    expect(links('workspace/bin')).toEqual({ 'nvidia-smi': `/opt/nexgile/image${smi}` })
  })

  test('every other workspace has nothing, whatever was there before', () => {
    env.NEXGILE_SANDBOX_CARD = '/dev/nvidia0'
    mkdirSync(folder, { recursive: true })
    expect(prepareCard(env, { folder })).toBeNull()
    expect(env).toEqual({})
    expect(existsSync(folder)).toBe(false)
  })
})
