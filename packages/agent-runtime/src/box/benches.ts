/**
 * Workbenches that stay open (TOL-4): the service of the boxes keeps one for each step that works on one. Its program in the box
 * (infra/agent-runtime/workbench/bench.py) is asked in frames and answers in frames, each with the key of its ask, so a long command and a look at it go
 * on at the same time. What changes something is done once for each key there, and the service passes on.
 *
 * What the commands reach outside goes through this service alone (`sites.ts`), and so do the packages that they load (`packages.ts`). So it is the service
 * that says what was reached, loaded and refused, and never the box.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { type BenchAnswer, type BenchAsk, type BenchCall, type Benches, type BenchImage, type BenchNet, type BenchOpened, type BoxCall, type BoxLimits, WORKBENCH } from '../contracts/index.ts'
import { type Frame, FrameReader, frameOf, MOST_BODY } from './frames.ts'
import type { BoxKeeper, HeldBox } from './keeper.ts'
import { PACKAGE_HOST, PackageDoor, type SourceFetch } from './packages.ts'
import { doorOfRepository, GIT_HOST, RepositoryDoor } from './repositories.ts'

/** Until the program of a new box has said hello. */
const BEGIN_MS = 60_000
/** Longer than any ask takes: a look at a command waits for less, and a command itself is not waited for. */
const SILENT_MS = 180_000
/** Of one answer: a part of the folder, or the list of what has changed in it. */
export const MOST_SAID = 64 * 1024 * 1024
/** What was wanted from outside, beyond this only the newest is told. */
const MOST_NET = 5_000

interface Kept {
  box: HeldBox
  call: BenchCall
  net: BenchNet[]
  door: PackageDoor
  repositories: RepositoryDoor
  /** Who waits for an answer, by the key of the ask. */
  waits: Map<string, { pieces: Uint8Array[]; size: number; done(answer: BenchAnswer): void }>
  timer: ReturnType<typeof setTimeout> | null
  isOver: boolean
}
type Refused = Extract<BenchOpened, { kind: 'refused' }>

export interface BenchKeeperOptions {
  boxes: Pick<BoxKeeper, 'hold' | 'state'>
  images: Partial<Readonly<Record<BenchImage, string>>>
  /** The most that a step may have. */
  limits: BoxLimits
  processors: number
  /** How the service reaches a mirror, and the server of a repository. */
  fetch: SourceFetch
  log: { info(event: string, details: Record<string, string | number | boolean | null>): void }
}

const GONE = { kind: 'gone', why: 'There is no such workbench any more.' } as const

export class BenchKeeper implements Benches {
  private readonly all = new Map<string, Promise<Kept | Refused>>()

  constructor(private readonly options: BenchKeeperOptions) {}

  get images(): BenchImage[] {
    return Object.keys(this.options.images) as BenchImage[]
  }
  get processors(): number {
    return this.options.processors
  }

  async open(call: BenchCall, signal?: AbortSignal): Promise<BenchOpened> {
    const from = performance.now()
    let isNew = false
    let opening = this.all.get(call.id)
    if (!opening) {
      isNew = true
      const over = () => void (this.all.get(call.id) === mine && this.all.delete(call.id))
      const mine = this.begin(call, over)
      opening = mine
      this.all.set(call.id, mine)
      // whoever was refused asks again later
      void mine.then((kept) => 'kind' in kept && over(), over)
    }
    const kept = await until(opening, signal)
    if ('kind' in kept) return kept
    if (!isNew) {
      // what an administrator has changed meanwhile holds from now on
      kept.call = call
      kept.door.sources = call.packages
      kept.repositories.sources = call.repositories
    }
    return { kind: 'open', isNew, startMs: isNew ? Math.round(performance.now() - from) : 0 }
  }

  private async begin(call: BenchCall, gone: () => void): Promise<Kept | Refused> {
    const { boxes, images, limits: most, processors, log } = this.options
    const image = images[call.image]
    if (image === undefined) return { kind: 'refused', code: 'bad_call', message: `This server has no workbench "${call.image}". It has ${this.images.join(', ')}.` }
    const { limits } = call
    if (limits.processors > processors) return { kind: 'refused', code: 'too_large', message: `A workbench has at most ${processors} processors on this server.` }
    const kept: Kept = { box: null!, call, net: [], door: null!, repositories: null!, waits: new Map(), timer: null, isOver: false }
    const tell = (one: Net) => {
      const number = (kept.net.at(-1)?.number ?? 0) + 1
      kept.net.push({ ...one, number } as BenchNet)
      if (kept.net.length > MOST_NET) kept.net.shift()
    }
    kept.door = new PackageDoor({ sources: call.packages, fetch: this.options.fetch, tell })
    kept.repositories = new RepositoryDoor({ sources: call.repositories, fetch: this.options.fetch, tell })
    const reader = new FrameReader()
    const over = () => {
      kept.isOver = true
      if (kept.timer) clearTimeout(kept.timer)
      for (const { done } of kept.waits.values()) done(GONE)
      kept.waits.clear()
      gone()
    }
    const task = {
      limits: { memory: limits.memory, disk: limits.disk, processes: limits.processes }, network: true, packages: call.packages.map(({ kind }) => kind),
      ...(call.author && { git: { ...call.author, at: call.repositories.map((one) => [one.address, doorOfRepository(one)]) } }),
    }
    const box: BoxCall = {
      language: WORKBENCH, program: JSON.stringify(task), files: [], sites: call.sites, never: call.never, writtenBy: 'agent', made: { image, processors: limits.processors },
      limits: { ...most, memory: limits.memory, disk: limits.disk, processes: limits.processes },
    }
    const held = await boxes.hold(box, {
      sites: {
        readsNames: true, now: () => ({ sites: kept.call.sites, never: kept.call.never }), ownHosts: { [PACKAGE_HOST]: (say, end) => kept.door.line(say, end), [GIT_HOST]: (say, end) => kept.repositories.line(say, end) },
        asked: ({ host, port, allowed, why }) => tell({ kind: allowed && why === null ? 'reached' : 'refused', host, port, why }),
      },
      output: (piece) => {
        let frames: Frame[]
        try {
          frames = reader.push(piece)
        } catch {
          // no program of ours says this
          return void kept.box?.end()
        }
        for (const frame of frames) this.heard(kept, frame)
      },
      ended: over,
    })
    if ('kind' in held) return held
    kept.box = held
    const hello = await this.told(kept, 'hello', { do: 'hello' }, undefined, BEGIN_MS)
    if (hello.kind !== 'said') return { kind: 'refused', code: 'no_box', message: 'The program of the workbench did not begin.' }
    this.wait(kept)
    log.info('workbench_open', { workbench: call.id, image: call.image, open: this.all.size })
    return kept
  }

  /** A piece of an answer, or its end. */
  private heard(kept: Kept, { head: { key, is, why, bytes: _, ...head }, body }: Frame): void {
    const waits = typeof key === 'string' ? kept.waits.get(key) : undefined
    if (!waits) return
    waits.size += body.byteLength
    if (waits.size > MOST_SAID) return void kept.box.end()
    waits.pieces.push(body)
    if (is === 'piece') return
    kept.waits.delete(key as string)
    const isDone = is === 'done'
    // of a command that is over, the same word says what ended it
    waits.done({ kind: 'said', is: isDone ? 'done' : 'no', why: !isDone && typeof why === 'string' ? startOf(why, 5_000) : null, head: isDone && why !== undefined ? { ...head, why } : head, body: waits.pieces.length === 1 ? body : new Uint8Array(Buffer.concat(waits.pieces)) })
  }

  /** From now on somebody has to come within the time. */
  private wait(kept: Kept): void {
    if (kept.timer) clearTimeout(kept.timer)
    if (!kept.isOver) kept.timer = setTimeout(() => kept.box.end(), kept.call.keepSeconds * 1000)
  }

  async ask(id: string, key: string, ask: BenchAsk, body?: Uint8Array, signal?: AbortSignal): Promise<BenchAnswer> {
    const kept = await this.all.get(id)
    if (!kept || 'kind' in kept) return GONE
    if ((body?.byteLength ?? 0) > MOST_BODY) return { kind: 'said', is: 'no', why: 'This is more than 1 MB at once. Write it in parts, or with a command.', head: {}, body: new Uint8Array(0) }
    this.wait(kept)
    // Git answers when it is through with a large repository
    const ms = SILENT_MS + (ask.do === 'git' ? ask.seconds * 1000 : 0)
    return until(this.told(kept, `${key}#${Bun.randomUUIDv7()}`, { ...ask, once: key }, body, ms), signal)
  }

  private async told(kept: Kept, key: string, ask: object, body: Uint8Array | undefined, ms: number): Promise<BenchAnswer> {
    if (kept.isOver) return GONE
    const { promise, resolve } = Promise.withResolvers<BenchAnswer>()
    kept.waits.set(key, { pieces: [], size: 0, done: resolve })
    const frame = frameOf({ ...ask, key }, body)
    kept.box.input(frame)
    // a program that says nothing is broken, and another box goes on from the folder that was kept
    const time = setTimeout(() => kept.box.end(), ms)
    return promise.finally(() => clearTimeout(time))
  }

  async net(id: string, after: number): Promise<BenchNet[]> {
    const kept = await this.all.get(id)
    return kept && !('kind' in kept) ? kept.net.filter(({ number }) => number > after) : []
  }

  async close(id: string): Promise<void> {
    const kept = await this.all.get(id)?.catch(() => undefined)
    if (kept && !('kind' in kept)) await kept.box.end()
  }

  async stop(): Promise<void> {
    await Promise.all([...this.all.keys()].map((id) => this.close(id)))
  }
}
type Net = BenchNet extends infer One ? (One extends unknown ? Omit<One, 'number'> : never) : never

/** The promise goes on when nobody waits for it any more. */
function until<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  return new Promise((resolve, reject) => {
    const cancel = () => reject(signal.reason as Error)
    if (signal.aborted) return cancel()
    signal.addEventListener('abort', cancel, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel))
  })
}
