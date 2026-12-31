/**
 * The browsers that read pages, without a box, for tests: the same program that stays open in the box (infra/agent-runtime/browser/read.ts), with the
 * browser of this machine. It gets no way out here either, because its proxy is a port at which nobody listens.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BoxLimits, BoxState, PageReaders } from '../../contracts/index.ts'
import { ReaderKeeper, readersOf } from '../readers.ts'
import { ownBrowser } from './own-computers.ts'

const DRIVER = join(import.meta.dir, '../../../../../infra/agent-runtime/browser/read.ts')
const LIMITS: BoxLimits = { seconds: 1200, memory: 1.5e9, processes: 400, disk: 3e8, output: 256 * 1024, files: 50 }
const STATE: BoxState = { way: 'gvisor', why: null, limits: LIMITS, atWork: 0, most: 2, waiting: 0, startMs: null, trials: [], triedAt: null }

export interface OwnReaders extends PageReaders {
  /** For a service of its own, which programs reach over HTTP. */
  keeper: ReaderKeeper
  /** What the service says of them. */
  state(): Promise<{ readers: BoxState | null }>
  /** Ends every browser, as when the service of the boxes is ended. */
  crash(): void
  /** How many of them there are now, and how many there were. */
  count(): number
  readonly begun: number
  stop(): Promise<void>
}

export function ownReaders({ browser = ownBrowser()!, limits = {} }: { browser?: string; limits?: Partial<BoxLimits> } = {}): OwnReaders {
  const all = new Set<ReturnType<typeof Bun.spawn>>()
  let begun = 0
  const keeper = new ReaderKeeper({
    limits: { ...LIMITS, ...limits },
    log: { info: () => {} },
    boxes: {
      state: STATE,
      hold: async (call, { output, ended }) => {
        begun++
        const home = mkdtempSync(join(tmpdir(), 'reader-'))
        writeFileSync(join(home, 'task.json'), call.program)
        const child = Bun.spawn(['node', '--disable-warning=ExperimentalWarning', DRIVER, join(home, 'task.json')], {
          cwd: home, stdin: 'pipe', stdout: 'pipe', stderr: process.env.READER_SAYS ? 'inherit' : 'ignore',
          // the first one: a machine may start each browser with one home for all
          env: { CHROMIUM_KEEP_HOME: '1', PATH: process.env.PATH, HOME: home, TMPDIR: home, LANG: 'C.UTF-8', TZ: 'UTC', NEXGILE_BOX_DOOR: '127.0.0.1:9', NEXGILE_BOX_BROWSER: browser },
        })
        all.add(child)
        const time = setTimeout(() => child.kill(9), call.limits.seconds * 1000)
        void (async () => {
          for await (const piece of child.stdout as unknown as AsyncIterable<Uint8Array>) output(piece)
          await child.exited
          clearTimeout(time)
          all.delete(child)
          rmSync(home, { recursive: true, force: true, maxRetries: 5 })
          ended()
        })()
        return { input: (bytes) => void (child.stdin.write(bytes), child.stdin.flush()), end: async () => (child.kill(9), void (await child.exited)) }
      },
    },
  })
  return { ...readersOf(keeper), keeper, state: async () => ({ readers: STATE }), crash: () => all.forEach((child) => child.kill(9)), count: () => all.size, get begun() { return begun }, stop: () => keeper.stop() }
}
