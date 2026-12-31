/** Boxes that are none: they speak as the first program of a box does, and do what the test says. */
import { FrameReader, frameOf } from '../frames.ts'
import { type BoxMaker, NoBox, type OpenBox } from '../maker.ts'
import type { BoxCall, BoxLimits, BoxTrial, BoxWay } from '../../contracts/boxes.ts'

export const LIMITS: BoxLimits = { seconds: 1, memory: 1e8, processes: 8, disk: 1_000_000, output: 1000, files: 3 }
export const callOf = (program: string, more: Partial<BoxCall> = {}): BoxCall => ({ language: 'python', program, files: [], sites: [], limits: LIMITS, writtenBy: 'people', ...more })

export interface SeenCall {
  program: string
  language: string
  limits: BoxLimits
  files: Map<string, Buffer>
  /** What the program may trust beside the usual ones. */
  authorities: string | null
}
export interface MadeUpBox {
  say(head: object, body?: Uint8Array | string): void
  /** As it is, frame or not. */
  sayRaw(bytes: Uint8Array): void
  /** For a program that stays open: gets each line of its standard input. */
  onLine(take: (line: string) => void): void
  die(): void
}
export type Behave = (call: SeenCall, box: MadeUpBox) => void | Promise<void>

/** Prints the text of the program. */
export const prints: Behave = ({ program }, { say }) => {
  say({ is: 'begun' })
  say({ is: 'output', of: 'out' }, program)
  say({ is: 'ended', code: 0, signal: null, broke: null })
}

const PLACES: readonly BoxTrial[] = Array.from({ length: 12 }, (_, at) => ({ about: 'network', what: `place ${at}`, refused: true }))

export class MadeUpMaker implements BoxMaker {
  readonly way: BoxWay
  readonly made: string[] = []
  readonly open = new Set<string>()
  /** What the trial from the inside finds open. */
  hole: string | null = null
  /** What it tries, and finds refused. */
  tried = PLACES
  kernel = 'Linux version 4.19.0-gvisor'
  /** What each box says of its network. Null: nothing, as in Docker, where it has none. */
  network: 'closed' | 'open' | null = null
  /** Why no box can be made. */
  broken: string | null = null
  startMs = 0
  left = 0
  outOfMemory = false
  trials = 0

  constructor(public behave: Behave = prints, way: BoxWay = 'gvisor') {
    this.way = way
  }

  async check(): Promise<void> {
    if (this.broken !== null) throw new NoBox(this.broken)
  }

  async clear(): Promise<number> {
    const { left } = this
    this.left = 0
    return left
  }

  async make(): Promise<OpenBox> {
    if (this.broken !== null) throw new NoBox(this.broken)
    if (this.startMs > 0) await Bun.sleep(this.startMs)
    const name = `box-${this.made.length + 1}`
    this.made.push(name)
    this.open.add(name)
    const { stream, write, die } = this.box()
    return {
      name, output: stream, write: async (bytes) => write(bytes),
      remove: async () => {
        die()
        this.open.delete(name)
        return { outOfMemory: this.outOfMemory }
      },
    }
  }

  private trialAnswer(): string {
    const { hole, kernel } = this
    const others = this.tried.filter(({ what }) => what !== hole)
    return JSON.stringify({ tried: hole === null ? others : [...others, { about: 'files', what: hole, refused: false }], kernel })
  }

  private box() {
    let end = () => {}
    let put = (_: Uint8Array) => {}
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let isOver = false
        end = () => {
          // a reader that has gone away has closed it before
          if (!isOver) try { controller.close() } catch {}
          isOver = true
        }
        put = (bytes) => {
          if (!isOver) try { controller.enqueue(bytes) } catch {}
        }
      },
    })
    let kept = ''
    let take: ((line: string) => void) | null = null
    const lines = () => {
      for (let end = kept.indexOf('\n'); take && end >= 0; end = kept.indexOf('\n')) {
        const line = kept.slice(0, end)
        kept = kept.slice(end + 1)
        take(line)
      }
    }
    const box: MadeUpBox = { onLine: (more) => ((take = more), lines()), say: (head, body = '') => put(frameOf(head, Buffer.from(body as string))), sayRaw: (bytes) => put(bytes), die: () => end() }
    const reader = new FrameReader()
    const files = new Map<string, Buffer>()
    let authorities: string | null = null
    const write = (bytes: Uint8Array) => {
      for (const { head, body } of reader.push(bytes)) {
        if (head.do === 'hello') box.say({ is: 'ready', ...(this.network && { network: this.network }) })
        else if (head.do === 'file') files.set(String(head.name), Buffer.concat([files.get(String(head.name)) ?? Buffer.alloc(0), body]))
        else if (head.do === 'input') {
          kept += Buffer.from(body).toString()
          lines()
        } else if (head.do === 'authorities') authorities = Buffer.from(body).toString()
        else if (head.do === 'run') {
          if (files.has('places.json')) {
            this.trials++
            prints({ program: this.trialAnswer(), language: 'python', limits: LIMITS, files, authorities }, box)
          } else void this.behave({ program: Buffer.from(body).toString(), language: String(head.language), limits: head.limits as BoxLimits, files, authorities }, box)
        }
      }
    }
    return { stream, write, die: () => end() }
  }
}

export async function until(what: () => boolean, ms = 3000): Promise<void> {
  const end = performance.now() + ms
  while (!what()) {
    if (performance.now() > end) throw new Error('It did not come about in time.')
    await Bun.sleep(5)
  }
}

export { MadeUpBoxes, ProcessBoxes } from './without-box.ts'
export { ownBrowser, ownComputers, type OwnComputers } from './own-computers.ts'
export { hasOwnBenches, type OwnBenches, ownBenches, type OwnBenchesOptions, overService } from './own-benches.ts'
export { git, gitServer, hasGitServer } from './git-server.ts'
export { ownReaders, type OwnReaders } from './own-readers.ts'
