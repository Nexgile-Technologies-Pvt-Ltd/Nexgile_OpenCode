/** MCH-1: how much of the machine is in use (`machine-load.ts`), from made-up files of the kernel and once from the real ones. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import type { MachineLoad } from '@nexgile/shared/protocol'
import { MachineLoadReader, registerMachineLoad, type MachineLoadOptions } from '../machine-load.ts'

const GIB = 1_073_741_824
let root: string
const at = (name: string) => join(root, name)
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'machine-load-'))
  for (const dir of ['cgroup', 'proc', 'none', 'data', 'cgroup1/memory', 'cgroup1/cpuacct']) mkdirSync(at(dir), { recursive: true })
  writeFileSync(at('cgroup/memory.current'), `${3 * GIB}\n`)
  writeFileSync(at('cgroup/memory.stat'), `anon 5\nactive_file 7\ninactive_file ${GIB}\n`)
  writeFileSync(at('cgroup1/memory/memory.usage_in_bytes'), `${3 * GIB}\n`)
  writeFileSync(at('cgroup1/memory/memory.stat'), `cache 5\ninactive_file 1\ntotal_inactive_file ${2 * GIB}\n`)
  writeFileSync(at('proc/meminfo'), 'MemTotal:        4000000 kB\nMemFree:          100000 kB\nMemAvailable:    1000000 kB\n')
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

/** A reader with a clock of its own: each wait is 200 ms, and the machine works with `cpus` processors meanwhile. */
function made(cpus: number, extra: Partial<MachineLoadOptions> = {}, kind: 'cgroup' | 'cgroup1' | 'proc' = 'cgroup', used = 500) {
  let now = 1_000
  const write = () => {
    writeFileSync(at('cgroup/cpu.stat'), `usage_usec ${Math.round(used * 1_000)}\nuser_usec 1\n`)
    writeFileSync(at('cgroup1/cpuacct/cpuacct.usage'), `${BigInt(Math.round(used)) * 1_000_000n}\n`)
    writeFileSync(at('proc/stat'), `cpu  ${Math.round(used / 10)} 0 0 99999 5 0 0 0 0 0\ncpu0 1 1 1 1 1 1 1 1 1 1\n`)
  }
  const pass = (ms: number) => { now += ms; used += cpus * ms; write() }
  write()
  const reader = new MachineLoadReader({
    dataDir: at('data'),
    cgroupRoot: at(kind === 'proc' ? 'none' : kind),
    procRoot: at('proc'),
    statfs: () => ({ blocks: 5_000, bfree: 2_000, bavail: 2_000, bsize: 1_048_576 }),
    now: () => now,
    sleep: async (ms) => { pass(ms) },
    ...extra,
  })
  return { reader, pass }
}

describe('what is in use', () => {
  it('processors over the time since the last look, memory without what the system gives back, the volume as df counts it', async () => {
    const { reader, pass } = made(1.5)
    expect(await reader.read(5 * GIB)).toEqual({ cpus: 1.5, memoryBytes: 2 * GIB, diskBytes: 3_000 * 1_048_576 })
    pass(10_000)
    expect((await reader.read(5 * GIB)).cpus).toBe(1.5)
  })

  it('looks twice when the last look is too old, or a moment ago', async () => {
    const { reader, pass } = made(1)
    let waits = 0
    const again = made(1, { sleep: async (ms) => { waits++; again.pass(ms) } })
    await again.reader.read(GIB)
    again.pass(300_000)
    await again.reader.read(GIB)
    again.pass(5)
    await again.reader.read(GIB)
    expect(waits).toBe(3)
    again.pass(4_000)
    await again.reader.read(GIB)
    expect(waits).toBe(3)
    pass(1)
    expect((await reader.read(GIB)).cpus).toBe(1)
  })

  it('reads a host with version 1 of cgroups, also after a year of work', async () => {
    const { reader } = made(1.5, {}, 'cgroup1', 366 * 86_400_000)
    expect(await reader.read(5 * GIB)).toMatchObject({ cpus: 1.5, memoryBytes: GIB })
  })

  it('takes the numbers of the kernel where the container has no cgroup of its own', async () => {
    const { reader } = made(2, {}, 'proc')
    expect(await reader.read(5 * GIB)).toMatchObject({ cpus: 2, memoryBytes: 3_000_000 * 1_024 })
  })

  it('says null for what cannot be read, and never fails', async () => {
    const { reader } = made(1, { cgroupRoot: at('none'), procRoot: at('none'), statfs: () => { throw new Error('gone') } })
    expect(await reader.read(GIB)).toEqual({ cpus: null, memoryBytes: null, diskBytes: null })
  })

  it('counts the files where the volume is a folder of a larger disk, in the background and once a minute', async () => {
    let counts = 0
    const { reader, pass } = made(1, { statfs: () => ({ blocks: 500_000, bfree: 1, bavail: 1, bsize: 1_048_576 }), count: async () => { counts++; return 77 } })
    expect((await reader.read(20 * GIB)).diskBytes).toBeNull()
    await Bun.sleep(0)
    expect((await reader.read(20 * GIB)).diskBytes).toBe(77)
    pass(61_000)
    await reader.read(20 * GIB)
    await Bun.sleep(0)
    expect(counts).toBe(2)
  })

  it.skipIf(process.platform !== 'linux')('is a number on a real machine', async () => {
    writeFileSync(at('data/file'), Buffer.alloc(2_000_000, 1))
    const reader = new MachineLoadReader({ dataDir: at('data') })
    await reader.read(1_000)
    const until = Date.now() + 5_000
    let load: MachineLoad
    do {
      await Bun.sleep(50)
      load = await reader.read(1_000)
    } while (load.diskBytes === null && Date.now() < until)
    expect(load.cpus).toBeGreaterThanOrEqual(0)
    expect(load.memoryBytes).toBeGreaterThan(1_000_000)
    expect(load.diskBytes).toBeGreaterThanOrEqual(1_900_000)
    expect(load.diskBytes).toBeLessThan(4_000_000)
  })
})

describe('the channel', () => {
  const server = (load: MachineLoadReader | null) => {
    let handler: HandlerFn | undefined
    registerMachineLoad({ handle: (_channel: string, fn: HandlerFn) => { handler = fn } } as unknown as RpcServer, load)
    return (body: unknown) => Promise.resolve(handler!({} as RequestContext, body))
  }

  it('takes a size of the disk only', async () => {
    const call = server(made(1).reader)
    for (const body of [null, undefined, {}, { diskMaxBytes: '5' }, { diskMaxBytes: 0 }, { diskMaxBytes: 1.5 }, { diskMaxBytes: Number.NaN }]) {
      await expect(call(body)).rejects.toMatchObject({ message: expect.stringContaining('invalid') })
    }
    expect(await call({ diskMaxBytes: 5 * GIB })).toMatchObject({ cpus: 1 })
  })

  it('a runner without it says so', async () => {
    await expect(server(null)({ diskMaxBytes: 1 })).rejects.toMatchObject({ code: 'CAPABILITY_UNAVAILABLE' })
  })
})
