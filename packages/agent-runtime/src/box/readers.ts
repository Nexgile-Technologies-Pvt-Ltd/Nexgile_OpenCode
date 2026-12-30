/**
 * Browsers that read pages for a knowledge base (KNW-3, #2157): the service of the boxes keeps one for each website that is read in one. Its program in the box
 * (infra/agent-runtime/browser/read.ts) gets lines and answers each with a line that has the same key, so that several pages go on at the same time.
 *
 * The box is asked for without a site, so it has no line to anywhere. Nothing that is done in it counts outside, and nothing is kept here for whoever asks twice.
 */
import { z } from 'zod'
import { type BoxCall, type BoxLimits, type PageReaders, PART_KINDS, READER, READER_LANES, type ReaderAnswer, type ReaderAsk, type ReaderCall, type ReaderOpened, type ReaderSaid } from '../contracts/index.ts'
import { Lines, until } from './computers.ts'
import type { BoxKeeper, HeldBox } from './keeper.ts'

/** So long one lives. Then the next page is opened in another one, because a browser never gets smaller. */
export const READER_SECONDS = 1200
/** Until both browsers of a new box have begun. */
const BEGIN_MS = 90_000
/** Longer than `ms` of an ask, and than a page waits for the end of another one. */
const SILENT_MS = 240_000
/** What one page may take beside an empty browser. Both browsers and what they share stay below 1 GB with it. */
const PAGE_MEMORY = 640 * 1024 * 1024

const words = z.string()
const Wanted = z.object({ number: z.int().min(1), kind: z.enum(PART_KINDS), address: words.max(100_000), method: words.max(50), headers: z.record(words.max(500), words.max(10_000)), body: words.max(5_000_000).nullable() })
const End = z.discriminatedUnion('how', [
  z.object({ how: z.literal('read'), html: words.max(20_000_000), address: words.max(100_000), tookMs: z.number().min(0), words: z.number().min(0), isWhole: z.boolean(), asksToSignIn: z.boolean(), picture: z.base64().max(20_000_000).nullable() }),
  z.object({ how: z.literal('moved'), to: words.max(100_000) }),
  z.object({ how: z.enum(['missing', 'heavy', 'broken']) }),
])
const Said = z.object({ key: words, wants: z.array(Wanted).max(10_000), end: End.nullable() })

/** Null: this is no answer that the program in the box gives. */
export function readerSaid(line: string): (ReaderSaid & { key: string }) | null {
  try {
    return { kind: 'said', ...Said.parse(JSON.parse(line)) }
  } catch {
    return null
  }
}

/** What the program in the box is told when it begins. */
export const readerTask = ({ language, agent }: ReaderCall): string => JSON.stringify({ language, agent, lanes: READER_LANES, memory: PAGE_MEMORY })

interface Kept {
  box: HeldBox
  keepMs: number
  /** Who waits for a line, by the key of what was asked. */
  waits: Map<string, (line: string | null) => void>
  timer: ReturnType<typeof setTimeout> | null
  isOver: boolean
}
type Refused = Extract<ReaderOpened, { kind: 'refused' }>
/** A line, as it came from the box. The Runtime reads it for itself. */
export type RawReaderAnswer = { kind: 'said'; line: string } | Exclude<ReaderAnswer, ReaderSaid>

export interface ReaderKeeperOptions {
  boxes: Pick<BoxKeeper, 'hold' | 'state'>
  limits: BoxLimits
  log: { info(event: string, details: Record<string, string | number | boolean | null>): void }
}

const GONE = { kind: 'gone', why: 'There is no such browser any more.' } as const

export class ReaderKeeper {
  private readonly all = new Map<string, Promise<Kept | Refused>>()
  private asked = 0

  constructor(private readonly options: ReaderKeeperOptions) {}

  async open(call: ReaderCall, signal?: AbortSignal): Promise<ReaderOpened> {
    const from = performance.now()
    let opening = this.all.get(call.id)
    if (!opening) {
      opening = this.begin(call)
      this.all.set(call.id, opening)
      // whoever was refused asks again later
      void opening.then((kept) => 'kind' in kept && this.all.delete(call.id), () => this.all.delete(call.id))
    }
    const kept = await until(opening, signal)
    return 'kind' in kept ? kept : { kind: 'open', startMs: Math.round(performance.now() - from), seconds: this.options.limits.seconds }
  }

  private async begin(call: ReaderCall): Promise<Kept | Refused> {
    const { boxes, limits, log } = this.options
    const lines = new Lines()
    const kept: Kept = { box: null!, keepMs: call.keepSeconds * 1000, waits: new Map(), timer: null, isOver: false }
    const first = Promise.withResolvers<string | null>()
    kept.waits.set('begin', first.resolve)
    const box: BoxCall = { language: READER, program: readerTask(call), files: [], sites: [], never: [], limits, writtenBy: 'agent' }
    const held = await boxes.hold(box, {
      output: (piece) => {
        const said = lines.push(piece)
        if (said === null) return void kept.box?.end()
        for (const line of said) {
          const key = keyOf(line)
          const take = kept.waits.get(key)
          kept.waits.delete(key)
          take?.(line)
        }
      },
      ended: () => {
        kept.isOver = true
        if (kept.timer) clearTimeout(kept.timer)
        for (const take of kept.waits.values()) take(null)
        kept.waits.clear()
        this.all.delete(call.id)
      },
    })
    if ('kind' in held) return held
    kept.box = held
    const time = setTimeout(() => held.end(), BEGIN_MS)
    const begun = await first.promise.finally(() => clearTimeout(time))
    if (begun === null) return { kind: 'refused', code: 'no_box', message: 'The browser that reads pages did not begin.' }
    this.wait(kept)
    log.info('reader_open', { reader: call.id, open: this.all.size })
    return kept
  }

  /** From now on somebody has to come within the time. */
  private wait(kept: Kept): void {
    if (kept.timer) clearTimeout(kept.timer)
    if (!kept.isOver && kept.waits.size === 0) kept.timer = setTimeout(() => kept.box.end(), kept.keepMs)
  }

  async ask(id: string, page: string, ask: ReaderAsk, signal?: AbortSignal): Promise<RawReaderAnswer> {
    const kept = await this.all.get(id)
    if (!kept || 'kind' in kept || kept.isOver) return GONE
    if (kept.timer) clearTimeout(kept.timer)
    const key = String(++this.asked)
    const { promise, resolve } = Promise.withResolvers<string | null>()
    kept.waits.set(key, resolve)
    const time = setTimeout(() => kept.box.end(), SILENT_MS)
    kept.box.input(Buffer.from(`${JSON.stringify({ ...ask, key, page })}\n`))
    const line = await until(promise, signal).finally(() => {
      clearTimeout(time)
      kept.waits.delete(key)
      this.wait(kept)
    })
    return line === null ? { kind: 'gone', why: 'The browser ended.' } : { kind: 'said', line }
  }

  async close(id: string): Promise<void> {
    const kept = await this.all.get(id)?.catch(() => undefined)
    if (kept && !('kind' in kept)) await kept.box.end()
  }

  async stop(): Promise<void> {
    await Promise.all([...this.all.keys()].map((id) => this.close(id)))
  }
}

/** The program writes it first, so nobody reads a page of 5 MB twice to find it. */
const keyOf = (line: string): string => /^\{"key":"(\w+)"/.exec(line)?.[1] ?? ''

/** The keeper as the Runtime sees the service: its answers are read. */
export const readersOf = (keeper: Pick<ReaderKeeper, 'open' | 'ask' | 'close'>): PageReaders => ({
  open: (call, signal) => keeper.open(call, signal),
  ask: async (id, page, ask, signal) => readAnswer(await keeper.ask(id, page, ask, signal)),
  close: (id) => keeper.close(id),
})
export function readAnswer(answer: RawReaderAnswer): ReaderAnswer {
  if (answer.kind !== 'said') return answer
  const said = readerSaid(answer.line)
  if (!said) return { kind: 'gone', why: 'The browser gave an answer that nobody here can read.' }
  const { key: _key, ...rest } = said
  return rest
}
