/**
 * Computers without a box, for tests: the same program that stays open in the box (infra/agent-runtime/browser/computer.ts), with the browser of this
 * machine. Only one of the walls is here, the list of the sites at the door, so only a made-up web is opened with it. The acts are kept as the
 * service of the boxes keeps them.
 *
 * In a cloud container the browser can be a wrapper that copies the trust store into one home for all: run one such test file at a time there.
 */
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { connect, createServer, type AddressInfo, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BoxCall, BoxLimits, Computers } from '../../contracts/index.ts'
import { ComputerKeeper, computersOf } from '../computers.ts'
import { isOf } from '../sites.ts'

const DRIVER = join(import.meta.dir, '../../../../../infra/agent-runtime/browser/computer.ts')
const LIMITS: BoxLimits = { seconds: 3600, memory: 1.5e9, processes: 400, disk: 3e8, output: 256 * 1024, files: 50 }

/** The browser that Playwright has on this machine. Null: there is none. */
export function ownBrowser(): string | null {
  const folder = process.env.PLAYWRIGHT_BROWSERS_PATH || join(process.env.HOME ?? '/root', '.cache/ms-playwright')
  if (!existsSync(folder)) return null
  for (const name of readdirSync(folder).filter((one) => one.startsWith('chromium_headless_shell-')).sort().reverse()) {
    for (const program of ['chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-linux/headless_shell']) if (existsSync(join(folder, name, program))) return join(folder, name, program)
  }
  return null
}

export interface OwnComputers extends Computers {
  /** For a service of its own, which programs reach over HTTP. */
  keeper: ComputerKeeper
  /** Ends every browser, as when the service of the boxes is ended. */
  crash(): void
  /** How many browsers there are now. */
  count(): number
  stop(): Promise<void>
}

/** The door of a box: it opens a line only to a host on the list of the call. */
async function doorOf({ sites, never = [] }: BoxCall, proxy: URL): Promise<{ at: string; server: Server }> {
  const server = createServer((line) => {
    line.on('error', () => line.destroy())
    line.once('data', (head) => {
      const [, host = '', port] = /^CONNECT ([^\s:]+):(\d+) /.exec(head.toString('latin1')) ?? []
      if (port !== '443' || !isOf(host, sites) || isOf(host, never)) return void line.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
      const onwards = connect(Number(proxy.port), proxy.hostname, () => {
        onwards.write(head)
        line.pipe(onwards).pipe(line)
      })
      onwards.on('error', () => line.destroy()).on('close', () => line.destroy())
      line.on('close', () => onwards.destroy())
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return { at: `127.0.0.1:${(server.address() as AddressInfo).port}`, server }
}

/** `proxy`: of the made-up web, `http://127.0.0.1:4158`. `authority`: its certificate. */
export function ownComputers({ proxy, authority, browser = ownBrowser()! }: { proxy: string; authority: string; browser?: string }): OwnComputers {
  const all = new Set<ReturnType<typeof Bun.spawn>>()
  const keeper = new ComputerKeeper({
    limits: LIMITS,
    log: { info: () => {} },
    boxes: {
      hold: async (call, { output, ended }) => {
        const door = await doorOf(call, new URL(proxy))
        const home = mkdtempSync(join(tmpdir(), 'computer-'))
        writeFileSync(join(home, 'task.json'), call.program)
        writeFileSync(join(home, 'authority.pem'), authority)
        const child = Bun.spawn(['node', '--disable-warning=ExperimentalWarning', DRIVER, join(home, 'task.json')], {
          cwd: home, stdin: 'pipe', stdout: 'pipe', stderr: process.env.COMPUTER_SAYS ? 'inherit' : 'ignore',
          // the first one: a machine may start each browser with one home for all, and there two that start together take the authority from each other
          env: { CHROMIUM_KEEP_HOME: '1', PATH: process.env.PATH, HOME: home, TMPDIR: home, LANG: 'C.UTF-8', TZ: 'UTC', NEXGILE_BOX_DOOR: door.at, NEXGILE_BOX_BROWSER: browser, NODE_EXTRA_CA_CERTS: join(home, 'authority.pem') },
        })
        all.add(child)
        void (async () => {
          for await (const piece of child.stdout as unknown as AsyncIterable<Uint8Array>) output(piece)
          await child.exited
          all.delete(child)
          door.server.close()
          rmSync(home, { recursive: true, force: true, maxRetries: 5 })
          ended()
        })()
        return { input: (bytes) => void (child.stdin.write(bytes), child.stdin.flush()), end: async () => (child.kill(9), void (await child.exited)) }
      },
    },
  })
  return { ...computersOf(keeper), keeper, crash: () => all.forEach((child) => child.kill(9)), count: () => all.size, stop: () => keeper.stop() }
}
