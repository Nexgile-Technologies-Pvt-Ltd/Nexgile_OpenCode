/**
 * Workbenches without a box, for tests: the same program that stands in the box (infra/agent-runtime/workbench/bench.py), as a process of this machine.
 * Nothing holds its commands back, so they are only those that a test names. What they reach goes through the same lines as in a box, and the mirror and
 * the sites are made up.
 *
 * It needs Linux with Python 3 and bash.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { type AddressInfo, createServer, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BenchImage, BoxCall, BoxLimits } from '../../contracts/index.ts'
import { BenchKeeper } from '../benches.ts'
import type { BoxKeeper } from '../keeper.ts'
import type { PackageFetch } from '../packages.ts'
import { SiteLines, type SitesOptions } from '../sites.ts'

const DRIVER = join(import.meta.dir, '../../../../../infra/agent-runtime/workbench/bench.py')
export const LIMITS_OF_BENCH: BoxLimits = { seconds: 3600, memory: 2e9, processes: 500, disk: 1e9, output: 256 * 1024, files: 50 }
export const hasOwnBenches = process.platform === 'linux' && existsSync('/bin/bash') && Bun.which('python3') !== null

/** The door of a box, as infra/agent-runtime/box/inside.py has it: each line of a program goes to the lines of the service. */
async function doorOf(call: BoxCall, options: SitesOptions): Promise<{ at: string; server: Server; close(): void }> {
  const all = new Map<number, { socket: Socket; first: Buffer; isTunnel: boolean }>()
  const lines = new SiteLines(call.sites, options, async (head, body) => {
    const { do: what, line, open, why } = head as { do: string; line: number; open?: boolean; why?: string }
    const one = all.get(line)
    if (!one) return
    if (what === 'site_data') one.socket.write(body!)
    else if (what === 'site_end') one.socket.end()
    else if (!open) {
      const text = JSON.stringify({ error: why })
      one.socket.end(`HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: ${text.length}\r\n\r\n${text}`)
    } else {
      if (one.isTunnel) one.socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      // the lines of the service are ready when this is over
      setTimeout(() => {
        if (one.first.byteLength > 0) lines.data(line, one.first)
        one.socket.on('data', (piece: Buffer) => lines.data(line, piece)).resume()
      })
    }
  }, call.never)
  let count = 0
  const server = createServer((socket) => {
    const line = ++count
    socket.on('error', () => {}).on('close', () => {
      all.delete(line)
      lines.end(line)
    })
    socket.once('data', (head: Buffer) => {
      socket.pause()
      const text = head.toString('latin1')
      const end = text.indexOf('\r\n\r\n')
      const [, method = '', target = ''] = /^(\S+) (\S+) /.exec(text) ?? []
      const isTunnel = method === 'CONNECT'
      const url = URL.canParse(isTunnel ? `http://${target}` : target) ? new URL(isTunnel ? `http://${target}` : target) : null
      if (end < 0 || url === null) return void socket.destroy()
      const first = isTunnel ? head.subarray(end + 4) : Buffer.from(text.replace(target, `${url.pathname}${url.search}`), 'latin1')
      all.set(line, { socket, first, isTunnel })
      void lines.open(line, url.hostname, Number(isTunnel ? target.split(':').at(-1) : url.port || 80))
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return { at: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server, close: () => (lines.close(), server.close()) }
}

/** With its commands, as a box takes them along. */
function endAll(pid: number): void {
  let below: string[] = []
  try {
    below = readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').split(' ').filter((one) => one.trim() !== '')
    process.kill(pid, 'SIGKILL')
  } catch {
    // it is over
  }
  for (const one of below) endAll(Number(one))
}

export interface OwnBenches {
  keeper: BenchKeeper
  /** Ends every one, as when the service of the boxes is ended. */
  crash(): void
  /** How many there are now. */
  count(): number
  /** The folder of the newest one on this machine. */
  folder(): string
  stop(): Promise<void>
}

export interface OwnBenchesOptions {
  /** The mirror. Without it, none answers. */
  fetch?: PackageFetch
  sites?: Partial<SitesOptions>
  images?: Partial<Record<BenchImage, string>>
  limits?: BoxLimits
}

export function ownBenches({ fetch = async () => Response.error(), sites: given, images = { general: 'general', node: 'node', python: 'python' }, limits = LIMITS_OF_BENCH }: OwnBenchesOptions = {}): OwnBenches {
  const all = new Set<ReturnType<typeof Bun.spawn>>()
  let last = ''
  const hold: BoxKeeper['hold'] = async (call, { output, ended, sites }) => {
    const door = await doorOf(call, { inside: [], ports: [443], ...given, ...sites })
    const home = mkdtempSync(join(tmpdir(), 'workbench-'))
    for (const name of ['work', 'run', 'tmp']) mkdirSync(join(home, name))
    last = join(home, 'work')
    writeFileSync(join(home, 'run/task.json'), call.program)
    const child = Bun.spawn(['python3', '-I', '-S', '-B', DRIVER, join(home, 'run/task.json')], {
      cwd: last, stdin: 'pipe', stdout: 'pipe', stderr: 'inherit',
      env: { PATH: process.env.PATH, LANG: 'C.UTF-8', NEXGILE_BENCH_WORK: last, NEXGILE_BENCH_RUN: join(home, 'run'), NEXGILE_BENCH_TMP: join(home, 'tmp'), NEXGILE_BENCH_DOOR: door.at },
    })
    all.add(child)
    const over = (async () => {
      for await (const piece of child.stdout as unknown as AsyncIterable<Uint8Array>) output(piece)
      await child.exited
      all.delete(child)
      door.close()
      ended()
      rmSync(home, { recursive: true, force: true })
    })()
    return {
      input: (bytes) => {
        child.stdin.write(bytes)
        void child.stdin.flush()
      },
      end: async () => {
        endAll(child.pid)
        await over
      },
    }
  }
  const keeper = new BenchKeeper({ boxes: { hold, state: null! }, images, limits, processors: 8, fetch, log: { info: () => {} } })
  return {
    keeper,
    crash: () => {
      for (const child of all) endAll(child.pid)
    },
    count: () => all.size,
    folder: () => last,
    stop: () => keeper.stop(),
  }
}
